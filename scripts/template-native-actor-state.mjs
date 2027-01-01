/**
 * template-native-actor-state@1
 *
 * Read-only bridge: real open TemplateSession + K11 ledger-template-state ->
 * caller-approved exact native-state top-level keys -> existing buildActorView(native).
 * No model, commit, second store, ledger reader copy or state algorithm copy.
 */
import { isDeepStrictEqual } from 'node:util';
import { readTemplateStateFromStore } from '../analysis/harness-v3-delivery/n1100-compat/K11/semantic-integration-2118/ledger-template-state.mjs';
import { buildActorView } from '../packages/harness-v1/agent-study/crew-contract.mjs';

export const CONTRACT = 'native-actor-state-view@1';

function fail(code, message, detail = undefined, cause = undefined) {
  const error = new Error(message, cause === undefined ? undefined : { cause });
  error.code = code;
  if (detail !== undefined) error.detail = detail;
  throw error;
}
function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
}
function clone(value) {
  return structuredClone(value);
}
function assertOpen(session) {
  if (session === null || typeof session !== 'object') fail('NATIVE_ACTOR_STATE_INPUT', 'session required');
  if (session.closed === true) fail('SESSION_CLOSED', 'session is closed');
  if (typeof session.instanceId !== 'string' || session.instanceId === ''
    || typeof session.packageId !== 'string' || session.packageId === ''
    || typeof session.packageDigest !== 'string' || session.packageDigest === ''
    || session.store === null || typeof session.store !== 'object'
    || typeof session.store.snapshot !== 'function') {
    fail('NATIVE_ACTOR_STATE_INPUT', 'open TemplateSession identity/store required');
  }
}
function snapshotOf(session) {
  try {
    return session.store.snapshot(session.instanceId);
  } catch (error) {
    if (error?.code) throw error;
    fail('NATIVE_ACTOR_STATE_READ_FAILED', 'session snapshot failed', { message: error?.message ?? String(error) }, error);
  }
}
function assertSessionBinding(session, snapshot, baseline) {
  if (session.closed === true) fail('SESSION_CLOSED', 'session is closed');
  if (session.instanceId !== baseline.instanceId || session.packageId !== baseline.packageId
    || session.packageDigest !== baseline.packageDigest) {
    fail('NATIVE_ACTOR_STATE_BINDING', 'session identity changed');
  }
  if (!snapshot || snapshot.instanceId !== baseline.instanceId) fail('NATIVE_ACTOR_STATE_BINDING', 'snapshot instance changed');
  if (snapshot.version !== baseline.version) {
    fail('NATIVE_ACTOR_STATE_HEAD_CHANGED', 'session head changed', { expected: baseline.version, actual: snapshot.version ?? null });
  }
}
function normalizeStateKeys(stateKeys) {
  if (!Array.isArray(stateKeys)) fail('NATIVE_ACTOR_STATE_INPUT', 'stateKeys must be an explicit array');
  const seen = new Set();
  return stateKeys.map((key, index) => {
    if (typeof key !== 'string' || key.trim() === '') fail('NATIVE_ACTOR_STATE_INPUT', `stateKeys[${index}] must be a non-blank string`);
    if (seen.has(key)) fail('NATIVE_ACTOR_STATE_DUPLICATE_KEY', `duplicate state key: ${key}`, { key });
    seen.add(key);
    return key;
  });
}
function ledgerError(error) {
  const thrown = new Error(error?.message ?? 'ledger read failed');
  thrown.code = error?.code ?? 'NATIVE_ACTOR_STATE_LEDGER_FAILED';
  if (Object.hasOwn(error ?? {}, 'detail')) thrown.detail = error.detail;
  if (Object.hasOwn(error ?? {}, 'cause')) thrown.cause = error.cause;
  throw thrown;
}

/**
 * @param {{session:object, model:object, sourceSha256:string, content:object,
 *   initial:object, actorId:string, stateKeys:string[], directorNote?:string}} input
 */
export function prepareNativeActorStateView({ session, model, sourceSha256, content, initial, actorId, stateKeys, directorNote = '' } = {}) {
  assertOpen(session);
  if (!isPlainObject(model) || typeof model.templateId !== 'string' || model.templateId.trim() === ''
    || !isPlainObject(model.initialState)) {
    fail('NATIVE_ACTOR_STATE_INPUT', 'model.templateId/initialState required');
  }
  if (typeof sourceSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(sourceSha256)) {
    fail('NATIVE_ACTOR_STATE_INPUT', 'sourceSha256 must be 64 lowercase hex');
  }
  if (!isPlainObject(content) || !isPlainObject(initial)) fail('NATIVE_ACTOR_STATE_INPUT', 'content/initial explicit objects required');
  if (typeof actorId !== 'string' || actorId.trim() === '') fail('NATIVE_ACTOR_STATE_INPUT', 'actorId required');
  if (typeof directorNote !== 'string') fail('NATIVE_ACTOR_STATE_INPUT', 'directorNote must be a string');
  const keys = normalizeStateKeys(stateKeys);
  const before = snapshotOf(session);
  if (!before || before.instanceId !== session.instanceId) fail('NATIVE_ACTOR_STATE_BINDING', 'session snapshot identity missing');
  const binding = Object.freeze({
    instanceId: session.instanceId, packageId: session.packageId, packageDigest: session.packageDigest,
    version: before.version
  });
  let visibleFacts = [];
  let ledger = null;
  if (keys.length > 0) {
    const read = readTemplateStateFromStore({
      store: session.store,
      projectId: session.packageId,
      instanceId: session.instanceId,
      model,
      sourceSha256,
      expectedPackageDigest: session.packageDigest
    });
    if (!read || read.ok !== true) ledgerError(read?.error);
    const value = read.value;
    if (!isPlainObject(value?.templateState)) fail('NATIVE_ACTOR_STATE_LEDGER_FAILED', 'ledger templateState invalid');
    const reported = value.ledger;
    if (!reported || reported.instanceId !== session.instanceId || reported.projectId !== session.packageId
      || reported.packageDigest !== session.packageDigest || reported.version !== before.version) {
      fail('NATIVE_ACTOR_STATE_LEDGER_DRIFT', 'ledger identity/version differs from current session', { reported,
        expected: binding });
    }
    const state = value.templateState;
    visibleFacts = keys.map(key => {
      if (!Object.hasOwn(state, key)) fail('NATIVE_ACTOR_STATE_KEY_MISSING', `native-state key missing: ${key}`, { key });
      return Object.freeze({ kind: 'native-state', key, value: clone(state[key]) });
    });
    ledger = Object.freeze({
      contract: reported.contract, version: reported.version, recordCount: reported.recordCount,
      sourceSha256: reported.sourceSha256, templateId: reported.templateId
    });
  }
  const view = buildActorView({ content, initial, actorId, visibleFacts, directorNote, native: true });
  const baselineView = clone(view);
  const maintainer = Object.freeze({
    contract: CONTRACT,
    actorId,
    stateKeys: Object.freeze([...keys]),
    sourceSha256,
    templateId: model.templateId,
    ...binding,
    ledger
  });
  function guard() {
    assertOpen(session);
    const current = snapshotOf(session);
    assertSessionBinding(session, current, binding);
    if (!isDeepStrictEqual(view, baselineView)) fail('NATIVE_ACTOR_STATE_VIEW_MUTATED', 'returned actor view was mutated');
    return true;
  }
  guard();
  return Object.freeze({ view, maintainer, guard });
}
