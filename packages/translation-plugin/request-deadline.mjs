import { hostError } from '../desktop-product/batch1-02-host-support.mjs';

function timeout(timeoutMs) {
  return Object.assign(hostError('TRANSLATION_TIMEOUT', `翻译超过 ${timeoutMs / 1000} 秒，请稍后重新发起`),
    { cause: new DOMException('Translation deadline exceeded', 'TimeoutError') });
}

// A shared translation may be observed by a second caller before its own timer fires.
// Preserve the timeout classification without forwarding arbitrary AbortSignal.reason text.
export function translationAbort(signal, timeoutMs) {
  return signal.reason?.code === 'TRANSLATION_TIMEOUT' ? timeout(timeoutMs) : hostError('TRANSLATION_CANCELLED', '翻译已取消');
}

/** A single budget covers credentials, sending, and reading the complete response. */
export function createTranslationDeadline({ timeoutMs = 120_000, signal } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(timeout(timeoutMs)), timeoutMs);
  const requestSignal = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
  return {
    signal: requestSignal,
    async wait(operation) {
      requestSignal.throwIfAborted();
      let onAbort;
      const aborted = new Promise((_, reject) => {
        onAbort = () => reject(requestSignal.reason);
        requestSignal.addEventListener('abort', onAbort, { once: true });
      });
      try { return await Promise.race([Promise.resolve().then(operation), aborted]); }
      finally { requestSignal.removeEventListener('abort', onAbort); }
    },
    close() { clearTimeout(timer); },
  };
}
