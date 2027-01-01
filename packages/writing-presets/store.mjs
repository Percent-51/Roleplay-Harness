import { createAtomicJsonFile } from '../desktop-product/batch1-02-host-support.mjs';
import { clone, failure, jsonData, object } from '../agent-tavern-runtime/protocol.mjs';
import { memoryV2ScopeKey } from '../memory-service/v2/scope.mjs';
import { BUILTIN_WRITING_PRESETS, writingCatalog, validateWritingPreset, resolveWritingSpecification } from './specification.mjs';

const FORMAT = 'writing-presets-store/v1';
const fresh = () => ({ format: FORMAT, entries: [], playerPresetId: null, sessions: [] });
export function writingPresetScopeKey(scope) {
  try { return memoryV2ScopeKey(scope); }
  catch { throw failure('WRITING_PRESET_SCOPE_INVALID', '写作预设需要当前五维会话范围'); }
}
function checked(value) {
  if (value === undefined) return fresh();
  jsonData(value);
  if (!object(value) || value.format !== FORMAT || !Array.isArray(value.entries) || !Array.isArray(value.sessions))
    throw failure('WRITING_PRESET_STORE_INVALID', '写作预设存储格式无效');
  const ids = new Set(writingCatalog(value.entries.map(validateWritingPreset)).map(row => row.id));
  if (value.playerPresetId !== null && !ids.has(value.playerPresetId)) throw failure('WRITING_PRESET_NOT_FOUND', '玩家默认预设不存在');
  const scopes = new Set();
  for (const row of value.sessions) {
    if (!object(row)) throw failure('WRITING_PRESET_STORE_INVALID', '会话选择记录须为对象');
    const key = writingPresetScopeKey(row.scope);
    if (scopes.has(key) || row.presetId !== null && !ids.has(row.presetId)) throw failure('WRITING_PRESET_STORE_INVALID', '会话预设选择无效');
    scopes.add(key);
  }
  return clone(value);
}
const allEntries = value => writingCatalog(value.entries);
function selected(value, scope, work) {
  const key = writingPresetScopeKey(scope);
  const session = value.sessions.find(row => writingPresetScopeKey(row.scope) === key);
  return selectPreset(value, work, session);
}
function selectPreset(value, work, session) {
  const presetId = session ? session.presetId : value.playerPresetId ?? work.writingPresetId ?? null;
  const preset = presetId === null ? null : allEntries(value).find(row => row.id === presetId);
  if (presetId !== null && !preset) throw failure('WRITING_PRESET_NOT_FOUND', '作品引用的写作预设不存在');
  return { preset, presetId, source: session ? 'session' : presetId === null ? 'off' : value.playerPresetId !== null ? 'player' : 'work',
    sessionPresetId: session ? session.presetId : undefined };
}

/** Reuses the existing serialized, atomic file owner; fsOps supplies the Mock dependency boundary. */
export function createWritingPresetStore({ file, fsOps, onRead } = {}) {
  const storage = createAtomicJsonFile({ file, ...(fsOps ? { fsOps } : {}) });
  function invalidJson(error) {
    if (error instanceof SyntaxError) throw failure('WRITING_PRESET_STORE_INVALID', '写作预设文件不是有效 JSON，请核对备份');
    throw error;
  }
  const disk = {
    read: () => storage.read().catch(invalidJson),
    change: transform => storage.change(transform).catch(invalidJson),
  };
  const api = {
    async list() { const value = checked(await disk.read()); return { entries: clone(allEntries(value)), playerPresetId: value.playerPresetId }; },
    // No session exists yet. Do not borrow a live scope or publish an onRead
    // selection for what is still just an author's preview.
    async readNew({ work }) {
      const { preset, presetId, source } = selectPreset(checked(await disk.read()), work);
      return { source, presetId, resolved: resolveWritingSpecification({ work, preset, explicit: source === 'player' }) };
    },
    save({ entry }) {
      const validated = validateWritingPreset(entry);
      if (BUILTIN_WRITING_PRESETS.some(row => row.id === validated.id)) throw failure('WRITING_PRESET_BUILTIN', '请用新ID保存自建预设');
      return disk.change(current => { const value = checked(current), index = value.entries.findIndex(row => row.id === validated.id);
        if (index < 0 && allEntries(value).some(row => row.id === validated.id))
          throw failure('WRITING_PRESET_BUILTIN', '请用新ID保存自建预设');
        if (index < 0) value.entries.push(validated); else value.entries[index] = validated;
        return { value, result: clone(validated) }; });
    },
    setPlayer({ presetId }) {
      return disk.change(current => { const value = checked(current);
        if (presetId !== null && !allEntries(value).some(row => row.id === presetId)) throw failure('WRITING_PRESET_NOT_FOUND', '所选写作预设不存在');
        value.playerPresetId = presetId; return { value, result: { playerPresetId: presetId } }; });
    },
    selectSession({ scope, presetId, inherit = false }) {
      const key = writingPresetScopeKey(scope);
      if (typeof inherit !== 'boolean') throw failure('WRITING_PRESET_INPUT', '继承选择需要布尔值');
      return disk.change(current => { const value = checked(current);
        if (!inherit && presetId !== null && !allEntries(value).some(row => row.id === presetId)) throw failure('WRITING_PRESET_NOT_FOUND', '所选写作预设不存在');
        value.sessions = value.sessions.filter(row => writingPresetScopeKey(row.scope) !== key);
        if (!inherit) value.sessions.push({ scope: clone(scope), presetId });
        return { value, result: { scope: clone(scope), ...(inherit ? { inherit: true } : { presetId }) } }; });
    },
    async read({ scope, work = {} }) {
      const value = checked(await disk.read()), selection = selected(value, scope, work);
      onRead?.({ scope, preset: selection.preset });
      const explicit = selection.source === 'session' || selection.source === 'player';
      return { ...selection, explicit, entries: clone(allEntries(value)), resolved: resolveWritingSpecification({ work, preset: selection.preset, explicit }) };
    },
  };
  return Object.freeze(api);
}

/** Only the host can supply a live scope and its inheritance policy. Probing must not open a save. */
export function bindWritingPresetSessions(store, contexts) {
  const current = (input, allowBusy) => {
    const resolve = contexts.get(input.scope?.runtimeId);
    if (!resolve) throw failure('WRITING_PRESET_UNSUPPORTED', '当前运行端口未接入本档写作预设');
    const context = resolve(input, { allowBusy });
    if (input.workId !== context.scope.workId || input.sessionId !== context.scope.sessionId ||
      writingPresetScopeKey(input.scope) !== writingPresetScopeKey(context.scope))
      throw failure('PLAY_SCOPE_INVALID', '预设选择不属于当前存档或分支，请重新打开存档');
    return context;
  };
  return Object.freeze({
    runtimeIds: Object.freeze([...contexts.keys()]),
    list: store.list, save: store.save, setPlayer: store.setPlayer,
    async read(input) { return store.read(current(input, true)); },
    async selectSession(input) {
      const { scope } = current(input, false);
      return store.selectSession({ scope, presetId: input.presetId, inherit: input.inherit });
    },
  });
}
