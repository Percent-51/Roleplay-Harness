import { canReadSocialOriginal, canSeeSocialMessage, hasReadSocialOriginal } from './moments.mjs';

export const STANDPOINT_METRICS = Object.freeze(['trust', 'affinity', 'respect', 'wariness']);
export const STANDPOINT_TAGS = Object.freeze(['ally', 'rival', 'superior', 'crush', 'debtor']);
const fail = message => { throw Object.assign(new Error(message), { code: 'SOCIAL_CHAT_STANDPOINT_INVALID' }); };
const clamp = value => Math.min(100, Math.max(-100, value));
const neutral = () => ({ trust: 0, affinity: 0, respect: 0, wariness: 0, tags: [], reason: '', sourceMessageId: null });
const actorIds = state => new Set([...Object.keys(state.characterStates ?? {}), ...Object.values(state.rooms).flatMap(room => room.memberIds)]);
const sameCycle = (state, row) => row.cycleId === (state.cycleId ?? 1);

/** 模型提案资格；宿主直接更新关系不经过此门。语义由人物按原消息判断。 */
export function qualifyRelationshipProposal(state, { proposal, actorId, roomId, visibleMessages }) {
  if (proposal.source === undefined || proposal.source === null || proposal.source === '')
    return { reason: 'missing_relationship_source' };
  if (!['respect', 'violation', 'relationship_event'].includes(proposal.source))
    return { reason: 'unknown_relationship_source' };
  if (typeof proposal.sourceMessageId !== 'string' || !proposal.sourceMessageId.trim())
    return { reason: 'missing_relationship_source_message' };
  const source = state.messages.find(row => row.id === proposal.sourceMessageId);
  if (!source || !visibleMessages.some(row => row.id === source.id) || source.roomId !== roomId
    || source.cycleId !== undefined && source.cycleId !== (state.cycleId ?? 1)
    || !hasReadSocialOriginal(state, actorId, source))
    return { reason: 'invalid_relationship_source_message' };
  const reason = proposal.note ?? proposal.reason;
  if (typeof reason !== 'string' || !reason.trim()) return { reason: 'missing_relationship_event_reason' };
  return { sourceMessage: source.recalled ? { id: source.id } : source, kind: proposal.source };
}

export function initialStandpoint(selfId, targetId, pack) {
  const actor = pack?.characters.find(row => row.id === selfId);
  const legacy = actor?.initialRelationships?.[targetId];
  const declared = actor?.initialStandpoints?.[targetId];
  return { ...neutral(), ...(legacy ? { trust: clamp(legacy.trust ?? 0), affinity: clamp(legacy.affinity ?? 0), reason: legacy.note ?? '' } : {}),
    ...(declared ?? {}), sourceMessageId: null, provenance: declared || legacy ? 'author' : 'neutral', selfId, targetId };
}

/** scope固定当前viewer/room；只返回该房间受权记录，不能从私聊回写公共看法。 */
export function projectStandpoint(selfId, targetId, { state, pack, roomId, viewerId = selfId } = {}) {
  const room = state.rooms[roomId];
  if (!room?.memberIds.includes(viewerId) || !room.memberIds.includes(selfId) || !actorIds(state).has(targetId))
    throw Object.assign(new Error('立场读取身份或房间未授权'), { code: 'SOCIAL_CHAT_ACCESS_DENIED' });
  const rows = (state.standpoints?.edges ?? []).filter(row => sameCycle(state, row) && row.roomId === roomId
    && row.selfId === selfId && row.targetId === targetId && row.knownBy.includes(viewerId)
    && state.messages.some(source => source.id === row.sourceMessageId && canReadSocialOriginal(state, viewerId, source)));
  let value = initialStandpoint(selfId, targetId, pack);
  for (const row of rows) value = { ...row, ...Object.fromEntries(STANDPOINT_METRICS.map(key => [key,
    clamp(value[key] + (row.deltas[key] ?? 0))])) };
  if (value.sourceMessageId && state.messages.some(source => source.id === value.sourceMessageId && source.recalled))
    value.knownBy = [viewerId];
  return structuredClone(value);
}

export function listStandpoints(selfId, scope) {
  const ids = [scope.pack.player.id, ...scope.pack.characters.map(row => row.id)];
  return ids.filter(id => id !== selfId).map(targetId => projectStandpoint(selfId, targetId, scope));
}

export function applyStandpointDelta(state, { selfId, targetId, roomId, sourceMessageId, deltas = {}, tags,
  reason, pack, allowThirdParty = false }) {
  const room = state.rooms[roomId], ids = actorIds(state);
  if (!room?.memberIds.includes(selfId) || !ids.has(targetId) || selfId === targetId) fail('立场主体或目标无效');
  if (!room.memberIds.includes(targetId) && !(allowThirdParty && room.kind === 'dm')) fail('第三方立场只能在私聊形成');
  const source = state.messages.find(row => row.id === sourceMessageId);
  if (!source || source.roomId !== roomId || !hasReadSocialOriginal(state, selfId, source)
    || source.cycleId !== undefined && source.cycleId !== (state.cycleId ?? 1)) fail('立场必须有当前世次实际已见的原消息来源');
  if (typeof reason !== 'string' || !reason.trim() || reason.length > 512) fail('立场reason必须为简短非空来源说明');
  if (!deltas || typeof deltas !== 'object' || Array.isArray(deltas) || Object.keys(deltas).some(key => !STANDPOINT_METRICS.includes(key))) fail('立场增量字段无效');
  for (const value of Object.values(deltas)) if (!Number.isFinite(value) || Math.abs(value) > 20) fail('立场单次增量限±20');
  if (tags !== undefined && (!Array.isArray(tags) || tags.some(tag => !STANDPOINT_TAGS.includes(tag)) || new Set(tags).size !== tags.length)) fail('立场标签无效');
  const previous = projectStandpoint(selfId, targetId, { state, pack, roomId });
  const edge = { ...previous, ...Object.fromEntries(STANDPOINT_METRICS.map(key => [key, clamp(previous[key] + (deltas[key] ?? 0))])),
    tags: tags ? [...tags] : [...previous.tags], reason, sourceMessageId, selfId, targetId, roomId,
    cycleId: state.cycleId ?? 1, provenance: 'interaction', knownBy: room.memberIds.filter(id => canReadSocialOriginal(state, id, source)),
    private: room.kind === 'dm' || Array.isArray(source.visibleTo) && source.visibleTo.length > 0
      && room.memberIds.some(id => !source.visibleTo.includes(id)), deltas: { ...deltas }, updatedSeq: source.seq };
  const next = structuredClone(state);
  next.standpoints ??= { edges: [] };
  next.standpoints.edges.push(edge);
  return { state: next, standpoint: structuredClone(edge) };
}

/** 原affinity/trust接口保留，但人物公共Prompt不采用其它房间的最后全局值。 */
export function projectKnownRelationships(state, pack, selfId, roomId) {
  if (!state.eventLog) return structuredClone(state.relationships?.[selfId] ?? {});
  const actor = pack.characters.find(row => row.id === selfId);
  const values = structuredClone(actor?.initialRelationships ?? {});
  for (const event of state.eventLog.filter(row => row.type === 'relationship_updated' && row.actorId === selfId)) {
    const source = state.messages.find(row => row.id === event.payload.sourceMessageId);
    if (event.payload.sourceMessageId && !source) continue;
    if (source && (source.roomId !== roomId || !canReadSocialOriginal(state, selfId, source)
      || (event.payload.cycleId ?? 1) !== (state.cycleId ?? 1))) continue;
    // 无来源的旧宿主关系调用保持原来的全局语义。
    const p = event.payload;
    const before = values[p.targetId] ?? { affinity: 0, trust: 0 };
    values[p.targetId] = { affinity: Number.isFinite(p.affinityDelta) ? clamp((before.affinity ?? 0) + p.affinityDelta) : p.affinity,
      trust: Number.isFinite(p.trustDelta) ? clamp((before.trust ?? 0) + p.trustDelta) : p.trust, note: p.note, updatedSeq: p.updatedSeq };
  }
  return values;
}

export function validateStandpoints(state) {
  if (state.standpoints === undefined) return;
  if (!state.standpoints || !Array.isArray(state.standpoints.edges)) fail('standpoints.edges必须是数组');
  const ids = actorIds(state);
  for (const row of state.standpoints.edges) {
    const room = state.rooms[row.roomId], source = state.messages.find(message => message.id === row.sourceMessageId);
    if (!room?.memberIds.includes(row.selfId) || !ids.has(row.targetId) || row.selfId === row.targetId || !source
      || room.kind !== 'dm' && !room.memberIds.includes(row.targetId)
      || source.roomId !== row.roomId || !Number.isSafeInteger(row.cycleId) || row.cycleId < 1
      || source.cycleId !== undefined && source.cycleId !== row.cycleId || row.updatedSeq !== source.seq) fail('立场scope或来源引用无效');
    if (typeof row.reason !== 'string' || !row.reason.trim() || row.reason.length > 512) fail('立场reason无效');
    for (const key of STANDPOINT_METRICS) if (!Number.isFinite(row[key]) || Math.abs(row[key]) > 100) fail('立场数值超界');
    if (!Array.isArray(row.tags) || row.tags.some(tag => !STANDPOINT_TAGS.includes(tag)) || new Set(row.tags).size !== row.tags.length) fail('立场标签无效');
    if (!row.deltas || typeof row.deltas !== 'object' || Object.entries(row.deltas).some(([key, value]) =>
      !STANDPOINT_METRICS.includes(key) || !Number.isFinite(value) || Math.abs(value) > 20)) fail('立场增量超界');
    if (!Array.isArray(row.knownBy) || !row.knownBy.includes(row.selfId) || new Set(row.knownBy).size !== row.knownBy.length
      || row.knownBy.some(id => !canSeeSocialMessage(state, id, source))) fail('立场受众超过原消息');
  }
}
