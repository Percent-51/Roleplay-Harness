// 本人接触、真实报告与查阅交付；不发表信息、不改变人物知情。
import { LOOKUP_HOST_RULE, LOOKUP_REVIEW_RULE, LOOKUP_DEVICE_ADOPTION_RULE, LOOKUP_DELIVERY_RULE } from '../information-access.mjs';
import { ATTEMPT_CONTACT_HOST_RULE, SUPPORT_PREREQUISITE_HOST_RULE } from '../collaboration-rules.mjs';
import { PENDING_OBSERVATION_REPORT_RULE, REPLY_SCENE_REVIEW_RULE } from '../actor-observation-view.mjs';
import { PROPOSAL_PLANNING_RULE, PROPOSAL_OBSERVATION_HANDOFF_RULE } from '../host-proposal-phase.mjs';
import { SPEECH_REPLY_OPENING_RULE } from '../host-player-frontier.mjs';
import { encounterHostRule } from '../encounters.mjs';
import { LOCAL_OBSERVATION_ADOPTION_RULE, REJECT_AND_DELIVER_RULE } from '../host-adoption-phase.mjs';

const LOOKUP_CANDIDATE_ADOPTION = '\nlookupHandoff.publish 是本步唯一可采用的查阅后果。采用计划的 tasks、supersede 均为空，publish 只列该项；不能同批安排正文。';

export function lookupDecisionPrefix({ lookupDecision }) {
  return lookupDecision ? LOOKUP_HOST_RULE + '\n' : '';
}

export function actorAndReportGuidance({
  strictSpeech, scopedPacket, reportTargets, singleProposal, rule, opening,
  requireGroundedSpeech, encounterDecision, work, materials,
}) {
  return (strictSpeech && scopedPacket.tasks?.some(row => row.status === 'needs_coordination' && row.result?.reasonCode === 'actor_proposal_required') ?
    '\n' + ATTEMPT_CONTACT_HOST_RULE : '') +
    (strictSpeech && scopedPacket.tasks?.some(row => row.status === 'needs_coordination' && row.playerScope?.kind === 'act' &&
      ['actor_proposal_required', 'scope_change'].includes(row.result?.reasonCode)) ? '\n' + SUPPORT_PREREQUISITE_HOST_RULE : '') +
    (reportTargets.some(row => row.kind !== 'delivered_reply_scene') ? '\n' + PENDING_OBSERVATION_REPORT_RULE : '') +
    (reportTargets.some(row => row.kind === 'delivered_reply_scene') ? '\n' + REPLY_SCENE_REVIEW_RULE : '') +
    (singleProposal && rule === PROPOSAL_PLANNING_RULE ? '\n' + PROPOSAL_OBSERVATION_HANDOFF_RULE : '') +
    (opening && requireGroundedSpeech ? '\n' + SPEECH_REPLY_OPENING_RULE : '') +
    (encounterDecision ? encounterHostRule(work, materials.state.locationId) : '');
}

export function lookupAndContinuationGuidance({
  lookupReview, packet, scopedPacket, applied, lookupCandidate, lookupRead,
  localContinuation, rejectAndDeliver,
}) {
  return (lookupReview ? '\n' + LOOKUP_REVIEW_RULE : '') +
    (lookupReview && !packet.narrativeReview && scopedPacket.tasks.some(row => row.status === 'resolved' && !applied.has(row.id) &&
      row.result?.stateChanges?.some(change => change.deviceAccess)) ? '\n' + LOOKUP_DEVICE_ADOPTION_RULE : '') +
    (lookupCandidate ? LOOKUP_CANDIDATE_ADOPTION : '') +
    (lookupRead.length ? '\n' + LOOKUP_DELIVERY_RULE : '') +
    (localContinuation ? '\n' + LOCAL_OBSERVATION_ADOPTION_RULE : '') +
    (rejectAndDeliver ? '\n' + REJECT_AND_DELIVER_RULE : '');
}
