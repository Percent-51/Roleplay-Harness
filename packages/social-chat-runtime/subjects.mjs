import { isDeepStrictEqual } from 'node:util';
import { hasReadSocialOriginal } from './moments.mjs';
import { filterSuppressedMemoryCopies } from './memory-policy.mjs';

/** 一处作者声明；会话只保存集合快照，索引每次从声明派生。 */
export function validateSubjects(subjects, accountIds, fail, path = 'subjects') {
  if (subjects === undefined) return;
  if (!Array.isArray(subjects)) fail(`${path} 必须是数组`);
  const ids = new Set(), owners = new Map(), accounts = new Set(accountIds);
  for (const [i, subject] of subjects.entries()) {
    const at = `${path}[${i}]`;
    if (!subject || typeof subject !== 'object' || Array.isArray(subject)) fail(`${at} 必须是对象`);
    if (typeof subject.id !== 'string' || !subject.id.trim()) fail(`${at}.id 必须是非空字符串`);
    if (ids.has(subject.id)) fail(`${at}.id 重复主体 ${subject.id}`);
    ids.add(subject.id);
    if (!Array.isArray(subject.accountIds) || subject.accountIds.length < 2) fail(`${at}.accountIds 至少需要两个账号`);
    const local = new Set();
    for (const id of subject.accountIds) {
      if (typeof id !== 'string' || !id.trim()) fail(`${at}.accountIds 必须是非空字符串数组`);
      if (local.has(id)) fail(`${at}.accountIds 重复账号 ${id}`);
      if (!accounts.has(id)) fail(`${at}.accountIds 引用了不存在的 NPC 账号 ${id}`);
      if (owners.has(id)) fail(`${at}.accountIds 账号 ${id} 已属于主体 ${owners.get(id)}，不得重叠`);
      local.add(id); owners.set(id, subject.id);
    }
  }
}

const canonical = subjects => (subjects ?? []).map(({ id, accountIds }) => ({ id, accountIds: [...accountIds].sort() }))
  .toSorted((a, b) => a.id.localeCompare(b.id));

export function assertSubjectBindings(state, pack) {
  // 旧存档缺快照不是拒演条件，也不因后来作者声明自动互通。
  if (state.subjectBindings === undefined) return;
  validateSubjects(state.subjectBindings, pack.characters.map(row => row.id), message => {
    throw Object.assign(new Error(message), { code: 'SOCIAL_CHAT_SUBJECT_BINDINGS_CONFLICT' });
  }, 'subjectBindings');
  if (!isDeepStrictEqual(canonical(state.subjectBindings), canonical(pack.subjects)))
    throw Object.assign(new Error('会话 subjectBindings 与作品 subjects 冲突；首版不自动采用或重绑声明'),
      { code: 'SOCIAL_CHAT_SUBJECT_BINDINGS_CONFLICT' });
}

export function subjectForAccount(state, pack, accountId) {
  assertSubjectBindings(state, pack);
  if (!state.subjectBindings?.length || accountId === pack.player.id) return null;
  const index = new Map((pack.subjects ?? []).flatMap(subject => subject.accountIds.map(id => [id, subject])));
  return index.get(accountId) ?? null;
}

const sameCycle = (state, row) => (row.cycleId ?? row.cycle ?? 1) === (state.cycleId ?? 1);
function sameScope(state, row) {
  const scope = { workspaceId: state.workspaceId, runtimeId: 'social-chat-runtime', workId: state.workId,
    sessionId: state.sessionId, branchId: state.branchId };
  return (!row.scope || isDeepStrictEqual(row.scope, scope)) && Object.entries(scope)
    .every(([key, value]) => row[key] === undefined || row[key] === value);
}

/** 附加的“真正知情”门不改变原 archive 权限、knownBy 或水位。 */
export function canShareSubjectMemory(state, accountId, row) {
  const room = state.rooms[row.roomId];
  if (!room || !sameCycle(state, row) || !sameScope(state, row) || !row.knownBy?.includes(accountId)
    || !(room.memberIds.includes(accountId) || room.kind === 'feed' && !room.memberIds.length)) return false;
  if (row.noteId) {
    const original = state.knowledgeNotes.find(note => note.id === row.noteId);
    if (!original || !sameScope(state, original) || !sameCycle(state, original) || !original.knownBy.includes(accountId)) return false;
  }
  if (row.kind === 'relationship_impression' && (row.actorId !== accountId || !row.sourceMessageId)) return false;
  if (row.id.startsWith('relationship:') && !state.eventLog.some(event => event.type === 'relationship_updated'
    && `relationship:${event.payload.cycleId ?? 1}:${event.seq}` === row.id && event.payload.sourceMessageId)) return false;
  if (!row.sourceMessageId) return true;
  const source = state.messages.find(message => message.id === row.sourceMessageId);
  return Boolean(source && source.roomId === row.roomId && sameCycle(state, source) && sameScope(state, source)
    && hasReadSocialOriginal(state, accountId, source));
}

export function subjectMemory(row, sourceAccountId, state) {
  const source = state.messages.find(message => message.id === row.sourceMessageId);
  const room = state.rooms[row.roomId];
  return { id: row.id, kind: row.kind, title: row.title, text: row.text,
    sourceAccountId, sourceRoomId: row.roomId, sourceMessageId: row.sourceMessageId ?? null,
    cycleId: row.cycleId ?? row.cycle ?? 1, confidence: row.confidence ?? null, crossAccount: true,
    sourceAudienceIds: source?.recalled ? [sourceAccountId] : [...(source?.visibleTo ?? row.knownBy)], sourceRoomKind: room.kind,
    createdSeq: row.createdSeq ?? source?.seq ?? state.knowledgeNotes.find(note => note.id === row.noteId)?.createdSeq ?? 0,
    pinned: row.pinned === true };
}

/** 本人普通回忆与当前账号共用预算；来源副本先抑制，再按原 ID 去重。 */
export function budgetSubjectMemories(own, shared, maxItems = 8, maxBytes = 4096) {
  const selected = [], ownResult = [], sharedResult = [], ids = new Set();
  const candidates = [...own.map(row => ({ row, shared: false })), ...shared.map(row => ({ row, shared: true }))]
    .toSorted((a, b) => Number(b.row.pinned === true) - Number(a.row.pinned === true)
      || Number(a.row.id.startsWith('message:')) - Number(b.row.id.startsWith('message:'))
      || (b.row.createdSeq ?? 0) - (a.row.createdSeq ?? 0)
      || Number(a.shared) - Number(b.shared));
  for (const candidate of candidates) {
    const row = candidate.row;
    if (selected.length >= maxItems) break;
    if (ids.has(row.id)) continue;
    if (Buffer.byteLength(JSON.stringify([...selected, row]), 'utf8') > maxBytes) continue;
    ids.add(row.id); selected.push(row);
    (candidate.shared ? sharedResult : ownResult).push(structuredClone(row));
  }
  return { accessibleMemories: ownResult, memories: sharedResult };
}

/** 主体路径的派生来源失权/移除也不能复活副本；只检查已受权候选的 ID，不取正文旁路。 */
export function filterSubjectMemoryCopies(rows) {
  let live = filterSuppressedMemoryCopies(rows), changed = true;
  while (changed) {
    const ids = new Set(live.flatMap(row => [row.id, row.noteId,
      ...(row.noteId ? [] : [`note:${row.cycleId ?? row.cycle ?? 1}:${row.id}`])]
      .filter(Boolean).map(id => JSON.stringify([row.cycleId ?? row.cycle ?? 1, id]))));
    const lost = live.filter(row => (row.derivedFromMemoryIds ?? []).some(id => !ids.has(JSON.stringify([row.cycleId ?? row.cycle ?? 1, id]))));
    const next = lost.length ? filterSuppressedMemoryCopies([...live, ...lost.map(row => ({ ...row, status: 'suppressed' }))]) : live;
    changed = next.length !== live.length; live = next;
  }
  return live;
}

/** 调用方提供原受权候选（生产必须来自 archive），这里不读取额外数据源。 */
export function projectSubjectMemories(state, subject, accountId, candidates) {
  const allowed = candidates.filter(({ row, sourceAccountId }) => subject.accountIds.includes(sourceAccountId)
    && canShareSubjectMemory(state, sourceAccountId, row));
  const liveIds = new Set(filterSubjectMemoryCopies(allowed.map(item => item.row)).map(row => row.id));
  const seen = new Set();
  return allowed.filter(({ row, sourceAccountId }) => sourceAccountId !== accountId && liveIds.has(row.id)).filter(({ row }) => {
    if (seen.has(row.id)) return false;
    seen.add(row.id); return true;
  }).map(({ row, sourceAccountId }) => subjectMemory(row, sourceAccountId, state));
}

export function localSubjectCandidates(state, subject) {
  const rows = [...state.knowledgeNotes];
  for (const message of state.messages.filter(row => ['text', 'moment'].includes(row.kind))) {
    const room = state.rooms[message.roomId];
    if (!room) continue;
    rows.push({ id: `${message.kind === 'moment' ? 'moment' : 'message'}:${message.cycleId ?? 1}:${message.id}`,
      kind: 'story_diary', title: `消息 #${message.seq}`,
      text: message.recalled ? message.recalledOriginalText : message.text,
      sourceMessageId: message.id, roomId: message.roomId, actorId: message.senderId,
      knownBy: message.visibleTo ?? (room.memberIds.length ? room.memberIds : subject.accountIds),
      cycleId: message.cycleId ?? 1, createdSeq: message.seq });
  }
  for (const event of state.eventLog.filter(row => row.type === 'relationship_updated' && row.payload.sourceMessageId && row.payload.note?.trim())) {
    const source = state.messages.find(row => row.id === event.payload.sourceMessageId);
    if (!source) continue;
    rows.push({ id: `relationship:${event.payload.cycleId ?? 1}:${event.seq}`, kind: 'relationship_impression',
      title: '关系印象', text: event.payload.note, actorId: event.actorId, knownBy: [event.actorId],
      sourceMessageId: source.id, roomId: source.roomId, cycleId: event.payload.cycleId ?? 1,
      confidence: 'rumor', createdSeq: source.seq, derivedFromMemoryIds: event.payload.derivedFromMemoryIds });
  }
  return rows.toSorted((a, b) => (b.createdSeq ?? 0) - (a.createdSeq ?? 0)).flatMap(row =>
    subject.accountIds.map(sourceAccountId => ({ row, sourceAccountId })));
}
