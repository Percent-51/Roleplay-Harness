/** 浏览器与人物投影共用动态受众判断；受众在发布时由store固定。 */
export function canSeeSocialMessage(state, actorId, message) {
  const room = state.rooms?.[message.roomId];
  return Boolean(room && (room.memberIds.includes(actorId) || room.kind === 'feed' && room.memberIds.length === 0)
    && (!Array.isArray(message.visibleTo) || message.visibleTo.length === 0 || message.visibleTo.includes(actorId)));
}

// 宿主也会直接投影旧存档。读到撤回占位只推进水位，不能补作原话的收件凭证。
export function canReadSocialOriginal(state, actorId, message) {
  return canSeeSocialMessage(state, actorId, message) && (!message.recalled || message.senderId === actorId
    || Array.isArray(message.readBeforeRecall) && message.readBeforeRecall.includes(actorId)
      && state.rooms[message.roomId].readWatermarks?.[actorId] >= message.seq);
}

export function hasReadSocialOriginal(state, actorId, message) {
  return canReadSocialOriginal(state, actorId, message) && (message.recalled || message.senderId === actorId
    || state.rooms[message.roomId].readWatermarks?.[actorId] >= message.seq);
}

export function visibleMomentMessages(state, actorId) {
  return (state.messages ?? []).filter(message => message.kind === 'moment' && !message.recalled
    && canSeeSocialMessage(state, actorId, message)).toSorted((a, b) => (b.seq ?? 0) - (a.seq ?? 0));
}
