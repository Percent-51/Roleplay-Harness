/**
 * U5-R5 new neutral helper for the visible iframe error chain.
 *
 * Pure code→text mapping. No store, no DOM, no protocol, no network; both the staged
 * IframeHostSection and the real-browser fixture use the same vocabulary so an error code
 * is visible to the player instead of being swallowed.
 */
export const FRAME_ERROR_TEXT = Object.freeze({
  IFRAME_HOST_HANDSHAKE_REQUIRED: '原卡界面尚未完成可信握手，请等待界面加载后重试',
  IFRAME_HOST_TOKEN_CONSUMED: '原卡界面握手令牌已被使用',
  IFRAME_HOST_TOKEN_MISMATCH: '原卡界面握手令牌不匹配',
  IFRAME_HOST_ADAPTER_DISPOSED: '原卡界面宿主已关闭',
  IFRAME_HOST_TRANSPORT_DISPOSED: '原卡界面传输已关闭',
  IFRAME_HOST_TRANSPORT_STALE_BINDING: '原卡界面绑定已过期，请重新读取',
  IFRAME_HOST_TRANSPORT_STALE_LEASE: '原卡界面写租约已失效，请重新读取',
  IFRAME_HOST_PROPOSAL_UNKNOWN: '该动作已确认或不存在，请重新选择',
  IFRAME_HOST_ORIGIN_MISMATCH: '原卡界面来源不被允许',
  IFRAME_HOST_SOURCE_MISMATCH: '原卡界面 Window 来源不匹配',
  IFRAME_HOST_REQUEST_REPLAYED: '重复的原卡界面消息已被拒绝',
  IFRAME_HOST_REQUEST_OVERFLOW: '原卡界面消息重放窗口已满，请重新读取',
  IFRAME_HOST_CONFIRM_IN_FLIGHT: '确认正在进行，请勿重复点击',
  IFRAME_HOST_FRAME_REQUIRED: '原卡界面元素缺失，请重新读取',
  IFRAME_HOST_CONSUMER_ERROR: '原卡动作消费失败',
  FRAME_NOT_READY: '原卡界面帧未就绪或握手被拒绝',
  ACTION_UNAVAILABLE: '原卡动作不可用',
  HOST_FAILED: '原卡宿主读取或确认失败',
  STALE_BINDING: '原卡界面绑定已过期，请重新读取',
  HANDSHAKE_REQUIRED: '原卡界面尚未完成可信握手',
  FRAME_HANDSHAKE_TIMEOUT: '原卡界面未在限时内完成握手，请重新读取'
});

const UNKNOWN_FRAME_ERROR = Object.freeze({ code: null, text: '原卡界面错误' });

function ownFixedText(code) {
  return typeof code === 'string' && Object.hasOwn(FRAME_ERROR_TEXT, code) ? FRAME_ERROR_TEXT[code] : null;
}

/** @returns {{code: string|null, text: string}} never throws and never exposes arbitrary message/code */
export function describeFrameError(input) {
  if (input === null || input === undefined) return UNKNOWN_FRAME_ERROR;
  if (typeof input === 'string') {
    const text = ownFixedText(input);
    return text === null ? UNKNOWN_FRAME_ERROR : { code: input, text };
  }
  const code = typeof input.code === 'string' && input.code !== '' ? input.code : null;
  if (code !== null) {
    const text = ownFixedText(code);
    if (text !== null) return { code, text };
  }
  return UNKNOWN_FRAME_ERROR;
}
