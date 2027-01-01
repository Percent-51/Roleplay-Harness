import { requireLwn } from './work.mjs';

const idleMs = 90_000;

// One cancellation signal for the whole turn, one progress clock per dispatch.
export function watchPlayCalls(backend) {
  const stalled = new AbortController();
  return { signal: stalled.signal, async call(packet) {
    const { signal } = packet;
    signal.throwIfAborted();
    const stopped = Promise.withResolvers();
    let deadline = performance.now() + idleMs;
    let timer = setTimeout(check, idleMs);

    // A delayed timer must not let a late delta or result revive an expired call.
    function expired(now) {
      if (now < deadline) return false;
      stalled.abort(Object.assign(new Error('LWN_MODEL_STALLED'), { name: 'TimeoutError', code: 'LWN_MODEL_STALLED' }));
      return true;
    }
    function check() {
      const now = performance.now();
      if (!expired(now)) timer = setTimeout(check, Math.ceil(deadline - now));
    }
    function onModelProgress() {
      if (!timer || signal.aborted) return;
      const now = performance.now();
      if (!expired(now)) deadline = now + idleMs;
    }

    signal.addEventListener('abort', stopped.resolve, { once: true });
    try {
      // A transport may ignore cancellation. Its late settlement cannot resume compose.
      return await Promise.race([backend.call({ ...packet, onModelProgress }), stopped.promise]);
    } finally {
      clearTimeout(timer);
      timer = undefined;
      signal.removeEventListener('abort', stopped.resolve);
      if (!signal.aborted) expired(performance.now());
      signal.throwIfAborted();
    }
  } };
}

// compose owns the finite sequence of speakers. Each new performance replaces
// the last read permission, even when the same person speaks again on arrival.
export function playTurn(backend, signal) {
  let speaker;
  return { async call(packet) {
    const { role, actorId, callContext, tools } = packet;
    const phase = callContext?.phase;
    requireLwn(packet.signal === signal, 'LWN_REQUEST');
    signal.throwIfAborted();
    if (phase === 'delivery-read' || phase === 'contact-read') {
      requireLwn(role === 'actor' && actorId === speaker?.id && speaker?.draft && !tools.length, 'LWN_DELIVERY');
      speaker = undefined;
      return backend.call(packet);
    }
    if (phase === 'actor-format' || phase === 'actor-recall') {
      requireLwn(role === 'actor' && actorId === speaker?.id && speaker?.canContinue, 'LWN_TOOL');
      speaker.canContinue = false;
    } else {
      speaker = role === 'actor' && !phase ? { id: actorId, canContinue: !callContext?.privateOpportunity } : undefined;
    }
    const result = await backend.call(packet);
    if (speaker) speaker.draft = typeof result?.text === 'string' && !!result.text.trim();
    return result;
  } };
}
