// SPDX-License-Identifier: AGPL-3.0
// The public receipt never includes the rejected material or the provider's diagnostic.
export function playDispatchFeedback({ code, modelInvoked, saveState, committed, unknown, status } = {}) {
  if (!['MODEL_INPUT_SCOPE_DENIED', 'RPH_02_OWNER_FAILED', 'MODEL_UPSTREAM_FAILED'].includes(code)) return;
  const denied = code === 'MODEL_INPUT_SCOPE_DENIED';
  if (!denied && typeof modelInvoked !== 'boolean' && !saveState && !committed && !unknown) return;
  if (saveState === 'saved' || committed === true || status === 'committed') {
    return '本轮已有内容保存。请先核对原档和处理进度，不要重复发送。';
  }
  if (saveState === 'not-committed' && modelInvoked === false && !unknown) {
    return denied
      ? '本轮包含未获准发送的材料，未发给模型，也未写入剧情。请保留输入，核对本轮引用的材料。'
      : '本次操作在调用模型前停止，未写入剧情。请保留输入，核对原档和当前配置。';
  }
  if (modelInvoked === true) {
    return '本轮已进入模型调用，可能产生费用。请先核对原档和用量，不要重复发送。';
  }
  return '还不能确认本轮的发送或保存结果。请先核对原档，不要重复发送。';
}
