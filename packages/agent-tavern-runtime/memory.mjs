import { isDeepStrictEqual } from 'node:util';
import { projectMachineHistory } from '../compatibility/play-display-regex.mjs';
import { openSqlite } from '../storage-port/sqlite-file.mjs';
import path from 'node:path';
import { mkdirSync } from 'node:fs';
import { AsyncLocalStorage } from 'node:async_hooks';
import { createMemoryArchive } from '../memory-service/v2/archive.mjs';
import { decideMemoryRecall } from '../memory-service/v2/trigger.mjs';
import { memoryV2ScopeKey } from '../memory-service/v2/scope.mjs';
import { failure, requireText } from './protocol.mjs';
import { snapshotUnifiedMemory } from '../compatibility/charx-and-portable-backup.mjs';
import { settingEnabled } from '../publication-guard/setting.mjs';
import { workRecallLexicon, createWorkRecallResolver } from '../memory-service/v2/work-recall.mjs';
import { createArchiveRanker } from '../memory-service/v2/archive-ranker.mjs';
import { memorySourceLabels, nonNarrativeRanges } from './memory-source-labels.mjs';
import { diaryDisplayOffset } from './writer-output-contract.mjs';
import { writerTurnProjection } from './legacy-card-compat.mjs';
import { episodeContext } from './memory-episode-context.mjs';
import { estimateWorldBookTokens } from './vendor/dsh-worldbook-budget.mjs';
import { embeddedImageMarker, projectWriterImageText, writerImageRanges } from './writer-image-projection.mjs';
import { historySource } from './history-proof.mjs';
import { savedMessages } from './message-history.mjs';
import { writerIsolated, privateWriterSources } from './writer-isolation.mjs';
import { sanitizePublicPersonRecord } from '../memory-service/v2/people-roster.mjs';

export const RUNTIME_ID = 'agent-tavern';
const defaultContext = () => ({});
// Even a pin can clear dedupAutomatic. Only unchanged primary text can still attest to one answer.
const mergedDiary = row => row.kind === 'story_diary' && row.textEdited && !!row.dedupSources;
const diaryText = turn => `玩家：${turn.input}\n正文：${turn.text}`;
const savedCycle = turn => turn.memoryCycle ?? turn.pendingArchive?.cycle ?? turn.settlementInput?.cycle;
const directoryPreview = value => Array.from(value.slice(0, 64)).slice(0, 32).join('');

// A V1 directory owns the original previews, including a possible cut in
// the middle of a URI. Keep the model copy separate from ranking and paging.
const directoryCopies = new WeakMap();
export function writerDirectoryPage(page, onImages) {
  const copy = directoryCopies.get(page);
  if (!copy) return page;
  onImages?.(copy.images);
  return copy.page;
}

function previewImages(source, item) {
  const fields = [];
  for (const key of ['title', 'summary']) {
    const whole = source[key], prefix = item[key];
    // A cut can even split the header. Don't scan a large, unrelated body.
    if (!/data:image\//iu.test(whole.slice(0, prefix.length + 10))) continue;
    const end = Array.from(prefix).length;
    const ranges = [];
    for (const [start, stop] of writerImageRanges(whole)) {
      if (start >= end) break;
      ranges.push([start, Math.min(end, stop)]);
    }
    // A cut can also turn a malformed URI into an apparently valid one.
    // Only the final token can depend on the missing suffix.
    const last = prefix.length < whole.length && writerImageRanges(prefix).at(-1);
    const literal = last && last[1] === end && !ranges.some(([start]) => start === last[0])
      ? end - last[0] : 0;
    if (ranges.length || literal) fields.push({ key, ranges, literal });
  }
  return fields;
}

function projectedPreview(item, fields) {
  const copy = { ...item };
  for (const { key, ranges } of fields) {
    const points = Array.from(item[key]);
    let text = '', offset = 0;
    for (const [start, end] of ranges) {
      text += points.slice(offset, start).join('') + embeddedImageMarker;
      offset = end;
    }
    copy[key] = text + points.slice(offset).join('');
  }
  return copy;
}

// Only the original, still-authorized item can point back to a quotation.
// A short interpretation need not be a literal excerpt, even if it fits.
const directorySources = new WeakMap();
function originalInterpretation(row, side = 'assistant') {
  return row.interpretation && row.quote && row.origin === 'source' && !row.edited && !row.pinned &&
    row.sourceMessageId === row.sourceId + ':' + side && row.id.startsWith('excerpt:' + row.sourceId + ':');
}
// Keep only the two strings, not the archive reader or its session, on interrupted requests.
function matchPlayerPair(input, text) {
  return (player, reply) => player === input && reply === text;
}
// An option or update can literally repeat a spoken line. Require one
// complete occurrence in the prose, without joining either side of a gap.
export function hasNarrativeQuote(text, quote) {
  if (typeof text !== 'string') return false;
  let cursor = 0;
  for (const { start, end } of nonNarrativeRanges(text)) {
    if (text.slice(cursor, start).includes(quote)) return true;
    cursor = Math.max(cursor, end);
  }
  return text.includes(quote, cursor);
}
function sameAnswer({ scope, index, row, playerPair }, session, cycle) {
  if (scope.sessionId !== session.sessionId || scope.branchId !== session.branchId || scope.workspaceId !== session.workspaceId ||
      scope.packId !== session.packId || scope.packVersion !== session.packVersion) return false;
  const turn = session.turns[index];
  return turn?.settled && !turn.pendingArchive && turn.id === row.sourceId && turn.revision === row.revision &&
    (playerPair ? !turn.triggerOnly && !turn.truncated && playerPair(turn.input, turn.text) : turn.text === row.originalText) &&
    (row.cycle ?? 1) === cycle && (savedCycle(turn) ?? cycle) === cycle &&
    (turn.cardVersion === undefined ? !session.cardSync : turn.cardVersion === session.packVersion) &&
    (!turn.bookReferences || turn.bookReferences.version === session.packVersion) &&
    (playerPair !== undefined || hasNarrativeQuote(turn.text, row.quote));
}
export function directoryQuoteSources(page, session, omitted, cycle = session.turns.at(-1)?.memoryCycle ?? 1) {
  const matches = [];
  for (const item of page.items) {
    const source = directorySources.get(item);
    if (!source || source.index < omitted || !sameAnswer(source, session, cycle)) continue;
    const { index, row, playerPair } = source;
    matches.push({ item, index, sourceId: row.sourceId, quote: row.quote, complete: row.text === item.summary,
      ...(playerPair && { playerPair }) });
  }
  return matches.length ? matches : undefined;
}

// A model-visible diary is not a delimiter-separated input protocol. Keep the
// original turn address out of the prompt and use it only on this exact branch.
const recalledSources = new WeakMap();
export function recalledDiaryTurn(item, session, omitted, cycle) {
  const source = recalledSources.get(item);
  if (!source || source.index >= omitted || item.cycleId !== cycle || source.sessionId !== session.sessionId ||
      source.branchId !== session.branchId || source.workspaceId !== session.workspaceId ||
      source.packId !== session.packId || source.version !== session.packVersion) return;
  const turn = session.turns[source.index];
  if (turn?.settled && !turn.triggerOnly && !turn.pendingArchive && turn.id === item.sourceId &&
      turn.revision === item.revision && (savedCycle(turn) ?? cycle) === cycle && item.text === diaryText(turn)) return turn;
}

// The floor number belongs to the saved reply, not to the diary title. Reuse
// its original index so a recall never has to rescan the entire turn history.
export function recalledDiaryHit(item, session, omitted, cycle) {
  const turn = recalledDiaryTurn(item, session, omitted, cycle);
  if (!turn || item.sourceMessageId !== turn.id) return;
  const { index, floor } = recalledSources.get(item);
  if (floor === item.sourceFloor) return { index, floor, messageId: turn.id, text: turn.text };
}

// Only the live page's own ticket can attest to a point read. The receipt
// and the model-facing page stay unchanged, including on a later fold.
const pointReviews = new WeakMap();
const diaryGuards = new WeakMap();

// Only a live archive can account for an unfinished reply. A generic history
// provider's boolean, or a previously verified summary, is not that evidence.
const publishedChecks = new WeakMap();
export function coversPublishedHistory(memory, session, end) {
  return publishedChecks.get(memory.coversHistory)?.(session, end) === true;
}

// The dispatch guard must return void on success. Keep proof eligibility
// private to the same live reader, separate from permission to read.
export function currentDiaryGuard(assertMemoryAccess) {
  assertMemoryAccess?.();
  return diaryGuards.get(assertMemoryAccess);
}

export function watchDiaryPage(page, content) {
  const review = { content };
  pointReviews.set(page, review);
  return () => review.items;
}

function originalDiaryRecord(row, item) {
  return item.sourceFloor && row.kind === 'story_diary' && row.origin === 'source' && !row.edited && !row.pinned &&
    !row.interpretation && row.id === 'turn:' + row.sourceId && row.text === item.text && row.originalText === row.text;
}

// The excerpt must actually have survived final selection. Only two original
// diaries can attest to the endpoints; never infer them from a title or a quote.
export function quotedHistoryRange([first, next], selected, session, omitted, cycle) {
  const source = recalledSources.get(first);
  if (!source?.citedBy?.some(item => selected.includes(item)) ||
      recalledSources.get(next)?.index !== source.index + 1 || next.sourceFloor !== first.sourceFloor + 2) return;
  for (const item of [first, next]) {
    const turn = recalledDiaryTurn(item, session, omitted, cycle);
    if (!turn || (turn.cardVersion === undefined ? session.cardSync : turn.cardVersion !== session.packVersion) ||
        (turn.bookReferences && turn.bookReferences.version !== session.packVersion)) return;
  }
  return { from_floor: first.sourceFloor, to_floor: next.sourceFloor };
}

function isImportedProfileOnly(pack, character) {
  if (!['legacy-st', 'legacy-workshop'].includes(pack.cardOrigin?.family) ||
      character.id !== 'lead' || character.name !== pack.title) return false;
  // Import also derives profile and nickname from the card, not an encounter.
  return !(Object.keys(character.publicProfile ?? {}).length || character.aliases?.length ||
    character.stageLabel || character.role || character.publicRole || character.appearance ||
    character.publicImpression || character.summary ||
    (Array.isArray(character.dossier) && character.dossier.some(part => part?.layer === 'public' && part.text)));
}

function sourceTurn(head, id) {
  return head.positionOf ? head.session.turns[head.positionOf(id)] : head.session.turns.find(turn => turn.id === id);
}

// Check the source record, never the player's overlay. An orphaned overlay may
// be deliberately retained, but a different message under the same key is not
// its source. Excerpts bind to one side, not to the whole dialogue pair.
function matchesTurnSource(turns, row, beforeRetry) {
  if (row.noteSource) return turns.get(row.noteSource.id)?.revision === row.noteSource.revision;
  if (row.id.startsWith('at-history:')) return false;
  // A provisional rewind hides future floors; it must not turn an already
  // conflicting overlay into an orphan. Use the saved head only as evidence.
  const turn = turns.get(row.sourceId) ?? (beforeRetry && sourceTurn(beforeRetry, row.sourceId));
  if (!turn) return true;
  const cycle = savedCycle(turn);
  if (cycle !== undefined && cycle !== (row.cycle ?? 1)) return false;
  const diary = row.id === `turn:${turn.id}`;
  if (!diary && !row.id.startsWith(`excerpt:${turn.id}:`)) return true;
  const matches = source => {
    if (diary) return (row.sourceMessageId ?? turn.id) === turn.id && row.originalText === diaryText(source) && row.text === row.originalText;
    const original = row.sourceMessageId === `${turn.id}:player` ? source.input :
      row.sourceMessageId === `${turn.id}:assistant` ? source.text : undefined;
    return original !== undefined && row.originalText === original && original.includes(row.quote ?? row.text);
  };
  if (row.revision === turn.revision) return matches(turn);
  if (row.interpretation || row.revision > turn.revision) return false;
  const source = { input: turn.input, text: turn.text }, edits = turn.revisions ?? [];
  let legacyEnd = edits.length;
  for (let i = (turn.memorySourceRevisions?.length ?? 0) - 1; i >= 0; i--) {
    const prior = turn.memorySourceRevisions[i];
    if (row.revision > prior.revision) return false;
    for (const field of ['input', 'text']) if (Object.hasOwn(prior, field)) {
      const value = prior[field];
      if (typeof value === 'number') { legacyEnd = Math.min(legacyEnd, value); source[field] = edits[value].text; }
      else source[field] = value;
    }
    if (row.revision === prior.revision) return matches(source);
  }
  // Older v1 edits have a request ID but no revision number. Reconstruct
  // complete message pairs, never crossing a regeneration or mixing requests.
  if (matches(source)) return true;
  for (let i = legacyEnd - 1; i >= 0 && edits[i].operation === 'edit';) {
    const id = edits[i].requestId;
    do { source[edits[i].field] = edits[i].text; i--; }
    while (i >= 0 && edits[i].operation === 'edit' && edits[i].requestId === id);
    if (matches(source)) return true;
  }
  return false;
}
// Other AT readers of the same file may hold a second SQLite connection. Wake
// only this archive's readers on commit; each rechecks its own authorized view.
const fileReaders = new Map();

/** Reuse the unified archive on an explicit local connection; no model or network dependency. */
export function createAgentTavernMemory({ filename, store, db: suppliedDb, readContext = defaultContext, recentWindowTurns } = {}) {
  if (!store?.read) throw failure('MEMORY_BINDING', '记忆需要原存档读取器');
  if (typeof readContext !== 'function' || recentWindowTurns !== undefined && (!Number.isSafeInteger(recentWindowTurns) || recentWindowTurns < 0))
    throw failure('MEMORY_BINDING', '需要同步受信上下文与非负整数近期窗口');
  const recallLexicon = workRecallLexicon(store.pack.id, store.pack.memoryRecall);
  const writerRecall = createWorkRecallResolver(store.pack.id, recallLexicon);
  if (!suppliedDb) { requireText(filename, 'SQLite文件'); mkdirSync(path.dirname(path.resolve(filename)), { recursive: true }); }
  const db = suppliedDb ?? openSqlite(filename), archives = new Map(); let closed = false;
  if (!suppliedDb) db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
  const check = () => { if (closed) throw failure('MEMORY_CLOSED', '档案连接已关闭'); };
  const sourceEpochs = new WeakMap();
  const snapshot = id => {
    const head = store.readSnapshot?.(id) ?? { session: store.read(id) };
    sourceEpochs.set(head.session, head.sourceEpoch);
    return head;
  };
  const readHead = id => store.readHead?.(id) ?? snapshot(id).session;
  // Only the regenerating writer sees the shorter timeline. Concurrent player
  // reads, other branches and durable source bookkeeping keep their real head.
  const retrySources = new AsyncLocalStorage();
  const readableHead = id => {
    const retry = retrySources.getStore();
    if (retry?.session?.sessionId === id) {
      if (!store.isCurrent(retry.fence)) throw failure('REVISION_STALE', '重生成的记忆来源已变化');
      return retry;
    }
    return snapshot(id);
  };
  const readable = id => readableHead(id).session;
  const scopeOf = session => ({ workspaceId: session.workspaceId, runtimeId: RUNTIME_ID, workId: store.pack.id,
    sessionId: session.sessionId, branchId: session.branchId });
  const synchronized = new Map(), revisions = new WeakMap();
  const verified = new WeakMap();
  function verifiedPrefix(archive, session) {
    const prior = verified.get(archive);
    if (!prior) return 0;
    const { writes, external } = archive.readGeneration();
    return prior.writes === writes && prior.external === external && historySource(session, prior.end) === prior.source
      ? prior.end : 0;
  }
  const windowFor = (value, sessionId) => {
    const window = value === undefined ? recentWindowTurns ?? readable(sessionId).turns.length : value;
    if (!Number.isSafeInteger(window) || window < 0) throw failure('MEMORY_INPUT', '近期窗口需要非负整数');
    return window;
  };
  const contextFor = session => {
    const context = readContext(session);
    if (!context || typeof context !== 'object' || Array.isArray(context) || typeof context.then === 'function')
      throw failure('MEMORY_BINDING', '当前人物与世次必须由原宿主同步供给');
    if (context.validSourceIds === undefined) return context;
    if (!Array.isArray(context.validSourceIds) || context.validSourceIds.some(id => typeof id !== 'string' || !id.trim()))
      throw failure('MEMORY_BINDING', '有效来源需要宿主提供的 ID 数组');
    return { ...context, grantedSourceIds: [...new Set(context.validSourceIds)].sort() };
  };
  const archiveContext = session => {
    const supplied = contextFor(session);
    if (!sourceEpochs.get(session) || !revisions.has(session)) {
      const sourceRevisions = Object.create(null), sourceCycles = Object.create(null), turns = new Map();
      for (const turn of session.turns) {
        sourceRevisions[turn.id] = turn.revision; sourceCycles[turn.id] = savedCycle(turn); turns.set(turn.id, turn);
      }
      for (const character of store.pack.characters) sourceRevisions[catalogId(character)] = 0;
      const sourceEpoch = sourceEpochs.get(session);
      // Standalone readers can return a new detached document on every read.
      // They have no trusted change stream, so validate the whole source again.
      const sourceIdentity = sourceEpoch ? Symbol() : JSON.stringify(session.turns.map(turn =>
        [turn.id, turn.input, turn.text, savedCycle(turn), turn.revisions, turn.memorySourceRevisions]));
      const retry = retrySources.getStore();
      const beforeRetry = retry?.session === session ? retry.original : undefined;
      revisions.set(session, { sourceRevisions, sourceCycles, sourceEpoch, sourceIdentity, validSourceIds: Object.keys(sourceRevisions),
        matchesSource: row => matchesTurnSource(turns, row, beforeRetry) });
    }
    const context = { ...supplied, ...revisions.get(session) };
    if (supplied.grantedSourceIds) context.validSourceIds = supplied.grantedSourceIds.filter(id => Object.hasOwn(context.sourceRevisions, id));
    if (!recallLexicon?.entries.length) return context;
    if (context.actorId) return { ...context, recentMessages: context.recentMessages ?? [] };
    const recentMessages = [], cycle = context.cycle ?? 1, parents = new Map();
    for (let index = session.turns.length - 1; index >= 0 && recentMessages.length < 6; index--) {
      const turn = session.turns[index];
      if (context.grantedSourceIds && !context.grantedSourceIds.includes(turn.id)) continue;
      if (sourceCycle(session, turn, index, parents) === cycle) recentMessages.unshift(`${turn.input}\n${turn.text}`);
    }
    return { ...context, recentMessages };
  };
  const database = db.location?.('main');
  const watchers = database ? fileReaders : new Map();
  const watchKey = key => database ? JSON.stringify([database, key]) : key;
  function archiveFor(sessionId) {
    check(); const scope = scopeOf(readHead(sessionId)), key = memoryV2ScopeKey(scope);
    const current = (identityOnly = false) => {
      const session = identityOnly ? readHead(sessionId) : readable(sessionId);
      if (session.workspaceId !== scope.workspaceId || session.branchId !== scope.branchId)
        throw failure('MEMORY_ARCHIVE_ACCESS', '档案原分支已替换，请重新打开');
      return session;
    };
    if (!archives.has(key)) archives.set(key, createMemoryArchive({ db, scope, check, recallLexicon, filterInactiveSourcesInList: true,
      readContext: () => archiveContext(current()), readPerspective: () => contextFor(current(readContext === defaultContext)),
      transaction(task) {
        db.exec('BEGIN IMMEDIATE');
        let value;
        try { value = task(); db.exec('COMMIT'); }
        catch (error) { db.exec('ROLLBACK'); throw error; }
        for (const recheck of watchers.get(watchKey(key)) ?? []) recheck();
        return value;
      } }));
    return archives.get(key);
  }
  const unsubscribe = store.beforeSourcesRemoved?.((prior, removed) => {
    const archive = archiveFor(prior.sessionId);
    if (snapshot(prior.sessionId).session !== prior) throw failure('REVISION_STALE', '归档前存档已替换');
    archive.retireSourceConflicts(removed.map(turn => turn.id));
  });
  const catalogId = character => `pack:${store.pack.version}:character:${character.id}`;
  const writerRead = Symbol('writer-model-read');
  const nativeProject = store.pack.stCompatibility ? undefined
    : writerTurnProjection(store.pack, undefined, { authorOnly: true });
  const compatPrompt = store.pack.stCompatibility && (store.pack.workshopSemantics?.enabled
    ? store.pack.stCompatibility.regexScripts ?? store.pack.displayRules : store.pack.displayRules)
    .some(rule => rule.promptOnly && !rule.disabled);
  const privateSources = privateWriterSources(store.pack);
  const privateProfileSource = id => typeof id === 'string' && /^pack:.*:character:/.test(id);
  const writerPrivateRow = row => row.contextRole === 'actor' || privateProfileSource(row.sourceId) || privateSources.has(row.sourceId);
  let diaryCycle, excerptCycle;
  function sourceCycle(session, turn, index, parents) {
    const saved = savedCycle(turn);
    if (saved !== undefined) return saved;
    // A local registration survives later edits. Only inherited registrations
    // need the original source as well as the cycle.
    diaryCycle ??= db.prepare(`SELECT COALESCE(json_extract(payload,'$.cycle'),1) AS cycle,
      CASE WHEN ? THEN payload END AS evidence
      FROM memory_archive_entries WHERE scope=? AND id=?`);
    excerptCycle ??= db.prepare(`SELECT COALESCE(json_extract(payload,'$.cycle'),1) AS cycle,
      CASE WHEN ? THEN payload END AS evidence
      FROM memory_archive_entries WHERE scope=? AND id>=? AND id<? ORDER BY rowid DESC LIMIT 1`);
    const lookup = (key, inherited) => diaryCycle.get(inherited, key, `turn:${turn.id}`) ??
      excerptCycle.get(inherited, key, `excerpt:${turn.id}:`, `excerpt:${turn.id};`);
    const local = lookup(memoryV2ScopeKey(scopeOf(session)), 0);
    if (local || !session.parent) return local?.cycle;

    // A fork at the player message reuses the turn ID for a new reply.
    // Follow only the exact, uninterrupted prefix, including unplayed forks.
    index ??= session.turns.indexOf(turn);
    parents ??= new Map();
    const seen = new Set([session.sessionId]);
    while (session.parent && index >= 0 && index < session.forkTurn) {
      const { sessionId, branchId } = session.parent;
      if (seen.has(sessionId)) return;
      seen.add(sessionId);
      if (!parents.has(sessionId)) {
        let parent;
        try { parent = snapshot(sessionId).session; }
        catch (error) {
          // A single-session restore need not include its parent or its version.
          if (error.code !== 'ENOENT' && error.code !== 'SAVE_INVALID') throw error;
        }
        parents.set(sessionId, parent);
      }
      const parent = parents.get(sessionId), original = parent?.turns[index];
      if (!original || parent.sessionId !== sessionId || parent.branchId !== branchId ||
          parent.workspaceId !== session.workspaceId || parent.packId !== session.packId ||
          parent.packVersion !== session.packVersion || original.id !== turn.id ||
          original.revision !== turn.revision || original.input !== turn.input || original.text !== turn.text) return;
      const registered = lookup(memoryV2ScopeKey(scopeOf(parent)), 1);
      if (registered) {
        const row = JSON.parse(registered.evidence);
        if (!row.invalidated && row.sourceId === turn.id && row.revision === turn.revision &&
            matchesTurnSource(new Map([[turn.id, turn]]), row)) return registered.cycle;
        return;
      }
      session = parent;
    }
  }
  const writerRankers = new Map(), visibleRows = new WeakMap(), isolatedRows = new WeakMap();
  function writerRanker(session) {
    const scope = scopeOf(session), key = memoryV2ScopeKey(scope);
    if (!writerRankers.has(key)) writerRankers.set(key, createArchiveRanker({ scope, recall: writerRecall, writerOnly: true }));
    return writerRankers.get(key);
  }
  function activeItems(sessionId, writerOnly = false, selection = {}) {
    const isolated = writerOnly && writerIsolated(store.pack);
    const { items, total, ranked } = archiveFor(sessionId).activeRecords({ ...selection,
      ...(isolated ? { excludeActorSources: [...privateSources] } : {}) });
    const projections = isolated ? isolatedRows : visibleRows;
    const rows = items.map(item => {
      if (!projections.has(item.row)) {
        const { row, edited, editedTitle } = item;
        // The editor submits the whole form even for a title-only change.
        // Compare before the isolated view replaces the underlying original.
        const diary = row.origin === 'source' && row.kind === 'story_diary' && row.id === 'turn:' + row.sourceId;
        const textEdited = item.textEdited && (!diary || row.text !== row.originalText);
        const visible = { ...row, edited, textEdited, editedTitle };
        if (isolated && textEdited) {
          visible.originalText = visible.summary = row.text;
          if (row.origin !== 'player' && writerPrivateRow(row)) {
            // The player's replacement is readable, not the private evidence behind it.
            delete visible.quote;
            delete visible.interpretation;
            visible.title = editedTitle ?? store.pack.characters.find(character => character.id === row.entityId)?.name ?? '玩家修订笔记';
          }
        }
        projections.set(row, visible);
      }
      return projections.get(item.row);
    });
    // The archive ranks these same frozen rows, without their overlay flags.
    // An unpinned hit needs the same evidence as a resident or explicit read.
    return { total, rows, ranked: ranked?.map(row => projections.get(row)) };
  }
  const resident = row => row.pinned || row.origin === 'player';
  // A directory is a ranking hint, never an authorization or a source of text.
  // Reuse the writer's search even when recent dialogue needs no history search.
  const directoryRanks = new WeakMap();
  function residentOrder(rows, ranks) {
    const items = rows.filter(resident);
    if (ranks?.size) items.sort((a, b) => Number(b.pinned) - Number(a.pinned) ||
      (ranks.get(a.id) ?? ranks.size) - (ranks.get(b.id) ?? ranks.size));
    return items;
  }

  // Only records actually carried by this writer can invalidate it. Keep provenance
  // by object identity, never by searching user text or serializing a capability.
  const issuedRows = new WeakMap();
  const issuedPages = new WeakMap();
  // A receipt may be checked again after an asynchronous capacity lookup.
  // Scope the full source comparison to the live reader, not the saved ID.
  const checkedDirectories = new WeakMap();
  function issued(row, item) {
    issuedRows.set(item, row);
    return item;
  }
  function watchWriter(sessionId, { isCurrent, onStale }) {
    const retry = retrySources.getStore();
    // A continuation may be the first frame that needs to displace dialogue.
    // Bind the ordinary writer's snapshot now, not the diaries it may never need.
    let original = !retry && !store.pack.stCompatibility && (store.pack.cardOrigin?.family ?? 'native') === 'native'
      ? store.readSnapshot?.(sessionId) : undefined;
    const fence = original && store.generationFence?.(original.session);
    const key = watchKey(memoryV2ScopeKey(scopeOf(original?.session ?? readHead(sessionId)))), archive = archiveFor(sessionId);
    const view = api.writerView();
    const used = new Map(), receipts = new Set(), candidates = new Set();
    // A fit probe is not a read. Keep its generation local to this writer,
    // then retain only the prefix actually displaced by the selected frame.
    const trials = new Map();
    let published;
    function checkPublished(session, end) {
      if (session.sessionId !== sessionId) return false;
      if (retry) return coversPublished(session, end);
      // The store retains just one hot snapshot. A read of another save can
      // evict it, but it cannot issue a new proof to a copy or a replacement.
      if (session !== original?.session) return false;
      const head = store.readSnapshot(sessionId);
      if (session !== head.session && (!fence || !original.epoch || !original.sourceEpoch ||
          head.epoch !== original.epoch || head.sourceEpoch !== original.sourceEpoch ||
          !store.isCurrent(fence))) return false;
      return coversPublished(head.session, end);
    }
    const coversHistory = (session, end) => api.coversHistory(session, end);
    publishedChecks.set(coversHistory, (session, end) => {
      const generation = archive.readGeneration();
      if (!checkPublished(session, end)) return false;
      trials.set(end, { session, generation });
      return true;
    });
    // A same-text edit or pin can disqualify a diary as proof without
    // revoking access to its text. Reuse the generation check, not a new read.
    let version = archive.readGeneration(), stale, released = false;
    const changed = () => failure('MEMORY_CONTEXT_STALE', '本次使用的记忆或授权已改变，已停止生成。请核对手记和原请求后再继续。');
    function retain(items) {
      for (const item of items) {
        const row = issuedRows.get(item);
        if (!row) throw changed();
        if (!used.has(row.id)) used.set(row.id, row);
      }
    }
    function observe(result) {
      retain(result.items);
      return result;
    }
    function retainPublishedPrefix(session, { historyOmitted: end, historyCompacted = 0 }, replayEnd) {
      const trial = trials.get(end);
      trials.clear();
      // A replay uses the old packet's selection, never a new probe for a
      // different packet. Zero explicitly records a frame without this proof.
      if (replayEnd === 0 || (replayEnd === undefined && !trial)) return 0;
      if (replayEnd !== undefined && replayEnd !== end) throw changed();
      if (end <= historyCompacted) return 0;
      const now = archive.readGeneration();
      if (trial?.session !== session || trial.generation.writes !== now.writes || trial.generation.external !== now.external) {
        if (!checkPublished(session, end)) throw changed();
      }
      if (published && published.session !== session) throw changed();
      if (!published || end > published.end) published = { session, end };
      return end;
    }
    function current() {
      if (published && !checkPublished(published.session, published.end)) return false;
      const ids = new Set(used.keys());
      for (const item of candidates) ids.add(item.id);
      if (ids.size) {
        const { rows } = activeItems(sessionId, true, { ids: [...ids] });
        const latest = new Map(rows.map(row => [row.id, row]));
        const eligible = prior => {
          const row = latest.get(prior.id);
          return row && row.sourceId === prior.sourceId && row.sourceMessageId === prior.sourceMessageId &&
            row.revision === prior.revision && row.cycle === prior.cycle && row.kind === prior.kind &&
            row.title === prior.title && row.text === prior.text && row.originalText === prior.originalText &&
            row.summary === prior.summary && row.quote === prior.quote && mergedDiary(row) === mergedDiary(prior) &&
            // A pin or a same-title edit can revoke a quotation without changing its text.
            (!originalInterpretation(prior) || originalInterpretation(row)) &&
            (!originalInterpretation(prior, 'player') || originalInterpretation(row, 'player'));
        };
        let changedDiaries;
        for (const row of used.values()) {
          if (!eligible(row)) return false;
          const now = latest.get(row.id);
          if (now.kind === 'story_diary' && (now.pinned || now.edited)) (changedDiaries ??= new Set()).add(row.id);
        }
        if (changedDiaries) diaryGuards.set(assertMemoryAccess, item => !changedDiaries.has(item.id));
        else diaryGuards.delete(assertMemoryAccess);
        // EJS or summarization can yield before the final whole-frame fit. Retire
        // changed candidates, but don't cancel for one that never enters the frame.
        for (const item of candidates) {
          const prior = issuedRows.get(item);
          if (prior && !eligible(prior)) issuedRows.delete(item);
        }
      }
      for (const receipt of receipts) if (!view.allowsReceipt(sessionId, receipt, { directoryScope: receipts })) return false;
      return true;
    }
    // Called synchronously after COMMIT, before the edit is acknowledged. Never
    // report a failed edit just because the old reader must now be cancelled.
    function recheck() {
      if (released || stale) return;
      try {
        if (isCurrent()) {
          const next = archive.readGeneration();
          if (next.writes === version.writes && next.external === version.external) return;
          if (retrySources.run(retry, current)) { version = next; return; }
        }
      } catch { /* A closed or unreadable source cannot authorize another send. */ }
      stale = changed();
      onStale(stale);
    }
    if (!watchers.has(key)) watchers.set(key, new Set());
    const readers = watchers.get(key);
    readers.add(recheck);
    const reading = { ...view,
      recall(...args) {
        const result = view.recall(...args);
        for (const item of result.items) candidates.add(item);
        return result;
      },
      retainPrompt(items) { retain(items); candidates.clear(); },
      directoryPage: (...args) => observe(view.directoryPage(...args)),
      readRecords: (...args) => observe(view.readRecords(...args)),
      allowsReceipt(id, receipt, options) {
        if (!view.allowsReceipt(id, receipt, { ...options, directoryScope: receipts })) return false;
        receipts.add(receipt);
        return true;
      },
    };
    function assertMemoryAccess() {
      if (released) throw changed();
      recheck();
      if (stale) throw stale;
    }
    return {
      memory: { ...reading, writerView: () => reading, coversHistory },
      retainPublishedPrefix,
      sourceIds: () => [...used.keys()],
      assertMemoryAccess,
      close() {
        released = true;
        readers.delete(recheck);
        if (!readers.size) watchers.delete(key);
        used.clear(); receipts.clear(); candidates.clear();
        publishedChecks.delete(coversHistory);
        published = original = undefined;
        trials.clear();
        diaryGuards.delete(assertMemoryAccess);
      },
    };
  }

  // Detached readers and retry timelines have no store-owned floor index.
  // Reuse a reconstruction only within the same trusted snapshot.
  const turnOrigins = new WeakMap();
  let sameExcerpt;
  function messageOrigins(session) {
    if (turnOrigins.has(session)) return turnOrigins.get(session);
    const origins = new Map();
    for (const [index, turn] of session.turns.entries()) origins.set(turn.id, { turn, index });
    const messages = savedMessages(session, { textOnly: true, pending: false });
    for (const [floor, message] of messages.entries()) {
      if (!floor || message.role !== 'assistant' || message.command) continue;
      const origin = origins.get(message.messageId);
      if (origin) origin.floor = floor;
    }
    if (sourceEpochs.get(session)) turnOrigins.set(session, origins);
    return origins;
  }

  function reader(sessionId, writerOnly) {
    let head, origins, cycle, project = nativeProject;
    const projected = new Map();
    function projectTurn(turn) {
      if (!projected.has(turn)) {
        project ??= writerTurnProjection(store.pack, head.session, { authorOnly: true });
        projected.set(turn, project(turn));
      }
      return projected.get(turn);
    }
    function currentTurn(id) {
      head ??= readableHead(sessionId);
      return head.positionOf ? sourceTurn(head, id) : (origins ??= messageOrigins(head.session)).get(id)?.turn;
    }
    function originOf(id) {
      head ??= readableHead(sessionId);
      return head.originOf ? head.originOf(id) : (origins ??= messageOrigins(head.session)).get(id);
    }
    // An overlay keeps an address in the archive, not a message in this branch.
    function retainedDraft(row) {
      if (!row.edited || row.origin !== 'source') return;
      const diary = row.id === 'turn:' + row.sourceId;
      if ((!diary && !row.id.startsWith('excerpt:' + row.sourceId + ':')) || currentTurn(row.sourceId)) return;
      if (!row.textEdited) return row.editedTitle ?? (diary ? '日记' : '摘录');
      if (diary) return;
      // A full form save can echo an unchanged excerpt. Once its turn is gone
      // the overlay replaces originalText too. Compare only this authorized
      // entry, without retrieving its original content or quotation.
      sameExcerpt ??= db.prepare(`SELECT json_extract(payload,'$.text') = ? AS sameBody,
        json_extract(payload,'$.title') = ? AS sameTitle FROM memory_archive_entries WHERE scope=? AND id=?`);
      const match = sameExcerpt.get(row.text, row.title, memoryV2ScopeKey(scopeOf(head.session)), row.id);
      if (match.sameBody) return match.sameTitle ? '摘录' : row.editedTitle ?? '摘录';
    }
    // A diary counts exchanges. History search counts actual messages, including
    // comment slots and turns without player input. Resolve by source, never title.
    function locate(row) {
      const id = row.sourceId;
      if (row.textEdited || (row.id !== `turn:${id}` && !row.id.startsWith(`excerpt:${id}:`))) return;
      const origin = originOf(id);
      if (!origin?.floor || origin.turn.revision !== row.revision) return;
      if (row.sourceMessageId === `${id}:player`)
        return origin.turn.triggerOnly ? undefined : { sourceFloor: origin.floor - 1 };
      return { sourceFloor: origin.floor };
    }
    function evidence(row, text, boundary, labelSides = true) {
      if (mergedDiary(row) || (row.textEdited && row.origin === 'source' && row.kind === 'story_diary' &&
          row.id === 'turn:' + row.sourceId)) {
        return { contentSource: mergedDiary(row) ? 'merged-diary' : 'player-over-ai',
          sourceLabels: memorySourceLabels(text, { kind: 'player_note' }) };
      }
      if (retainedDraft(row)) return { sourceLabels: memorySourceLabels(text, { kind: 'player_note' }) };
      const location = locate(row);
      const turn = location && currentTurn(row.sourceId);
      // Only the two committed messages establish the seam. A diary, player
      // note or quoted example can itself contain any number of role headers.
      const original = turn?.settled && !turn.pendingArchive &&
        row.kind === 'story_diary' && row.origin === 'source' && row.id === 'turn:' + turn.id &&
        (row.sourceMessageId ?? turn.id) === turn.id && row.originalText === row.text && row.text === diaryText(turn);
      const paired = original && !turn.triggerOnly;
      let displayFrom;
      if (original) {
        boundary ??= ('玩家：' + turn.input + '\n').length;
        if (paired && nativeProject && text === row.text && turn.text.includes('<')) {
          const { session } = head;
          cycle ??= contextFor(session).cycle ?? session.turns.at(-1)?.memoryCycle ?? 1;
          if ((row.cycle ?? 1) === cycle) {
            const offset = diaryDisplayOffset(store.pack, session, turn, cycle, projectTurn);
            if (offset !== undefined) displayFrom = text.length - turn.text.length + offset;
          }
        }
      }
      // A trigger-only reply has no player side. Likewise, old unsided
      // receipts still need the same check on the actual answer's controls.
      return { ...location, sourceLabels: memorySourceLabels(text,
        { kind: row.kind, boundary, paired: paired && labelSides, assistant: original, displayFrom }) };
    }
    function bindDiary(row, item) {
      if (!originalDiaryRecord(row, item)) return;
      const { workspaceId, packId, packVersion, branchId } = head.session;
      const { index, floor } = originOf(row.sourceId);
      recalledSources.set(item, { workspaceId, packId, version: packVersion, branchId, sessionId, index, floor });
      return true;
    }
    // Work on the two committed messages, never on a concatenated diary or a
    // handwritten replacement. Several excerpts can refer to the same answer.
    function authored(row) {
      const retainedTitle = retainedDraft(row);
      if (retainedTitle) return { title: retainedTitle, withheld: true, omitQuote: true, rewrite: true };
      // The aggregate has no trustworthy message boundaries. Never apply an
      // assistant rule to it as a whole, or replay the unfiltered tool receipt.
      if (mergedDiary(row)) {
        if (compatPrompt || (writerOnly && nativeProject) || projectMachineHistory(row.text) !== row.text)
          return { title: row.title, withheld: true, omitQuote: true, rewrite: true };
        return;
      }
      if ((!store.pack.stCompatibility && !(writerOnly && nativeProject)) || row.origin !== 'source') return;
      const id = row.sourceId, diary = row.id === 'turn:' + id;
      if (!diary && !row.id.startsWith('excerpt:' + id + ':')) return;
      // For a literal note the overlay replaces the excerpt itself. Only a
      // separate source quotation can survive an edit to the body.
      if (row.textEdited && !row.quote) return;
      const turn = currentTurn(id);
      if (!turn?.settled || turn.revision !== row.revision) return;
      const shown = projectTurn(turn);
      if (diary) {
        if ((shown.input !== turn.input || shown.text !== turn.text) && row.text === diaryText(turn))
          return { diary: shown, rewrite: true };
        return;
      }
      const side = row.sourceMessageId === id + ':player' ? 'input' : 'text';
      if (shown[side] === turn[side]) return;
      // Pointing at an untouched excerpt returns its whole side, even when
      // the excerpt itself remains visible. Titled/pinned ones return just the item.
      const visible = originalInterpretation(row) ? hasNarrativeQuote(shown.text, row.quote)
        : shown[side].includes(row.quote ?? row.text);
      if (visible) return { rewrite: !row.edited };
      // A player can independently replace the title or body. Do not append
      // the removed quotation or its generated title to their new note.
      const title = row.editedTitle ?? '摘录';
      return { title, withheld: !row.textEdited, omitQuote: true, rewrite: !row.textEdited || title !== row.title };
    }
    // Preserve the actual two sides for adjacent-episode matching. A player or
    // author can write a literal “正文：” inside either message.
    function projectedDiary({ input, text }) {
      const pair = { input, text: projectMachineHistory(text) };
      return { pair, text: diaryText(pair), boundary: ('玩家：' + input + '\n').length };
    }
    function material(row, automatic) {
      const { text } = row;
      const projection = automatic && authored(row);
      if (projection?.diary) return projectedDiary(projection.diary);
      if (projection?.omitQuote) return { text, ...projection };
      if (row.kind !== 'story_diary' || row.id !== `turn:${row.sourceId}` || !text.includes('<')) return { text };
      const turn = sourceTurn(head ??= readableHead(sessionId), row.sourceId);
      if (!turn || turn.revision !== row.revision || text !== diaryText(turn)) return { text };
      if (automatic && turn.settled) return projectedDiary(turn);
      return { text, boundary: `玩家：${turn.input}\n`.length };
    }
    function preview(row) {
      const view = material(row, true);
      if (view.withheld) return { title: view.title, summary: '原稿可查' };
      let summary = view.text !== row.text ? view.text : row.summary ?? row.text;
      // The archive derives a text edit's summary from its first sentence.
      // Use that very edit to resolve a cut, never an independent summary.
      if (row.textEdited && view.text === row.text && row.summary) {
        const edit = row.text.trimStart();
        if (directoryPreview(edit) === directoryPreview(summary)) summary = edit;
      }
      return { title: view.title ?? row.title, summary };
    }
    function clipSource(row) {
      head ??= readableHead(sessionId);
      const index = head.positionOf ? head.positionOf(row.sourceId) : (origins ??= messageOrigins(head.session)).get(row.sourceId)?.index;
      if (index === undefined) return;
      const { workspaceId, branchId, packId, packVersion } = head.session;
      return { scope: { workspaceId, branchId, packId, packVersion, sessionId }, index, row };
    }
    function bindClip(row, item) {
      const player = row.text !== item.summary && originalInterpretation(row, 'player');
      if ((!player && !originalInterpretation(row)) || item.summary !== directoryPreview(row.text)) return;
      const source = clipSource(row);
      if (!source) return;
      if (player) {
        const { input, text, triggerOnly, truncated } = head.session.turns[source.index];
        if (triggerOnly || truncated || input !== row.originalText || !input.includes(row.quote) || text.includes(row.quote)) return;
        source.playerPair = matchPlayerPair(input, text);
      }
      directorySources.set(item, source);
    }
    function bindPage(page, readTicket) {
      const sources = [];
      for (const item of page.items) {
        const row = issuedRows.get(item);
        if (!item.sourceFloor || !originalInterpretation(row)) continue;
        const source = clipSource(row);
        if (source && sameAnswer(source, head.session, row.cycle ?? 1)) sources.push(source);
      }
      if (sources.length || page.items.some(item => item.kind === 'story_diary' && item.sourceFloor))
        issuedPages.set(page, { readTicket, sources, items: page.items.slice(), content: sources.length ? JSON.stringify(page) : undefined });
    }
    function interpretations({ readPage: page, readTicket }, current, content) {
      const issued = issuedPages.get(page);
      const review = pointReviews.get(page);
      if (review) review.items = undefined;
      if (!issued || issued.readTicket !== readTicket || (issued.content ?? review?.content) !== content || page.items?.length !== issued.items.length ||
          issued.items.some((item, i) => item !== page.items[i])) return;
      if (review && review.content === content) {
        review.items = [];
        for (const item of issued.items) {
          const prior = issuedRows.get(item), row = current.get(item.id);
          if (prior && row && originalDiaryRecord(prior, item) && bindDiary(row, item)) review.items.push(item);
        }
      }
      if (!issued.sources.length) return;
      const { session } = head;
      const cycle = contextFor(session).cycle ?? session.turns.at(-1)?.memoryCycle ?? 1;
      const matches = [];
      for (const source of issued.sources) {
        const { row, index } = source, now = current.get(row.id);
        // Separate excerpts can show the identical full reply even after the
        // selected quotation or the interpretation behind one of them changes.
        if (!now || !originalInterpretation(now) || row.text !== now.text || row.quote !== now.quote ||
            row.originalText !== now.originalText || row.revision !== now.revision || row.sourceId !== now.sourceId ||
            row.cycle !== now.cycle || !row.originalText.includes(row.quote) || originOf(row.sourceId)?.index !== index) continue;
        if (sameAnswer(source, session, cycle))
          matches.push({ id: row.id, answer: index + 1, quote: row.quote });
      }
      return matches.length ? matches : undefined;
    }
    function record(row) {
      const { text, boundary } = row.id.startsWith('excerpt:') && !row.edited
        ? { text: row.originalText } : material(row, false);
      return issued(row, { id: row.id, title: row.title, text, sourceId: row.sourceId, sourceMessageId: row.sourceMessageId ?? row.sourceId,
        revision: row.revision, pinned: row.pinned, origin: row.origin, kind: row.kind, cycleId: row.cycleId ?? row.cycle,
        ...evidence(row, text, boundary) });
    }
    return { material, preview, record, evidence, bindDiary, bindClip, bindPage, interpretations, authored };
  }

  function rankedItems(sessionId, writerOnly, query, { window, automatic } = {}) {
    // A directory search ranks player notes even before any dialogue exists.
    // Only automatic history recall can skip the query when all turns are recent.
    const session = readable(sessionId), need = window === undefined || decideMemoryRecall({ query }).recall;
    if (!need && session.turns.length <= window) return { ...activeItems(sessionId, writerOnly, { residentOnly: window > 0 }), ranked: [] };
    const omitSources = !need && window ? session.turns.slice(-window).map(turn => turn.id) : [];
    const result = activeItems(sessionId, writerOnly, { rankQuery: query, omitSources, automatic });
    if (writerOnly && writerIsolated(store.pack)) {
      const omitted = new Set(omitSources), shortlist = result.rows.filter(row => !omitted.has(row.sourceId));
      result.ranked = writerRanker(session).rank(shortlist, query, null, archiveContext(session), result.rows, { automatic }).rows;
    }
    return result;
  }
  // This read is deliberately separate from the complete-prefix cache below.
  // Verify the actual published pair, including visibility, not a continuation
  // inferred from a summary or the editor's current presentation.
  function coversPublished(session, end) {
    if (store.pack.stCompatibility || (store.pack.cardOrigin?.family ?? 'native') !== 'native' ||
        !Object.isFrozen(session) || !Number.isSafeInteger(end) || end <= 0 || end > session.turns.length) return false;
    const currentHead = store.readSnapshot?.(session.sessionId);
    if (currentHead?.session !== session) {
      const retry = retrySources.getStore();
      if (retry?.session !== session || !retry.claimedPrefix ||
          currentHead?.epoch !== retry.original.epoch || currentHead.sourceEpoch !== retry.original.sourceEpoch ||
          !store.isCurrent(retry.fence)) return false;
    }
    const archive = archiveFor(session.sessionId), version = archive.readGeneration();
    const { cycle } = archive.perspective(), pairs = new Map();
    let unfinished = false;
    for (let index = 0; index < end; index++) {
      const turn = session.turns[index];
      if (turn.settled !== true || turn.settlementInput || turn.pendingArchive || turn.triggerOnly || !turn.text.trim() ||
          turn.memoryCycle !== cycle || (turn.cardVersion === undefined ? session.cardSync : turn.cardVersion !== session.packVersion)) return false;
      if (turn.truncated || turn.finishReason === 'length') {
        if (turn.truncated !== true || turn.finishReason !== 'length' || turn.revisions?.some(row => row.operation === 'edit')) return false;
        unfinished = true;
      }
      pairs.set('turn:' + turn.id, turn);
    }
    if (!unfinished) return false;
    const { rows } = activeItems(session.sessionId, true, { ids: [...pairs.keys()] });
    if (rows.length !== end) return false;
    for (const row of rows) {
      const turn = pairs.get(row.id);
      if (!turn || row.origin !== 'source' || row.kind !== 'story_diary' || row.invalidated || row.textEdited ||
          row.sourceId !== turn.id || row.sourceMessageId !== turn.id || row.revision !== turn.revision || row.cycle !== cycle ||
          row.originalText !== diaryText(turn) || row.text !== row.originalText) return false;
      pairs.delete(row.id);
    }
    const current = archive.readGeneration();
    return current.writes === version.writes && current.external === version.external;
  }
  const api = {
    archiveFor, watchWriter,
    openForPlay(session, requestId) {
      archiveFor(session.sessionId);
      if (!session.parent || !session.turns.length ||
          (session.pendingSubmission && session.pendingSubmission !== requestId)) return;
      // A managed fork saves the conversation, not a second copy of the
      // parent's archive. Build its own diary before the first writer needs it.
      // Check raw rows: hidden and obsolete entries are not an empty archive.
      const scope = memoryV2ScopeKey(scopeOf(session));
      if (db.prepare("SELECT 1 FROM memory_archive_entries WHERE scope=? AND id GLOB 'turn:*' LIMIT 1").get(scope)) return;
      if (session.turns.some(turn => !turn.settled || turn.pendingArchive)) return;
      api.syncSession(session.sessionId, store.generationFence(session));
    },
    async withRetrySources(session, operation) {
      sourceEpochs.set(session, Symbol());
      const view = { session, fence: store.generationFence(session), original: snapshot(session.sessionId) };
      view.claimedPrefix = store.claimPreparedRetry?.(session, view.original) === true;
      const release = () => { view.session = undefined; view.original = undefined; };
      try { return await retrySources.run(view, operation, release); }
      finally { release(); }
    },
    // Verify the underlying diary, never the editable presentation or a relevance-ranked shortlist.
    coversHistory(session, end) {
      const archive = archiveFor(session.sessionId), scope = memoryV2ScopeKey(scopeOf(session));
      const start = verifiedPrefix(archive, session);
      if (start >= end) return true;
      const source = historySource(session, end), version = archive.readGeneration();
      if (!source) return false;
      const read = db.prepare('SELECT payload FROM memory_archive_entries WHERE scope=? AND id=?');
      for (let i = start; i < end; i++) {
        const t = session.turns[i], raw = read.get(scope, 'turn:' + t.id);
        if (!raw) return false;
        const row = JSON.parse(raw.payload);
        if (row.invalidated || row.kind !== 'story_diary' || row.sourceId !== t.id || row.revision !== t.revision ||
          savedCycle(t) != null && row.cycle !== savedCycle(t) ||
          row.originalText !== diaryText(t) || row.text !== row.originalText) return false;
      }
      if (archive.readGeneration().external !== version.external) return false;
      verified.set(archive, { ...version, source, end });
      return true;
    },
    writerRankStats(sessionId) { check(); return writerRanker(readHead(sessionId)).stats(); },
    /** Read-only model surface; raw player archive/overlays/export stay untouched. */
    writerView() {
      return Object.freeze({
        directoryPage: (id, options = {}) => api.directoryPage(id, { ...options, [writerRead]: true }),
        recall: (id, options = {}) => api.recall(id, { ...options, [writerRead]: true }),
        readRecords: (id, options = {}) => api.readRecords(id, { ...options, [writerRead]: true }),
        readOriginal: (id, options = {}) => api.readOriginal(id, { ...options, [writerRead]: true }),
        allowsReceipt: (id, receipt, options) => api.allowsReceipt(id, receipt, { ...options, [writerRead]: true }),
      });
    },
    allowsReceipt(sessionId, receipt, options = {}) {
      const writerOnly = options === true || options[writerRead] === true;
      const value = JSON.parse(receipt.content);
      if (value?.isError === true) return true;
      if (!Array.isArray(value?.items) || value.items.some(item => typeof item?.id !== 'string' || !item.id)) return false;
      const ids = value.items.map(item => item.id);
      if (!ids.length) return true;
      const { rows } = activeItems(sessionId, writerOnly, { ids });
      const current = new Map(rows.map(row => [row.id, row])), view = reader(sessionId, writerOnly);
      let unsidedDiary = false;
      const directoryImages = [], sources = [];
      const valid = value.items.every((item, index) => {
        const row = current.get(item.id);
        if (!row) return false;
        if (receipt.name === 'agent_tavern_memory_directory') {
          const preview = view.preview(row), shortened = item.titleTruncated === true;
          const title = shortened ? directoryPreview(preview.title) : preview.title;
          if ((shortened && title === preview.title) || title !== item.title || directoryPreview(preview.summary) !== item.summary) return false;
          if (options.directoryPage) {
            const issued = issuedRows.get(options.directoryPage.items[index]);
            if (!issued || issued.id !== item.id || !isDeepStrictEqual(view.preview(issued), preview)) return false;
          }
          if (options.directoryScope) sources.push(preview);
          if (options.onDirectory) {
            const fields = previewImages(preview, item);
            if (fields.length) directoryImages.push({ index, fields });
          }
          return true;
        }
        if (row.title !== item.title || item.titleTruncated) return false;
        const record = view.record(row);
        if (record.contentSource !== item.contentSource || record.sourceId !== item.sourceId ||
            record.revision !== item.revision || record.cycleId !== item.cycleId ||
            record.sourceMessageId !== item.sourceMessageId || record.text !== item.text ||
            (item.sourceFloor !== undefined && item.sourceFloor !== record.sourceFloor)) return false;
        if (isDeepStrictEqual(record.sourceLabels, item.sourceLabels)) return true;
        // Older reads did not label the two sides. Authorize only the exact
        // old projection for explicit page reads; automatic reuse gets an ID.
        if (!record.sourceLabels[0]?.sourcePart) return false;
        const { boundary } = view.material(row, false);
        if (!isDeepStrictEqual(view.evidence(row, record.text, boundary, false).sourceLabels, item.sourceLabels)) return false;
        unsidedDiary = true;
        return true;
      });
      if (valid && sources.length) {
        let checks = checkedDirectories.get(options.directoryScope);
        if (!checks) checkedDirectories.set(options.directoryScope, checks = new WeakMap());
        const prior = checks.get(receipt);
        if (prior && !isDeepStrictEqual(prior, sources)) return false;
        if (!prior) checks.set(receipt, sources);
      }
      if (valid && directoryImages.length) options.onDirectory(value, directoryImages);
      if (valid && options.onRewrite && receipt.name === 'agent_tavern_memory_read' &&
          (unsidedDiary || rows.some(row => view.authored(row)?.rewrite))) options.onRewrite();
      if (valid && options.onInterpretations && receipt.name === 'agent_tavern_memory_read')
        options.onInterpretations(view.interpretations(options, current, receipt.content));
      return valid;
    },
    syncSession(sessionId, expectedFence, options = {}) {
      if (expectedFence && Object.keys(expectedFence).length === 1 && Object.hasOwn(expectedFence, 'recentWindowTurns')) {
        options = expectedFence; expectedFence = undefined;
      }
      windowFor(options.recentWindowTurns, sessionId);
      check(); if (expectedFence && (expectedFence.sessionId !== sessionId || !store.isCurrent(expectedFence)))
        throw failure('REVISION_STALE', '归档源分支已过期');
      const head = snapshot(sessionId), { session } = head, archive = archiveFor(sessionId);
      const cycle = contextFor(session).cycle ?? 1, previous = synchronized.get(archive);
      const changed = options.incremental && previous && head.sourceEpoch && previous.sourceEpoch === head.sourceEpoch
        ? head.changedSince(previous.revision) : null;
      const entries = [], parents = new Map();
      for (const index of changed ?? session.turns.keys()) {
        const turn = session.turns[index], text = diaryText(turn);
        entries.push({ id: `turn:${turn.id}`, kind: 'story_diary', title: `第${index + 1}楼`, text, originalText: text,
          sourceId: turn.id, sourceMessageId: turn.id, revision: turn.revision, knownBy: ['player'], cycle: sourceCycle(session, turn, index, parents) ?? cycle });
      }
      // 统一记忆「见过的人物」名录（entity_registry，0 常驻 Token，writerView 自动隔离）：
      // 修复原 session.turns.length > window 才登记导致短局漏记人物名录的问题。
      if (!changed || previous.cycle !== cycle) for (const character of store.pack.characters) {
        if (isImportedProfileOnly(store.pack, character)) continue;
        const publicProfile = character.publicProfile ?? {};
        const person = sanitizePublicPersonRecord({ ...character,
          appearance: publicProfile.appearance ?? character.appearance,
          publicRole: publicProfile.relationshipLabel ?? character.publicRole,
          publicImpression: publicProfile.visibleBehavior ?? character.publicImpression,
          sourceId: catalogId(character) });
        entries.push({ id: `catalog:${cycle}:character:${character.id}`, kind: 'entity_registry', title: character.name,
          text: person.text, originalText: person.text, sourceId: catalogId(character), sourceMessageId: catalogId(character),
          revision: 0, knownBy: ['player'], cycle, contextRole: 'actor', entityId: character.id });
      }
      const carry = changed && verifiedPrefix(archive, session);
      const result = archive.sync(entries, { changedOnly: !!options.incremental && !changed });
      if (carry && changed.every(i => i >= carry)) {
        const prior = verified.get(archive), version = archive.readGeneration();
        if (prior.external === version.external) verified.set(archive, { ...prior, ...version });
      }
      synchronized.set(archive, { sourceEpoch: head.sourceEpoch, revision: session.revision, cycle });
      return result;
    },
    ingestEntries(sessionId, input, expectedFence) {
      check(); if (expectedFence && (expectedFence.sessionId !== sessionId || !store.isCurrent(expectedFence)))
        throw failure('REVISION_STALE', '归档源分支已过期');
      const head = snapshot(sessionId), { session } = head;
      const turn = sourceTurn(head, input?.sourceId);
      if (!turn || !Array.isArray(input.entries) || !input.entries.length || input.entries.length > 24 ||
        ![`${turn.id}:player`, `${turn.id}:assistant`].includes(input.sourceMessageId)) throw failure('MEMORY_SOURCE', '写入须指定当前已提交楼层与原消息');
      const originalText = input.sourceMessageId.endsWith(':player') ? turn.input : turn.text;
      const archive = archiveFor(sessionId), cycle = sourceCycle(session, turn) ?? contextFor(session).cycle ?? 1;
      const entries = input.entries.map(row => {
        if (!row || Object.keys(row).some(key => !['id', 'kind', 'title', 'text', 'entityId', 'quote'].includes(key)) ||
          !['entity_registry', 'relationship_impression', 'story_diary'].includes(row.kind) ||
          typeof row.text !== 'string' || !row.text.trim() || (row.quote !== undefined && (typeof row.quote !== 'string' || !row.quote.trim() || row.kind === 'story_diary')) ||
          !originalText.includes(row.quote ?? row.text))
          throw failure('MEMORY_SOURCE', '登记或印象须为指定原消息的逐字摘录');
        requireText(row.id, '条目ID'); requireText(row.title, '标题');
        if (settingEnabled(store.pack) && row.kind === 'entity_registry' && session.provisionalEntities?.some(entity =>
          row.entityId === entity.id || row.title.includes(entity.name) || row.text.includes(entity.name)))
          throw failure('MEMORY_SOURCE', 'provisional人物或地点只能留在会话临时层，不能由游玩摘录升为正式登记');
        return { ...row, id: `excerpt:${turn.id}:${row.id}`, originalText, sourceId: turn.id, sourceMessageId: input.sourceMessageId,
          revision: turn.revision, cycle, knownBy: ['player'] };
      });
      return archive.sync(entries);
    },
    directory(sessionId) {
      const items = activeItems(sessionId, false, { limit: 41 }).rows.map(row => ({ id: row.id, title: row.title, summary: row.summary ?? row.text.slice(0, 120), pinned: row.pinned, kind: row.kind }));
      const kept = []; let bytes = 0;
      for (const row of items) { const cost = Buffer.byteLength(JSON.stringify(row)); if (kept.length >= 40 || bytes + cost > 4096) break; kept.push(row); bytes += cost; }
      return { items: kept, truncated: kept.length < items.length };
    },
    /** Model-only resumable pages; page size never limits the automatic recall set. */
    directoryPage(sessionId, { query = '', boundQuery, offset = 0, limit = 20, maxBytes = 8192, [writerRead]: writerOnly = false } = {}) {
      if (typeof query !== 'string' || !Number.isSafeInteger(offset) || offset < 0 ||
        !Number.isSafeInteger(limit) || limit < 1 || limit > 40 || !Number.isSafeInteger(maxBytes) || maxBytes < 256 || maxBytes > 8192)
        throw failure('MEMORY_INPUT', '目录页需要合法查询、偏移、1–40条与256–8192字节预算');
      const searchable = !!query.trim();
      const { rows, total, ranked: related = [] } = searchable ? rankedItems(sessionId, writerOnly, query, { automatic: query === boundQuery })
        : activeItems(sessionId, writerOnly, { offset, limit, residentFirst: true });
      const relatedIds = new Set(related.map(row => row.id));
      const ranks = new Map(related.filter(resident).map((row, index) => [row.id, index]));
      const ordered = searchable ? [...residentOrder(rows, ranks), ...related.filter(row => !resident(row)),
        ...rows.filter(row => !resident(row) && !relatedIds.has(row.id))].slice(offset) : rows;
      const result = { items: [], total, offset, hasMore: false, nextOffset: null, continuation: null };
      if (!offset && ranks.size) directoryRanks.set(result, { sessionId, writerOnly, query, ranks });
      const view = reader(sessionId, writerOnly);
      const fits = page => Buffer.byteLength(JSON.stringify(page)) <= maxBytes;
      const images = [];
      for (const row of ordered) {
        if (result.items.length === limit) break;
        const preview = view.preview(row);
        const item = issued(row, { id: row.id, title: preview.title, summary: directoryPreview(preview.summary),
          layer: resident(row) ? 'resident' : relatedIds.has(row.id) ? 'relevant' : 'history' });
        const nextOffset = offset + result.items.length + 1;
        const hasMore = nextOffset < total;
        const trial = { items: [...result.items, item], total, offset, hasMore, nextOffset: hasMore ? nextOffset : null,
          continuation: hasMore ? { tool: 'agent_tavern_memory_directory', input: { query, offset: nextOffset, limit } } : null };
        let complete = fits(trial);
        // The writer's tool already holds its original query, including long form submissions.
        if (!complete && hasMore && query === boundQuery) {
          delete trial.continuation.input.query;
          complete = fits(trial);
        }
        if (!complete) {
          // Try a fresh page before shortening any title. Keep the original row
          // for authorization, full recall and explicit reads by this same ID.
          if (result.items.length) break;
          item.title = directoryPreview(item.title);
          item.titleTruncated = true;
          if (!fits(trial)) break;
        }
        const fields = previewImages(preview, item);
        if (fields.length) images.push({ index: result.items.length, fields });
        if (!fields.length && !offset && query === boundQuery) view.bindClip(row, item);
        Object.assign(result, trial);
      }
      if (!result.items.length && offset < total) throw failure('MEMORY_INPUT', '单条目录项超页预算，请缩短标题或增加预算');
      if (images.length) {
        const items = result.items.slice();
        for (const { index, fields } of images) items[index] = projectedPreview(items[index], fields);
        directoryCopies.set(result, { page: { ...result, items }, images });
      }
      return result;
    },
    recall(sessionId, { ids = [], query = '', recentWindowTurns: windowTurns, coldHistory = false, forPrompt = false,
      contextWindow, initialDirectory, followEpisode = false, [writerRead]: writerOnly = false } = {}) {
      const window = windowFor(windowTurns, sessionId);
      if (!Array.isArray(ids) || new Set(ids).size !== ids.length || ids.some(id => typeof id !== 'string') ||
        typeof query !== 'string') throw failure('MEMORY_INPUT', '记忆召回参数无效');
      const automatic = forPrompt && !ids.length;
      const { rows, ranked = [] } = !ids.length && query.trim() ? rankedItems(sessionId, writerOnly, query, { window, automatic })
        : activeItems(sessionId, writerOnly, ids.length ? { ids } : { residentOnly: true });
      const knownWindow = automatic && Number.isSafeInteger(contextWindow) && contextWindow > 0;
      const view = reader(sessionId, writerOnly);
      let candidates, adjacent, citations, omittedCount = 0;
      if (ids.length) {
        const byId = new Map(rows.map(row => [row.id, row]));
        if (ids.some(id => !byId.has(id))) throw failure('MEMORY_ACCESS', '点名记忆已屏蔽或不属于当前时间线');
        candidates = ids.map(id => byId.get(id));
      } else {
        const order = directoryRanks.get(initialDirectory);
        const ranks = order?.sessionId === sessionId && order.writerOnly === writerOnly && order.query === query ? order.ranks : undefined;
        const permanent = residentOrder(rows, ranks);
        const pinnedIds = new Set(permanent.map(row => row.id));
        const related = ranked.filter(row => !pinnedIds.has(row.id));
        if (followEpisode && knownWindow && !coldHistory && related.length) {
          const head = readableHead(sessionId), { session } = head, { turns } = session;
          let positions;
          const pair = episodeContext(query, related, rows, turns, turns.length - window, diaryText, (term, id, copies) => {
            const hits = rankedItems(sessionId, writerOnly, term, { window, automatic }).ranked;
            if (hits.length === 1 && !copies.size) return hits[0].id === id;
            if (!hits.some(hit => hit.id === id) || hits.some(hit => hit.id !== id && !copies.has(hit.id))) return false;
            return !hits.some(hit => view.authored(hit));
          }, {
            position: head.positionOf ?? (id => (positions ??= messageOrigins(session)).get(id)?.index),
            visible: (row, turn) => view.material(row, true).pair ?? turn,
            unchanged: (row, turn) => !row.edited && !turn.triggerOnly && row.originalText === row.text &&
              (row.sourceMessageId ?? turn.id) === turn.id && (savedCycle(turn) ?? row.cycle) === row.cycle &&
              (turn.cardVersion === undefined ? !session.cardSync : turn.cardVersion === session.packVersion) &&
              (!turn.bookReferences || turn.bookReferences.version === session.packVersion) &&
              view.material(row, true).text === row.text,
          });
          if (pair) {
            const at = related.findIndex(row => row.id === pair.next.id);
            // An existing hit keeps its own priority even if the anchor does
            // not fit. Both kinds can offer an address after final selection.
            adjacent = { anchor: pair.anchor.id, next: pair.next.id, matched: at >= 0,
              ...(pair.before && { before: pair.before }) };
            citations = pair.copies;
            if (at < 0) {
              related.push(pair.next);
            } else {
              const after = related.findIndex(row => row.id === pair.anchor.id) + 1;
              if (at > after) related.splice(after, 0, ...related.splice(at, 1));
            }
          }
        }
        // 按检索器的常规候选深度，再展开来源标签。点名读取与玩家钉选均不占候选位。
        if (coldHistory) omittedCount = Math.max(0, related.length - 24);
        candidates = permanent.concat(omittedCount ? related.slice(0, 24) : related);
      }
      const items = [];
      const legacyPrefetch = automatic && !knownWindow;
      let bytes = 0, excluded = 0;
      for (const row of candidates) {
        if (legacyPrefetch && items.length >= 64) break;
        const { text, boundary, withheld, title = row.title, omitQuote } = view.material(row, !ids.length);
        // Withheld by the author, not displaced by the context window.
        if (withheld) { excluded++; continue; }
        // Avoid expanding labels for a record whose text alone cannot fit. The
        // engine tests the complete frame, including labels, tools and output.
        if (knownWindow && estimateWorldBookTokens(projectWriterImageText(text).text) > contextWindow) continue;
        if (legacyPrefetch) {
          const cost = Buffer.byteLength(title) + Buffer.byteLength(text) + (omitQuote ? 0 : Buffer.byteLength(row.quote ?? ''));
          if (bytes + cost > 65536) continue;
          bytes += cost;
        }
        const item = issued(row, { id: row.id, title, text, sourceId: row.sourceId, sourceMessageId: row.sourceMessageId ?? row.sourceId,
          revision: row.revision, pinned: row.pinned, origin: row.origin, kind: row.kind, cycleId: row.cycleId ?? row.cycle,
          ...(row.interpretation && !omitQuote && { origin: 'derived', quote: row.quote }),
          ...view.evidence(row, text, boundary) });
        if (followEpisode && knownWindow && !coldHistory) view.bindDiary(row, item);
        items.push(item);
      }
      if (citations) {
        const source = recalledSources.get(items.find(item => item.id === adjacent.anchor));
        if (source) source.citedBy = items.filter(item => citations.has(item.id));
      }
      omittedCount += candidates.length - items.length - excluded;
      return { items, truncated: omittedCount > 0, ...(omittedCount && { omittedCount }), ...(adjacent && { adjacent }) };
    },
    /** Explicit reads return every requested authorized record without relevance filtering. */
    readRecords(sessionId, { ids, readTicket, [writerRead]: writerOnly = false } = {}) {
      if (!Array.isArray(ids) || !ids.length || new Set(ids).size !== ids.length || ids.some(id => typeof id !== 'string' || !id.trim()))
        throw failure('MEMORY_INPUT', '点名读取需要不同的记忆ID');
      const byId = new Map(activeItems(sessionId, writerOnly, { ids }).rows.map(row => [row.id, row]));
      if (ids.some(id => !byId.has(id))) throw failure('MEMORY_ACCESS', '点名记忆已屏蔽或不属于当前时间线');
      const view = reader(sessionId);
      const items = ids.map(id => view.record(byId.get(id)));
      const page = { items, truncated: false, status: 'complete' };
      if (readTicket) view.bindPage(page, readTicket);
      return page;
    },
    readOriginal(sessionId, { id, [writerRead]: writerOnly = false } = {}) {
      requireText(id, '条目ID');
      const [row] = activeItems(sessionId, writerOnly, { ids: [id] }).rows;
      if (!row) throw failure('MEMORY_ACCESS', '原话已屏蔽或不属于当前受权时间线');
      return { id: row.id, sourceId: row.sourceId, sourceMessageId: row.sourceMessageId ?? row.sourceId,
        revision: row.revision, originalText: row.originalText, cycleId: row.cycleId ?? row.cycle };
    },
    snapshotSaved(sessionIds) {
      check(); const scopes = new Set(sessionIds.map(sessionId => memoryV2ScopeKey(archiveFor(sessionId).perspective().scope)));
      const { snapshot } = snapshotUnifiedMemory(db);
      return { ...snapshot, tables: Object.fromEntries(Object.entries(snapshot.tables).map(([table, rows]) => [table, rows.filter(row => scopes.has(row.scope))])) };
    },
    close() { if (!closed) { closed = true; unsubscribe?.(); archives.clear(); writerRankers.clear(); synchronized.clear(); if (!suppliedDb) db.close(); } },
  };
  publishedChecks.set(api.coversHistory, coversPublished);
  return api;
}
