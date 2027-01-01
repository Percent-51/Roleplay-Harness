// Shared pure + thin-RPC helpers for bundled plugins (plg-scene-bgm / plg-translate)
// and Scene Audio (BGM / SFX) lifecycle on Desktop v17 and Mobile v27 (S38 / S38-R2).

const BUNDLED_UI_PLUGIN_IDS = new Set(['plg-scene-bgm', 'plg-translate']);

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function sameStringArray(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  return a.every((item, idx) => typeof item === 'string' && typeof b[idx] === 'string' && item === b[idx]);
}

function normalizePlaylistRow(row) {
  if (!isPlainObject(row)) return null;
  if (typeof row.runtimeId !== 'string' || !row.runtimeId.trim()) return null;
  if (typeof row.workId !== 'string' || !row.workId.trim()) return null;
  const tags = row.tags === undefined ? [] : (Array.isArray(row.tags) ? row.tags : null);
  const trackIds = row.trackIds === undefined ? [] : (Array.isArray(row.trackIds) ? row.trackIds : null);
  if (!tags || !trackIds) return null;
  if (tags.some((t) => typeof t !== 'string' || !t.trim())) return null;
  if (trackIds.some((t) => typeof t !== 'string' || !t.trim())) return null;
  return {
    key: JSON.stringify([row.runtimeId, row.workId]),
    runtimeId: row.runtimeId,
    workId: row.workId,
    tags: [...tags],
    trackIds: [...trackIds]
  };
}

/**
 * Normalize raw backend track rows from `sceneAudio.library()` / `sceneAudio.importTrack()`.
 */
export function normalizeSceneAudioTracks(rawTracks) {
  if (!Array.isArray(rawTracks)) return [];
  return rawTracks
    .filter((tr) => tr && typeof tr === 'object')
    .map((tr) => ({
      id: tr.id,
      kind: tr.kind || 'bgm',
      tag: tr.tag || '场景',
      name: tr.title || tr.name || tr.id,
      keywords: Array.isArray(tr.keywords) ? tr.keywords.join(', ') : (tr.keywords || tr.tag || ''),
      duration: tr.duration || ''
    }));
}

/**
 * Resolve a playable audio URL from `sceneAudio.asset(trackId)`.
 * Explicitly rejects `{ status: 'off' }` and empty payloads instead of silently doing nothing.
 */
export function resolveSceneAudioAssetUrl(asset) {
  if (!isPlainObject(asset)) {
    return { ok: false, off: false, error: '未返回可播放的本地音频资源' };
  }
  if (asset.status === 'off') {
    return { ok: false, off: true, error: '场景配乐插件当前未开启，无法加载音频资源' };
  }
  const src = asset.url
    || asset.dataUrl
    || (asset.base64 ? `data:${asset.mimeType || 'audio/mpeg'};base64,${asset.base64}` : '');
  if (!src) {
    return { ok: false, off: false, error: '未返回可播放的本地音频资源' };
  }
  return { ok: true, off: false, src };
}

/**
 * Strictly validate a receipt returned by `api.sceneAudio.saveSettings(patch)`.
 * Aligns with `packages/audio-scene-plugin/service.mjs:109–148`:
 * - Normalizes expected request values only on the request side (`Math.round` for volume/sfxVolume,
 *   `toFixed(2)` for fadeSec).
 * - Receipt fields MUST be actual numbers (never `null`, `""`, `false`, `"0"`, `NaN`) matching the
 *   normalized expected value exactly (preserving real numeric `0`).
 * - Playlists MUST match length, `(runtimeId, workId)` ownership, `tags`, and `trackIds` content.
 */
export function verifySceneAudioSettingsReceipt(receipt, expected = {}) {
  const payload = isPlainObject(receipt) && Object.hasOwn(receipt, 'value') ? receipt.value : receipt;
  if (!isPlainObject(payload) || !isPlainObject(payload.settings)) {
    return { ok: false, error: '未收到有效的场景配乐设置回执，已恢复原值。' };
  }
  const settings = payload.settings;
  if (typeof expected.autoMatch === 'boolean') {
    if (typeof settings.autoMatch !== 'boolean' || settings.autoMatch !== expected.autoMatch) {
      return { ok: false, error: '自动选曲开关回执与请求不一致，已恢复原状态。' };
    }
  }
  for (const key of ['volume', 'sfxVolume']) {
    if (expected[key] !== undefined) {
      const label = key === 'volume' ? '背景音乐音量' : '环境音效音量';
      if (typeof expected[key] !== 'number' || !Number.isFinite(expected[key])) {
        return { ok: false, error: `${label}请求值无效。` };
      }
      const exp = Math.round(expected[key]);
      const got = settings[key];
      if (!Number.isInteger(exp) || exp < 0 || exp > 100) {
        return { ok: false, error: `${label}请求值超出 0–100 范围。` };
      }
      if (typeof got !== 'number' || !Number.isInteger(got) || got < 0 || got > 100 || (got === 0 ? 0 : got) !== (exp === 0 ? 0 : exp)) {
        return { ok: false, error: `${label}回执与请求不一致，已恢复原值。` };
      }
    }
  }
  if (expected.fadeSec !== undefined) {
    if (typeof expected.fadeSec !== 'number' || !Number.isFinite(expected.fadeSec)) {
      return { ok: false, error: '切歌淡入淡出时长请求值无效。' };
    }
    if (expected.fadeSec < 0 || expected.fadeSec > 10) {
      return { ok: false, error: '切歌淡入淡出时长超出 0–10 范围。' };
    }
    const exp = Number(expected.fadeSec.toFixed(2));
    const got = settings.fadeSec;
    if (typeof got !== 'number' || !Number.isFinite(got) || got < 0 || got > 10 || (got === 0 ? 0 : got) !== (exp === 0 ? 0 : exp)) {
      return { ok: false, error: '切歌淡入淡出时长回执与请求不一致，已恢复原值。' };
    }
  }
  if (expected.minHoldTurns !== undefined) {
    const exp = expected.minHoldTurns;
    const got = settings.minHoldTurns;
    if (typeof exp !== 'number' || !Number.isSafeInteger(exp) || exp < 0) {
      return { ok: false, error: '最少保持轮数请求值须为非负整数。' };
    }
    if (typeof got !== 'number' || !Number.isSafeInteger(got) || got < 0 || got !== exp) {
      return { ok: false, error: '最少保持轮数回执与请求不一致，已恢复原值。' };
    }
  }
  if (expected.playlists !== undefined) {
    if (!Array.isArray(expected.playlists) || !Array.isArray(settings.playlists) || settings.playlists.length !== expected.playlists.length) {
      return { ok: false, error: '作品曲单回执与请求不一致，已恢复原配置。' };
    }
    const gotMap = new Map();
    for (const raw of settings.playlists) {
      const norm = normalizePlaylistRow(raw);
      if (!norm || gotMap.has(norm.key)) {
        return { ok: false, error: '作品曲单回执格式无效或存在重复作品，已恢复原配置。' };
      }
      gotMap.set(norm.key, norm);
    }
    for (const rawExp of expected.playlists) {
      const expRow = normalizePlaylistRow(rawExp);
      const gotRow = expRow ? gotMap.get(expRow.key) : null;
      if (!expRow || !gotRow || !sameStringArray(gotRow.tags, expRow.tags) || !sameStringArray(gotRow.trackIds, expRow.trackIds)) {
        return { ok: false, error: '作品曲单回执归属或曲目内容与请求不一致，已恢复原配置。' };
      }
    }
  }
  return { ok: true, settings };
}

/**
 * Call `api.sceneAudio.saveSettings(patch)` and verify the returned settings match `patch`.
 */
export async function saveVerifiedSceneAudioSettings(api, patch) {
  if (!api?.sceneAudio || typeof api.sceneAudio.saveSettings !== 'function') {
    return { ok: false, error: '当前环境不支持保存场景配乐设置' };
  }
  try {
    const receipt = await api.sceneAudio.saveSettings(patch);
    return verifySceneAudioSettingsReceipt(receipt, patch);
  } catch (error) {
    return { ok: false, error: error?.message || '保存场景配乐设置失败，已恢复原值。' };
  }
}

/**
 * Shared race-safe playback controller for Scene Audio (Desktop v17 & Mobile v27).
 * Guarantees:
 * - Only marks playing=true AFTER `audio.play()` actually resolves AND this call is still current.
 * - Switching track, stopping, disabling plugin, or pausing master switch invalidates in-flight
 *   asset loads and pending `play()` calls so late completions NEVER resurrect playback or clobber
 *   a newer track.
 * - Rejection clears stale state and reports failure so the player can retry cleanly.
 */
export function createSceneAudioPlayerController({
  createAudio = (src) => new Audio(src),
  getVolume = () => 0.65,
  isMuted = () => false,
  canPlay = () => true,
  onStateChange = () => {},
  onError = () => {}
} = {}) {
  let seq = 0;
  let activeAudio = null;
  let pendingTrackId = null;
  let playingTrackId = null;

  const currentVolume = () => {
    if (isMuted()) return 0;
    const raw = Number(getVolume());
    if (!Number.isFinite(raw)) return 0.65;
    return Math.max(0, Math.min(1, raw));
  };

  const pauseQuietly = (audio) => {
    if (!audio) return;
    try { audio.pause(); } catch { /* ignore */ }
  };

  const emit = () => {
    onStateChange({
      playing: playingTrackId !== null,
      trackId: playingTrackId,
      pendingTrackId
    });
  };

  function stop() {
    seq++;
    const prev = activeAudio;
    activeAudio = null;
    pendingTrackId = null;
    playingTrackId = null;
    pauseQuietly(prev);
    emit();
  }

  function syncVolume() {
    if (activeAudio) {
      activeAudio.volume = currentVolume();
    }
  }

  function isPending(trackId) {
    return trackId === undefined ? pendingTrackId !== null : pendingTrackId === trackId;
  }

  async function playTrack({ trackId, fetchAsset, loop = false } = {}) {
    const mySeq = ++seq;
    const prev = activeAudio;
    activeAudio = null;
    playingTrackId = null;
    pendingTrackId = trackId ?? null;
    pauseQuietly(prev);
    emit();

    let asset;
    try {
      asset = await fetchAsset(trackId);
    } catch (error) {
      if (mySeq !== seq) return { ok: false, stale: true };
      pendingTrackId = null;
      emit();
      onError(error?.message || String(error || '加载音频资源失败'));
      return { ok: false, error };
    }

    if (mySeq !== seq || !canPlay()) {
      if (mySeq === seq) {
        pendingTrackId = null;
        emit();
      }
      return { ok: false, stale: true };
    }

    const resolved = resolveSceneAudioAssetUrl(asset);
    if (!resolved.ok) {
      pendingTrackId = null;
      emit();
      onError(resolved.error);
      return { ok: false, error: resolved.error };
    }

    let audio;
    try {
      audio = createAudio(resolved.src);
      audio.loop = Boolean(loop);
      audio.volume = currentVolume();
      audio.onended = () => {
        if (mySeq === seq && activeAudio === audio) {
          activeAudio = null;
          pendingTrackId = null;
          playingTrackId = null;
          emit();
        }
      };
    } catch (error) {
      if (mySeq !== seq) return { ok: false, stale: true };
      pendingTrackId = null;
      emit();
      onError(error?.message || '无法创建音频播放器');
      return { ok: false, error };
    }

    activeAudio = audio;
    try {
      await audio.play();
    } catch (error) {
      pauseQuietly(audio);
      if (mySeq !== seq) return { ok: false, stale: true };
      if (activeAudio === audio) activeAudio = null;
      pendingTrackId = null;
      playingTrackId = null;
      emit();
      onError(error?.message || '浏览器拒绝自动播放音频，请再次点击重试');
      return { ok: false, error };
    }

    if (mySeq !== seq || activeAudio !== audio || !canPlay()) {
      pauseQuietly(audio);
      if (activeAudio === audio) {
        activeAudio = null;
        pendingTrackId = null;
        playingTrackId = null;
        emit();
      }
      return { ok: false, stale: true };
    }

    pendingTrackId = null;
    playingTrackId = trackId;
    emit();
    return { ok: true, trackId };
  }

  return {
    playTrack,
    stop,
    syncVolume,
    isPending,
    getState: () => ({ playing: playingTrackId !== null, trackId: playingTrackId, pendingTrackId })
  };
}

/**
 * Describe honest list/hero badge & action wording for bundled plugins (`plg-scene-bgm` / `plg-translate`)
 * when bundled plugin consent/master-switch state should override generic readiness.
 * Returns `null` when normal readiness rules should apply.
 */
export function describeBundledPluginBadge({
  plugin,
  consentSlot,
  executionPaused = false,
  supportsBundled = false
} = {}) {
  const pluginId = plugin?.id || '';
  if (!supportsBundled || !BUNDLED_UI_PLUGIN_IDS.has(pluginId) || !consentSlot) {
    return null;
  }
  const stage = String(consentSlot.stage || '');
  if (stage === 'read-error') {
    return {
      state: 'needs-config',
      label: '状态待核实',
      desktopCls: 'is-warn',
      mobileCls: 'm-tag--warm',
      actionLabel: '核对状态',
      needsConsent: true,
      switchTitle: '未能读取随包插件状态，点击前往核对',
      hint: consentSlot.summary || '未能读取本地插件状态，请刷新核对。',
      stage
    };
  }
  if (stage === 'failed') {
    return {
      state: 'needs-config',
      label: '运行异常',
      desktopCls: 'is-warn',
      mobileCls: 'm-tag--warm',
      actionLabel: '排查异常',
      needsConsent: true,
      switchTitle: '随包插件运行异常，点击进入详情排查',
      hint: consentSlot.summary || '随包插件运行异常，可先停用并排查。',
      stage
    };
  }
  if (stage === 'not-installed') {
    return {
      state: 'needs-consent',
      label: '未安装 · 需核对权限',
      desktopCls: 'is-warn',
      mobileCls: 'm-tag--warm',
      actionLabel: '安装并启用',
      needsConsent: true,
      switchTitle: '需先在详情页安装并核对权限清单',
      hint: '首次使用需安装随包插件并核对权限清单',
      stage
    };
  }
  if (stage === 'installed-disabled') {
    return {
      state: 'needs-consent',
      label: '待确认权限',
      desktopCls: 'is-warn',
      mobileCls: 'm-tag--warm',
      actionLabel: '核对权限并启用',
      needsConsent: true,
      switchTitle: '已安装，需核对权限清单后确认启用',
      hint: '已安装（默认停用），进入详情页核对权限后即可启用',
      stage
    };
  }
  if (stage === 'missing-bundle') {
    return {
      state: 'needs-config',
      label: '缺少随包文件',
      desktopCls: 'is-warn',
      mobileCls: 'm-tag--warm',
      actionLabel: '查看详情',
      needsConsent: true,
      switchTitle: '未在随包清单中找到该插件',
      hint: consentSlot.summary || '未在随包清单中找到该插件，请刷新插件库存核对。',
      stage
    };
  }
  if (executionPaused && (stage === 'ready' || stage === 'enabled-flag-off')) {
    return {
      state: 'paused',
      label: '总开关已暂停',
      desktopCls: 'is-uninstalled',
      mobileCls: 'm-tag--warm',
      actionLabel: '查看详情',
      needsConsent: false,
      switchTitle: '本地插件运行总开关当前处于暂停状态',
      hint: '本地插件运行总开关当前处于暂停状态',
      stage
    };
  }
  if (stage === 'enabled-flag-off') {
    return {
      state: 'off',
      label: '已授权 · 已关闭',
      desktopCls: 'is-uninstalled',
      mobileCls: '',
      actionLabel: '配置',
      needsConsent: false,
      switchTitle: '已完成权限确认，打开开关即可直接启用',
      hint: '已完成权限确认，打开开关即可直接启用',
      stage
    };
  }
  return null;
}
