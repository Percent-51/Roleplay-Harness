import { activationFile } from './activation-file.mjs';
import { join } from 'node:path';
import { createLocalPluginMarket } from '../local-plugins/market.mjs';
import { createAtomicJsonFile, fields, required, hostError } from '../desktop-product/batch1-02-host-support.mjs';
import { turnBody, speechText } from '../media-plugins/turn-text.mjs';
import { createAudioLibrary } from './library.mjs';
import { redactText, safeError, withDeadline } from '../media-plugins/provider-boundary.mjs';

const identity = ['runtimeId', 'workId', 'sessionId'];
const off = () => ({ status: 'off' });
const failed = (code, message) => ({ status: 'error', error: { code: redactText(code), message: redactText(message) } });
const flagValue = value => {
  if (!['on', 'off'].includes(value)) throw hostError('AUDIO_FLAG_INVALID', 'sceneAudio 只能为 on 或 off');
  return value;
};

const DEFAULT_AUDIO_SETTINGS = Object.freeze({ autoMatch: false, volume: 65, sfxVolume: 70, fadeSec: 1.2, minHoldTurns: 0, playlists: [] });

export function createSceneAudioService({ dataRoot, playRead, sceneAudio = 'off', market, pluginDirectory, logger, timeoutMs = 30_000 } = {}) {
  if (typeof playRead !== 'function') throw hostError('AUDIO_BINDING_INVALID', '场景音频需要已有会话读取入口');
  const libraryOwner = createAudioLibrary({ dataRoot });
  const settingsStorage = createAtomicJsonFile({ file: join(dataRoot, 'audio', 'settings.json') });
  const sessions = new Map();
  const activation = activationFile(join(dataRoot, 'audio'));
  let flag = activation.read(flagValue(sceneAudio)), generation = 0, closed = false, ownedMarket;
  const read = () => ({ sceneAudio: closed ? 'off' : flag });
  const pluginMarket = () => market ?? (ownedMarket ??= createLocalPluginMarket({ dataRoot, directory: pluginDirectory, enabled: true, logger }));
  async function library() {
    if (flag === 'off' || closed) return off();
    const tracks = await libraryOwner.scan();
    if (!tracks.some(track => track.kind === 'bgm')) return { status: 'unconfigured', tracks,
      error: { code: 'AUDIO_LIBRARY_NOT_CONFIGURED', message: '未配置曲库' } };
    return { status: 'ready', tracks };
  }
  async function bounded(signal, run) {
    try { return await withDeadline('AUDIO', timeoutMs, signal, run); }
    catch (error) {
      const issue = safeError(error);
      issue.code ??= 'AUDIO_PLUGIN_FAILED';
      throw issue;
    }
  }
  async function select(input, signal, readScene, playlistSource) {
    fields(input, [...identity, 'revision', 'messageId', 'previousTrackId'], 'AUDIO_INPUT_INVALID');
    for (const key of [...identity, 'revision', 'messageId']) required(input[key], key);
    if (input.previousTrackId !== undefined && typeof input.previousTrackId !== 'string') throw hostError('AUDIO_INPUT_INVALID', 'previousTrackId 须为曲库 ID');
    if (flag === 'off' || closed) return off();
    const mine = generation, binding = Object.fromEntries(identity.map(key => [key, input[key]]));
    const snapshot = await readScene(binding);
    signal.throwIfAborted();
    if (identity.some(key => snapshot?.[key] !== input[key]) || snapshot.revision !== input.revision)
      throw hostError('AUDIO_MESSAGE_STALE', '消息已改变，请重新选择当前正文');
    const message = snapshot.messages?.find(row => row.messageId === input.messageId && row.role === 'assistant');
    if (typeof message?.text !== 'string') throw hostError('AUDIO_MESSAGE_MISSING', '找不到当前助手正文');
    const inventory = await library();
    if (mine !== generation || closed) return off();
    if (inventory.status !== 'ready') return inventory;
    const { settings } = await readSettings();
    signal.throwIfAborted();
    // Only the playlist belongs to the source work. Playback history and the
    // two message reads always stay bound to the actual (possibly trial) save.
    const owner = playlistSource ?? binding;
    const playlist = settings.playlists.find(row => row.runtimeId === owner.runtimeId && row.workId === owner.workId);
    if (playlist) inventory.tracks = inventory.tracks.filter(row => row.kind === 'sfx' || playlist.tags.includes(row.tag) || playlist.trackIds.includes(row.id));
    if (!inventory.tracks.some(row => row.kind === 'bgm')) return failed('AUDIO_PLAYLIST_EMPTY', '本作品曲单没有可用音乐');
    const text = speechText(turnBody(message.text, snapshot.originalUi?.templateProtocol));
    const plugins = await pluginMarket();
    signal.throwIfAborted();
    const outcome = await plugins.selectAudio({ text, library: inventory.tracks, previousTrackId: input.previousTrackId ?? null });
    signal.throwIfAborted();
    if (mine !== generation || closed) return off();
    const result = outcome.results.find(row => row.id === 'scene-audio');
    if (!result) {
      const issue = outcome.errors.find(row => row.id === 'scene-audio');
      return failed(issue?.code ?? 'AUDIO_PLUGIN_NOT_ENABLED', issue?.message ?? '请在本地插件市场安装并授权场景音频插件');
    }
    const selection = result.selection;
    if (typeof selection?.description !== 'string' || typeof selection.tag !== 'string'
      || !Array.isArray(selection.sfxIds))
      return failed('AUDIO_SELECTION_INVALID', '场景音频插件未返回有效描述和曲库选择');
    if (selection.description.length > 4096 || selection.tag.length > 4096 || selection.sfxIds.length > inventory.tracks.length)
      return failed('AUDIO_RESPONSE_TOO_LARGE', '场景音频返回的说明或音效列表过长');
    if (new Set(selection.sfxIds).size !== selection.sfxIds.length) return failed('AUDIO_SELECTION_INVALID', '音效列表含重复项');
    if (selection.trackId === null) return failed('AUDIO_TAG_UNAVAILABLE', `曲库没有“${selection.tag}”标签的音乐`);
    const track = inventory.tracks.find(row => row.kind === 'bgm' && row.id === selection.trackId && row.tag === selection.tag);
    const sfx = selection.sfxIds.map(id => inventory.tracks.find(row => row.kind === 'sfx' && row.id === id));
    if (!track || sfx.some(row => !row)) return failed('AUDIO_SELECTION_INVALID', '场景音频插件选择了曲库之外的音频');
    const current = await readScene(binding);
    signal.throwIfAborted();
    if (mine !== generation || closed) return off();
    if (current.revision !== snapshot.revision || current.messages?.find(row => row.messageId === input.messageId)?.text !== message.text)
      throw hostError('AUDIO_MESSAGE_STALE', '选曲期间消息已改变，请重新选择');
    const key = JSON.stringify(binding), last = sessions.get(key);
    const previous = inventory.tracks.find(row => row.id === last?.trackId);
    const elapsed = last ? last.elapsed + Number(last.messageId !== input.messageId) : 0;
    const hold = previous && elapsed < settings.minHoldTurns && previous.id !== track.id;
    const chosen = hold ? previous : track;
    sessions.delete(key);
    sessions.set(key, { trackId: chosen.id, elapsed: chosen.id === previous?.id ? elapsed : 0, messageId: input.messageId });
    if (sessions.size > 256) sessions.delete(sessions.keys().next().value);
    return { status: 'selected', description: redactText(selection.description), tag: chosen.tag, track: chosen, sfx, messageId: input.messageId,
      ...(hold ? { held: true, requestedTag: selection.tag, remainingTurns: settings.minHoldTurns - elapsed } : {}) };
  }
  async function readSettings(input = {}) {
    fields(input, [], 'AUDIO_INPUT_INVALID');
    const stored = (await settingsStorage.read()) ?? {};
    return { ...read(), settings: { ...DEFAULT_AUDIO_SETTINGS, ...stored } };
  }
  async function saveSettings(input = {}) {
    fields(input, ['autoMatch', 'volume', 'sfxVolume', 'fadeSec', 'minHoldTurns', 'playlists'], 'AUDIO_INPUT_INVALID');
    const patch = {};
    if (input.minHoldTurns !== undefined) {
      if (!Number.isSafeInteger(input.minHoldTurns) || input.minHoldTurns < 0) throw hostError('AUDIO_INPUT_INVALID','冷却轮数须为非负整数');
      patch.minHoldTurns = input.minHoldTurns;
    }
    if (input.playlists !== undefined) {
      const seen = new Set();
      if (!Array.isArray(input.playlists)) throw hostError('AUDIO_INPUT_INVALID','曲单须为数组');
      patch.playlists = input.playlists.map(row => {
        fields(row,['runtimeId','workId','tags','trackIds'],'AUDIO_INPUT_INVALID');
        const {runtimeId,workId,tags=[],trackIds=[]} = row, key = JSON.stringify([runtimeId,workId]);
        if (seen.has(key) || !Array.isArray(tags) || !Array.isArray(trackIds) || !(tags.length + trackIds.length)
          || [runtimeId,workId,...tags,...trackIds].some(value => typeof value !== 'string' || !value.trim()))
          throw hostError('AUDIO_INPUT_INVALID','每部作品限一张非空曲单');
        seen.add(key); return {runtimeId,workId,tags,trackIds};
      });
    }
    if (input.autoMatch !== undefined) {
      if (typeof input.autoMatch !== 'boolean') throw hostError('AUDIO_INPUT_INVALID', 'autoMatch 须为布尔值');
      patch.autoMatch = input.autoMatch;
    }
    for (const k of ['volume', 'sfxVolume']) {
      if (input[k] !== undefined) {
        const n = Number(input[k]);
        if (!Number.isFinite(n) || n < 0 || n > 100) throw hostError('AUDIO_INPUT_INVALID', `${k} 须为 0–100 的数字`);
        patch[k] = Math.round(n);
      }
    }
    if (input.fadeSec !== undefined) {
      const f = Number(input.fadeSec);
      if (!Number.isFinite(f) || f < 0 || f > 10) throw hostError('AUDIO_INPUT_INVALID', 'fadeSec 须为 0–10 的数字');
      patch.fadeSec = Number(f.toFixed(2));
    }
    const next = await settingsStorage.change(prev => {
      const merged = { ...DEFAULT_AUDIO_SETTINGS, ...(prev ?? {}), ...patch };
      return { value: merged, result: merged };
    });
    return { ...read(), settings: next };
  }
  async function importTrack(input = {}) {
    fields(input, ['fileName', 'kind', 'tag', 'base64'], 'AUDIO_IMPORT_INVALID');
    const imported = await libraryOwner.importTrack(input);
    return { status: 'ready', ...imported };
  }
  return {
    read, library, readSettings, saveSettings, importTrack,
    select(input, { signal, readScene = playRead, playlistSource } = {}) {
      return bounded(signal, current => select(input, current, readScene, playlistSource));
    },
    setFlag(input) {
      fields(input, ['sceneAudio'], 'AUDIO_FLAG_INVALID');
      const next = flagValue(input.sceneAudio);
      if (closed) return read();
      activation.save(next);
      flag = next;
      generation++;
      return read();
    },
    async asset(input, { signal } = {}) {
      fields(input, ['trackId'], 'AUDIO_INPUT_INVALID'); required(input.trackId, 'trackId');
      if (flag === 'off' || closed) return off();
      const mine = generation, value = await bounded(signal, current => libraryOwner.asset(input.trackId, current));
      return mine !== generation || closed ? off() : value;
    },
    async close() { if (closed) return; closed = true; generation++; if (ownedMarket) await (await ownedMarket).close(); },
  };
}
