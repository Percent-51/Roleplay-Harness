/** Source component locators are not native message IDs; resolve only against this rendered session. */
export function memorySourceTarget(entry, scope, play) {
  if (!entry || entry.status === 'suppressed' || !play?.memoryScope || !Array.isArray(play.messages)
    || !['workspaceId','runtimeId','workId','sessionId','branchId'].every(key => typeof scope?.[key] === 'string' && scope[key] === play.memoryScope[key])) return null;
  let messageId = entry.sourceMessageId;
  if (scope.runtimeId === 'agent-tavern' && typeof entry.sourceId === 'string') {
    if (messageId === entry.sourceId + ':player') messageId = 'user-' + entry.sourceId;
    else if (messageId === entry.sourceId + ':assistant' || messageId === undefined) messageId = entry.sourceId;
  }
  const index = play.messages.findIndex(row => row.messageId === messageId);
  if (index >= 0) return { messageId, index };
  if (messageId === undefined && scope.runtimeId === 'cooperative-rp-runtime' && typeof entry.sourceId === 'string') {
    const requestId = /^(.*):material:[1-9]\d*$/.exec(entry.sourceId)?.[1];
    if (requestId) {
      const sourceIndex = play.messages.findIndex(row => row.role === 'assistant' &&
        /^assistant:turn-[1-9]\d*-([\s\S]+)$/.exec(row.messageId ?? '')?.[1] === requestId);
      if (sourceIndex >= 0) return { messageId: play.messages[sourceIndex].messageId, index: sourceIndex };
    }
  }
  return null;
}

/** Count real player rounds only after locating an original source in this same rendered session. */
export function memorySourceRound(entry, scope, play) {
  if (!entry || !play?.memoryScope || !Array.isArray(play.messages) ||
    !['workspaceId','runtimeId','workId','sessionId','branchId'].every(key => typeof scope?.[key] === 'string' && scope[key] === play.memoryScope[key])) return null;
  const target = memorySourceTarget({ ...entry, status: 'normal' }, scope, play);
  if (!target) return null;
  const round = play.messages.slice(0, target.index + 1).filter(row => row.role === 'user').length;
  return round || null;
}
