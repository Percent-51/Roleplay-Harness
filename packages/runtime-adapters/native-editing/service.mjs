import { isDeepStrictEqual } from 'node:util';
import { editingError, validateEditingScope, projectEditingFields, applyEditingChanges } from './fields.mjs';
import { createNativeEditingFailureOutcome } from './failure-outcome.mjs';

// Capture valid values now; defer uncloneable collection errors until the original
// field/type/shape validation reaches its value clone, after owner read and CAS.
function captureChanges(changes) {
  const failures = new WeakMap();
  const capture = change => {
    if (!change || (typeof change !== 'object' && typeof change !== 'function')) return change;
    const descriptors = Object.getOwnPropertyDescriptors(change);
    for (const key of Reflect.ownKeys(descriptors)) {
      const descriptor = descriptors[key];
      if (!Object.hasOwn(descriptor, 'value')) {
        try { descriptors[key] = { ...descriptor, value: change[key] }; delete descriptors[key].get; delete descriptors[key].set; }
        catch (error) { descriptors[key] = { enumerable: descriptor.enumerable, configurable: true, get() { throw error; } }; }
      }
    }
    const descriptor = descriptors.value;
    if (descriptor && Object.hasOwn(descriptor, 'value') && descriptor.value !== null && typeof descriptor.value === 'object') {
      let value;
      try { value = structuredClone(descriptor.value); }
      catch (error) { value = Array.isArray(descriptor.value) ? [] : {}; failures.set(value, error); }
      descriptors.value = { ...descriptor, value };
    }
    const prototype = Object.create(Object.getPrototypeOf(change));
    for (const key of ['id', 'delete']) {
      if (Object.hasOwn(descriptors, key)) continue;
      try { Object.defineProperty(prototype, key, { value: change[key] }); }
      catch (error) { Object.defineProperty(prototype, key, { get() { throw error; } }); }
    }
    return Object.create(prototype, descriptors);
  };
  const captured = Array.isArray(changes) ? [] : changes;
  if (Array.isArray(changes)) {
    try { for (const change of changes) captured.push(capture(change)); }
    catch (error) { captured.push({ get id() { throw error; } }); }
  }
  return { changes: captured, cloneValue(value) {
    if (value !== null && typeof value === 'object' && failures.has(value)) throw failures.get(value);
    return structuredClone(value);
  } };
}

/** Native owner is the sole persistence authority. No credential or whole-native DTO. */
export function createNativeEditingService({ owner }) {
  if (typeof owner?.readNative !== 'function' || typeof owner?.commitNative !== 'function') throw new TypeError('native read/commit owner required');
  const outcomes = createNativeEditingFailureOutcome();
  const dto = (scope, snapshot) => {
    if (typeof snapshot?.revision !== 'string' || !snapshot.revision || !snapshot.native || typeof snapshot.native !== 'object') throw editingError('NATIVE_EDIT_OWNER', '原owner没有有效revision/完整对象');
    const fields = projectEditingFields(scope, snapshot.native, snapshot.capabilities);
    // The owner keeps native/private metadata. Announce only the field gates
    // actually used by this service, never echo an arbitrary owner object.
    return { contract: 'native-editing@1', scope, revision: snapshot.revision, fields,
      ...(scope.runtimeId === 'agent-tavern' && scope.kind === 'card' && snapshot.native.fieldDiagnostics
        ? { fieldDiagnostics: structuredClone(snapshot.native.fieldDiagnostics) } : {}),
      ...(scope.runtimeId === 'agent-tavern' && scope.kind === 'card' && snapshot.worldbookDiagnostics
        ? { worldbookDiagnostics: structuredClone(snapshot.worldbookDiagnostics) } : {}),
      ...(scope.runtimeId === 'agent-tavern' && scope.kind === 'card' && snapshot.stateKeyDriftDiagnostics
        ? { stateKeyDriftDiagnostics: structuredClone(snapshot.stateKeyDriftDiagnostics) } : {}),
      capabilities: { fields: Object.fromEntries(fields.map(field => [field.id, field.writable])),
        operations: { selectPreset: false, grantScopedRegex: false, reloadPreview: false } } };
  };
  return Object.freeze({
    async read(input) {
      const scope = validateEditingScope(input);
      return dto(scope, await owner.readNative(scope));
    },
    async save({ scope: input, revision, changes }) {
      const scope = validateEditingScope(input), accepted = captureChanges(changes);
      const before = await owner.readNative(scope);
      dto(scope,before);
      if (before.revision !== revision) throw editingError('NATIVE_EDIT_CONFLICT', '原数据已变化，请先读回再编辑');
      const next = applyEditingChanges(scope,before.native,accepted.changes,before.capabilities,accepted.cloneValue);
      if (!next.changed) return dto(scope,before);
      let committed = false;
      try {
      await owner.commitNative({ scope, expectedRevision: revision, native: next.native });
      committed = true;
      const after = await owner.readNative(scope), result = dto(scope,after);
      const expected = new Map(projectEditingFields(scope,next.native,before.capabilities).map(field => [field.id,field]));
      for (const change of accepted.changes) {
        const actual = result.fields.find(field => field.id === change.id), intended = expected.get(change.id);
        if (actual.present !== intended.present || !isDeepStrictEqual(actual.value,intended.value)) {
          throw editingError('NATIVE_EDIT_READBACK','原保存已提交，但重读未采用明确字段值');
        }
      }
      return result;
      } catch (error) {
        if (committed || owner.isCommittedFailure?.(error) === true) outcomes.markCommitted(error);
        if (owner.isUnknownFailure?.(error) === true) outcomes.markUnknown(error);
        throw error;
      }
    },
    isCommittedFailure: outcomes.isCommittedFailure,
    isUnknownFailure: outcomes.isUnknownFailure,
  });
}
