import { isDeepStrictEqual } from 'node:util';
import { fields, hostError } from './batch1-02-host-support.mjs';

export const staleHistory = () => hostError('REVISION_STALE', '历史快照已变化，请重新读档');
export const wrongHistory = () => hostError('PLAY_SCOPE_INVALID', '历史不属于当前档、开局或分支');

export async function historyRequest(method, input, scopeFor, service, historyIds) {
  const page = method === 'historyPage';
  const changes = method === 'turnStateChanges';
  fields(input, ['scope', 'bindingId', 'expectedRevision', 'openingId', 'branchId',
    ...(page ? ['beforeTurn', 'afterTurn', 'limit'] : []), ...(changes ? ['cardRevision', 'messageId'] : [])]);
  const scope = scopeFor(input.bindingId);
  if (!isDeepStrictEqual(scope, input.scope)) throw wrongHistory();
  if (!historyIds.includes(scope.runtimeId)) throw hostError('PLAY_OPERATION_UNSUPPORTED', '当前底座未接入历史窗口');
  const lw = scope.runtimeId === 'cooperative-rp-runtime';
  const lwn = lw && service.readLwnHistory;
  if (lw && !lwn ? !input.branchId || !input.openingId : input.branchId !== undefined || input.openingId !== undefined) throw wrongHistory();
  if (typeof input.expectedRevision !== 'string' || !input.expectedRevision) throw staleHistory();
  if (changes) {
    if (typeof input.cardRevision !== 'string' || !input.cardRevision) throw staleHistory();
    if (typeof input.messageId !== 'string' || !input.messageId) throw wrongHistory();
  }
  const { bindingId, ...query } = input;
  const value = lwn ? await service.readLwnHistory(method, query) : await service.readHistory(method, input);
  if (!isDeepStrictEqual(scope, scopeFor(bindingId))) throw wrongHistory();
  return value;
}

export function historyHead({ scope, expectedRevision, openingId = null, branchId = scope.branchId }, revision) {
  if (String(revision) !== expectedRevision) throw staleHistory();
  const { runtimeId, workId, sessionId } = scope;
  return { runtimeId, workId, sessionId, openingId, branchId, revision: expectedRevision };
}

export function historyTree(head, rows) {
  const branches = rows.map(row => {
    const { sessionId = head.sessionId, branchId, parentBranchId = null, forkTurn = null,
      forkSwipeId = null, turnCount = null, revision, updatedAt } = row;
    if (typeof sessionId !== 'string' || typeof branchId !== 'string' || typeof updatedAt !== 'string' ||
        [row.parentSessionId, parentBranchId].some(id => id != null && typeof id !== 'string') ||
        [forkTurn, forkSwipeId, turnCount].some(n => n != null && (!Number.isSafeInteger(n) || n < 0)) ||
        revision != null && !Number.isSafeInteger(revision) && typeof revision !== 'string') throw staleHistory();
    const active = sessionId === head.sessionId && branchId === head.branchId;
    return { sessionId, openingId: head.openingId, branchId, parentBranchId,
      parentSessionId: row.parentSessionId ?? (parentBranchId && head.runtimeId === 'cooperative-rp-runtime' ? sessionId : null),
      forkTurn, forkSwipeId, turnCount, revision: revision == null ? null : String(revision), active, updatedAt };
  });
  const current = branches.filter(row => row.active);
  if (current.length !== 1 || current[0].revision !== head.revision) throw staleHistory();
  return { ...head, branches };
}

// Endpoints are exclusive; the saved opening occupies slot 0, not a generated turn.
export function historyPage(head, { beforeTurn, afterTurn, limit = 30 }, totalTurns, read) {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100 ||
      beforeTurn !== undefined && afterTurn !== undefined ||
      beforeTurn !== undefined && (!Number.isSafeInteger(beforeTurn) || beforeTurn < 0 || beforeTurn > totalTurns + 1) ||
      afterTurn !== undefined && (!Number.isSafeInteger(afterTurn) || afterTurn < -1 || afterTurn > totalTurns))
    throw hostError('HISTORY_RANGE_INVALID', '请使用一个有效轮次游标，页长为 1 至 100');
  const end = afterTurn === undefined ? beforeTurn ?? totalTurns + 1 : Math.min(totalTurns + 1, afterTurn + 1 + limit);
  const start = afterTurn === undefined ? Math.max(0, end - limit) : afterTurn + 1;
  const messages = start < end ? read(start, end) : [];
  return { ...head, totalTurns, firstTurn: start < end ? start : null, lastTurn: start < end ? end - 1 : null,
    hasMoreBefore: start > 0, hasMoreAfter: end <= totalTurns, messages };
}
