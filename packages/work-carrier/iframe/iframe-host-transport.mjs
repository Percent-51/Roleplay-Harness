/**
 * N1100-K10-IFRAME-HOST-TRANSPORT-CONSUMER-COMPLETE-0240
 * Platform-neutral Window message boundary in front of the existing
 * action-source-consumer (Node MessageChannel bridge). No runtime, no source execution.
 */
export const IFRAME_HOST_TRANSPORT_CONTRACT = 'iframe-host-transport@1';
export const IFRAME_HOST_MESSAGE_CONTRACT = 'iframe-host-message@1';

const HEX64 = /^[0-9a-f]{64}$/;
const ACK_KEYS = Object.freeze(['requestId', 'status', 'code', 'proposalId', 'actionId']);
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function fail(code, message) {
  throw Object.assign(new Error(message), { name: 'IframeHostTransportError', code });
}

function publicAck(value) {
  const ack = {};
  for (const key of ACK_KEYS) if (value?.[key] !== undefined) ack[key] = value[key];
  return Object.freeze(ack);
}

function rejected(requestId, code) {
  return publicAck({ requestId: typeof requestId === 'string' ? requestId : null, status: 'rejected', code });
}

function validateBinding(binding) {
  if (!isObject(binding)) fail('IFRAME_HOST_BINDING_INVALID', 'binding object required');
  for (const key of ['projectId', 'instanceId']) {
    if (typeof binding[key] !== 'string' || binding[key] === '') fail('IFRAME_HOST_BINDING_INVALID', `binding.${key} required`);
  }
  if (typeof binding.sourceSha256 !== 'string' || !HEX64.test(binding.sourceSha256)) fail('IFRAME_HOST_BINDING_INVALID', 'binding.sourceSha256 must be 64 lowercase hex');
  if (binding.turnId !== null && (typeof binding.turnId !== 'string' || binding.turnId === '')) fail('IFRAME_HOST_BINDING_INVALID', 'binding.turnId must be a string or null');
  if (!Number.isSafeInteger(binding.generation) || binding.generation < 0) fail('IFRAME_HOST_BINDING_INVALID', 'binding.generation must be a non-negative safe integer');
}

function validateLifecycle(lifecycle) {
  if (!isObject(lifecycle)) fail('IFRAME_HOST_LIFECYCLE_INVALID', 'lifecycle object required');
  if (typeof lifecycle.instanceId !== 'string' || lifecycle.instanceId === '') fail('IFRAME_HOST_LIFECYCLE_INVALID', 'lifecycle.instanceId required');
  if (!Number.isSafeInteger(lifecycle.generation) || lifecycle.generation < 0) fail('IFRAME_HOST_LIFECYCLE_INVALID', 'lifecycle.generation must be a non-negative safe integer');
  if (typeof lifecycle.disposed !== 'boolean') fail('IFRAME_HOST_LIFECYCLE_INVALID', 'lifecycle.disposed must be boolean');
}

function validateOriginPolicy(policy) {
  if (!isObject(policy)) fail('IFRAME_HOST_ORIGIN_POLICY_INVALID', 'originPolicy required');
  if (policy.mode === 'opaque') return Object.freeze({ mode: 'opaque' });
  if (policy.mode !== 'exact') fail('IFRAME_HOST_ORIGIN_POLICY_INVALID', 'originPolicy.mode must be exact or opaque');
  if (!Array.isArray(policy.origins) || policy.origins.length === 0) fail('IFRAME_HOST_ORIGIN_POLICY_INVALID', 'exact originPolicy.origins must be a non-empty array');
  const origins = [];
  for (const origin of policy.origins) {
    if (typeof origin !== 'string' || origin === '' || origin === '*') fail('IFRAME_HOST_ORIGIN_POLICY_INVALID', 'exact origins must be explicit, non-wildcard strings');
    origins.push(origin);
  }
  return Object.freeze({ mode: 'exact', origins: Object.freeze(origins) });
}

function validateConsumer(consumer) {
  if (!isObject(consumer) || typeof consumer.selfSend !== 'function' || typeof consumer.confirm !== 'function') {
    fail('IFRAME_HOST_CONSUMER_INVALID', 'consumer.selfSend and consumer.confirm required');
  }
}

function bindingKey(binding) {
  return [binding.projectId, binding.instanceId, binding.sourceSha256, binding.turnId, binding.generation].join('\u0000');
}

function validateEventTarget(target) {
  if (!isObject(target) || typeof target.addEventListener !== 'function' || typeof target.removeEventListener !== 'function') {
    fail('IFRAME_HOST_EVENT_TARGET_INVALID', 'eventTarget must support addEventListener/removeEventListener');
  }
}

export const IFRAME_HOST_WRITE_GUARD_CONTRACT = 'iframe-host-write-guard@1';

function copyBinding(binding) {
  validateBinding(binding);
  return Object.freeze({
    projectId: binding.projectId,
    instanceId: binding.instanceId,
    sourceSha256: binding.sourceSha256,
    turnId: binding.turnId,
    generation: binding.generation
  });
}

export function createHostWriteGuard({ binding, lifecycle } = {}) {
  if (!isObject(binding)) fail('IFRAME_HOST_BINDING_INVALID', 'write guard requires an initial binding');
  if (!isObject(lifecycle)) fail('IFRAME_HOST_LIFECYCLE_INVALID', 'write guard requires the live lifecycle object');
  validateLifecycle(lifecycle);
  let expectedBinding = copyBinding(binding);
  let expectedKey = bindingKey(expectedBinding);
  let lifecycleRef = lifecycle;
  let lease = 0;
  let disposed = false;

  function liveError() {
    if (disposed) return 'IFRAME_HOST_TRANSPORT_DISPOSED';
    if (lifecycleRef !== undefined) {
      if (lifecycleRef.disposed === true) return 'IFRAME_HOST_TRANSPORT_DISPOSED';
      if (lifecycleRef.instanceId !== expectedBinding.instanceId) return 'IFRAME_HOST_TRANSPORT_STALE_BINDING';
      if (lifecycleRef.generation !== expectedBinding.generation) return 'IFRAME_HOST_TRANSPORT_STALE_BINDING';
    }
    return null;
  }

  return Object.freeze({
    contract: IFRAME_HOST_WRITE_GUARD_CONTRACT,
    rebind(nextBinding, nextLifecycle) {
      if (disposed) fail('IFRAME_HOST_TRANSPORT_DISPOSED', 'write guard disposed');
      if (nextLifecycle !== undefined) validateLifecycle(nextLifecycle);
      expectedBinding = copyBinding(nextBinding);
      expectedKey = bindingKey(expectedBinding);
      if (nextLifecycle !== undefined) lifecycleRef = nextLifecycle;
      lease += 1;
      return Object.freeze({ lease, bindingKey: expectedKey });
    },
    dispose() { disposed = true; },
    capture() { return Object.freeze({ lease, bindingKey: expectedKey, binding: expectedBinding }); },
    assertLive(capturedLease, capturedKey) {
      if (capturedLease !== undefined && capturedLease !== lease) fail('IFRAME_HOST_TRANSPORT_STALE_BINDING', 'write guard lease was revoked');
      if (capturedKey !== undefined && capturedKey !== expectedKey) fail('IFRAME_HOST_TRANSPORT_STALE_BINDING', 'write guard binding changed');
      const live = liveError();
      if (live !== null) fail(live, 'write guard is not live for the confirmed binding');
      return true;
    },
    expectedKey() { return expectedKey; },
    binding() { return expectedBinding; },
    lease() { return lease; },
    isDisposed() { return disposed; }
  });
}

export function guardDraftController({ controller, guard, binding } = {}) {
  if (!isObject(controller) || typeof controller.applyDraftSet !== 'function') fail('IFRAME_HOST_CONTROLLER_INVALID', 'controller.applyDraftSet required');
  if (!isObject(guard) || typeof guard.capture !== 'function' || typeof guard.assertLive !== 'function' || typeof guard.expectedKey !== 'function') {
    fail('IFRAME_HOST_WRITE_GUARD_INVALID', 'write guard with capture/assertLive required');
  }
  if (!isObject(binding)) fail('IFRAME_HOST_BINDING_INVALID', 'guardDraftController requires the binding it wraps');
  const captured = guard.capture();
  const capturedBinding = copyBinding(binding);
  const capturedKey = bindingKey(capturedBinding);
  return Object.freeze({
    applyDraftSet(text) {
      guard.assertLive(captured.lease, capturedKey);
      if (guard.expectedKey() !== capturedKey) fail('IFRAME_HOST_TRANSPORT_STALE_BINDING', 'controller write belongs to a stale binding');
      return controller.applyDraftSet(text);
    },
    getDraft() { return typeof controller.getDraft === 'function' ? controller.getDraft() : undefined; },
    binding() { return capturedBinding; }
  });
}
export function createIframeHostTransport({ eventTarget, expectedSourceWindow, originPolicy, binding, consumer, lifecycle, onAck, onError, writeGuard } = {}) {
  validateEventTarget(eventTarget);
  if (!isObject(expectedSourceWindow)) fail('IFRAME_HOST_FRAME_REQUIRED', 'expectedSourceWindow/object frame identity required');
  if (!isObject(binding)) fail('IFRAME_HOST_BINDING_INVALID', 'binding required');
  validateBinding(binding);
  validateLifecycle(lifecycle);
  validateConsumer(consumer);
  if (onAck !== undefined && typeof onAck !== 'function') fail('IFRAME_HOST_CALLBACK_INVALID', 'onAck must be a function');
  if (onError !== undefined && typeof onError !== 'function') fail('IFRAME_HOST_CALLBACK_INVALID', 'onError must be a function');
  if (writeGuard !== undefined && (!isObject(writeGuard) || typeof writeGuard.rebind !== 'function' || typeof writeGuard.dispose !== 'function' || typeof writeGuard.assertLive !== 'function' || typeof writeGuard.expectedKey !== 'function')) {
    fail('IFRAME_HOST_WRITE_GUARD_INVALID', 'writeGuard must expose rebind/dispose/assertLive/expectedKey');
  }
  if (writeGuard !== undefined && writeGuard.expectedKey() !== bindingKey(binding)) {
    fail('IFRAME_HOST_TRANSPORT_STALE_BINDING', 'write guard binding differs from transport binding');
  }

  let currentBinding = binding;
  let currentConsumer = consumer;
  let currentLifecycle = lifecycle;
  let currentWindow = expectedSourceWindow;
  let currentOriginPolicy = validateOriginPolicy(originPolicy);
  let epoch = 0;
  let disposed = false;
  const pending = new Map();
  let lastError = null;

  function reportError(error) {
    lastError = error;
    if (onError !== undefined) {
      try { onError(error); } catch (callbackError) { lastError = callbackError; }
    }
  }

  function safeOnAck(ack) {
    if (onAck === undefined) return;
    try { onAck(ack); } catch (error) { reportError(error); }
  }

  function guardError() {
    if (writeGuard === undefined) return null;
    try { writeGuard.assertLive(); } catch (error) { return error?.code ?? 'IFRAME_HOST_WRITE_GUARD_INVALID'; }
    if (writeGuard.expectedKey() !== bindingKey(currentBinding)) return 'IFRAME_HOST_TRANSPORT_STALE_BINDING';
    return null;
  }

  function lifecycleError() {
    if (currentLifecycle.disposed === true) return 'IFRAME_HOST_TRANSPORT_DISPOSED';
    if (currentLifecycle.instanceId !== currentBinding.instanceId) return 'IFRAME_HOST_TRANSPORT_STALE_BINDING';
    if (currentLifecycle.generation !== currentBinding.generation) return 'IFRAME_HOST_TRANSPORT_STALE_BINDING';
    return null;
  }

  function originAllowed(origin) {
    if (currentOriginPolicy.mode === 'opaque') return origin === 'null' || origin === null;
    return typeof origin === 'string' && currentOriginPolicy.origins.includes(origin);
  }

  function validateMessageEvent(event) {
    if (!isObject(event) || event.type !== 'message') return { code: 'IFRAME_HOST_EVENT_INVALID' };
    if (event.source !== currentWindow) return { code: 'IFRAME_HOST_SOURCE_MISMATCH' };
    if (!originAllowed(event.origin)) return { code: 'IFRAME_HOST_ORIGIN_MISMATCH' };
    const data = event.data;
    if (!isObject(data) || data.contract !== IFRAME_HOST_MESSAGE_CONTRACT) return { code: 'IFRAME_HOST_MESSAGE_CONTRACT_INVALID' };
    if (data.type === 'user-click') return { code: 'IFRAME_HOST_USER_CLICK_UNTRUSTED' };
    if (data.type !== 'self-send') return { code: 'IFRAME_HOST_MESSAGE_TYPE_UNSUPPORTED' };
    if (typeof data.requestId !== 'string' || data.requestId === '') return { code: 'IFRAME_HOST_REQUEST_ID_INVALID' };
    if (typeof data.selectionId !== 'string' || data.selectionId === '') return { code: 'IFRAME_HOST_SELECTION_ID_INVALID' };
    return { requestId: data.requestId, selectionId: data.selectionId };
  }

  async function receive(event) {
    if (disposed) return rejected(null, 'IFRAME_HOST_TRANSPORT_DISPOSED');
    const parsed = validateMessageEvent(event);
    if (parsed.code !== undefined) return rejected(null, parsed.code);
    const requestId = parsed.requestId;
    const startEpoch = epoch;
    const startKey = bindingKey(currentBinding);
    const lifecycleIssue = lifecycleError();
    if (lifecycleIssue !== null) return rejected(requestId, lifecycleIssue);
    const guardIssue = guardError();
    if (guardIssue !== null) return rejected(requestId, guardIssue);

    let proposal;
    try {
      proposal = await currentConsumer.selfSend(parsed.selectionId);
    } catch (error) {
      return rejected(requestId, error?.code ?? 'IFRAME_HOST_CONSUMER_ERROR');
    }
    if (disposed) return rejected(requestId, 'IFRAME_HOST_TRANSPORT_DISPOSED');
    if (startEpoch !== epoch || startKey !== bindingKey(currentBinding)) {
      return rejected(requestId, 'IFRAME_HOST_TRANSPORT_STALE_BINDING');
    }
    const lifecycleAfter = lifecycleError();
    if (lifecycleAfter !== null) return rejected(requestId, lifecycleAfter);
    const guardAfter = guardError();
    if (guardAfter !== null) return rejected(requestId, guardAfter);
    if (!isObject(proposal) || typeof proposal.proposalId !== 'string' || proposal.proposalId === '') {
      return rejected(requestId, 'IFRAME_HOST_PROPOSAL_INVALID');
    }
    const actionId = typeof proposal.actionId === 'string' ? proposal.actionId : parsed.selectionId;
    pending.set(proposal.proposalId, Object.freeze({ proposalId: proposal.proposalId, requestId, actionId, epoch: startEpoch, bindingKey: startKey }));
    const ack = publicAck({ requestId, status: 'proposal-pending', proposalId: proposal.proposalId, actionId });
    safeOnAck(ack);
    return ack;
  }

  async function confirm({ proposalId, actionId } = {}) {
    if (disposed) fail('IFRAME_HOST_TRANSPORT_DISPOSED', 'host transport disposed');
    const lifecycleIssue = lifecycleError();
    if (lifecycleIssue !== null) fail(lifecycleIssue, 'host transport binding is stale/disposed');
    const tracked = pending.get(proposalId);
    if (tracked === undefined) fail('IFRAME_HOST_PROPOSAL_UNKNOWN', 'proposal is not pending at this transport layer');
    if (tracked.epoch !== epoch || tracked.bindingKey !== bindingKey(currentBinding)) fail('IFRAME_HOST_TRANSPORT_STALE_BINDING', 'proposal belongs to an old binding');
    const expected = Object.freeze({ bindingKey: tracked.bindingKey, epoch: tracked.epoch, lifecycleGeneration: currentLifecycle.generation, instanceId: currentLifecycle.instanceId });
    const result = await currentConsumer.confirm({ proposalId, actionId: actionId === undefined ? tracked.actionId : actionId, expected });
    if (disposed) fail('IFRAME_HOST_TRANSPORT_DISPOSED', 'host transport disposed during confirm');
    if (tracked.epoch !== epoch || tracked.bindingKey !== bindingKey(currentBinding)) fail('IFRAME_HOST_TRANSPORT_STALE_BINDING', 'binding changed during confirm');
    const lifecycleAfter = lifecycleError();
    if (lifecycleAfter !== null) fail(lifecycleAfter, 'binding changed during confirm');
    const guardIssue = guardError();
    if (guardIssue !== null) fail(guardIssue, 'write guard rejected stale confirm');
    pending.delete(proposalId);
    return result;
  }

  function rebind(next = {}) {
    if (disposed) fail('IFRAME_HOST_TRANSPORT_DISPOSED', 'host transport disposed');
    const nextBinding = next.binding ?? currentBinding;
    const nextConsumer = next.consumer;
    const nextFactory = next.consumerFactory;
    const nextWindow = next.expectedSourceWindow;
    const nextLifecycle = next.lifecycle ?? currentLifecycle;
    if (nextConsumer === undefined && typeof nextFactory !== 'function') fail('IFRAME_HOST_CONSUMER_INVALID', 'rebind requires a consumer or consumerFactory for the new binding');
    if (nextConsumer !== undefined) validateConsumer(nextConsumer);
    if (nextFactory !== undefined && typeof nextFactory !== 'function') fail('IFRAME_HOST_CONSUMER_INVALID', 'consumerFactory must be a function');
    if (!isObject(nextWindow)) fail('IFRAME_HOST_FRAME_REQUIRED', 'rebind requires the new frame identity');
    validateBinding(nextBinding);
    validateLifecycle(nextLifecycle);
    const nextPolicy = validateOriginPolicy(next.originPolicy ?? currentOriginPolicy);
    epoch += 1;
    currentBinding = nextBinding;
    currentLifecycle = nextLifecycle;
    currentWindow = nextWindow;
    currentOriginPolicy = nextPolicy;
    if (writeGuard !== undefined) writeGuard.rebind(currentBinding, currentLifecycle);
    if (typeof nextFactory === 'function') {
      const produced = nextFactory({ binding: currentBinding, lifecycle: currentLifecycle });
      validateConsumer(produced);
      currentConsumer = produced;
    } else {
      currentConsumer = nextConsumer;
    }
    pending.clear();
    return Object.freeze({ status: 'rebound', epoch });
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    epoch += 1;
    pending.clear();
    if (writeGuard !== undefined) { try { writeGuard.dispose(); } catch (error) { reportError(error); } }
    try { eventTarget.removeEventListener('message', listener); } catch (error) { reportError(error); }
  }

  const listener = event => {
    receive(event).then(ack => {
      if (ack?.status === 'rejected') safeOnAck(ack);
    }).catch(error => reportError(error));
  };
  eventTarget.addEventListener('message', listener);

  return Object.freeze({
    contract: IFRAME_HOST_TRANSPORT_CONTRACT,
    receive,
    confirm,
    rebind,
    dispose,
    pendingCount: () => pending.size,
    binding: () => Object.freeze({ ...currentBinding }),
    originPolicy: () => currentOriginPolicy,
    getLastError: () => lastError,
    isDisposed: () => disposed
  });
}
