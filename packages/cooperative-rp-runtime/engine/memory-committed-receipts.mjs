// Runtime-private original receipt memo. No source revisions, I/O or second store.
import { isDeepStrictEqual } from 'node:util';
import { copy, fail } from '../protocol.mjs';
import { SNAPSHOT_KIND, lastSnapshot } from './committed-snapshot.mjs';
import { isReadonlyJsonWitness } from '../../../harness-v1/execution-coordinator.mjs';

const nonempty = value => typeof value === 'string' && value.trim().length > 0;
const originals = new WeakSet();
export const isMemoryCommittedReceipt = value => originals.has(value);
export function retainMemoryCommittedReceipt(value) {
  const original = isReadonlyJsonWitness(value) ? value : freeze(JSON.parse(JSON.stringify(value))); originals.add(original); return original;
}
function sync(callback, ...args) {
  const value = callback(...args);
  if (value?.then) { void Promise.resolve(value).catch(() => {});
    fail('MEMORY_SOURCE_RECEIPT', '原回执读口须同步返回'); }
  return value;
}
function freeze(value) {
  if (value && typeof value === 'object') { for (const child of Object.values(value)) freeze(child); Object.freeze(value); }
  return value;
}

export function createMemoryCommittedReceipts({ instanceId, work, workPrograms, getHead, findCompleted, readJsonWitness } = {}) {
  if (!nonempty(instanceId) || !work || typeof getHead !== 'function' || typeof findCompleted !== 'function')
    fail('MEMORY_SOURCE_RECEIPT', '需要原runtime实例、作品和同步提交读口');
  const author = copy(work), program = workPrograms === undefined ? undefined : copy(workPrograms.binding);
  const plain = value => readJsonWitness === undefined || value === undefined ? value : sync(readJsonWitness, value);
  let prefix = [];
  function assertBinding(state) {
    if (!isDeepStrictEqual(state?.work, author)) fail('WORK_BINDING_MISMATCH', '回执不是同一完整作者作品');
    if (program === undefined ? state.workProgram !== undefined : !isDeepStrictEqual(state.workProgram?.binding, program))
      fail('WORK_PROGRAM_BINDING_MISMATCH', '回执不是同一完整程序绑定');
  }
  return Object.freeze({
    bindRequest({ records, baseVersion, requestId } = {}) {
      if (!Array.isArray(records) || !Number.isSafeInteger(baseVersion) || baseVersion < 1 || !nonempty(requestId))
        fail('MEMORY_SOURCE_RECEIPT', '需要原entry完整接纳记录及request基准');
      // api.readRecords原合同为已验证只读JSON。本绑定不复制/扫描历史，也不读源。
      let accepted;
      return Object.freeze({ read() {
        const head = plain(sync(getHead));
        const acceptedRecords = plain(records);
        if (head?.version !== baseVersion || head.record?.kind !== SNAPSHOT_KIND)
          fail('MEMORY_SOURCE_CHANGED', '原提交头已不是本request接纳基准');
        assertBinding(head.record.state);
        const snapshots = acceptedRecords.filter(row => row?.kind === SNAPSHOT_KIND).map(snapshot => ({ snapshot, signature: JSON.stringify(snapshot) }));
        if (!snapshots.length || !isDeepStrictEqual(snapshots.at(-1).snapshot, head.record))
          fail('MEMORY_SOURCE_RECEIPT', '接纳snapshot与原完整head不同');
        if (accepted) {
          if (accepted.length !== snapshots.length) fail('MEMORY_SOURCE_RECEIPT', '本request接纳prefix长度已改变');
          for (let i = 0; i < snapshots.length; i++) if (snapshots[i].signature !== accepted[i].signature &&
              !isDeepStrictEqual(snapshots[i].snapshot, accepted[i].snapshot))
            fail('MEMORY_SOURCE_RECEIPT', '本request接纳prefix已改变');
          return accepted.map(row => row.completed);
        }
        if (snapshots.length < prefix.length) fail('MEMORY_SOURCE_RECEIPT', '原append-only提交prefix已缩短');
        for (let i = 0; i < prefix.length; i++) if (snapshots[i].signature !== prefix[i].signature &&
            !isDeepStrictEqual(snapshots[i].snapshot, prefix[i].snapshot))
          fail('MEMORY_SOURCE_RECEIPT', '原append-only提交prefix已漂移');
        const next = [...prefix];
        let previousVersion = next.at(-1)?.completed.receipt.version ?? 0;
        for (let i = prefix.length; i < snapshots.length; i++) {
          const { snapshot, signature } = snapshots[i]; assertBinding(snapshot.state);
          const completed = plain(sync(findCompleted, snapshot.requestId)), receipt = completed?.receipt;
          if (!receipt || receipt.instanceId !== instanceId || receipt.requestId !== snapshot.requestId ||
              completed.requestId !== snapshot.requestId || completed.version !== receipt.version ||
              !Number.isSafeInteger(receipt.version) || receipt.version <= previousVersion || receipt.version > baseVersion ||
              !Array.isArray(completed.worldRecords) || (JSON.stringify(lastSnapshot(completed.worldRecords)) !== signature &&
                !isDeepStrictEqual(lastSnapshot(completed.worldRecords), snapshot)))
            fail('MEMORY_SOURCE_RECEIPT', '原completed身份或snapshot与接纳记录不同');
          // 原store/API出口已验证JSON；保完整原值及不可变副本，不再描述符遍历全史两次。
          const original = retainMemoryCommittedReceipt(completed);
          next.push(Object.freeze({ snapshot: lastSnapshot(original.worldRecords), signature, completed: original }));
          previousVersion = receipt.version;
        }
        const after = plain(sync(getHead));
        if (!isDeepStrictEqual(after, head)) fail('MEMORY_SOURCE_CHANGED', '读取原回执期间head已改变');
        prefix = next; accepted = next;
        return next.map(row => row.completed);
      } });
    },
  });
}
