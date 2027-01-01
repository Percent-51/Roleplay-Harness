import { openSqlite } from '../storage-port/sqlite-file.mjs';
import { createMemoryArchive } from '../memory-service/v2/archive.mjs';
import { memoryV2ScopeKey } from '../memory-service/v2/scope.mjs';
import { canActorSeeMessage, filterKnowledgeNotesForActor } from './isolation.mjs';
import { canReadSocialOriginal } from './moments.mjs';
import { filterSuppressedMemoryCopies, isPinnedPlayerRule } from './memory-policy.mjs';
import { workRecallLexicon } from '../memory-service/v2/work-recall.mjs';
import { assertSubjectBindings, subjectForAccount, projectSubjectMemories, budgetSubjectMemories, filterSubjectMemoryCopies } from './subjects.mjs';

const failure = (message, code = 'SOCIAL_CHAT_MEMORY_INPUT') => Object.assign(new Error(message), { code });
const scopeOf = state => ({ workspaceId: state.workspaceId, runtimeId: 'social-chat-runtime', workId: state.workId,
  sessionId: state.sessionId, branchId: state.branchId });
const rumorText = (text, confidence) => confidence === 'rumor' && !/^(?:猜测|传闻)[:：]/u.test(text)
  ? `猜测：${text}` : text;

/** 同库archive实接；扩展元数据只在archive授权后合并，原消息和硬账本不被改写。 */
export function createSocialChatMemoryV2Bridge({ path, db: injectedDb, pack, state, canDebug = false } = {}) {
  if (!pack || !state || state.workId !== pack.id) throw failure('需要匹配作品的原会话');
  assertSubjectBindings(state, pack);
  const scope = scopeOf(state), key = memoryV2ScopeKey(scope);
  const recallLexicon = workRecallLexicon(pack.id, pack.memoryRecall);
  if (!injectedDb && (typeof path !== 'string' || !path.trim())) throw failure('需要SQLite文件路径或既有连接');
  const db = injectedDb ?? openSqlite(path);
  let current = state, closed = false, transactionDepth = 0;
  const cycle = () => current.cycleId ?? 1;
  const check = () => {
    if (closed) throw failure('社交记忆桥已关闭', 'SOCIAL_CHAT_MEMORY_CLOSED');
    if (memoryV2ScopeKey(scopeOf(current)) !== key) throw failure('会话五维范围改变', 'SOCIAL_CHAT_ACCESS_DENIED');
    if (!Number.isSafeInteger(cycle()) || cycle() < 1) throw failure('cycleId须为真实正整数');
  };
  const transaction = fn => {
    check();
    if (transactionDepth) return fn();
    db.exec('BEGIN IMMEDIATE'); transactionDepth++;
    try { const result = fn(); db.exec('COMMIT'); return result; }
    catch (error) { db.exec('ROLLBACK'); throw error; }
    finally { transactionDepth--; }
  };
  db.exec('CREATE TABLE IF NOT EXISTS social_chat_archive_meta(scope TEXT NOT NULL,id TEXT NOT NULL,payload TEXT NOT NULL,PRIMARY KEY(scope,id))');
  const context = (roomId, actorId) => ({ playerId: pack.player.id, cycle: cycle(),
    rooms: current.rooms, workId: current.workId, sessionId: current.sessionId,
    ...(roomId === undefined ? {} : { roomId }), ...(actorId ? { actorId } : {}),
    canDebug: typeof canDebug === 'function' ? canDebug() === true : canDebug === true,
    ...(recallLexicon?.entries.length ? { recentMessages: current.messages.filter(row => row.kind === 'text'
      && (row.cycleId ?? cycle()) === cycle() && (roomId === undefined || row.roomId === roomId)
      && canActorSeeMessage(current, actorId ?? pack.player.id, row)).slice(-6).map(row => row.text) } : {}) });
  const makeArchive = (roomId, actorId) => createMemoryArchive({ db, transaction, check, scope, recallLexicon,
    readContext: () => context(roomId, actorId) });
  const writer = makeArchive();
  const readers = new Map();
  const metadata = id => JSON.parse(db.prepare('SELECT payload FROM social_chat_archive_meta WHERE scope=? AND id=?').get(key, id)?.payload ?? '{}');
  const recalled = new Set(state.messages.filter(row => row.recalled).map(row => row.id));
  function enrich(item, viewerId) {
    const row = { ...item, ...metadata(item.id), runtimeId: scope.runtimeId };
    // 已撤原话的归档名单只作授权依据，调试视角仍可核对原账。
    if (viewerId && row.knownBy && recalled.has(row.sourceMessageId)) row.knownBy = [viewerId];
    if (viewerId && row.presentationArchive?.members) {
      const members = row.presentationArchive.members;
      for (const member of members) if (recalled.has(metadata(member.id).sourceMessageId)) {
        member.knownBy = [viewerId];
        if (member === members[0]) row.knownBy = [viewerId];
      }
    }
    return row;
  }
  function syncState(next) {
    const previous = current;
    try { return synchronize(next); }
    catch (error) { current = previous; throw error; }
  }
  function synchronize(next) {
    if (memoryV2ScopeKey(scopeOf(next)) !== key) throw failure('不能跨会话同步', 'SOCIAL_CHAT_ACCESS_DENIED');
    assertSubjectBindings(next, pack);
    current = next; check();
    const rows = [], diagnostics = [];
    const add = (entry, meta) => {
      const room = current.rooms[entry.roomId];
      if (!room) { diagnostics.push({ id: entry.id, reason: 'missing_source_room' }); return; }
      if (!entry.text?.trim()) { diagnostics.push({ id: entry.id, reason: 'empty_source_text' }); return; }
      const roomMembers = room.memberIds.length ? room.memberIds : [pack.player.id, ...pack.characters.map(row => row.id)];
      entry.knownBy = entry.knownBy.filter(id => roomMembers.includes(id));
      entry.text = rumorText(entry.text, meta.confidence);
      rows.push({ entry: { ...entry, workId: scope.workId, sessionId: scope.sessionId, cycleId: entry.cycle }, meta });
    };
    for (const note of current.knowledgeNotes) {
      const source = current.messages.find(row => row.id === note.sourceMessageId);
      if (note.sourceMessageId && (!source || source.roomId !== note.roomId)) {
        diagnostics.push({ id: note.id, reason: 'missing_or_mismatched_source' }); continue;
      }
      const knownBy = note.knownBy.filter(id => (!source || canActorSeeMessage(current, id, source))
        && filterKnowledgeNotesForActor(current, id, { includeSuppressed: true }).some(row => row.id === note.id));
      const noteCycle = note.cycleId ?? source?.cycleId ?? cycle();
      add({ id: `note:${noteCycle}:${note.id}`, kind: note.kind, title: note.title, text: note.text,
        originalText: note.originalText, sourceId: note.sourceMessageId ?? `note:${note.id}`, roomId: note.roomId,
        actorId: note.actorId ?? source?.senderId ?? pack.player.id, time: source?.timestamp ?? current.clock.virtualTime,
        cycle: noteCycle, knownBy, pinned: note.pinned, status: note.suppressed ? 'suppressed' : 'normal' },
      { sourceMessageId: note.sourceMessageId, noteId: note.id,
        ...(note.derivedFromMemoryIds === undefined ? {} : { derivedFromMemoryIds: note.derivedFromMemoryIds.map(id => {
          const parent = current.knowledgeNotes.find(row => row.id === id);
          return parent ? `note:${parent.cycleId ?? cycle()}:${parent.id}` : id;
        }) }), ...(note.confidence === undefined ? {} : { confidence: note.confidence }) });
    }
    // 原消息是记录单位；不拆句或推断动作，玩家输入同样保留原说话归属。
    for (const message of current.messages.filter(row => row.kind === 'text')) {
      const room = current.rooms[message.roomId];
      if (!room) { diagnostics.push({ id: message.id, reason: 'missing_source_room' }); continue; }
      const text = message.recalled ? message.recalledOriginalText : message.text;
      if (!text?.trim()) continue;
      const members = room.memberIds.length ? room.memberIds : [pack.player.id, ...pack.characters.map(row => row.id)];
      const knownBy = members.filter(id => canReadSocialOriginal(current, id, message));
      const messageCycle = message.cycleId ?? cycle();
      const name = message.senderId === pack.player.id ? pack.player.name
        : pack.characters.find(row => row.id === message.senderId)?.name;
      add({ id: `message:${messageCycle}:${message.id}`, kind: 'story_diary',
        title: `${name ?? message.senderId} · 消息 #${message.seq}`, text, originalText: text,
        sourceId: message.id, sourceMessageId: message.id, roomId: message.roomId, actorId: message.senderId,
        time: message.timestamp, cycle: messageCycle, knownBy }, { sourceMessageId: message.id });
    }
    for (const message of current.messages.filter(row => row.kind === 'moment')) {
      const room = current.rooms[message.roomId];
      if (!room) { diagnostics.push({ id: message.id, reason: 'missing_source_room' }); continue; }
      const members = room.memberIds.length ? room.memberIds : [pack.player.id, ...pack.characters.map(row => row.id)];
      const knownBy = members.filter(id => canReadSocialOriginal(current, id, message));
      const text = message.recalled ? message.recalledOriginalText : message.text;
      if (!text?.trim()) continue;
      const messageCycle = message.cycleId ?? cycle();
      add({ id: `moment:${messageCycle}:${message.id}`, kind: 'story_diary', title: '朋友圈记事', text,
        originalText: text, sourceId: message.id, roomId: message.roomId, actorId: message.senderId,
        time: message.timestamp, cycle: messageCycle, knownBy }, { sourceMessageId: message.id,
        confidence: message.widgetPayload?.confidence === 'confirmed' ? 'confirmed' : 'rumor' });
      if (!message.recalled) for (const comment of message.comments ?? []) {
        const commentCycle = current.eventLog.find(event => event.type === 'moment_commented'
          && event.payload.commentId === comment.id)?.payload.cycleId ?? messageCycle;
        add({ id: `comment:${commentCycle}:${comment.id}`, kind: 'story_diary', title: '朋友圈评论', text: comment.text,
          originalText: comment.text, sourceId: message.id, roomId: message.roomId, actorId: comment.authorId,
          time: comment.timestamp, cycle: commentCycle,
          knownBy: knownBy.filter(id => !Array.isArray(comment.visibleTo) || comment.visibleTo.includes(id)) },
        { sourceMessageId: message.id, commentId: comment.id, confidence: 'rumor' });
      }
    }
    for (const event of current.eventLog.filter(row => row.type === 'relationship_updated' && row.payload?.note?.trim())) {
      const source = current.messages.find(row => event.payload.sourceMessageId
        ? row.id === event.payload.sourceMessageId : row.seq === event.payload.updatedSeq);
      if (!source) { diagnostics.push({ id: event.seq, reason: 'relationship_without_source' }); continue; }
      const eventCycle = event.payload.cycleId ?? source.cycleId ?? cycle();
      add({ id: `relationship:${eventCycle}:${event.seq}`, kind: 'relationship_impression', title: '关系印象', text: event.payload.note,
        originalText: event.payload.note, sourceId: source.id, roomId: source.roomId, actorId: event.actorId,
        time: event.timestamp, cycle: eventCycle, knownBy: [event.actorId].filter(id => canReadSocialOriginal(current, id, source)) },
      { sourceMessageId: source.id, confidence: 'rumor',
        ...(event.payload.derivedFromMemoryIds === undefined ? {} : { derivedFromMemoryIds: event.payload.derivedFromMemoryIds }) });
    }
    transaction(() => {
      writer.sync(rows.map(row => row.entry));
      // 同世原来源移除或不再有效时撤销普通知情资格，保留原文供授权debug审计。
      // 不删除前世条目，也不把玩家编辑的overlay当成来源权限。
      const liveIds = new Set(rows.map(row => row.entry.id));
      const stale = db.prepare('SELECT e.payload FROM memory_archive_entries e JOIN social_chat_archive_meta m ON m.scope=e.scope AND m.id=e.id WHERE e.scope=?')
        .all(key).map(row => JSON.parse(row.payload)).filter(row => row.cycle === cycle() && !liveIds.has(row.id));
      writer.sync(stale.map(row => ({ ...row, knownBy: [] })));
      for (const row of stale) diagnostics.push({ id: row.id, reason: 'source_no_longer_available' });
      const put = db.prepare('INSERT INTO social_chat_archive_meta VALUES(?,?,?) ON CONFLICT(scope,id) DO UPDATE SET payload=excluded.payload');
      for (const row of rows) put.run(key, row.entry.id, JSON.stringify(row.meta));
    });
    recalled.clear();
    for (const message of current.messages) if (message.recalled) recalled.add(message.id);
    return { imported: rows.length, diagnostics };
  }
  function openView({ roomId, actorId } = {}) {
    check();
    const identity = JSON.stringify([roomId, actorId]);
    if (readers.has(identity)) return readers.get(identity);
    const archive = makeArchive(roomId, actorId);
    const viewer = access => access?.view === 'debug' ? null : actorId ?? (access?.view === 'actor' ? access.actorId : pack.player.id);
    const result = (id, packet) => ({ ...packet, items: packet.items.map(item => enrich(item, id)) });
    const view = Object.freeze({
      list: options => result(viewer(options), archive.list(options)),
      directory: options => result(viewer(options), archive.directory(options)),
      readByIds: (input, options) => result(viewer(options), archive.readByIds(input, options)),
      search: async input => result(viewer(input), await archive.search(input)),
      update: (id, patch, options) => enrich(archive.update(id, patch, options), viewer(options)),
      suppress: (id, options) => enrich(archive.suppress(id, options), viewer(options)),
      restore: (id, options) => enrich(archive.restore(id, options), viewer(options)),
    });
    readers.set(identity, view); return view;
  }
  function projectActorView({ state: next, actorId, roomId, actorView }) {
    syncState(next);
    const archive = openView({ actorId, roomId });
    const all = [];
    let page;
    do {
      page = archive.list({ limit: 100, offset: all.length, includeSuppressed: true });
      all.push(...page.items);
    } while (page.hasMore);
    const subject = actorView.mode === 'player' ? null : subjectForAccount(current, pack, actorId);
    const candidates = [];
    if (subject) {
      // 宿主内部按声明读取 sibling 的原受权房间；外部工具仍绑定当前账号和房间。
      for (const sourceAccountId of subject.accountIds.filter(id => id !== actorId)) {
        for (const sourceRoom of Object.values(current.rooms).filter(room => room.memberIds.includes(sourceAccountId)
          || room.kind === 'feed' && !room.memberIds.length)) {
          const view = openView({ actorId: sourceAccountId, roomId: sourceRoom.id });
          let sourcePage, offset = 0;
          do {
            sourcePage = view.list({ limit: 100, offset, includeSuppressed: true });
            candidates.push(...sourcePage.items.map(row => ({ row, sourceAccountId })));
            offset += sourcePage.items.length;
          } while (sourcePage.hasMore);
        }
      }
    }
    if (subject) candidates.push(...all.map(row => ({ row, sourceAccountId: actorId })));
    const unblocked = subject ? new Set(filterSubjectMemoryCopies(candidates.map(item => item.row)).map(row => row.id)) : null;
    const rows = filterSuppressedMemoryCopies(all).filter(row => !unblocked || unblocked.has(row.id)).toSorted((a, b) => Number(b.pinned) - Number(a.pinned)
      || Number(a.id.startsWith('message:')) - Number(b.id.startsWith('message:'))
      || (Date.parse(b.time) || 0) - (Date.parse(a.time) || 0));
    const pinnedPlayerRules = rows.filter(isPinnedPlayerRule);
    const notes = [], maxBytes = 4096;
    for (const row of rows.filter(row => !isPinnedPlayerRule(row))) {
      const note = { id: row.id, kind: row.kind, title: row.title, text: row.text, originalText: row.originalText,
        roomId: row.roomId, actorId: row.actorId, knownBy: row.knownBy, sourceMessageId: row.sourceMessageId,
        ...(subject ? { createdSeq: row.createdSeq ?? current.messages.find(source => source.id === row.sourceMessageId)?.seq ?? 0 } : {}),
        pinned: row.pinned, confidence: row.confidence ?? null, cycleId: row.cycleId };
      if (notes.length < 8 && Buffer.byteLength(JSON.stringify([...notes, note])) <= maxBytes) notes.push(note);
    }
    if (!subject) return { ...actorView, accessibleMemories: notes, pinnedPlayerRules };
    // 替换本地共享候选，而不是把 state 正文追加到授权 archive 的结果中。
    const shared = projectSubjectMemories(current, subject, actorId, candidates).filter(row => unblocked.has(row.id));
    const budget = budgetSubjectMemories(notes, shared);
    return { ...actorView, accessibleMemories: budget.accessibleMemories, pinnedPlayerRules,
      subjectContext: { subjectId: subject.id, ownAccountIds: [...subject.accountIds], memories: budget.memories } };
  }
  return Object.freeze({ syncState, openView, projectActorView, scope: structuredClone(scope),
    close() { if (!closed) { closed = true; if (!injectedDb) db.close(); } } });
}
