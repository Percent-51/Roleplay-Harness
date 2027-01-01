import { isDeepStrictEqual } from 'node:util';
import { copy, fail, keys, text } from './protocol.mjs';
import { buildAccessIndex, canReadSource } from '../rp-memory-reference/observer-view.mjs';

export const PRODUCT_REF_RULE = 'workProgramProducts 是本人真实可读制造来源的同件目录，不授位置、安装或人物意愿。新普通object确实是该件时，scene.entities附productRef原样四字段，并在task.sourceIds引用制造sourceId，name沿目录；已绑定用entityId和原stateChanges，不再登记第二件。current只代表所列sourceId/at的可读物理快照，不能以旧制造证明最新持有。';
export const refKey = ref => JSON.stringify([ref.programId, ref.programVersion, ref.operationId, ref.outputId]);

function reader(state, receiver) {
  if (['host', 'adjudicate'].includes(receiver.role)) return record => !!record;
  const observerId = receiver.actorId;
  const observations = state.records.flatMap(record => record.knownBy.map(id => ({ observerId: id,
    sourceRef: { sourceId: record.id }, observationId: `${record.id}:${id}`, clock: record.time })));
  observations.push(...(state.acquisitions ?? []).map(row => ({ observerId: row.actorId,
    sourceRef: { sourceId: row.sourceId }, observationId: row.id, clock: row.time })));
  const access = buildAccessIndex({ observations, tellings: [], beliefs: [] });
  return record => !!record && canReadSource(access, observerId, record.id) &&
    (receiver.role !== 'narrate' || record.readerVisible === true);
}

export function productRows(state, receiver) {
  const allowed = reader(state, receiver);
  return (state.workProgram?.products ?? []).filter(row => allowed(state.records.find(record => record.id === row.sourceId))).map(row => {
    const output = { ref: copy(row.ref), name: row.name, sourceId: row.sourceId,
      ...(row.entityId ? { entityId: row.entityId } : {}) };
    if (!row.entityId) return output;
    const definition = state.scene?.entities.find(entry => entry.id === row.entityId);
    const states = state.records.filter(record => record.kind === 'state' && record.entityIds.length === 1 && record.entityIds[0] === row.entityId);
    const physical = [...states].reverse().find(allowed);
    if (physical) {
      const data = JSON.parse(physical.text.slice(physical.text.indexOf('：') + 1));
      output.current = { ...data, sourceId: physical.id, at: physical.time };
    } else if (definition && allowed(state.records.find(record => record.id === definition.sourceId))) {
      output.current = { locationId: definition.locationId, condition: definition.condition,
        sourceId: definition.sourceId, at: definition.at };
    }
    if (['host', 'adjudicate'].includes(receiver.role) && state.entities[row.entityId]) {
      const source = states.at(-1);
      output.current = { ...copy(state.entities[row.entityId]), sourceId: source?.id ?? definition?.sourceId,
        at: source?.time ?? definition?.at };
    }
    return output;
  });
}

export function validateProductEntity(state, task, entry, observers, code) {
  if (entry.productRef === undefined) return;
  keys(entry.productRef, ['programId', 'programVersion', 'operationId', 'outputId'], 'scene.entity.productRef');
  for (const [key, value] of Object.entries(entry.productRef)) text(value, `productRef.${key}`);
  if (Object.keys(entry.productRef).length !== 4) fail(code, '产物引用须有完整四字段');
  const saved = state.workProgram, declaration = saved?.binding?.declaration;
  if (!saved?.binding?.productOutputs || declaration?.id !== entry.productRef.programId || declaration.version !== entry.productRef.programVersion)
    fail(code, '产物引用不属于当前声明的程序绑定');
  const row = saved.products?.find(row => isDeepStrictEqual(row.ref, entry.productRef));
  if (!row || row.entityId || entry.kind !== 'object' || entry.name !== row.name)
    fail(code, '产物须为已采用同名普通物件且尚未绑定，已绑定沿原entityId');
  const source = state.records.find(record => record.id === row.sourceId);
  if (!source || source.kind !== 'event' || !task.sourceIds?.includes(row.sourceId) ||
      !observers.some(actorId => productRows(state, { role: 'actor', actorId }).some(item => refKey(item.ref) === refKey(row.ref))))
    fail(code, '产物登记须引用本次来源且实际观察者可读制造来源');
  return row;
}

export function bindProductEntity(state, entry) {
  if (entry.productRef === undefined) return;
  const row = state.workProgram.products.find(row => isDeepStrictEqual(row.ref, entry.productRef));
  if (!row || row.entityId) fail('PLAN_INVALID', '同件产物不能重复绑定');
  row.entityId = entry.id;
}
