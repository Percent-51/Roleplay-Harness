import { resolveRuntimeIds } from './runtime-registry.mjs';

export const NARRATION_AUDIO_ENDPOINT = '/api/multi-runtime-narration-audio';
const keys = ['runtimeId', 'workId', 'sessionId', 'revision', 'messageId'];
function fail(code, message, cause) {
  return Object.assign(new Error(message, cause === undefined ? undefined : { cause }), { code, publicMessage: message });
}

/** 只消费真实公开boot。缺省无请求，无音色/密钥/自定义提供方读取。 */
export function createConfiguredNarrationAudioService(boot = globalThis.__RPH_NARRATION_AUDIO__, { fetchImpl = globalThis.fetch } = {}) {
  if (boot === undefined) return undefined;
  if (boot?.endpoint !== NARRATION_AUDIO_ENDPOINT || !Object.hasOwn(boot, 'runtimeIds')) {
    throw new TypeError('Invalid narration audio host boot capability');
  }
  const runtimeIds = resolveRuntimeIds(boot.runtimeIds, 'cooperative-fixed');
  if (typeof fetchImpl !== 'function') throw new TypeError('fetch required');
  return Object.freeze({ runtimeIds, async synthesise(binding, { signal } = {}) {
    if (!binding || Object.keys(binding).some(key => !keys.includes(key))
      || keys.some(key => typeof binding[key] !== 'string' || !binding[key].trim())) {
      throw fail('NARRATION_INVALID_BINDING', '请指定当前会话的一条正文消息。');
    }
    if (!runtimeIds.includes(binding.runtimeId)) throw fail('NARRATION_RUNTIME_DISABLED', '此运行系统未启用朗读。');
    const response = await fetchImpl(NARRATION_AUDIO_ENDPOINT, { method: 'POST', credentials: 'same-origin', signal,
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(binding) });
    if (!response.ok) {
      let reply;
      try { reply = await response.json(); }
      catch (cause) { throw fail('INVALID_HTTP_REPLY', '无法读取朗读回执，请重新连接当前宿主。', cause); }
      const message = reply?.error?.message ?? `剧情朗读失败（HTTP ${response.status}）。`;
      throw Object.assign(new Error(message), { code: reply?.error?.code ?? 'NARRATION_HTTP_ERROR', publicMessage: message,
        retryable: reply?.error?.retryable === true });
    }
    if (!/^audio\/wav(?:\s*;|$)/i.test(response.headers.get('content-type') ?? '')) {
      throw fail('NARRATION_AUDIO_INVALID', '朗读接口没有返回可播放的 WAV 音频。');
    }
    const blob = await response.blob();
    if (!blob.size) throw fail('NARRATION_AUDIO_INVALID', '朗读接口返回了空音频。');
    return blob;
  } });
}
