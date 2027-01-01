const imagePath = '/api/multi-runtime-scene-image';
const approvalPath = '/api/multi-runtime-scene-image-approval';
const supported = ['rph', 'cooperative-rp-runtime'];
const identity = ['runtimeId', 'workId', 'sessionId', 'revision'];
const failure = (code, message) => Object.assign(new Error(message), { code, publicMessage: message });

/** Mock is an explicit capability, not a fallback from external generation. */
export function createConfiguredSceneImagePreview(boot = globalThis.__RPH_SCENE_IMAGE__, fetchImpl = globalThis.fetch) {
  if (boot?.mode !== 'mock-preview' || boot.endpoint !== imagePath || boot.approvalEndpoint !== approvalPath
    || !Array.isArray(boot.runtimeIds) || !boot.runtimeIds.length || boot.runtimeIds.some(id => !supported.includes(id))) return undefined;
  const runtimeIds = Object.freeze([...new Set(boot.runtimeIds)]);
  const post = async (path, input, signal) => {
    const response = await fetchImpl(path, { method: 'POST', credentials: 'same-origin', signal,
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) });
    if (response.ok) return response;
    const reply = await response.json().catch(() => null);
    throw failure(reply?.error?.code ?? 'SCENE_IMAGE_HTTP_ERROR', reply?.error?.message ?? '场景图请求失败，请检查当前会话。');
  };
  return Object.freeze({ runtimeIds, async generate(binding, { signal }) {
    const approval = await post(approvalPath, binding, signal);
    const reply = await approval.json();
    if (typeof reply?.approvalId !== 'string' || !reply.approvalId.trim()) {
      throw failure('SCENE_IMAGE_INVALID_APPROVAL', '没有收到本条消息的确认回执。');
    }
    signal.throwIfAborted();
    const response = await post(imagePath, { ...binding, approvalId: reply.approvalId }, signal);
    if (response.headers.get('content-type') !== 'image/png') {
      throw failure('SCENE_IMAGE_INVALID_MEDIA', '没有收到可显示的 PNG 场景图。');
    }
    const blob = await response.blob();
    if (!blob.size) throw failure('SCENE_IMAGE_INVALID_MEDIA', '收到的场景图为空。');
    return blob;
  } });
}

export const EMPTY_SCENE_IMAGE = Object.freeze({ status: 'idle', binding: null, url: null, error: null });

/** A media state only. The original player controller owns session and save. */
export function createSceneImagePreview({ controller, service, urlApi = URL }) {
  let state = EMPTY_SCENE_IMAGE, active = null, disposed = false;
  const subscribers = new Set();
  const update = (status, token = null, error = null) => {
    const next = token ? Object.freeze({ status, binding: token.binding, url: token.url, error }) : EMPTY_SCENE_IMAGE;
    if (next === state) return;
    state = next;
    for (const listener of subscribers) listener();
  };
  const retire = () => {
    const token = active;
    active = null;
    if (!token) return;
    token.abort?.abort();
    if (token.url) urlApi.revokeObjectURL(token.url);
  };
  const close = () => { retire(); update('idle'); };
  function current(messageId) {
    const { play, stale, playOperation } = controller.getSnapshot();
    if (!play || stale || playOperation || !service.runtimeIds.includes(play.runtimeId) || play.readiness === 'mounting'
      || play.generation.state !== 'idle' || play.analysis?.state === 'running'
      || !play.messages.some(message => message.messageId === messageId && message.role === 'assistant')) return null;
    return Object.freeze({ runtimeId: play.runtimeId, workId: play.workId, sessionId: play.sessionId, revision: play.revision, messageId });
  }
  const matches = binding => {
    const now = current(binding.messageId);
    return now && identity.every(key => now[key] === binding[key]);
  };
  const report = (token, error) => {
    if (active !== token) return false;
    retire();
    active = { binding: token.binding, url: null };
    update('error', active, { code: error?.code ?? 'SCENE_IMAGE_PREVIEW_FAILED', message: error?.publicMessage ?? '场景图预览失败。' });
    return false;
  };
  const unsubscribe = controller.subscribe(() => {
    if (active && !matches(active.binding)) close();
  });
  return Object.freeze({
    getSnapshot: () => state,
    subscribe(listener) { subscribers.add(listener); return () => subscribers.delete(listener); },
    prepare(messageId) {
      if (disposed) return false;
      const binding = current(messageId);
      if (!binding) return false;
      retire();
      active = { binding, url: null };
      update('confirming', active);
      return true;
    },
    async confirm(binding) {
      const token = active;
      if (disposed || state.status !== 'confirming' || !token || token.binding !== binding) return false;
      if (!matches(binding)) { close(); return false; }
      token.abort = new AbortController();
      update('loading', token);
      try {
        const blob = await service.generate(binding, { signal: token.abort.signal });
        if (active !== token) return false;
        if (!matches(binding)) { close(); return false; }
        token.url = urlApi.createObjectURL(blob);
        update('ready', token);
        return true;
      } catch (error) { return report(token, error); }
    },
    previewFailed(url) {
      if (active && state.status === 'ready' && url === active.url) report(active, failure('SCENE_IMAGE_DECODE_FAILED', '场景图无法显示。'));
    },
    close,
    dispose() { if (disposed) return; disposed = true; unsubscribe(); close(); subscribers.clear(); },
  });
}
