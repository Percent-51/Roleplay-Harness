import { readdir } from 'node:fs/promises';
import { withBoundFile } from './rph-0.2-real-host-files.mjs';
import { hostError } from './batch1-02-host-support.mjs';
import { historyHead, historyPage, historyTree, staleHistory } from './play-history.mjs';

// The shell already owns the committed messages. Build boundaries only when it
// publishes a new snapshot; later scroll requests never clone the full save.
function boundaries(snapshot) {
  const messages = snapshot.messages, starts = [0];
  for (let i = 1; i < messages.length; i++) {
    if (messages[i].role !== 'assistant' || messages[i - 1].role !== 'user') starts.push(i);
  }
  const origin = snapshot.forkOrigin;
  const parentSessionId = origin?.sourceSessionId ?? snapshot.parentSessionId ?? null;
  const turnCount = starts.length - 1;
  const forkTurn = origin?.forkTurn ?? (origin?.messageId === 'opening' ? 0 : null);
  const summary = { revision: snapshot.revision, turnCount, parentSessionId, forkTurn, forkSwipeId: origin?.swipeId ?? null };
  return { summary, starts };
}

export function stWindow(snapshot, display) {
  const { summary, starts } = boundaries(snapshot);
  const messages = snapshot.messages.map(({ id, role, content, swipes, swipe_id }) => ({
    messageId: id, role, text: content, ...(swipes && { swipeId: swipe_id ?? 0, swipeCount: swipes.length }),
  }));
  const stage = display?.map((message, i) => snapshot.messages[i].is_hidden || message.displayError ? null : message.html);
  return { summary, read(start, end, forStage = false) {
    const rows = [];
    for (let turnNumber = start; turnNumber < end; turnNumber++) {
      const stop = starts[turnNumber + 1] ?? messages.length;
      for (let i = starts[turnNumber]; i < stop; i++) {
        if (!forStage) rows.push({ turnNumber, ...messages[i] });
        else if (stage?.[i] != null) rows.push({ turnNumber, messageId: messages[i].messageId, role: messages[i].role, html: stage[i] });
      }
    }
    return rows;
  } };
}

// Keep this small record before the JSONL string and before the variable state.
// One atomic save covers the header, the typed records and the native JSONL.
export function stBranchHeader(snapshot, header) {
  const { summary } = boundaries(snapshot);
  const { rph_branch: previous, ...rest } = header;
  if (summary.parentSessionId && summary.forkTurn === null) {
    if (previous?.parentSessionId === summary.parentSessionId) summary.forkTurn = previous.forkTurn;
    else if (snapshot.forkOrigin?.messageId === snapshot.messages.at(-1)?.id) summary.forkTurn = summary.turnCount;
  }
  return { rph_branch: summary, ...rest };
}

const invalid = () => hostError('PLAY_SESSION_INVALID', 'ST 分支摘要不完整，请核对存档');
async function branchInfo(root, name, scope, sessions) {
  return withBoundFile(root, name, async handle => {
    const block = Buffer.alloc(4096);
    const { bytesRead } = await handle.read(block, 0, block.length, 0);
    const text = block.toString('utf8', 0, bytesRead);
    const start = text.search(/,\s*"nativeSave"\s*:/);
    if (start < 0) throw invalid();
    let envelope;
    try { envelope = JSON.parse(text.slice(0, start) + '}'); }
    catch { throw invalid(); }
    const id = envelope.scope;
    if (id?.workId !== scope.workId || id.workspaceId !== scope.workspaceId) return;
    if (envelope.format !== 'portable-game-session/v1' || id.runtimeId !== scope.runtimeId ||
        id.branchId !== id.sessionId || id.sessionId + '.json' !== name) throw invalid();
    // Parse only a first-record header, never a variable or embedded JSONL line.
    const records = text.search(/,\s*"records"\s*:/);
    const marker = records < 0 ? null : /^,\s*"records"\s*:\s*\[\s*\{\s*"rph_branch"\s*:\s*\{[^{}]*\}/.exec(text.slice(records));
    let meta = sessions.get(id.sessionId)?.history?.summary;
    if (marker) {
      let prefix;
      try { prefix = JSON.parse(text.slice(0, records + marker[0].length) + '}]}}'); }
      catch { throw invalid(); }
      const native = prefix.nativeSave;
      if (native?.sessionId !== id.sessionId || native.workId !== id.workId || native.runtimeId !== id.runtimeId) throw invalid();
      meta = native.records[0].rph_branch;
    }
    if (meta && (!Number.isSafeInteger(meta.revision) || !Number.isSafeInteger(meta.turnCount) ||
        meta.parentSessionId != null && typeof meta.parentSessionId !== 'string' ||
        [meta.forkSwipeId, meta.forkTurn].some(n => n != null && (!Number.isSafeInteger(n) || n < 0)))) throw invalid();
    return { sessionId: id.sessionId, branchId: id.branchId, revision: meta?.revision, turnCount: meta?.turnCount,
      parentSessionId: meta?.parentSessionId, parentBranchId: meta?.parentSessionId ?? null,
      forkTurn: meta?.forkTurn, forkSwipeId: meta?.forkSwipeId, updatedAt: (await handle.stat()).mtime.toISOString() };
  });
}

export async function readStHistory(root, sessions, method, input) {
  const { scope } = input, row = sessions.get(scope.sessionId);
  if (!row || row.scope.workId !== scope.workId || row.scope.branchId !== scope.branchId ||
      row.history?.summary.revision !== row.session.revision) throw staleHistory();
  const head = historyHead(input, row.session.revision);
  if (method === 'historyPage' || method === 'stagePage') {
    const saved = await branchInfo(root, scope.sessionId + '.json', scope, sessions);
    if (!saved || saved.revision !== row.session.revision || String(saved.revision) !== head.revision ||
        sessions.get(scope.sessionId) !== row || saved.turnCount !== row.history.summary.turnCount) throw staleHistory();
    return historyPage(head, input, saved.turnCount, (start, end) => row.history.read(start, end, method === 'stagePage'));
  }
  const rows = [];
  for (const name of await readdir(root)) {
    if (!name.endsWith('.json') || name.startsWith('.')) continue;
    const info = await branchInfo(root, name, scope, sessions);
    if (info) rows.push(info);
  }
  if (sessions.get(scope.sessionId) !== row || String(row.session.revision) !== head.revision) throw staleHistory();
  return historyTree(head, rows);
}
