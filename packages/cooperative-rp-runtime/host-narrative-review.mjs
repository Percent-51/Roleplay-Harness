// Evidence for the existing host decision, never a new narrative or actor input.
import { readFileSync } from 'node:fs';
import { CooperativeError, keys, list } from './protocol.mjs';
import { requestReviewFinishReason } from './request-review.mjs';

export function currentConversationReplies({task, turnTiming, boundary, publications, readable, tasks, applied, playerId}) {
  if (task?.closeTurn !== true || turnTiming.elapsedMinutes !== 0 || boundary ||
      publications.some(row => row.channel !== 'told')) return;
  for (const id of applied) if (tasks.get(id)?.playerScope?.kind !== 'speech') return;
  const sourceIds = publications.filter(row => readable.has(row.sourceId) && row.recipients.includes(playerId) &&
    tasks.get(row.taskId)?.kind === 'actor').map(row => row.sourceId);
  if (sourceIds.length) return {sourceIds};
}

export function directDialogueReviewView(payload, { tasks, applied, publications, playerId }) {
  const {work, narrativeReview:review, currentReplies, input, handoffState} = payload;
  if(!currentReplies||!review||!review.citations.length||review.citations.some(row=>row.fromCurrentTurn!==true)||
    review.revisionHistory||review.unpublishedSpeechTaskIds||review.requestReviewRequired||payload.repair||
    payload.worldHandoff||payload.sceneDanger||input.communications.length||tasks.size!==3||applied.size!==1||
    handoffState.unresolvedTaskIds.length||handoffState.incompleteAdoptedRulings.length||handoffState.conflictingActors.length)return;
  const draft=tasks.get(review.taskId), [deliveryId]=applied, delivery=tasks.get(deliveryId);
  if(draft?.closeTurn!==true||draft.revisionOf||draft.result.sourceIds.length!==review.citations.length||
    delivery?.playerScope?.kind!=='speech'||delivery.includePlayerAction!==true||delivery.actingEntityIds.length!==1||
    delivery.actingEntityIds[0]!==playerId||delivery.result.advanceMinutes!==0||delivery.result.stateChanges.length||
    delivery.result.completedScheduleIds.length||delivery.result.effects.length!==1)return;
  const reply=[...tasks.values()].find(task=>task.kind==='actor');
  const [hearing,...answers]=publications;
  if(reply?.mode!=='react'||reply.dependencies.length!==1||reply.dependencies[0]!==deliveryId||
    hearing?.taskId!==deliveryId||hearing.channel!=='told'||hearing.recipients.length!==1||
    hearing.recipients[0]!==reply.actorId||!answers.length||answers.length!==currentReplies.sourceIds.length||
    answers.some(row=>row.taskId!==reply.id||row.recipients.length!==1||row.recipients[0]!==playerId))return;
  // Judge the published reply, not the actor's as-yet unexecuted proposal or private deliberation.
  const {initial, facts, characters, schedule, ...reviewWork}=work;
  return {
    work:reviewWork,
    current:Object.fromEntries(Object.entries(payload.current).map(([id,{goals,...state}])=>[id,state])),
    tasks:payload.tasks.map(row=>{
      if(row.id!==reply.id)return row;
      const {result,...task}=row;
      return task;
    }),
  };
}

export function closedNarrativeReviewWorkView(payload,context) {
  const dialogue=directDialogueReviewView(payload,context);
  if(dialogue)return dialogue;
  const {tasks,applied,playerId}=context;
  const {narrativeReview:review,handoffState,currentWork}=payload;
  // The original host still completes this review; only unrelated profiles are projected.
  const requestReviewWorkset=['pending_review','stale_review'].includes(review?.requestReviewRequired)&&
    requestReviewFinishReason(payload.requestReview,payload.version)===review.requestReviewRequired;
  if(!review?.citations.length||review.citations.some(row=>row.fromCurrentTurn!==true)||
    review.revisionHistory||review.unpublishedSpeechTaskIds||(review.requestReviewRequired&&!requestReviewWorkset)||payload.repair||
    payload.worldHandoff||payload.sceneDanger||payload.input.communications.length||!applied.size||
    currentWork.unadoptedRulingIds.length||currentWork.unpublishedSpeechTaskIds.length||
    handoffState.unresolvedTaskIds.length||handoffState.incompleteAdoptedRulings.length||handoffState.conflictingActors.length||
    [...tasks.values()].some(task=>task.kind==='actor'))return;
  const draft=tasks.get(review.taskId);
  if(draft?.closeTurn!==true||draft.revisionOf||draft.result.sourceIds.length!==review.citations.length)return;
  const authorIds=new Set(payload.work.characters.map(actor=>actor.id));
  const involvedIds=new Set();
  const keepInvolved=ids=>{for(const id of ids??[])if(authorIds.has(id))involvedIds.add(id);};
  for(const id of applied){
    const task=tasks.get(id),result=task?.result;
    if(task?.kind!=='adjudicate'||task.includePlayerAction!==true||task.actingEntityIds.length!==1||
      task.actingEntityIds[0]!==playerId||result?.kind!=='ruling'||
      result.effects.some(effect=>effect.channel!=='observed')||
      result.scene?.people?.length||result.scene?.appearances?.length||
      result.stateChanges.some(change=>change.entityId!==playerId&&authorIds.has(change.entityId)))return;
    for(const effect of result.effects){keepInvolved(effect.entityIds);keepInvolved(effect.observers);}
  }
  const sources=new Map(payload.materials.map(row=>[row.id,row]));
  for(const reply of payload.queryReplies??[])for(const row of reply.result?.items??[])sources.set(row.id,row);
  for(const citation of review.citations){
    const source=sources.get(citation.sourceId);
    if(!source)return;
    keepInvolved(citation.knownBy);keepInvolved(source.entityIds);
  }
  const {characters,...work}=payload.work;
  return {work:{...work,...(involvedIds.size?{characters:characters.filter(actor=>involvedIds.has(actor.id))}:{})}};
}

// Trusted runtime asset. Only the exact dialogue delivery frontier receives these instructions.
const skillFile = new URL('./skills/dialogue-delivery/SKILL.md', import.meta.url);
const skillText = readFileSync(skillFile, 'utf8');
const skillBody = /^---\r?\nname: dialogue-delivery\r?\n[^]*?\r?\n---\r?\n([^]+)$/u.exec(skillText)?.[1].trim();
const sections = skillBody?.split(/^## (.+)$/mu).map(part => part.trim()) ?? [];
const [intro, evidenceHeading, evidence, writingHeading, writing, reviewHeading, review] = sections;
if (sections.length !== 7 || intro !== '' || evidenceHeading !== '共用证据' || writingHeading !== '叙事交付' ||
    reviewHeading !== '独立验读' || !evidence || !writing || !review)
  throw new CooperativeError('RUNTIME_ASSET_INVALID', '对话交付 Skill 缺少正确的元数据或岗位说明');
export const NARRATIVE_CURRENT_REPLY_RULE = `${evidence}\n${writing}`;
export const REVIEW_CURRENT_REPLY_RULE = `${evidence}\n${review}`;

export const NARRATIVE_SUBJECT_GROUNDING_RULE = "主体归属逐句以 playerRequest/input 与实际可读来源核准。关系称谓未明确绑定实体时保留原称谓，不凭 entities/人物目录、同场或相邻句子把它改成某个姓名；entityIds 只列涉及实体，不证明关系或由其中某人做过所述动作。对每个命名人物分别核行为主体、参与、地点与时点，不把其他人的动作接到其名下。当前状态不等于玩家亲见，旧场景/旧姿态不证明正在做、已离开、尚未回来；尚无新观察也不证明离场或缺席。未采用提案只作候选，台词保说话归属。人物关系或当前去向缺依据时删去无据断言或保原不确定称谓，确实改变玩家选择才沿原 query 查实际可读来源；不能改世界状态配正文，不能泄露私有依据或代人物作新决定。";

export const NARRATIVE_SOURCE_TIME_RULE = '区分本轮新变化、仍有效的旧状态、过去一次见闻。只在有本轮可读实际结果时写成眼下新变化；相同游戏分钟也不等于同一回合。旧状态可承接其仍有效的条件，不把旧路程写成本轮又走一次，不用旧一次性观察断言正在变化。本人说没听清或无法确定，只保其说法和不确定性，不升级成玩家亲见或客观故障。没有本轮观察时无需重复旧环境。' + '\n' + NARRATIVE_SUBJECT_GROUNDING_RULE;

export function narrativeReviewView(payload, {labelSourceTurn=false,requireRequestReview=false,allowUnpublishedClose=false}={}) {
  const ids = payload.handoffState.finishCandidateIds;
  if (ids.length !== 1 || payload.currentWork.unadoptedRulingIds.length) return undefined;
  const task = payload.tasks.find(row => row.id === ids[0]);
  const unpublished = payload.currentWork.unpublishedSpeechTaskIds;
  if (unpublished.length && !(allowUnpublishedClose && task.closeTurn === true)) return undefined;
  const readable = new Set(payload.narrativeSourceIds);
  const materials = new Map(payload.materials.map(row => [row.id, row]));
  const currentTurnIds = labelSourceTurn && task.closeTurn === true ? new Set(payload.currentTurnSourceIds) : undefined;
  const requestReviewRequired = requestReviewFinishReason(payload.requestReview, payload.version, requireRequestReview);
  return { taskId: task.id, ...(requestReviewRequired ? { requestReviewRequired } : {}),
    ...(unpublished.length ? { unpublishedSpeechTaskIds: [...unpublished] } : {}),
    citations: task.result.sourceIds.filter(id => readable.has(id)).flatMap(id => {
    const row = materials.get(id);
    return row ? [{ sourceId: id, kind: row.kind, time: row.time, knownBy: row.access.knownBy,
      ...(currentTurnIds ? { fromCurrentTurn: currentTurnIds.has(id) } : {}),
      ...(row.activityWindow ? { activityWindow: row.activityWindow } : {}) }] : [];
  }) };
}

export const UNPUBLISHED_CLOSE_REVIEW_RULE = 'narrativeReview.unpublishedSpeechTaskIds 是尚未发表的本人候选，不证明玩家听到、对方已应下或候选动作已发生。对照 publicationLedger 和逐条实际来源：旧状态可保仍成立的持有或位置，不把旧注意动作、声音和感官见闻写成眼下的新行动或亲见。正文误写时定点修稿；原请求确有仍待做的授权阶段，先取代本闭合稿回原规划，不靠 finish 跳过，也不为了交稿强行发表候选。';

export const NARRATIVE_REVIEW_RULE = `你是主持，本步验读narrativeReview.taskId对应的正文，不重跑已发生世界。逐项用该正文引用的原材料和完整input（含communications）核结果、人物知情、时间及玩家选择。revisionHistory若有，核以前指出的具体错因是否在当前正文重犯；原引句只定位旧错，实际结论以当前可读材料为准。正文只可写实际公开的结果；若两条材料分别成立，仍须有实际传递、观察或操作来源才可把它们连接成新事件。例：玩家新查到的信息与某人先前记过的内容，不足以证明那人知道新信息或再次写过。逐项核谁、对什么做了什么、何时、经何渠道；成功、拒绝、条件、未做与不知道不可互换。told只说明当事人说了什么；即使当事人自称刚做过，也不能去掉说话归属写成已证实的动作或观测。人物没收到的消息不写其已据此行动。历史事实只按原时态引用。
${NARRATIVE_SUBJECT_GROUNDING_RULE}
主体归属串错时只按原 changed_result 的 priorQuote/requestQuote/sourceIds 修订正文，再独立验读；可读证据充分的实名与合理近义表达保持，不为未知称谓强行安排身份。
仅输出一个JSON。正文正确且完整时：{"kind":"plan","tasks":[],"publish":[],"supersede":[],"finish":{"narrativeTaskId":"准确正文ID","accepted":true}}。若narrativeReview.requestReviewRequired为stale_review或pending_review，finish同plan加顶层"requestReview":[{"requestQuote":"玩家原话逐字片段","status":"handled","evidence":[{"sourceId":"本轮已发表且叙事可读的材料ID","quote":"该材料逐字引句"}]}]。每项只写requestQuote、status、evidence；用了evidence就不要再写同项的sourceIds或evidenceQuotes，勿复制输入的核对快照。逐字覆盖input.text及每段communications；blocked须指出真实新条件并在有playerDecisionBoundary时引用它，尚未处理留pending、不得finish。核对不是新事实。
仅正文串错、夸大、泄密或漏写时，重交完整plan，不单独输出任务：
{"kind":"plan","tasks":[{"id":"新任务ID","kind":"narrate","dependencies":[],"sourceIds":[],"closeTurn":true,"revisionOf":"旧正文ID","corrections":["changed_result"],"revisionChecks":[{"reasonCode":"changed_result","priorQuote":"需要修正的旧正文逐字句","sourceIds":[]}]}],"publish":[],"supersede":["旧正文ID"]}
用nextTaskId和narrativeReview.taskId替换相应ID。按实际错误可用changed_commitment/player_choice/hidden_material/incomplete/time_reference_error，用叙事可读的准确来源ID定位。不要复制旧任务的result、正文或状态；不要在plan顶层写version。修订由narrate输出，保其他正确内容，不改既定事实；另次验读和finish。若确实漏了尚未执行的授权阶段才取代交付任务并回原plan组织，不把原已授权的事再问一遍。资料不足可原query，用当前version和实际sourceIds。不得在finish同plan附带发表、取代或新任务。`;

export const NARRATIVE_REVIEW_INSTRUCTIONS = '验读唯一正文。narrativeReview.citations对照原材料时点、类型和知情者，不因引用存在就通过。activityWindow若有，是较早作业的范围，不用time入账时刻冒发生时间。全部来源可从materials和materialIndex按准确ID查：kind是材料类型，access.readerVisible才准给叙事，access.knownBy是有权读的角色；早期索引需query才能核原文。';

function proposesReplacementOnly(plan, id) {
  const row = plan?.tasks?.[0];
  return plan?.kind === 'plan' && plan.tasks?.length === 1 && row?.kind === 'narrate' && row.revisionOf === id &&
    plan.publish?.length === 0 && plan.finish === undefined && plan.convey === undefined;
}

export function isClosedNarrativeReplacementRepair({repair, narrativeReview, handoffState, tasks, pendingObservationReports}) {
  const id = narrativeReview?.taskId, rejected = repair?.rejectedOutput;
  if (!id || narrativeReview.unpublishedSpeechTaskIds || pendingObservationReports?.length ||
    handoffState.unresolvedTaskIds.length || handoffState.incompleteAdoptedRulings.length || handoffState.conflictingActors.length ||
    !tasks.some(task => task.id === id && task.closeTurn === true) || !proposesReplacementOnly(rejected, id) ||
    rejected.tasks[0].closeTurn !== true || rejected.review?.length || rejected.adoptionReviews?.length ||
    rejected.supersede?.length !== 1 || (rejected.supersede[0]?.taskId ?? rejected.supersede[0]) !== id) return false;
  return repair.code === 'REVISION_INVALID' || repair.code === 'MESSAGE_INVALID' &&
    repair.details?.kind === 'unknown_field' && repair.details.where === 'task';
}

export function narrativeRevisionRepairTarget(review, plan, error) {
  const id = review?.taskId;
  return id && error.code === 'MESSAGE_INVALID' && error.details?.kind === 'unknown_field' &&
    error.details.where === 'task' && error.details.field === 'result' && proposesReplacementOnly(plan, id) ? id : undefined;
}

export function preflightNarrativeRevisionRepair(plan, id, cause) {
  const target = plan.supersede[0];
  if (!proposesReplacementOnly(plan, id) || plan.supersede.length !== 1 || (target?.taskId ?? target) !== id)
    throw new CooperativeError('REVISION_INVALID', '格式修订须重交同一正文的替换计划，不得接受原正文',
    { kind: 'narrative_revision_repair_target', narrativeTaskId: id }, cause);
}

export function expandNarrativeRevisionRepair(value, id, nextTaskId) {
  if (value?.kind !== 'revise_current_narrative') return value;
  keys(value, ['kind', 'corrections', 'revisionChecks'], 'revise_current_narrative');
  if (!id) throw new CooperativeError('REVISION_INVALID', '此命令只用于已锁定替换目标的正文结构修订');
  list(value.corrections, 'revise_current_narrative.corrections');
  list(value.revisionChecks, 'revise_current_narrative.revisionChecks');
  return { kind: 'plan', publish: [], supersede: [id], tasks: [{ id: nextTaskId, kind: 'narrate', dependencies: [], sourceIds: [],
    closeTurn: true, revisionOf: id, corrections: value.corrections, revisionChecks: value.revisionChecks }] };
}

export const NARRATIVE_REVISION_REPAIR_RULE = `你是主持，已经决定修订repair.revisionTaskId对应的正文，不能改成接受这份原正文。只交修订原因和引句，不重写任务表。输出一个JSON：{"kind":"revise_current_narrative","corrections":["changed_result"],"revisionChecks":[{"reasonCode":"changed_result","priorQuote":"替换为旧文逐字引句","sourceIds":[]}]}
priorQuote逐字定位旧文具体错误，sourceIds引用叙事可读的实际依据，可按问题选changed_commitment、changed_result、player_choice、hidden_material、incomplete或time_reference_error。旧台词只证明说过，不证明操作已完成。不要给supersede、任务ID、result、新正文或finish。宿主只附确定的旧任务ID和新任务框架，由叙事另写并回你验读。`;
