const scopeKeys = ['workspaceId', 'runtimeId', 'workId', 'sessionId', 'branchId'];

/** 临时正文只消费宿主投影，不拼入已保存消息或推断硬状态。 */
export function readTemporaryNarrative(play) {
  const narrative = play?.temporaryNarrative;
  if (!narrative || !play.memoryScope || !scopeKeys.every(key =>
    typeof narrative.scope?.[key] === 'string' && narrative.scope[key] === play.memoryScope[key])
    || typeof narrative.runId !== 'string' || !narrative.runId
    || !['running', 'cancelled', 'error'].includes(narrative.state)
    || typeof narrative.text !== 'string' || !Number.isSafeInteger(narrative.sequence) || narrative.sequence < 0) return null;
  return narrative;
}
