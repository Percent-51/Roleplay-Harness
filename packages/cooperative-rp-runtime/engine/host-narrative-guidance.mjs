// 独立正文终审与原请求尾序；不创建正文、快照或新世界事实。
import {
  NARRATIVE_REVIEW_RULE, REVIEW_CURRENT_REPLY_RULE, NARRATIVE_SOURCE_TIME_RULE,
  UNPUBLISHED_CLOSE_REVIEW_RULE,
} from '../host-narrative-review.mjs';
import {
  TIMED_PLAYER_REPLY_RULE, REVIEW_TIMED_PLAYER_REPLY_RULE, SPOKEN_REPLY_BEFORE_WAIT_RULE,
  ORDERED_ACTION_NARRATIVE_RULE, NPC_ACTION_SEQUENCE_RULE, CURRENT_OBSERVATION_SCOPE_RULE,
} from '../host-material-view.mjs';
import { CARRIED_SUPPLY_DELIVERY_RULE } from '../resource-purchases.mjs';
import { PLAYER_OFFER_RULE, REVIEW_DECISION_RULE } from '../player-decision.mjs';
import { BOUNDED_WAIT_DELIVERY_RULE } from '../bounded-wait-packet.mjs';
import { INDEPENDENT_SPEECH_RULE } from '../independent-speech.mjs';
import { PLAYER_SCOPE_HOST_LAYOUT } from '../player-scope.mjs';
import { HOST_TIMING_CORRECTION_RULE } from '../ruling-continuity.mjs';

const CURRENT_OBSERVATION_REVIEW = '\ncurrentObservation.sourceIds 是本轮的实际感官观察。逐句核范围，超写用原修订。';
const CARRIED_SUPPLY_REPAIR = ' 若错写当前数量、有效性或未发生的清点，用原 changed_result 正文修订，不重裁或改账。';
const PLAYER_OFFER_REPAIR = ' 仅该选项写错时，按可读依据以player_choice修订正文，保其他有效选择，不重裁。';
const BOUNDED_WAIT_REPAIR = ' 将无据的到点现况按原 changed_result 修订，不重跑裁决。';
const MISSING_REQUEST_REVIEW = '\nnarrativeReview.requestReviewRequired 为 missing_review：采用时没有预签原话，本次若 finish，须按正文验读的原 requestReview 格式，用实际已发表来源完整核对原话；缺项不得 finish。';

export function narrativeCapabilityGuidance({
  rule, packet, strictSpeech, tasks, boundary, groundPlayerActions, plansWorld,
  worldSightDelivery, timingCorrection,
}) {
  return (rule === NARRATIVE_REVIEW_RULE && packet.currentReplies ? '\n' + REVIEW_CURRENT_REPLY_RULE : '') +
    (rule === NARRATIVE_REVIEW_RULE && packet.currentActionReply ? '\n' + TIMED_PLAYER_REPLY_RULE + '\n' + REVIEW_TIMED_PLAYER_REPLY_RULE : '') +
    (rule === NARRATIVE_REVIEW_RULE && packet.spokenReplyBeforeWait ? '\n' + SPOKEN_REPLY_BEFORE_WAIT_RULE : '') +
    (rule === NARRATIVE_REVIEW_RULE && packet.orderedActionEvidence ? '\n' + ORDERED_ACTION_NARRATIVE_RULE : '') +
    (rule === NARRATIVE_REVIEW_RULE && packet.npcActionSequence ? '\n' + NPC_ACTION_SEQUENCE_RULE : '') +
    (rule === NARRATIVE_REVIEW_RULE && packet.currentObservation ? CURRENT_OBSERVATION_REVIEW + CURRENT_OBSERVATION_SCOPE_RULE : '') +
    (rule === NARRATIVE_REVIEW_RULE && packet.carriedSupplies ? '\n' + CARRIED_SUPPLY_DELIVERY_RULE + CARRIED_SUPPLY_REPAIR : '') +
    (strictSpeech && rule === NARRATIVE_REVIEW_RULE && tasks.get(packet.narrativeReview.taskId)?.closeTurn === true ?
      '\n' + PLAYER_OFFER_RULE + PLAYER_OFFER_REPAIR : '') +
    (strictSpeech && packet.narrativeReview && boundary?.sourceId ? '\n' + REVIEW_DECISION_RULE : '') +
    (rule === NARRATIVE_REVIEW_RULE && packet.boundedWaitDelivery ? '\n' + BOUNDED_WAIT_DELIVERY_RULE + BOUNDED_WAIT_REPAIR : '') +
    (packet.narrativeReview?.requestReviewRequired === 'missing_review' ? MISSING_REQUEST_REVIEW : '') +
    (rule === NARRATIVE_REVIEW_RULE && packet.narrativeReview.citations.some(row => row.fromCurrentTurn !== undefined) ? '\n' + NARRATIVE_SOURCE_TIME_RULE : '') +
    (rule === NARRATIVE_REVIEW_RULE && packet.narrativeReview.unpublishedSpeechTaskIds ? '\n' + UNPUBLISHED_CLOSE_REVIEW_RULE : '') +
    (packet.independentSpeech ? '\n' + INDEPENDENT_SPEECH_RULE : '') +
    (groundPlayerActions && plansWorld && !worldSightDelivery ? `\n${PLAYER_SCOPE_HOST_LAYOUT}` : '') +
    (timingCorrection ? `\n${HOST_TIMING_CORRECTION_RULE}` : '');
}
