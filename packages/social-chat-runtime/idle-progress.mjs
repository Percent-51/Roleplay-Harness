/** 保留返回时间的时区，沿用调度器的ISO本地小时合同。 */
export function idleTimestampAt(milliseconds, reference) {
  const suffix = /(Z|[+-]\d{2}:\d{2})$/u.exec(reference)?.[1] ?? 'Z';
  const offset = suffix === 'Z' ? 0 : (suffix[0] === '-' ? -1 : 1)
    * (Number(suffix.slice(1, 3)) * 60 + Number(suffix.slice(4, 6)));
  return new Date(milliseconds + offset * 60000).toISOString().slice(0, -1) + suffix;
}

/** 空档补算只读原消息与窗口回执；不会读墙钟、发请求或伪造摘要。 */
export function planIdleProgress({ state, pack, roomId, timestamp = state.clock.virtualTime }) {
  const declaration = pack.idleProgress;
  if (!declaration || !(pack.chatterTopics ?? []).some(topic => topic.roomId === roomId)) return null;
  const end = Date.parse(timestamp);
  if (!Number.isFinite(end) || end < Date.parse(state.clock.virtualTime))
    throw Object.assign(new Error('空档返回时间必须有效且不得早于当前虚拟时钟'), { code: 'SOCIAL_CHAT_INPUT' });
  const cycleId = state.cycleId ?? 1;
  const playerMessage = state.messages.findLast(message => message.roomId === roomId && message.senderId === pack.player.id
    && (message.cycleId ?? 1) === cycleId);
  const previous = state.eventLog.findLast(event => event.type === 'idle_progress_completed' && event.roomId === roomId
    && event.payload.cycleId === cycleId && event.payload.anchorMessageId === (playerMessage?.id ?? null));
  const from = previous?.payload.to ?? playerMessage?.timestamp ?? state.createdAt;
  const elapsed = end - Date.parse(from);
  const lastPlayerTurn = previous?.payload.processedTurnSeq ?? playerMessage?.idleTurnSeq ?? 0;
  const turnsDue = declaration.afterTurns !== undefined && state.turnSeq - lastPlayerTurn >= declaration.afterTurns;
  if (elapsed < (declaration.afterMinutes ?? 10) * 60000 && !turnsDue) return null;
  const count = Math.min(declaration.maxRounds ?? 3,
    Math.max(turnsDue ? 1 : 0, Math.floor(elapsed / ((declaration.intervalMinutes ?? 10) * 60000))));
  if (count < 1) return null;
  return { roomId, from, to: timestamp, anchorMessageId: playerMessage?.id ?? null, cycleId, count,
    timestamps: Array.from({ length: count }, (_, i) => idleTimestampAt(Math.min(end,
      Date.parse(from) + (i + 1) * (declaration.intervalMinutes ?? 10) * 60000), timestamp)) };
}

export function projectIdleSummary(state, roomId, actorId) {
  if (!state.rooms?.[roomId]?.memberIds.includes(actorId)) return null;
  const event = state.eventLog?.findLast(event => event.type === 'idle_progress_completed' && event.roomId === roomId
    && event.payload.cycleId === (state.cycleId ?? 1) && event.payload.rounds.length > 0);
  if (!event) return null;
  const source = id => state.messages.find(message => message.id === id && message.roomId === roomId
    && (message.cycleId ?? 1) === (state.cycleId ?? 1) && !message.recalled
    && (!Array.isArray(message.visibleTo) || message.visibleTo.includes(actorId)));
  const rounds = event.payload.rounds.map(round => ({ ...round, messages: round.messageIds.map(source).filter(Boolean) }))
    .filter(round => round.messages.length > 0);
  if (!rounds.length) return null;
  return { id: `idle:${event.seq}`, roomId, from: event.payload.from, to: event.payload.to, status: event.payload.status,
    roundCount: rounds.length, messageIds: rounds.flatMap(round => round.messages.map(message => message.id)),
    items: rounds.map(round => {
      const message = round.messages[0], chars = [...message.text];
      return { sourceMessageId: message.id, actorId: message.senderId, timestamp: message.timestamp,
        text: chars.length > 120 ? chars.slice(0, 119).join('') + '…' : message.text,
        ...(round.topicId ? { topicId: round.topicId } : {}) };
    }) };
}
