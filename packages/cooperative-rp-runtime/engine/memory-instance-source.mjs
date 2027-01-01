// Host-private current-instance committed source for discovery/clear; no active turn grant.
import { isDeepStrictEqual } from 'node:util';
import { copy, fail } from '../protocol.mjs';
import { Materials } from '../materials.mjs';
import { encounterWork } from '../encounters.mjs';
import { SNAPSHOT_KIND } from './committed-snapshot.mjs';
import { createMemoryCommittedReceipts } from './memory-committed-receipts.mjs';
import { createMemorySourceSnapshotAdapter, createMemorySourceSnapshotHistory } from './memory-source-snapshot.mjs';

const dimensions = ['workspaceId', 'runtimeId', 'workId', 'sessionId', 'branchId'];
const nonempty = value => typeof value === 'string' && value.trim().length > 0;
function sync(callback, label, ...args) {
  const value = callback(...args);
  if (value?.then) { void Promise.resolve(value).catch(() => {});
    fail('MEMORY_SOURCE_BINDING', label + '须同步返回原实例证明'); }
  return value;
}
function exactScope(scope) {
  if (!scope || Object.keys(scope).sort().join(',') !== [...dimensions].sort().join(',') ||
      dimensions.some(key => !nonempty(scope[key])))
    fail('MEMORY_SOURCE_SCOPE', '当前实例来源需要可信factory精确五维');
  return copy(scope);
}

export function createMemoryInstanceSource({ work, workPrograms, instanceId,
  runtimeId = 'cooperative-rp-runtime', getHead, readRecords, findCompleted, assertCurrent, observationBasis = false } = {}) {
  if (!nonempty(instanceId) || !nonempty(runtimeId) || !nonempty(work?.id) || typeof observationBasis !== 'boolean' ||
      [getHead, readRecords, findCompleted, assertCurrent].some(fn => typeof fn !== 'function'))
    fail('MEMORY_SOURCE_BINDING', '需要原作品/实例及同步store、owner来源接口');
  const author = copy(work), programs = workPrograms === undefined ? undefined : { binding: copy(workPrograms.binding) };
  const history = createMemorySourceSnapshotHistory();
  const receipts = createMemoryCommittedReceipts({ instanceId, work: author, workPrograms: programs, getHead, findCompleted });
  let boundScope, sequence = 0;
  function owner(scope, signal) {
    signal?.throwIfAborted();
    sync(assertCurrent, '原native owner', { scope: copy(scope), signal });
    if (!isDeepStrictEqual(work, author)) fail('WORK_BINDING_MISMATCH', '当前实例来源完整作者作品已改变');
    if (programs === undefined ? workPrograms !== undefined : !isDeepStrictEqual(workPrograms?.binding, programs.binding))
      fail('WORK_PROGRAM_BINDING_MISMATCH', '当前实例来源完整程序绑定已改变');
    if (boundScope !== undefined && !isDeepStrictEqual(scope, boundScope))
      fail('MEMORY_SOURCE_SCOPE', '当前实例来源不能跨已捕获factory五维');
    signal?.throwIfAborted();
  }
  return Object.freeze({
    readSnapshot({ scope, signal } = {}) {
      const identity = exactScope(scope);
      if (identity.runtimeId !== runtimeId || identity.workId !== author.id || identity.sessionId !== instanceId)
        fail('MEMORY_SOURCE_SCOPE', 'factory范围不是原runtime/作品/实例');
      owner(identity, signal);
      const head = copy(sync(getHead, '原当前提交head'));
      if (!Number.isSafeInteger(head?.version) || head.version < 1 || head.record?.kind !== SNAPSHOT_KIND)
        fail('MEMORY_SOURCE_SNAPSHOT', '原runtime尚无已初始化提交head');
      if (!isDeepStrictEqual(head.record.state?.work, author))
        fail('WORK_BINDING_MISMATCH', '当前head不是原完整作者作品');
      if (programs === undefined ? head.record.state.workProgram !== undefined :
          !isDeepStrictEqual(head.record.state.workProgram?.binding, programs.binding))
        fail('WORK_PROGRAM_BINDING_MISMATCH', '当前head不是原完整程序绑定');
      const records = sync(readRecords, '原已提交记录');
      const requestId = 'memory-instance-source-' + (++sequence);
      const receiptRead = receipts.bindRequest({ records, baseVersion: head.version, requestId });
      const materials = new Materials(encounterWork(author, head.record.state), head.record.state,
        { communications: [] }, requestId, { observationBasis });
      const adapter = createMemorySourceSnapshotAdapter({ scope: identity, work: author, workPrograms: programs,
        materials, receiver: { role: 'narrate' }, requestId, getHead, getReceipts: () => receiptRead.read(),
        assertAuthority: () => owner(identity, signal), history });
      const snapshot = adapter.readSnapshot({ scope: identity, signal });
      owner(identity, signal);
      boundScope ??= copy(identity);
      return { items: snapshot.items, speakerDirectory: snapshot.speakerDirectory,
        assertCurrent({ signal: checkSignal = signal } = {}) {
        owner(identity, checkSignal);
        snapshot.assertCurrent({ signal: checkSignal });
        owner(identity, checkSignal);
      } };
    },
  });
}
