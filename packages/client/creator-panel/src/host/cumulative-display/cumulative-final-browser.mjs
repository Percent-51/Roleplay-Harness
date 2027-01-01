/**
 * Browser-safe cumulative final helpers (NO node imports; safe to bundle into the parent page).
 *
 * The parent page is the only consumer allowed to bridge the two additive opaque-origin frames:
 * - `isTrustedMapMessage(event, mapIframe)` must pass before any map frame message is used;
 * - `appendMapIntentToDraft` appends the accepted exact source travel text to the ONE existing
 *   controller draft through the additive `appendDraft` (keeps edit/echo/binding checks) and never
 *   submits or writes world state.
 *
 * One accepted map event has ONE public identity: raw `(generation,intentId)`. The callback and the
 * `acceptMapMessage` return are two views of the same event; whichever view appends first consumes the
 * public identity and any later delivery of the other view is duplicate-only. The accepted object also
 * carries its ORIGINAL display lifecycle (map session/generation) and binding; a caller helper that is
 * given a current binding with display authorization fields rejects a retired accepted view.
 *
 * The real patched controller has a NON-THROW rejection contract: `appendDraft` returns the old
 * draft and records `getDraftOp() -> {status:'rejected', code:...}`. The helper consumes that result:
 * only a real `status:'ok'` append records success/dedupe; rejection/duplicate are reported as such
 * and a failed key is not consumed, so a corrected retry can succeed.
 */
export const MAP_TRAVEL_INTENT_CONTRACT = 'c01-map-travel-intent@1';
export const CUMULATIVE_MAP_IFRAME_MESSAGE_CONTRACT = 'c01-map-frame-intent@1';

const DEDUPE = new WeakMap();
const fail = (code, message) => { throw Object.assign(new Error(message), { code }); };
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isText = value => typeof value === 'string' && value.trim() !== '';
const reject = (code, detail = {}, message = 'map intent append was rejected') => Object.freeze({
  appended: false, rejected: true, code, text: typeof detail.text === 'string' ? detail.text : null,
  intentId: typeof detail.intentId === 'string' ? detail.intentId : null, ...detail, message,
});

export function isTrustedMapMessage(event, mapIframe) {
  return isObject(event) && mapIframe !== null && typeof mapIframe === 'object'
    && event.source === mapIframe.contentWindow && event.origin === 'null';
}

/** Stable public idempotency identity for one accepted map event. */
export function mapIntentIdentity(intent, explicitIntentId = null) {
  if (!isObject(intent) || intent.contract !== MAP_TRAVEL_INTENT_CONTRACT) {
    fail('CUMULATIVE_MAP_INTENT', 'accepted map travel intent required');
  }
  if (isText(intent.intentKey)) return intent.intentKey;
  if (Number.isSafeInteger(intent.generation) && isText(intent.intentId)) return String(intent.generation) + ':' + intent.intentId;
  if (Number.isSafeInteger(intent.rawGeneration) && isText(intent.rawIntentId)) return String(intent.rawGeneration) + ':' + intent.rawIntentId;
  if (isText(explicitIntentId)) return explicitIntentId;
  fail('CUMULATIVE_MAP_INTENT_KEY', 'accepted map intent must retain its raw (generation,intentId) identity');
}

function currentBindingIssue(controller, binding) {
  if (!isObject(binding)) return 'CUMULATIVE_MAP_INTENT_BINDING';
  if (typeof controller?.getDraftBinding !== 'function') return null;
  let live = null;
  try { live = controller.getDraftBinding(); } catch { return 'CUMULATIVE_MAP_INTENT_BINDING'; }
  if (live === null || live === undefined) return 'CUMULATIVE_MAP_INTENT_BINDING';
  if (live.active === false) return 'CUMULATIVE_MAP_INTENT_STALE';
  if (typeof live.projectId === 'string' && live.projectId !== '' && live.projectId !== binding.projectId) return 'CUMULATIVE_MAP_INTENT_STALE';
  if (typeof live.instanceId === 'string' && live.instanceId !== '' && live.instanceId !== binding.instanceId) return 'CUMULATIVE_MAP_INTENT_STALE';
  return null;
}

/** If the caller supplies the current display authorization, a retired accepted view must not revive. */
function displayAuthorizationIssue(intent, binding) {
  if (binding.displaySessionId != null && intent.displaySessionId !== binding.displaySessionId) return 'CUMULATIVE_MAP_INTENT_STALE';
  if (binding.displayGeneration != null && intent.displayGeneration !== binding.displayGeneration) return 'CUMULATIVE_MAP_INTENT_STALE';
  const acceptedHostGeneration = intent.binding?.hostLifecycleGeneration;
  if (binding.hostLifecycleGeneration != null && acceptedHostGeneration != null
    && acceptedHostGeneration !== binding.hostLifecycleGeneration) return 'CUMULATIVE_MAP_INTENT_STALE';
  const guard = binding.hostLifecycleGuard;
  const canReadGuard = (guard !== null && guard !== undefined)
    && (typeof guard === 'function' || typeof guard.read === 'function');
  // A serialized browser guard has no executable read method; the browser integration must supply
  // a live guard or the typed lifecycle authorization parameter. Never treat a serialized dead
  // guard as a live current authorization.
  if (canReadGuard) {
    let live = null;
    try {
      live = typeof guard.read === 'function' ? guard.read() : guard();
    } catch { return 'CUMULATIVE_MAP_INTENT_STALE'; }
    if (!isObject(live) || live.open !== true) return 'CUMULATIVE_MAP_INTENT_STALE';
    if (live.generation != null) {
      const acceptedGeneration = intent.binding?.hostLifecycleGeneration ?? intent.hostLifecycleGeneration ?? null;
      if (acceptedGeneration != null && live.generation !== acceptedGeneration) return 'CUMULATIVE_MAP_INTENT_STALE';
    }
  }
  return null;
}
function readControllerOp(controller) {
  if (typeof controller?.getDraftOp !== 'function') return null;
  try {
    const op = controller.getDraftOp();
    return isObject(op) && typeof op.status === 'string' ? op : null;
  } catch { return null; }
}

/**
 * @returns {Readonly<{appended:boolean,intentId:string|null,text:string,duplicate?:boolean,rejected?:boolean,code?:string}>}
 * never returns `appended:true` unless the real controller's append operation is actually OK.
 */
export function appendMapIntentToDraft({ intent, controller, binding, intentId = null } = {}) {
  if (!isObject(intent) || intent.contract !== MAP_TRAVEL_INTENT_CONTRACT) {
    return reject('CUMULATIVE_MAP_INTENT', { intentId: null }, 'accepted map travel intent required');
  }
  if (intent.submits !== false || intent.requiresExistingController !== true) {
    return reject('CUMULATIVE_MAP_INTENT_DRAFT_ONLY', { intentId: null }, 'map intent must be draft-only');
  }
  if (typeof intent.text !== 'string' || !intent.text.startsWith('【前往】') || intent.text.length <= '【前往】'.length) {
    return reject('CUMULATIVE_MAP_INTENT_TEXT', { intentId: null }, 'map intent text must be the exact source travel text');
  }
  let key = null;
  try { key = mapIntentIdentity(intent, intentId); } catch (error) { return reject(error.code ?? 'CUMULATIVE_MAP_INTENT_KEY', {}, String(error.message ?? error)); }
  if (!isObject(binding) || typeof controller?.appendDraft !== 'function') {
    return reject('CUMULATIVE_MAP_INTENT_CONTROLLER', { intentId: key }, 'existing cumulative controller with appendDraft required');
  }
  const bindingIssue = currentBindingIssue(controller, binding);
  if (bindingIssue !== null) return reject(bindingIssue, { intentId: key }, 'the controller binding is no longer current');
  const displayIssue = displayAuthorizationIssue(intent, binding);
  if (displayIssue !== null) return reject(displayIssue, { intentId: key }, 'the accepted map display generation is no longer current');
  let seen = DEDUPE.get(controller);
  if (!seen) { seen = new Set(); DEDUPE.set(controller, seen); }
  if (seen.has(key)) {
    return Object.freeze({ appended: false, duplicate: true, code: 'CUMULATIVE_MAP_INTENT_DUPLICATE', intentId: key, text: intent.text });
  }
  let returned = null;
  try {
    returned = controller.appendDraft({
      projectId: binding.projectId, instanceId: binding.instanceId,
      requestId: binding.requestId ?? null, turnId: binding.turnId ?? null,
      text: intent.text, intentId: key,
    });
  } catch (error) {
    return reject('CUMULATIVE_MAP_INTENT_APPEND_FAILED', { intentId: key, text: intent.text, errorCode: error?.code ?? null }, String(error?.message ?? error));
  }
  const op = readControllerOp(controller);
  if (op !== null) {
    if (op.status === 'ok') {
      if (isText(op.intentId) && op.intentId !== key) {
        return reject('CUMULATIVE_MAP_INTENT_CONFLICT', { intentId: key, text: intent.text, controllerOp: op }, 'controller reported a different append identity');
      }
      seen.add(key);
      return Object.freeze({ appended: true, intentId: key, intentKey: key, text: intent.text, controllerStatus: op.status, controllerCode: null });
    }
    if (op.status === 'duplicate') {
      return Object.freeze({ appended: false, duplicate: true, code: 'CUMULATIVE_MAP_INTENT_DUPLICATE', intentId: key, text: intent.text, controllerStatus: op.status });
    }
    return reject(op.code !== null && op.code !== undefined ? String(op.code) : 'CUMULATIVE_MAP_INTENT_REJECTED',
      { intentId: key, text: intent.text, controllerStatus: op.status, controllerCode: op.code ?? null },
      'controller rejected the draft append: ' + String(op.code ?? op.status));
  }
  // Generic controller without the additive getDraftOp: no throw is the only available success signal.
  if (isObject(returned) && typeof returned.status === 'string' && returned.status !== 'ok') {
    return reject(returned.code !== null && returned.code !== undefined ? String(returned.code) : 'CUMULATIVE_MAP_INTENT_REJECTED', { intentId: key, text: intent.text, controllerStatus: returned.status });
  }
  seen.add(key);
  return Object.freeze({ appended: true, intentId: key, intentKey: key, text: intent.text });
}
