/** 群管理只消费作者声明、管理员账号与指定原消息；不扫描聊天、不调用模型。 */
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const reject = reason => { throw Object.assign(new Error(`群管理动作被拒绝：${reason}`),
  { code: 'SOCIAL_CHAT_MODERATION_REJECTED', reason }); };
const validIds = ids => Array.isArray(ids) && ids.every(id => typeof id === 'string' && id.trim())
  && new Set(ids).size === ids.length;
const validActions = actions => validIds(actions) && actions.length > 0 && actions.every(action => ['mute', 'kick'].includes(action));
const iso = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value) && Number.isFinite(Date.parse(value));

export function validateModerationDeclaration(room, fail) {
  const spec = room.moderation;
  if (spec === undefined) return;
  if (room.kind !== 'group' || !record(spec)) fail('moderation 只能声明在群聊中，且必须是对象');
  if (!validIds(spec.adminIds) || !spec.adminIds.length || spec.adminIds.some(id => !room.memberIds.includes(id)))
    fail('moderation.adminIds 必须是本群不重复的管理员账号');
  if (!validActions(spec.actions)) fail('moderation.actions 只支持不重复的 mute/kick');
  if (spec.violationConditions !== undefined) {
    if (!Array.isArray(spec.violationConditions)) fail('moderation.violationConditions 必须是数组');
    for (const condition of spec.violationConditions) {
      if (!record(condition) || typeof condition.id !== 'string' || !condition.id.trim()
        || !validIds(condition.textIncludes) || !condition.textIncludes.length
        || !validActions(condition.actions) || condition.actions.some(action => !spec.actions.includes(action)))
        fail('违规条件必须提供 id、非空 textIncludes 与已声明的 actions');
    }
    if (new Set(spec.violationConditions.map(row => row.id)).size !== spec.violationConditions.length)
      fail('moderation.violationConditions.id 不允许重复');
  }
}

export function createRoomModeration(spec, memberIds) {
  return { ...structuredClone(spec), memberStates: Object.fromEntries(memberIds.map(id => [id, { status: 'active' }])) };
}

export function canMemberSpeak(state, roomId, memberId) {
  const room = state.rooms[roomId];
  if (room?.moderation === undefined) return true;
  const member = room.moderation.memberStates[memberId];
  return room.memberIds.includes(memberId) && member?.status !== 'kicked'
    && !(member?.status === 'muted' && Date.parse(state.clock.virtualTime) < Date.parse(member.until));
}

export function historicalMemberIds(room) {
  if (room.moderation === undefined) return room.memberIds;
  return [...room.memberIds, ...Object.entries(room.moderation.memberStates)
    .filter(([, row]) => row.status === 'kicked').map(([id]) => id)];
}

/** 当前资格用于写入；历史资格仅用于存档来源校验，不能恢复发言或读取权限。 */
export function wasRoomMember(room, memberId, messageSeq) {
  const member = room.moderation?.memberStates[memberId];
  return room.memberIds.includes(memberId) || member?.status === 'kicked' && messageSeq < member.atSeq;
}

export function historicalValidationState(state) {
  if (!Object.values(state.rooms).some(room => Object.values(room.moderation?.memberStates ?? {}).some(row => row.status === 'kicked')))
    return state;
  return { ...state, rooms: Object.fromEntries(Object.entries(state.rooms).map(([id, room]) =>
    [id, room.moderation === undefined ? room : { ...room, memberIds: historicalMemberIds(room) }])) };
}

function audit(state, roomId, actorId, receipt) {
  state.updatedAt = state.clock.virtualTime;
  state.eventLog.push({ seq: (state.eventLog.at(-1)?.seq ?? 0) + 1, type: 'moderation_committed',
    roomId, ...(actorId === null ? {} : { actorId }), payload: receipt, timestamp: state.clock.virtualTime });
}

/** 输入不变；截止时刻属于恢复后的区间。 */
export function expireMemberMutes(state) {
  const due = Object.values(state.rooms).flatMap(room => Object.entries(room.moderation?.memberStates ?? {})
    .filter(([, row]) => row.status === 'muted' && Date.parse(state.clock.virtualTime) >= Date.parse(row.until))
    .map(([memberId, row]) => ({ roomId: room.id, memberId, until: row.until })));
  if (!due.length) return state;
  const next = structuredClone(state);
  for (const { roomId, memberId, until } of due) {
    next.rooms[roomId].moderation.memberStates[memberId] = { status: 'active' };
    audit(next, roomId, null, { action: 'mute_expired', memberId, until, status: 'active' });
  }
  return next;
}

export function applyModerationAction(state, { roomId, actorId, type, memberId, duration, conditionId, sourceMessageId }) {
  const room = state.rooms[roomId], spec = room?.moderation;
  if (!spec) reject('not_declared');
  if (!spec.actions.includes(type)) reject('action_not_declared');
  if (!spec.adminIds.includes(actorId) || !room.memberIds.includes(actorId)) reject('not_room_admin');
  if (!canMemberSpeak(state, roomId, actorId)) reject('admin_muted');
  if (!room.memberIds.includes(memberId)) reject('target_not_in_room');
  if (actorId === memberId) reject('self_moderation');
  const condition = (spec.violationConditions ?? []).find(row => row.id === conditionId);
  if (!condition || !condition.actions.includes(type)) reject('condition_not_declared');
  const source = state.messages.find(message => message.id === sourceMessageId);
  if (!source || source.roomId !== roomId || source.senderId !== memberId || source.kind !== 'text'
    || source.recalled || source.cycleId !== undefined && source.cycleId !== (state.cycleId ?? 1)
    || source.visibleTo && !source.visibleTo.includes(actorId)) reject('invalid_visible_source');
  if (!condition.textIncludes.some(text => source.text.includes(text))) reject('condition_not_met');
  let until = null;
  if (type === 'mute') {
    if (!Number.isSafeInteger(duration) || duration <= 0) reject('invalid_duration');
    const deadline = Date.parse(state.clock.virtualTime) + duration;
    if (!Number.isFinite(deadline) || Math.abs(deadline) > 8640000000000000) reject('invalid_duration');
    until = new Date(deadline).toISOString();
  }
  const next = structuredClone(state), targetRoom = next.rooms[roomId];
  const proof = { actorId, conditionId, sourceMessageId };
  targetRoom.moderation.memberStates[memberId] = type === 'mute'
    ? { status: 'muted', until, ...proof }
    : { status: 'kicked', since: state.clock.virtualTime, atSeq: state.nextMsgSeq, ...proof };
  targetRoom.typingActorIds = targetRoom.typingActorIds.filter(id => id !== memberId);
  if (type === 'kick') {
    targetRoom.memberIds = targetRoom.memberIds.filter(id => id !== memberId);
    if (state.activeRoomId === roomId && !Object.hasOwn(state.characterStates, memberId)) {
      const fallback = Object.values(next.rooms).find(row => row.id !== roomId && row.memberIds.includes(memberId));
      if (!fallback) reject('no_remaining_player_room');
      next.activeRoomId = fallback.id;
    }
  }
  const receipt = { action: type, memberId, status: type === 'mute' ? 'muted' : 'kicked',
    conditionId, sourceMessageId, ...(type === 'mute' ? { duration, until } : { atSeq: state.nextMsgSeq }) };
  audit(next, roomId, actorId, receipt);
  return { state: next, receipt };
}

export function validateRoomModeration(state, room, fail) {
  if (room.moderation === undefined) return;
  const members = room.moderation.memberStates;
  if (!record(members)) fail('moderation.memberStates 必须是对象');
  if (Object.values(members).some(member => !record(member))) fail('moderation.memberStates 条目必须是对象');
  validateModerationDeclaration({ ...room, memberIds: historicalMemberIds(room) }, fail);
  for (const id of room.memberIds) if (!Object.hasOwn(members, id)) fail('当前成员缺少管理状态');
  for (const [id, member] of Object.entries(members)) {
    if (!record(member) || !['active', 'muted', 'kicked'].includes(member.status)
      || (member.status === 'kicked') === room.memberIds.includes(id)) fail('管理状态与当前成员资格不一致');
    if (!Object.hasOwn(state.characterStates, id) && !Object.values(state.rooms).some(row => row.memberIds.includes(id)))
      fail('管理状态引用未知账号');
    if (member.status === 'active') continue;
    const source = state.messages.find(row => row.id === member.sourceMessageId);
    const action = member.status === 'muted' ? 'mute' : 'kick';
    const condition = (room.moderation.violationConditions ?? []).find(row => row.id === member.conditionId);
    if (!room.moderation.adminIds.includes(member.actorId) || !condition?.actions.includes(action)
      || !source || source.roomId !== room.id || source.senderId !== id || source.kind !== 'text'
      || source.visibleTo && !source.visibleTo.includes(member.actorId)
      || !condition.textIncludes.some(text => (source.recalled ? source.recalledOriginalText : source.text).includes(text)))
      fail('管理状态缺少有效声明或原消息依据');
    if (member.status === 'muted' && !iso(member.until)) fail('禁言截止时间无效');
    if (member.status === 'kicked' && (!iso(member.since) || !Number.isSafeInteger(member.atSeq)
      || member.atSeq < 1 || member.atSeq > state.nextMsgSeq || source.seq >= member.atSeq)) fail('踢出历史边界无效');
  }
}
