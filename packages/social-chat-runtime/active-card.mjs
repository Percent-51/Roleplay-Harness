const WINDOW = 30 * 60000;
export function cardActiveElapsed(state) {
  return Math.max(0, ...(state.eventLog ?? []).filter(e => e.type === 'card_room_evaluated')
    .map(e => e.payload.elapsedMs));
}
export function cardRoomBudget(state, roomId, elapsedMs) {
  const used = state.eventLog.filter(e => e.type === 'card_room_evaluated' && e.roomId === roomId
    && e.payload.cycleId === (state.cycleId ?? 1) && e.payload.elapsedMs > elapsedMs - WINDOW
    && e.payload.elapsedMs <= elapsedMs).length;
  return Math.max(0, 3 - used);
}
export function recordCardEvaluation(state, { roomId, elapsedMs, messageIds = [], status = 'started', seq }) {
  const next = structuredClone(state);
  if (seq !== undefined) {
    const event = next.eventLog.find(e => e.seq === seq && e.type === 'card_room_evaluated');
    if (!event) throw new Error('卡页评估回执不存在');
    event.payload.messageIds = messageIds; event.payload.status = status;
  } else next.eventLog.push({ seq: (next.eventLog.at(-1)?.seq ?? 0) + 1, type: 'card_room_evaluated', roomId,
    timestamp: state.clock.virtualTime, payload: { elapsedMs, cycleId: state.cycleId ?? 1, messageIds, status } });
  return next;
}
export function projectCardUnreadSummary(state, roomId, playerId) {
  if (!Array.isArray(state?.eventLog) || !Array.isArray(state?.messages)) return {
    kind: 'card-unread', roomId, roundCount: 0, messageIds: [], items: [], reason: 'activity_history_unavailable' };
  const room = state.rooms?.[roomId];
  if (!room?.memberIds.includes(playerId)) return null;
  const watermark = room.readWatermarks?.[playerId] ?? 0;
  const events = state.eventLog.filter(e => e.type === 'card_room_evaluated' && e.roomId === roomId
    && e.payload.cycleId === (state.cycleId ?? 1));
  const messages = events.flatMap(e => e.payload.messageIds.map(id => state.messages.find(m => m.id === id)))
    .filter(m => m && m.roomId === roomId && (m.cycleId ?? 1) === (state.cycleId ?? 1) && m.seq > watermark && !m.recalled
      && (m.visibleTo == null || m.visibleTo.includes(playerId)));
  if (!messages.length) return null;
  return { id: `unread:${roomId}:${messages.at(-1).id}`, kind: 'card-unread', roomId,
    from: messages[0].timestamp, to: messages.at(-1).timestamp, roundCount: messages.length,
    messageIds: messages.map(m => m.id), items: messages.slice(-3).map(m => ({ sourceMessageId: m.id,
      actorId: m.senderId, timestamp: m.timestamp, text: [...m.text].slice(0, 120).join('') })) };
}
