import { readdir } from 'node:fs/promises';
import { isSqliteSession, readSqliteBranch, readSqliteTurns, sessionFile, sessionIdFromName } from '../agent-tavern-runtime/session-files.mjs';
import { withBoundFile, checkedPath } from './rph-0.2-real-host-files.mjs';
import { historyHead, historyPage, historyTree, staleHistory, wrongHistory } from './play-history.mjs';

async function branches(store, scope) {
  const nodes = [];
  for (const name of await readdir(store.directory)) {
    const id = sessionIdFromName(name);
    if (!id) continue;
    const row = await withBoundFile(store.directory, name, async handle => {
      const file = sessionFile(store.directory, id);
      const updatedAt = (await handle.stat()).mtime.toISOString();
      if (isSqliteSession(file)) return { ...readSqliteBranch(file), updatedAt };
      // Legacy JSON: read just the identity prefix of an unopened branch.
      const known = store.peekHistoryHead(id);
      if (known) return { ...known, updatedAt };
      const bytes = Buffer.alloc(4096);
      const { bytesRead } = await handle.read(bytes, 0, bytes.length, 0);
      const prefix = bytes.toString('utf8', 0, bytesRead);
      const end = prefix.search(/,\s*"(?:userName|userPersonaDesc|enginePreset|state|opening|turns)"\s*:/);
      if (end < 0) throw staleHistory();
      return { ...JSON.parse(prefix.slice(0, end) + '}'), updatedAt };
    });
    if (row.workspaceId !== scope.workspaceId || row.packId !== scope.workId) continue;
    if (row.sessionId !== id || typeof row.branchId !== 'string') throw wrongHistory();
    nodes.push(row);
  }
  const bySession = new Map(nodes.map(row => [row.sessionId, row.branchId]));
  for (const node of nodes) {
    node.parentBranchId ??= bySession.get(node.parentSessionId) ?? null;
  }
  return nodes;
}

// Only the displayed session gets a window. Merely listing, indexing or forking
// other saves must not retain their commands, checkpoints or story text.
export function atWindow(store, session) {
  const { sessionId, revision, opening, pendingInput } = session;
  const file = sessionFile(store.directory, sessionId);
  const commands = Map.groupBy((session.commandMessages ?? []).map(({ afterTurns, messageId, command, role, text }) =>
    ({ afterTurns, messageId, role: command === 'comment' ? 'system' : role, text })), row => row.afterTurns);
  return { sessionId, revision, opening, pendingInput, commands, fence: store.generationFence(session),
    turns: isSqliteSession(file) ? null : session.turns.map(({ id, input, text, triggerOnly }) => ({ id, input, text, triggerOnly })) };
}

export async function readAtHistory(store, session, method, input) {
  const { scope } = input, { sessionId } = scope;
  const check = () => {
    const row = store.peekHistoryHead(sessionId, method === 'historyPage' ? session?.fence : undefined);
    if (!row) throw staleHistory();
    if (row.workspaceId !== scope.workspaceId || row.packId !== scope.workId || row.branchId !== scope.branchId) throw wrongHistory();
    return { info: row, head: historyHead(input, row.revision) };
  };
  const { info, head } = check();
  if (method === 'branchTree') {
    const rows = await branches(store, scope);
    check();
    return historyTree(head, rows);
  }
  const file = await checkedPath(sessionFile(store.directory, sessionId));
  check();
  if (session?.sessionId !== sessionId || session.revision !== info.revision) throw staleHistory();
  const result = historyPage(head, input, info.turnCount, (start, end) => {
    const messages = [];
    const add = (turnNumber, messageId, role, text) => messages.push({ turnNumber, messageId, role, text });
    const commands = n => {
      for (const row of session.commands.get(n) ?? []) add(n, row.messageId, row.role, row.text);
    };
    if (start === 0) { add(0, 'opening', 'assistant', session.opening); commands(0); }
    const from = Math.max(0, start - 1);
    const turns = session.turns ? session.turns.slice(from, end - 1) : readSqliteTurns(file, from, end - 1);
    for (const [i, turn] of turns.entries()) {
      const n = from + i + 1;
      if (!turn.triggerOnly) add(n, 'user-' + turn.id, 'user', turn.input);
      add(n, turn.id, 'assistant', turn.text);
      commands(n);
    }
    if (end > info.turnCount && session.pendingInput)
      add(info.turnCount, 'user-' + session.pendingInput.turnId, 'user', session.pendingInput.text);
    return messages;
  });
  check();
  return result;
}
