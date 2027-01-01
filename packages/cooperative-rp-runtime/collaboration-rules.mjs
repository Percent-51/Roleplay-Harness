// 岗位定义与规则选择；没有活动Runtime或世界账本。
import { HANDOFF_ADOPTION_RULE } from './npc-batch-handoff.mjs';
export { CORRECTIONS, WORLD_GENERATION_PRINCIPLE, COORDINATION_REASONS, QUERY_RULE, PLAYER_KNOWLEDGE_REVIEW_RULE, COORDINATION_RULE } from './engine/rules/shared-contracts.mjs';
export { CLOCK_ADOPTION_RULE, SOLO_WAIT_STOP_REVIEW_RULE, CLOCK_DELIVERY_RULE, CLOCK_UNSEEN_STOP_RULE, WORLD_SIGHT_RULE, WORLD_SIGHT_DELIVERY_RULE } from './engine/rules/temporal-delivery.mjs';
export { NO_ADOPTION_REVIEW_RULE, DIRECT_REPLY_DRAFT_RULE, ATTEMPT_CONTACT_RULING_RULE, ATTEMPT_INFORMATION_RESULT_RULE, ATTEMPT_CONTACT_HOST_RULE, SUPPORT_PREREQUISITE_HOST_RULE, SUPPORT_PREREQUISITE_RULING_RULE, PHYSICAL_CONDITION_ADOPTION_RULE, DIRECT_QUESTION_OPENING, CONDITIONAL_OBSERVATION_RULING_RULE, CONDITIONAL_OBSERVATION_ADOPTION_RULE } from './engine/rules/interaction.mjs';
export { HOST_RESULT_RULES } from './engine/rules/host-result.mjs';
export { HOST_OPEN_RULES, STRICT_OPENING_INSTRUCTIONS, PRIOR_ACT_OPENING_RULE, STRICT_PRIOR_ACT_OPENING_RULE, NEARBY_OPENING_COMMANDS, HOST_OPEN_DEFINITION } from './engine/rules/opening.mjs';
export { ROLE_RULES } from './engine/rules/role-rules.mjs';

// 最后实际packet的待采用对象决定专项；采用closure与repair原定义不被替换。
export function selectHandoffAdoptionRule(packet, applied) {
  return packet.payload.tasks?.some(task => task.kind === 'adjudicate' && task.status === 'resolved' &&
    !applied.has(task.id) && task.result?.handoff !== undefined)
    ? packet.rule + '\n' + HANDOFF_ADOPTION_RULE : packet.rule;
}
