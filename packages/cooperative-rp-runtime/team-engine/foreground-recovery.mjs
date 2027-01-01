import { isDeepStrictEqual } from 'node:util';
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';

// One async context per stage, including parallel actors and tool continuations.
const stageRequests = new AsyncLocalStorage();
const cancelledRead = new WeakMap();
export function recordStageRequest(requestId) {
  stageRequests.getStore()?.push(requestId);
}

const invalid = (code, message) => Object.assign(new Error(message), { code });
const stale = () => invalid('LW_RECOVERY_STALE', '该回合已提交或输入已改变，请重新核对当前存档。');

// A parsed ruling can still fail at the authoritative ledger. This also covers saved interruptions.
function acceptedStages(row) {
  if (!row.checkingLedger && row.code !== 'ARBITER_COST_UNSETTLED') return row;
  const results = row.results.filter(([role, key]) => role === 'host' || (role === 'actor' && key.startsWith('initial:')));
  return { ...row, checkingLedger: false, stage: 'arbiter', results };
}

export function recoveryView(row) {
  if (!row) return undefined;
  row = acceptedStages(row);
  const completed = {};
  for (const [role] of row.results) completed[role] = (completed[role] ?? 0) + 1;
  return { id: row.id, turnNumber: row.turnNumber, stage: row.stage, code: row.code, completed };
}

// Only accepted stage results are reused. Rebuild all visibility, transaction and ledger projections.
export function beginForeground(store, branch, input, settings, recoveryId, onEvent, submitRequestId) {
  // Compare the persisted JSON contract, not optional JS properties set to undefined.
  settings = JSON.parse(JSON.stringify(settings));
  input = JSON.parse(JSON.stringify(input));
  const { branchId, fgRevision, uiRevision } = branch;
  const saved = store.readForeground(branch);
  const cancelled = cancelledRead.get(store);
  cancelledRead.delete(store);
  const previous = saved ?? (recoveryId == null && cancelled?.branchId === branchId && cancelled.fgRevision === fgRevision &&
    cancelled.uiRevision === uiRevision && cancelled.sourceRevision === branch.revision &&
    isDeepStrictEqual(cancelled.settings, settings) ? cancelled : undefined);
  const sameInput = previous && isDeepStrictEqual(previous.input, input);
  if (recoveryId != null && (!sameInput || recoveryId !== previous.id)) throw stale();
  if (sameInput && !isDeepStrictEqual(previous.settings, settings)) {
    throw invalid('LW_RECOVERY_CONTEXT_CHANGED', '原回合的模型、预设或指令已改变，请恢复原配置后重试，或更改输入另开一轮。');
  }
  const row = sameInput ? acceptedStages(previous) : { id: randomUUID(), branchId, fgRevision, uiRevision,
    turnNumber: branch.state.turn + 1, input, settings, results: [], stage: 'host' };
  if (row.stage === 'narrator' && row.code === 'LW_PRIVATE_SPEECH_MISSING') row.retryPrivateSpeech = true;
  delete row.failedRequestId;
  row.code = 'LW_FOREGROUND_INTERRUPTED';
  if (!store.writeForeground(row, saved?.id)) throw stale();
  const failed = new Map(), origins = [];
  function accepted(stage, actorId, source, reused) {
    origins.push({ stage, reused, originRequestId: source?.originRequestId ?? null,
      ...(actorId && { actorId, requestIds: source?.requestIds ?? [] }) });
  }
  return {
    id: row.id,
    retryPrivateSpeech: row.retryPrivateSpeech === true,
    speechDifference: row.speechDifference,
    origins: () => [...origins, { stage: 'narrator', originRequestId: submitRequestId ?? null, reused: false }],
    async run(role, key, produce, actorId) {
      const cached = row.results.find(([r, k]) => r === role && k === key);
      if (cached) {
        accepted(role, actorId, cached[3], true);
        onEvent?.({ type: 'turn.stage.reused', stage: role, originRequestId: cached[3]?.originRequestId ?? null });
        return structuredClone(cached[2]);
      }
      row.stage = role;
      try {
        const source = { originRequestId: submitRequestId ?? null, requestIds: [] };
        const result = await stageRequests.run(source.requestIds, produce);
        accepted(role, actorId, source, false);
        row.results.push([role, key, structuredClone(result), source]);
        store.writeForeground(row, row.id);
        return result;
      } catch (error) { failed.set(error, role); throw error; }
    },
    checkingLedger(value) {
      row.checkingLedger = value;
      store.writeForeground(row, row.id);
    },
    narrator(system, messages, { freshQuotes = false } = {}) {
      // Reaching delivery means the ledger was checked, even if some proposed effects
      // were explicitly withheld. A retry replays the checks, not the model calls.
      row.checkingLedger = false;
      row.stage = 'narrator';
      const prior = row.narratorPacket;
      if (messages === undefined) {
        // 仅推进阶段时没有可重放的主笔请求。
        delete row.narratorPacket;
      } else {
        // 取消、截断后的新引用只对本次组包有效，不能用旧包搭配本次的展开表。
        if (!freshQuotes && !row.retryPrivateSpeech && prior && prior.system === system && prior.revision === branch.revision) messages = prior.messages;
        row.narratorPacket = { system, messages: structuredClone(messages), revision: branch.revision };
      }
      if (!store.writeForeground(row, row.id)) throw stale();
      return messages;
    },
    fail(error, signal, requestId) {
      if (signal?.aborted || error?.name === 'AbortError' || error?.committed || error?.unknown) {
        if (!error?.committed && !error?.unknown && row.stage === 'narrator' && row.narratorPacket)
          cancelledRead.set(store, structuredClone({ ...row, sourceRevision: branch.revision }));
        store.clearForeground(branchId, row.id);
        return;
      }
      row.stage = failed.get(error) ?? row.stage;
      row.code = /^[A-Z][A-Z0-9_]{0,63}$/.test(error?.code) ? error.code : 'LW_STAGE_FAILED';
      delete row.speechDifference;
      if (row.stage === 'narrator' && row.code === 'LW_PRIVATE_SPEECH_MISSING' && error.speechDifference) {
        const { path, matchedPrefix, expectedLength, draftLength } = error.speechDifference;
        if (['content', 'aside-boundary', 'empty'].includes(path) &&
            [matchedPrefix, expectedLength, draftLength].every(n => Number.isSafeInteger(n) && n >= 0)) {
          row.speechDifference = { path, matchedPrefix, expectedLength, draftLength };
        }
      }
      if (requestId) row.failedRequestId = requestId;
      if (store.writeForeground(acceptedStages(row), row.id)) error.lwRecovery = recoveryView(row);
    },
  };
}
