// Node-only store projection. Every incoming completed value is strictly isolated here.
import { isDeepStrictEqual } from 'node:util';
import { cloneJson } from './execution-coordinator.mjs';
import { ContractError } from './contracts.mjs';
const proofs = new WeakMap(), isolatedOwners = new WeakMap();
export function assertCommittedProjection(value, authority) {
  if(isolatedOwners.get(value)!==authority)throw new ContractError('store_witness_invalid','value is not from original committed projection');
  authority.assert(value);
}
export const readCommittedValueProof = value => proofs.get(value);
export function createCommittedValueProjectionOwner({ assertCurrent, executionIdentity, instanceId, packageId, packageDigest } = {}) {
  const owner = Object.freeze(Object.create(null)), isolated = new WeakSet(), frozen = new WeakSet();
  let lastSnapshot, lastReceipt, costMs = 0;
  const invalid = () => { throw new ContractError('MEMORY_SOURCE_RECEIPT', 'original committed value projection binding changed'); };
  const freeze = value => {
    if (value && typeof value === 'object' && !frozen.has(value)) {
      for (const child of Object.values(value)) freeze(child);
      Object.freeze(value); frozen.add(value);
    }
    return value;
  };
  function shareRows(rows, previous) {
    const old = new Map((previous ?? []).map(row => [row.id, row]));
    const added = [], changed = [], removed = [];
    const shared = rows.map(row => {
      const prior = old.get(row.id); old.delete(row.id);
      if (prior && isDeepStrictEqual(prior, row)) return prior;
      (prior ? changed : added).push(row.id); return row;
    });
    for (const id of old.keys()) removed.push(id);
    return { rows: shared, added, changed, removed,
      orderChanged: !isDeepStrictEqual((previous ?? []).map(row => row.id), rows.map(row => row.id)) };
  }
  const capability = Object.freeze({
    isIsolated: value => isolated.has(value),
    head(prefix, kind) {
      const startedAt=performance.now();
      try {
        assertCurrent();if(!isolated.has(prefix)||typeof kind!=='string'||!kind.trim())invalid();
        const record=[...prefix.worldRecords].reverse().find(value=>value?.kind===kind)??null;
        const value=freeze({version:prefix.version,record});isolated.add(value);isolatedOwners.set(value,capability);return value;
      }finally{costMs+=performance.now()-startedAt;}
    },
    prefix(completed) {
      const startedAt = performance.now();
      try {
        assertCurrent(); for (const value of completed) if (!isolated.has(value)) invalid();
        const result = freeze({ version: completed.at(-1)?.version ?? 0,
          worldRecords: completed.flatMap(value => value.worldRecords), completed: [...completed] });
        isolated.add(result);isolatedOwners.set(result,capability); return result;
      } finally { costMs += performance.now() - startedAt; }
    },
    getPreparationCostMs: () => costMs,
    project(original) {
      const startedAt = performance.now();
      try {
        assertCurrent();
        const completed = cloneJson(original), receipt = completed.receipt;
        if (!receipt || receipt.instanceId !== instanceId || receipt.requestId !== completed.requestId ||
            receipt.version !== completed.version || !Number.isSafeInteger(receipt.version) || receipt.version < 1 ||
            !Array.isArray(completed.worldRecords) || lastReceipt && receipt.version <= lastReceipt.version) invalid();
        for (const snapshot of completed.worldRecords) {
          if (snapshot?.kind !== 'cooperative.snapshot@1') continue;
          if (snapshot.requestId !== completed.requestId || !Array.isArray(snapshot.state?.records)) invalid();
          const state = snapshot.state, previous = lastSnapshot;
          const sameBinding = previous && isDeepStrictEqual(previous.state.work, state.work) &&
            isDeepStrictEqual(previous.state.workProgram, state.workProgram) &&
            isDeepStrictEqual(previous.state.lifecycle?.cycle, state.lifecycle?.cycle);
          const records = shareRows(state.records, sameBinding ? previous.state.records : []);
          state.records = records.rows;
          const acquisitions = shareRows(state.acquisitions ?? [], sameBinding ? previous.state.acquisitions : []);
          if (state.acquisitions !== undefined) state.acquisitions = acquisitions.rows;
          const data = freeze({ instanceId, packageId, packageDigest,
            receipt: cloneJson(receipt), previousReceipt: lastReceipt ? cloneJson(lastReceipt) : undefined,
            previous: sameBinding ? previous : undefined, snapshot, records: { added: records.added, changed: records.changed,
              removed: records.removed, orderChanged: records.orderChanged },
            acquisitions: { added: acquisitions.added, changed: acquisitions.changed, removed: acquisitions.removed,
              orderChanged: acquisitions.orderChanged }, work: state.work, program: state.workProgram,
            cycle: state.lifecycle?.cycle, projectionDependencies: { entities: state.entities, playerEntityId: state.work?.play?.playerEntityId } });
          const proof=Object.freeze({...data,owner,executionIdentity});
          proofs.set(snapshot, proof); lastSnapshot = snapshot;
        }
        freeze(completed); isolated.add(completed); isolatedOwners.set(completed,capability);
        lastReceipt = receipt; assertCurrent();
        return completed;
      } finally { costMs += performance.now() - startedAt; }
    },
    isolate(value) {
      const startedAt = performance.now();
      try { assertCurrent(); const result = freeze(cloneJson(value)); isolated.add(result);isolatedOwners.set(result,capability); return result; }
      finally { costMs += performance.now() - startedAt; }
    },
    assert(value) { assertCurrent(); if (!isolated.has(value)) invalid(); },
  });
  return capability;
}
