import { createConfiguredNarrationAudioService } from './narration-audio-transport.mjs';

function publicError(error) {
  return Object.freeze({ code: typeof error?.code === 'string' ? error.code : error?.name ?? 'NARRATION_PLAYBACK_FAILED',
    message: error?.publicMessage ?? error?.message ?? '剧情朗读失败。', retryable: error?.retryable === true });
}
const localError = (code, message) => Object.assign(new Error(message), { code, publicMessage: message });
const sameSelection = (state, binding) => Boolean(state.play && state.playOperation !== 'playClose'
  && ['runtimeId', 'workId', 'sessionId'].every(key => state.play[key] === binding[key])
  && state.play.messages.some(message => message.messageId === binding.messageId && message.role === 'assistant'));

/** 可选安装不创建Audio或请求；调用play才消费已绑定的原会话。 */
export function createConfiguredNarrationAudioPlayer({ controller, boot = globalThis.__RPH_NARRATION_AUDIO__, fetchImpl, ...media } = {}) {
  const service = createConfiguredNarrationAudioService(boot, { fetchImpl });
  return service === undefined ? undefined : createNarrationAudioPlayer({ controller, service, ...media });
}

/** 仅媒体状态及资源；不open/read/submit/cancel/close，不写原草稿或存档。 */
export function createNarrationAudioPlayer({ controller, service, audioFactory = () => new Audio(), urlApi = URL,
  onDiagnostic = () => {} }) {
  if (typeof controller?.subscribe !== 'function' || typeof controller?.getSnapshot !== 'function'
    || typeof service?.synthesise !== 'function' || !Array.isArray(service.runtimeIds)) throw new TypeError('An existing player controller and narration service are required');
  let state = Object.freeze({ status: 'idle', binding: null, error: null }), active = null, disposed = false;
  const listeners = new Set();
  const publish = (status, binding = null, error = null) => {
    state = Object.freeze({ status, binding, error });
    for (const listener of listeners) listener();
  };
  const release = () => {
    const old = active;
    active = null; // 先退休身份，abort、pause及旧事件都不能再改新状态。
    if (!old) return;
    old.abort.abort();
    if (old.audio) {
      old.audio.removeEventListener('ended', old.ended);
      old.audio.removeEventListener('error', old.failed);
      old.audio.pause();
      old.audio.removeAttribute('src');
      old.audio.load();
    }
    if (old.url) urlApi.revokeObjectURL(old.url);
  };
  const stop = () => { release(); publish('idle'); };
  const report = (token, error) => {
    if (active !== token) return false;
    const binding = token.binding;
    release();
    try { onDiagnostic({ operation: 'narrationAudio', error, binding }); } catch { /* 诊断不拥有媒体状态。 */ }
    publish('error', binding, publicError(error));
    return false;
  };
  const unsubscribe = controller.subscribe(() => {
    if (active && !sameSelection(controller.getSnapshot(), active.binding)) stop();
  });
  return Object.freeze({ getSnapshot: () => state,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    stop,
    async play(messageId) {
      if (disposed) return false;
      release();
      const view = controller.getSnapshot(), play = view.play;
      let rejected;
      if (!play || !service.runtimeIds.includes(play.runtimeId)) rejected = localError('NARRATION_RUNTIME_DISABLED', '当前会话未启用朗读。');
      else if (view.stale || view.playOperation || play.readiness === 'mounting' || play.generation.state !== 'idle') rejected = localError('NARRATION_NOT_READY', '请先恢复会话，或在生成结束后选择正文。');
      else if (!play.messages.some(message => message.messageId === messageId && message.role === 'assistant')) rejected = localError('NARRATION_NOT_ASSISTANT', '请从当前会话选择一条助手正文。');
      if (rejected) { publish('error', null, publicError(rejected)); return false; }
      const binding = Object.freeze({ runtimeId: play.runtimeId, workId: play.workId, sessionId: play.sessionId, revision: play.revision, messageId });
      const token = { binding, abort: new AbortController(), audio: null, url: null, ended: null, failed: null };
      active = token;
      publish('loading', binding);
      try {
        const blob = await service.synthesise(binding, { signal: token.abort.signal });
        if (active !== token || !sameSelection(controller.getSnapshot(), binding)) { if (active === token) stop(); return false; }
        token.url = urlApi.createObjectURL(blob);
        token.audio = audioFactory();
        token.ended = () => { if (active === token) stop(); };
        token.failed = () => report(token, localError('NARRATION_PLAYBACK_FAILED', token.audio.error?.message || '音频播放失败，请明确重试。'));
        token.audio.addEventListener('ended', token.ended);
        token.audio.addEventListener('error', token.failed);
        token.audio.src = token.url;
        await token.audio.play();
        if (active !== token || !sameSelection(controller.getSnapshot(), binding)) { if (active === token) stop(); return false; }
        publish('playing', binding);
        return true;
      } catch (error) { return report(token, error); }
    },
    dispose() { if (disposed) return; disposed = true; unsubscribe(); stop(); listeners.clear(); },
  });
}
