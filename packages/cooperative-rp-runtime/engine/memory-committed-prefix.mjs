// Host-only acceptance/commit closure. Browser/entry fields cannot mint these tickets.
import { isDeepStrictEqual } from 'node:util';
import { copy, fail } from '../protocol.mjs';
import { SNAPSHOT_KIND, lastSnapshot, packageBinding } from './committed-snapshot.mjs';
import { createMemoryCommittedReceipts, retainMemoryCommittedReceipt } from './memory-committed-receipts.mjs';

export function createMemoryCommittedPrefixOwner({ instanceId, work, workPrograms, getExecutionIdentity, getHead, findCompleted, readJsonWitness, assertCommittedPrefix, readPrefix } = {}) {
  const setupStartedAt = performance.now();
  const identity = getExecutionIdentity(), author = copy(work), binding = packageBinding(work, workPrograms);
  const tickets = new WeakMap();
  const plain = value => readJsonWitness === undefined ? value : readJsonWitness(value);
  const reader = createMemoryCommittedReceipts({ instanceId, work, workPrograms, getHead, findCompleted, readJsonWitness });
  let prefix, pending = [], knownVersion, knownHead, preparationCostMs = 0;
  const assertIdentity = () => {
    if (getExecutionIdentity() !== identity) fail('MEMORY_SOURCE_RECEIPT', '原store executionIdentity代已改变');
  };
  function assertHead(head, version) {
    if (head?.version !== version || head.record?.kind !== SNAPSHOT_KIND || !isDeepStrictEqual(head.record.state.work, author))
      fail('MEMORY_SOURCE_CHANGED', 'prefix能力的当前head或完整作者绑定已改变');
    if (workPrograms === undefined ? head.record.state.workProgram !== undefined :
        !isDeepStrictEqual(head.record.state.workProgram?.binding, workPrograms.binding))
      fail('WORK_PROGRAM_BINDING_MISMATCH', 'prefix能力的完整程序绑定已改变');
  }
  function originalCompleted(requestId, receipt, expectedSnapshot) {
    const completed = plain(findCompleted(requestId));
    if (!completed?.receipt || completed.receipt.instanceId !== instanceId || completed.requestId !== requestId ||
        !isDeepStrictEqual(completed.receipt, receipt) || !isDeepStrictEqual(lastSnapshot(completed.worldRecords), expectedSnapshot))
      fail('MEMORY_SOURCE_RECEIPT', '真实commit suffix原回执或snapshot不匹配');
    return retainMemoryCommittedReceipt(completed);
  }
  preparationCostMs = performance.now() - setupStartedAt;
  return Object.freeze({
    accept({ snapshot, requestId, baseVersion, executionIdentity, packageId, packageDigest }) {
      const startedAt = performance.now();
      assertIdentity();
      if (executionIdentity !== identity || snapshot?.instanceId !== instanceId || snapshot.version !== baseVersion ||
          packageId !== binding.packageId || packageDigest !== binding.packageDigest || !Array.isArray(snapshot.worldRecords))
        fail('MEMORY_SOURCE_RECEIPT', '原接纳snapshot/实例/包身份不同');
      if (knownVersion !== undefined && baseVersion !== knownVersion)
        fail('MEMORY_SOURCE_RECEIPT', '原接纳版本不是已证明append-only同代');
      const ticket = Object.freeze(Object.create(null));
      const cost = preparationCostMs + performance.now() - startedAt;
      preparationCostMs = 0; // 原接纳接点转交成本一次；getter不消费成本。
      tickets.set(ticket, { snapshot, requestId, baseVersion, cost });
      return ticket;
    },
    committed({ request, receipt, executionIdentity }) {
      if (prefix === undefined) return; // 未使用召回/关态不初始化或复制来源；首cold稍后全权威读。
      assertIdentity();
      if (executionIdentity !== identity || receipt?.instanceId !== instanceId || receipt.requestId !== request.requestId ||
          receipt.version !== request.baseVersion + 1 || knownVersion !== undefined && request.baseVersion !== knownVersion)
        fail('MEMORY_SOURCE_RECEIPT', 'suffix不是原同代成功commit');
      const start = performance.now();
      // 完整提交材料只从宿主实际成功commit接点捕获；原findCompleted在预算内惰性核。
      const snapshot = lastSnapshot(request.worldRecords ?? []);
      pending.push({ requestId: request.requestId, receipt: copy(receipt), snapshot: snapshot === undefined ? undefined : copy(snapshot) });
      knownVersion = receipt.version; knownHead = pending.at(-1).snapshot ?? knownHead;
      preparationCostMs += performance.now() - start;
    },
    bind(ticket) {
      const startedAt = performance.now();
      const accepted = tickets.get(ticket);
      if (!accepted) fail('MEMORY_SOURCE_RECEIPT', 'prefix票不是原接纳owner铸造');
      let cost = accepted.cost;
      const result = Object.freeze({ get preparationCostMs() { return cost; }, getPreparationCostMs: () => cost, read() {
        const readStartedAt=performance.now();try {
        assertIdentity();
        if (readPrefix===undefined && assertCommittedPrefix !== undefined) {
          const proof = assertCommittedPrefix();
          if (proof?.then) { void Promise.resolve(proof).catch(() => {});
            fail('MEMORY_SOURCE_RECEIPT', '原完整prefix见证须同步成立'); }
        }
        const suppliedPrefix=readPrefix===undefined?undefined:readPrefix(accepted.baseVersion);
        const head = plain(getHead()); assertHead(head, accepted.baseVersion);
        if (readPrefix !== undefined) {
          const supplied=suppliedPrefix;
          if(supplied?.version!==accepted.baseVersion||!Array.isArray(supplied.completed)||!Array.isArray(supplied.worldRecords))fail('MEMORY_SOURCE_RECEIPT','original private complete prefix invalid');
          // The request accepted this complete historical value, not only its last head.
          // First-read raw changes must reject even before the store has a cached prefix.
          if(!isDeepStrictEqual(supplied.worldRecords,accepted.snapshot.worldRecords))fail('MEMORY_SOURCE_RECEIPT','original accepted request history differs from complete private prefix');
          let previousVersion=0;
          prefix=supplied.completed.map(value=>{
            if(value.receipt?.instanceId!==instanceId||value.receipt.requestId!==value.requestId||value.version!==value.receipt.version||value.version<=previousVersion||value.version>accepted.baseVersion)fail('MEMORY_SOURCE_RECEIPT','original complete prefix receipt identity changed');
            previousVersion=value.version;
            for(const snapshot of value.worldRecords.filter(record=>record?.kind===SNAPSHOT_KIND))if(snapshot.requestId!==value.requestId||!isDeepStrictEqual(snapshot.state.work,author)||
              (workPrograms===undefined?snapshot.state.workProgram!==undefined:!isDeepStrictEqual(snapshot.state.workProgram?.binding,workPrograms.binding)))fail('MEMORY_SOURCE_RECEIPT','original prefix full Work/program changed');
            return retainMemoryCommittedReceipt(value);
          });
          const snapshot=lastSnapshot(supplied.worldRecords);
          if(!snapshot||!isDeepStrictEqual(snapshot,head.record)||!isDeepStrictEqual(snapshot.state.work,author)||
            (workPrograms===undefined?snapshot.state.workProgram!==undefined:!isDeepStrictEqual(snapshot.state.workProgram?.binding,workPrograms.binding)))fail('MEMORY_SOURCE_RECEIPT','original complete prefix Work/program/head changed');
          pending=[];knownVersion=accepted.baseVersion;knownHead=head.record;
        } else if (prefix === undefined) {
          // 首cold完整原记录/receipt核验仍在read计时，不隐藏到accept或构造。
          prefix = reader.bindRequest({ records: accepted.snapshot.worldRecords, requestId: accepted.requestId,
            baseVersion: accepted.baseVersion }).read();
          pending = []; knownVersion = accepted.baseVersion; knownHead = copy(head.record);
        } else if (assertCommittedPrefix === undefined) {
          // No original private proof: keep full current accepted-prefix value validation.
          prefix = reader.bindRequest({ records: accepted.snapshot.worldRecords, requestId: accepted.requestId,
            baseVersion: accepted.baseVersion }).read();
          pending = []; knownVersion = accepted.baseVersion; knownHead = copy(head.record);
        } else {
          const next = [...prefix];
          for (const value of pending) {
            if (!value.snapshot) continue;
            const completed = originalCompleted(value.requestId, value.receipt, value.snapshot);
            // 复用同一个receipt reader的原不可变标记/完整新snapshot验证，不重新导出全history。
            next.push(completed);
          }
          if (!isDeepStrictEqual(knownHead, head.record)) fail('MEMORY_SOURCE_RECEIPT', '原同代prefix末head已漂移');
          prefix = next; pending = [];
        }
        const after = plain(getHead()); if (!isDeepStrictEqual(after, head)) fail('MEMORY_SOURCE_CHANGED', 'prefix读取期间head已改变');
        return [...prefix];
        } finally { cost+=performance.now()-readStartedAt; }
      } });
      cost += performance.now() - startedAt;
      return result;
    },
  });
}
