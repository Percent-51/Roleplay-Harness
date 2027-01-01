import { fail, keys, text } from './protocol.mjs';

export function preflightPlayerScope(task,{input,playerId,required}) {
  const scope=task.playerScope;
  const active=task.kind==='adjudicate'&&task.includePlayerAction===true&&task.actingEntityIds.includes(playerId)&&task.phase!=='observe_now';
  const invalid=message=>fail('PLAYER_SCOPE_INVALID',message,{taskId:task.id});
  if(scope===undefined){if(active&&required)invalid('须从本轮玩家原话给出playerScope，NPC自己的尝试不能建立玩家时间窗口');return;}
  if(task.kind==='adjudicate'&&task.phase==='observe_now')
    fail('PLAYER_SCOPE_INVALID','只有非observe_now的主动玩家裁决可以声明playerScope',{kind:'observation_scope_conflict',taskId:task.id});
  if(task.kind==='adjudicate'&&task.includePlayerAction===true&&!task.actingEntityIds.includes(playerId))
    fail('PLAYER_SCOPE_INVALID','已声明玩家行动的裁决须在 actingEntityIds 显式列玩家',
      {kind:'missing_player_actor',taskId:task.id,playerId});
  if(!active)invalid('只有非observe_now的主动玩家裁决可以声明playerScope');
  keys(scope,['kind','quote','untilQuote'],'playerScope');text(scope.quote,'playerScope.quote');
  if(!['speech','act','wait'].includes(scope.kind)||!input.text.includes(scope.quote))
    invalid('playerScope须指向本轮input.text中的逐字片段及正确动作类别');
  if (scope.untilQuote !== undefined) {
    text(scope.untilQuote,'playerScope.untilQuote');
    if (scope.kind!=='wait' || !scope.quote.includes(scope.untilQuote)) invalid('untilQuote只允许引用该等待范围内的逐字终点');
  }
  if (required && scope.kind !== 'speech' && !hasUnquotedActionReference(input.text,scope))
    fail('PLAYER_SCOPE_INVALID','台词、转述或将来约定不是已授权动作；已有答话按原意发表。若原话另有独立行动或等待，引用引号外的动作及任何等待终点。',
      {kind:scope.kind==='wait'?'quoted_wait_scope':'quoted_act_scope',taskId:task.id});
  if(scope.kind==='speech'&&(task.actingEntityIds.length!==1||task.proposalTaskIds.length))
    invalid('单纯玩家发言不能捆入NPC工作、等待或共同动作');
}

function occurrences(text, quote) {
  const ranges = [];
  for (let i=text.indexOf(quote); i!==-1; i=text.indexOf(quote,i+1)) ranges.push([i,i+quote.length]);
  return ranges;
}

function hasUnquotedActionReference(input,{quote,untilQuote}) {
  const quoted = [...input.matchAll(/「[^」]*」|『[^』]*』|“[^”]*”|‘[^’]*’|"[^"\r\n]*"/gu)]
    .map(match=>[match.index,match.index+match[0].length]);
  if(!quoted.length)return true;
  const outside = ([start,end])=>!quoted.some(([a,b])=>a<=start&&end<=b);
  const ends = untilQuote===undefined?undefined:occurrences(input,untilQuote.trim()).filter(outside);
  return occurrences(input,quote.trim()).some(range=>outside(range)&&(!ends||ends.some(([a,b])=>range[0]<=a&&b<=range[1])));
}

const minuteDigits='零一二三四五六七八九';
const explicitWaitClause=/^(?:(?:那)?(?:我们?|咱们?)(?:就|先|还)?(?:留)?(?:在[^\s：:等站待歇再]{0,12}[边口里旁外前后上下处地])?|就在[^\s：:等站待歇再]{0,12}[边口里旁外前后上下处地])(?:再)?(?:等|站|待|歇)着?(?:最多|至多)?(\d+|[零一二两三四五六七八九]|[一二两三四五六七八九]?十[一二三四五六七八九]?)分钟(?:吧|就好|就行)?$/u;
function minuteCount(text) {
  if(/^\d+$/u.test(text))return Number(text);
  const digit=value=>minuteDigits.indexOf(value.replace('两','二'));
  if(!text.includes('十'))return digit(text);
  const [tens,ones]=text.split('十');
  return (tens?digit(tens):1)*10+(ones?digit(ones):0);
}

// Only a complete, unquoted, explicit wait clause can bound an already classified wait.
export function explicitWaitLimits(text) {
  const outsideQuotes=text.replace(/「[^」]*(?:」|$)|『[^』]*(?:』|$)|“[^”]*(?:”|$)|‘[^’]*(?:’|$)|"[^"]*(?:"|$)|（[^）]*(?:）|$)|\([^)]*(?:\)|$)/gu,
    value=>' '.repeat(value.length));
  const clauses=[...outsideQuotes.matchAll(/[^，。！？；\r\n,.!?;]+/gu)];
  return clauses.flatMap((match,index)=>{
    const piece=match[0].trim();
    const previous=clauses[index-1];
    const followsComma=previous&&/^[，,]$/u.test(outsideQuotes.slice(previous.index+previous[0].length,match.index));
    if(followsComma&&/[：:说问喊叫念道听]$/u.test(previous[0].trim()))return [];
    if(piece.startsWith('就在')){
      if(!followsComma||!/^\s*(?:我|咱)[^：:说问喊叫念道听]*$/u.test(previous[0]))return [];
    }
    const number=explicitWaitClause.exec(piece)?.[1];
    if(number===undefined)return [];
    const minutes=minuteCount(number);
    const start=match.index+match[0].indexOf(piece);
    return Number.isSafeInteger(minutes)?[{start,end:start+piece.length,minutes}]:[];
  });
}

export function validateExplicitWaitLimit(task,ruling,{input,limits,prior}) {
  if(task.playerScope?.kind!=='wait'||ruling.advanceMinutes===0||!limits.length)return;
  const associated=scope=>scope?.kind==='wait'?limits.filter(({start,end})=>
    occurrences(input.text,scope.quote).some(([a,b])=>a<end&&start<b)):[];
  const matched=associated(task.playerScope);
  if(matched.length!==1)return;
  const [limit]=matched;
  let waitStartsAt=task.baseTime, endsAt=task.baseTime+ruling.advanceMinutes;
  for(const earlier of prior){
    if(earlier.result.advanceMinutes===0)continue;
    const earlierMatches=associated(earlier.playerScope);
    if(earlierMatches.length===1&&earlierMatches[0]===limit){
      waitStartsAt=Math.min(waitStartsAt,earlier.baseTime);
      endsAt=Math.max(endsAt,earlier.baseTime+earlier.result.advanceMinutes);
    }
  }
  if(endsAt-waitStartsAt>limit.minutes)fail('PLAYER_SCOPE_INVALID','候选超过同一条玩家原话允许的等待总时长；只裁上限内的实际情况，遇新风险或决定须更早交回',
    {kind:'explicit_wait_limit',taskId:task.id,minutes:limit.minutes,waitStartsAt,playerWindowEndsAt:waitStartsAt+limit.minutes,endsAt});
}

export function projectedPlayerWait(task, { input, adopted, windowEndsAt, endsAt }) {
  const scope = task.playerScope;
  if (scope?.kind !== 'wait' || endsAt <= windowEndsAt) return;
  const ranges = occurrences(input.text, scope.quote);
  const reused = adopted.filter(row => occurrences(input.text,row.quote).some(([a,b]) => ranges.some(([c,d]) => a<d&&c<b)));
  if (reused.length && !scope.untilQuote)
    fail('PLAYER_SCOPE_INVALID','本轮同一留守原话已经推进过时间；再次扩窗须有原话明确且仍未兑现的等待终点，否则先交回玩家',
      {kind:'wait_scope_reused',taskId:task.id,adopted:reused,windowEndsAt,endsAt});
  return {taskId:task.id,quote:scope.quote,windowStart:windowEndsAt,windowEnd:endsAt,
    ...(scope.untilQuote ? {untilQuote:scope.untilQuote} : {})};
}
export function validateSpeechScopeResult(task,ruling,playerId,{strict=false}={}) {
  if(task.playerScope?.kind!=='speech')return;
  const actualPlayerSpeech=row=>row.channel==='told'&&row.speakerId===playerId;
  const ownSpeechAttempt=row=>row.channel==='observed'&&row.speakerId===undefined&&row.readerVisible&&
    row.entityIds.includes(playerId)&&row.observers.length===1&&row.observers[0]===playerId;
  if(ruling.advanceMinutes!==0||ruling.stateChanges.length||ruling.completedScheduleIds.length||
    ruling.effects.some(row=>!actualPlayerSpeech(row)&&!(strict&&ownSpeechAttempt(row))))
    fail('PLAYER_SCOPE_INVALID','speech范围只支持当前玩家原话实际传递，不能扩成耗时、物理状态或NPC结果',{taskId:task.id});
  if(strict&&ruling.effects.some(row=>actualPlayerSpeech(row)&&!row.observers.some(id=>id!==playerId)))
    fail('RULING_INVALID','told 须有发声者以外的实际接收者。原话明确发声、无人确认听见时只记玩家本人观察；原话未表明发声则交回 scope_change，不代玩家开口');
}

export function validateMixedPlayerDelivery(task,ruling,{input,playerId}) {
  if(task.playerScope?.kind!=='act'||input.communications?.length)return;
  const original=input.text.trim();
  const quote=/(?:「([^「」\r\n]+)」|『([^『』\r\n]+)』|“([^“”\r\n]+)”|"([^"\r\n]+)")$/u.exec(original);
  if(!quote)return;
  const beforeQuote=original.slice(0,quote.index).trim();
  // 不猜已经用引号标明的前文是台词、转述还是行动说明。
  if(/[「」『』“”"‘’]/u.test(beforeQuote)||!/[^。！？.!?\s][。！？.!?]\s*[^。！？.!?\s][^。！？.!?]*$/u.test(beforeQuote))return;
  const utterance=quote.slice(1).find(part=>part!==undefined);
  if(original.indexOf(utterance)!==quote.index+1)return; // 同一句已在前文出现，不推断它只说过一次。
  const toldByPlayer=effect=>effect.channel==='told'&&effect.speakerId===playerId;
  for(const {entityId,locationId,effectIndex:moveIndex} of ruling.stateChanges){
    if(entityId!==playerId||locationId===undefined||!Number.isSafeInteger(moveIndex))continue;
    const early=ruling.effects.slice(0,moveIndex);
    for(const [effectIndex,effect] of early.entries()){
      if(!toldByPlayer(effect)||!effect.text.includes(original))continue;
      const first=new Set(effect.observers.filter(id=>id!==playerId));
      if(!first.size)continue;
      const laterEffectIndex=ruling.effects.findIndex((row,index)=>index>moveIndex&&toldByPlayer(row)&&
        row.text.includes(utterance)&&row.observers.some(id=>id!==playerId)&&
        row.observers.every(id=>id===playerId||!first.has(id)));
      if(laterEffectIndex!==-1)fail('RULING_INVALID','不要把含动作及后段对别人的话的整条玩家原文写给前段听众；按实际阶段复核，只记录对该听众说出的原话',
        {kind:'mixed_player_speech',effectIndex,laterEffectIndex});
    }
  }
}

export const PLAYER_SCOPE_HOST_LAYOUT=`只感知现状用phase:"observe_now"，不填playerScope。若必须先改变现场才能看（拉开门缝、掀开盖子等），操作本身用playerScope.kind:"act"，即使没有挪步；要补依据时，observe_now只取操作前实际可感知的部分。实际等待用playerScope.kind:"wait"，不填phase。不把零时观察当成已等过或已操作。
除observe_now外，玩家裁决须includePlayerAction:true、actingEntityIds含真实玩家ID且给playerScope。共同动作或等待可列参与NPC；纯NPC作业不列玩家。quote逐字引本轮input.text，kind用act、wait或speech。勿把台词内提议、约定截作act或wait；若没有引号外的真实动作，交回已送达的答话。
玩家裁决示例：{"id":"t1","kind":"adjudicate","question":"核本轮明确的玩家行动","actingEntityIds":["player"],"proposalTaskIds":[],"includePlayerAction":true,"dependencies":[],"sourceIds":[],"playerScope":{"kind":"act","quote":"玩家原话片段"}}
示例中的任务ID和玩家ID取本轮真实值。`;
export const PLAYER_SCOPE_HOST_RULE='只问办法、进度或意愿时优先合法convey；要裁传递则用speech，只列玩家，零耗时、无状态变化。问话不授权等NPC查完；act须本轮实际参与，wait须本轮确有等候授权，不从旧轮、NPC尝试或主持question推得。玩家不须报分钟；风险/新选择先交回。摆手、挪步等明确动作即使为零分钟也不是speech；同任务含动作和说话用act，分别裁观察与真实送达。分开裁时两部分都须交付。adoptedPlayerWaits列已实际扩窗的原话和时段；同一引句（含子串）不能再次为NPC实际耗时扩窗。原话明确等到某事且终点仍未到，才用覆盖终点的wait.quote及其中逐字untilQuote继续；只有留守地点或理由时交回。';
export const PLAYER_SCOPE_RULING_RULE='task.playerScope是主持提出的本轮玩家动作依据，不是已授权事实。独立核playerInput原意和实际已发生阶段：只问办法/进度不授权等到NPC作业完；本人意愿、候选结果与旧轮等候都不能代玩家决定。act覆盖原意实际参与，wait覆盖本轮确有授权的留守。若原文不支持当前问题的玩家动作/等待，返回原coordinate、reasonCode:"scope_change"，不写玩家为此等待的世界结果。speech只裁当下玩家发言，0分钟、无物理/日程变化，各effect是玩家为speakerId的told，不擅加后续准备。若speech的task.question同时要求裁玩家明确动作，或repair指出这个错分，返回coordinate/scope_change让主持重排，不能把动作编入told，也不要省略动作来越过范围检查。只有本来只负责发言而输出误加无关后果时，才修回纯发言。若adoptedPlayerWaits已有同一等待语句，核untilQuote是否是原话明确未到的终点，而不是留守地点、理由或NPC的提案；缺此依据或阶段已兑现，返回coordinate/scope_change，不重新消费同一句。';
export const PLAYER_SPEECH_AUDIBILITY_RULE='若本步裁玩家原话是否传到，依据现场的声量、距离、遮挡、噪声和已知注意状态判断；不以尚未发生的本人回应为前提，不代答。仅同地、已登记或看见手势不等于听清。可确认传到时只把实际说出的逐字台词作为 told 给实际听者；听不清或依据不足时不建 told，仅记玩家可观察的发声尝试。混合 act 可单列有据的手势与现场反应；视觉观察不授台词知情。';
export const STRICT_SPEECH_SCOPE_RULING_RULE=PLAYER_SCOPE_RULING_RULE.replace('各effect是玩家为speakerId的told，不擅加后续准备。',
  '原话支持玩家发声且确有他人收到时，才用玩家为speakerId、observers含实际听众的told。明确低声问人但无人确认听见时，保已授权发声为无speakerId的observed，仅玩家观察且readerVisible为true，不造听众或答复。问号本身不是发声授权；向系统问或未明确发声则返回coordinate/scope_change，不代开口，也不记成observed。不擅加后续准备。');
