import { isDeepStrictEqual } from 'node:util';

const lookup = new Set(['agent_tavern_search_settings', 'agent_tavern_read_setting',
  'agent_tavern_search_history', 'agent_tavern_read_history', 'agent_tavern_list_settings']);

export function stopTool(error) {
  if (error?.unknown === true || error?.saveState === 'unknown' || error?.committed === true) return true;
  // A local deadline may be reported once; this does not authorize replaying the tool.
  if (error?.code === 'TOOL_TIMEOUT' && error?.recoverableTool !== false) return false;
  return /(?:^|_)(?:DENIED|FORBIDDEN|UNAUTHORIZED|PERMISSION_REQUIRED|APPROVAL_REQUIRED|OUTCOME_UNKNOWN|TIMEOUT)$/.test(error?.code);
}

// Invocation IDs change on every retry. Compare business targets, not transport IDs.
export function createToolCircuit() {
  const failures = new Map(), evidence = new Map();
  return function observe(tool, input, result) {
    const error = result?.error ?? (result?.isError || result?.ok === false || result?.unknown || result?.saveState === 'unknown' ? result : null);
    if (error) {
      if (stopTool(error) || stopTool(result)) throw Object.assign(new Error('工具未获准或结果未核实，请先核对。'),
        { code: error.code ?? 'AGENT_TOOL_STOPPED', ...(error.unknown || result.unknown || result.saveState === 'unknown' || error.saveState === 'unknown' ? { unknown:true } : {}) });
      const errorCode = error.code ?? 'TOOL_ERROR';
      const target = JSON.stringify([tool, input?.proposalId ?? input?.entryId ?? input?.id]);
      if (failures.get(target) === errorCode) throw Object.assign(new Error('同一工具连续两次失败，请核对后再继续。'),
        { code:'AGENT_TOOL_BLOCKED', blocker:{ tool, errorCode, attempts:2, nextStep:'review' } });
      failures.set(target, errorCode);
      return false;
    }
    const repeated = evidence.has(tool) && isDeepStrictEqual(evidence.get(tool), result);
    if (!repeated) {
      evidence.set(tool, structuredClone(result));
      failures.clear();
    }
    return repeated && lookup.has(tool);
  };
}
