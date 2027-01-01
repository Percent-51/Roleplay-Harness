import { isDeepStrictEqual } from 'node:util';
import { validateEditingScope, editingError } from '../fields.mjs';
import { createNativeOperationOutcome } from './outcome.mjs';
import { validateNativeOperation, NATIVE_OPERATION_IDS } from './service.mjs';

/** Parent-only same-child authenticated HTTP provider. No key or private native crosses the DTO. */
export function createStNativeOperationsProvider({ api, instanceId, assertAuthorized } = {}) {
  if (typeof api?.init !== 'function' || typeof api?.fetch !== 'function' || typeof api.baseUrl !== 'string'
    || typeof instanceId !== 'string' || typeof assertAuthorized !== 'function') throw new TypeError('same-child NativeApi, instance and original operation authorization required');
  const outcomes = createNativeOperationOutcome();
  const current = (scope, action) => {
    if (scope.instanceId !== instanceId || scope.runtimeId !== 'sillytavern' || assertAuthorized(scope, action) !== true) throw editingError('NATIVE_OPERATION_PERMISSION', '当前ST原操作权限未批准');
  };
  const invoke = async (action, input) => {
    const scope = validateEditingScope(action === 'readOperations' ? input : input.scope);
    current(scope, action);
    if (action === 'operate') validateNativeOperation(input.operation);
    if (!api.token) await api.init(); current(scope, action);
    let submitted = false, received = false, validReceipt = false, confirmedCommit = false, confirmedApply = false;
    try {
      submitted = true;
      const response = await api.fetch(`${api.baseUrl}/api/native-editing/${action}`, { method: 'POST',
        headers: { Cookie: api.cookie, 'X-CSRF-Token': api.token, 'Content-Type': 'application/json' },
        body: JSON.stringify(action === 'readOperations' ? { scope } : { ...input, scope }), signal: AbortSignal.timeout(30000) });
      const receipt = await response.json(); received = true;
      if (receipt?.ok === false) {
        const error = editingError(typeof receipt.error?.code === 'string' ? receipt.error.code : 'ST_NATIVE_OPERATION_FAILED',
          typeof receipt.error?.message === 'string' ? receipt.error.message : '原ST操作失败');
        if (receipt.error?.committed === true) outcomes.markCommitted(error);
        if (receipt.error?.applied === true) outcomes.markApplied(error);
        if (receipt.error?.unknown === true) outcomes.markUnknown(error);
        validReceipt = true; throw error;
      }
      const value = receipt?.value;
      if (!response.ok || receipt?.ok !== true || !isDeepStrictEqual(value?.scope, scope)
        || (action === 'readOperations' ? value?.contract !== 'native-operation-catalog@1' || typeof value.revision !== 'string'
          || !Array.isArray(value.targets) || !value.operations || NATIVE_OPERATION_IDS.some(id => typeof value.operations[id] !== 'boolean')
          : value?.contract !== 'native-operation@1' || value.operation !== input.operation.id
            || typeof value.operationId !== 'string' || ['committed', 'applied', 'requiresReopen'].some(key => typeof value[key] !== 'boolean')
            || value.current?.contract !== 'native-editing@1' || !isDeepStrictEqual(value.current.scope, scope))) {
        throw editingError('ST_NATIVE_OPERATION_RECEIPT', '原ST操作回执身份或格式无效');
      }
      validReceipt = true; confirmedCommit = value.committed === true; confirmedApply = value.applied === true;
      current(scope, action); return value;
    } catch (error) {
      if (confirmedCommit) outcomes.markCommitted(error);
      if (confirmedApply) outcomes.markApplied(error);
      if (action === 'operate' && submitted && !validReceipt && (!received || !outcomes.isCommittedFailure(error))) outcomes.markUnknown(error);
      throw error;
    }
  };
  return Object.freeze({ contract: 'st-native-operations-provider@1', instanceId,
    readOperations: scope => invoke('readOperations', scope), operate: input => invoke('operate', input),
    isCommittedFailure: outcomes.isCommittedFailure, isAppliedFailure: outcomes.isAppliedFailure, isUnknownFailure: outcomes.isUnknownFailure });
}
