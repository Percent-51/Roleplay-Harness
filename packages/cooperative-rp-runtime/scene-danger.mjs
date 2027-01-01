import { fail, keys, text } from './protocol.mjs';
import { intakeNeedLevels } from './resource-purchases.mjs';

const fields=['cue','reach','obstruction','opening'];
const values={cue:['sound','blood','none'],reach:['direct','blocked'],obstruction:['clear','restricted'],opening:['observed','none']};
const parts=['头部','躯干','左臂','右臂','左腿','右腿'];
const tiers=['轻伤','中伤'];
const needLevels=['舒适','偏低','告急','崩溃'];

export function validateSceneDanger(work,{fields:keys,entity,invalid}){
  const p=work.sceneDanger, path='work.sceneDanger';
  if(!Object.hasOwn(work,'sceneDanger'))return;
  keys(p,['nodeId','actorId','reactionMinutes','thresholds','randomAmplitude','woundWeights','needWeights','seed','latentMinutes'],path);
  entity(p.actorId,'person',`${path}.actorId`);
  if(!work.worldNodes?.some(node=>node.id===p.nodeId&&node.changes.some(row=>row.actorId===p.actorId&&row.onArrival)))
    invalid(path,'来源须绑定已定义且可在抵达时亲见的固定节点人物变化');
  if(![p.reactionMinutes,p.latentMinutes].every(n=>Number.isSafeInteger(n)&&n>0) ||
    !Array.isArray(p.thresholds)||p.thresholds.length!==4||p.thresholds.some((n,i)=>!Number.isFinite(n)||i>0&&p.thresholds[i-1]>=n)||
    !Number.isFinite(p.randomAmplitude)||p.randomAmplitude<0||typeof p.seed!=='string'||!p.seed.trim())invalid(path,'反应时间、阈值、随机流或潜伏时长无效');
  keys(p.woundWeights,tiers,`${path}.woundWeights`);
  if(tiers.some(tier=>!Number.isFinite(p.woundWeights[tier])||p.woundWeights[tier]<0))invalid(`${path}.woundWeights`,'须提供非负伤势权重');
  if(Object.hasOwn(p,'needWeights')){
    if(!work.resourcePurchases?.consumption)invalid(`${path}.needWeights`,'须先配置食水消耗及饥渴档位');
    keys(p.needWeights,needLevels,`${path}.needWeights`);
    if(needLevels.some(level=>!Number.isFinite(p.needWeights[level])||p.needWeights[level]<0))
      invalid(`${path}.needWeights`,'须提供四档非负饥渴权重');
  }
}

// 对齐上游的游戏随机流（FNV-1a 种子、xorshift32）；只在采用新危险时消耗一次。
export function seededSceneDraw(seed){
  let value=0x811c9dc5;
  for(let i=0;i<seed.length;i++)value=Math.imul(value^seed.charCodeAt(i),0x01000193)>>>0;
  return nextDraw(value||0x6d2b79f5);
}
function nextDraw(value){
  value^=value<<13;value^=value>>>17;value^=value<<5;
  return (value>>>0)||0x6d2b79f5;
}

export const initialSceneDanger = () => ({ rng:null,wounds:{},exposure:null,contacts:[] });

export function sceneDangerView(work,state){
  const p=work.sceneDanger;
  if(!p)return;
  const playerId=work.play.playerEntityId, locationId=state.locationId;
  const subject=state.worldChanges.find(row=>row.id===p.nodeId)?.subjects.find(row=>row.actorId===p.actorId);
  if(subject?.outcome!=='ceased_living'||(!subject.observationSourceId&&!subject.arrivalObservationSourceId)||
    !locationId||state.actors[p.actorId]?.locationId!==locationId||state.actors[playerId].alive===false)return;
  const isCurrent=row=>row.kind==='event'&&row.time===state.time&&row.entityIds.includes(locationId)&&
    row.readerVisible&&row.knownBy.length===1&&row.knownBy[0]===playerId;
  const scene=state.records.find(row=>row.id===state.sceneDanger.sceneSourceId&&isCurrent(row));
  const asSource=({id,text})=>({id,text});
  // The first source of an observe_now publication is the host's per-task marker.
  // It is only a grouping key; never include that marker itself or other tasks from the same minute.
  const marker=scene?.sourceIds[0];
  const companions=marker?state.records.filter(row=>row.id!==scene.id&&row.sourceIds[0]===marker&&isCurrent(row)).map(asSource):[];
  return {actorId:p.actorId,locationId,at:state.time,reactionMinutes:p.reactionMinutes,
    ...(scene?{source:asSource(scene)}:{}),...(companions.length?{companionSources:companions}:{})};
}

export function recordSceneDangerObservation(work,state,task,effect,sourceId){
  if(!work.sceneDanger||task.phase!=='observe_now')return;
  const view=sceneDangerView(work,state);
  if(view&&effect.entityIds.includes(view.actorId)&&effect.entityIds.includes(view.locationId)&&
    effect.observers.length===1&&effect.observers[0]===work.play.playerEntityId)state.sceneDanger.sceneSourceId=sourceId;
}

const SCENE_DANGER_EVIDENCE_RULE = '逐项判断引句是否支持取值，不只检查出现在当前原文。cue 要有此次行动相关的声响／血迹依据；未见新危险不等于二者都没有，行动前安静也不证明发声后仍无声音。先分清此刻实际已见、动作会产生的新线索、以及新线索能否传到危险主体。候选里有轻响不等于对方听到；没有观察到反应也不能推出没有线索。动作若改变相对位置或阻隔，旧几何关系不能直接沿用。reach 要由相对位置、距离或实体阻隔判断是否能够近身；没有朝这里移动不等于够不到，近前没横挡也不等于能够到。obstruction 核实际动作空间，opening 核是否真能退让；看不清不是有，也不是没有。';
export const SCENE_DANGER_SEQUENCE_RULE = '明确先单独发声、再原地用时或等待时，不把二者合派 act。确可独立实际发出的声音先按原 speech 核发声与实际接收；没有确证听众时可只交玩家亲知的发声尝试，不将话送给在场非活人，这一步不写物理状态或耗时。随后由实际已经发表的声响及当下实见取据：声音有没有传到危险主体、是否能近身、原话的时间与停点；不能用发声前静止或安静证明等待安全。缺实证先补确可取得的新现场，已经观察仍未知且没有新来源，就交回未发生的后段，不用相同分派期待下次出现新证据。';
export const SCENE_DANGER_RULE = 'sceneDanger 是本地已亲见的非活人危险。实际改变玩家身体位置或活动的 act 不能报零分钟。用时玩家裁决须给 dangerAssessment:{sourceId,cue,reach,obstruction,opening,part,evidence:{cue,reach,obstruction,opening}}；顶层 sourceId 必须是 sceneDanger.source.id，不是人物 ID。每项 evidence 用该 source 的逐字引句，或用 {sourceId,quote} 引 source 或 companionSources 中具体一项。cue=sound/blood/none，reach=direct/blocked，obstruction=clear/restricted，opening=observed/none，part=头部/躯干/左臂/右臂/左腿/右腿。'+SCENE_DANGER_EVIDENCE_RULE+
  '仅核条件，不写咬伤、失败或感染结果，由采用时结算。缺来源或条件时返回 coordinate/scope_change，列危险主体、当前地点及实际可读来源，指出确切缺项；已补查仍未知也直说，不引用旧时刻或硬填。';
export const SCENE_DANGER_NO_SOURCE_RULE = 'sceneDanger.source 缺失：本地危险仍在，但没有可用的当前危险观察。仍可核单纯零分钟的已授权观察或交流。若本任务需用时或改变玩家实际位置或活动，即使人留在原处，也不交 ruling 成功、部分成功或零分钟假动作。直接返回 {"kind":"coordinate","reasonCode":"scope_change","question":"缺当前危险观察，指出原授权范围内待核的实际条件","entityIds":["sceneDanger.actorId的实际值","sceneDanger.locationId的实际值"],"sourceIds":[]}。不要填占位 ID。旧门态、同分钟的普通视野或未发表的动作后果都不能替当前危险来源。只交缺项，不替玩家转向、照明、移动或查证。';
export const SCENE_DANGER_ADOPTION_RULE = 'dangerAssessment 还未采用。先逐项比对该候选与 sceneDanger.source／companionSources。'+SCENE_DANGER_EVIDENCE_RULE+
  '任一项缺证据先取代该候选，不发表、不视为动作成功。确有另外可取得的现场依据才按原 observe_now 补查；已查仍未知就用请求核对的 blocked 交代未做成，不把它填作 reach:blocked。均有实证才按下述单独采用。';
export const SCENE_DANGER_CUE_REVIEW_RULE = 'sceneDangerCueReviewTaskIds 中是尚未采用、会写实际状态的危险动作。先通读候选后果及裁决依据，核这次动作是否会新产生声音或血迹；新线索不是已发表的事实。可采用时，该任务首条 publish 内给 dangerCue：没有新线索为 {"kind":"none"}（不表示现场无声）；有则用 {"kind":"sound","effectIndex":0,"quote":"候选后果中的逐字引句","transmission":"reaches"}（血迹用 blood，索引换实际值）。transmission=reaches 须有当前实据支持传到危险主体，且和 dangerAssessment.cue 一致；确实隔绝才用 transmission=blocked，没有其它相关线索才核 cue:none。裁决只说对方没动、引行动前安静，或者只说自己听见轻响，均不能确定传达。候选没写线索但裁决依据说有，也先取代核清。若线索传达、动作后的近身或退步仍不能确定，取代候选；只在可独立核定且为原话授权时另裁前段，否则 blocked 交回，不发表成功，不把候选引句当新现场。若只取代一份独立玩家动作、不再采用或派其他行为，该 blocked 可引仍在当前同地同分钟的 sceneDanger.source 或 companionSources，不必为本轮核对重看；这不能签 handled。';
export const SCENE_DANGER_OBSERVATION_RULE = 'sceneDangerObservation 只提示本地已有的观察对象及位置，不证明此刻能看清。只裁原话授权的当前位置当下视听；分开写可感知的声响／血迹、相对位置及近身阻隔、动作空间和可用退让处。看见不等于够到，没看见人不等于整条路安全。确实可感知且有关的危险观察关联该人物和当前地点，其他路线／遮挡观察关联当前地点；无法确定就直说，不替玩家探路或令人物行动。';
export const SCENE_DANGER_EVIDENCE_REPAIR_RULE = 'repair.details.field 是本次未通过的危险条件，allowedSourceIds 是当前观察可引用范围，不是这些记录支持该取值的保证。只用 sceneDanger.source 或 companionSources 核原文；旧门态、人在门外、尚未有人追来都不能替当前退路或可及性。若没有足够证据，不保被拒稿的“成功”或改找相近字样：返回 coordinate/scope_change，列当前来源 ID 和所缺的具体条件，保原玩家范围。';

export function needsSceneDangerCueReview(task){
  return task.playerScope?.kind==='act'&&task.result?.dangerAssessment&&
    task.result.stateChanges.some(change=>change.condition!==undefined);
}

export function sceneDangerAdoptionView(task){
  const assessment=task.result.dangerAssessment;
  return {taskId:task.id,action:task.playerScope.quote,time:task.baseTime,
    checks:fields.map(field=>{
      const evidence=assessment.evidence[field];
      const [sourceId,quote]=typeof evidence==='string'?[assessment.sourceId,evidence]:[evidence.sourceId,evidence.quote];
      return {field,value:assessment[field],sourceId,quote};
    })};
}

export const SCENE_DANGER_SINGLE_ADOPTION_RULE=`你是主持。这一步只审 dangerAdoption.taskId 的危险动作候选，不替裁决补事实，也不先派下一步。
先读完整 input、候选 tasks 中的行动及后果。逐项对照 dangerAdoption.checks 和 sceneDanger.source 或 companionSources 的全文：引文实际说了什么，是否足以证明这个取值适用于本动作的范围和时段？看不清的距离或“玩家伸手够不到他”不能证明他够不到玩家；看不见动作不等于没有可传达的声音；观察用的缝不能证明能沿另一段走廊退让。原文确有此句不等于取值有证。别从动作候选、旧时刻或别人的私见补当前玩家证据。
全部成立才核候选是否会新产生声音或血迹。没有新线索时首条 publish 带 dangerCue:{"kind":"none"}，这不能代替前四项。有新线索则用 {"kind":"sound","effectIndex":0,"quote":"候选后果中的逐字引句","transmission":"reaches"}，血迹用 blood，确证传不到才用 blocked；索引取实际值，传达须有当前实据并与候选 cue 一致。
仅输出一个顶层 plan，不包 role、payload 或 plan 字段。可采用时 tasks、supersede 均为空，publish 只列本候选的实际后果索引，首项带 dangerCue。不同批派正文、不同时发其他候选或 finish。否则不发表该候选。只有确实能取得不同的现场证据才用原 observe_now 另取，不重问同一视角；没有新证则交回未执行的动作。
取代候选且没有其他待办时，交 {"kind":"plan","supersede":["危险候选ID"],"publish":[],"tasks":[{"id":"nextTaskId的实际值","kind":"narrate","dependencies":[],"sourceIds":[],"closeTurn":true}],"requestReview":[{"requestQuote":"未执行动作的原话逐字片段","status":"blocked","evidence":[{"sourceId":"实际已发表的证据ID","quote":"说明条件不足的逐字引句"}]}]}。按原话逐字片段覆盖整条输入：已完成的观察用 handled 和其实际已发表引句，未执行的动作与限制用 blocked；未执行不能签 handled。requestReview 只能是这种核对项数组，不输出对象、理由清单、检查列表或只读快照，不引未采用候选。正文只交代什么未知、没做什么、现在站哪。原结构修订时也重交同一顶层形状。`;

export function checkSceneDangerCuePublication(task,danger,row){
  const cue=row.dangerCue, required=danger?.view&&needsSceneDangerCueReview(task);
  const reject=(message,reason)=>fail('PLAN_INVALID',message,{kind:'scene_danger_cue',taskId:task?.id,reason});
  if(!required){
    if(cue!==undefined)reject('dangerCue 只用于带状态变化的危险动作首条发表','unexpected');
    return;
  }
  if(cue===undefined)reject('先核此次动作候选会不会产生新声响或血迹，首条 publish 须带 dangerCue；未知不发表','missing');
  keys(cue,cue?.kind==='none'?['kind']:['kind','effectIndex','quote','transmission'],'publish.dangerCue');
  if(cue.kind==='none')return;
  const effect=Number.isSafeInteger(cue.effectIndex)&&task.result.effects[cue.effectIndex];
  if(!['sound','blood'].includes(cue.kind)||!effect?.readerVisible||effect.channel!=='observed'||
    typeof cue.quote!=='string'||!cue.quote.trim()||!effect.text.includes(cue.quote))
    reject('新声响或血迹须逐字引自该危险候选内玩家可见的观察后果，不是引用旧观察','invalid_excerpt');
  if(!['reaches','blocked'].includes(cue.transmission))
    reject('新线索的传达未确定，取代候选，不发表','transmission_unknown');
  const assessed=task.result.dangerAssessment.cue;
  if(cue.transmission==='reaches'?assessed!==cue.kind:assessed===cue.kind)
    reject('候选写了动作产生的新线索，其传达与 dangerAssessment.cue 不一致；没有当前实证时取代候选，不发表','cue_mismatch');
}

export function prepareSceneDanger(work,state,task,result,code='RULING_INVALID'){
  if(!work.sceneDanger)return;
  const playerId=work.play.playerEntityId;
  const playerAction=task.includePlayerAction&&task.actingEntityIds.includes(playerId);
  const a=result.dangerAssessment;
  const reject=message=>fail(code,message,{kind:'scene_danger',taskId:task.id});
  const changesPlayer=task.playerScope?.kind==='act'&&result.stateChanges.some(change=>change.entityId===playerId);
  const view=playerAction&&(result.advanceMinutes>0||changesPlayer)?sceneDangerView(work,state):undefined;
  if(view&&result.advanceMinutes===0)
    reject('现场危险中，实际改变玩家物理位置或活动不能按零分钟采用；据当前证据裁实际耗时，条件仍未知则交协调，不提交该动作');
  const deadline=state.sceneDanger.exposure?.deadline;
  const deathAt=playerAction&&result.advanceMinutes>0&&
    deadline!==undefined&&deadline<=task.baseTime+result.advanceMinutes?deadline:null;
  if(deathAt!==null&&task.baseTime!==state.time)reject('本世终点须从当前已采用时刻核，旧用时候选不能跨潜伏边界');
  if(!view){if(a!==undefined)reject('只有本地实际用时的玩家步骤可核当前危险');return {at:deathAt,kind:'death'};}
  if(task.baseTime!==view.at||!view.source||a?.sourceId!==view.source.id){
    const reason=task.baseTime!==view.at?'action_time_stale':!view.source?'current_source_missing':'anchor_id_mismatch';
    fail(code,'危险核验须引用本地点、当前时刻最后实际发表给玩家的现场',{
      kind:'scene_danger',taskId:task.id,field:'sourceId',reason,
      allowedSourceIds:view.source?[view.source.id,...(view.companionSources??[]).map(source=>source.id)]:[],
    });
  }
  keys(a,['sourceId',...fields,'part','evidence'],'dangerAssessment');
  keys(a.evidence,fields,'dangerAssessment.evidence');
  const sources=new Map([view.source,...(view.companionSources??[])].map(source=>[source.id,source.text]));
  for(const key of fields){
    const evidence=a.evidence[key], label=`dangerAssessment.evidence.${key}`;
    if(typeof evidence!=='string')keys(evidence,['sourceId','quote'],label);
    const [sourceId,quote]=typeof evidence==='string'?[view.source.id,evidence]:[evidence.sourceId,evidence.quote];
    const reason=!values[key].includes(a[key])?'invalid_value':
      !sources.has(sourceId)?'source_not_current':
      !sources.get(sourceId).includes(text(quote,label))?'quote_not_found':undefined;
    if(reason)fail(code,'危险条件须确定且逐项引用当前现场原文；未知先补观察',{
      kind:'scene_danger',taskId:task.id,field:key,reason,allowedSourceIds:[...sources.keys()],
    });
  }
  if(!parts.includes(a.part))reject('危险反应身体部位无效');
  if(!result.effects.length)reject('采用危险步骤须有可核对的原行动候选出口');
  const at=view.at+view.reactionMinutes;
  if(!Number.isSafeInteger(at))reject('反应时刻越界');
  const reaction=a.cue!=='none'&&a.reach==='direct'&&result.advanceMinutes>=view.reactionMinutes?at:null;
  if(deathAt!==null&&(reaction===null||deathAt<=reaction))return {view,at:deathAt,kind:'death'};
  return {view,at:reaction,kind:'danger'};
}

export function applySceneDeath(materials,task,danger,requestId){
  const {work,state}=materials, playerId=work.play.playerEntityId;
  state.time=danger.at;
  state.actors[playerId].alive=false;
  state.actors[playerId].condition='本世已结束';
  const record=materials.add({kind:'event',text:'你的意识断了。这一世结束了。',entityIds:[playerId,state.locationId],
    sourceIds:[state.sceneDanger.exposure.sourceId],knownBy:[playerId],public:false,readerVisible:true});
  state.sceneDanger.death={requestId,taskId:task.id,at:danger.at,sourceId:record.id};
  return record.id;
}

export function applySceneDanger(materials,task,danger,requestId){
  const {state,work}=materials, {sceneDanger:p}=work, a=task.result.dangerAssessment;
  const risk=state.sceneDanger, playerId=work.play.playerEntityId;
  const roll=risk.rng===null?seededSceneDraw(p.seed):nextDraw(risk.rng);
  const ability=(a.obstruction==='restricted'?-2:0)+(a.opening==='observed'?2:0);
  const woundPenalty=Object.values(risk.wounds).reduce((sum,wound)=>sum+p.woundWeights[wound.tier],0);
  const needs=p.needWeights?intakeNeedLevels(work,state,danger.at):undefined;
  const needPenalty=needs?Object.values(needs).reduce((sum,level)=>sum+p.needWeights[level],0):0;
  const score=ability-woundPenalty-needPenalty+(roll/0x100000000*2-1)*p.randomAmplitude;
  const rank=p.thresholds.filter(threshold=>score>=threshold).length;
  const tier=rank===0?'中伤':rank<=2?'轻伤':null;
  const penetration=rank<=1, previous=risk.wounds[a.part];
  const deadline=danger.at+p.latentMinutes;
  if(penetration&&!Number.isSafeInteger(deadline))fail('RULING_INVALID','潜伏期时刻越界',{taskId:task.id});
  const name=work.entities.find(row=>row.id===p.actorId).name;
  state.time=danger.at;
  risk.rng=roll;
  if(tier&&(!previous||tiers.indexOf(previous.tier)<=tiers.indexOf(tier)))risk.wounds[a.part]={tier,at:danger.at};
  const sourceIds=[...new Set([a.sourceId,...Object.values(a.evidence).flatMap(entry=>typeof entry==='string'?[]:[entry.sourceId])])];
  const visible=materials.add({kind:'event',text:`${name}发起近身咬击。${penetration?`你的${a.part}被咬伤。`:
    tier?`你避开了咬击，但${a.part}受了轻伤。`:'你避开了这次咬击。'}`,sourceIds,
    entityIds:[playerId,p.actorId,danger.view.locationId],knownBy:[playerId],public:false,readerVisible:true});
  if(penetration&&!risk.exposure)risk.exposure={sourceId:visible.id,at:danger.at,deadline};
  risk.contacts.push({requestId,taskId:task.id,at:danger.at,sourceId:visible.id,assessment:a,score,rank,penetration,
    ...(needs?{needs,needPenalty}:{})});
  return visible.id;
}
