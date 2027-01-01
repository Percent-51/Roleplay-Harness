/**
 * browser-host-adapter.mjs
 *
 * 真实 Window message 边界 → 已审 K10 `iframe-host-transport` 的最小宿主适配器。
 * 平台中立：不建 UI/store/runtime，不执行来源 HTML/JS，不发送消息，不写世界。
 *
 * 职责：
 *   1. 只在本帧握手成功后放行 Window message（一次性 token/lease 由宿主提供）；
 *   2. 由本适配器调用 K10 transport.receive，使 proposal-pending / rejected ack
 *      都能被宿主观察（K10 自带 listener 只转发 rejected；这里统一接管）；
 *   3. 受信玩家确认入口独立于来源消息（`confirmFromHostUi`）；
 *   4. destroy/remount/close-reopen 时移除本 owner 的 listener、撤销旧 transport/
 *      consumer/writeGuard、释放旧 token lease；迟到消息/确认不会写入新草稿；
 *   5. ack 只转发 K10 公共字段；onAck 抛错经 getLastError/onError 可观察；
 *   6. U5-R5：同一绑定内的 `requestId` 重放被有界拒绝（`IFRAME_HOST_REQUEST_REPLAYED`），
 *      rebind/dispose 清空重放窗口；不新增协议、不放宽 origin/source。
 *
 * 不变量：
 *   - 未调用 `markFrameReady` 前，任何 Window message 都不进入 consumer（source 不能自确认）；
 *   - 本模块没有从 message 到 `confirm` 的路径；来源只能 self-send → pending；
 *   - 不把 Node MessagePort 当 Window 身份；frame 身份由宿主传入并交给 K10 精确比较。
 */
import { createIframeHostTransport } from './iframe-host-transport.mjs';

export const BROWSER_HOST_ADAPTER_CONTRACT = 'iframe-browser-host-adapter@1';

const MAX_REQUEST_REPLAYS = 512;
const MESSAGE_CONTRACT = 'iframe-host-message@1';

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function fail(code, message) {
  throw Object.assign(new Error(message), { name: 'IframeBrowserHostAdapterError', code });
}

function validateWindowTarget(target) {
  if (!isObject(target) || typeof target.addEventListener !== 'function' || typeof target.removeEventListener !== 'function') {
    fail('IFRAME_HOST_WINDOW_TARGET_INVALID', 'windowTarget must support addEventListener/removeEventListener');
  }
}

function validateFrame(frame) {
  if (!isObject(frame) || !isObject(frame.contentWindow)) {
    fail('IFRAME_HOST_FRAME_INVALID', 'frame must expose a contentWindow identity');
  }
}

function validateLease(lease) {
  if (lease == null) return null;
  if (!isObject(lease)) fail('IFRAME_HOST_LEASE_INVALID', 'handshakeLease must be an object');
  if (lease.release !== undefined && typeof lease.release !== 'function') {
    fail('IFRAME_HOST_LEASE_INVALID', 'handshakeLease.release must be a function when present');
  }
  if (lease.token !== undefined && typeof lease.token !== 'string') {
    fail('IFRAME_HOST_LEASE_INVALID', 'handshakeLease.token must be a string when present');
  }
  return lease;
}

function validateConsumer(consumer) {
  if (!isObject(consumer) || typeof consumer.selfSend !== 'function' || typeof consumer.confirm !== 'function') {
    fail('IFRAME_HOST_CONSUMER_INVALID', 'consumer.selfSend and consumer.confirm required');
  }
}

function validateWriteGuard(writeGuard) {
  if (writeGuard === undefined) return undefined;
  if (!isObject(writeGuard)
    || typeof writeGuard.rebind !== 'function'
    || typeof writeGuard.dispose !== 'function'
    || typeof writeGuard.assertLive !== 'function'
    || typeof writeGuard.expectedKey !== 'function') {
    fail('IFRAME_HOST_WRITE_GUARD_INVALID', 'writeGuard must expose rebind/dispose/assertLive/expectedKey');
  }
  return writeGuard;
}

/** K10 transport 仍需要一个 eventTarget 形状；真实监听由本适配器独占。 */
function createSinkEventTarget() {
  return {
    addEventListener() {},
    removeEventListener() {}
  };
}

/**
 * @param {{
 *   windowTarget: Pick<Window,'addEventListener'|'removeEventListener'>,
 *   frame: {contentWindow:object},
 *   binding: object,
 *   lifecycle: object,
 *   originPolicy: object,
 *   consumer: object,
 *   writeGuard?: object,
 *   handshakeLease?: {token?:string, release?:()=>void}|null,
 *   onAck?: (ack:object)=>void,
 *   onError?: (error:Error)=>void,
 *   disposeConsumer?: boolean
 * }} options
 */
export function createBrowserIframeHostAdapter(options = {}) {
  validateWindowTarget(options.windowTarget);
  validateFrame(options.frame);
  validateConsumer(options.consumer);
  const writeGuard = validateWriteGuard(options.writeGuard);
  if (options.onAck !== undefined && typeof options.onAck !== 'function') {
    fail('IFRAME_HOST_CALLBACK_INVALID', 'onAck must be a function');
  }
  if (options.onError !== undefined && typeof options.onError !== 'function') {
    fail('IFRAME_HOST_CALLBACK_INVALID', 'onError must be a function');
  }
  if (options.disposeConsumer !== undefined && typeof options.disposeConsumer !== 'boolean') {
    fail('IFRAME_HOST_OPTION_INVALID', 'disposeConsumer must be a boolean');
  }
  if (options.requestReplayLimit !== undefined
    && (!Number.isSafeInteger(options.requestReplayLimit) || options.requestReplayLimit <= 0)) {
    fail('IFRAME_HOST_OPTION_INVALID', 'requestReplayLimit must be a positive safe integer');
  }

  let disposed = false;
  let ready = false;
  let tokenConsumed = false;
  let attached = false;
  let lastError = null;
  let frame = options.frame;
  let lease = validateLease(options.handshakeLease ?? null);
  let consumer = options.consumer;
  const disposeConsumer = options.disposeConsumer !== false;
  const replayLimit = options.requestReplayLimit ?? MAX_REQUEST_REPLAYS;
  /**
   * requestId -> { at, pending }; bounded per binding, cleared on rebind/dispose.
   * Semantics (U5-R1): no eviction. When the window is full, a new requestId is rejected
   * with IFRAME_HOST_REQUEST_OVERFLOW and accepted IDs remain blocked until rebind/dispose;
   * an old accepted ID can never be silently re-admitted. This is a *delivery* replay guard;
   * the K10 proposal identity remains the *write* guarantee (no second draft write).
   */
  const requestReplays = new Map();

  const transport = createIframeHostTransport({
    eventTarget: createSinkEventTarget(),
    expectedSourceWindow: frame.contentWindow,
    originPolicy: options.originPolicy,
    binding: options.binding,
    consumer,
    lifecycle: options.lifecycle,
    writeGuard
  });

  function reportError(error) {
    lastError = error;
    try {
      options.onError?.(error);
    } catch (callbackError) {
      lastError = callbackError;
    }
  }

  function safeOnAck(ack) {
    if (options.onAck === undefined) return;
    try {
      options.onAck(ack);
    } catch (error) {
      reportError(error);
    }
  }

  const onWindowMessage = event => {
    if (disposed || !ready) return;
    if (!isObject(event) || event.type !== 'message') return;
    // 非本帧来源不处理、不 ack（不向未知 Window 暴露本宿主状态）；
    // 本帧的错误 origin/contract/binding 由 K10 transport 明确拒绝并回 rejected ack。
    if (event.source !== frame.contentWindow) return;
    const data = event.data;
    let replayKey = null;
    if (isObject(data) && data.contract === MESSAGE_CONTRACT && data.type === 'self-send'
      && typeof data.requestId === 'string' && data.requestId !== '') {
      replayKey = data.requestId;
      if (requestReplays.has(replayKey)) {
        safeOnAck(Object.freeze({ requestId: replayKey, status: 'rejected', code: 'IFRAME_HOST_REQUEST_REPLAYED' }));
        return;
      }
      if (requestReplays.size >= replayLimit) {
        safeOnAck(Object.freeze({ requestId: replayKey, status: 'rejected', code: 'IFRAME_HOST_REQUEST_OVERFLOW' }));
        return;
      }
      requestReplays.set(replayKey, { at: Date.now(), pending: true });
    }
    Promise.resolve()
      .then(() => transport.receive(event))
      .then(ack => {
        if (replayKey !== null) {
          if (isObject(ack) && ack.status === 'proposal-pending') requestReplays.set(replayKey, { at: Date.now(), pending: false });
          else requestReplays.delete(replayKey);
        }
        if (isObject(ack)) safeOnAck(ack);
      })
      .catch(error => {
        if (replayKey !== null) requestReplays.delete(replayKey);
        reportError(error);
      });
  };

  function attach() {
    if (attached) return;
    options.windowTarget.addEventListener('message', onWindowMessage);
    attached = true;
  }

  attach();

  function releaseLease() {
    const current = lease;
    lease = null;
    if (current === null) return;
    try {
      current.release?.();
    } catch (error) {
      reportError(error);
    }
  }

  function assertAlive() {
    if (disposed) fail('IFRAME_HOST_ADAPTER_DISPOSED', 'browser iframe host adapter is disposed');
  }

  function inspect() {
    return Object.freeze({
      contract: BROWSER_HOST_ADAPTER_CONTRACT,
      disposed,
      ready,
      tokenConsumed,
      pendingCount: typeof transport.pendingCount === 'function' ? transport.pendingCount() : 0,
      listenerCount: attached ? 1 : 0,
      frameBound: isObject(frame?.contentWindow),
      replayCount: requestReplays.size,
      lastError: lastError === null ? null : Object.freeze({ message: String(lastError.message ?? lastError), code: lastError.code ?? null })
    });
  }

  return Object.freeze({
    contract: BROWSER_HOST_ADAPTER_CONTRACT,

    /** 宿主握手成功、一次性 token 校验通过后调用一次；此前来源消息不进入 consumer。 */
    markFrameReady({ token } = {}) {
      assertAlive();
      if (ready) fail('IFRAME_HOST_TOKEN_CONSUMED', 'frame is already marked ready');
      if (tokenConsumed) fail('IFRAME_HOST_TOKEN_CONSUMED', 'frame token was already consumed');
      if (lease?.token !== undefined && token !== lease.token) {
        fail('IFRAME_HOST_TOKEN_MISMATCH', 'presented token does not match the frame lease');
      }
      ready = true;
      tokenConsumed = true;
      return Object.freeze({ ready, tokenConsumed });
    },

    /** 受信宿主 UI 的确认入口；来源消息没有到这里的路径。 */
    confirmFromHostUi({ proposalId, actionId } = {}) {
      assertAlive();
      if (!ready) fail('IFRAME_HOST_HANDSHAKE_REQUIRED', 'trusted confirm requires a ready frame lease');
      return transport.confirm({ proposalId, actionId });
    },

    /**
     * 换帧/换实例/同 identity 重绑。显式要求新 frame 与新的 handshake lease；
     * 成功后：旧 lease 释放、旧 consumer 释放、旧 pending 清空、ready=false 等新握手。
     */
    rebind(next = {}) {
      assertAlive();
      validateFrame(next.frame);
      const nextBinding = next.binding;
      const nextLifecycle = next.lifecycle;
      if (!isObject(nextBinding) || !isObject(nextLifecycle)) {
        fail('IFRAME_HOST_BINDING_INVALID', 'rebind requires binding and lifecycle');
      }
      const nextLease = validateLease(next.handshakeLease ?? null);
      if (nextLease === null) fail('IFRAME_HOST_LEASE_INVALID', 'rebind requires a new handshakeLease');
      let nextConsumer = next.consumer;
      const factory = next.consumerFactory;
      if (nextConsumer === undefined && typeof factory !== 'function') {
        fail('IFRAME_HOST_CONSUMER_INVALID', 'rebind requires consumer or consumerFactory');
      }
      if (nextConsumer !== undefined) validateConsumer(nextConsumer);

      let produced = null;
      const previousLease = lease;
      const rebindArgs = {
        binding: nextBinding,
        lifecycle: nextLifecycle,
        expectedSourceWindow: next.frame.contentWindow,
        ...(next.originPolicy === undefined ? {} : { originPolicy: next.originPolicy }),
        ...(typeof factory === 'function'
          ? {
            consumerFactory: context => {
              produced = factory(context);
              validateConsumer(produced);
              return produced;
            }
          }
          : { consumer: nextConsumer })
      };
      try {
        transport.rebind(rebindArgs);
      } catch (error) {
        ready = false;
        try { nextLease.release?.(); } catch { /* keep original error */ }
        throw error;
      }

      const previousConsumer = consumer;
      frame = next.frame;
      lease = nextLease;
      consumer = produced ?? nextConsumer;
      ready = false;
      tokenConsumed = false;
      requestReplays.clear();
      try { previousLease?.release?.(); } catch (error) {
        reportError(error);
      }
      if (disposeConsumer && typeof previousConsumer?.dispose === 'function') {
        try { previousConsumer.dispose(); } catch (error) {
          reportError(error);
        }
      }
      return inspect();
    },

    dispose() {
      if (disposed) return inspect();
      disposed = true;
      ready = false;
      requestReplays.clear();
      if (attached) {
        try { options.windowTarget.removeEventListener('message', onWindowMessage); } catch (error) { reportError(error); }
        attached = false;
      }
      try { transport.dispose(); } catch (error) { reportError(error); }
      releaseLease();
      if (disposeConsumer && typeof consumer?.dispose === 'function') {
        try { consumer.dispose(); } catch (error) { reportError(error); }
      }
      return inspect();
    },

    inspect,
    binding() { return transport.binding(); },
    getLastError() { return lastError; }
  });
}
