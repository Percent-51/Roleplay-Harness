// 关系是作品 opt-in 的硬账；复用既有有界量原语，不拥有存储或第二提交入口。
import {copy,object,fail} from './protocol.mjs';
import {validateDeterministicDeclarations,initialDeterministicState,applyGaugeProposals,projectDeterministicState} from './deterministic-gauges.mjs';

export const hasRelations=work=>Object.hasOwn(work,'relations');
const gaugeWork=work=>({gauges:work.relations.keys.map(({id,label,min,max,initial})=>({id,label,min,max,initial})),
  rules:work.relations.rules.map(({target,source,delta})=>({target,source,delta}))});
const invalid=(path,message)=>fail('WORK_INVALID',`${path}: ${message}`,{path});
const shape=(value,keys,path)=>{
  if(!object(value))invalid(path,'须为对象');
  for(const key of Object.keys(value))if(!keys.includes(key))invalid(`${path}.${key}`,'未定义字段');
};
const validateEvent=event=>{
  if(!object(event)||Object.keys(event).some(key=>!['target','source'].includes(key))||
    ['target','source'].some(key=>typeof event[key]!=='string'||!event[key].trim()))
    fail('RELATION_EVENT_INVALID','关系事件只接受非空 target/source，不接受最终值或数值增量');
};
export function validateRelations(work){
  if(!hasRelations(work))return;
  shape(work.relations,['keys','rules'],'work.relations');
  for(const name of ['keys','rules'])if(!Array.isArray(work.relations[name]))invalid(`work.relations.${name}`,'须为数组');
  for(const [i,row] of work.relations.keys.entries()){
    const path=`work.relations.keys[${i}]`;shape(row,['id','label','actorId','targetId','min','max','initial'],path);
    if(!Array.isArray(work.characters)||!work.characters.some(actor=>actor?.id===row.actorId))invalid(`${path}.actorId`,'须引用作品NPC');
    if(!Array.isArray(work.entities)||!work.entities.some(entity=>entity?.id===row.targetId&&entity.kind==='person'))invalid(`${path}.targetId`,'须引用作品人物');
  }
  for(const [i,row] of work.relations.rules.entries()){
    const path=`work.relations.rules[${i}]`;shape(row,['target','source','delta','meaning'],path);
    if(typeof row.meaning!=='string'||!row.meaning.trim())invalid(`${path}.meaning`,'须说明事件语义');
  }
  try{validateDeterministicDeclarations(gaugeWork(work));}
  catch(error){if(error.code!=='WORK_INVALID')throw error;
    const path=(error.details?.path??'work').replace('work.gauges','work.relations.keys').replace('work.rules','work.relations.rules');
    invalid(path,error.message.slice(error.message.indexOf(':')+1).trim());}
}
export function initialRelations(work){
  if(!hasRelations(work))return undefined;
  validateRelations(work);return {values:initialDeterministicState(gaugeWork(work)).gauges,receipts:[]};
}
export function projectRelations(work,state){
  if(!hasRelations(work))return undefined;
  if(!object(state)||!Array.isArray(state.receipts)||Object.keys(state).some(key=>!['values','receipts'].includes(key)))
    fail('RELATION_STATE_INVALID','须读取原已提交关系账本');
  let projected;
  try{projected=projectDeterministicState(gaugeWork(work),{gauges:state.values,flags:{}});}
  catch(error){if(error.code!=='DETERMINISTIC_STATE_INVALID')throw error;fail('RELATION_STATE_INVALID',error.message);}
  return {keys:work.relations.keys.map((row,i)=>({...copy(row),value:projected.gauges[i].value})),receipts:copy(state.receipts)};
}
export function settleRelations(work,state,events,{requestId,time,cycle=1}){
  if(!hasRelations(work))return undefined;
  projectRelations(work,state);
  if(!Array.isArray(events))fail('RELATION_EVENT_INVALID','relationEvents 须为数组');
  const next=copy(state),receipts=[],ignored=[],seen=new Set();
  for(const event of events){
    validateEvent(event);
    const key=JSON.stringify([event.target,event.source]);if(seen.has(key))continue;seen.add(key);
    const rule=work.relations.rules.find(row=>row.target===event.target&&row.source===event.source);
    if(!rule){ignored.push({...copy(event),status:'unmodeled'});continue;}
    const settled=applyGaugeProposals(gaugeWork(work),{gauges:next.values,flags:{}},
      [{target:rule.target,source:rule.source,delta:rule.delta}]);
    next.values=settled.state.gauges;
    receipts.push({requestId,time,cycle,...settled.receipts[0]});
  }
  next.receipts.push(...receipts);return {state:next,receipts,ignored};
}

export const RELATION_EVENT_RULE='relations 是作品声明的只读关系硬账。actor 只可为自己持有的键、adjudicate 只可为本作声明键提交 relationEvents:[{target,source}]，source 按 rules.meaning 判断。无需关系细化的剧情正常演绎，没有声明的语义不影响数值。同一 target/source 每轮至多一次；不得填写 delta/value/relations/relationValues/relationLedger。host、narrate、终审与收口不能记账；关系值不替代人物意愿、投递权限或承诺。';
const ACTOR_RELATION_OUTPUT_RULE='本作品已声明 relations：actor 最终回复必须使用本岗位完整 JSON，relationEvents 是必填数组，不是可选字段。本轮玩家话语符合 rules.meaning 时必须填对应 {target,source}；没有匹配事件时填 []，不得省略。只判断本轮新话语，不重复记旧历史；stance 的 accept/refuse、礼貌或负面措辞本身不是 respect/violation，按声明 meaning 判断。需要查询时保原 query 格式，不附 relationEvents。';
const actorRelationTargetRule=rules=>'relationEvents 中 target 必须是已声明关系键的 id（relations.keys[].id），不是 player、人物 ID、关系键的 targetId 或无关对象；source 是该规则的语义来源（relations.rules[].source）。本作本人可提交的具体 JSON 事件示例：'+rules.map(({target,source})=>JSON.stringify({relationEvents:[{target,source}]})).join('；')+'。这些是独立示例，按本轮 rules.meaning 选择匹配项，无匹配填 []，不得全选示例；把选定数组放入上方完整人物 JSON 的 relationEvents 字段，不只返回事件片段。';
export function relationPacket(work,state,role,packet){
  if(!hasRelations(work))return packet;
  const projected=projectRelations(work,state),actorId=packet.payload.actor?.id;
  const keys=role==='actor'?projected.keys.filter(row=>row.actorId===actorId):projected.keys;
  const rules=copy(work.relations.rules.filter(row=>keys.some(key=>key.id===row.target)));
  const rule=role==='actor'?packet.rule
    .replace('goals:["当前目标"]}', 'goals:["当前目标"],relationEvents:[{target,source}]}')
    .replace('{kind:"response",text:"本人实际回答"}', '{kind:"response",text:"本人实际回答",relationEvents:[{target,source}]}'):packet.rule;
  return {...packet,rule:`${rule}\n${RELATION_EVENT_RULE}${role==='actor'?`\n${ACTOR_RELATION_OUTPUT_RULE}\n${actorRelationTargetRule(rules)}`:''}`,payload:{...packet.payload,
    relations:{keys,rules}}};
}
export function readRelationEvents(response,{work,role,actorId,final=false}){
  const raw=response.text?.trim(),fence=/^```(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n```$/iu.exec(raw??'');
  let value;try{value=JSON.parse(fence?fence[1].trim():raw);}catch{return {response};}
  if(!object(value))return {response};
  const layers=[value,...(object(value.outcome)?[value.outcome]:[])];
  if(layers.some(layer=>['relations','relationValues','relationLedger'].some(key=>Object.hasOwn(layer,key))))
    fail('RELATION_MODEL_WRITE','模型不得直接填写关系账本或最终值');
  const proposing=layers.filter(layer=>Object.hasOwn(layer,'relationEvents'));
  if(!proposing.length)return {response,terminal:value.kind!=='query'};
  if(proposing.length!==1)fail('RELATION_EVENT_INVALID','同一候选只接受一处 relationEvents');
  if(final||value.kind==='query'||!['actor','adjudicate'].includes(role))fail('RELATION_EVENT_ROLE','此岗位、查询或收口步骤不能提议关系记账');
  const {relationEvents,...rest}=proposing[0];
  if(!Array.isArray(relationEvents))fail('RELATION_EVENT_INVALID','relationEvents 须为数组');
  if(role==='actor'&&relationEvents.some(event=>work.relations.keys.some(key=>key.id===event?.target&&key.actorId!==actorId)))
    fail('RELATION_EVENT_ROLE','人物不能替其他人物提议关系记账');
  relationEvents.forEach(validateEvent);
  return {response:{...response,text:JSON.stringify(proposing[0]===value?rest:{...value,outcome:rest})},events:relationEvents,terminal:true};
}
