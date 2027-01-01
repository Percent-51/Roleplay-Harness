import { checkSourceBinding, memoryV2Error, memoryV2ScopeKey } from './scope.mjs';

const kinds = new Set(['entity_registry', 'relationship_impression', 'story_diary', 'player_note']);
const firstSentence = text => {
  const end = text.search(/[。！？!?\r\n]/u);
  const sentence = end < 0 ? text : text.slice(0, end + 1);
  return [...sentence].length <= 240 ? sentence : [...sentence].slice(0, 240).join('');
};

/** Source-grounded, deterministic cards from committed messages leaving the recent window. */
export function projectSlidingArchive({ messages, currentTurn, recentWindowTurns = 10 }, scope) {
  if (!Array.isArray(messages) || !Number.isSafeInteger(currentTurn) || currentTurn < 1 ||
    !Number.isSafeInteger(recentWindowTurns) || recentWindowTurns < 1)
    throw memoryV2Error('MEMORY_SLIDING_INPUT', '需要已保存消息、当前回合和正整数近期窗口');
  memoryV2ScopeKey(scope);
  const cutoff = currentTurn - recentWindowTurns;
  const entries = [];
  for (const message of messages) {
    if (message.committed !== true || message.partial === true || ['failed', 'cancelled', 'running', 'partial'].includes(message.status)
      || !Number.isSafeInteger(message.turn) || message.turn < 1 || message.turn > cutoff) continue;
    if (typeof message.sourceId !== 'string' || !message.sourceId.trim() || typeof message.text !== 'string' || !message.text.trim())
      throw memoryV2Error('MEMORY_SLIDING_SOURCE', '归档须有真实原消息ID与完整正文');
    const revision = checkSourceBinding(message, scope, 'MEMORY_SLIDING_SOURCE');
    const scopedPerspective = ['cooperative-rp-runtime', 'social-chat-runtime', 'agent-tavern'].includes(scope.runtimeId);
    const cycle = message.cycle ?? (Number.isSafeInteger(message.cycleId) ? message.cycleId : scope.runtimeId === 'agent-tavern' ? 1 : scopedPerspective ? undefined : null);
    if (scopedPerspective && (!Number.isSafeInteger(cycle) || cycle < 1 || !Array.isArray(message.knownBy)))
      throw memoryV2Error('MEMORY_SLIDING_SOURCE', '自研原消息缺少真实世次或知情名单');
    if (scope.runtimeId === 'social-chat-runtime' && (typeof message.roomId !== 'string' || !message.roomId.trim()))
      throw memoryV2Error('MEMORY_SLIDING_SOURCE', '社交原消息缺少真实房间');
    const cards = message.archiveEntries ?? [{ id: `chat:${cycle ?? 'fixed'}:${message.sourceId}`,
      kind: 'story_diary', title: message.title ?? message.speaker ?? `第${message.turn}轮经历`, text: firstSentence(message.text) }];
    for (const card of cards) {
      checkSourceBinding({ sourceId: message.sourceId, revision, ...card }, scope, 'MEMORY_SLIDING_SOURCE');
      if (card.sourceId !== undefined && card.sourceId !== message.sourceId || card.revision !== undefined && card.revision !== revision)
        throw memoryV2Error('MEMORY_SLIDING_SOURCE', '摘录不能改写原消息身份');
      if (!kinds.has(card.kind) || typeof card.id !== 'string' || !card.id.trim() ||
        typeof card.text !== 'string' || !card.text.trim() || !message.text.includes(card.text))
        throw memoryV2Error('MEMORY_SLIDING_SOURCE', '卡片须有稳定ID、四类标签与原消息逐字摘录');
      entries.push({ id: card.id, kind: card.kind, title: card.title ?? message.title ?? `第${message.turn}轮经历`,
        text: card.text, originalText: message.text, sourceId: message.sourceId, sourceMessageId: message.sourceMessageId ?? message.sourceId, cycle,
        knownBy: message.knownBy ?? [], time: message.time ?? null,
        revision, ...(card.entityId ? { entityId: card.entityId } : {}),
        ...(message.roomId === undefined ? {} : { roomId: message.roomId }),
        ...(message.actorId === undefined && message.senderId === undefined ? {} : { actorId: message.actorId ?? message.senderId }),
        ...(scopedPerspective ? { cycleId: message.cycleId ?? cycle } : {}),
        ...(scope.runtimeId === 'social-chat-runtime' ? { workId: scope.workId, sessionId: scope.sessionId } : {}) });
    }
  }
  return entries;
}
