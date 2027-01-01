import { PLAY_METHODS, validatePlaySnapshot } from './play-gateway.mjs';
import { isModelContentFiltered, normalizeModelFailure } from '../../desktop-product/model-failure.mjs';

const dshOpenCapabilityFailure = (method, input, error) => method === 'playOpen' && input?.runtimeId === 'dsh-tavern'
  && error?.code === 'DSHT_RENDER_CAPABILITY';

/** 只证明本次准确resume没有打开；不能据此清除该作品的更早未决请求。 */
export function readDshOpenFailure(method, input, error) {
  const keys = ['state', 'runtimeId', 'workId', 'intent', 'sessionId', 'bindingReleased'];
  if (!dshOpenCapabilityFailure(method, input, error) || input.intent !== 'resume'
    || !Object.hasOwn(error, 'openFailure') || Object.hasOwn(error, 'cleanupError')) return null;
  const value = error.openFailure;
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Reflect.ownKeys(value).length !== keys.length || keys.some(key => !Object.hasOwn(value, key))
    || value.state !== 'not-opened' || value.runtimeId !== input.runtimeId || value.intent !== input.intent
    || typeof value.workId !== 'string' || !value.workId || value.workId !== input.workId
    || typeof value.sessionId !== 'string' || !value.sessionId || value.sessionId !== input.sessionId
    || value.bindingReleased !== true) return null;
  return { state: 'not-opened', runtimeId: input.runtimeId, workId: input.workId,
    intent: 'resume', sessionId: input.sessionId, bindingReleased: true };
}

/** 只接受生产者显式给出的脱敏DTO，不从原Error/cause生成公开清理文案。 */
export function readDshOpenCleanupError(method, input, error) {
  if (!dshOpenCapabilityFailure(method, input, error) || !Object.hasOwn(error, 'cleanupError')) return null;
  const value = error.cleanupError;
  if (!value || typeof value !== 'object' || Array.isArray(value) || Reflect.ownKeys(value).length !== 2
    || !Object.hasOwn(value, 'code') || !Object.hasOwn(value, 'message')
    || typeof value.code !== 'string' || !/^[A-Z][A-Z0-9_]{0,63}$/.test(value.code)
    || typeof value.message !== 'string' || value.message.length > 240) return null;
  return { code: value.code, message: value.message };
}

export function readDshResumeRecovery(method, input, value) {
  const keys = ['action', 'runtimeId', 'workId', 'sessionId'];
  if (method !== 'playRead' || input?.runtimeId !== 'dsh-tavern' || Object.hasOwn(input, 'requestId')
    || !value || typeof value !== 'object' || Array.isArray(value)
    || Reflect.ownKeys(value).length !== keys.length || keys.some(key => !Object.hasOwn(value, key))
    || value.action !== 'resume' || value.runtimeId !== input.runtimeId
    || typeof value.workId !== 'string' || !value.workId || value.workId !== input.workId
    || typeof value.sessionId !== 'string' || !value.sessionId || value.sessionId !== input.sessionId) return null;
  return { action: 'resume', runtimeId: input.runtimeId, workId: input.workId, sessionId: input.sessionId };
}

/** 一次动作一次POST；网络中断不重发有副作用的open/submit/action。 */
export function createUnifiedPlayHttpService({ endpoint = '/api/multi-runtime-play', fetchImpl = globalThis.fetch } = {}) {
  if (typeof fetchImpl !== 'function') throw new TypeError('fetch required');
  return Object.fromEntries(PLAY_METHODS.map(method => [method, async input => {
    const response = await fetchImpl(endpoint, { method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ method, input }) });
    let reply;
    try { reply = await response.json(); } catch (cause) {
      throw Object.assign(new Error('无法读取运行回执。', { cause }), { code: 'INVALID_HTTP_REPLY', publicMessage: '无法读取运行回执，请读取当前状态后再操作。' });
    }
    if (!response.ok || reply?.ok !== true) {
      const message = reply?.error?.message ?? `运行请求失败（HTTP ${response.status}）。`;
      const recovery = reply?.ok === false && readDshResumeRecovery(method, input, reply.error?.recovery);
      const openFailure = reply?.ok === false && readDshOpenFailure(method, input, reply.error);
      const cleanupError = reply?.ok === false && readDshOpenCleanupError(method, input, reply.error);
      throw normalizeModelFailure(Object.assign(new Error(message), { code: isModelContentFiltered(reply?.error) ? 'content_filter' : reply?.error?.code ?? 'RUNTIME_HTTP_ERROR', publicMessage: message,
        retryable: reply?.error?.retryable === true, ...(recovery ? { recovery } : {}),
        ...(openFailure ? { openFailure } : {}), ...(cleanupError ? { cleanupError } : {}) }));
    }
    return method === 'playRead' && input && Object.hasOwn(input, 'requestId')
      ? validatePlaySnapshot(reply.value, input, { requestOutcomeQuery: true }) : reply.value;
  }]));
}
