import {
  validateObservation, validateToolResult, validateResolution,
  validateCommitReceipt, ContractError
} from './validate.mjs';

function hasAnyDelta(delta = {}) {
  if (Number.isFinite(delta.minutes) && delta.minutes > 0) return true;
  if (Number.isFinite(delta.noise) && delta.noise > 0) return true;
  if (typeof delta.location === 'string') return true;
  for (const key of ['inventory', 'objects', 'places', 'npc', 'flags']) {
    if (Array.isArray(delta[key]) && delta[key].length) return true;
  }
  if (delta.vitals && Object.values(delta.vitals).some((value) => Number.isFinite(value) && value !== 0)) return true;
  return false;
}

/**
 * 同一个请求、同一范围、同一时点的 Resolution 与 ToolResult 不能各说一套。
 * 若调用方确实要表达“整请求”和“单片段”两个范围，必须拆分对象，
 * 不能用不同范围混用后声称一致。
 */
export function assertResolutionToolResultConsistency(resolution, toolResult) {
  validateResolution(resolution);
  validateToolResult(toolResult);
  if (resolution.access !== toolResult.access) {
    throw new ContractError('resolution_tool_access_mismatch');
  }
  if (resolution.goal !== toolResult.goal) {
    throw new ContractError('resolution_tool_goal_mismatch');
  }
  if (resolution.commit !== toolResult.commit) {
    throw new ContractError('resolution_tool_commit_mismatch');
  }
  if (resolution.narration !== toolResult.narration) {
    throw new ContractError('resolution_tool_narration_mismatch');
  }
  return true;
}

/**
 * 技术不可用/未理解/待澄清，且没有任何片段提交：不得产生游戏内成本或状态变化。
 * 已提交片段保留；世界内实际失败可以有成本，但不能把技术故障或未听懂算成已执行。
 */
export function assertNoTechnicalCost({ resolution, toolResult }) {
  assertResolutionToolResultConsistency(resolution, toolResult);
  const technical = ['unsupported', 'unavailable', 'needs_clarification'].includes(resolution.access);
  if (technical && resolution.commit === 'none' && hasAnyDelta(toolResult.delta)) {
    throw new ContractError('technical_failure_has_game_cost');
  }
  return true;
}

/**
 * 部分完成且已提交时，必须有完整合法的提交凭据，且凭据里有实际效果/事件/成本。
 */
export function assertPartialCommit({ resolution, receipt }) {
  validateResolution(resolution);
  if (resolution.goal !== 'partial' || resolution.commit !== 'committed') return true;
  if (!receipt || typeof receipt !== 'object') throw new ContractError('partial_commit_requires_receipt');
  validateCommitReceipt(receipt);
  const hasEffects = Array.isArray(receipt.effects) && receipt.effects.length;
  const hasEvents = Array.isArray(receipt.events) && receipt.events.length;
  const hasCosts = receipt.costs && (
    (Number.isFinite(receipt.costs.minutes) && receipt.costs.minutes > 0)
    || (Number.isFinite(receipt.costs.noise) && receipt.costs.noise > 0)
    || (receipt.costs.vitals && Object.values(receipt.costs.vitals).some((value) => Number.isFinite(value) && value !== 0))
  );
  if (!hasEffects && !hasEvents && !hasCosts) {
    throw new ContractError('partial_commit_receipt_empty');
  }
  return true;
}

/**
 * 观察必须能追溯到事件/告知来源。
 *
 * 不接 eventExists 时只做结构检查，并明确 sourceResolved=false。
 * 接了解析器时，来源必须能查到；这仍不等于世界内核已核实感知渠道/观察者范围。
 */
export function assertObservationSource(observation, { eventExists = null } = {}) {
  validateObservation(observation);
  if (!observation.sourceEventId || typeof observation.sourceEventId !== 'string') {
    throw new ContractError('observation_source_missing');
  }
  if (typeof eventExists !== 'function') {
    return { ok: true, sourceResolved: false, reason: 'source_resolver_not_connected' };
  }
  let exists = false;
  try {
    exists = eventExists(observation.sourceEventId) === true;
  } catch {
    exists = false;
  }
  if (!exists) throw new ContractError('observation_source_unresolved', observation.sourceEventId);
  return { ok: true, sourceResolved: true };
}

/**
 * 叙事层不能拿到“结果字段”或故事字段。
 */
export function assertNoNarrationAuthority(toolResult) {
  validateToolResult(toolResult);
  for (const key of ['story', 'facts', 'text', 'success', 'verdict']) {
    if (Object.hasOwn(toolResult, key)) throw new ContractError('tool_result_narration_forbidden', key);
  }
  return true;
}

/**
 * 导入失败时，当前状态必须原样保留。
 */
export function assertImportFailurePreservesCurrent(current, prepared) {
  if (prepared.ok) return true;
  if (prepared.current !== current) throw new ContractError('import_failure_replaced_current');
  return true;
}
