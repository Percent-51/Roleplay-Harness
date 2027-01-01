import { randomUUID } from 'node:crypto';
import { validateEditingScope, editingError } from '../fields.mjs';
import { createNativeOperationOutcome } from './outcome.mjs';
import { createNativeOperationService } from './service.mjs';

/** Compose the existing editing service; no replacement store or field-save semantics. */
export function createNativeOperationsHost({ editingHost, owners = {}, operationEditors = {}, assertAuthorized, resolvePrincipal, assertFailureResolved } = {}) {
  if (editingHost?.contract !== 'native-editing-host@1' || typeof assertAuthorized !== 'function'
    || typeof resolvePrincipal !== 'function') throw new TypeError('original editing host, trusted operation authorization and stable authenticated principal required');
  const outcomes = createNativeOperationOutcome(), pending = new Set(), failures = new Map(), failureIds = new WeakMap(),requestFailures=new WeakMap();
  const services = new Map(); let state = 'open';
  const current = (request, scope, action, phase, operationId = null) => {
    if (scope.instanceId !== editingHost.instanceId || assertAuthorized({ request, scope, action, phase, operationId }) !== true) {
      throw editingError('NATIVE_OPERATION_PERMISSION', '当前原连接没有该操作权限');
    }
    return true;
  };
  const invoke = (action, request, input) => {
    if (state !== 'open') return Promise.reject(editingError('NATIVE_OPERATION_CLOSED', '原生操作已停止新准入'));
    let scope;
    try { scope = validateEditingScope(action === 'readOperations' ? input : input?.scope); current(request, scope, action, 'admission'); }
    catch (error) { return Promise.reject(error); }
    const owner = owners[scope.runtimeId], remoteEditor = operationEditors[scope.runtimeId];
    if (owner && remoteEditor) return Promise.reject(new TypeError('one original owner or remote operation editor per runtime required'));
    if (!remoteEditor && (typeof owner?.captureOperations !== 'function' || typeof owner?.operate !== 'function')
      || remoteEditor && (typeof remoteEditor.readOperations !== 'function' || typeof remoteEditor.operate !== 'function')) return Promise.reject(editingError('NATIVE_OPERATION_UNAVAILABLE', '当前底座尚未接原操作owner'));
    // Services retain catalogs per trusted requester context, not a global browser-granted scope.
    let byRequest = services.get(owner ?? remoteEditor);
    if (!byRequest) { byRequest = new WeakMap(); services.set(owner ?? remoteEditor, byRequest); }
    const principal = resolvePrincipal(request, scope);
    if (!principal || !['object', 'function'].includes(typeof principal)) return Promise.reject(editingError('NATIVE_OPERATION_PERMISSION', '原操作认证身份缺失'));
    let service = byRequest.get(principal);
    if (!service) {
      service = remoteEditor ?? createNativeOperationService({ owner }); byRequest.set(principal, service);
    }
    const operationId = randomUUID();
    const operation = Promise.resolve().then(async () => {
      current(request, scope, action, 'before-native', operationId);
      const context = { request, principal, assertAuthorized: phase => current(request, scope, action, phase, operationId) };
      const value = action === 'readOperations' ? await service.readOperations(scope, { context }) : await service.operate(input, { operationId, context });
      try { current(request, scope, action, 'after-native', operationId); }
      catch (error) {outcomes.recordOperationFailure(operationId,error,{committed:value?.committed,applied:value?.applied});throw error;}
      return value;
    }).catch(error => {
      const facts=outcomes.readOperationFailure(operationId,error)??service.readOperationFailure?.(operationId,error);
      if(facts)outcomes.recordOperationFailure(operationId,error,facts);else outcomes.inherit(error, service);
      requestFailures.set(request,{operationId,error,facts:outcomes.readOperationFailure(operationId,error)});throw error;
    });
    pending.add(operation);
    operation.then(() => pending.delete(operation), error => { pending.delete(operation); failures.set(operationId, { operationId, scope, action, error });
      if (error !== null && ['object','function'].includes(typeof error)) failureIds.set(error, operationId); });
    return operation;
  };
  const flush = async () => {
    let firstError, rejected = false;
    await Promise.all([...pending].map(operation => operation.catch(error => {
      if (!rejected) { rejected = true; firstError = error; }
    })));
    const field = await Promise.allSettled([editingHost.flush()]);
    if (!rejected && field[0].status === 'rejected') { rejected = true; firstError = field[0].reason; }
    if (rejected) throw firstError;
    if (failures.size) throw failures.values().next().value.error;
  };
  return Object.freeze({
    contract: 'native-editing-host@1', instanceId: editingHost.instanceId, capabilities: editingHost.capabilities,
    read: (request, scope) => state === 'open' ? editingHost.read(request, scope) : Promise.reject(editingError('NATIVE_OPERATION_CLOSED', '原生操作已停止新准入')),
    save: (request, input) => state === 'open' ? editingHost.save(request, input) : Promise.reject(editingError('NATIVE_OPERATION_CLOSED', '原生操作已停止新准入')),
    readOperations: (request, scope) => invoke('readOperations', request, scope), operate: (request, input) => invoke('operate', request, input),
    beginRetire() { if (state === 'open') state = 'retiring'; editingHost.beginRetire(); },
    flush,
    async retire() { if (state === 'closed') return; state = 'retiring'; editingHost.beginRetire(); await flush(); await editingHost.retire(); state = 'closed'; },
    inspect: () => Object.freeze({ state, pending: pending.size, editing: editingHost.inspect() }),
    readRecovery: () => Object.freeze([...failures.values()].map(({ operationId, scope, action }) => Object.freeze({ operationId, scope, action }))),
    resolveFailure({ request, operationId }) {
      const failed = failures.get(operationId);
      if (state !== 'retiring' || pending.size || !failed) throw editingError('NATIVE_OPERATION_RECOVERY', '原操作尚不满足明确故障清退条件');
      current(request, failed.scope, failed.action, 'resolve-failure', operationId);
      if (typeof assertFailureResolved !== 'function' || assertFailureResolved({ request, ...failed,
        owner: owners[failed.scope.runtimeId], editor: operationEditors[failed.scope.runtimeId] }) !== true) throw editingError('NATIVE_OPERATION_RECOVERY', '原owner尚未核明失败结局');
      failures.delete(operationId);
    },
    isCommittedFailure: error => outcomes.isCommittedFailure(error) || editingHost.isCommittedFailure(error),
    isAppliedFailure: outcomes.isAppliedFailure,
    failureOperationId: error => error !== null && ['object','function'].includes(typeof error) ? failureIds.get(error) : undefined,
    readRequestFailure(request,error){const record=requestFailures.get(request);return record&&Object.is(record.error,error)?Object.freeze({operationId:record.operationId,...record.facts}):null;},
    readOperationFailure:outcomes.readOperationFailure,
    isUnknownFailure: error => outcomes.isUnknownFailure(error) || editingHost.isUnknownFailure?.(error) === true,
  });
}
