import { isDeepStrictEqual } from 'node:util';
import { isAbsolute } from 'node:path';

const fail = code => Object.assign(new Error(code), { code });
const copy = value => structuredClone(value);
const freeze = value => {
  if (value && typeof value === 'object') { for (const child of Object.values(value)) freeze(child); Object.freeze(value); }
  return value;
};

export const MIDTERM_DSH_PLAYER_ATTACHMENT_ACTION_FORMAT = 'midterm-dsh-player-action@2';
const exactKeys = (value, keys) => value && typeof value === 'object' && !Array.isArray(value)
  && Object.getPrototypeOf(value) === Object.prototype && isDeepStrictEqual(Object.keys(value).sort(), keys);
/** Ordered durable file input only; no receipt resolution, file IO or normalization. */
export function isNativePlayerAttachmentInput(input) {
  return Array.isArray(input) && input.length > 0 && input.some(block => block?.type === 'file')
    && Array.from(input).every(block => {
      if (block?.type === 'text') return exactKeys(block, ['text', 'type']) && typeof block.text === 'string';
      const ref = block?.attachment;
      return block?.type === 'file' && exactKeys(block, ['attachment', 'type'])
        && exactKeys(ref, ['attachmentId', 'bytes', 'name']) && typeof ref.attachmentId === 'string'
        && /^sha256:[a-f0-9]{64}$/u.test(ref.attachmentId)
        && typeof ref.name === 'string' && !!ref.name.trim() && !/[\/\\\u0000-\u001f\u007f<>:"|?*]/u.test(ref.name)
        && !['.', '..'].includes(ref.name) && Number.isSafeInteger(ref.bytes) && ref.bytes >= 0;
    });
}
/** Same contentText projection as the original index; full input remains the identity. */
export const nativePlayerInputText = input => input.map(block => block.type === 'text' ? block.text : '')
  .filter(Boolean).join('\n').trim();

function waitWithSignal(promise, signal) {
  let abort;
  const cancelled = new Promise((_, reject) => {
    abort = () => reject(signal.reason);
    if (signal.aborted) abort();
    else signal.addEventListener('abort', abort, { once: true });
  });
  return Promise.race([promise, cancelled]).finally(() => signal.removeEventListener('abort', abort));
}

/** Optional trusted engineering adapter. Creates no grant, model connection,
 * Session or default file path. The existing authority owns every fetch claim. */
export function createNativePlayerActionPreparation({ admission, expectedAction, prepareAction, createAuthority } = {}) {
  if (admission?.mode === 'inspect') {
    if (typeof createAuthority !== 'function') throw new TypeError('Original inspection authority required');
    return createAuthority({ admission }); // Preserve inspect without a player action or preparation callback.
  }
  if (typeof prepareAction !== 'function' || typeof createAuthority !== 'function' || !admission || !expectedAction)
    throw new TypeError('Captured admission, expected player action, preparation and original authority required');
  const expected = freeze(copy(expectedAction)), admitted = freeze(copy(admission));
  const keys = ['expiresAt', 'format', 'id', 'installation', 'instanceRoot', 'maxResponses', 'requestId', 'runRoot', 'sessionId', 'text', 'workId'];
  const attachment = expected.format === MIDTERM_DSH_PLAYER_ATTACHMENT_ACTION_FORMAT;
  if (!isDeepStrictEqual(Object.keys(expected).sort(), attachment ? [...keys, 'input'].sort() : keys)
    || !(attachment ? isNativePlayerAttachmentInput(expected.input) && expected.text === nativePlayerInputText(expected.input)
      : expected.format === 'midterm-dsh-player-action@1' && typeof expected.text === 'string' && expected.text.trim())
    || !['preview', 'use'].includes(admitted.mode)
    || !['installation', 'instanceRoot', 'runRoot'].every(key => isAbsolute(expected[key]) && expected[key] === admitted[key])
    || !['id', 'workId', 'sessionId', 'requestId'].every(key => typeof expected[key] === 'string' && expected[key].trim())
    || !Number.isSafeInteger(expected.expiresAt) || !Number.isSafeInteger(expected.maxResponses) || expected.maxResponses < 1)
    throw new TypeError('Complete fixed expected action required; native event/document fields are captured later');
  const retired = new AbortController();
  let pending, intent, authority, failure, retirementFailure, stopped = false;
  const current = () => {
    if (failure) throw failure;
    if (stopped) throw fail('DSHT_PLAYER_ACTION_PREPARATION_RETIRED');
  };
  function capture(scope, options) {
    const action = scope?.parentAction;
    if (scope?.kind !== 'foreground' || typeof scope.assertCurrent !== 'function'
      || !(options?.signal instanceof AbortSignal) || scope.sessionId !== expected.sessionId
      || options.sessionId !== expected.sessionId || scope.requestId !== expected.requestId
      || action?.parentSessionId !== expected.sessionId || action.requestId !== expected.requestId
      || (attachment ? !isDeepStrictEqual(action.input, expected.input) : Object.hasOwn(action, 'input'))
      || action.text !== expected.text || action.binding?.workId !== expected.workId
      || action.binding?.sessionId !== expected.sessionId)
      throw fail('DSHT_PLAYER_ACTION_PREPARATION_SOURCE');
    return freeze({ ...copy(expected), binding: copy(action.binding), turn: action.turn,
      startSeq: action.startSeq, inputSeq: action.inputSeq });
  }
  async function begin(scope, options) {
    current(); options.signal.throwIfAborted();
    if (await scope.assertCurrent() !== true) throw fail('DSHT_PLAYER_ACTION_PREPARATION_SOURCE');
    current(); options.signal.throwIfAborted();
    intent = capture(scope, options);
    const source = copy(scope.parentAction);
    const signal = AbortSignal.any([options.signal, retired.signal]);
    await waitWithSignal(Promise.resolve().then(() => {
      current(); signal.throwIfAborted();
      return prepareAction({ intent, signal });
    }), signal);
    current(); signal.throwIfAborted();
    if (await scope.assertCurrent() !== true) throw fail('DSHT_PLAYER_ACTION_PREPARATION_SOURCE');
    current(); signal.throwIfAborted();
    if (!isDeepStrictEqual(scope.parentAction, source) || !isDeepStrictEqual(capture(scope, options), intent))
      throw fail('DSHT_PLAYER_ACTION_PREPARATION_SOURCE');
    // prepareAction may publish this intent and wait for main's actual grant;
    // it cannot return a replacement or itself authorize the model request.
    const original = createAuthority({ admission: admitted, intent });
    if (!original || typeof original.beforeFetch !== 'function' || typeof original.onInvocation !== 'function'
      || typeof original.deregister !== 'function') throw new TypeError('Original synchronous fetch authority required');
    authority = original;
    return authority;
  }
  return Object.freeze({
    async beforeFetch(scope, options) {
      current();
      if (authority) return authority.beforeFetch(scope, options);
      let original;
      try {
        if (!(options?.signal instanceof AbortSignal)) throw fail('DSHT_PLAYER_ACTION_PREPARATION_SOURCE');
        if (!pending) pending = begin(scope, options);
        original = await waitWithSignal(pending, AbortSignal.any([options.signal, retired.signal]));
        current();
      } catch (error) { failure ??= error; throw error; }
      return original.beforeFetch(scope, options); // Post-preparation errors retain the original per-call semantics.
    },
    onInvocation(dto) {
      current();
      if (!authority) throw fail('DSHT_PLAYER_ACTION_PREPARATION_PENDING');
      return authority.onInvocation(dto); // No await; the original final claim stays synchronous.
    },
    deregister() {
      if (stopped) { if (retirementFailure) throw retirementFailure; return; }
      stopped = true; retired.abort(fail('DSHT_PLAYER_ACTION_PREPARATION_RETIRED'));
      try { authority?.deregister(); } catch (error) { retirementFailure = error; throw error; }
    },
    status: () => Object.freeze({ prepared: !!authority, preparing: !!pending && !authority && !failure,
      stopped, failed: !!failure, intent }),
  });
}
