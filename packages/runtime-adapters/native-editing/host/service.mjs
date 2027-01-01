import { createNativeEditingService } from '../service.mjs';
import { validateEditingScope, editingError, fieldDefinitions } from '../fields.mjs';
import { runNativeEditingAuthorization } from './authorization.mjs';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';

const runtimes = ['rph', 'sillytavern'];
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);

/** Host-only: the original owners retain all native data, authorization and CAS. */
export function createNativeEditingHostService({ instanceId, owners = {}, editors = {}, assertAuthorized, capabilities } = {}) {
  if (typeof instanceId !== 'string' || !instanceId.trim() || !object(owners) || !object(editors)
    || typeof assertAuthorized !== 'function' || !object(capabilities)) throw new TypeError('explicit native instance, owners, authorization and capabilities required');
  const publicCapabilities = Object.fromEntries(runtimes.map(runtimeId => {
    const value = capabilities[runtimeId];
    const owner = owners[runtimeId];
    const editor = editors[runtimeId];
    if (owner !== undefined && editor !== undefined) throw new TypeError('one original owner or original editor per runtime required');
    const present = typeof owner?.readNative === 'function' && typeof owner?.commitNative === 'function'
      || typeof editor?.read === 'function' && typeof editor?.save === 'function';
    if (value !== undefined && (!object(value) || Object.keys(value).some(key => !['card','settings'].includes(key))
      || Object.values(value).some(flag => typeof flag !== 'boolean'))) throw new TypeError('native capabilities must be explicit card/settings booleans');
    if (!present && (value?.card === true || value?.settings === true)) throw new TypeError('enabled capability requires the actual native owner');
    return [runtimeId, Object.freeze({ card:present && value?.card === true, settings:present && value?.settings === true })];
  }));
  Object.freeze(publicCapabilities);
  const pending = new Set();
  const committedFailures = new WeakSet();
  const unknownFailures = new WeakSet();
  const failures = new Map();
  let sequence = 0;
  let state = 'open';
  const current = (request, scope, action, phase) => {
    if (scope.instanceId !== instanceId || publicCapabilities[scope.runtimeId]?.[scope.kind] !== true) {
      throw editingError('NATIVE_EDIT_PERMISSION', '本实例未提供该编辑能力');
    }
    if (assertAuthorized({ request, scope, action, phase }) !== true) throw editingError('NATIVE_EDIT_PERMISSION', '原编辑权限未批准');
  };
  const invoke = (action, request, input) => {
    if (state !== 'open') return Promise.reject(editingError('NATIVE_EDIT_HOST_CLOSED', '编辑连接已停止新操作'));
    let scope;
    try { scope = validateEditingScope(action === 'read' ? input : input?.scope); current(request,scope,action,'admission'); }
    catch (error) { return Promise.reject(error); }
    const owner = owners[scope.runtimeId];
    const remoteEditor = editors[scope.runtimeId];
    const operationId = randomUUID(), operationSequence = ++sequence;
    let committed = false;
    let commitAttempted = false;
    const editor = remoteEditor || createNativeEditingService({ owner: {
      async readNative(selected) {
        current(request,selected,action,'before-read');
        const snapshot = await owner.readNative(selected);
        current(request,selected,action,'after-read');
        return snapshot;
      },
      async commitNative(command) {
        current(request,command.scope,action,'before-commit');
        commitAttempted = true;
        const value = await owner.commitNative(command);
        committed = true;
        return value;
      },
      isCommittedFailure: error => owner.isCommittedFailure?.(error) === true,
      isUnknownFailure: error => owner.isUnknownFailure?.(error) === true,
    } });
    // Register the whole operation before any owner/editor or async authorization can run.
    const operation = Promise.resolve().then(() => runNativeEditingAuthorization({ request,scope,action,
      assertCurrent:phase => current(request,scope,action,phase) }, async () => {
      if (remoteEditor) {
        current(request,scope,action,'before-native-editor');
        commitAttempted = action === 'save';
      }
      const value = action === 'read' ? await editor.read(scope) : await editor.save({ ...input, scope });
      if (remoteEditor) {
        committed = action === 'save' && typeof value?.revision === 'string' && value.revision !== input.revision;
        current(request,scope,action,'after-native-editor');
        validateNativeEditingDto(value,scope);
      }
      return value;
    })).catch(error => {
      if (error !== null && (typeof error === 'object' || typeof error === 'function')) {
        if (committed || editor.isCommittedFailure?.(error) === true) committedFailures.add(error);
        if (editor.isUnknownFailure?.(error) === true) unknownFailures.add(error);
      }
      throw error;
    });
    pending.add(operation);
    operation.then(() => {
      if (action === 'save' && committed) for (const [id,failure] of failures) {
        if (failure.sequence < operationSequence && isDeepStrictEqual(failure.scope,scope)) failures.delete(id);
      }
      pending.delete(operation);
    }, error => {
      if (commitAttempted) failures.set(operationId,{operationId,sequence:operationSequence,scope,action,error});
      pending.delete(operation);
    });
    return operation;
  };
  const flush = async () => {
    let rejected = false, firstError;
    // Each branch settles without rejecting the aggregate: an early failure must not skip held work.
    await Promise.all([...pending].map(operation => operation.then(() => {}, error => {
      if (!rejected) { rejected = true; firstError = error; }
    })));
    // Preserve Promise.all's first-observed rejection identity, not admission-array order.
    if (rejected) throw firstError;
    if (failures.size) throw failures.values().next().value.error;
  };
  return Object.freeze({
    contract:'native-editing-host@1', instanceId, capabilities:publicCapabilities,
    read: (request,scope) => invoke('read',request,scope),
    save: (request,input) => invoke('save',request,input),
    beginRetire() { if (state === 'open') state = 'retiring'; },
    flush,
    async retire() { if (state === 'closed') return; state = 'retiring'; await flush(); state = 'closed'; },
    inspect() { return Object.freeze({ state, pending:pending.size }); },
    readRecovery() { return Object.freeze([...failures.values()].map(({operationId,scope,action}) => Object.freeze({operationId,scope,action}))); },
    resumeAdmission({request,operationId}) {
      const failure = failures.get(operationId);
      if (state !== 'retiring' || pending.size || !failure) throw editingError('NATIVE_EDIT_RECOVERY','原编辑失败尚不满足明确恢复条件');
      current(request,failure.scope,'save','resume-admission');
      state = 'open';
    },
    isCommittedFailure(error) { return error !== null && typeof error === 'object' && committedFailures.has(error); },
    isUnknownFailure(error) { return error !== null && typeof error === 'object' && unknownFailures.has(error); },
  });
}

/** Validate the public cross-process editor boundary; never reconstruct full native. */
function validateNativeEditingDto(value, scope) {
  const allowed = ['contract','scope','revision','fields','capabilities'];
  if (!object(value) || Object.keys(value).length !== allowed.length || allowed.some(key => !Object.hasOwn(value,key))
    || value.contract !== 'native-editing@1' || !isDeepStrictEqual(validateEditingScope(value.scope),scope)
    || typeof value.revision !== 'string' || !value.revision || !Array.isArray(value.fields)
    || !object(value.capabilities) || Object.keys(value.capabilities).sort().join(',') !== 'fields,operations'
    || !object(value.capabilities.fields) || !object(value.capabilities.operations)) throw editingError('NATIVE_EDIT_DTO','原编辑回执不是本范围的公开DTO');
  const ids = new Set();
  const definitions = new Map(fieldDefinitions(scope,{}).map(field => [field.id,field]));
  for (const field of value.fields) {
    if (!object(field) || typeof field.id !== 'string' || ids.has(field.id) || typeof field.present !== 'boolean'
      || !definitions.has(field.id)
      || typeof field.writable !== 'boolean' || Object.keys(field).some(key => !['id','present','value','writable'].includes(key))
      || Object.hasOwn(field,'value') !== field.present || value.capabilities.fields[field.id] !== field.writable) throw editingError('NATIVE_EDIT_DTO','原编辑字段回执无效');
    ids.add(field.id);
  }
  if (Object.keys(value.capabilities.fields).some(id => !ids.has(id)) || Object.values(value.capabilities.fields).some(value => typeof value !== 'boolean')
    || Object.keys(value.capabilities.operations).sort().join(',') !== 'grantScopedRegex,reloadPreview,selectPreset'
    || Object.values(value.capabilities.operations).some(value => typeof value !== 'boolean')) throw editingError('NATIVE_EDIT_DTO','原编辑能力回执无效');
}
