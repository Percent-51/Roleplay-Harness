/** 自治来源只取本群实际消息与原会话事件；普通/玩家/撤回消息不能冒充链。 */
export function autonomousChatterChain(state, roomId, messageId) {
  const message = messageId === undefined ? state.messages.findLast(row => row.roomId === roomId)
    : state.messages.find(row => row.id === messageId && row.roomId === roomId);
  if (!message || message.recalled || message.kind !== 'text' || !Object.hasOwn(state.characterStates, message.senderId)) return null;
  const source = state.eventLog.findLast(row => row.roomId === roomId && row.payload?.messageId === message.id
    && ['chatter_topic_consumed', 'chatter_reply_committed'].includes(row.type));
  if (!source) return null;
  const rootMessageId = source.type === 'chatter_topic_consumed' ? message.id : source.payload.rootMessageId;
  const hop = source.type === 'chatter_topic_consumed' ? 0 : source.payload.hop;
  const actorIds = [...new Set([state.messages.find(row => row.id === rootMessageId)?.senderId,
    ...state.eventLog.filter(row => row.roomId === roomId && row.type === 'chatter_reply_committed'
      && row.payload.rootMessageId === rootMessageId).map(row => row.actorId)].filter(Boolean))];
  return { message, rootMessageId, hop, actorIds };
}
