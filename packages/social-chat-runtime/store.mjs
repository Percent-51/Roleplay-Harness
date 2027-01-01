import { randomUUID } from 'node:crypto';
import { open, readFile, rename, rm } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import { dshStorageEnabled, originalLiveChatRegistry } from '../dsh-storage/original-format.mjs';
import { normalizeSocialChatPack } from './pack.mjs';
import { countdownValue } from './clock.mjs';
import { applyStandpointDelta, validateStandpoints } from './relations.mjs';
import { autonomousChatterChain } from './chatter-chain.mjs';
import { validateSubjects } from './subjects.mjs';
import { canReadSocialOriginal, hasReadSocialOriginal } from './moments.mjs';
import { createRoomModeration, canMemberSpeak, expireMemberMutes, wasRoomMember,
  historicalValidationState, validateRoomModeration } from './moderation.mjs';

export const SOCIAL_CHAT_STATE_SCHEMA = 'social-chat-state/v1';
/**
 * 状态契约：所有编辑返回 { state, ... }，不修改输入；单纯读写文件返回 state。
 * 未传 timestamp 时使用虚拟时钟，不读墙钟；turnSeq 由回合执行者推进。
 * 活跃房间的玩家可见消息即时已读；其他房间只有玩家可见的他人消息增加未读。
 * 玩家 ID 从房间成员与 characterStates 的差集取得，存档不增加隐含的包依赖。
 */
const fail = (message, code = 'SOCIAL_CHAT_STATE_INVALID') => { throw Object.assign(new Error(message), { code }); };
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const requireRecord = (value, path) => { if (!record(value)) fail(`${path} 必须是对象`); };
const requireString = (value, path, nonempty = false) => {
  if (typeof value !== 'string' || (nonempty && !value.trim())) fail(`${path} 必须是${nonempty ? '非空' : ''}字符串`);
};
const requireNumber = (value, path) => { if (typeof value !== 'number' || !Number.isFinite(value)) fail(`${path} 必须是有限数值`); };
const requireIds = (ids, path) => {
  if (!Array.isArray(ids) || ids.some(id => typeof id !== 'string' || !id.trim()) || new Set(ids).size !== ids.length)
    fail(`${path} 必须是不重复的字符串数组`);
};
const timestamp = (value, fallback) => {
  const time = value ?? fallback;
  requireString(time, 'timestamp');
  if (!/^\d{4}-\d{2}-\d{2}T/.test(time) || !Number.isFinite(Date.parse(time))) fail('timestamp 必须是 ISO 时间');
  return time;
};
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const playerOf = state => Object.values(state.rooms).flatMap(room => room.memberIds).find(id => !Object.hasOwn(state.characterStates, id));
const actorsOf = state => new Set([playerOf(state), ...Object.keys(state.characterStates)]);
const requireActor = (state, id) => { if (!actorsOf(state).has(id)) fail(`不存在的成员 ${id}`); };
const roomOf = (state, id) => {
  if (!Object.hasOwn(state.rooms, id)) fail(`不存在的房间 ${id}`);
  return state.rooms[id];
};
const memberOf = (state, room, id) => {
  requireActor(state, id);
  if (!room.memberIds.includes(id) && !(room.kind === 'feed' && room.memberIds.length === 0)) fail(`成员 ${id} 不在房间 ${room.id} 中`, 'SOCIAL_CHAT_ACCESS_DENIED');
};
const messageOf = (state, id) => {
  const message = state.messages.find(message => message.id === id);
  if (!message) fail(`不存在的消息 ${id}`);
  return message;
};
const canSee = (message, id) => message.visibleTo === null || message.visibleTo.includes(id);
const accessMessage = (state, message, id) => {
  memberOf(state, roomOf(state, message.roomId), id);
  if (!canSee(message, id)) fail(`成员 ${id} 无权查看消息 ${message.id}`, 'SOCIAL_CHAT_ACCESS_DENIED');
};
const historicalMemberOf = (state, room, id, seq) => {
  if (room.moderation === undefined) return memberOf(state, room, id);
  requireActor(state, id);
  if (!wasRoomMember(room, id, seq) && !(room.kind === 'feed' && !room.memberIds.length))
    fail(`成员 ${id} 不具有房间 ${room.id} 的历史资格`, 'SOCIAL_CHAT_ACCESS_DENIED');
};
const historicalMessageAccess = (state, message, id) => {
  historicalMemberOf(state, roomOf(state, message.roomId), id, message.seq);
  if (!canSee(message, id)) fail(`成员 ${id} 无权查看消息 ${message.id}`, 'SOCIAL_CHAT_ACCESS_DENIED');
};
function event(state, type, payload = {}, { roomId, actorId, time = state.clock.virtualTime } = {}) {
  state.updatedAt = timestamp(time);
  state.eventLog.push({ seq: (state.eventLog.at(-1)?.seq ?? 0) + 1, type,
    ...(roomId === undefined ? {} : { roomId }), ...(actorId === undefined ? {} : { actorId }), payload, timestamp: time });
}
function makeRoom({ id, kind, name, memberIds, topic = '', description = '', pinnedNotice = '',
  mutedByDefault = false, customWidgets = [], atmosphere = 'calm', moderation }) {
  return { id, kind, name, topic, description, memberIds: [...memberIds], pinnedNotice, unreadCount: 0,
    readWatermarks: Object.fromEntries(memberIds.map(id => [id, 0])), muted: mutedByDefault, typingActorIds: [],
    customWidgets: structuredClone(customWidgets), atmosphere,
    ...(moderation === undefined ? {} : { moderation: createRoomModeration(moderation, memberIds) }) };
}

function syncCountdownValues(state) {
  for (const [key, spec] of Object.entries(state.clock.countdowns ?? {})) {
    state.variables[key] = countdownValue(spec, state.clock.virtualTime, spec);
  }
}

/** 明确更新虚拟时钟；倒计时和后续消息、审计共享此时间，不读取墙钟。 */
export function advanceVirtualClock(state, { timestamp: time, variableDefs = [] } = {}) {
  const next = structuredClone(state);
  for (const def of variableDefs.filter(def => def.countdown)) {
    next.clock.countdowns ??= {};
    next.clock.countdowns[def.key] = { ...def.countdown,
      ...Object.fromEntries(['min', 'max', 'visibleToPlayer'].filter(key => def[key] !== undefined).map(key => [key, def[key]])) };
  }
  next.clock.virtualTime = timestamp(time, state.clock.virtualTime);
  const localDay = value => Date.parse(value.slice(0, 10) + 'T00:00:00Z');
  next.clock.day = Math.max(1, state.clock.day + Math.round((localDay(next.clock.virtualTime) - localDay(state.clock.virtualTime)) / 86400000));
  syncCountdownValues(next);
  if (next.clock.virtualTime !== state.clock.virtualTime || Object.keys(next.clock.countdowns ?? {}).some(key => next.variables[key] !== state.variables[key]))
    event(next, 'clock_advanced', { virtualTime: next.clock.virtualTime });
  return { state: expireMemberMutes(next) };
}

/** 原提议及归一化诊断随原会话落盘，不写独立日志或另一份状态。 */
export function recordModelDiagnostic(state, { actorId, roomId, ...diagnostic }) {
  memberOf(state, roomOf(state, roomId), actorId);
  const next = structuredClone(state);
  event(next, 'model_proposal_diagnostic', structuredClone(diagnostic), { actorId, roomId });
  return { state: next };
}

/** 提取、判定、实际提交与回读同原会话一起保存，不建立第二份权威状态。 */
export function recordCommitProposalReceipt(state, receipt) {
  const source = messageOf(state, receipt.input.messageId);
  accessMessage(state, source, receipt.input.actorId);
  if (source.roomId !== receipt.input.roomId || source.text !== receipt.input.text) fail('提交回执必须引用原输入');
  const next = structuredClone(state);
  event(next, 'player_commit_proposals', structuredClone(receipt), { roomId: source.roomId, actorId: source.senderId });
  return { state: next };
}

export function recordSocialInitiative(state, { roomId, actorId, type }) {
  memberOf(state, roomOf(state, roomId), actorId);
  const next = structuredClone(state);
  next.rooms[roomId].lastSocialInitiativeAt = next.clock.virtualTime;
  event(next, 'social_initiative_committed', { type }, { roomId, actorId });
  return { state: next };
}

/** 原话与窗口水位在同一状态内保存；摘要只在读取时由原话生成。 */
export function recordIdleProgress(state, { roomId, from, to, anchorMessageId, cycleId, rounds, status }) {
  const room = roomOf(state, roomId);
  if (room.kind !== 'group') fail('空档推进只支持群聊');
  timestamp(from); timestamp(to);
  if (Date.parse(to) < Date.parse(from) || cycleId !== (state.cycleId ?? 1)) fail('空档窗口或世次无效');
  if (!['completed', 'failed', 'interrupted'].includes(status) || !Array.isArray(rounds) || rounds.length > 3) fail('空档推进回执无效');
  if (anchorMessageId !== null) {
    const anchor = messageOf(state, anchorMessageId);
    if (anchor.roomId !== roomId || anchor.senderId !== playerOf(state)) fail('空档起点必须是本房间玩家消息');
  }
  for (const round of rounds) {
    requireIds(round.messageIds, 'idle.messageIds');
    if (!round.messageIds.length) fail('空档轮次须有实际原话');
    for (const id of round.messageIds) {
      const message = messageOf(state, id);
      if (message.roomId !== roomId || message.senderId === playerOf(state) || (message.cycleId ?? 1) !== cycleId)
        fail('空档原话必须来自本房间当前世次群友');
    }
  }
  const next = structuredClone(state);
  event(next, 'idle_progress_completed', { from, to, anchorMessageId, cycleId, rounds: structuredClone(rounds),
    status, processedTurnSeq: state.turnSeq }, { roomId });
  return { state: next };
}

/** 已校验的三人提案固定成员快照，不添加被排除者或改动既有房间。 */
export function ensureSocialGroup(state, { sourceRoomId, actorId, playerId, partnerId, name, sourceMessageId }) {
  const sourceRoom = roomOf(state, sourceRoomId), source = messageOf(state, sourceMessageId);
  if (sourceRoom.kind !== 'group' || source.roomId !== sourceRoomId) fail('建群来源必须为大群原消息');
  const memberIds = [playerId, actorId, partnerId];
  if (new Set(memberIds).size !== 3 || playerId !== playerOf(state)) fail('新小群必须为玩家与两名不同角色');
  for (const id of memberIds) accessMessage(state, source, id);
  requireString(name, '小群名称', true);
  if (name.length > 80) fail('小群名称过长');
  const next = structuredClone(state);
  let id = `social:${sourceRoomId}:${actorId}:${partnerId}:${next.turnSeq}`;
  while (Object.hasOwn(next.rooms, id)) id += ':next';
  const room = makeRoom({ id, kind: 'group', name, memberIds });
  Object.defineProperty(next.rooms, id, { value: room, enumerable: true, writable: true, configurable: true });
  event(next, 'social_group_created', { memberIds, sourceMessageId, sourceRoomId }, { roomId: id, actorId });
  return { state: next, room };
}

export function createSocialChatSession(rawPack, options = {}) {
  const pack = normalizeSocialChatPack(rawPack);
  if (options.cycleId !== undefined && (!Number.isSafeInteger(options.cycleId) || options.cycleId < 1)) fail('cycleId必须为正整数');
  const now = timestamp(typeof options.now === 'function' ? options.now() : options.now ?? new Date().toISOString());
  const virtualTime = timestamp(options.virtualTime, now);
  const state = {
    schemaVersion: SOCIAL_CHAT_STATE_SCHEMA, sessionId: options.sessionId ?? randomUUID(), workId: pack.id,
    cycleId: options.cycleId ?? 1,
    branchId: options.branchId ?? 'main', workspaceId: options.workspaceId ?? 'default', createdAt: now, updatedAt: now,
    turnSeq: 0, nextMsgSeq: 1, clock: { virtualTime, day: 1 },
    activeRoomId: (pack.rooms.find(room => room.kind === 'group' && room.memberIds.includes(pack.player.id))
      ?? pack.rooms.find(room => room.memberIds.includes(pack.player.id))).id,
    rooms: Object.fromEntries(pack.rooms.map(room => [room.id, makeRoom(room)])), messages: [], variables: {},
    relationships: {}, characterStates: {}, knowledgeNotes: [], eventLog: [],
    ...(pack.subjects?.length ? { subjectBindings: pack.subjects.map(({ id, accountIds }) => ({ id, accountIds: [...accountIds] })) } : {}),
  };
  state.characterStates = Object.fromEntries(pack.characters.map(char => [char.id,
    { online: 'online', mood: '', lastSpokeSeq: 0, lastActiveRoomId: null, lurkingStreak: 0 }]));
  state.relationships = Object.fromEntries(pack.characters.map(char => [char.id,
    Object.fromEntries(Object.entries(char.initialRelationships ?? {}).map(([targetId, value]) =>
      [targetId, { affinity: clamp(value.affinity ?? 0, -100, 100), trust: clamp(value.trust ?? 0, -100, 100), note: value.note ?? '', updatedSeq: 0 }]))]));
  state.variables = variableValues(state.variables, pack.initialVariables, pack.variableDefs);
  const countdowns = pack.variableDefs.filter(def => def.countdown).map(def => [def.key, {
    ...def.countdown, ...Object.fromEntries(['min', 'max', 'visibleToPlayer'].filter(key => def[key] !== undefined).map(key => [key, def[key]])),
  }]);
  if (countdowns.length) state.clock.countdowns = Object.fromEntries(countdowns);
  syncCountdownValues(state);
  // 先为开场消息分配 ID，允许作者在开场中引用稍后的同房间消息。
  const reservedIds = new Set(pack.initialMessages.flatMap(message => message.id ? [message.id] : []));
  const initialIds = pack.initialMessages.map((message, i) => {
    if (message.id) return message.id;
    let id = `msg:${i + 1}`;
    while (reservedIds.has(id)) id = `${id}:initial`;
    reservedIds.add(id);
    return id;
  });
  for (const [i, input] of pack.initialMessages.entries()) {
    appendInto(state, { ...input, replyToId: null }, initialIds[i]);
    if (input.recalled) {
      const message = state.messages.at(-1);
      message.recalled = true;
      message.recalledAt = message.timestamp;
      message.recalledOriginalText = message.text;
      message.text = '';
    }
  }
  for (const [i, input] of pack.initialMessages.entries()) {
    if (input.replyToId == null) continue;
    const original = messageOf(state, input.replyToId);
    if (original.roomId !== input.roomId) fail(`开场回复 ${initialIds[i]} 不能引用其他房间消息`);
    state.messages[i].replyToId = input.replyToId;
  }
  // createdAt/updatedAt 是建立存档的墙钟；开场消息时间不会冒充存档创建时间。
  state.updatedAt = now;
  validateState(state);
  return state;
}

function appendInto(state, input, initialId) {
  const room = roomOf(state, input.roomId);
  requireString(input.senderId, 'senderId', true);
  requireString(input.text, 'text');
  const kind = input.kind ?? 'text';
  if (!['text', 'system', 'moment', 'widget'].includes(kind)) fail(`非法消息 kind ${kind}`);
  if (kind !== 'system') memberOf(state, room, input.senderId);
  if (kind !== 'system' && !canMemberSpeak(state, room.id, input.senderId))
    fail(`成员 ${input.senderId} 正在被禁言`, 'SOCIAL_CHAT_ACCESS_DENIED');
  const mentions = input.mentions ?? [];
  requireIds(mentions, 'mentions');
  for (const id of mentions) requireActor(state, id);
  const visibleTo = input.visibleTo ?? null;
  if (visibleTo !== null) {
    requireIds(visibleTo, 'visibleTo');
    for (const id of visibleTo) memberOf(state, room, id);
    if (kind !== 'system' && !visibleTo.includes(input.senderId)) fail('visibleTo 必须包含发送者');
  }
  const replyToId = input.replyToId ?? null;
  if (replyToId !== null) {
    const original = messageOf(state, replyToId);
    if (original.roomId !== room.id || (kind !== 'system' && !canSee(original, input.senderId)))
      fail('回复只能引用发送者可见的同房间消息', 'SOCIAL_CHAT_ACCESS_DENIED');
  }
  const widgetPayload = input.widgetPayload ?? null;
  if (widgetPayload !== null) requireRecord(widgetPayload, 'widgetPayload');
  const seq = state.nextMsgSeq;
  let id = initialId ?? `msg:${seq}`;
  if (!initialId) while (state.messages.some(message => message.id === id)) id = `${id}:next`;
  const message = { id, seq, roomId: room.id, senderId: input.senderId, kind, text: input.text,
    cycleId: state.cycleId ?? 1,
    timestamp: timestamp(input.timestamp, state.clock.virtualTime), replyToId, mentions: [...mentions],
    recalled: false, recalledAt: null, recalledOriginalText: null, visibleTo: visibleTo && [...visibleTo],
    widgetPayload: widgetPayload && structuredClone(widgetPayload), reactions: {}, comments: [] };
  state.nextMsgSeq++;
  state.messages.push(message);
  const playerId = playerOf(state);
  if (room.memberIds.includes(input.senderId) || room.kind === 'feed' && !room.memberIds.length) room.readWatermarks[input.senderId] = seq;
  if ((room.memberIds.includes(playerId) || room.kind === 'feed' && !room.memberIds.length) && canSee(message, playerId)) {
    if (state.activeRoomId === room.id || input.senderId === playerId) {
      room.readWatermarks[playerId] = seq;
      room.unreadCount = 0;
    } else room.unreadCount++;
  }
  if (Object.hasOwn(state.characterStates, input.senderId)) {
    Object.assign(state.characterStates[input.senderId], { lastSpokeSeq: seq, lastActiveRoomId: room.id, lurkingStreak: 0 });
  }
  event(state, 'message_appended', { messageId: id, messageSeq: seq }, { roomId: room.id, actorId: input.senderId, time: message.timestamp });
  return message;
}

export function appendMessage(state, input) {
  const next = structuredClone(state);
  const message = appendInto(next, input);
  return { state: next, message };
}

export function recallMessage(state, { messageId, actorId, timestamp: time }, readAtBatchStart) {
  const next = structuredClone(state);
  const message = messageOf(next, messageId);
  accessMessage(next, message, actorId);
  if (message.senderId !== actorId) fail('只能撤回自己发出的消息', 'SOCIAL_CHAT_ACCESS_DENIED');
  if (!message.recalled) {
    // A relationship proposal can mark the new input read in this same batch.
    // Its position in the proposal list cannot prove an earlier reading.
    message.readBeforeRecall = Object.keys(next.rooms[message.roomId].readWatermarks)
      .filter(id => id !== actorId && hasReadSocialOriginal(next, id, message)
        && (readAtBatchStart === undefined || readAtBatchStart[id] >= message.seq));
    message.recalled = true;
    message.recalledAt = timestamp(time, next.clock.virtualTime);
    message.recalledOriginalText = message.text;
    message.text = '';
    event(next, 'message_recalled', { messageId }, { roomId: message.roomId, actorId, time: message.recalledAt });
  }
  return { state: next, message };
}

export function markRoomRead(state, { roomId, actorId, upToSeq }) {
  const next = structuredClone(state);
  const room = roomOf(next, roomId);
  memberOf(next, room, actorId);
  const limit = upToSeq ?? next.messages.reduce((seq, message) =>
    message.roomId === roomId && canSee(message, actorId) ? message.seq : seq, 0);
  if (!Number.isSafeInteger(limit) || limit < 0 || limit >= next.nextMsgSeq) fail('upToSeq 必须是现有消息范围内的非负整数');
  room.readWatermarks[actorId] = Math.max(room.readWatermarks[actorId] ?? 0, limit);
  if (actorId === playerOf(next)) room.unreadCount = 0;
  event(next, 'room_read', { upToSeq: room.readWatermarks[actorId] }, { roomId, actorId });
  return { state: next, room };
}

export function switchActiveRoom(state, roomId, playerId = 'player') {
  // 缺省参数也能正确处理作品自定义的玩家 ID。
  if (playerId === 'player' && playerOf(state) !== 'player') playerId = playerOf(state);
  if (playerId !== playerOf(state)) fail('只有玩家可以切换活跃房间');
  const result = markRoomRead(state, { roomId, actorId: playerId });
  result.state.activeRoomId = roomId;
  event(result.state, 'active_room_changed', {}, { roomId, actorId: playerId });
  return result;
}

export function ensureDirectRoom(state, { playerId = 'player', characterId, characterName }) {
  if (playerId === 'player' && playerOf(state) !== 'player') playerId = playerOf(state);
  requireActor(state, playerId);
  if (playerId !== playerOf(state) || !Object.hasOwn(state.characterStates, characterId)) fail('私聊需要玩家和一个现有角色');
  const next = structuredClone(state);
  const existing = Object.values(next.rooms).find(room => room.kind === 'dm' && room.memberIds.length === 2
    && room.memberIds.includes(playerId) && room.memberIds.includes(characterId));
  if (existing) return { state: next, room: existing };
  const id = `dm:${characterId}`;
  if (Object.hasOwn(next.rooms, id)) fail(`私聊 ID ${id} 已被其他房间占用`);
  const name = characterName ?? characterId;
  requireString(name, 'characterName', true);
  const room = makeRoom({ id, kind: 'dm', name, memberIds: [playerId, characterId] });
  Object.defineProperty(next.rooms, id, { value: room, enumerable: true, writable: true, configurable: true });
  event(next, 'room_created', { kind: 'dm', memberIds: room.memberIds }, { roomId: id });
  return { state: next, room };
}

export function createGroupRoom(state, { id, name, memberIds, topic = '', pinnedNotice = '' }) {
  requireString(id, 'id', true);
  requireString(name, 'name', true);
  requireString(topic, 'topic');
  requireString(pinnedNotice, 'pinnedNotice');
  requireIds(memberIds, 'memberIds');
  for (const memberId of memberIds) requireActor(state, memberId);
  if (!memberIds.length) fail('群聊至少需要一位成员');
  if (Object.hasOwn(state.rooms, id)) fail(`房间 ID ${id} 已存在`);
  const next = structuredClone(state);
  const room = makeRoom({ id, kind: 'group', name, memberIds, topic, pinnedNotice });
  Object.defineProperty(next.rooms, id, { value: room, enumerable: true, writable: true, configurable: true });
  event(next, 'room_created', { kind: 'group', memberIds: room.memberIds }, { roomId: id });
  return { state: next, room };
}

export function addMomentComment(state, { messageId, authorId, text, timestamp: time }) {
  requireString(text, 'text', true);
  const next = structuredClone(state);
  const message = messageOf(next, messageId);
  accessMessage(next, message, authorId);
  if (message.kind !== 'moment') fail('只能在动态消息下添加评论');
  if (message.recalled) fail('不能评论已撤回动态');
  const comment = { id: `${messageId}:comment:${message.comments.length + 1}`, authorId, text,
    timestamp: timestamp(time, next.clock.virtualTime) };
  message.comments.push(comment);
  event(next, 'moment_commented', { messageId, commentId: comment.id, cycleId: state.cycleId ?? 1 }, { roomId: message.roomId, actorId: authorId, time: comment.timestamp });
  return { state: next, message, comment };
}

export function toggleReaction(state, { messageId, actorId, emoji }) {
  requireString(emoji, 'emoji', true);
  const next = structuredClone(state);
  const message = messageOf(next, messageId);
  accessMessage(next, message, actorId);
  if (message.recalled) fail('不能回应已撤回消息');
  const members = Object.hasOwn(message.reactions, emoji) ? message.reactions[emoji] : [];
  const active = !members.includes(actorId);
  if (active) Object.defineProperty(message.reactions, emoji, { value: [...members, actorId], enumerable: true, writable: true, configurable: true });
  else if (members.length === 1) delete message.reactions[emoji];
  else message.reactions[emoji] = members.filter(id => id !== actorId);
  event(next, 'reaction_toggled', { messageId, emoji, active }, { roomId: message.roomId, actorId });
  return { state: next, message, active };
}

/** 发布时固定可见受众；仅在动态频道发帖，群可见取频道成员交集。 */
export function postMoment(state, { roomId, authorId, text, visibility = { mode: 'public' }, audienceLimit = null, timestamp: time }) {
  const room = roomOf(state, roomId);
  memberOf(state, room, authorId);
  if (room.kind !== 'feed') fail('动态必须发布到动态频道');
  requireString(text, 'text', true);
  requireRecord(visibility, 'visibility');
  if (!['public', 'groups', 'friends'].includes(visibility.mode)) fail('visibility.mode必须为public/groups/friends');
  let visibleTo = null;
  if (visibility.mode === 'friends') {
    requireIds(visibility.actorIds, 'visibility.actorIds');
    for (const id of visibility.actorIds) memberOf(state, room, id);
    visibleTo = [...new Set([authorId, ...visibility.actorIds])];
  } else if (visibility.mode === 'groups') {
    requireIds(visibility.roomIds, 'visibility.roomIds');
    if (!visibility.roomIds.length) fail('指定群可见至少需要一个群');
    const members = visibility.roomIds.flatMap(id => {
      const group = roomOf(state, id);
      if (group.kind !== 'group') fail('指定群可见只能引用群聊');
      memberOf(state, group, authorId);
      return group.memberIds;
    });
    visibleTo = [...new Set([authorId, ...members.filter(id => !room.memberIds.length || room.memberIds.includes(id))])];
  }
  let audienceRestricted = false;
  if (audienceLimit !== null) {
    requireIds(audienceLimit, 'audienceLimit');
    const requested = visibleTo ?? [...actorsOf(state)].filter(id => !room.memberIds.length || room.memberIds.includes(id));
    visibleTo = requested.filter(id => audienceLimit.includes(id));
    audienceRestricted = visibleTo.length !== requested.length;
    visibility = { mode: 'friends', actorIds: visibleTo };
  }
  return { ...appendMessage(state, { roomId, senderId: authorId, text, kind: 'moment', visibleTo,
    widgetPayload: { visibility: structuredClone(visibility) }, timestamp: time }), audienceRestricted };
}

export function likeMoment(state, { messageId, actorId }) {
  if (messageOf(state, messageId).kind !== 'moment') fail('只能点赞动态');
  return toggleReaction(state, { messageId, actorId, emoji: '♡' });
}

export function recordAutonomousBatch(state, { roomId, timestamp: time }) {
  const room = roomOf(state, roomId);
  if (room.kind !== 'group') fail('自治批次仅用于群聊');
  const next = structuredClone(state);
  next.rooms[roomId].lastAutonomousAt = timestamp(time, state.clock.virtualTime);
  event(next, 'autonomous_batch_started', {}, { roomId, time: next.rooms[roomId].lastAutonomousAt });
  return { state: next };
}

/** 群气泡和谈资消费一并提交；失败、空输出与仅私信不经过此入口。 */
export function appendChatterTopicMessage(state, input, topicId) {
  requireString(topicId, 'topicId', true);
  if (roomOf(state, input.roomId).kind !== 'group' || !Object.hasOwn(state.characterStates, input.senderId))
    fail('谈资消费必须由群内角色实际发言');
  requireString(input.text, 'text', true);
  if (state.eventLog.some(row => row.type === 'chatter_topic_consumed' && row.roomId === input.roomId
    && row.payload.topicId === topicId)) fail('谈资已消费');
  const next = structuredClone(state);
  const message = appendInto(next, input);
  event(next, 'chatter_topic_consumed', { topicId, messageId: message.id },
    { roomId: input.roomId, actorId: input.senderId, time: message.timestamp });
  return { state: next, message };
}

/** 一次内容调用的多气泡同属一跳；hop=0只延续该次起话的后续气泡。 */
export function appendChatterReplyMessage(state, input, { rootMessageId, sourceMessageId = null, hop }) {
  if (roomOf(state, input.roomId).kind !== 'group' || !Object.hasOwn(state.characterStates, input.senderId)
    || (input.kind ?? 'text') !== 'text') fail('自治接话必须由群内角色发送文本');
  requireString(input.text, 'text', true);
  const source = autonomousChatterChain(state, input.roomId, sourceMessageId ?? rootMessageId);
  if (!source || source.rootMessageId !== rootMessageId || !Number.isSafeInteger(hop) || hop < 0 || hop > 2
    || (sourceMessageId ? hop !== source.hop + 1 || input.replyToId !== sourceMessageId
      || source.message.senderId === input.senderId : hop !== 0 || source.hop !== 0)) fail('自治接话来源或跳数非法');
  const next = structuredClone(state), message = appendInto(next, input);
  event(next, 'chatter_reply_committed', { rootMessageId, sourceMessageId, hop, messageId: message.id },
    { roomId: input.roomId, actorId: input.senderId, time: message.timestamp });
  return { state: next, message };
}

function variableValues(current, patch, variableDefs) {
  requireRecord(patch, 'patch');
  if (!Array.isArray(variableDefs)) fail('variableDefs 必须是数组');
  const next = { ...current };
  for (const [key, value] of Object.entries(patch)) {
    const def = variableDefs.find(def => def.key === key);
    const kind = def?.kind ?? (Object.hasOwn(current, key) ? typeof current[key] : typeof value);
    if (!['number', 'string', 'boolean'].includes(kind) || typeof value !== kind) fail(`变量 ${key} 必须是 ${kind}`);
    let result = value;
    if (kind === 'number') {
      requireNumber(value, `变量 ${key}`);
      if (def?.min !== undefined) requireNumber(def.min, `${key}.min`);
      if (def?.max !== undefined) requireNumber(def.max, `${key}.max`);
      if ((def?.min ?? -Infinity) > (def?.max ?? Infinity)) fail(`变量 ${key} min 不得大于 max`);
      result = clamp(value, def?.min ?? -Infinity, def?.max ?? Infinity);
    }
    Object.defineProperty(next, key, { value: result, enumerable: true, writable: true, configurable: true });
  }
  return next;
}

export function applyVariablePatch(state, patch, variableDefs = []) {
  const variables = variableValues(state.variables, patch, variableDefs);
  const next = structuredClone(state);
  next.variables = variables;
  syncCountdownValues(next);
  event(next, 'variables_patched', { keys: Object.keys(patch) });
  return { state: next, variables };
}

export function updateRelationship(state, { characterId, targetId, affinityDelta = 0, trustDelta = 0, note, sourceMessageId,
  derivedFromMemoryIds, respectDelta, warinessDelta, tags, reason, pack, allowThirdParty = false, relationshipSource }) {
  if (!Object.hasOwn(state.characterStates, characterId)) fail(`不存在的角色 ${characterId}`);
  requireActor(state, targetId);
  requireNumber(affinityDelta, 'affinityDelta');
  requireNumber(trustDelta, 'trustDelta');
  if (note !== undefined) requireString(note, 'note');
  if (derivedFromMemoryIds !== undefined) requireIds(derivedFromMemoryIds, 'relationship.derivedFromMemoryIds');
  const source = sourceMessageId === undefined ? null : messageOf(state, sourceMessageId);
  if (source) accessMessage(state, source, characterId);
  if (source?.recalled && !canReadSocialOriginal(state, characterId, source))
    fail('撤回前没有读到原话，不能用作关系来源', 'SOCIAL_CHAT_ACCESS_DENIED');
  let next = structuredClone(state);
  if (pack && source && (source.cycleId === undefined || source.cycleId === (state.cycleId ?? 1))
    && hasReadSocialOriginal(state, characterId, source)
    && (note?.trim() || reason?.trim())) next = applyStandpointDelta(next, {
    selfId: characterId, targetId, roomId: source.roomId, sourceMessageId, pack, allowThirdParty,
    deltas: { affinity: clamp(affinityDelta, -20, 20), trust: clamp(trustDelta, -20, 20),
      ...(respectDelta === undefined ? {} : { respect: respectDelta }), ...(warinessDelta === undefined ? {} : { wariness: warinessDelta }) },
    tags, reason: (reason ?? note).slice(0, 512),
  }).state;
  const current = Object.hasOwn(next.relationships[characterId], targetId) ? next.relationships[characterId][targetId]
    : { affinity: 0, trust: 0, note: '', updatedSeq: 0 };
  const relationship = { affinity: clamp(current.affinity + affinityDelta, -100, 100),
    trust: clamp(current.trust + trustDelta, -100, 100), note: note ?? current.note, updatedSeq: next.nextMsgSeq - 1 };
  Object.defineProperty(next.relationships[characterId], targetId, { value: relationship, enumerable: true, writable: true, configurable: true });
  event(next, 'relationship_updated', { targetId, ...relationship, affinityDelta, trustDelta, cycleId: state.cycleId ?? 1,
    ...(relationshipSource === undefined ? {} : { relationshipSource }),
    ...(derivedFromMemoryIds === undefined ? {} : { derivedFromMemoryIds: [...derivedFromMemoryIds] }),
    ...(source ? { sourceMessageId: source.id } : {}) }, { actorId: characterId, ...(source ? { roomId: source.roomId } : {}) });
  return { state: next, relationship };
}

const NOTE_KINDS = ['entity_registry', 'relationship_impression', 'story_diary', 'player_note'];
function validateNote(state, note) {
  if (note.derivedFromMemoryIds !== undefined) requireIds(note.derivedFromMemoryIds, 'note.derivedFromMemoryIds');
  if (note.cycleId !== undefined && (!Number.isSafeInteger(note.cycleId) || note.cycleId < 1)) fail('note.cycleId必须为正整数');
  if (note.confidence !== undefined && !['rumor', 'confirmed'].includes(note.confidence)) fail('note.confidence 必须是 rumor 或 confirmed');
  requireString(note.id, 'note.id', true);
  if (!NOTE_KINDS.includes(note.kind)) fail('note.kind 必须是四类记忆档案之一');
  for (const key of ['title', 'text', 'originalText']) requireString(note[key], `note.${key}`, key === 'title');
  requireIds(note.knownBy, 'note.knownBy');
  for (const id of note.knownBy) requireActor(state, id);
  if (note.actorId !== undefined) {
    requireActor(state, note.actorId);
    if (note.roomId !== null) historicalMemberOf(state, roomOf(state, note.roomId), note.actorId, note.createdSeq);
  }
  if (note.scope !== undefined) {
    requireRecord(note.scope, 'note.scope');
    const expected = { workspaceId: state.workspaceId, runtimeId: 'social-chat-runtime', workId: state.workId,
      sessionId: state.sessionId, branchId: state.branchId };
    if (!isDeepStrictEqual(note.scope, expected)) fail('note.scope 必须归属当前五维会话');
  }
  if (typeof note.pinned !== 'boolean' || typeof note.suppressed !== 'boolean') fail('note.pinned/suppressed 必须是 boolean');
  if (!Number.isSafeInteger(note.createdSeq) || note.createdSeq < 0 || note.createdSeq >= state.nextMsgSeq) fail('note.createdSeq 超出消息范围');
  if (note.roomId !== null) roomOf(state, note.roomId);
  if (note.sourceMessageId !== null) {
    const message = messageOf(state, note.sourceMessageId);
    if (note.roomId !== null && note.roomId !== message.roomId) fail('记忆来源消息与 roomId 不一致');
    // 来源不改变知情边界；只准将该消息的可见内容归入已知者档案。
    for (const id of note.knownBy) historicalMessageAccess(state, message, id);
  }
}

export function addKnowledgeNote(state, noteInput) {
  const next = structuredClone(state);
  let id = noteInput.id ?? `note:${next.knowledgeNotes.length + 1}`;
  if (noteInput.id === undefined) while (next.knowledgeNotes.some(note => note.id === id)) id = `${id}:next`;
  if (next.knowledgeNotes.some(note => note.id === id)) fail(`记忆 ID ${id} 已存在`);
  const sourceMessageId = noteInput.sourceMessageId ?? null;
  const note = { id, kind: noteInput.kind, title: noteInput.title, text: noteInput.text,
    cycleId: state.cycleId ?? 1,
    originalText: noteInput.originalText ?? noteInput.text, sourceMessageId,
    roomId: noteInput.roomId ?? (sourceMessageId === null ? null : messageOf(next, sourceMessageId).roomId),
    knownBy: [...(noteInput.knownBy ?? [playerOf(next)])], pinned: noteInput.pinned ?? false,
    suppressed: noteInput.suppressed ?? false, createdSeq: next.nextMsgSeq - 1 };
  if (noteInput.actorId !== undefined) note.actorId = noteInput.actorId;
  if (noteInput.confidence !== undefined) note.confidence = noteInput.confidence;
  if (noteInput.derivedFromMemoryIds !== undefined) {
    requireIds(noteInput.derivedFromMemoryIds, 'note.derivedFromMemoryIds');
    note.derivedFromMemoryIds = [...noteInput.derivedFromMemoryIds];
  }
  note.scope = { workspaceId: next.workspaceId, runtimeId: 'social-chat-runtime', workId: next.workId,
    sessionId: next.sessionId, branchId: next.branchId };
  validateNote(next, note);
  next.knowledgeNotes.push(note);
  event(next, 'knowledge_note_added', { noteId: id });
  return { state: next, note };
}

export function updateKnowledgeNote(state, noteId, patch) {
  requireRecord(patch, 'patch');
  const allowed = ['kind', 'title', 'text', 'knownBy', 'pinned', 'suppressed', 'confidence'];
  for (const key of Object.keys(patch)) if (!allowed.includes(key)) fail(`记忆字段 ${key} 不可编辑；原文与来源保留作审计`);
  const next = structuredClone(state);
  const index = next.knowledgeNotes.findIndex(note => note.id === noteId);
  if (index === -1) fail(`不存在的记忆 ${noteId}`);
  const note = { ...next.knowledgeNotes[index], ...structuredClone(patch) };
  validateNote(next, note);
  next.knowledgeNotes[index] = note;
  event(next, 'knowledge_note_updated', { noteId, keys: Object.keys(patch) });
  return { state: next, note };
}

/** 冷读检查完整账本及引用；不补缺失字段、不重算或改写存档。 */
function validateState(state) {
  requireRecord(state, 'state');
  if (state.cycleId !== undefined && (!Number.isSafeInteger(state.cycleId) || state.cycleId < 1)) fail('cycleId必须为正整数');
  if (state.schemaVersion !== SOCIAL_CHAT_STATE_SCHEMA) fail(`schemaVersion 必须是 ${SOCIAL_CHAT_STATE_SCHEMA}`);
  for (const key of ['sessionId', 'workId', 'branchId', 'workspaceId', 'activeRoomId']) requireString(state[key], key, true);
  for (const key of ['createdAt', 'updatedAt']) timestamp(state[key]);
  for (const key of ['turnSeq', 'nextMsgSeq']) if (!Number.isSafeInteger(state[key]) || state[key] < (key === 'nextMsgSeq' ? 1 : 0)) fail(`${key} 非法`);
  requireRecord(state.clock, 'clock');
  timestamp(state.clock.virtualTime);
  if (!Number.isSafeInteger(state.clock.day) || state.clock.day < 1) fail('clock.day 非法');
  if (state.clock.countdowns !== undefined) {
    requireRecord(state.clock.countdowns, 'clock.countdowns');
    for (const spec of Object.values(state.clock.countdowns)) {
      requireRecord(spec, 'clock.countdown');
      timestamp(spec.deadline);
      if (!['minutes', 'days'].includes(spec.unit)) fail('clock.countdown.unit 非法');
      for (const key of ['min', 'max']) if (spec[key] !== undefined) requireNumber(spec[key], `clock.countdown.${key}`);
      if ((spec.min ?? 0) > (spec.max ?? Infinity)) fail('clock.countdown.min 不得大于max');
      if (spec.visibleToPlayer !== undefined && typeof spec.visibleToPlayer !== 'boolean') fail('clock.countdown.visibleToPlayer 必须是boolean');
    }
  }
  for (const key of ['rooms', 'variables', 'relationships', 'characterStates']) requireRecord(state[key], key);
  validateSubjects(state.subjectBindings, Object.keys(state.characterStates), fail, 'subjectBindings');
  for (const key of ['messages', 'knowledgeNotes', 'eventLog']) if (!Array.isArray(state[key])) fail(`${key} 必须是数组`);
  const playerIds = [...new Set(Object.values(state.rooms).flatMap(room => Array.isArray(room?.memberIds) ? room.memberIds : []))]
    .filter(id => !Object.hasOwn(state.characterStates, id));
  if (playerIds.length !== 1) fail('房间成员必须包含且仅包含一个玩家身份');
  for (const [id, room] of Object.entries(state.rooms)) {
    requireRecord(room, `rooms.${id}`);
    if (room.id !== id) fail(`rooms.${id}.id 不一致`);
    requireString(id, 'room.id', true);
    if (!['group', 'dm', 'feed'].includes(room.kind)) fail(`rooms.${id}.kind 非法`);
    for (const key of ['name', 'topic', 'description', 'pinnedNotice']) requireString(room[key], `rooms.${id}.${key}`, key === 'name');
    requireIds(room.memberIds, `rooms.${id}.memberIds`);
    for (const actorId of room.memberIds) requireActor(state, actorId);
    validateRoomModeration(state, room, fail);
    if (room.kind === 'dm' && room.memberIds.length !== 2) fail('私聊必须有两位成员');
    if (!Number.isSafeInteger(room.unreadCount) || room.unreadCount < 0) fail('unreadCount 非法');
    requireRecord(room.readWatermarks, 'readWatermarks');
    for (const [actorId, seq] of Object.entries(room.readWatermarks)) {
      historicalMemberOf(state, room, actorId, seq);
      if (!Number.isSafeInteger(seq) || seq < 0 || seq >= state.nextMsgSeq) fail('readWatermarks 超出消息范围');
    }
    if (typeof room.muted !== 'boolean') fail('room.muted 必须是 boolean');
    if (room.lastAutonomousAt !== undefined) timestamp(room.lastAutonomousAt);
    if (room.lastSocialInitiativeAt !== undefined) timestamp(room.lastSocialInitiativeAt);
    if (room.atmosphere !== undefined && !['calm','lively','tense'].includes(room.atmosphere)) fail('room.atmosphere无效');
    requireIds(room.typingActorIds, 'typingActorIds');
    for (const actorId of room.typingActorIds) memberOf(state, room, actorId);
    if (!Array.isArray(room.customWidgets) || room.customWidgets.some(widget => !record(widget))) fail('customWidgets 必须是对象数组');
  }
  memberOf(state, roomOf(state, state.activeRoomId), playerIds[0]);
  const ids = new Set();
  let seq = 0;
  for (const message of state.messages) {
    requireRecord(message, 'message');
    if (message.cycleId !== undefined && (!Number.isSafeInteger(message.cycleId) || message.cycleId < 1)) fail('message.cycleId必须为正整数');
    requireString(message.id, 'message.id', true);
    if (ids.has(message.id) || !Number.isSafeInteger(message.seq) || message.seq <= seq) fail('消息 ID/seq 重复或顺序非法');
    ids.add(message.id);
    seq = message.seq;
    const room = roomOf(state, message.roomId);
    requireString(message.senderId, 'message.senderId', true);
    if (!['text', 'system', 'moment', 'widget'].includes(message.kind)) fail('message.kind 非法');
    if (message.kind !== 'system') historicalMemberOf(state, room, message.senderId, message.seq);
    requireString(message.text, 'message.text');
    timestamp(message.timestamp);
    if (message.replyToId !== null) {
      const original = messageOf(state, message.replyToId);
      if (original.roomId !== message.roomId) fail('消息回复跨越房间');
    }
    requireIds(message.mentions, 'message.mentions');
    for (const id of message.mentions) requireActor(state, id);
    if (typeof message.recalled !== 'boolean') fail('message.recalled 必须是 boolean');
    if (message.recalled) {
      timestamp(message.recalledAt);
      requireString(message.recalledOriginalText, 'recalledOriginalText');
      if (message.readBeforeRecall !== undefined) {
        requireIds(message.readBeforeRecall, 'message.readBeforeRecall');
        for (const id of message.readBeforeRecall) {
          historicalMemberOf(state, room, id, message.seq);
          if (id === message.senderId || !(room.readWatermarks[id] >= message.seq)) fail('撤回时的读者记录无效');
        }
      }
    } else if (message.recalledAt !== null || message.recalledOriginalText !== null || message.readBeforeRecall !== undefined)
      fail('未撤回消息不得携带撤回记录');
    if (message.visibleTo !== null) {
      requireIds(message.visibleTo, 'visibleTo');
      for (const id of message.visibleTo) historicalMemberOf(state, room, id, message.seq);
    }
    if (message.widgetPayload !== null) requireRecord(message.widgetPayload, 'widgetPayload');
    requireRecord(message.reactions, 'reactions');
    for (const [emoji, members] of Object.entries(message.reactions)) {
      requireString(emoji, 'reaction.emoji', true);
      requireIds(members, 'reaction.actors');
      for (const id of members) historicalMessageAccess(state, message, id);
    }
    if (!Array.isArray(message.comments)) fail('comments 必须是数组');
    const commentIds = new Set();
    for (const comment of message.comments) {
      requireRecord(comment, 'comment');
      requireString(comment.id, 'comment.id', true);
      if (commentIds.has(comment.id)) fail('评论 ID 重复');
      commentIds.add(comment.id);
      historicalMessageAccess(state, message, comment.authorId);
      requireString(comment.text, 'comment.text', true);
      timestamp(comment.timestamp);
    }
  }
  if (state.nextMsgSeq !== seq + 1) fail('nextMsgSeq 与消息账本不一致');
  for (const [key, value] of Object.entries(state.variables)) {
    if (!['number', 'string', 'boolean'].includes(typeof value)) fail(`变量 ${key} 类型非法`);
    if (typeof value === 'number') requireNumber(value, `变量 ${key}`);
  }
  for (const [id, char] of Object.entries(state.characterStates)) {
    requireString(id, 'characterId', true);
    requireRecord(char, 'characterState');
    if (!['online', 'away', 'busy', 'offline'].includes(char.online)) fail('characterState.online 非法');
    requireString(char.mood, 'characterState.mood');
    if (!Number.isSafeInteger(char.lastSpokeSeq) || char.lastSpokeSeq < 0 || char.lastSpokeSeq >= state.nextMsgSeq) fail('lastSpokeSeq 超出消息范围');
    if (char.lastActiveRoomId !== null) historicalMemberOf(state, roomOf(state, char.lastActiveRoomId), id, char.lastSpokeSeq);
    if (!Number.isSafeInteger(char.lurkingStreak) || char.lurkingStreak < 0) fail('lurkingStreak 非法');
    if (!Object.hasOwn(state.relationships, id)) fail(`缺少角色 ${id} 的关系账本`);
  }
  for (const [id, targets] of Object.entries(state.relationships)) {
    if (!Object.hasOwn(state.characterStates, id)) fail(`关系账本角色 ${id} 不存在`);
    requireRecord(targets, 'relationships');
    for (const [targetId, relation] of Object.entries(targets)) {
      requireActor(state, targetId);
      requireRecord(relation, 'relationship');
      for (const key of ['affinity', 'trust']) {
        requireNumber(relation[key], key);
        if (relation[key] < -100 || relation[key] > 100) fail(`关系 ${key} 超出范围`);
      }
      requireString(relation.note, 'relationship.note');
      if (!Number.isSafeInteger(relation.updatedSeq) || relation.updatedSeq < 0 || relation.updatedSeq >= state.nextMsgSeq) fail('relationship.updatedSeq 超出范围');
    }
  }
  const noteIds = new Set();
  for (const note of state.knowledgeNotes) {
    requireRecord(note, 'knowledgeNote');
    validateNote(state, note);
    if (noteIds.has(note.id)) fail('记忆 ID 重复');
    noteIds.add(note.id);
  }
  let eventSeq = 0;
  for (const entry of state.eventLog) {
    requireRecord(entry, 'event');
    if (entry.seq !== ++eventSeq) fail('eventLog.seq 顺序非法');
    requireString(entry.type, 'event.type', true);
    timestamp(entry.timestamp);
    if (entry.roomId !== undefined) roomOf(state, entry.roomId);
    if (entry.actorId !== undefined) requireString(entry.actorId, 'event.actorId', true);
    if (entry.payload !== undefined) requireRecord(entry.payload, 'event.payload');
    if (entry.type === 'card_room_evaluated') {
      const p = entry.payload; requireRecord(p, 'card_room_evaluated.payload');
      if (!Number.isFinite(p.elapsedMs) || p.elapsedMs < 0 || !Number.isSafeInteger(p.cycleId) || p.cycleId < 1
        || !['started', 'completed', 'quiet', 'failed'].includes(p.status)) fail('卡页评估回执无效');
      requireIds(p.messageIds, 'card.messageIds');
      for (const id of p.messageIds) if (messageOf(state, id).roomId !== entry.roomId) fail('卡页原话来源不在该会话');
      if (p.sourceMessageId !== undefined && messageOf(state, p.sourceMessageId).roomId !== entry.roomId)
        fail('卡页接话来源不在该会话');
    }
    if (entry.type === 'idle_progress_completed') {
      const payload = entry.payload;
      requireRecord(payload, 'idle.payload'); timestamp(payload.from); timestamp(payload.to);
      if (Date.parse(payload.to) < Date.parse(payload.from) || !Number.isSafeInteger(payload.cycleId) || payload.cycleId < 1
        || !Number.isSafeInteger(payload.processedTurnSeq) || payload.processedTurnSeq < 0 || payload.processedTurnSeq > state.turnSeq
        || !['completed', 'failed', 'interrupted'].includes(payload.status)
        || !Array.isArray(payload.rounds) || payload.rounds.length > 3 || state.rooms[entry.roomId]?.kind !== 'group')
        fail('空档推进保存回执无效');
      if (payload.anchorMessageId !== null) {
        const anchor = messageOf(state, payload.anchorMessageId);
        if (anchor.roomId !== entry.roomId || anchor.senderId !== playerOf(state)) fail('空档保存起点必须是本房间玩家消息');
      }
      const seen = new Set();
      for (const round of payload.rounds) {
        requireRecord(round, 'idle.round'); requireIds(round.messageIds, 'idle.messageIds');
        if (!round.messageIds.length) fail('空档保存轮次须有实际原话');
        if (round.topicId !== undefined) requireString(round.topicId, 'idle.topicId', true);
        for (const id of round.messageIds) {
          const message = messageOf(state, id);
          if (seen.has(id) || message.roomId !== entry.roomId || message.senderId === playerOf(state)
            || (message.cycleId ?? 1) !== payload.cycleId) fail('空档保存原话或轮次无效');
          seen.add(id);
        }
      }
    }
  }
  for (const edge of state.standpoints?.edges ?? []) {
    const room = state.rooms[edge.roomId], source = state.messages.find(row => row.id === edge.sourceMessageId);
    if (room?.moderation && source) {
      historicalMemberOf(state, room, edge.selfId, source.seq);
      if (room.kind !== 'dm') historicalMemberOf(state, room, edge.targetId, source.seq);
      for (const id of edge.knownBy ?? []) historicalMessageAccess(state, source, id);
    }
  }
  validateStandpoints(historicalValidationState(state));
  return state;
}

export async function saveSessionToFile(filePath, state, { dshStorage } = {}) {
  validateState(state);
  let text;
  try { text = JSON.stringify(state, null, 2); }
  catch (cause) { throw Object.assign(new Error(`会话无法序列化：${cause.message}`), { code: 'SOCIAL_CHAT_STATE_INVALID', cause }); }
  // 检查实际序列化产物，避免内存中的值在 JSON 中悄悄丢失。
  const restored = validateState(JSON.parse(text));
  if (!isDeepStrictEqual(restored, state)) fail('会话含有不能无损保存的 JSON 数据');
  if (dshStorageEnabled(dshStorage)) {
    await originalLiveChatRegistry.get('live_chat').document.write(filePath, text);
    return state;
  }
  const tmpPath = `${filePath}.${randomUUID()}.tmp`;
  let handle;
  try {
    handle = await open(tmpPath, 'wx');
    await handle.writeFile(text, 'utf8');
    await handle.sync();
    await handle.close();
    handle = null;
    await rename(tmpPath, filePath);
  } catch (error) {
    if (handle) await handle.close().catch(() => {});
    await rm(tmpPath, { force: true }).catch(() => {});
    throw error;
  }
  return state;
}

export async function loadSessionFromFile(filePath, { dshStorage } = {}) {
  const text = dshStorageEnabled(dshStorage)
    ? await originalLiveChatRegistry.get('live_chat').document.read(filePath) : await readFile(filePath, 'utf8');
  let state;
  try { state = JSON.parse(text); }
  catch (cause) { throw Object.assign(new Error(`会话 JSON 解析失败：${cause.message}`), { code: 'SOCIAL_CHAT_STATE_INVALID', cause }); }
  return validateState(state);
}
