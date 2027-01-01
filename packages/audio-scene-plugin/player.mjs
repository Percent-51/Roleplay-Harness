import { redactText, withDeadline } from '../media-plugins/provider-boundary.mjs';

const errorOf = error => ({ code: redactText(error?.code ?? error?.name ?? 'AUDIO_PLAY_FAILED'),
  message: error?.name === 'NotAllowedError' ? '请点击播放以允许声音' : redactText(error?.message ?? '音频播放失败') });

/** 客户端唯一场景音频 owner；不调用生成、不写正文、不拥有卡脚本。 */
export function createSceneAudioPlayer({ service, audioFactory = () => new Audio(),
  requestFrame = callback => requestAnimationFrame(callback), cancelFrame = id => cancelAnimationFrame(id),
  now = () => performance.now(), fadeMs = 800, timeoutMs = 30_000, onDiagnostic = () => {} } = {}) {
  let epoch = 0, disposed = false, current = null, lastBinding = null, updatedKey = null;
  let levels = { bgmVolume: 0.5, sfxVolume: 0.7, muted: false };
  let state = { status: 'idle', track: null, description: '', error: null, ...levels };
  const listeners = new Set(), music = new Set(), effects = new Set(), fades = new Map();
  const publish = patch => { state = { ...state, ...patch }; for (const listener of listeners) listener(); };
  const applyVolume = row => { row.audio.volume = levels[row.kind === 'bgm' ? 'bgmVolume' : 'sfxVolume'] * row.fraction; row.audio.muted = levels.muted; };
  const release = row => {
    if (!music.has(row) && !effects.has(row)) return;
    row.playback.abort();
    fades.get(row)?.();
    music.delete(row); effects.delete(row);
    row.audio.removeEventListener('error', row.failed); row.audio.removeEventListener('ended', row.ended);
    row.audio.pause(); row.audio.removeAttribute('src'); row.audio.load();
  };
  const fade = (row, to) => new Promise(resolve => {
    fades.get(row)?.();
    const start = now(), from = row.fraction;
    let frame;
    const cancel = () => { cancelFrame(frame); fades.delete(row); resolve(false); };
    const step = () => {
      const progress = fadeMs === 0 ? 1 : Math.min(1, (now() - start) / fadeMs);
      row.fraction = from + (to - from) * progress; applyVolume(row);
      if (progress === 1) { fades.delete(row); resolve(true); }
      else frame = requestFrame(step);
    };
    fades.set(row, cancel); step();
  });
  const report = error => { const issue = errorOf(error); onDiagnostic(issue); publish({ status: 'error', error: issue }); };
  const media = (track, asset, kind) => {
    const row = { track, kind, audio: audioFactory(), playback: new AbortController(), fraction: kind === 'bgm' ? 0 : 1 };
    row.audio.src = asset.url; row.audio.loop = kind === 'bgm'; applyVolume(row);
    row.failed = () => {
      if (!music.has(row) && !effects.has(row)) return;
      const error = Object.assign(new Error(row.audio.error?.message ?? '音频解码或播放失败'), { code: 'AUDIO_MEDIA_ERROR' });
      if (current === row) { current = null; updatedKey = null; }
      release(row); report(error);
    };
    row.ended = () => { if (kind === 'sfx') release(row); };
    row.audio.addEventListener('error', row.failed); row.audio.addEventListener('ended', row.ended);
    (kind === 'bgm' ? music : effects).add(row);
    return row;
  };
  async function play(row) {
    try { await withDeadline('AUDIO', timeoutMs, row.playback.signal, () => row.audio.play()); }
    catch (error) {
      if (row.playback.signal.aborted) return false;
      release(row);
      throw error;
    }
    return !row.playback.signal.aborted;
  }
  async function update(binding, { replay = false } = {}) {
    if (disposed) return;
    const key = JSON.stringify(binding);
    if (!replay && key === updatedKey) return state;
    lastBinding = { ...binding };
    const mine = ++epoch;
    publish({ status: 'selecting', error: null });
    try {
      const selection = await service.select({ ...binding, ...(current ? { previousTrackId: current.track.id } : {}) });
      if (mine !== epoch || disposed) return state;
      if (selection.status === 'off') { stop(); return state; }
      if (selection.error) { for (const row of [...music, ...effects]) release(row); current = null; report(selection.error); return state; }
      if (selection.status !== 'selected') throw Object.assign(new Error('没有收到有效的场景选曲结果'), { code: 'AUDIO_SELECTION_INVALID' });
      // 新回合的短音效不会叠在上一回合的余音上；BGM 继续，直到新曲就绪。
      for (const row of [...effects]) release(row);
      if (current?.track.id !== selection.track.id) {
        const asset = await service.asset({ trackId: selection.track.id });
        if (mine !== epoch || disposed) return state;
        if (asset.status === 'off') { stop(); return state; }
        const next = media(selection.track, asset, 'bgm');
        if (!await play(next)) return state;
        if (mine !== epoch || disposed) { release(next); return state; }
        current = next;
        for (const old of [...music]) if (old !== next) void fade(old, 0).then(complete => { if (complete) release(old); });
        void fade(next, 1);
      }
      publish({ status: 'playing', track: selection.track, description: redactText(selection.description), error: null });
      for (const track of selection.sfx) {
        const asset = await service.asset({ trackId: track.id });
        if (mine !== epoch || disposed) return state;
        if (asset.status === 'off') { stop(); return state; }
        const row = media(track, asset, 'sfx');
        if (!await play(row)) return state;
        if (mine !== epoch || disposed) { release(row); return state; }
      }
      updatedKey = key;
      return state;
    } catch (error) { if (mine === epoch && !disposed) report(error); return state; }
  }
  function stop() {
    epoch++; updatedKey = null; current = null;
    for (const row of [...music, ...effects]) release(row);
    publish({ status: 'idle', track: null, description: '', error: null });
  }
  return {
    getSnapshot: () => state,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    update,
    replay: () => lastBinding ? update(lastBinding, { replay: true }) : Promise.resolve(state),
    setLevels(patch) {
      for (const key of ['bgmVolume', 'sfxVolume']) if (patch[key] !== undefined
        && (!Number.isFinite(patch[key]) || patch[key] < 0 || patch[key] > 1)) throw new TypeError('音量须在 0 到 1 之间');
      if (patch.muted !== undefined && typeof patch.muted !== 'boolean') throw new TypeError('静音须为 boolean');
      levels = { ...levels, ...patch }; for (const row of [...music, ...effects]) applyVolume(row); publish(levels);
    },
    async setFlag(sceneAudio) { if (sceneAudio === 'off') stop(); const result = await service.setFlag({ sceneAudio }); return result; },
    stop,
    dispose() { if (disposed) return; disposed = true; stop(); listeners.clear(); },
  };
}
