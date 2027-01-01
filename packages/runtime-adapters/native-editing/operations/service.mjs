import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { validateEditingScope, editingError } from '../fields.mjs';
import { createNativeOperationOutcome } from './outcome.mjs';

export const NATIVE_OPERATION_IDS = Object.freeze(['selectPreset', 'setPresetEnabled', 'setPresetOrder',
  'setRegexEnabled', 'setWorldbookEnabled', 'grantScopedRegex', 'reloadPreview']);
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const exact = (value, keys) => object(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const text = value => typeof value === 'string' && value.length > 0;
const fail = (code, message) => editingError(code, message);
const synchronousCurrent = callback => {
  const value = callback();
  if (value?.then) { void Promise.resolve(value).catch(() => {}); throw fail('NATIVE_OPERATION_OWNER', '原资源资格核验必须同步'); }
  if (value !== true) throw fail('NATIVE_OPERATION_STALE', '原操作资源资格已变化');
  return true;
};

export function validateNativeOperation(value) {
  if (!object(value) || !NATIVE_OPERATION_IDS.includes(value.id)) throw fail('NATIVE_OPERATION_INPUT', '原生操作未支持');
  const keys = value.id === 'reloadPreview' ? ['id'] : value.id === 'grantScopedRegex' ? ['id', 'enabled']
    : value.id === 'setPresetOrder' ? ['id', 'targetIds']
      : value.id === 'selectPreset' ? ['id', 'targetId'] : ['id', 'targetId', 'enabled'];
  if (!exact(value, keys) || keys.includes('enabled') && typeof value.enabled !== 'boolean'
    || keys.includes('targetId') && !text(value.targetId)
    || keys.includes('targetIds') && (!Array.isArray(value.targetIds) || value.targetIds.some(id => !text(id))
      || new Set(value.targetIds).size !== value.targetIds.length)) throw fail('NATIVE_OPERATION_INPUT', '操作须包含准确目标与明确值');
  return structuredClone(value);
}

/** Opaque catalog captures the original resource witness; it never authorizes the scope. */
export function createNativeOperationService({ owner } = {}) {
  if (typeof owner?.captureOperations !== 'function' || typeof owner?.operate !== 'function') throw new TypeError('trusted operation capture/execute owner required');
  const captures = new Map(), outcomes = createNativeOperationOutcome();
  let open = true;
  const admission = () => { if (!open) throw fail('NATIVE_OPERATION_CLOSED', '原生操作已停止新准入'); };
  return Object.freeze({
    contract: 'native-operation-service@1',
    async readOperations(input, { context } = {}) {
      admission();
      const scope = validateEditingScope(input);
      let capture;
      try { capture = await owner.captureOperations(scope, context); }
      catch (error) { outcomes.inherit(error, owner); throw error; }
      admission();
      if (!object(capture) || typeof capture.witness?.assertCurrent !== 'function' || !Array.isArray(capture.targets)
        || !exact(capture.operations, NATIVE_OPERATION_IDS) || Object.values(capture.operations).some(flag => typeof flag !== 'boolean')) {
        throw fail('NATIVE_OPERATION_OWNER', '原操作owner没有完整资格与能力');
      }
      synchronousCurrent(() => capture.witness.assertCurrent(context));
      const revision = randomUUID(), targets = new Map(), publicTargets = [];
      for (const target of capture.targets) {
        if (!object(target) || !text(target.kind) || typeof target.label !== 'string') throw fail('NATIVE_OPERATION_OWNER', '原操作目标没有安全类型与名称');
        const targetId = randomUUID(); targets.set(targetId, target);
        const row = { targetId, kind: target.kind, label: target.label };
        for (const key of ['storedEnabled', 'effectiveEnabled']) if (Object.hasOwn(target, key)) {
          if (typeof target[key] !== 'boolean') throw fail('NATIVE_OPERATION_OWNER', '原操作开关须为真实布尔');
          row[key] = target[key];
        }
        publicTargets.push(row);
      }
      captures.set(revision, { scope, capture, targets });
      return { contract: 'native-operation-catalog@1', scope, revision,
        operations: { ...capture.operations }, targets: publicTargets };
    },
    async operate(input, { operationId = randomUUID(), context } = {}) {
      admission();
      if (!exact(input, ['scope', 'revision', 'operation']) || !text(input.revision) || !text(operationId)) throw fail('NATIVE_OPERATION_INPUT', '操作须含原catalog范围与revision');
      const scope = validateEditingScope(input.scope), operation = validateNativeOperation(input.operation), record = captures.get(input.revision);
      if (!record || !isDeepStrictEqual(record.scope, scope)) throw fail('NATIVE_OPERATION_STALE', '原操作catalog已失效，请重读');
      if (record.capture.operations[operation.id] !== true) throw fail('NATIVE_OPERATION_UNAVAILABLE', '当前原owner没有该操作能力');
      const ids = operation.id === 'setPresetOrder' ? operation.targetIds : operation.targetId ? [operation.targetId] : [];
      const targets = ids.map(id => {
        const target = record.targets.get(id);
        if (!target) throw fail('NATIVE_OPERATION_TARGET', '操作目标不属于本次catalog');
        return target;
      });
      const assertCurrent = () => synchronousCurrent(() => record.capture.witness.assertCurrent(context));
      assertCurrent();
      const cleanOperation = { ...operation }; delete cleanOperation.targetId; delete cleanOperation.targetIds;
      let result;
      try {
        result = await owner.operate({ scope, operationId, operation: cleanOperation, targets,
          capture: record.capture, assertCurrent }, context);
        if (!exact(result, ['committed', 'applied', 'requiresReopen', 'current'])
          || ['committed', 'applied', 'requiresReopen'].some(key => typeof result[key] !== 'boolean')
          || result.current?.contract !== 'native-editing@1' || !isDeepStrictEqual(result.current.scope, scope)
          || !text(result.current.revision) || !Array.isArray(result.current.fields) || !object(result.current.capabilities)) {
          const error = fail('NATIVE_OPERATION_RECEIPT', '原操作没有完整提交与应用回执');
          if (result?.committed === true) outcomes.markCommitted(error);
          if (result?.applied === true) outcomes.markApplied(error);
          outcomes.recordOperationFailure(operationId,error,{committed:result?.committed,applied:result?.applied});
          throw error;
        }
        return { contract: 'native-operation@1', scope, operationId, operation: operation.id, ...result };
      } catch (error) {
        if(typeof owner.readOperationFailure==='function')outcomes.recordOperationFailure(operationId,error,
          outcomes.readOperationFailure(operationId,error)??owner.readOperationFailure(operationId,error)??{committed:owner.isCommittedFailure?.(error),applied:owner.isAppliedFailure?.(error),unknown:owner.isUnknownFailure?.(error)});
        else outcomes.inherit(error, owner);
        throw error;
      }
    },
    beginRetire() { open = false; },
    retire() { open = false; captures.clear(); },
    isCommittedFailure: outcomes.isCommittedFailure, isAppliedFailure: outcomes.isAppliedFailure,
    isUnknownFailure: outcomes.isUnknownFailure,
    readOperationFailure:outcomes.readOperationFailure,
  });
}
