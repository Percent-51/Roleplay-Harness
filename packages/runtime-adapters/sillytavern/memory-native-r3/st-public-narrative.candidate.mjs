import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';

const unavailable = (message, cause) => Object.assign(Error(message, { cause }), {
  code: 'ST_MEMORY_PUBLIC_PROJECTION_UNAVAILABLE', statusCode: 409,
});
const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const readJson = async file => JSON.parse(await readFile(file, 'utf8'));
const moduleUrl = source => 'data:text/javascript;base64,' + Buffer.from(source).toString('base64');
const aiOutput = 2;

function replaceOnce(source, original, replacement) {
  if (source.split(original).length !== 2) throw unavailable('ST 1.19.0 原 Regex 源接缝已改变。');
  return source.replace(original, replacement);
}

async function nativeDeletionModule(root) {
  let [engine, utils] = await Promise.all([
    readFile(join(root, 'public/scripts/extensions/regex/engine.js'), 'utf8'),
    readFile(join(root, 'public/scripts/utils.js'), 'utf8'),
  ]);
  const begin = 'export function regexFromString(input) {', end = 'export class Stopwatch';
  if (utils.split(begin).length !== 2 || utils.split(end).length !== 2 || utils.indexOf(begin) >= utils.indexOf(end)) {
    throw unavailable('ST 1.19.0 原 Regex parser 接缝已改变。');
  }
  const parser = utils.slice(utils.indexOf(begin), utils.indexOf(end));
  const forbidden = '() => { throw Error("Native Regex may not read mutable browser state in this projection"); }';
  const imports = {
    '../../../script.js': `export const characters = [], this_chid = null, substituteParams = value => value,
      substituteParamsExtended = ${forbidden}, saveSettingsDebounced = ${forbidden};`,
    '../../extensions.js': `export const extension_settings = {}, writeExtensionField = ${forbidden};`,
    '../../preset-manager.js': `export const getPresetManager = ${forbidden};`,
    '../../utils.js': parser,
    '../../../lib.js': 'export const lodash = {};',
  };
  for (const [id, source] of Object.entries(imports)) {
    engine = replaceOnce(engine, ` from '${id}';`, ` from ${JSON.stringify(moduleUrl(source))};`);
  }
  return moduleUrl(engine);
}

if (!isMainThread && workerData?.operation === 'st-public-narrative-deletion') {
  const { runRegexScript } = await import(workerData.engine);
  const values = workerData.messages.map(text => text === null ? null : workerData.rules.reduce(
    (body, rule) => runRegexScript(rule, body), text));
  parentPort.postMessage(values.map(text => text?.trim() ? text : null));
}

function evaluate(engine, messages, rules) {
  return new Promise((resolve, reject) => {
    // Author patterns are executable JS regexes. Do not run them on the ST
    // owner's event loop, where a stuck match would also strand save and stop.
    const worker = new Worker(new URL(import.meta.url), { workerData: {
      operation: 'st-public-narrative-deletion', engine, messages, rules,
    } });
    const clock = setTimeout(() => {
      reject(unavailable('ST 原 Regex 未在公开记忆投影的时间限额内完成。'));
      void worker.terminate();
    }, 2000);
    worker.once('message', resolve);
    worker.once('error', error => reject(unavailable('ST 原 Regex 无法完成公开正文投影。', error)));
    worker.once('exit', code => {
      clearTimeout(clock);
      reject(unavailable(`ST 原 Regex 投影未返回结果（工作线程退出 ${code}）。`));
    });
  });
}

function arrays(value, name) {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw unavailable(`无法确认 ST 原 ${name}。`);
  return value;
}

function selectRules(state) {
  if (state.disabledExtensions.includes('regex')) return [];
  if (state.presetAllowed) throw unavailable('已授权预设 Regex，尚不能证明此 ST 文档的实时预设。');
  // ST engine order is GLOBAL → PRESET → SCOPED. PRESET is refused above.
  return [...state.global, ...state.scoped].filter(rule => {
    if (!plain(rule)) throw unavailable('无法确认当前 ST 原 Regex 条目。');
    if (rule.disabled || !rule.findRegex || (!rule.markdownOnly && !rule.promptOnly)) return false;
    if (!Array.isArray(rule.placement)) throw unavailable('无法确认当前 ST 原 Regex 放置范围。');
    if (!rule.placement.includes(aiOutput)) return false;
    if (rule.markdownOnly !== true || rule.promptOnly !== true || typeof rule.findRegex !== 'string' ||
        Number(rule.substituteRegex) !== 0 || rule.replaceString !== '' ||
        rule.minDepth != null || rule.maxDepth != null) {
      throw unavailable('此 ST 原 Regex 不属于可证明的双路静态删除；公开记忆暂不可用。');
    }
    return true;
  });
}

/** Read the ORIGINAL profile/PNG while the same ST owner holds the exact root.
 * This is not a witness that the running document still uses that disk state. */
export async function createStPersistedRegexReader({ distributionRoot, dataRoot, assertOwner }) {
  if (typeof assertOwner !== 'function') throw unavailable('ST 规则读取需要原根租约验证。');
  const base = resolve(dataRoot, 'default-user');
  const native = await import(pathToFileURL(join(distributionRoot, 'src/character-card-parser.js')).href);
  return async scope => {
    assertOwner(scope);
    if (scope?.runtimeId !== 'sillytavern' || !/^[^\\/\x00-\x1f<>:"|?*]+\.png$/iu.test(scope.workId ?? '') ||
        typeof scope.sessionId !== 'string' || !scope.sessionId || typeof scope.branchId !== 'string' || !scope.branchId) {
      throw unavailable('ST 公开正文须绑定准确原作品、会话与 integrity。');
    }
    let settings, card;
    try {
      settings = await readJson(join(base, 'settings.json'));
      const ext = settings.extension_settings;
      if (!plain(ext)) throw unavailable('缺 ST 原扩展设置。');
      const disabledExtensions = arrays(ext.disabledExtensions, 'disabledExtensions');
      if (disabledExtensions.includes('regex')) return { disabledExtensions, global: [], scoped: [], presetAllowed: false };
      const global = arrays(ext.regex, '全局 Regex');
      const allow = arrays(ext.character_allowed_regex, '角色 Regex 许可');
      const preset = ext.preset_allowed_regex;
      if (preset != null && !plain(preset)) throw unavailable('无法确认 ST 原预设 Regex 许可。');
      const presetAllowed = Object.values(preset ?? {}).some(names => arrays(names, '预设 Regex 许可项').length > 0);
      if (!allow.includes(scope.workId)) return { disabledExtensions, global, scoped: [], presetAllowed };
      card = JSON.parse(native.read(await readFile(join(base, 'characters', scope.workId))));
      if (!['chara_card_v2', 'chara_card_v3'].includes(card?.spec) || !plain(card.data)) {
        throw unavailable('已许可角色缺可核对的原 V2/V3 卡。');
      }
      const scoped = arrays(card.data.extensions?.regex_scripts, '原卡 Regex');
      return { disabledExtensions, global, scoped, presetAllowed };
    } catch (error) {
      if (error.code === 'ST_MEMORY_PUBLIC_PROJECTION_UNAVAILABLE') throw error;
      throw unavailable('未能从同一 ST 原根读取规则。', error);
    } finally { assertOwner(scope); }
  };
}

/** Only the managed ST owner supplies the document/configuration witness. A disk
 * reader by itself is deliberately insufficient for live public memory. */
export async function createStPublicNarrativeProjector({ distributionRoot, readPersistedRules, assertDocumentRuleState }) {
  if (typeof readPersistedRules !== 'function' || typeof assertDocumentRuleState !== 'function') {
    throw unavailable('投影需要同一原 owner 的规则 reader 和实时文档见证。');
  }
  const engine = await nativeDeletionModule(distributionRoot);
  return async ({ scope, chat }) => {
    if (!Array.isArray(chat)) throw unavailable('投影需要同一范围已核实的完整原消息列表。');
    const state = await readPersistedRules(scope);
    await assertDocumentRuleState(scope, state);
    const rules = selectRules(state);
    const text = chat.map(row => !row?.is_user && !row?.is_system && typeof row?.mes === 'string' && row.mes.trim() ? row.mes : null);
    const projected = rules.length ? await evaluate(engine, text, rules) : text;
    await assertDocumentRuleState(scope, state);
    return projected;
  };
}

/** Caller owns the rule revision and must prove it before and after matching. */
export async function createStRuleSnapshotProjector(distributionRoot) {
  const engine = await nativeDeletionModule(distributionRoot);
  return async (state, chat) => {
    const rules = selectRules(state);
    const text = chat.map(row => !row?.is_user && !row?.is_system && typeof row?.mes === 'string' && row.mes.trim() ? row.mes : null);
    const projected = rules.length ? await evaluate(engine, text, rules) : text;
    return projected;
  };
}
