import { keys, list, text, fail } from './protocol.mjs';

export function retryNearbyReply(value, {nextTaskId, nearbyReply, tasks, published, applied}) {
  if(value?.kind!=='retry_nearby_reply')return;
  keys(value,['kind','priorQuote'],'retry_nearby_reply');
  const priorQuote=text(value.priorQuote,'retry_nearby_reply.priorQuote');
  const actor=tasks.get(nearbyReply?.actorTaskId), narrative=tasks.get(nearbyReply?.narrativeTaskId);
  const matches=actor?.result?.speech?.flatMap((row,index)=>row.text.includes(priorQuote)?[index]:[])??[];
  if(actor?.kind!=='actor'||actor.status!=='resolved'||narrative?.status!=='waiting'||
    published.has(`${actor.id}:speech`)||[...applied].some(id=>tasks.get(id).proposalTaskIds.includes(actor.id))||
    matches.length!==1)
    fail('PLAN_INVALID','只可逐字定位当前尚未发表的唯一一段近旁台词，请本人修订');
  const narrativeTaskId=`t${BigInt(nextTaskId.slice(1))+1n}`;
  return {declaration:{actorTaskId:nextTaskId,narrativeTaskId,correction:{priorQuote,priorTaskId:actor.id,speechIndex:matches[0]}},
    plan:{kind:'plan',publish:[],supersede:[actor.id,narrative.id],tasks:[
    {id:nextTaskId,kind:'actor',actorId:actor.actorId,mode:'react',dependencies:[],sourceIds:[]},
    {id:narrativeTaskId,kind:'narrate',dependencies:[nextTaskId],sourceIds:[],closeTurn:true},
  ]}};
}

export function reviseNearbySpeech(value, proposal, speechIndex) {
  keys(value,['kind','text'],'reply_revision');
  if(value.kind!=='reply_revision')fail('PROPOSAL_INVALID','近旁台词修订只返回替换文本，不重抽人物抉择');
  const revised=text(value.text,'reply_revision.text');
  return {...proposal,speech:proposal.speech.map((row,index)=>index===speechIndex?{...row,text:revised}:row)};
}

export function expandHostDecision(value, { nextTaskId, tasks, allowNearbyAsk=false }) {
  if(value?.kind==='ask_nearby'){
    keys(value,['kind','quote','recipient'],'ask_nearby');
    if(!allowNearbyAsk||[...tasks].length)fail('PLAN_INVALID','ask_nearby只适用于已启用该入口的首次纯答复计划');
    keys(value.recipient,['actorId','contactSourceId'],'ask_nearby.recipient');
    return{kind:'plan',convey:{quote:value.quote,recipients:[value.recipient]},publish:[],supersede:[],tasks:[
      {id:nextTaskId,kind:'actor',actorId:value.recipient.actorId,mode:'react',dependencies:[],sourceIds:[]},
    ]};
  }
  if (value?.kind !== 'deliver') return value;
  keys(value, ['kind', 'publish', 'supersede', 'review', 'requestReview'], 'deliver');
  const publish = value.publish === undefined ? [] : list(value.publish, 'deliver.publish');
  const supersede = value.supersede === undefined ? [] : list(value.supersede, 'deliver.supersede');
  const byId = new Map([...tasks].map(task => [task.id, task]));
  for (const row of publish) {
    if (byId.get(row?.taskId)?.kind !== 'actor') fail('PLAN_INVALID',
      'deliver只发表本人报告；采用世界裁决仍走原plan及采用核对',
      { kind: 'delivery_publication', taskId: row?.taskId ?? null });
  }
  return { ...value, kind: 'plan', publish, supersede, tasks: [{ id: nextTaskId, kind: 'narrate', dependencies: [], sourceIds: [], closeTurn: true }] };
}

export function declareNearbyReply(plan,{enabled,hasExistingTasks}) {
  if(!enabled||hasExistingTasks||plan.tasks.length!==1||!Array.isArray(plan.convey?.recipients)||plan.convey.recipients.length!==1||
    plan.publish.length||plan.supersede.length||plan.review?.length||plan.adoptionReviews!==undefined||
    plan.requestReview!==undefined||plan.finish!==undefined)return;
  const [actor]=plan.tasks,[recipient]=plan.convey.recipients;
  if(actor.kind!=='actor'||actor.mode!=='react'||actor.actorId!==recipient?.actorId||actor.dependencies.length||!/^t[1-9]\d*$/.test(actor.id))return;
  const narrative={id:`t${BigInt(actor.id.slice(1))+1n}`,kind:'narrate',dependencies:[actor.id],sourceIds:[],closeTurn:true};
  plan.tasks=[actor,narrative];
  return{actorTaskId:actor.id,narrativeTaskId:narrative.id};
}

export const DELIVERY_COMMAND_RULE = '原完整请求已有结果或确到新选择时，可用交付命令{"kind":"deliver","publish":[],"supersede":[]}。publish只列必要本人报告，supersede只列你决定取代的任务ID；两数组省略各表示空，不自动发表或取代。可另给review数组核影响、requestReview数组核原话；payload.requestReview是只读{version,items}快照，不是输出形状。宿主仅补唯一ID的闭合narrate，不用你手排正文任务/ID/依赖。命令不执行NPC新attempt、不采用世界裁决、不自动丢未解任务；正文仍独立生成/coordinate并由你finish验读。原等待/共同动作未完成则继续原plan，不用deliver掩盖遗漏。';
export const RULING_DELIVERY_PLAN_RULE = '还有待采用裁决。publish只要含裁决后果，就输出完整kind:"plan"，不要用kind:"deliver"（仅发表人物报告）。若核对完整玩家原话后，采用并发表结果即可交回，tasks中可同时排{"id":"用nextTaskId的值","kind":"narrate","dependencies":["实际依赖的裁决ID"],"sourceIds":[],"closeTurn":true}；publish逐项写裁决taskId与effectIndex，按原规则补采用核对。仍欠动作或本人答复则先继续，不排交付；正文由独立叙事和下一次验读交回，不在本次finish。';
export const NEARBY_ASK_RULE='若原完整输入只需要一位有directSpeechTargets依据的人物当前答复，优先使用{"kind":"ask_nearby","quote":"完整逐字input.text","recipient":{"actorId":"原目标","contactSourceId":"原接触来源"}}。宿主机械送原话、建本人react及等待答复的闭合正文，不重复裁听见。它不适用于尚需真的走动、工作、交接给多人或等候完成，也不要求人物答应。';

export const NEARBY_REPLY_RULE='你是唯一主持。已选本轮仅收当前近旁答复。按原input、本人proposal和实际材料核答复；确有来源的既往亲见、眼下直接可见和带归属的转述可说，但本次未采用的查看、写入、取用等attempt不证“刚才已做”。若本人把没有依据的新操作当成已经做过，且原意只求答复，输出{"kind":"retry_nearby_reply","priorQuote":"答复中有问题的逐字引句"}，由同本人按原已收到的问题重答，不代写其台词、不安排玩家等待。合法答复输出{"kind":"plan","tasks":[],"publish":[{"taskId":"本人回复任务ID"}],"supersede":[]}；既有闭合正文会接续，不新建narrate。本人沉默可交付实际未答。若原意仍有已授权行为待处理或收到实际新问题/风险，先取代闭合正文再按原请求恢复规划。查旧依据沿原query。';

export const NEARBY_REPLY_CORRECTION_RULE='你只改自己未发表的一段近旁台词。nearbyReplyCorrection.priorSpeech是原段；priorQuote定位需要核对的原文，不是新事实。按本人原已收到的当面问话和可读材料改这段：区分本人有依据的过去亲见、眼前直接可见与需要实际执行的检查。无依据就说明所知范围；其他有据内容保留。只输出JSON {"kind":"reply_revision","text":"该段完整替换文字"}，不重抽意愿、动作、信念、接收者或其他台词。需查证可用原query。';
