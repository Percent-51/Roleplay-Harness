/**
 * 桌面端「引擎」页全局配置服务（rph-engine-config@0.2）。
 *
 * 本模块只负责 dataRoot 下的全局配置，不绑定单张卡，也不读取或保存模型密钥。
 * 引擎配置数据文件固定为 dataRoot/rph-0.2/engine-config.json；除写作预设外，所有写操作
 * 必须携带 expectedRevision，并与文件当前数字 revision 比较后原子提交。读取永远返回深拷贝，
 * 调用方修改返回值不会影响已持久化配置。
 *
 * 接口：
 * - read()：返回 { revision, presets, worldbooks, regex, atTuning, writingPresets }。
 * - listPresets()：ST 预设库 { revision, entries, activeId }。
 * - importPreset({ id, name, preset, generation?, expectedRevision })：新增 ST 预设；
 *   id 已存在时拒绝，不覆盖。preset 保留原始 ST JSON，generation 缺省从原字段推导。
 * - savePreset({ entry, expectedRevision })：按 entry.id 新建或更新 ST 预设；entry 为 { id, name, preset, generation? }。
 * - deletePreset({ id, expectedRevision })：删除；删除当前激活项时同时清空 activeId。
 * - activatePreset({ id|null, expectedRevision })：切换当前 ST 预设。
 * - readWorldbooks()/saveWorldbookBinding({ entry, book?, expectedRevision })/
 *   setWorldbookEnabled({ id, enabled, expectedRevision })/
 *   deleteWorldbookBinding({ id, expectedRevision })/
 *   reorderWorldbooks({ ids, expectedRevision })：全局世界书绑定，entries 顺序即绑定顺序。
 * - readWorldbookContent({ id })：读取绑定的全局书正文；没有绑定或正文时返回 undefined。
 *   正文独立保存于 global-worldbooks/<安全 ID>.json，支持原始 ST 书 JSON。
 *   保存正文不改变绑定 schema；覆盖与删除保留 previousContent 供恢复，删除写入空正文墓碑。
 * - readRegex()/saveRegex({ entry, expectedRevision })/
 *   setRegexEnabled({ id, enabled, expectedRevision })/
 *   deleteRegex({ id, expectedRevision })/
 *   reorderRegex({ ids, expectedRevision })/
 *   saveRegexPolicy({ allowCardRegex, expectedRevision })：全局正则原对象与单卡正则默认授权。
 * - readAtTuning()/saveAtTuning({ tuning, expectedRevision })：AT 全局默认调优参数。
 * - listWritingPresets()：直接读取现有 packages/writing-presets 库，不复制第二套预设；
 *   返回 { revision, entries, playerPresetId }。这里的 revision 是不透明内容 token
 *   （sha256:...），由 writing-presets.json 的规范化完整 JSON 计算，不是数字修订号，
 *   也不写回文件；它独立于 engine-config.json 的数字 revision。
 * - activateWritingPreset({ presetId|null, expectedRevision })：把通用写作预设选择写入现有
 *   dataRoot/rph-0.2/writing-presets.json 的玩家默认位。expectedRevision 必须是上述内容 token；
 *   原子写入前重算并比较，旧 createWritingPresetStore 改动过 entries/sessions/playerPresetId
 *   时同样会触发 WRITING_PRESET_STALE。两个文件各自 CAS，不组成跨文件事务。
 *
 * ST 预设 generation 推导字段：
 *   temperature    <- preset.temperature / preset.temp_openai
 *   contextLength  <- preset.contextLength / preset.openai_max_context
 *   maxOutputTokens<- preset.maxOutputTokens / preset.openai_max_tokens
 *   stream         <- preset.stream / preset.stream_openai
 *   scanDepth      <- preset.scanDepth / preset.scan_depth / preset.world_info_settings.world_info_depth
 * 显式传入的 generation 覆盖同名字段；未出现的字段不臆造。
 * Top-P 只存 preset.top_p，运行时从原字段取值，清空后不会被旧的派生值覆盖。
 *
 * 默认 AT 调优参数：staticLoreCooldownTurns=10（0 关闭静态防重复），
 * toolResultPruning='balanced'，autoCompactionThreshold=0.8，
 * defaultMaxOutputTokens=null（使用模型默认输出能力）。单卡正则默认沿用 ST 无配置时的行为。
 * AT host 消费 staticLoreCooldownTurns、toolResultPruning（off / balanced 入前控体积+活跃期 Append-Only+边界折入 LoreStub/v1 / aggressive 旧激进模式）、
 * autoCompactionThreshold 与 defaultMaxOutputTokens，并按会话冻结静态偏好、接入热推/样文与可选语义检索。
 * AT_TURN_DEFAULTS 中的开关按轮生效，不属于冻结的预设。
 */
import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';
import { createAtomicJsonFile, fields, hostError } from './batch1-02-host-support.mjs';
import { checkedPath } from './rph-0.2-real-host-files.mjs';
import { localConsentRoot } from './local-card-consent.mjs';
import { clone, identifier, jsonData, object, requireText } from '../agent-tavern-runtime/protocol.mjs';
import { writingPresetScopeKey } from '../writing-presets/store.mjs';
import { writingCatalog, validateWritingPreset } from '../writing-presets/specification.mjs';
import { normalizeModelHabits } from '../agent-tavern-runtime/model-habits.mjs';
import { inspectStRegexPattern } from '../compatibility/st-compat/regex/index.mjs';
import { ENGINE_PRESET_DEFAULTS, normalizeHotPush } from '../agent-tavern-runtime/engine-preset.mjs';
import { BUILTIN_LW_PRESETS, normalizeLwPreset } from '../cooperative-rp-runtime/team-engine/presets.mjs';

const SCHEMA = 'rph-engine-config@0.2';
const FILE = ['rph-0.2', 'engine-config.json'];
const PRESET_GENERATION_FIELDS = ['temperature', 'contextLength', 'maxOutputTokens', 'stream', 'scanDepth'];
const AT_TURN_DEFAULTS = Object.freeze({ sceneTimeCues: true, earlyHistory: false, stableWriterPrefix: false });
export function atTurnStartupOptions() {
  const options = { ...AT_TURN_DEFAULTS };
  for (const [key, value] of Object.entries({ sceneTimeCues: process.env.RPH_AT_SCENE_TIME_CUES,
    earlyHistory: process.env.RPH_AT_EARLY_HISTORY, stableWriterPrefix: process.env.RPH_AT_STABLE_WRITER_PREFIX })) {
    if (value === '0' || value === '1') options[key] = value === '1';
  }
  return options;
}
const AT_TUNING_FIELDS = ['staticLoreCooldownTurns', 'toolResultPruning', 'autoCompactionThreshold', 'defaultMaxOutputTokens',
  'playerControlMode', 'antiRepetitionLevel', 'directorMode', 'hotPush', 'styleRecall', 'semanticRetrieval', 'stylePresetItems',
  'actionSuggestions', ...Object.keys(AT_TURN_DEFAULTS)];
const PRUNING_MODES = ['off', 'balanced', 'aggressive'];
const ST_COMPAT_FIELDS = ['relaxedDisplayTags', 'trustCardUi', 'defaultSandbox', 'panelGeneration', 'autoSend'];
const BUILTIN_LW_IDS = new Set(BUILTIN_LW_PRESETS.map(entry => entry.id));
const fail = (code, message) => hostError(code, message);
const worldbookOperations = new Map();
const WORLDBOOK_CONTENT_FORMAT = 'global-worldbook-content/v1';

const defaults = () => ({
  schema: SCHEMA,
  revision: 0,
  presets: { entries: [], activeId: null },
  lwPresets: { entries: [], activeId: null },
  worldbooks: { entries: [] },
  regex: { entries: [], allowCardRegex: true },
  atTuning: { staticLoreCooldownTurns: 10, toolResultPruning: 'balanced', autoCompactionThreshold: 0.8, defaultMaxOutputTokens: null,
    ...ENGINE_PRESET_DEFAULTS, hotPush: normalizeHotPush(), styleRecall: { enabled: false, mode: 'dynamic-scene' },
    semanticRetrieval: { enabled: false }, stylePresetItems: [] },
  stCompat: { relaxedDisplayTags: true, trustCardUi: false, defaultSandbox: true, panelGeneration: false, autoSend: false },
});

const revisionOf = value => {
  if (!Number.isSafeInteger(value) || value < 0) throw fail('ENGINE_CONFIG_REVISION', 'expectedRevision 须为非负整数');
  return value;
};

const resourceId = (value, label = 'ID') => {
  if (typeof value !== 'string' || !value.trim() || value.length > 256 || /[\x00-\x1f]/.test(value))
    throw fail('ENGINE_CONFIG_INPUT', `${label}须为不含控制字符的非空文本`);
  return value;
};

// 旧绑定允许任意资源 ID；只有新的磁盘正文接口要求 ID 可作为 Windows 文件名。
const worldbookFileName = id => typeof id === 'string' && id.trim() &&
  !/[\\/:<>"|?*\x00-\x1f]/.test(id) && id !== '.' && id !== '..' && !/[. ]$/.test(id) &&
  !/^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(id) ? id + '.json' : undefined;

function worldbookContent(value) {
  if (value === undefined) return undefined;
  const book = value?.format === WORLDBOOK_CONTENT_FORMAT ? value.content : value;
  if (book === null) return undefined;
  if (!object(book) || !Array.isArray(book.entries) && !object(book.entries))
    throw fail('ENGINE_WORLDBOOK_CONTENT', '全局世界书正文须包含 entries 数组或对象');
  jsonData(book);
  return clone(book);
}

const positiveInt = (value, label) => {
  if (!Number.isSafeInteger(value) || value < 1) throw fail('ENGINE_CONFIG_INPUT', `${label}须为正整数`);
  return value;
};

const nonNegativeInt = (value, label) => {
  if (!Number.isSafeInteger(value) || value < 0) throw fail('ENGINE_CONFIG_INPUT', `${label}须为非负整数`);
  return value;
};

const pick = (source, keys) => {
  for (const key of keys) if (Object.hasOwn(source, key) && source[key] !== undefined) return source[key];
  return undefined;
};

function generationFor(preset, explicit = {}) {
  if (explicit !== undefined) {
    if (!object(explicit)) throw fail('ENGINE_CONFIG_INPUT', 'generation 须为对象');
    const unknown = Object.keys(explicit).filter(key => !PRESET_GENERATION_FIELDS.includes(key));
    if (unknown.length) throw fail('ENGINE_CONFIG_INPUT', `generation 含未知字段：${unknown.join(', ')}`);
  }
  const source = explicit ?? {};
  const value = {
    ...(source.temperature !== undefined || preset.temperature !== undefined || preset.temp_openai !== undefined
      ? { temperature: source.temperature ?? pick(preset, ['temperature', 'temp_openai']) } : {}),
    ...(source.contextLength !== undefined || preset.contextLength !== undefined || preset.openai_max_context !== undefined
      ? { contextLength: source.contextLength ?? pick(preset, ['contextLength', 'openai_max_context']) } : {}),
    ...(source.maxOutputTokens !== undefined || preset.maxOutputTokens !== undefined || preset.openai_max_tokens !== undefined
      ? { maxOutputTokens: source.maxOutputTokens ?? pick(preset, ['maxOutputTokens', 'openai_max_tokens']) } : {}),
    ...(source.stream !== undefined || preset.stream !== undefined || preset.stream_openai !== undefined
      ? { stream: source.stream ?? pick(preset, ['stream', 'stream_openai']) } : {}),
    ...(source.scanDepth !== undefined || preset.scanDepth !== undefined || preset.scan_depth !== undefined
      || preset.world_info_settings?.world_info_depth !== undefined
      ? { scanDepth: source.scanDepth ?? pick(preset, ['scanDepth', 'scan_depth'])
        ?? preset.world_info_settings?.world_info_depth } : {}),
  };
  if (value.temperature !== undefined && (typeof value.temperature !== 'number' || !Number.isFinite(value.temperature)
    || value.temperature < 0 || value.temperature > 5)) throw fail('ENGINE_CONFIG_INPUT', 'temperature 须为 0–5 的有限数字');
  if (value.contextLength !== undefined) positiveInt(value.contextLength, 'contextLength');
  if (value.maxOutputTokens !== undefined) positiveInt(value.maxOutputTokens, 'maxOutputTokens');
  if (value.stream !== undefined && typeof value.stream !== 'boolean') throw fail('ENGINE_CONFIG_INPUT', 'stream 须为布尔值');
  if (value.scanDepth !== undefined) nonNegativeInt(value.scanDepth, 'scanDepth');
  return value;
}

function presetEntry(input, { stored = false } = {}) {
  if (!object(input)) throw fail('ENGINE_CONFIG_INPUT', '预设条目须为对象');
  const allowed = ['id', 'name', 'preset', 'generation'];
  const unknown = Object.keys(input).filter(key => !allowed.includes(key));
  if (unknown.length) throw fail('ENGINE_CONFIG_INPUT', `预设条目含未知字段：${unknown.join(', ')}`);
  identifier(input.id, '预设 ID');
  requireText(input.name, '预设名称');
  if (!object(input.preset)) throw fail('ENGINE_CONFIG_INPUT', 'preset 须为原始 ST JSON 对象');
  jsonData(input.preset);
  // 旧版将这个字段原样保留。不能让一个旧预设妨碍打开配置、切换或修正它。
  const topP = input.preset.top_p;
  if (!stored && topP != null && (!Number.isFinite(topP) || topP < 0 || topP > 1))
    throw fail('ENGINE_CONFIG_INPUT', 'Top-P 须为 0 到 1 之间的数字，也可以留空');
  return { id: input.id, name: input.name, preset: clone(input.preset), generation: generationFor(input.preset, input.generation) };
}

function worldbookEntry(input, previous, computedEntryCount) {
  if (!object(input)) throw fail('ENGINE_CONFIG_INPUT', '世界书绑定须为对象');
  const allowed = ['id', 'name', 'enabled', 'entryCount'];
  const unknown = Object.keys(input).filter(key => !allowed.includes(key));
  if (unknown.length) throw fail('ENGINE_CONFIG_INPUT', `世界书绑定含未知字段：${unknown.join(', ')}`);
  const id = resourceId(input.id, '世界书 ID');
  const name = input.name === undefined ? previous?.name ?? id : resourceId(input.name, '世界书名称');
  const enabled = input.enabled === undefined ? previous?.enabled ?? true : input.enabled;
  if (typeof enabled !== 'boolean') throw fail('ENGINE_CONFIG_INPUT', '世界书 enabled 须为布尔值');
  const rawCount = computedEntryCount !== undefined ? computedEntryCount
    : input.entryCount !== undefined ? input.entryCount : previous?.entryCount;
  const entryCount = rawCount === undefined ? undefined : nonNegativeInt(rawCount, '世界书 entryCount');
  return { id, name, enabled, ...(entryCount === undefined ? {} : { entryCount }) };
}

function regexEntry(input) {
  if (!object(input)) throw fail('ENGINE_CONFIG_INPUT', '正则条目须为对象');
  jsonData(input);
  const id = resourceId(input.id, '正则 ID');
  return { ...clone(input), id };
}

function assertRegexPattern(entry) {
  const check = inspectStRegexPattern(entry);
  if (check.status === 'invalid') throw fail('ENGINE_REGEX_INVALID', check.code === 'ST_REGEX_MACRO_MODE'
    ? '查找表达式的宏替换方式无效，请修改后再启用。' : '正则表达式无法编译，请检查匹配内容、分隔符和标志。');
}

function atTuning(input) {
  if (!object(input)) throw fail('ENGINE_CONFIG_INPUT', 'AT 调优参数须为对象');
  try { jsonData(input); }
  catch (error) { throw fail('ENGINE_CONFIG_INPUT', error.message); }
  const unknown = Object.keys(input).filter(key => !AT_TUNING_FIELDS.includes(key));
  if (unknown.length) throw fail('ENGINE_CONFIG_INPUT', `AT 调优参数含未知字段：${unknown.join(', ')}`);
  const value = {};
  for (const key of ['actionSuggestions', ...Object.keys(AT_TURN_DEFAULTS)]) {
    if (!Object.hasOwn(input, key)) continue;
    if (typeof input[key] !== 'boolean') throw fail('ENGINE_CONFIG_INPUT', `${key} 须为布尔值`);
    value[key] = input[key];
  }
  if (input.staticLoreCooldownTurns !== undefined)
    value.staticLoreCooldownTurns = nonNegativeInt(input.staticLoreCooldownTurns, 'staticLoreCooldownTurns');
  if (input.toolResultPruning !== undefined) {
    if (!PRUNING_MODES.includes(input.toolResultPruning)) throw fail('ENGINE_CONFIG_INPUT', 'toolResultPruning 须为 off、balanced 或 aggressive');
    value.toolResultPruning = input.toolResultPruning;
  }
  if (input.autoCompactionThreshold !== undefined) {
    const threshold = input.autoCompactionThreshold;
    if (typeof threshold !== 'number' || !Number.isFinite(threshold) || threshold <= 0 || threshold > 1)
      throw fail('ENGINE_CONFIG_INPUT', 'autoCompactionThreshold 须为 (0,1] 的有限数字');
    value.autoCompactionThreshold = threshold;
  }
  if (input.defaultMaxOutputTokens !== undefined)
    value.defaultMaxOutputTokens = input.defaultMaxOutputTokens === null ? null
      : positiveInt(input.defaultMaxOutputTokens, 'defaultMaxOutputTokens');
  for (const [key, choices] of Object.entries({ playerControlMode: ['strict', 'relaxed'],
    antiRepetitionLevel: ['off', 'mild', 'strong'], directorMode: ['off', 'subtle', 'active'] })) {
    if (!Object.hasOwn(input, key)) continue;
    if (!choices.includes(input[key])) throw fail('ENGINE_CONFIG_INPUT', `${key} 须为 ${choices.join('、')}`);
    value[key] = input[key];
  }
  for (const [key, fields] of Object.entries({ hotPush: ['enabled', 'maxEntries', 'maxChars'],
    styleRecall: ['enabled', 'mode'], semanticRetrieval: ['enabled'] })) {
    if (!Object.hasOwn(input, key)) continue;
    const nested = input[key];
    if (!object(nested) || Object.keys(nested).some(field => !fields.includes(field)))
      throw fail('ENGINE_CONFIG_INPUT', `${key} 含未知字段或不是对象`);
    if (Object.hasOwn(nested, 'enabled') && typeof nested.enabled !== 'boolean')
      throw fail('ENGINE_CONFIG_INPUT', `${key}.enabled 须为布尔值`);
    if (key === 'hotPush') {
      try { normalizeHotPush(nested); }
      catch (error) { throw fail('ENGINE_CONFIG_INPUT', error.message); }
    }
    if (key === 'styleRecall' && Object.hasOwn(nested, 'mode') && !['fixed', 'opening', 'dynamic-scene'].includes(nested.mode))
      throw fail('ENGINE_CONFIG_INPUT', 'styleRecall.mode 须为 fixed、opening 或 dynamic-scene');
    value[key] = clone(nested);
  }
  if (Object.hasOwn(input, 'stylePresetItems')) {
    if (!Array.isArray(input.stylePresetItems) || Array.from(input.stylePresetItems).some(row => !object(row)
      || Object.keys(row).some(key => !['enabled', 'text'].includes(key)) || typeof row.enabled !== 'boolean'
      || typeof row.text !== 'string' || !row.text.trim()))
      throw fail('ENGINE_CONFIG_INPUT', 'stylePresetItems 须为含 enabled 布尔值与非空 text 的风格条目数组');
    value.stylePresetItems = clone(input.stylePresetItems);
  }
  return value;
}

function mergeAtTuning(previous, patch) {
  const merged = { ...previous, ...patch };
  for (const key of ['hotPush', 'styleRecall', 'semanticRetrieval'])
    merged[key] = { ...previous[key], ...patch[key] };
  return merged;
}

function stCompat(input) {
  if (!object(input)) throw fail('ENGINE_CONFIG_INPUT', 'stCompat 须为对象');
  const unknown = Object.keys(input).filter(key => key !== 'externalAccess' && !ST_COMPAT_FIELDS.includes(key));
  if (unknown.length) throw fail('ENGINE_CONFIG_INPUT', `stCompat 含未知字段：${unknown.join(', ')}`);
  const value = {};
  if (input.externalAccess !== undefined) {
    if (!['restricted', 'public'].includes(input.externalAccess))
      throw fail('ENGINE_CONFIG_INPUT', '请确认原作外部访问的范围');
    value.externalAccess = input.externalAccess;
  }
  for (const key of ST_COMPAT_FIELDS) {
    if (input[key] !== undefined) {
      if (typeof input[key] !== 'boolean') throw fail('ENGINE_CONFIG_INPUT', `${key} 须为布尔值`);
      value[key] = input[key];
    }
  }
  return value;
}

function lwPresetEntry(input) {
  if (!object(input)) throw fail('LW_PRESET_INVALID', 'LW 预设须为对象');
  try { jsonData(input); }
  catch (error) { throw fail('LW_PRESET_INVALID', error.message); }
  const normalized = normalizeLwPreset(input);
  return clone({
    format: normalized.format,
    id: normalized.id,
    name: normalized.name,
    description: normalized.description,
    gmTone: normalized.gmTone,
    ...(normalized.difficultyMode !== undefined ? { difficultyMode: normalized.difficultyMode } : {}),
    writingPreset: normalized.writingPreset,
    styleAnchor: normalized.styleAnchor,
    roles: normalized.roles,
    skills: normalized.skills,
    tuning: normalized.tuning,
  });
}

const BUILTIN_LW_PLAIN = Object.freeze(BUILTIN_LW_PRESETS.map(entry => lwPresetEntry(entry)));

/** 配置边界统一校验；旧四字段配置及部分配置均补核心兼容默认。 */
export function normalizeAtTuning(input, turnDefaults = AT_TURN_DEFAULTS) {
  return { ...turnDefaults, ...mergeAtTuning(defaults().atTuning, atTuning(input)) };
}

const renderRuntime = id => id === 'sillytavern' || id === 'agent-tavern';
const validDepth = depth => Number.isSafeInteger(depth) && depth >= 0;
function checked(row) {
  if (row === undefined) return defaults();
  if (!object(row) || row.schema !== SCHEMA || !Number.isSafeInteger(row.revision) || row.revision < 0
    || row.renderDepth !== undefined && (!object(row.renderDepth) || Object.entries(row.renderDepth).some(([id,n]) => !renderRuntime(id) || !validDepth(n)))
    || !object(row.presets) || !Array.isArray(row.presets.entries)
    || row.presets.activeId !== null && typeof row.presets.activeId !== 'string'
    || !object(row.worldbooks) || !Array.isArray(row.worldbooks.entries)
    || !object(row.regex) || !Array.isArray(row.regex.entries) || typeof row.regex.allowCardRegex !== 'boolean'
    || !object(row.atTuning)) throw fail('ENGINE_CONFIG_STORAGE', '引擎配置文件无效，保留原文件');
  const presetIds = new Set();
  for (const entry of row.presets.entries) {
    const value = presetEntry(entry, { stored: true });
    if (presetIds.has(value.id)) throw fail('ENGINE_CONFIG_STORAGE', '引擎配置预设 ID 重复');
    presetIds.add(value.id);
  }
  if (row.presets.activeId !== null && !presetIds.has(row.presets.activeId))
    throw fail('ENGINE_CONFIG_STORAGE', '当前激活预设不存在');
  const worldbookIds = new Set();
  for (const entry of row.worldbooks.entries) {
    const value = worldbookEntry(entry);
    if (worldbookIds.has(value.id)) throw fail('ENGINE_CONFIG_STORAGE', '全局世界书 ID 重复');
    worldbookIds.add(value.id);
  }
  const regexIds = new Set();
  for (const entry of row.regex.entries) {
    const value = regexEntry(entry);
    if (regexIds.has(value.id)) throw fail('ENGINE_CONFIG_STORAGE', '全局正则 ID 重复');
    regexIds.add(value.id);
  }
  if (['staticLoreCooldownTurns', 'toolResultPruning', 'autoCompactionThreshold', 'defaultMaxOutputTokens']
    .some(key => row.atTuning[key] === undefined)) throw fail('ENGINE_CONFIG_STORAGE', '引擎配置缺少 AT 调优默认值，保留原文件');
  const compat = row.stCompat === undefined ? defaults().stCompat : { ...defaults().stCompat, ...stCompat(row.stCompat) };
  let lwPresets = defaults().lwPresets;
  if (row.lwPresets !== undefined) {
    if (!object(row.lwPresets) || !Array.isArray(row.lwPresets.entries)
      || (row.lwPresets.activeId !== null && typeof row.lwPresets.activeId !== 'string'))
      throw fail('ENGINE_CONFIG_STORAGE', '引擎配置 LW 预设结构无效，保留原文件');
    const lwIds = new Set();
    const entries = [];
    for (const entry of row.lwPresets.entries) {
      const normalized = lwPresetEntry(entry);
      if (lwIds.has(normalized.id) || BUILTIN_LW_IDS.has(normalized.id))
        throw fail('ENGINE_CONFIG_STORAGE', '引擎配置 LW 预设 ID 重复或与内置预设冲突');
      lwIds.add(normalized.id);
      entries.push(normalized);
    }
    if (row.lwPresets.activeId !== null && !lwIds.has(row.lwPresets.activeId) && !BUILTIN_LW_IDS.has(row.lwPresets.activeId))
      throw fail('ENGINE_CONFIG_STORAGE', '当前激活 LW 预设不存在');
    lwPresets = { entries, activeId: row.lwPresets.activeId };
  }
  // 只保存用户提交过的开关。读取时再补启动值，避免其他写操作意外持久化收费选项。
  return { ...clone(row), lwPresets, atTuning: normalizeAtTuning(row.atTuning, {}), stCompat: compat };
}
const presetView = row => ({ revision: row.revision, entries: clone(row.presets.entries), activeId: row.presets.activeId });
const lwPresetView = row => ({ revision: row.revision, entries: clone(row.lwPresets.entries), builtins: clone(BUILTIN_LW_PLAIN), activeId: row.lwPresets.activeId });

export function createEngineConfigService({ dataRoot, fsOps } = {}) {
  if (typeof dataRoot !== 'string' || !dataRoot.trim()) throw fail('ENGINE_CONFIG_INPUT', 'dataRoot 须为非空路径');
  const root = resolve(dataRoot);
  const startup = atTurnStartupOptions();
  const tuningView = row => ({ ...startup, ...clone(row.atTuning) });
  const configFile = join(root, ...FILE);
  const disk = createAtomicJsonFile({ file: configFile, ...(fsOps ? { fsOps } : {}) });
  async function localConfig(current) {
    const row = checked(current);
    if ((row.stCompat.panelGeneration || row.stCompat.autoSend || row.stCompat.trustCardUi || row.stCompat.externalAccess === 'public') &&
        row.consentRoot !== await localConsentRoot(configFile)) {
      row.stCompat.panelGeneration = false;
      row.stCompat.autoSend = false;
      row.stCompat.trustCardUi = false;
      if (row.stCompat.externalAccess === 'public') row.stCompat.externalAccess = 'restricted';
      delete row.consentRoot;
    }
    return row;
  }
  const writingFile = join(root, 'rph-0.2', 'writing-presets.json');
  const writingDisk = createAtomicJsonFile({ file: writingFile, ...(fsOps ? { fsOps } : {}) });
  const habitsDisk = createAtomicJsonFile({ file: join(root, 'rph-0.2', 'at-model-habits.json'), ...(fsOps ? { fsOps } : {}) });
  const formatHabitsView = rawVal => {
    const antiModelHabits = normalizeModelHabits(rawVal ?? false);
    if (typeof antiModelHabits === 'boolean') {
      return { antiModelHabits, enabled: antiModelHabits, familyOverride: 'auto' };
    }
    return {
      antiModelHabits,
      enabled: Boolean(antiModelHabits.enabled),
      familyOverride: antiModelHabits.family || 'auto',
      ...(antiModelHabits.rules ? { rules: clone(antiModelHabits.rules) } : {}),
    };
  };
  const contentDisk = async id => {
    resourceId(id, '世界书 ID');
    const name = worldbookFileName(id);
    if (!name) throw fail('ENGINE_CONFIG_INPUT', '世界书正文 ID 须为安全文件名');
    const file = await checkedPath(join(root, 'rph-0.2', 'global-worldbooks', name));
    return createAtomicJsonFile({ file, ...(fsOps ? { fsOps } : {}) });
  };

  const writingState = current => {
    if (current === undefined) return { format: 'writing-presets-store/v1', entries: [], playerPresetId: null, sessions: [] };
    if (!object(current) || current.format !== 'writing-presets-store/v1' || !Array.isArray(current.entries)
      || !Array.isArray(current.sessions) || current.playerPresetId !== null && typeof current.playerPresetId !== 'string')
      throw fail('WRITING_PRESET_STORE_INVALID', '写作预设存储格式无效');
    const entries = current.entries.map(validateWritingPreset);
    const ids = new Set(writingCatalog(entries).map(row => row.id));
    if (current.playerPresetId !== null && !ids.has(current.playerPresetId))
      throw fail('WRITING_PRESET_NOT_FOUND', '玩家默认预设不存在');
    const scopes = new Set();
    for (const row of current.sessions) {
      const key = writingPresetScopeKey(row?.scope);
      if (scopes.has(key) || row.presetId !== null && !ids.has(row.presetId))
        throw fail('WRITING_PRESET_STORE_INVALID', '会话预设选择无效');
      scopes.add(key);
    }
    return { ...clone(current), entries };
  };

  const canonical = value => Array.isArray(value) ? value.map(canonical)
    : object(value) ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;
  const writingToken = state => `sha256:${createHash('sha256').update(JSON.stringify(canonical(state))).digest('hex')}`;
  const readWriting = async () => {
    const state = writingState(await writingDisk.read());
    return { revision: writingToken(state), entries: clone(writingCatalog(state.entries)),
      playerPresetId: state.playerPresetId };
  };

  const hydrateWorldbookCounts = async entries => Promise.all(entries.map(async entry => {
    if (entry.entryCount !== undefined || !worldbookFileName(entry.id)) return clone(entry);
    try {
      const book = worldbookContent(await (await contentDisk(entry.id)).read());
      if (!book) return clone(entry);
      const count = Array.isArray(book.entries) ? book.entries.length : Object.keys(book.entries ?? {}).length;
      return { ...clone(entry), entryCount: count };
    } catch {
      return clone(entry);
    }
  }));

  const read = async () => {
    const row = await localConfig(await disk.read());
    const writingView = await readWriting();
    const worldbookEntries = await hydrateWorldbookCounts(row.worldbooks.entries);
    return {
      revision: row.revision,
      presets: presetView(row),
      lwPresets: lwPresetView(row),
      worldbooks: { entries: worldbookEntries },
      regex: { entries: clone(row.regex.entries), allowCardRegex: row.regex.allowCardRegex },
      atTuning: tuningView(row),
      stCompat: clone(row.stCompat),
      writingPresets: writingView,
    };
  };

  const change = (expectedRevision, transform) => {
    const expected = revisionOf(expectedRevision);
    return disk.change(async current => {
      const row = await localConfig(current);
      if (row.revision !== expected) throw fail('ENGINE_CONFIG_STALE', '引擎配置已变更，请重新读取后再保存');
      const result = await transform(row);
      return { value: { ...result.value, schema: SCHEMA, revision: row.revision + 1 }, result: { ...result.result, revision: row.revision + 1 } };
    });
  };

  // 书正文和绑定共用 engine CAS；读正文等待失败恢复，不看到未获提交的正文。
  const changeWorldbook = (id, expectedRevision, transform, book, remove = false) => {
    const task = (worldbookOperations.get(root) ?? Promise.resolve()).then(async () => {
      let storage, previous, written = false;
      try {
        return await change(expectedRevision, async row => {
          const result = transform(row);
          if (book === undefined && !remove || remove && !worldbookFileName(id)) return result;
          storage = await contentDisk(id);
          previous = await storage.read();
          const oldBook = worldbookContent(previous);
          if (remove && oldBook === undefined) return result;
          await storage.change(() => ({ value: { format: WORLDBOOK_CONTENT_FORMAT,
            content: remove ? null : clone(book), ...(oldBook === undefined ? {} : { previousContent: oldBook }) }, result: true }));
          written = true;
          return result;
        });
      } catch (error) {
        if (written) {
          try { await storage.change(() => ({ value: previous ?? { format: WORLDBOOK_CONTENT_FORMAT, content: null }, result: true })); }
          catch (restoreError) { error.restoreError = restoreError; }
        }
        throw error;
      }
    });
    const tail = task.then(() => undefined, () => undefined);
    worldbookOperations.set(root, tail);
    void tail.then(() => { if (worldbookOperations.get(root) === tail) worldbookOperations.delete(root); });
    return task;
  };

  return Object.freeze({
    read,
    async listPresets() { return presetView(checked(await disk.read())); },

    async importPreset({ id, name, preset, generation, expectedRevision } = {}) {
      const entry = presetEntry({ id, name, preset, ...(generation === undefined ? {} : { generation }) });
      return change(expectedRevision, row => {
        if (row.presets.entries.some(item => item.id === entry.id)) throw fail('ENGINE_PRESET_EXISTS', '预设 ID 已存在，请使用保存更新');
        row.presets.entries.push(entry);
        return { value: row, result: { entry: clone(entry), activeId: row.presets.activeId } };
      });
    },

    async savePreset({ entry, expectedRevision } = {}) {
      const value = presetEntry(entry);
      return change(expectedRevision, row => {
        const index = row.presets.entries.findIndex(item => item.id === value.id);
        if (index < 0) row.presets.entries.push(value); else row.presets.entries[index] = value;
        return { value: row, result: { entry: clone(value), activeId: row.presets.activeId } };
      });
    },

    async deletePreset({ id, expectedRevision } = {}) {
      identifier(id, '预设 ID');
      return change(expectedRevision, row => {
        const index = row.presets.entries.findIndex(item => item.id === id);
        if (index < 0) throw fail('ENGINE_PRESET_NOT_FOUND', '预设不存在');
        row.presets.entries.splice(index, 1);
        if (row.presets.activeId === id) row.presets.activeId = null;
        return { value: row, result: { id, activeId: row.presets.activeId } };
      });
    },

    async activatePreset({ id, expectedRevision } = {}) {
      if (id !== null) identifier(id, '预设 ID');
      return change(expectedRevision, row => {
        if (id !== null && !row.presets.entries.some(item => item.id === id)) throw fail('ENGINE_PRESET_NOT_FOUND', '预设不存在');
        row.presets.activeId = id;
        return { value: row, result: { activeId: id } };
      });
    },

    async readWorldbooks() {
      const row = checked(await disk.read());
      return { revision: row.revision, entries: await hydrateWorldbookCounts(row.worldbooks.entries) };
    },

    async readWorldbookContent({ id } = {}) {
      resourceId(id, '世界书 ID');
      await worldbookOperations.get(root);
      const row = checked(await disk.read());
      const bound = row.worldbooks.entries.some(entry => entry.id === id);
      if (bound && !worldbookFileName(id)) return undefined;
      const storage = await contentDisk(id);
      if (!bound) return undefined;
      return worldbookContent(await storage.read());
    },

    async saveWorldbookBinding({ entry, book, expectedRevision } = {}) {
      if (!object(entry)) throw fail('ENGINE_CONFIG_INPUT', '世界书绑定须为对象');
      let computedEntryCount;
      if (book !== undefined) {
        resourceId(entry.id, '世界书 ID');
        if (!worldbookFileName(entry.id)) throw fail('ENGINE_CONFIG_INPUT', '世界书正文 ID 须为安全文件名');
        book = worldbookContent(book);
        if (book === undefined) throw fail('ENGINE_WORLDBOOK_CONTENT', '保存世界书正文须提供书对象');
        computedEntryCount = Array.isArray(book.entries) ? book.entries.length : Object.keys(book.entries ?? {}).length;
      }
      return changeWorldbook(entry.id, expectedRevision, row => {
        const index = row.worldbooks.entries.findIndex(item => item.id === entry.id);
        const value = worldbookEntry(entry, index < 0 ? undefined : row.worldbooks.entries[index], computedEntryCount);
        if (index < 0) row.worldbooks.entries.push(value); else row.worldbooks.entries[index] = value;
        return { value: row, result: { entry: clone(value) } };
      }, book);
    },

    async setWorldbookEnabled({ id, enabled, expectedRevision } = {}) {
      resourceId(id, '世界书 ID');
      if (typeof enabled !== 'boolean') throw fail('ENGINE_CONFIG_INPUT', 'enabled 须为布尔值');
      return change(expectedRevision, row => {
        const entry = row.worldbooks.entries.find(item => item.id === id);
        if (!entry) throw fail('ENGINE_WORLDBOOK_NOT_FOUND', '世界书绑定不存在');
        entry.enabled = enabled;
        return { value: row, result: { entry: clone(entry) } };
      });
    },

    async deleteWorldbookBinding({ id, expectedRevision } = {}) {
      resourceId(id, '世界书 ID');
      return changeWorldbook(id, expectedRevision, row => {
        const index = row.worldbooks.entries.findIndex(item => item.id === id);
        if (index < 0) throw fail('ENGINE_WORLDBOOK_NOT_FOUND', '世界书绑定不存在');
        row.worldbooks.entries.splice(index, 1);
        return { value: row, result: { id } };
      }, undefined, true);
    },

    async reorderWorldbooks({ ids, expectedRevision } = {}) {
      if (!Array.isArray(ids)) throw fail('ENGINE_CONFIG_INPUT', 'ids 须为数组');
      return change(expectedRevision, row => {
        const current = row.worldbooks.entries.map(item => item.id);
        if (ids.length !== current.length || new Set(ids).size !== ids.length || current.some(id => !ids.includes(id)))
          throw fail('ENGINE_CONFIG_INPUT', '世界书排序须完整包含现有条目且不重复');
        row.worldbooks.entries = ids.map(id => row.worldbooks.entries.find(item => item.id === id));
        return { value: row, result: { ids: [...ids] } };
      });
    },

    async readRegex() {
      const row = checked(await disk.read());
      return { revision: row.revision, entries: clone(row.regex.entries), allowCardRegex: row.regex.allowCardRegex };
    },

    async saveRegex({ entry, expectedRevision } = {}) {
      const value = regexEntry(entry);
      return change(expectedRevision, row => {
        // The migration API can reserve an ID without supplying a pattern or a placement.
        if (!value.disabled && value.enabled !== false && ('findRegex' in value || 'placement' in value))
          assertRegexPattern(value);
        const index = row.regex.entries.findIndex(item => item.id === value.id);
        if (index < 0) row.regex.entries.push(value); else row.regex.entries[index] = value;
        return { value: row, result: { entry: clone(value) } };
      });
    },

    async setRegexEnabled({ id, enabled, expectedRevision } = {}) {
      resourceId(id, '正则 ID');
      if (typeof enabled !== 'boolean') throw fail('ENGINE_CONFIG_INPUT', 'enabled 须为布尔值');
      return change(expectedRevision, row => {
        const entry = row.regex.entries.find(item => item.id === id);
        if (!entry) throw fail('ENGINE_REGEX_NOT_FOUND', '全局正则不存在');
        if (enabled) assertRegexPattern(entry);
        if (Object.hasOwn(entry, 'enabled')) entry.enabled = enabled;
        entry.disabled = !enabled;
        return { value: row, result: { entry: clone(entry) } };
      });
    },

    async deleteRegex({ id, expectedRevision } = {}) {
      resourceId(id, '正则 ID');
      return change(expectedRevision, row => {
        const index = row.regex.entries.findIndex(item => item.id === id);
        if (index < 0) throw fail('ENGINE_REGEX_NOT_FOUND', '全局正则不存在');
        row.regex.entries.splice(index, 1);
        return { value: row, result: { id } };
      });
    },

    async reorderRegex({ ids, expectedRevision } = {}) {
      if (!Array.isArray(ids)) throw fail('ENGINE_CONFIG_INPUT', 'ids 须为数组');
      return change(expectedRevision, row => {
        const current = row.regex.entries.map(item => item.id);
        if (ids.length !== current.length || new Set(ids).size !== ids.length || current.some(id => !ids.includes(id)))
          throw fail('ENGINE_CONFIG_INPUT', '正则排序须完整包含现有条目且不重复');
        row.regex.entries = ids.map(id => row.regex.entries.find(item => item.id === id));
        return { value: row, result: { ids: [...ids] } };
      });
    },

    async saveRegexPolicy({ allowCardRegex, expectedRevision } = {}) {
      if (typeof allowCardRegex !== 'boolean') throw fail('ENGINE_CONFIG_INPUT', 'allowCardRegex 须为布尔值');
      return change(expectedRevision, row => {
        row.regex.allowCardRegex = allowCardRegex;
        return { value: row, result: { allowCardRegex } };
      });
    },

    async readRenderDepth(input) {
      fields(input, ['runtimeId'], 'ENGINE_CONFIG_INPUT');
      const { runtimeId } = input;
      if (!renderRuntime(runtimeId)) throw fail('ENGINE_CONFIG_INPUT', '仅 ST 与 AT 支持渲染深度');
      const row = checked(await disk.read());
      return { runtimeId, revision: row.revision, renderDepth: row.renderDepth?.[runtimeId] ?? null };
    },
    async saveRenderDepth(input) {
      fields(input, ['runtimeId','renderDepth','expectedRevision'], 'ENGINE_CONFIG_INPUT');
      const { runtimeId, renderDepth, expectedRevision } = input;
      if (!renderRuntime(runtimeId) || !validDepth(renderDepth)) throw fail('ENGINE_CONFIG_INPUT', '请选择 ST 或 AT 并填写非负整数');
      return change(expectedRevision, row => {
        row.renderDepth = { ...row.renderDepth, [runtimeId]: renderDepth };
        return { value: row, result: { runtimeId, renderDepth } };
      });
    },
    async readAtTuning() {
      const row = checked(await disk.read());
      return { revision: row.revision, tuning: tuningView(row) };
    },

    async saveAtTuning({ tuning, expectedRevision } = {}) {
      const value = atTuning(tuning ?? {});
      return change(expectedRevision, row => {
        row.atTuning = mergeAtTuning(row.atTuning, value);
        return { value: row, result: { tuning: tuningView(row) } };
      });
    },

    async readModelHabits() {
      const saved = await habitsDisk.read();
      return formatHabitsView(saved?.antiModelHabits ?? false);
    },

    async saveModelHabits(input = {}) {
      let candidate;
      if (typeof input === 'boolean') {
        candidate = input;
      } else if (input && Object.hasOwn(input, 'antiModelHabits')) {
        candidate = input.antiModelHabits;
      } else {
        const enabled = Boolean(input?.enabled);
        const famRaw = input?.family ?? input?.familyOverride;
        const family = typeof famRaw === 'string' && famRaw && famRaw !== 'auto' ? famRaw : undefined;
        candidate = enabled
          ? { enabled: true, ...(family ? { family } : {}), ...(Array.isArray(input?.rules) ? { rules: input.rules } : {}) }
          : false;
      }
      const antiModelHabits = normalizeModelHabits(candidate);
      await habitsDisk.change(() => ({ value: { antiModelHabits }, result: { antiModelHabits } }));
      return formatHabitsView(antiModelHabits);
    },

    async readStCompat() {
      const row = await localConfig(await disk.read());
      return { revision: row.revision, stCompat: clone(row.stCompat) };
    },

    async saveStCompat({ stCompat: patch, expectedRevision } = {}) {
      const value = stCompat(patch ?? {});
      return change(expectedRevision, async row => {
        row.stCompat = { ...row.stCompat, ...value };
        if (value.panelGeneration || value.autoSend || value.trustCardUi || value.externalAccess === 'public') row.consentRoot = await localConsentRoot(configFile);
        if (!row.stCompat.panelGeneration && !row.stCompat.autoSend && !row.stCompat.trustCardUi &&
            row.stCompat.externalAccess !== 'public') delete row.consentRoot;
        return { value: row, result: { stCompat: clone(row.stCompat) } };
      });
    },

    async listLwPresets() { return lwPresetView(checked(await disk.read())); },

    async saveLwPreset({ entry, expectedRevision } = {}) {
      const value = lwPresetEntry(entry);
      if (BUILTIN_LW_IDS.has(value.id)) throw fail('LW_PRESET_BUILTIN_READONLY', '内置 Living-World 预设不可覆盖，请另存为自定义 ID');
      return change(expectedRevision, row => {
        const index = row.lwPresets.entries.findIndex(item => item.id === value.id);
        if (index < 0) row.lwPresets.entries.push(value); else row.lwPresets.entries[index] = value;
        return { value: row, result: { entry: clone(value), activeId: row.lwPresets.activeId } };
      });
    },

    async deleteLwPreset({ id, expectedRevision } = {}) {
      resourceId(id, 'LW 预设 ID');
      if (BUILTIN_LW_IDS.has(id)) throw fail('LW_PRESET_BUILTIN_READONLY', '内置 Living-World 预设不可删除');
      return change(expectedRevision, row => {
        const index = row.lwPresets.entries.findIndex(item => item.id === id);
        if (index < 0) throw fail('ENGINE_LW_PRESET_NOT_FOUND', 'LW 预设不存在');
        row.lwPresets.entries.splice(index, 1);
        if (row.lwPresets.activeId === id) row.lwPresets.activeId = null;
        return { value: row, result: { id, activeId: row.lwPresets.activeId } };
      });
    },

    async activateLwPreset({ id, expectedRevision } = {}) {
      if (id !== null) resourceId(id, 'LW 预设 ID');
      return change(expectedRevision, row => {
        if (id !== null && !BUILTIN_LW_IDS.has(id) && !row.lwPresets.entries.some(item => item.id === id))
          throw fail('ENGINE_LW_PRESET_NOT_FOUND', 'LW 预设不存在');
        row.lwPresets.activeId = id;
        return { value: row, result: { activeId: id } };
      });
    },

    async listWritingPresets() { return readWriting(); },

    async activateWritingPreset({ presetId, expectedRevision } = {}) {
      if (typeof expectedRevision !== 'string' || !/^sha256:[0-9a-f]{64}$/.test(expectedRevision))
        throw fail('WRITING_PRESET_INPUT', 'expectedRevision 须为写作预设内容 token');
      const list = await readWriting();
      if (presetId !== null && !list.entries.some(entry => entry.id === presetId))
        throw fail('ENGINE_WRITING_PRESET_NOT_FOUND', '通用写作预设不存在');
      // 原保存入口不会推进数字版本；在同一原子队列内比较完整内容 token，
      // 既能拒绝读取后的旧入口改动，也不改变原文件格式。
      return writingDisk.change(current => {
        const state = writingState(current);
        if (writingToken(state) !== expectedRevision) throw fail('WRITING_PRESET_STALE', '通用写作预设已变更，请重新读取后再保存');
        state.playerPresetId = presetId;
        return { value: state, result: { revision: writingToken(state), playerPresetId: presetId } };
      });
    },
  });
}
