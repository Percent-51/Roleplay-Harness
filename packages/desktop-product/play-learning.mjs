import { randomUUID } from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import { fields, hostError } from './batch1-02-host-support.mjs';
import { personalMemoryApplies } from '../memory-service/personal/index.mjs';
import { memoryV2ScopeKey } from '../memory-service/v2/scope.mjs';
import { validateWritingPreset } from '../writing-presets/specification.mjs';

// Per-request metadata only. None of this belongs in a model message, card or exchange file.
export const playSelection = new AsyncLocalStorage();
export function noteWritingSelection({scope,preset}) {
  const current=playSelection.getStore();
  if(current && current.sessionId===scope.sessionId && current.workId===scope.workId && current.runtimeId===scope.runtimeId) current.preset=preset;
}
const keyOf = ({runtimeId,workId,sessionId}) => ({runtimeId,workId,sessionId});
const prose = snapshot => snapshot.messages.filter(m=>m.role==='assistant' && m.messageId!=='opening');
const valid = value => typeof value==='string' && value.trim() && value.length<=2400;
const stale = () => hostError('LEARN_STALE','本楼已变化或尚未提交，请重新提取。');

export function createPlayLearning({db,personal,play,writingPresets,summarize}) {
  db.exec(`CREATE TABLE IF NOT EXISTS play_learning_sources (
    scope TEXT NOT NULL, turn INTEGER NOT NULL, id TEXT NOT NULL UNIQUE, message TEXT NOT NULL,
    narrative TEXT NOT NULL, guidance TEXT NOT NULL, PRIMARY KEY(scope,turn));
    CREATE TABLE IF NOT EXISTS local_preset_sources (preset TEXT PRIMARY KEY, guide TEXT NOT NULL, rules TEXT NOT NULL)`);
  const candidates=new Map(), confirmations=new Map();
  const latest=db.prepare('SELECT * FROM play_learning_sources WHERE scope=? ORDER BY turn DESC LIMIT 20');
  const put=db.prepare('INSERT OR REPLACE INTO play_learning_sources VALUES(?,?,?,?,?,?)');
  function remember(result,guidance,turn) {
    const messages=prose(result), message=messages[turn-1];
    if(!message || !valid(guidance) || !message.text || result.ok===false || result.cancelled || result.settlementPendingTurnId
        || result.settlement?.status==='failed' || message.settlementPartial || (result.chronicler && result.chronicler.status!=='settled')) return;
    put.run(memoryV2ScopeKey(result.memoryScope),turn,randomUUID(),message.messageId,message.text,guidance.trim());
  }
  async function action(input) {
    const {actionId,payload={}}=input, target=keyOf(input), key=JSON.stringify(target);
    const pending=confirmations.get(key);
    const result=await play.playAction(input);
    if(['message:regenerate','message:retry'].includes(actionId)) {
      const confirmation=result.messageMutation?.confirmation;
      if(confirmation) confirmations.set(key,{id:confirmation.confirmationId,guidance:payload.guidance,
        turn:prose(result).findIndex(m=>m.messageId===payload.messageId)+1});
    } else if(actionId==='message:cancel') confirmations.delete(key);
    else if(actionId==='message:confirm' && pending && pending.id===payload.confirmationId) {
      confirmations.delete(key);
      if(valid(pending.guidance)) {
        const message=prose(result)[pending.turn-1];
        const committed=message && target.runtimeId==='agent-tavern'
          ? await play.playRead({...target,waitForSettlementTurnId:message.messageId}) : result;
        if(message && prose(committed)[pending.turn-1]?.messageId===message.messageId) remember(committed,pending.guidance,pending.turn);
      }
    } else if(actionId==='message:rewrite') remember(result,payload.userGuidance ?? payload.guidance,result.turnNumber);
    return result;
  }
  const scopedPlay={...play};
  for(const name of ['playSubmit','playAction','submitWithWriterVision']) if(play?.[name]) {
    scopedPlay[name]=(input,...rest)=>playSelection.run(keyOf(input),()=>name==='playAction'?action(input):play[name](input,...rest));
  }
  const current=(source,snapshot)=>{
    const row=prose(snapshot)[source.turn-1];
    return source.scope===memoryV2ScopeKey(snapshot.memoryScope) && row?.messageId===source.message && row.text===source.narrative;
  };
  const applied=key=>personal.list().some(row=>row.source?.learnKey===key ||
    Array.isArray(row.mergedSources) && row.mergedSources.some(part=>part?.source?.learnKey===key));
  const expose=({id,excerpt,text,recommendedScope,kind,turn})=>({id,excerpt,text,recommendedScope,kind,turn});
  const rpc={
    async learn(input={}) {
      fields(input,['target','correction','summarize']);
      const target=input.target && keyOf(input.target);
      const snapshot=target && await play.playRead(target);
      const scope=snapshot && memoryV2ScopeKey(snapshot.memoryScope);
      const rows=[];
      if(input.correction!==undefined) {
        if(!valid(input.correction)) throw hostError('PERSONAL_MEMORY_INPUT','请填写不超过 2400 字的纠偏。');
        const excerpt=input.correction.trim();
        rows.push({kind:'correction',scope,excerpt,key:JSON.stringify(['explicit',scope,excerpt])});
      } else if(snapshot) {
        for(const source of latest.all(scope)) if(current(source,snapshot)) rows.push({kind:'guidance',source,scope,
          turn:source.turn,excerpt:source.guidance,key:JSON.stringify([scope,source.turn])});
      }
      const pending=rows.filter(r=>!applied(r.key)).slice(0,6);
      if(!pending.length) return {candidates:[]};
      const summaries=input.summarize===true ? await summarize(pending.map(r=>r.excerpt)) : null;
      if(summaries && (!Array.isArray(summaries)||summaries.length!==pending.length || summaries.some(x=>!valid(x))))
        throw hostError('LEARN_OUTPUT_INVALID','归纳未逐条返回有效建议，请改用原句预览。');
      const result=pending.map((row,i)=>{
        const candidate={...row,target,id:randomUUID(),text:summaries?.[i] ?? row.excerpt,recommendedScope:target?'work':'workshop'};
        if(candidates.size>=100) candidates.delete(candidates.keys().next().value);
        candidates.set(candidate.id,candidate);
        return expose(candidate);
      });
      return {candidates:result};
    },
    async confirmLearn(input) {
      fields(input,['id','scope','text','confirmed']);
      const c=candidates.get(input.id);
      if(!c) throw stale();
      if(input.confirmed!==true || !valid(input.text) || !['work','play','workshop'].includes(input.scope) || (input.scope==='work'&&!c.target))
        throw hostError('LEARN_SCOPE','请确认内容和作用范围；作品纠偏需要打开对应存档。');
      if(c.target) {
        const snapshot=await play.playRead(c.target);
        if(c.scope!==memoryV2ScopeKey(snapshot.memoryScope) || c.source && (!current(c.source,snapshot) ||
          !db.prepare('SELECT 1 FROM play_learning_sources WHERE id=?').get(c.source.id))) throw stale();
      }
      if(applied(c.key)) throw hostError('LEARN_ALREADY_APPLIED','本楼已有已确认记忆，请在记忆页修改。');
      const source={learnKey:c.key,kind:c.kind,scope:input.scope,excerpt:c.excerpt,
        ...(input.scope==='work' && {runtimeId:c.target.runtimeId,workId:c.target.workId})};
      return {entry:personal.create({category:input.scope==='workshop'?'workshop-habit':input.scope==='play'?'writing-preference':'rule-note',
        titleFromText:true,text:input.text.trim(),source})};
    },
    async toWritingPreset(input={}) {
      fields(input,['name','ids','outputLanguage']);
      const ids=input.ids && new Set(input.ids);
      const rows=personal.list().filter(r=>personalMemoryApplies(r,'writing') && (!ids||ids.has(r.id)));
      if(!rows.length || ids && ids.size!==rows.length) throw hostError('LEARN_EMPTY','请先选择有效的玩家写作偏好或规则。');
      const rules=rows.map(({id,text})=>({id,text}));
      const guide=[...new Set(rules.map(r=>r.text))].join('\n');
      const entry=validateWritingPreset({format:'writing-preset/v1',id:'personal-'+randomUUID(),name:input.name??'我的写作偏好',
        specification:{guide,...(input.outputLanguage!==undefined && {outputLanguage:input.outputLanguage})}});
      await writingPresets.save({entry});
      db.prepare('INSERT INTO local_preset_sources VALUES(?,?,?)').run(entry.id,guide,JSON.stringify(rules));
      return {entry,count:rules.length};
    },
  };
  function exclusions(preset,messages) {
    if(!preset?.id) return [];
    const source=db.prepare('SELECT guide,rules FROM local_preset_sources WHERE preset=?').get(preset.id);
    if(!source || !messages.some(m=>m.role==='system' && typeof m.content==='string' && m.content.includes(preset.specification.guide))) return [];
    const rules=JSON.parse(source.rules);
    if(source.guide===preset.specification.guide) return rules;
    const phrases=new Set(preset.specification.guide.split('\n'));
    return rules.filter(r=>phrases.has(r.text));
  }
  return {rpc,scopedPlay,exclusions};
}
