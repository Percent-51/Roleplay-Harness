import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { authorJournal, revisionOf } from './author-operation-journal.mjs';
import { fields, hostError, required } from './batch1-02-host-support.mjs';

const updateMethod = 'updateCard';
function updateRequest(input) {
  fields(input, ['updateOperationId', 'mode', 'source', 'targetRuntimeId', 'expectedRevision', 'expectedSourceRevision']);
  const { mode, source, targetRuntimeId, expectedRevision, expectedSourceRevision } = input;
  fields(source, ['kind', 'runtimeId', 'workId']);
  const { kind, runtimeId, workId } = source;
  if (mode !== 'update' || kind !== 'working-copy' || runtimeId !== targetRuntimeId ||
      !['sillytavern', 'agent-tavern'].includes(runtimeId))
    throw hostError('WORKSHOP_ADOPTION_MODE', '更新操作号仅适用于同引擎工作副本的原作');
  required(workId, 'workId');
  const st = runtimeId === 'sillytavern';
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < (st ? 1 : 0))
    throw hostError('WORKSHOP_COPY_STALE', '请核对草稿修订');
  if (st ? !Number.isSafeInteger(expectedSourceRevision) || expectedSourceRevision < 0
    : typeof expectedSourceRevision !== 'string' || !expectedSourceRevision.trim())
    throw hostError('NATIVE_EDIT_CONFLICT', '请核对正式版本');
  return { mode, source: { kind, runtimeId, workId }, targetRuntimeId, expectedRevision, expectedSourceRevision };
}

function checkUpdateReceipt(request, result) {
  const { source: { workId, runtimeId }, expectedRevision, expectedSourceRevision } = request;
  const st = runtimeId === 'sillytavern';
  if (result?.status !== 'committed' || result.mode !== 'update' || result.created !== false ||
      result.runtimeId !== runtimeId || result.workId !== workId || typeof result.version !== 'string' || !result.version ||
      (st ? result.draftRevision !== expectedRevision || result.revision !== expectedSourceRevision + 1
        : result.sourceRevision !== expectedRevision || typeof result.revision !== 'string' || !result.revision))
    throw Object.assign(hostError('WORKSHOP_ADOPTION_RECEIPT', '无法核对本次更新，请保留原操作号'), { unknown: true });
}

// Bind only the validated request, in a stable order. Never journal a card or an approval header.
function requestOf({ operationId, source, targetRuntimeId, expectedRevision, expectedSourceRevision, atRules }) {
  const { kind, projectId, runtimeId, workId } = source;
  return { operationId, source: kind === 'project' ? { kind, projectId } : { kind, runtimeId, workId },
    mode: 'create', targetRuntimeId, expectedRevision, expectedSourceRevision,
    atRules: atRules && { groups: atRules.groups, proposalId: atRules.proposalId } };
}

export function workshopCreationOperations({ persistenceRoot, workspaceId, importer, agentCardLibrary, requireListedWork }) {
  const root = join(persistenceRoot, 'workshop', 'creations', Buffer.from(workspaceId).toString('hex'));
  const method = 'adoptCard';
  const journal = authorJournal(root, async intent => {
    // Only creations have a library registration tied to this exact operation.
    if (intent.method !== method) return;
    // The process may have exited after the library commit but before the receipt was saved.
    const { operationId, runtimeId, workId, expectedRevision, nativeAt, ruleGroups } = intent;
    const at = runtimeId === 'agent-tavern';
    const registered = at && agentCardLibrary.readCreationReceipt(intent);
    if (at && !registered) return;
    const original = nativeAt ? registered : await importer.readCreationReceipt(intent);
    if (!original) return;
    await requireListedWork({ runtimeId, workId });
    return { ...original, operationId, state: 'completed', mode: 'create', created: false,
      sourceRevision: expectedRevision, version: at ? registered.version : '1', revision: at ? registered.revision : 'draft-0',
      ...(ruleGroups && { ruleGroups }) };
  });
  const recovered = result => result.state === 'completed' ? { ...result, created: false } : result;
  return {
    async update(action, input, adoptCard, authorize) {
      const request = updateRequest(input);
      const { source, expectedRevision } = request;
      const operationId = input.updateOperationId;
      const binding = { operationId, ...request };
      authorize(source);
      await requireListedWork(source);
      const result = action === 'readCardAdoption'
        ? await journal.read(operationId, { method: updateMethod, input: binding })
        : await journal.run(updateMethod, binding, async () => ({
          target: { runtimeId: source.runtimeId, workId: source.workId, expectedRevision,
            expectedSourceRevision: request.expectedSourceRevision },
          async write() {
            try {
              authorize(source);
              await requireListedWork(source);
            } catch (error) { throw Object.assign(error, { beforeWrite: true }); }
            let receipt;
            try { receipt = await adoptCard(request); }
            catch (error) {
              // These checks precede publication in both native writers. Never infer
              // a rollback from an I/O exception or a missing downstream receipt.
              if (!error.unknown && !error.committed && ['NATIVE_EDIT_CONFLICT', 'WORKSHOP_COPY_STALE',
                'WORKSHOP_EDIT_PENDING', 'AGENT_BUSY', 'TURN_BUSY'].includes(error.code)) error.beforeWrite = true;
              throw error;
            }
            checkUpdateReceipt(request, receipt);
            if (source.runtimeId === 'agent-tavern') {
              // AT can accept an unchanged pack without incrementing its opaque revision.
              const current = agentCardLibrary.readWork(source.workId);
              if (current.revision !== receipt.revision || current.pack.version !== receipt.version)
                throw hostError('WORKSHOP_ADOPTION_RECEIPT', '更新回执与正式版本不符，请保留原操作号');
            }
            return receipt;
          },
        }));
      authorize(source);
      if (result.operationId !== operationId)
        throw Object.assign(hostError('WORKSHOP_ADOPTION_RECEIPT', '更新操作号与回执不符'), { unknown: true });
      if (result.state === 'completed') checkUpdateReceipt(request, result);
      const { operationId: updateOperationId, ...receipt } = result;
      return { ...receipt, updateOperationId };
    },
    async listWorkingCopy(source) {
      const rows = [];
      for await (const { binding, intent, receipt } of journal.records()) {
        const update = intent.method === updateMethod;
        // An old update lacks the original publication revision. An old creation
        // identifies only its target, not the working copy it came from.
        if (update ? intent.expectedSourceRevision === undefined : intent.method !== method) continue;
        const origin = update ? intent : intent.copy;
        if (origin?.runtimeId !== source.runtimeId || origin.workId !== source.workId) continue;
        const { operationId, runtimeId: targetRuntimeId, expectedRevision, expectedSourceRevision, workId } = intent;
        const row = { mode: update ? 'update' : 'create', targetRuntimeId, expectedRevision,
          ...(expectedSourceRevision !== undefined && { expectedSourceRevision }) };
        if (update) row.updateOperationId = operationId;
        else {
          row.operationId = operationId;
          if (intent.ruleGroups) row.atRules = { groups: intent.ruleGroups, proposalId: intent.ruleProposalId };
        }
        const request = update ? updateRequest({ ...row, source }) : requestOf({ ...row, source });
        const actual = update ? { operationId, ...request } : request;
        if (binding !== revisionOf([intent.method, actual]) ||
            (receipt && (receipt.operationId !== operationId || !['failed', 'completed'].includes(receipt.state))))
          throw hostError('WORKSHOP_ADOPTION_RECEIPT', '采用记录与来源不一致，请核对原操作号');
        if (receipt?.state === 'completed') {
          if (update) checkUpdateReceipt(request, receipt);
          else if (receipt.mode !== 'create' || receipt.status !== 'committed' || receipt.workId !== workId ||
              receipt.runtimeId !== targetRuntimeId || receipt.sourceRevision !== expectedRevision)
            throw hostError('WORKSHOP_ADOPTION_RECEIPT', '作品与另建回执不一致，请核对原操作号');
          row.workId = workId;
        }
        rows.push({ ...row, state: receipt?.state ?? 'unknown' });
      }
      return rows.sort((a, b) => b.expectedRevision - a.expectedRevision ||
        (a.operationId ?? a.updateOperationId).localeCompare(b.operationId ?? b.updateOperationId));
    },
    async listProject(projectId) {
      const rows = [];
      for await (const { binding, intent, receipt } of journal.records()) {
        if (intent.method === updateMethod) continue;
        if (intent.projectId !== undefined && intent.projectId !== projectId) continue;
        const { operationId, runtimeId: targetRuntimeId, expectedRevision, workId } = intent;
        const row = { operationId, targetRuntimeId, expectedRevision };
        // Older journals only stored the request binding. Project creations cannot
        // carry an approval or source revision, so this reconstructs the exact request.
        const original = requestOf({ ...row, source: { kind: 'project', projectId } });
        const matches = intent.method === method && binding === revisionOf([method, original]);
        if (!matches && intent.projectId === undefined) continue;
        if (!matches || (receipt && (receipt.operationId !== operationId || !['failed', 'completed'].includes(receipt.state))))
          throw hostError('WORKSHOP_ADOPTION_RECEIPT', '项目与另建记录不一致，请核对原操作号');
        if (receipt?.state === 'completed') {
          if (receipt.mode !== 'create' || receipt.status !== 'committed' || receipt.workId !== workId ||
              receipt.runtimeId !== targetRuntimeId || receipt.sourceRevision !== expectedRevision)
            throw hostError('WORKSHOP_ADOPTION_RECEIPT', '作品与另建回执不一致，请核对原操作号');
          row.workId = workId;
        }
        rows.push({ ...row, state: receipt?.state ?? 'unknown' });
      }
      return rows.sort((a, b) => b.expectedRevision - a.expectedRevision || a.operationId.localeCompare(b.operationId));
    },
    async read(binding) {
      return recovered(await journal.read(binding.operationId, { method, input: requestOf(binding) }));
    },
    async run(binding, prepare) {
      const input = requestOf(binding);
      let created = false;
      const result = await journal.run(method, input, async () => {
        const execute = await prepare();
        const { operationId, source, targetRuntimeId: runtimeId, expectedRevision, atRules } = input;
        const importId = randomUUID();
        const workId = runtimeId === 'sillytavern' ? 'import-' + importId + '.png' : importId;
        return { target: { runtimeId, workId, importId, expectedRevision, nativeAt: source.runtimeId === 'agent-tavern',
          ...(source.kind === 'project' ? { projectId: source.projectId } : {
            copy: { runtimeId: source.runtimeId, workId: source.workId },
            ...(input.expectedSourceRevision !== undefined && { expectedSourceRevision: input.expectedSourceRevision }) }),
          ...(atRules && { ruleGroups: atRules.groups, ruleProposalId: atRules.proposalId }) },
          async write() {
            const receipt = await execute({ operationId, importId });
            if (receipt?.status !== 'committed' || receipt.mode !== 'create' || receipt.created !== true ||
                receipt.runtimeId !== runtimeId || receipt.workId !== workId || receipt.sourceRevision !== expectedRevision)
              throw hostError('WORKSHOP_ADOPTION_RECEIPT', '未能核对本次另建结果，请按原操作号查询');
            created = true;
            return receipt;
          } };
      });
      return created ? result : recovered(result);
    },
  };
}
