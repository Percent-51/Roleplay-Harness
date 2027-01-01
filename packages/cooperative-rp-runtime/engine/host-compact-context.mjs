// 模型工作面投影；不改 Materials、世界账、任务、trace 或查询读权。
import { copy } from '../protocol.mjs';
import { reasoningFlow } from '../reasoning.mjs';
import { requestReviewFinishReason } from '../request-review.mjs';

function references(value, ids) {
  if(!value||typeof value!=='object')return;
  if(Array.isArray(value)){for(const row of value)references(row,ids);return;}
  for(const [key,row] of Object.entries(value)) {
    if(key==='sourceId'&&typeof row==='string')ids.add(row);
    else if(key==='sourceIds'&&Array.isArray(row))for(const id of row)ids.add(id);
    else references(row,ids);
  }
}

export const COMPACT_HOST_RULE = `你组织当前一轮，不写玩家正文，不代角色决定。读完整 input 与当前现场；已采用事实、候选结果、人物提案分开。未建模普通细节可以自然演绎并沿原 scene 登记；未知不等于不存在。余额、库存、物品、位置、版本、送达与本人知情只按原程序账和来源。
只返回一个完整 JSON。原 plan 形状：{"kind":"plan","tasks":[],"publish":[],"supersede":[]}。新增任务用 nextTaskId：actor{id,kind:"actor",actorId,mode:"act"|"react",dependencies:[],sourceIds:[]}；adjudicate{id,kind:"adjudicate",question,actingEntityIds:[],proposalTaskIds:[],includePlayerAction,dependencies:[],sourceIds:[]}；narrate{id,kind:"narrate",dependencies:[],sourceIds:[],closeTurn:true}。playerScope省略时程序绑定真实本轮输入；需分段/明确等待终点时再用{kind:"act"|"speech"|"wait",quote,untilQuote?}。不复制只读 status/baseVersion/result。
普通 input 不自动是已送台词，communications 已实送不重复。NPC 自主答复或尝试必须本人 actor；人物 speech 是提案，attempt 是尝试，均不冒作已完成。纯同地发言的唯一首批 speech 裁决可用 replyAfterDelivery 指定实际听者，实送后才由本人答。动作加问话仍是 act，不用此捷径。
给actor的sourceIds只指本人真实可读材料，主持私有依据不成为人物知情；程序安全剥离无权附带引用。任务ID放dependencies，sourceIds指已产生的可读材料或依赖任务，不猜未来material序号。
可一次排 DAG：adjudicate/actor → 依赖全部前置工作的 narrate(closeTurn)。publish 人物用 {taskId}，裁决用 {taskId,effectIndex}；同plan新任务只是未来发表意向，程序等真实结果后核验并物化完整后果，不提前采用或送达。后续不用重复publish；adoptionReviewTargets只核实际结果。已有交付任务后要插新工作，先supersede原正文。
仅发表本人报告并安排正文可用 {"kind":"deliver","publish":[],"supersede":[]}；它不采用裁决。已有正文仅作验读，用 plan.finish:{narrativeTaskId,accepted:true}，仍待办/局面变更则不 finish。修订按原 revision 目标，不重演旧草稿。
长期设定和旧档案只给目录，缺会改变判断的依据时用 {"kind":"query","queries":[{"question":"具体缺口","purpose":"本步用途","version":本次payload.version,"sourceIds":["准确来源ID"]}]}；也可用 entityIds 或只给自然 question/purpose。读实际 queryReplies 原文，空结果保未知；不从目录猜事实，不因未预填而拒演。`;

export function compactHostPacket(packet, {allMaterials,requestId,mode}) {
  if(packet.role==='adjudicate')return compactAdjudicatePacket(packet,{requestId,mode});
  if(packet.role!=='host'||!reasoningFlow(mode,packet.payload).compactHost)return packet;
  const p=copy(packet.payload), needed=new Set();
  // 只收当前证据，不递归追全部历史来源图。
  for(const [key,value]of Object.entries(p))if(!['work','materials','materialIndex','tasks'].includes(key))references(value,needed);
  for(const task of p.tasks??[])if(task.status!=='superseded')references(task,needed);
  for(const reply of p.queryReplies??[])for(const item of reply.result?.items??[])needed.add(item.id);
  const previous=[...allMaterials].reverse().find(row=>row.id.includes(':material:')&&!row.id.startsWith(`${requestId}:material:`));
  const previousPrefix=previous?.id.slice(0,previous.id.lastIndexOf(':material:'));
  const currentIds=new Set([p.work?.play?.playerEntityId,p.current?.[p.work?.play?.playerEntityId]?.locationId]);
  const latest=new Map();
  for(const row of allMaterials)if(row.kind==='state')for(const id of row.entityIds??[])if(currentIds.has(id))latest.set(id,row.id);
  for(const id of latest.values())needed.add(id);
  const supplied=new Set((p.materials??[]).map(row=>row.id));
  p.materials=allMaterials.filter(row=>supplied.has(row.id)&&(needed.has(row.id)||
    row.id.startsWith(`${requestId}:material:`)||previousPrefix&&row.id.startsWith(`${previousPrefix}:material:`)));
  const full=new Set([...p.materials,...(p.queryReplies??[]).flatMap(row=>row.result?.items??[])].map(row=>row.id));
  // 原资料库不删；默认只给设定目录和当前相关实体的最近索引，旧历史按实体/自然问题补查。
  const directory=new Map();
  for(const row of allMaterials)if(row.entityIds?.some(id=>currentIds.has(id)))directory.set(row.kind,row.id);
  p.materialIndex=allMaterials.filter(row=>!full.has(row.id)&&row.kind!=='setting'&&[...directory.values()].includes(row.id))
    .map(row=>({id:row.id,kind:row.kind,entityIds:row.entityIds}));
  const settings=new Map();
  for(const row of allMaterials)if(row.kind==='setting')for(const id of row.entityIds??[])settings.set(id,(settings.get(id)??0)+1);
  p.settingDirectory=[...settings].map(([entityId,sourceCount])=>({entityId,sourceCount}));
  p.archive={sources:allMaterials.length,instructions:'未列旧档仍保原库，按准确entityIds/sourceIds或自然question补查，不全量重扫。'};
  if(p.work){
    const w=p.work;
    p.work={id:w.id,version:w.version,title:w.title,play:w.play,guideSourceId:'work:guide',narrative:w.narrative,
      entities:(w.entities??[]).map(({id,name,kind})=>({id,name,kind})),characters:w.characters,
      ...(w.movement?{movement:{locationIds:(w.entities??[]).filter(row=>row.kind==='place').map(row=>row.id),guideSourceId:'work:guide'}}:{}),schedule:w.schedule};
  }
  if(p.workProgram){const program=p.workProgram;
    p.workProgram={id:program.id,version:program.version,guideSourceId:'work:program-guide',
      actions:(program.actions??[]).map(({id,description})=>({id,description})),views:program.views};}
  // 旧正文/草稿不进入默认视野；准确修订引句仍由原 revision 目标供给。
  p.tasks=(p.tasks??[]).map(row=>{if(row.status!=='superseded')return row;
    const {result,adoptionReview,createdStates,...task}=row;return {...task,resultOmittedReason:'superseded_not_reusable'};});
  p.materialReadPolicy='materials是当前/前轮与当前任务引用的原文；目录仅定位，旧设定沿query读原文。省略不代表不存在，当前状态不从旧档覆盖。';
  p.executionFlow=reasoningFlow(mode,p);
  const final=Boolean(p.narrativeReview);
  // 修订/专门阶段保原窄指令；普通开放阶段用薄协议，不叠所有常驻能力规则。
  const phase=['repair','narrativeReview','adoptionReviewTargets','sameStartSpeechWindow','independentWorkWindow',
    'currentIndependentWorkWindow','waitScopeCorrection','playerDecisionBoundary','worldHandoff','sceneDanger',
    'saleAdoption','residenceAdoption','speechReviewQueue','checkoutCheckpoint','pendingObservationReports'];
  const special=phase.some(key=>p[key]!==undefined&&( !Array.isArray(p[key])||p[key].length));
  if(!special)p.instructions='按当前 tasks/currentWork 选择眼前必要阶段；完整原意可交付就同 plan 排正文。只问已知状态直接排正文，不为了流程再裁一次。';
  let rule=COMPACT_HOST_RULE+(special?'\n本步专用核对按 payload.instructions 和对应目标执行。':'');
  if(final)rule+='\n这是当前正文的轻量验读，不重新规划世界：只核实际材料与正文差额；正确即 finish，错误仅定位修订。';
  // 同一句背景主体规则保一次，销售/场景详细协议仍在原 payload。
  // 本人边界已在payload.backgroundPersonAgency，不在definition重复整块。
  if(p.sceneCreation&&!final)rule+='\n'+p.sceneCreation;
  if(p.effectActorshipReview)rule+='\n逐后果主体采用核：adoptionReviews[].effects[].actingEntityIds 列实际行动者；不代未登记人物选意愿。';
  rule+='\nwork.guideSourceId 按原query读取作品原则/路线原契约；workProgram.guideSourceId 读动作完整schema及规则。不凭短目录填参数或猜道路；资料已查够则直接处理。作者guide不成为发生事实或人物知情。';
  return {...packet,rule,payload:p};
}

const COMPACT_ADJUDICATE_RULE=`你裁本任务当前已授权阶段，不写正文，不代玩家或NPC选新动作。普通细节可按现场合理生成，未列不代表不存在；旧资料/猜测不当已发生事实。
playerInput是完整真实原话，task.playerScope只定位范围。只核尚未发生阶段；已送communications、已发表台词和已采用动作不重做。NPC自主动作须本任务实际proposals.attempts，intention/goals/question不新增授权；NPC台词逐字取当前未发表speech，听众不超recipients且须真实渠道。无提案不裁NPC新动作或发言。玩家问法/意愿不授权操作或等到NPC完成；缺范围或实际提案用coordinate交回。已明确联合行动可连续裁当前真实阶段，不要求身体微步骤。
entityCatalog为稳定ID目录，不证拥有或知情。stateChanges只写实际变化，位置只能合法place；物理变化须effectIndex指本实体observed，真实被动影响按passive；旁观者不为重述旧姿态改状态。普通新地点/物件沿sceneCreation登记，不能瞬移或补新能力直接促成成功。
每个effect分别列真实观察者/听众；途中亲见不投递给只看见抵达的人，离屏本人所见仍把本人列observers。readerVisible:true须player可见，唯一例外是player自己的told；作者/目录不授人物知识。时间按实际授权阶段，已完成日程不重做；同一已采用窗口不复用扩时，不倒填旧观察。
缺会改变结论的旧依据时用原query:{kind:"query",queries:[{question,purpose,version:本次payload.version,sourceIds:[准确ID]}]}，也可entityIds或自然question/purpose。读queryReplies原文及原时点/读权，空结果保未知。不能自己补齐的组织问题用coordinate、reasonCode:"actor_proposal_required"|"shared_action_conflict"|"scope_change"|"source_gap"、question、entityIds、sourceIds。余额、库存、收据、版本、玩家授权及私密知情仍由原代码核验，文本不代账。`;

export function compactAdjudicatePacket(packet,{requestId,mode}) {
  if(packet.role!=='adjudicate'||!reasoningFlow(mode,packet.payload).compactHost)return packet;
  const p=copy(packet.payload);
  // 返工、专门阶段和复裁保持完整原协议；普通裁决只移除默认历史与重复通用说明。
  if(p.repair||p.priorRulings?.length||p.priorTimingRulings?.length||
    ![undefined,'observe_now'].includes(p.task?.phase))return packet;
  const needed=new Set();
  for(const [key,value]of Object.entries(p))if(!['materials','materialIndex','principles'].includes(key))references(value,needed);
  for(const row of p.sources??[])needed.add(row.id);
  for(const reply of p.queryReplies??[])for(const row of reply.result?.items??[])needed.add(row.id);
  const ids=new Set([...(p.task?.actingEntityIds??[]),...(p.proposals??[]).map(row=>row.actorId)]);
  for(const id of [...ids]){const at=p.entityStates?.[id]?.locationId??p.movement?.origins?.[id];if(at)ids.add(at);}
  for(const row of p.locationRoster??[]){ids.add(row.locationId);for(const occupant of row.occupants??[])if(occupant.actorId)ids.add(occupant.actorId);}
  const originals=p.materials??[],latest=new Map();
  for(const row of originals)if(row.kind==='state')for(const id of row.entityIds??[])if(ids.has(id))latest.set(id,row.id);
  for(const id of latest.values())needed.add(id);
  p.materials=originals.filter(row=>needed.has(row.id)||row.id.startsWith(`${requestId}:material:`)||
    row.kind!=='setting'&&row.kind!=='state'&&row.entityIds?.some(id=>ids.has(id)));
  const full=new Set(p.materials.map(row=>row.id)),directory=new Map();
  for(const row of originals)if(!full.has(row.id)&&row.kind==='setting')for(const id of row.entityIds??[])directory.set(id,(directory.get(id)??0)+1);
  p.settingDirectory=[...directory].map(([entityId,sourceCount])=>({entityId,sourceCount}));
  delete p.materialIndex;
  p.materialReadPolicy='materials/sources为本步原文；其余旧记录和长期设定仍在原库。缺依据沿query按准确ID/实体/自然问题读原文，不从目录猜事实或知情。当前状态不从旧档覆盖。';
  if(p.sceneSupplies&&p.ordinarySales)p.sceneSupplies.instructions=p.sceneSupplies.instructions.split(' ordinarySales明确启用时')[0];
  const lines=packet.rule.split('\n'),schema=lines.find(row=>row.startsWith('只返回JSON')||row.startsWith('返回一个完整JSON：'));
  // 原专项schema照旧：通信三态、scope、送达、购买/食水/放置等，不重复注入同段规则。
  const specialAt=lines.findIndex(row=>row.startsWith('通信三态分账：'));
  if(!schema||specialAt<0)return packet;
  const special=[...new Set(lines.slice(specialAt))].filter(row=>row!==p.backgroundPersonAgency).map(row=>row.startsWith('同地零分钟不合写')?
    '同地发言与原话明确授权的轻微动作可同次裁决，零分钟不强迫拆轮；物理变化须另列observed并关联effectIndex，台词不代完成，跨地点仍核原路线及分钟。':row);
  const observation=lines.find(row=>row.startsWith('task.phase为observe_now'));
  const rule=[COMPACT_ADJUDICATE_RULE,schema,...lines.slice(0,3),...(observation?[observation]:[]),...special].join('\n');
  return {...packet,rule,payload:p};
}

// 最终语义核交叙事岗位同次完成；这里只提出原 finish，所有原生 preflight/commit 仍执行。
export function combinedNarrativeFinish(payload, {mode,requiredReview=false}) {
  if(!reasoningFlow(mode,payload).combinedNarrativeClose||payload.repair||!payload.narrativeReview||
    payload.sceneDanger?.source||payload.playerDecisionBoundary||payload.worldHandoff||
    payload.narrativeReview.revisionHistory?.length||requestReviewFinishReason(payload.requestReview,payload.version,requiredReview))return;
  const rows=payload.tasks??[],target=rows.find(row=>row.id===payload.narrativeReview.taskId);
  if(target?.kind!=='narrate'||target.status!=='resolved'||!target.closeTurn||target.revisionOf||target.version!==payload.version)return;
  if(rows.some(row=>row.status!=='superseded'&&(row.status!=='resolved'||row.kind==='actor'&&
    !payload.publicationLedger.includes(`${row.id}:speech`))))return;
  if(['unresolvedTaskIds','incompleteAdoptedRulings','conflictingActors','unadoptedRulingIds'].some(key=>payload.handoffState?.[key]?.length)||
    (payload.currentWork?.unadoptedRulingIds?.length??0)||(payload.currentWork?.unpublishedSpeechTaskIds?.length??0)||
    payload.adoptionReviewTaskIds?.length||payload.speechReviewQueue?.length)return;
  return {kind:'plan',tasks:[],publish:[],supersede:[],finish:{narrativeTaskId:target.id,accepted:true}};
}
