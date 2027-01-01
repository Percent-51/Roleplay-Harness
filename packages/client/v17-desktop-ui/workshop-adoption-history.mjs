import {
  clearPendingOperation, createOperationId, isUncertainReceiptError, loadPendingOperation, savePendingOperation
} from '../runtime-shell/operation-receipts.mjs';

const kind = 'adoptCardCreate';
const updateKind = 'adoptCardUpdate';
export const adoptionId = row => row.mode === 'update' ? row.updateOperationId : row.operationId;
export const canUpdateOriginalWork = card => Boolean(
  card && !card.projectId && !card.draftOnly && runtimes.has(card.runtimeId) && hasId(card.workId)
);
const outstanding = row => row.state === 'unknown' || row.state === 'not-found';
const runtimes = new Set(['sillytavern', 'agent-tavern']);
const hasId = value => typeof value === 'string' && Boolean(value.trim());
const validRevision = value => Number.isSafeInteger(value) && value >= 0;
const isIndexList = value => Array.isArray(value) && value.every(item => Number.isSafeInteger(item) && item >= 0);
const sameIndexList = (left, right) => Array.isArray(left) && Array.isArray(right) &&
  left.length === right.length && left.every((item, i) => item === right[i]);
const isValidAtAuthorState = value => Boolean(value && value.enabled === true && hasId(value.protocol) &&
  isIndexList(value.openingIndices) && isIndexList(value.groupOpeningIndices));
function normalizeExpectedAuthorState(scope) {
  if (scope === undefined || scope === null) return null;
  if (!scope || typeof scope !== 'object' || !hasId(scope.protocol) ||
      !isIndexList(scope.openingIndices) || !isIndexList(scope.groupOpeningIndices)) {
    throw receiptError();
  }
  return {
    protocol: scope.protocol,
    openingIndices: [...scope.openingIndices],
    groupOpeningIndices: [...scope.groupOpeningIndices],
  };
}
function matchesExpectedAuthorState(actual, expected) {
  if (!isValidAtAuthorState(actual)) return false;
  if (!expected) return true;
  return actual.protocol === expected.protocol &&
    sameIndexList(actual.openingIndices, expected.openingIndices) &&
    sameIndexList(actual.groupOpeningIndices, expected.groupOpeningIndices);
}
const status = {
  completed: '已另建', unknown: '尚未确认，请先核对',
  'not-found': '暂未查到，原请求仍可能到达', failed: '本次未执行，请检查草稿后再另建'
};

export function adoptionStatus(state, mode = 'create') {
  if (mode === 'update' && state === 'completed') return '已更新原作（仅影响新档）';
  if (mode === 'update' && state === 'failed') return '未更新，请重新核对草稿和正式版本';
  return Object.hasOwn(status, state) ? status[state] : '尚未确认';
}

function sourceOf(card) {
  return card.projectId ? { kind: 'project', projectId: card.projectId }
    : { kind: 'working-copy', runtimeId: card.runtimeId, workId: card.workId };
}

function keyOf(card, mode = 'create') {
  if (mode === 'update') return `ws:adoptUpdate:${card.runtimeId}:${card.workId}`;
  return card.projectId ? `ws:adoptCreate:project:${card.projectId}` : `ws:adoptCreate:${card.runtimeId}:${card.workId}`;
}

function sameSource(card, source) {
  return card.projectId ? source?.kind === 'project' && source.projectId === card.projectId
    : source?.kind === 'working-copy' && source.runtimeId === card.runtimeId && source.workId === card.workId;
}

// The journal binds these fields, in particular the original order of rule groups.
// Never keep a card, an approval header or a replacement revision from the editor.
function requestOf(card, row) {
  const { operationId, updateOperationId, expectedRevision, targetRuntimeId, expectedSourceRevision, atRules } = row;
  if (row.mode === 'update') {
    const st = targetRuntimeId === 'sillytavern';
    if (!canUpdateOriginalWork(card) || targetRuntimeId !== card.runtimeId ||
        !hasId(updateOperationId) || operationId !== undefined || atRules !== undefined || !validRevision(expectedRevision) ||
        (st ? !expectedRevision || !validRevision(expectedSourceRevision) : !hasId(expectedSourceRevision))) throw receiptError();
    return { updateOperationId, mode: 'update', source: sourceOf(card), targetRuntimeId, expectedRevision, expectedSourceRevision };
  }
  if (updateOperationId !== undefined || (row.mode !== undefined && row.mode !== 'create')) throw receiptError();
  if (!hasId(operationId) || !validRevision(expectedRevision) || !runtimes.has(targetRuntimeId) ||
      (expectedSourceRevision !== undefined && !(validRevision(expectedSourceRevision) || hasId(expectedSourceRevision))) ||
      (atRules !== undefined && (!hasId(atRules?.proposalId) || !Array.isArray(atRules.groups) || !atRules.groups.every(hasId)))) {
    throw new Error('另建记录不完整，请核对原操作号。');
  }
  return { operationId, source: sourceOf(card), targetRuntimeId, expectedRevision, mode: 'create',
    ...(expectedSourceRevision !== undefined && { expectedSourceRevision }),
    ...(atRules && { atRules: { groups: [...atRules.groups], proposalId: atRules.proposalId } }) };
}

function receiptError() {
  return Object.assign(new Error('未取得匹配的采用回执，请核对原操作号。'), { code: 'WORKSHOP_ADOPTION_RECEIPT', unknown: true });
}

function completedRow(request, receipt, expectedAuthorState = null) {
  const { operationId, expectedRevision, targetRuntimeId, atRules } = request;
  if (request.mode === 'update') {
    const st = targetRuntimeId === 'sillytavern';
    if (receipt?.updateOperationId !== request.updateOperationId || receipt.operationId !== undefined ||
        receipt.state !== 'completed' || receipt.status !== 'committed' || receipt.mode !== 'update' || receipt.created !== false ||
        receipt.workId !== request.source.workId || receipt.runtimeId !== targetRuntimeId || !hasId(receipt.version) ||
        (st ? receipt.draftRevision !== expectedRevision || receipt.revision !== request.expectedSourceRevision + 1
          : receipt.sourceRevision !== expectedRevision || !hasId(receipt.revision))) throw receiptError();
    return { ...request, state: 'completed', workId: receipt.workId };
  }
  const hasAuthorState = Boolean(atRules?.groups?.includes('authorState'));
  if (receipt?.operationId !== operationId || receipt.updateOperationId !== undefined || receipt.state !== 'completed' || receipt.status !== 'committed' ||
      receipt.mode !== 'create' || !hasId(receipt.workId) || receipt.sourceRevision !== expectedRevision ||
      receipt.runtimeId !== targetRuntimeId || (atRules && (!Array.isArray(receipt.ruleGroups) ||
        receipt.ruleGroups.length !== atRules.groups.length || !atRules.groups.every((group, i) => receipt.ruleGroups[i] === group))) ||
      (hasAuthorState && !matchesExpectedAuthorState(receipt.atAuthorState, expectedAuthorState))) {
    throw receiptError();
  }
  return { ...request, state: 'completed', workId: receipt.workId,
    ...(hasId(receipt.title) && { title: receipt.title }),
    ...(hasId(receipt.version) && { version: receipt.version }),
    ...(hasAuthorState && { atAuthorState: structuredClone(receipt.atAuthorState) }) };
}

export function createWorkshopAdoptionHistory(api, { storage, onUnavailable } = {}) {
  const cache = new Map();
  const expectedAuthorStateById = new Map();
  function entry(card) {
    const key = keyOf(card);
    if (!cache.has(key)) cache.set(key, { records: [], reads: 0, error: '' });
    return cache.get(key);
  }

  // Keep the creation key and its older single-operation shape. An update has a separate
  // slot: consent to create another work can never replace a pending publication.
  function pending(card, mode) {
    if (!mode) return [...pending(card, 'create'), ...pending(card, 'update')];
    const update = mode === 'update';
    if (update && (card.projectId || card.draftOnly)) return [];
    const key = keyOf(card, mode);
    const saved = loadPendingOperation(key, { storage });
    if (saved?.kind !== (update ? updateKind : kind) || !sameSource(card, saved.meta?.source)) return [];
    const head = { ...saved.meta, [update ? 'updateOperationId' : 'operationId']: saved.operationId };
    const earlier = Array.isArray(saved.meta.earlier) ? saved.meta.earlier : [];
    try {
      return [head, ...earlier].filter(item => sameSource(card, item?.source)).map(item => {
        if ((item.mode ?? 'create') !== mode) throw receiptError();
        const { expectedAuthorState, ...cleanItem } = item;
        const req = requestOf(card, cleanItem);
        if (!update && expectedAuthorState !== undefined && !expectedAuthorStateById.has(req.operationId)) {
          const normalized = normalizeExpectedAuthorState(expectedAuthorState);
          if (normalized) expectedAuthorStateById.set(req.operationId, normalized);
        }
        return req;
      });
    } catch {
      entry(card).clueError = '本机保存的采用编号或原参数不完整，请先核对作品库。';
      return [];
    }
  }

  function store(card, mode, requests, removed) {
    const update = mode === 'update';
    const key = keyOf(card, mode);
    if (!requests.length) return clearPendingOperation(key, removed, { storage });
    const withScope = req => {
      const scope = !update ? expectedAuthorStateById.get(adoptionId(req)) : undefined;
      return scope ? { ...req, expectedAuthorState: structuredClone(scope) } : req;
    };
    const [latest, ...earlier] = requests.map(withScope);
    const operationId = adoptionId(latest);
    const { operationId: createId, updateOperationId, ...meta } = latest;
    savePendingOperation(key, { operationId, kind: update ? updateKind : kind, scope: meta.source, meta: { ...meta, earlier } }, { storage });
    if (loadPendingOperation(key, { storage })?.operationId !== operationId) {
      onUnavailable?.();
    }
  }

  function forget(card, id) {
    const mode = pending(card).find(item => adoptionId(item) === id)?.mode;
    if (mode) store(card, mode, pending(card, mode).filter(item => adoptionId(item) !== id), id);
  }

  function rows(card) {
    const { records } = entry(card);
    const recorded = new Set(records.map(adoptionId));
    return [...pending(card).filter(req => !recorded.has(adoptionId(req))).map(req => ({ ...req, state: 'unknown' })), ...records];
  }

  function put(card, row) {
    const current = entry(card);
    current.reads++;
    current.consent = null;
    current.records = [row, ...current.records.filter(old => adoptionId(old) !== adoptionId(row))];
    const isAuthorStateFailure = row.mode !== 'update' && row.state === 'failed' &&
      (row.atRules?.groups?.includes('authorState') || expectedAuthorStateById.has(adoptionId(row)));
    if (row.state === 'completed' || isAuthorStateFailure || row.mode === 'update' && row.state === 'failed') {
      forget(card, adoptionId(row));
      expectedAuthorStateById.delete(adoptionId(row));
    }
  }

  const needsFullAuthorStateCheck = (row, id) =>
    Boolean(row && row.mode !== 'update' && (row.atRules?.groups?.includes('authorState') || expectedAuthorStateById.has(id)));

  async function refresh(card) {
    const current = entry(card);
    if (!card.projectId && (!runtimes.has(card.runtimeId) || !hasId(card.workId))) return;
    const sequence = ++current.reads;
    const lookup = card.projectId ? { projectId: card.projectId } : { source: sourceOf(card) };
    try {
      const list = await api.workshop('listCardAdoptions', lookup);
      if (sequence !== current.reads) return;
      if (!Array.isArray(list)) throw receiptError();
      const byId = new Map(pending(card).map(row => [adoptionId(row), row]));
      const ids = new Set();
      const deferredAuthorStateIds = new Set();
      for (const row of list) {
        if (!row || !card.projectId && !['create', 'update'].includes(row.mode)) throw receiptError();
        const request = requestOf(card, row), id = adoptionId(row), local = byId.get(id);
        if (ids.has(id) || !Object.hasOwn(status, row.state) || (row.state === 'completed' ? !hasId(row.workId) ||
            (row.mode === 'update' && row.workId !== card.workId) : row.workId !== undefined) ||
            (local && JSON.stringify(local) !== JSON.stringify(request))) throw receiptError();
        ids.add(id);
        if (local && needsFullAuthorStateCheck(local, id)) deferredAuthorStateIds.add(id);
      }
      const acceptedList = list.filter(row => !deferredAuthorStateIds.has(adoptionId(row)));
      const acceptedIds = new Set(acceptedList.map(adoptionId));
      current.records = [...current.records.filter(row => outstanding(row) && !acceptedIds.has(adoptionId(row))), ...acceptedList];
      current.error = '';
      for (const row of acceptedList) {
        if (byId.has(adoptionId(row)) && (row.state === 'completed' || row.mode === 'update' && row.state === 'failed'))
          forget(card, adoptionId(row));
      }
    } catch (error) {
      if (sequence !== current.reads) return;
      current.records = current.records.filter(row => row.state !== 'completed');
      current.error = error.message || '暂时无法读取采用记录';
    }
  }

  const outcome = (card, id) => rows(card).find(item => adoptionId(item) === id);
  function find(card, id) {
    const row = outcome(card, id);
    if (!row) throw new Error('记录已变化，请重新打开采用记录。');
    return row;
  }

  async function check(card, id) {
    const row = find(card, id);
    const request = requestOf(card, pending(card).find(item => adoptionId(item) === id) || row);
    const receipt = await api.workshop('readCardAdoption', request);
    if (!receipt || !Object.hasOwn(status, receipt.state) || (request.mode === 'update'
      ? receipt.updateOperationId !== id || receipt.operationId !== undefined
      : receipt.operationId !== id || receipt.updateOperationId !== undefined)) throw receiptError();
    const result = receipt.state === 'completed'
      ? completedRow(request, receipt, expectedAuthorStateById.get(id) ?? null)
      : { ...request, state: receipt.state };
    put(card, result);
    return result;
  }

  function unresolved(card) {
    return rows(card).filter(item => item.mode !== 'update' && outstanding(item)).map(adoptionId);
  }

  function updatePending(card) {
    return rows(card).some(item => item.mode === 'update' && outstanding(item));
  }

  // A completed operation identifies a publication, not the current draft or
  // the latest official version. Only the host can rebase a saved AT copy.
  async function verifyUpdate(card, draft, { current, review = draft, expectedRevision = draft.revision }) {
    if (!canUpdateOriginalWork(card) || review.checkingUpdate || !current()) return;
    const { runtimeId, workId } = card, st = runtimeId === 'sillytavern';
    const { card: editor, revision, sourceRevision, editSequence } = draft;
    review.checkingUpdate = true;
    review.updateError = null;
    if (st) review.stHead = null;
    try {
      const [saved, head] = await Promise.all([
        api.workshop('workshopCardRead', { scope: { runtimeId, workId } }),
        st ? api.workshop('readStDefinitionHead', { workId }) : null
      ]);
      if (!current()) return;
      if (draft.dirty || draft.card !== editor || draft.revision !== revision || draft.editSequence !== editSequence ||
          draft.sourceRevision !== sourceRevision || !saved?.card || saved.revision !== expectedRevision)
        throw new Error('草稿有变化，请先保存编辑或重新打开草稿。');
      if (st) {
        if (head?.workId !== workId || !validRevision(head.revision)) throw new Error('无法确认当前作品的正式版本。');
        review.stHead = head;
      } else if (saved.sourceChanged) {
        draft.sourceChanged = true;
      } else {
        if (!hasId(saved.sourceRevision) || !hasId(saved.card.version)) throw new Error('未取得当前作品的正式版本。');
        if (revision === 0 && saved.sourceRevision !== sourceRevision) throw new Error('原作已改变，请重新打开草稿再核对。');
        draft.sourceChanged = false;
        draft.sourceRevision = saved.sourceRevision;
        draft.card.version = saved.card.version;
        if (draft.baselineCard) draft.baselineCard.version = saved.card.version;
      }
    } catch (error) {
      if (current()) review.updateError = error.message || '暂时无法核对当前版本。';
    } finally {
      review.checkingUpdate = false;
    }
  }

  function allowAnother(card, revision) {
    entry(card).consent = { revision, ids: unresolved(card) };
  }

  function allowed(card, revision) {
    const consent = entry(card).consent;
    return Boolean(consent && consent.revision === revision && unresolved(card).every(id => consent.ids.includes(id)));
  }

  async function create(card, input, headers, options = {}) {
    if (!sameSource(card, input.source) || input.mode !== 'create') throw receiptError();
    if (unresolved(card).length && !allowed(card, input.expectedRevision)) {
      throw Object.assign(new Error('上次另建尚未确认。请先核对，或在采用记录中确认要另建另一份。'), { code: 'WORKSHOP_CREATION_PENDING' });
    }
    const operationId = hasId(input.operationId) ? input.operationId : createOperationId('wsado');
    const request = requestOf(card, { ...input, operationId });
    const expectedAuthorState = normalizeExpectedAuthorState(options?.expectedAuthorState);
    if (expectedAuthorState) expectedAuthorStateById.set(operationId, expectedAuthorState);
    return submit(card, request, headers);
  }

  async function update(card, input, headers) {
    if (!sameSource(card, input.source) || input.mode !== 'update') throw receiptError();
    if (updatePending(card)) throw Object.assign(new Error('上一次更新结果未确认，请先核对更新状态。'), { code: 'WORKSHOP_UPDATE_PENDING' });
    return submit(card, requestOf(card, { ...input, updateOperationId: createOperationId('wsupd') }), headers);
  }

  async function submit(card, request, headers) {
    const earlier = pending(card, request.mode);
    if (entry(card).clueError) throw new Error(entry(card).clueError);
    store(card, request.mode, [request, ...earlier]);
    put(card, { ...request, state: 'unknown' });
    try {
      const receipt = await api.workshop('adoptCard', request, headers);
      put(card, completedRow(request, receipt, expectedAuthorStateById.get(adoptionId(request)) ?? null));
      return receipt;
    } catch (error) {
      const id = adoptionId(request);
      if (isUncertainReceiptError(error) || error?.code === 'WORKSHOP_ADOPTION_RECEIPT' || error?.committed) {
        throw Object.assign(new Error(error.message, { cause: error }), { code: error.code, unknown: true, adoptionId: id });
      }
      forget(card, id);
      entry(card).records = entry(card).records.filter(row => adoptionId(row) !== id);
      throw error;
    }
  }

  async function listSaves(card, id) {
    const row = find(card, id);
    if (row.state !== 'completed' || !row.workId) throw receiptError();
    const sessions = await api.library.listSessions(row.targetRuntimeId, row.workId);
    if (!Array.isArray(sessions) || sessions.some(s => !hasId(s.sessionId) || s.runtimeId !== row.targetRuntimeId || s.workId !== row.workId)) {
      throw new Error('无法确认存档所属作品，请重新读取。');
    }
    return { workId: row.workId, runtimeId: row.targetRuntimeId, sessions };
  }

  function selectedSave(card, id, list, sessionId) {
    const row = find(card, id);
    if (!list || row.state !== 'completed' || row.workId !== list.workId || row.targetRuntimeId !== list.runtimeId ||
        !list.sessions?.some(s => s.sessionId === sessionId && s.canResume !== false)) {
      throw new Error('请重新读取并选择可继续的存档。');
    }
    return { runtimeId: row.targetRuntimeId, workId: row.workId, sessionId };
  }

  return { refresh, rows, error: card => entry(card).error || entry(card).clueError,
    unresolved, allowAnother, allowed, create, update, updatePending, verifyUpdate, outcome, check, listSaves, selectedSave };
}
