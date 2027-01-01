import { sessionFile, readSessionHeader } from '../agent-tavern-runtime/session-files.mjs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { createSessionStore } from '../agent-tavern-runtime/store.mjs';
import { fenceOf } from '../agent-tavern-runtime/protocol.mjs';
import { createCardWorkingCopy02 } from './rph-0.2-card-working-copy.mjs';
import { workshopEditDiff } from './workshop-edit-card-policy.mjs';
import { fields, hostError } from './batch1-02-host-support.mjs';
import { leaf } from './rph-0.2-real-host-files.mjs';

export const SAVE_CARD_SYNC_METHODS = Object.freeze({ saveCardSyncPreview: 'preview', saveCardSyncApply: 'sync',
  saveCardSyncRead: 'read', saveCardSyncUndo: 'undo' });

/** The original work/version library and session writer remain the two authorities. */
export function createSaveCardSyncService({ persistenceRoot, workspaceId, library, play, assertAccess,
  workingCopyFactory = createCardWorkingCopy02 }) {
  const validateScope = scope => {
    fields(scope, ['workspaceId', 'runtimeId', 'workId', 'sessionId', 'branchId']);
    if (scope.workspaceId !== workspaceId || scope.runtimeId !== 'agent-tavern')
      throw hostError('PLAY_SCOPE_INVALID', '同步只支持本工作区的 Agent-Tavern 存档');
  };
  const currentFor = scope => {
    const work = library.readWork(scope.workId);
    const saved = readSessionHeader(sessionFile(work.directory, leaf(scope.sessionId)));
    if (!isDeepStrictEqual(scope, { workspaceId: saved.workspaceId, runtimeId: 'agent-tavern', workId: saved.packId,
      sessionId: saved.sessionId, branchId: saved.branchId })) throw hostError('PLAY_SCOPE_INVALID', '同步范围与原存档不一致');
    const pack = [work.pack, ...work.history].find(row => row.version === saved.packVersion);
    if (!pack) throw hostError('PLAY_WORK_VERSION_MISSING', '本局的卡版本未保留');
    const store = createSessionStore({ directory: work.directory, pack });
    return { work, pack, store, saved: store.read(scope.sessionId) };
  };
  const copyScope = scope => ({ runtimeId: 'agent-tavern', workId: `${scope.workId}--${scope.sessionId}` });
  const copiesFor = syncId => workingCopyFactory({ persistenceRoot, storageDirectory: join('save-card-sync', leaf(syncId)) });
  const check = async (scope, { allowBusy = false } = {}) => {
    assertAccess('save-card-sync', scope);
    validateScope(scope);
    const snapshot = await play.playRead({ runtimeId: scope.runtimeId, workId: scope.workId, sessionId: scope.sessionId });
    if (!isDeepStrictEqual(snapshot.memoryScope, scope)) throw hostError('PLAY_SCOPE_INVALID', '同步不属于当前存档分支');
    if (!allowBusy && snapshot.generation?.state === 'running') throw hostError('TURN_BUSY', '请等当前正文完成后同步卡片');
    return currentFor(scope);
  };
  const sourceFor = workId => {
    assertAccess('original-read-export', { workspaceId, runtimeId: 'agent-tavern', workId });
    const work = library.readWork(workId);
    return { work, source: { workId, revision: work.revision, version: work.pack.version } };
  };
  const candidate = (current, sourceWork, syncId) => ({ ...structuredClone(sourceWork.pack), id: current.pack.id,
    version: `${current.pack.version.split('+save-sync.')[0]}+save-sync.${syncId}` });
  const diffOf = (before, after) => workshopEditDiff(before, Object.keys(after).filter(id => !['id', 'version'].includes(id))
    .map(id => ({ id, value: after[id] })).concat(Object.keys(before).filter(id => !['id', 'version'].includes(id) && !Object.hasOwn(after, id))
      .map(id => ({ id, delete: true }))));
  const resultOf = (scope, saved, flags = {}) => ({ scope, revision: saved.revision, currentVersion: saved.packVersion,
    activeSync: saved.cardSync?.active ?? null, events: saved.cardSync?.events ?? [], ...flags });
  return Object.freeze({
    async read({ scope }) { const current = await check(scope, { allowBusy: true }); return resultOf(scope, current.saved); },
    async preview({ scope, sourceWorkId }) {
      const current = await check(scope), { work, source } = sourceFor(sourceWorkId);
      const next = candidate(current, work, 'preview'), diff = diffOf(current.pack, next);
      current.store.previewCardVersion(scope.sessionId, { pack: next, receipt: { syncId: 'preview', operation: 'sync', source } }, fenceOf(current.saved));
      return { scope, revision: current.saved.revision, currentVersion: current.pack.version, source, diff,
        blocks: [...new Set(diff.map(row => row.path[0]))] };
    },
    async sync({ scope, sourceWorkId, expectedRevision, expectedSourceRevision }) {
      const current = await check(scope), { work, source } = sourceFor(sourceWorkId), syncId = randomUUID();
      if (current.saved.revision !== expectedRevision) throw hostError('REVISION_STALE', '存档头已变化，请重新核对差异');
      if (source.revision !== expectedSourceRevision) throw hostError('NATIVE_EDIT_CONFLICT', '已采用作品已变化，请重新核对差异');
      const next = candidate(current, work, syncId), diff = diffOf(current.pack, next);
      const receipt = { syncId, operation: 'sync', source };
      current.store.previewCardVersion(scope.sessionId, { pack: next, receipt }, fenceOf(current.saved));
      const target = copyScope(scope), copies = copiesFor(syncId);
      await copies.save({ scope: target, snapshot: { card: next }, expectedRevision: 0,
        edit: { batchId: syncId, before: { card: current.pack }, diff, summary: '同步已采用作品到此存档' } });
      if (sourceFor(sourceWorkId).source.revision !== expectedSourceRevision)
        throw hostError('NATIVE_EDIT_CONFLICT', '同步准备期间作品已变化，请重新核对差异');
      library.retainSessionPack({ workId: scope.workId, pack: next });
      const saved = current.store.switchCardVersion(scope.sessionId, { pack: next, receipt }, fenceOf(current.saved));
      return resultOf(scope, saved, { synced: true, syncId, source, changeCount: diff.length,
        blocks: [...new Set(diff.map(row => row.path[0]))] });
    },
    async undo({ scope, expectedRevision, syncId }) {
      const current = await check(scope), target = copyScope(scope);
      if (current.saved.revision !== expectedRevision) throw hostError('REVISION_STALE', '存档头已变化，请重新读取');
      if (current.saved.cardSync?.active?.syncId !== syncId)
        throw hostError('WORKSHOP_COPY_STALE', '本次同步已被其他同步替换，请核对当前版本');
      const copies = copiesFor(syncId), stored = await copies.readStored(target);
      if (stored?.edit?.batchId !== syncId)
        throw hostError('WORKSHOP_COPY_STALE', '本次同步已被其他同步替换，请核对当前版本');
      const next = stored.edit.before.card, source = current.saved.cardSync.active.source;
      const receipt = { syncId, operation: 'undo', source };
      current.store.previewCardVersion(scope.sessionId, { pack: next, receipt }, fenceOf(current.saved));
      const saved = current.store.switchCardVersion(scope.sessionId, { pack: next, receipt }, fenceOf(current.saved));
      const result = resultOf(scope, saved, { undone: true, syncId, source,
        changeCount: diffOf(current.pack, next).length });
      try { await copies.undoEdit({ scope: target, expectedRevision: stored.revision }); }
      catch (error) { error.committed = true; error.receipt = result; throw error; }
      return result;
    },
    invoke(method, input) {
      const operation = SAVE_CARD_SYNC_METHODS[method];
      if (!operation) throw hostError('RPH_02_INPUT', '同步操作无效');
      fields(input, operation === 'preview' ? ['scope', 'sourceWorkId'] : operation === 'sync'
        ? ['scope', 'sourceWorkId', 'expectedRevision', 'expectedSourceRevision'] : operation === 'undo'
          ? ['scope', 'expectedRevision', 'syncId'] : ['scope']);
      return this[operation](input);
    },
  });
}
