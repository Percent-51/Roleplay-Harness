import { MEMORY_ARCHIVE_KINDS } from '../memory-service/v2/archive.mjs';
import { memoryV2ScopeKey } from '../memory-service/v2/scope.mjs';
import { canReadSocialOriginal, canSeeSocialMessage, visibleMomentMessages } from './moments.mjs';
import { filterSuppressedMemoryCopies, isPinnedPlayerRule } from './memory-policy.mjs';
import { listStandpoints, projectKnownRelationships } from './relations.mjs';
import { projectIdleSummary } from './idle-progress.mjs';
import { projectCardUnreadSummary } from './active-card.mjs';
import { subjectForAccount, localSubjectCandidates, projectSubjectMemories, budgetSubjectMemories } from './subjects.mjs';

/**
 * 原生社交视角契约：访问判断返回 boolean，消息脱敏只在投影阶段进行。
 * actor/player 都按人物身份读取；god 是宿主显式调用的创作者调试视角。
 * 已撤回原话只对仍有权限的发送者和撤回前已读者供给。
 * 记忆先检查 knownBy，再按置顶、近期排序及完整条目字节预算取舍。
 * 输入只读，返回值与原存档断开引用；没有隐式全局／上帝视角回退。
 */
const clone = value => structuredClone(value);
const bytes = value => Buffer.byteLength(JSON.stringify(value), 'utf8');
const fail = (code, message) => Object.assign(new Error(message), { code });
const recalledText = '（已撤回一条消息）';

function limit(value, fallback, name) {
  const result = value ?? fallback;
  if (!Number.isSafeInteger(result) || result < 0)
    throw fail('SOCIAL_CHAT_INPUT', `${name}必须是非负整数`);
  return result;
}

function bounded(rows, maxItems, maxBytes) {
  const items = [];
  for (const row of rows) {
    if (items.length >= maxItems) break;
    if (bytes([...items, row]) <= maxBytes) items.push(row);
  }
  return items;
}

function snippet(text, maxBytes = 240) {
  let result = '';
  for (const char of String(text ?? '')) {
    if (Buffer.byteLength(result + char, 'utf8') > maxBytes - 3) return result + '…';
    result += char;
  }
  return result;
}

export function canActorSeeRoom(state, actorId, roomId) {
  const room = state.rooms[roomId];
  if (!room || !Array.isArray(room.memberIds)) return false;
  return room.kind === 'feed' && room.memberIds.length === 0 || room.memberIds.includes(actorId);
}

export function canActorSeeMessage(state, actorId, message) {
  return canSeeSocialMessage(state, actorId, message);
}

function projectMessage(state, actorId, message) {
  const row = Object.fromEntries(['id', 'seq', 'roomId', 'senderId', 'kind', 'text', 'timestamp',
    'replyToId', 'mentions', 'recalled', 'recalledAt'].filter(key => message[key] !== undefined)
    .map(key => [key, clone(message[key])]));
  if (message.recalled === true) {
    row.text = recalledText;
    // 不复制原文、卡片、评论等旁路载荷；曾读成员只收到明确的历史摘要标记。
    if (canReadSocialOriginal(state, actorId, message)) {
      row.sawBeforeRecall = true;
      row.recalledSnippet = message.recalledOriginalText ?? message.text;
    }
    return row;
  }
  if (message.widgetPayload !== undefined) {
    row.widgetPayload = clone(message.widgetPayload);
    for (const key of ['comments', 'reactions']) if (Array.isArray(row.widgetPayload?.[key]))
      row.widgetPayload[key] = row.widgetPayload[key].filter(item => !Array.isArray(item.visibleTo) || item.visibleTo.includes(actorId));
  }
  if (message.reactions && !Array.isArray(message.reactions)) row.reactions = clone(message.reactions);
  for (const key of ['reactions', 'comments']) {
    if (Array.isArray(message[key])) row[key] = clone(message[key].filter(item =>
      !Array.isArray(item.visibleTo) || item.visibleTo.length === 0 || item.visibleTo.includes(actorId)));
  }
  return row;
}

function roomView(room) {
  return clone(Object.fromEntries(['id', 'kind', 'name', 'topic', 'memberIds', 'pinnedNotice', 'typingActorIds']
    .filter(key => room[key] !== undefined).map(key => [key, room[key]])));
}

export function filterLoreForActor(pack, actorId) {
  return clone((pack.initialLore ?? []).filter(row => row.visibleTo === 'all' ||
    Array.isArray(row.visibleTo) && row.visibleTo.includes(actorId)));
}

export function projectMomentsFeed(state, actorId) {
  return visibleMomentMessages(state, actorId).map(message => projectMessage(state, actorId, message));
}

export function filterKnowledgeNotesForActor(state, actorId, { includeSuppressed = false, roomId = null } = {}) {
  const eligible = (state.knowledgeNotes ?? []).filter(note => Array.isArray(note.knownBy) && note.knownBy.includes(actorId) &&
    (roomId === null || note.roomId === roomId)).flatMap(note => {
      const source = note.sourceMessageId && state.messages.find(message => message.id === note.sourceMessageId);
      // 归档不能绕过撤回脱敏：未读成员即使在原消息受众名单中，也没有原话可供召回。
      if (!source?.recalled) return [note];
      return canReadSocialOriginal(state, actorId, source) ? [{ ...note, knownBy: [actorId] }] : [];
    });
  return clone(includeSuppressed ? eligible : filterSuppressedMemoryCopies(eligible));
}

/** options：recentLimit=30，otherRoomRecentLimit=4，otherRoomsMaxBytes=2048，
 * memoryLimit=8，memoryMaxBytes=4096，loreDirectoryMaxBytes=4096，loreDetailsMaxBytes=8192。
 * loreIds 是本轮点名命中的受权设定；动态正文只放在动态尾段，静态目录稳定。
 */
export function projectActorView(state, pack, actorId, targetRoomId, options = {}) {
  const mode = options.mode ?? 'actor';
  if (!['actor', 'player', 'god'].includes(mode)) throw fail('SOCIAL_CHAT_INPUT', '未知视角模式');
  if (mode === 'god') return { mode, godMode: true, state: clone(state), pack: clone(pack) };
  const viewerId = mode === 'player' ? pack.player.id : actorId;
  if (!canActorSeeRoom(state, viewerId, targetRoomId))
    throw fail('SOCIAL_CHAT_ACCESS_DENIED', '当前人物不是目标房间成员');
  const profile = viewerId === pack.player.id ? pack.player : pack.characters.find(actor => actor.id === viewerId);
  if (!profile) throw fail('SOCIAL_CHAT_ACCESS_DENIED', '当前人物没有受权档案');
  const recentLimit = limit(options.recentLimit, 30, 'recentLimit');
  const otherLimit = limit(options.otherRoomRecentLimit, 4, 'otherRoomRecentLimit');
  const visibleRooms = Object.values(state.rooms).filter(room => canActorSeeRoom(state, viewerId, room.id));
  const visibleMessages = state.messages.filter(message => canActorSeeMessage(state, viewerId, message))
    .toSorted((a, b) => a.seq - b.seq);
  const targetMessages = visibleMessages.filter(message => message.roomId === targetRoomId);
  const groupCreation = state.eventLog?.find(row => row.type === 'social_group_created' && row.roomId === targetRoomId);
  const coalitionMessage = groupCreation && targetMessages.find(message => message.senderId === groupCreation.actorId);
  const coalitionContext = coalitionMessage ? { initiatorId: groupCreation.actorId,
    memberIds: [...state.rooms[targetRoomId].memberIds], proposalMessage: projectMessage(state, viewerId, coalitionMessage) } : null;
  const otherRooms = visibleRooms.filter(room => room.id !== targetRoomId).map(room => {
    const messages = visibleMessages.filter(message => message.roomId === room.id);
    return { id: room.id, kind: room.kind, name: room.name, messages: (otherLimit ? messages.slice(-otherLimit) : [])
      .map(message => {
        const safe = projectMessage(state, viewerId, message);
        return { id: safe.id, seq: safe.seq, senderId: safe.senderId, text: snippet(safe.text),
          ...(safe.sawBeforeRecall ? { sawBeforeRecall: true, recalledSnippet: snippet(safe.recalledSnippet) } : {}) };
      }) };
  });
  const lore = filterLoreForActor(pack, viewerId);
  const directory = lore.map(row => ({ id: row.id, title: row.title, summary: snippet(row.summary ?? row.content) }));
  const details = lore.filter(row => row.pinned === true || options.loreIds?.includes(row.id));
  const memories = filterKnowledgeNotesForActor(state, viewerId).toSorted((a, b) =>
    Number(b.pinned === true) - Number(a.pinned === true) || (b.createdSeq ?? 0) - (a.createdSeq ?? 0));
  const pinnedPlayerRules = memories.filter(isPinnedPlayerRule);
  let accessibleMemories = bounded(memories.filter(row => !isPinnedPlayerRule(row)), limit(options.memoryLimit, 8, 'memoryLimit'),
    limit(options.memoryMaxBytes, 4096, 'memoryMaxBytes'));
  const subject = mode === 'actor' ? subjectForAccount(state, pack, viewerId) : null;
  let subjectContext;
  if (subject) {
    const shared = projectSubjectMemories(state, subject, viewerId, localSubjectCandidates(state, subject));
    const budget = budgetSubjectMemories(memories.filter(row => !isPinnedPlayerRule(row)), shared,
      limit(options.memoryLimit, 8, 'memoryLimit'), limit(options.memoryMaxBytes, 4096, 'memoryMaxBytes'));
    accessibleMemories = budget.accessibleMemories;
    subjectContext = { subjectId: subject.id, ownAccountIds: [...subject.accountIds], memories: budget.memories };
  }
  const visibleVariables = {};
  for (const def of pack.variableDefs ?? []) {
    const value = state.variables?.[def.key];
    if (mode === 'player' && def.visibleToPlayer === false || value === undefined ||
      value !== null && !['string', 'number', 'boolean'].includes(typeof value)) continue;
    visibleVariables[def.key] = { label: def.label, kind: def.kind, value };
  }
  return {
    mode, godMode: false, actorId: viewerId,
    ...(mode === 'player' && projectCardUnreadSummary(state, targetRoomId, viewerId)?.roundCount > 0
      ? { unreadSummary: projectCardUnreadSummary(state, targetRoomId, viewerId) } : {}),
    ...(mode === 'player' && pack.idleProgress && (pack.chatterTopics ?? []).some(topic => topic.roomId === targetRoomId)
      ? { idleProgressEnabled: true } : {}),
    ...(mode === 'player' && pack.idleProgress && projectIdleSummary(state, targetRoomId, viewerId)
      ? { idleSummary: projectIdleSummary(state, targetRoomId, viewerId) } : {}),
    scope: { workspaceId: state.workspaceId, runtimeId: 'social-chat-runtime', workId: state.workId,
      sessionId: state.sessionId, branchId: state.branchId, roomId: targetRoomId, actorId: viewerId, cycleId: state.cycleId ?? 1 },
    actor: { ...clone(profile), currentState: clone(state.characterStates?.[viewerId] ?? {}) },
    clock: { ...clone(state.clock), ...(mode === 'player' && state.clock.countdowns ? { countdowns:
      Object.fromEntries(Object.entries(clone(state.clock.countdowns)).filter(([, spec]) => spec.visibleToPlayer !== false)) } : {}) },
    targetRoom: roomView(state.rooms[targetRoomId]),
    ...(coalitionContext ? { coalitionContext } : {}),
    presentMembers: state.rooms[targetRoomId].memberIds.map(id => ({ id,
      online: state.characterStates?.[id]?.online ?? null,
      onlineState: state.characterStates?.[id]?.onlineState ?? null })),
    targetRoomMessages: (recentLimit ? targetMessages.slice(-recentLimit) : []).map(message => projectMessage(state, viewerId, message)),
    otherVisibleRoomsSummary: bounded(otherRooms, otherRooms.length,
      limit(options.otherRoomsMaxBytes, 2048, 'otherRoomsMaxBytes')),
    accessibleLoreDirectory: { items: bounded(directory, directory.length,
      limit(options.loreDirectoryMaxBytes, 4096, 'loreDirectoryMaxBytes')),
      details: bounded(details, details.length, limit(options.loreDetailsMaxBytes, 8192, 'loreDetailsMaxBytes')) },
    accessibleMemories,
    ...(subjectContext ? { subjectContext } : {}),
    pinnedPlayerRules,
    memoryKinds: [...MEMORY_ARCHIVE_KINDS],
    knownRelationships: projectKnownRelationships(state, pack, viewerId, targetRoomId),
    standpointDirectory: listStandpoints(viewerId, { state, pack, roomId: targetRoomId }), visibleVariables,
    isolationDigest: { visibleRoomIds: visibleRooms.map(room => room.id),
      excludedRoomIds: Object.values(state.rooms).filter(room => !canActorSeeRoom(state, viewerId, room.id)).map(room => room.id),
      hiddenMessageCount: state.messages.length - visibleMessages.length },
  };
}

function relevance(text, query) {
  const haystack = text.toLocaleLowerCase(), needle = query.trim().toLocaleLowerCase();
  if (!needle) return 0;
  let score = haystack.includes(needle) ? 12 : 0;
  const words = needle.match(/[\p{L}\p{N}]+/gu) ?? [];
  // 零外部依赖的中文片段匹配：长连续词使用二字片段，英文保持词级匹配。
  const fragments = new Set(words.flatMap(word => /\p{Script=Han}/u.test(word) && [...word].length > 2
    ? [...word].slice(0, -1).map((char, i) => char + [...word][i + 1]) : [word]));
  for (const fragment of fragments) if (haystack.includes(fragment)) score++;
  return score;
}

export function searchActorMemory(state, actorId, query, { limit: maxItems = 6 } = {}) {
  const count = limit(maxItems, 6, 'limit');
  const notes = filterKnowledgeNotesForActor(state, actorId).map(note => ({
    id: note.id, kind: note.kind, title: note.title, text: note.text, roomId: note.roomId,
    sourceMessageId: note.sourceMessageId ?? null, seq: note.createdSeq ?? 0,
    ...(note.confidence === undefined ? {} : { confidence: note.confidence }),
  }));
  const messages = state.messages.filter(message => canActorSeeMessage(state, actorId, message)).map(message => {
    const safe = projectMessage(state, actorId, message);
    return { id: safe.id, kind: 'message', title: state.rooms[safe.roomId].name,
      text: safe.recalled ? safe.recalledSnippet ?? safe.text : safe.text,
      roomId: safe.roomId, sourceMessageId: safe.id, seq: safe.seq,
      ...(safe.sawBeforeRecall ? { sawBeforeRecall: true } : {}) };
  });
  return [...notes, ...messages].map(row => ({ ...row, score: relevance(`${row.title ?? ''}\n${row.text ?? ''}`, query) }))
    .filter(row => row.score > 0).toSorted((a, b) => b.score - a.score || b.seq - a.seq).slice(0, count);
}

export function buildMemoryV2Scope(state) {
  const scope = { workspaceId: state.workspaceId, runtimeId: 'social-chat-runtime', workId: state.workId,
    sessionId: state.sessionId, branchId: state.branchId };
  return { ...scope, scopeKey: memoryV2ScopeKey(scope) };
}
