// 观察、危险/时钟、资源与路由指导；只读取本轮实际上下文。
import {
  NO_ADOPTION_REVIEW_RULE, CONDITIONAL_OBSERVATION_ADOPTION_RULE, WORLD_SIGHT_DELIVERY_RULE,
  CLOCK_DELIVERY_RULE, CLOCK_UNSEEN_STOP_RULE,
} from '../collaboration-rules.mjs';
import {
  PLACEMENT_EVIDENCE_RULE, OPEN_SCENE_PLACEMENT_EVIDENCE_RULE,
  RETAIL_INSPECTION_RULE, RETAIL_INSPECTION_REVIEW_RULE,
  PURCHASE_DELIVERY_RULE, PURCHASE_HOST_RULE, CONSUMPTION_DELIVERY_RULE, CONSUMPTION_HOST_RULE,
  PLACEMENT_DELIVERY_RULE, OPEN_SCENE_PLACEMENT_RULE, PLACEMENT_HOST_RULE,
  RESOURCE_IDENTITY_DELIVERY_RULE, RESOURCE_IDENTITY_RULE,
} from '../resource-purchases.mjs';
import {
  SCENE_DANGER_ADOPTION_RULE, SCENE_DANGER_CUE_REVIEW_RULE, SCENE_DANGER_SEQUENCE_RULE,
} from '../scene-danger.mjs';
import { observationTaskRule, OBSERVATION_TERMS_RULE, OBSERVATION_TERMS_REVIEW_RULE } from '../observe-now.mjs';
import { NARRATIVE_REVIEW_RULE } from '../host-narrative-review.mjs';
import { MOVEMENT_HOST_RULE } from '../movement.mjs';
import { JOURNEY_HOST_RULE } from '../actor-journeys.mjs';

// 原 caller 未导出的内联原句由此职责拥有；接线时删 loop 对应原定义。
const PENDING_OBSERVATION_ADOPTION = '\n采用 observe_now 前核后果仍是操作前能感知的现场。如果文本声称已操作或裁决要求改范围，取代该候选，不发表、不拿它作行动依据；另派原话授权的 act，或先取确实欠缺的操作前现场。';
const WORLD_SIGHT_CANDIDATE = '\nworldSight 仍是候选，不是玩家已见。若实际成立，只完整发表该观察的后果，不同批派正文或后续；用发表后的 worldHandoff 给玩家交付。';
const ARRIVAL_HANDOFF = '\nworldHandoff 是已采用的实际抵达及此刻所见。只安排叙事和独立验读，保真实抵达并按新现场交还玩家，不补做后段、不重演早前变化。';
const DEATH_HANDOFF = '\nworldHandoff 是已结算的本世终点。只排叙事和独立验读，不替玩家开始下一世。';
const CLOCK_HANDOFF = '\nworldHandoff 是已经采用的时钟中断，原动作成功候选已作废。只安排叙事和独立验读，引用该处实际可读证据并交回玩家，不给失效动作补后果。';
const DANGER_SINGLE_ADOPTION = '\n现场危险用时候选若成立，只单独采用：{"kind":"plan","tasks":[],"publish":[{"taskId":"候选ID","effectIndex":0}],"supersede":[]}。取候选有效索引，不同批派正文、后续或 finish。采用后再按真实局面组织；观察和未用时交流不因此被拦。';
const CURRENT_DANGER_GAP = '\n裁决已用这份同地同分钟的实际观察指出危险依据不足。没有确实可取的不同依据时，不再重派同一动作或观察，也不靠新任务号或零耗时绕过。保原授权，用完整 plan 取代这项协调任务，publish 留空；只排正文并以原话及 sceneDanger.source 的逐字引句核 requestReview.status=blocked。可用这份原观察，即使来自前轮，不可签 handled。正文交代实际看不清的条件、未发生的动作和仍在的位置。确有不同且当下能取得的来源时先只裁该观察，发表后再裁动作。';
const RESOURCE_IDENTITY_TASK = '\n建任务时，实际要操作可见独立物件须显式引用resourceIdentity对应当下目击sourceIds；目录非空是已有可核依据，不要求玩家重复观察。任务sourceIds不能由裁决输出改写；若原task因source_gap待协调，核当前可读依据后显式取代未采用任务并建合法接续，保原scope/本人提案和原请求。来源为空才判断当前实际缺口，不造来源或自动填ID。';

export function placementEvidencePrefix({ scopedPacket, openScenePlacement }) {
  return scopedPacket.placementEvidence ?
    (openScenePlacement ? OPEN_SCENE_PLACEMENT_EVIDENCE_RULE : PLACEMENT_EVIDENCE_RULE) + '\n' : '';
}

export function observationAdoptionGuidance({
  hostPayload, currentWork, strictSpeech, worldHandoffState, packet, scopedPacket, applied,
  pendingSceneObservation, reviewingObservation,
}) {
  return (!hostPayload.adoptionReviewTaskIds.length && currentWork.unadoptedRulingIds.length ? '\n' + NO_ADOPTION_REVIEW_RULE : '') +
    (strictSpeech && !worldHandoffState.current && !packet.narrativeReview && scopedPacket.tasks.some(row => row.kind === 'adjudicate' &&
      ['resolved', 'needs_coordination'].includes(row.status) && !applied.has(row.id) &&
      (row.playerScope?.kind === 'act' || row.phase === 'observe_now')) ? '\n' + CONDITIONAL_OBSERVATION_ADOPTION_RULE : '') +
    (pendingSceneObservation ? PENDING_OBSERVATION_ADOPTION : '') +
    (strictSpeech && (pendingSceneObservation || reviewingObservation) ? '\n' + OBSERVATION_TERMS_RULE + '\n' + OBSERVATION_TERMS_REVIEW_RULE : '');
}

export function retailInspectionGuidance({ scopedPacket }) {
  return scopedPacket.retailInspection ? '\n' + RETAIL_INSPECTION_RULE + '\n' + RETAIL_INSPECTION_REVIEW_RULE : '';
}

export function worldAndDangerGuidance({
  worldHandoffState, scopedPacket, worldSightDelivery, clockStopPlanning, packet, applied,
  dangerCueReviewTaskIds, hostPayload, work, currentDangerGap, dangerCoordinations,
}) {
  return (!worldHandoffState.current && scopedPacket.tasks.some(row => row.status === 'resolved' && row.result?.worldSight) ? WORLD_SIGHT_CANDIDATE : '') +
    (worldHandoffState.current && !worldSightDelivery && !clockStopPlanning ? (worldHandoffState.current.kind === 'arrival' ? ARRIVAL_HANDOFF :
      worldHandoffState.current.kind === 'sight' ? '\n只安排叙事和独立验读。' + WORLD_SIGHT_DELIVERY_RULE :
      worldHandoffState.current.kind === 'death' ? DEATH_HANDOFF :
      worldHandoffState.current.kind ? CLOCK_HANDOFF :
      '\n只安排实际中断的叙事和独立验读。' + CLOCK_DELIVERY_RULE + (worldHandoffState.current.waitStop ? '\n' + CLOCK_UNSEEN_STOP_RULE : '')) : '') +
    (scopedPacket.sceneDanger?.source && !packet.narrativeReview && scopedPacket.tasks.some(row =>
      row.kind === 'adjudicate' && row.status === 'resolved' && !applied.has(row.id) && row.result?.dangerAssessment) ? '\n' + SCENE_DANGER_ADOPTION_RULE : '') +
    (dangerCueReviewTaskIds.length ? '\n' + SCENE_DANGER_CUE_REVIEW_RULE : '') +
    (hostPayload.sceneDanger && !packet.narrativeReview ? '\n' + SCENE_DANGER_SEQUENCE_RULE : '') +
    (hostPayload.sceneDanger && !packet.narrativeReview ? (hostPayload.sceneDanger.source ? DANGER_SINGLE_ADOPTION :
      `\nsceneDanger 缺当前 source。原话若涉及用时行动，此步先排仅玩家的零分钟 observe_now：${observationTaskRule(work.play.playerEntityId)} 取本地点当下可实际感知的危险及行动相关条件；不预排用时任务。观察实际发表后才按原授权续接；仍看不清或有新选择就交回。只问已知情况或零分钟交流不机械补观察。`) : '') +
    (currentDangerGap && !packet.narrativeReview ? CURRENT_DANGER_GAP :
      dangerCoordinations.length && hostPayload.sceneDanger.source && !packet.narrativeReview ?
        `\n已有 sceneDanger.source 只证明已记录的现场事实，不代表所有条件已知。若待协调的动作还缺可查的现场依据，用仅玩家的零分钟 observe_now：${observationTaskRule(work.play.playerEntityId)} 只问缺的条件（与危险主体的距离及阻隔，不是与出口的距离）；取代待协调任务，发表观察后才重排依赖它的动作。若刚查仍看不清且现场无新条件，不再反复查或把用时动作压成零分钟；从实际未知处交回。非取据问题沿原协调。` : '');
}

export function resourceAndRouteGuidance({
  resourcePurchases, worldHandoffState, rule, consumption, scopedPacket, packet, journeys,
  opening, applied, placement, openScenePlacement, hostPayload,
}) {
  return (resourcePurchases && !worldHandoffState.current ? '\n' + (rule === NARRATIVE_REVIEW_RULE ? PURCHASE_DELIVERY_RULE : PURCHASE_HOST_RULE) : '') +
    (consumption && !worldHandoffState.current ? '\n' + (rule === NARRATIVE_REVIEW_RULE ? CONSUMPTION_DELIVERY_RULE : CONSUMPTION_HOST_RULE) : '') +
    (scopedPacket.work?.movement && !worldHandoffState.current && !packet.narrativeReview ? '\n' + MOVEMENT_HOST_RULE : '') +
    (journeys && !worldHandoffState.current && !packet.narrativeReview && (opening || scopedPacket.tasks.some(row => row.status === 'resolved' &&
      !applied.has(row.id) && (row.result?.journey || row.result?.attempts?.some(attempt => attempt.journeyTo)))) ? '\n' + JOURNEY_HOST_RULE : '') +
    (placement && !worldHandoffState.current ? '\n' + (rule === NARRATIVE_REVIEW_RULE ? PLACEMENT_DELIVERY_RULE :
      openScenePlacement ? OPEN_SCENE_PLACEMENT_RULE : PLACEMENT_HOST_RULE) : '') +
    (hostPayload.resourceIdentity ? '\n' + (rule === NARRATIVE_REVIEW_RULE ? RESOURCE_IDENTITY_DELIVERY_RULE : RESOURCE_IDENTITY_RULE + RESOURCE_IDENTITY_TASK) : '');
}
