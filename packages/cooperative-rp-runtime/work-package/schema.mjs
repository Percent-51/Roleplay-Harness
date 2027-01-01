// Living-World 通用作品箱子规范（lw-work/v1）：
// 全引擎唯一一套跨题材通用作品包格式——不按题材分裂模板，所有进阶能力均按需选填：
// 1. manifest + openings[]：开箱说明书与单/多开局入口；
// 2. world + lore + characters + clocks + playSkills：世界档案柜（直接编译为 lw-setting-library/v1）；
// 3. ledger + actions：作品硬账本与纯 JSON 声明式动作（可选挂纯函数扩展，代码拿钥匙托管，绝不交给正文口胡）；
// 4. ui：完全沿用 ST / AT / dsh-tavern / CicaTavern 通用画板模板结构 + 视角安全只读投影映射。

import { readFileSync, statSync, existsSync, readdirSync, realpathSync } from 'node:fs';
import { resolve, join, extname, basename, isAbsolute, sep } from 'node:path';
import { normalizeSettingLibrary, SETTING_LIBRARY_FORMAT } from '../setting-library/index.mjs';
import { LW_DIFFICULTY_MODES } from '../team-engine/presets.mjs';
import { validateAnchorDeclaration } from './anchor-declaration.mjs';

export const LW_WORK_FORMAT = 'lw-work/v1';
export const VALID_LEDGER_TYPES = Object.freeze(['number', 'boolean', 'string', 'json']);
export const VALID_LEDGER_DISPLAYS = Object.freeze(['number', 'bar', 'badge', 'list', 'text', 'hidden']);
export const VALID_LEDGER_MODES = Object.freeze(['hard', 'ai']);
export const VALID_AI_ANALYZERS = Object.freeze(['arbiter', 'chronicler']);
export const VALID_LEDGER_VISIBILITIES = Object.freeze(['player', 'public', 'world_only']);
export const VALID_REBIRTH_MODES = Object.freeze(['reset', 'keep']);
export const VALID_ACTION_VISIBILITIES = Object.freeze(['player', 'public', 'world_only']);

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function asText(value, field, { allowEmpty = false, maxLen = 4000 } = {}) {
  if (typeof value !== 'string') throw fail('LW_WORK_INVALID', `${field} 必须是字符串`);
  const s = value.trim();
  if (!allowEmpty && !s) throw fail('LW_WORK_INVALID', `${field} 不能为空`);
  if (s.length > maxLen) throw fail('LW_WORK_INVALID', `${field} 超出长度上限 ${maxLen}`);
  return s;
}

export function validateNarrationMode(mode) {
  if (mode !== 'limited' && mode !== 'dramatic') throw fail('LW_WORK_INVALID', 'narrationMode 须为 limited 或 dramatic');
  return mode;
}

// 仅保存公开外观和单向称呼，不接受作者附带的人物对象或任意扩展字段。
export function scenePolicy(policy, actors, { crop = false } = {}) {
  const invalid = () => { throw fail('LW_WORK_INVALID', 'scenePerception 须使用固定人物与公开短称'); };
  const entries = value => {
    if (!value || Object.getPrototypeOf(value) !== Object.prototype) invalid();
    return Object.entries(value);
  };
  if (entries(policy).some(([key]) => !['appearance', 'recognition'].includes(key))) invalid();
  const allowed = id => {
    if (Object.hasOwn(Object.prototype, id) || id === 'prototype') invalid();
    if (actors.has(id)) return true;
    if (!crop) invalid();
    return false;
  };
  const label = (id, value, maxLen) => {
    const text = asText(value, 'scenePerception', { maxLen });
    const { name, core } = actors.get(id);
    if (/[\u0000-\u001f]/.test(text) || text.includes(name) ||
        [core.identity, core.anchorA, core.desireFearB, core.boundaryF].includes(text)) invalid();
    return text;
  };
  const appearance = {}, recognition = {};
  for (const [id, value] of entries(policy.appearance === undefined ? {} : policy.appearance)) {
    if (allowed(id)) appearance[id] = label(id, value, 80);
  }
  for (const [from, row] of entries(policy.recognition === undefined ? {} : policy.recognition)) {
    if (!allowed(from)) continue;
    const targets = {};
    for (const [to, rule] of entries(row)) {
      if (!allowed(to)) continue;
      if (to === from) invalid();
      if (rule === 'name' || rule === 'unknown') targets[to] = rule;
      else {
        if (entries(rule).length !== 1 || !Object.hasOwn(rule, 'alias')) invalid();
        targets[to] = Object.freeze({ alias: label(to, rule.alias, 32) });
      }
    }
    if (Object.keys(targets).length) recognition[from] = Object.freeze(targets);
  }
  return Object.freeze({ appearance: Object.freeze(appearance), recognition: Object.freeze(recognition) });
}

function asStringList(value, field) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw fail('LW_WORK_INVALID', `${field} 必须是字符串数组`);
  const out = [];
  for (let i = 0; i < value.length; i += 1) {
    const s = asText(value[i], `${field}[${i}]`, { maxLen: 200 });
    if (!out.includes(s)) out.push(s);
  }
  return out;
}

export function validRoster(library, roster, value) {
  return Array.isArray(value) && value.length <= roster.limit && new Set(value).size === value.length
    && value.every(id => library.index.charactersById.has(id));
}

function normalizeLedgerSpec(raw) {
  if (raw === undefined || raw === null) return { fields: {} };
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw fail('LW_WORK_INVALID', 'ledger 必须是对象');
  }
  const rawFields = raw.fields ?? {};
  if (typeof rawFields !== 'object' || Array.isArray(rawFields)) {
    throw fail('LW_WORK_INVALID', 'ledger.fields 必须是键值对象');
  }
  const fields = {};
  for (const [key, def] of Object.entries(rawFields)) {
    const id = asText(key, 'ledger.fields key', { maxLen: 64 });
    if (!def || typeof def !== 'object' || Array.isArray(def)) {
      throw fail('LW_WORK_INVALID', `ledger.fields.${id} 必须是对象`);
    }
    const mode = def.mode ?? 'hard';
    if (!VALID_LEDGER_MODES.includes(mode)) {
      throw fail('LW_WORK_INVALID', `ledger.fields.${id}.mode 非法：${mode}（须为 hard 或 ai）`);
    }
    const analyzer = mode === 'ai' ? (def.analyzer ?? 'chronicler') : null;
    if (mode === 'ai' && !VALID_AI_ANALYZERS.includes(analyzer)) {
      throw fail('LW_WORK_INVALID', `ledger.fields.${id}.analyzer 非法：${analyzer}（须为 arbiter 或 chronicler）`);
    }
    const type = def.type ?? (mode === 'ai'
      ? (def.initial && typeof def.initial === 'object' ? 'json' : 'string')
      : (typeof def.initial === 'boolean' ? 'boolean' : typeof def.initial === 'string' ? 'string' : (def.initial && typeof def.initial === 'object' ? 'json' : 'number')));
    if (!VALID_LEDGER_TYPES.includes(type)) {
      throw fail('LW_WORK_INVALID', `ledger.fields.${id}.type 非法：${type}`);
    }
    let initial = def.initial;
    if (type === 'number') {
      initial = Number(initial ?? 0);
      if (!Number.isFinite(initial)) throw fail('LW_WORK_INVALID', `ledger.fields.${id}.initial 必须是有限数字`);
    } else if (type === 'boolean') {
      initial = Boolean(initial ?? false);
    } else if (type === 'json') {
      if (initial === undefined || initial === null) {
        initial = [];
      } else if (typeof initial !== 'object') {
        throw fail('LW_WORK_INVALID', `ledger.fields.${id}.initial 必须是对象或数组`);
      } else {
        initial = structuredClone(initial);
      }
    } else {
      initial = typeof initial === 'string' ? initial : String(initial ?? '');
    }
    const min = type === 'number' && def.min !== undefined && def.min !== null ? Number(def.min) : null;
    const max = type === 'number' && def.max !== undefined && def.max !== null ? Number(def.max) : null;
    if (min !== null && !Number.isFinite(min)) throw fail('LW_WORK_INVALID', `ledger.fields.${id}.min 非法`);
    if (max !== null && !Number.isFinite(max)) throw fail('LW_WORK_INVALID', `ledger.fields.${id}.max 非法`);
    if (min !== null && max !== null && min > max) throw fail('LW_WORK_INVALID', `ledger.fields.${id} min 大于 max`);
    if (type === 'number' && ((min !== null && initial < min) || (max !== null && initial > max))) {
      throw fail('LW_WORK_INVALID', `ledger.fields.${id}.initial 超出 [min, max] 范围`);
    }
    const allowedValues = def.allowedValues !== undefined ? asStringList(def.allowedValues, `ledger.fields.${id}.allowedValues`) : null;
    if (allowedValues && allowedValues.length > 0 && type === 'string' && initial && !allowedValues.includes(initial)) {
      throw fail('LW_WORK_INVALID', `ledger.fields.${id}.initial 不在 allowedValues 允许列表中`);
    }
    const maxLenLimit = type === 'json' ? 12000 : 1000;
    const maxLen = def.maxLen !== undefined ? Number(def.maxLen) : (type === 'json' ? 4000 : 160);
    if (!Number.isFinite(maxLen) || maxLen < 8 || maxLen > maxLenLimit) {
      throw fail('LW_WORK_INVALID', `ledger.fields.${id}.maxLen 须在 8..${maxLenLimit} 之间`);
    }
    const promptHint = def.promptHint !== undefined
      ? asText(def.promptHint, `ledger.fields.${id}.promptHint`, { allowEmpty: true, maxLen: 240 })
      : '';
    const visibility = def.visibility ?? 'player';
    if (!VALID_LEDGER_VISIBILITIES.includes(visibility)) {
      throw fail('LW_WORK_INVALID', `ledger.fields.${id}.visibility 非法：${visibility}`);
    }
    const rebirth = def.rebirth ?? 'reset';
    if (!VALID_REBIRTH_MODES.includes(rebirth)) {
      throw fail('LW_WORK_INVALID', `ledger.fields.${id}.rebirth 非法：${rebirth}`);
    }
    const group = def.group !== undefined && def.group !== null && String(def.group).trim()
      ? asText(String(def.group), `ledger.fields.${id}.group`, { maxLen: 48 })
      : null;
    const display = def.display !== undefined && def.display !== null
      ? asText(String(def.display), `ledger.fields.${id}.display`, { maxLen: 24 })
      : null;
    if (display !== null && !VALID_LEDGER_DISPLAYS.includes(display)) {
      throw fail('LW_WORK_INVALID', `ledger.fields.${id}.display 非法：${display}`);
    }
    const order = def.order !== undefined && def.order !== null && Number.isFinite(Number(def.order))
      ? Math.round(Number(def.order))
      : null;
    if (def.actionOnly !== undefined && (typeof def.actionOnly !== 'boolean' || mode !== 'hard' || type !== 'boolean')) {
      throw fail('LW_WORK_INVALID', 'actionOnly 仅用于布尔硬账：' + id);
    }
    if (def.rebirthRoster !== undefined && (mode !== 'hard' || type !== 'json' || rebirth !== 'keep' || visibility !== 'world_only')) {
      throw fail('LW_WORK_INVALID', '跨世名单须为保留的私有 JSON 硬账：' + id);
    }
    fields[id] = {
      id,
      ...(def.actionOnly && { actionOnly: true }),
      ...(def.rebirthRoster !== undefined && { rebirthRoster: structuredClone(def.rebirthRoster) }),
      label: def.label !== undefined ? asText(def.label, `ledger.fields.${id}.label`, { maxLen: 80 }) : id,
      mode,
      ...(analyzer ? { analyzer } : {}),
      type,
      initial,
      ...(min !== null ? { min } : {}),
      ...(max !== null ? { max } : {}),
      ...(allowedValues && allowedValues.length > 0 ? { allowedValues } : {}),
      ...(type === 'string' || type === 'json' ? { maxLen: Math.round(maxLen) } : {}),
      ...(promptHint ? { promptHint } : {}),
      ...(def.unit ? { unit: asText(def.unit, `ledger.fields.${id}.unit`, { maxLen: 24 }) } : {}),
      ...(group ? { group } : {}),
      ...(display ? { display } : {}),
      ...(order !== null ? { order } : {}),
      visibility,
      rebirth,
    };
  }
  return { fields };
}

function normalizeActions(raw, { goalActions, ledger, library }) {
  if (!Array.isArray(raw)) throw fail('LW_WORK_INVALID', 'actions 必须是数组');
  if (!Array.isArray(goalActions)) throw fail('LW_WORK_INVALID', 'scheduleGoalActions 必须是数组');
  const seen = new Set();
  return [...raw, ...goalActions].map((item, idx) => {
    const isGoalAction = idx >= raw.length;
    const field = isGoalAction ? `scheduleGoalActions[${idx - raw.length}]` : `actions[${idx}]`;
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw fail('LW_WORK_INVALID', `${field} 必须是对象`);
    }
    const id = asText(item.id, `${field}.id`, { maxLen: 80 });
    if (seen.has(id)) throw fail('LW_WORK_INVALID', `重复的动作 ID：${id}`);
    seen.add(id);
    const title = asText(item.title, `${field}.title`, { maxLen: 100 });
    const description = item.description !== undefined
      ? asText(item.description, `${field}.description`, { allowEmpty: true, maxLen: 400 })
      : '';
    const visibility = item.visibility ?? 'public';
    if (!VALID_ACTION_VISIBILITIES.includes(visibility)) {
      throw fail('LW_WORK_INVALID', `${field}.visibility 非法：${visibility}`);
    }
    if (item.immediate !== undefined && typeof item.immediate !== 'boolean') {
      throw fail('LW_WORK_INVALID', `${field}.immediate 必须是布尔值`);
    }
    const reqRaw = item.requires && typeof item.requires === 'object' ? item.requires : {};
    const reqLedger = {};
    if (reqRaw.ledger && typeof reqRaw.ledger === 'object') {
      for (const [k, cond] of Object.entries(reqRaw.ledger)) {
        if (typeof cond === 'number' || typeof cond === 'boolean' || typeof cond === 'string') {
          reqLedger[k] = { eq: cond };
        } else if (cond && typeof cond === 'object' && !Array.isArray(cond)) {
          reqLedger[k] = { ...cond };
        } else {
          throw fail('LW_WORK_INVALID', `${field}.requires.ledger.${k} 条件格式非法`);
        }
      }
    }
    const effRaw = item.effects && typeof item.effects === 'object' ? item.effects : {};
    const ledgerDelta = {};
    if (effRaw.ledgerDelta && typeof effRaw.ledgerDelta === 'object') {
      for (const [k, v] of Object.entries(effRaw.ledgerDelta)) {
        const n = Number(v);
        if (!Number.isFinite(n)) throw fail('LW_WORK_INVALID', `${field}.effects.ledgerDelta.${k} 必须是数字`);
        ledgerDelta[k] = n;
      }
    }
    const ledgerSet = effRaw.ledgerSet && typeof effRaw.ledgerSet === 'object' ? { ...effRaw.ledgerSet } : {};
    const advanceMinutes = effRaw.advanceMinutes !== undefined ? Number(effRaw.advanceMinutes) : 0;
    if (!Number.isFinite(advanceMinutes) || advanceMinutes < 0) {
      throw fail('LW_WORK_INVALID', `${field}.effects.advanceMinutes 必须是非负数`);
    }
    let relievesClockId;
    if (isGoalAction) {
      relievesClockId = asText(item.relievesClockId, `${field}.relievesClockId`, { maxLen: 80 });
      const clock = library.index.clocksById.get(relievesClockId);
      if (!clock?.warningAt || clock.visibility.scope !== 'public') {
        throw fail('LW_WORK_INVALID', `${field}.relievesClockId 必须指向有征兆的公开时钟`);
      }
      if (item.immediate || visibility === 'world_only') {
        throw fail('LW_WORK_INVALID', `${field} 必须是玩家可选的非即时动作`);
      }
      const hasCost = Object.entries(ledgerDelta).some(([key, delta]) => {
        const def = ledger.fields[key];
        return delta < 0 && def?.mode === 'hard' && def.type === 'number' && !Object.hasOwn(ledgerSet, key);
      });
      if (!hasCost) throw fail('LW_WORK_INVALID', `${field} 必须通过 ledgerDelta 扣除硬账材料，且不得同时重设该字段`);
    }
    return {
      id,
      title,
      description,
      ...(isGoalAction ? { relievesClockId } : {}),
      keywords: asStringList(item.keywords, `${field}.keywords`),
      visibility,
      immediate: item.immediate ?? false,
      requires: {
        locationIds: asStringList(reqRaw.locationIds, `${field}.requires.locationIds`),
        phases: asStringList(reqRaw.phases, `${field}.requires.phases`),
        events: asStringList(reqRaw.events, `${field}.requires.events`),
        ledger: reqLedger,
      },
      effects: {
        ledgerDelta,
        ledgerSet,
        emitEvents: asStringList(effRaw.emitEvents, `${field}.effects.emitEvents`),
        advanceMinutes: Math.round(advanceMinutes),
      },
      receiptTemplate: item.receiptTemplate !== undefined
        ? asText(item.receiptTemplate, `${field}.receiptTemplate`, { allowEmpty: true, maxLen: 400 })
        : '',
    };
  });
}

// 编译期也必须守住作品根目录，静态资源路由的边界不能保护这里的直接文件读取。
function readWorkUiFile(baseDir, filePath) {
  const raw = filePath.trim();
  if (!raw || raw.includes('\0') || raw.startsWith('/') || raw.startsWith('\\') || isAbsolute(raw) || raw.includes('..') || /^[A-Za-z]:/.test(raw)) {
    throw fail('LW_UI_ASSET_FORBIDDEN', '非法 UI 模板文件路径');
  }
  const realRoot = realpathSync(baseDir);
  const candidate = resolve(realRoot, raw);
  if (candidate !== realRoot && !candidate.startsWith(realRoot + sep)) {
    throw fail('LW_UI_ASSET_FORBIDDEN', '禁止读取作品根目录之外的 UI 模板文件');
  }
  const realFile = realpathSync(candidate);
  if (realFile !== realRoot && !realFile.startsWith(realRoot + sep)) {
    throw fail('LW_UI_ASSET_FORBIDDEN', '禁止通过符号链接读取作品根目录之外的 UI 模板文件');
  }
  return readFileSync(realFile, 'utf8');
}

function normalizeUiSpec(raw, baseDir = null) {
  if (raw === undefined || raw === null) return { templates: [], projection: {} };
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw fail('LW_WORK_INVALID', 'ui 必须是对象');
  }
  const templatesRaw = raw.templates ?? raw.uiTemplates ?? [];
  if (!Array.isArray(templatesRaw)) throw fail('LW_WORK_INVALID', 'ui.templates 必须是数组');
  const seen = new Set();
  const templates = templatesRaw
    .filter(row => row && row.enabled !== false && !row.disabled)
    .map((row, idx) => {
      const field = `ui.templates[${idx}]`;
      const id = asText(row.id ?? `lw-panel-${idx}`, `${field}.id`, { maxLen: 80 });
      if (seen.has(id)) throw fail('LW_WORK_INVALID', `重复的 UI 面板 ID：${id}`);
      seen.add(id);
      const readMaybeFile = (val, filePath) => {
        if (typeof val === 'string') return val;
        if (baseDir && typeof filePath === 'string' && filePath.trim()) {
          return readWorkUiFile(baseDir, filePath);
        }
        return '';
      };
      const html = readMaybeFile(row.html ?? row.htmlTemplate ?? row.template, row.htmlFile);
      const css = readMaybeFile(row.css ?? row.cssTemplate ?? row.styles, row.cssFile);
      const script = readMaybeFile(row.script ?? row.jsTemplate ?? row.javascript, row.scriptFile);
      const entryFile = typeof row.entryFile === 'string' && row.entryFile.trim() ? row.entryFile.trim() : null;
      return {
        id,
        title: typeof (row.title ?? row.name) === 'string' && (row.title ?? row.name).trim()
          ? (row.title ?? row.name).trim()
          : id,
        html,
        css,
        script,
        ...(entryFile ? { entryFile } : {}),
        ...(baseDir ? { baseDir } : {}),
        placement: typeof row.placement === 'string' && row.placement.trim() ? row.placement.trim() : 'bottom',
        order: Number.isFinite(Number(row.order)) ? Number(row.order) : 100 + idx,
      };
    })
    .sort((a, b) => a.order - b.order);

  const projection = {};
  if (raw.projection !== undefined && raw.projection !== null) {
    if (typeof raw.projection !== 'object' || Array.isArray(raw.projection)) {
      throw fail('LW_WORK_INVALID', 'ui.projection 必须是键值映射对象');
    }
    for (const [alias, sourcePath] of Object.entries(raw.projection)) {
      const k = asText(alias, 'ui.projection key', { maxLen: 80 });
      const p = asText(sourcePath, `ui.projection.${k}`, { maxLen: 120 });
      projection[k] = p;
    }
  }
  const initialState = raw.initialState !== undefined && raw.initialState !== null
    ? (typeof raw.initialState === 'object' && !Array.isArray(raw.initialState)
        ? structuredClone(raw.initialState)
        : (() => { throw fail('LW_WORK_INVALID', 'ui.initialState 必须是对象'); })())
    : {};
  let rebirth = 'reset';
  if (raw.rebirth !== undefined && raw.rebirth !== null) {
    if (typeof raw.rebirth === 'string') {
      if (!VALID_REBIRTH_MODES.includes(raw.rebirth)) {
        throw fail('LW_WORK_INVALID', `ui.rebirth 非法：${raw.rebirth}`);
      }
      rebirth = raw.rebirth;
    } else if (typeof raw.rebirth === 'object' && !Array.isArray(raw.rebirth)) {
      const map = {};
      for (const [k, v] of Object.entries(raw.rebirth)) {
        if (!VALID_REBIRTH_MODES.includes(v)) {
          throw fail('LW_WORK_INVALID', `ui.rebirth.${k} 非法：${v}`);
        }
        map[k] = v;
      }
      rebirth = map;
    } else {
      throw fail('LW_WORK_INVALID', 'ui.rebirth 须为 reset|keep 或按字段映射对象');
    }
  }
  const defaultPanel = raw.defaultPanel !== false;
  const playerNotesIsolation = raw.playerNotesIsolation !== false;
  const stage = raw.sdkVersion === 2 || templates[0]?.placement === 'stage';
  return { templates, projection, initialState, rebirth, defaultPanel, playerNotesIsolation,
    ...(stage && { sdkVersion: 2, hostComposer: raw.hostComposer }) };
}

function openingClock(opening, field) {
  const minute = opening.openingMinuteOfDay;
  if (minute === undefined) return {};
  if (!Number.isInteger(minute) || minute < 0 || minute >= 1440) {
    throw fail('LW_WORK_INVALID', `${field}.openingMinuteOfDay 须为 0–1439 的整数分钟`);
  }
  return { openingMinuteOfDay: minute };
}

function normalizeOpenings(rawOpenings, fallbackOpening) {
  if (!Array.isArray(rawOpenings) || rawOpenings.length === 0) {
    return [{
      id: 'default',
      label: '默认开局',
      time: fallbackOpening.time ?? 0,
      ...openingClock(fallbackOpening, 'world.opening'),
      phase: fallbackOpening.phase ?? 'default',
      locationId: fallbackOpening.locationId,
      present: Array.isArray(fallbackOpening.present) ? [...fallbackOpening.present] : [],
      summary: fallbackOpening.summary,
      ...(typeof fallbackOpening.playerOpening === 'string' && fallbackOpening.playerOpening.trim() ? { playerOpening: fallbackOpening.playerOpening.trim() } : {}),
      ledgerOverrides: {},
    }];
  }
  const seen = new Set();
  return rawOpenings.map((op, idx) => {
    const field = `openings[${idx}]`;
    if (!op || typeof op !== 'object' || Array.isArray(op)) {
      throw fail('LW_WORK_INVALID', `${field} 必须是对象`);
    }
    const id = asText(op.id, `${field}.id`, { maxLen: 80 });
    if (seen.has(id)) throw fail('LW_WORK_INVALID', `重复的开局 ID：${id}`);
    seen.add(id);
    const rawPlayerOpening = op.playerOpening !== undefined ? op.playerOpening : fallbackOpening?.playerOpening;
    return {
      id,
      label: op.label !== undefined ? asText(op.label, `${field}.label`, { maxLen: 100 }) : id,
      time: op.time !== undefined ? Number(op.time) : (fallbackOpening?.time ?? 0),
      ...openingClock(op, field),
      phase: op.phase !== undefined ? asText(op.phase, `${field}.phase`, { maxLen: 64 }) : (fallbackOpening?.phase ?? 'default'),
      locationId: asText(op.locationId ?? fallbackOpening?.locationId, `${field}.locationId`, { maxLen: 80 }),
      present: op.present !== undefined ? asStringList(op.present, `${field}.present`) : [...(fallbackOpening?.present ?? [])],
      summary: asText(op.summary ?? fallbackOpening?.summary, `${field}.summary`, { maxLen: 4000 }),
      ...(typeof rawPlayerOpening === 'string' && rawPlayerOpening.trim() ? { playerOpening: rawPlayerOpening.trim() } : {}),
      ledgerOverrides: op.ledgerOverrides && typeof op.ledgerOverrides === 'object' && !Array.isArray(op.ledgerOverrides)
        ? { ...op.ledgerOverrides }
        : {},
    };
  });
}

function readJsonFile(filePath) {
  try {
    return JSON.parse(readFileSync(filePath, 'utf8'));
  } catch (err) {
    throw fail('LW_WORK_LOAD_FAILED', `读取作品 JSON 失败（${filePath}）：${err.message}`);
  }
}

/**
 * 从内存对象、单个 JSON 文件或作品文件夹加载一份通用 `lw-work/v1` 作品包。
 * 目录模式约定：
 * - 入口：`work.json`
 * - 可选分拆目录：`lore/*.json`（数组或单条对象自动并入 lore.global）、`characters/*.json`（自动并入 characters.fixed）、`ui/*.html`（若未在 work.json 中声明则自动挂载为模板）。
 */
export function loadLwWorkPackage(source) {
  if (source && typeof source === 'object' && !Array.isArray(source)) {
    return { raw: structuredClone(source), baseDir: null };
  }
  if (typeof source !== 'string' || !source.trim()) {
    throw fail('LW_WORK_INVALID', 'loadLwWorkPackage 需要对象、JSON 文件路径或作品目录路径');
  }
  const abs = resolve(source);
  if (!existsSync(abs)) {
    throw fail('LW_WORK_NOT_FOUND', `作品路径不存在：${abs}`);
  }
  const st = statSync(abs);
  if (st.isFile()) {
    return { raw: readJsonFile(abs), baseDir: resolve(abs, '..') };
  }
  const entryFile = join(abs, 'work.json');
  if (!existsSync(entryFile)) {
    throw fail('LW_WORK_NOT_FOUND', `作品目录缺少入口文件 work.json：${abs}`);
  }
  const raw = readJsonFile(entryFile);
  raw.lore ??= {};
  raw.lore.entries = Array.isArray(raw.lore.entries) ? [...raw.lore.entries] : [];
  raw.characters ??= {};
  raw.characters.fixed = Array.isArray(raw.characters.fixed) ? [...raw.characters.fixed] : [];

  const loreDir = join(abs, 'lore');
  if (existsSync(loreDir) && statSync(loreDir).isDirectory()) {
    for (const file of readdirSync(loreDir).filter(f => extname(f).toLowerCase() === '.json').sort()) {
      const data = readJsonFile(join(loreDir, file));
      if (Array.isArray(data)) raw.lore.entries.push(...data);
      else if (data && typeof data === 'object') raw.lore.entries.push(data);
    }
  }
  const charDir = join(abs, 'characters');
  if (existsSync(charDir) && statSync(charDir).isDirectory()) {
    for (const file of readdirSync(charDir).filter(f => extname(f).toLowerCase() === '.json').sort()) {
      const data = readJsonFile(join(charDir, file));
      if (Array.isArray(data)) raw.characters.fixed.push(...data);
      else if (data && typeof data === 'object') raw.characters.fixed.push(data);
    }
  }
  const uiDir = join(abs, 'ui');
  if (existsSync(uiDir) && statSync(uiDir).isDirectory()) {
    raw.ui ??= {};
    raw.ui.templates = Array.isArray(raw.ui.templates) ? [...raw.ui.templates] : [];
    const existingIds = new Set(raw.ui.templates.map(t => t?.id).filter(Boolean));
    for (const file of readdirSync(uiDir).filter(f => extname(f).toLowerCase() === '.html').sort()) {
      const id = basename(file, '.html');
      if (existingIds.has(id)) continue;
      const cssFile = join(uiDir, `${id}.css`);
      const jsFile = join(uiDir, `${id}.js`);
      raw.ui.templates.push({
        id,
        title: id,
        html: readWorkUiFile(abs, join('ui', file)),
        css: existsSync(cssFile) ? readWorkUiFile(abs, join('ui', `${id}.css`)) : '',
        script: existsSync(jsFile) ? readWorkUiFile(abs, join('ui', `${id}.js`)) : '',
        placement: 'bottom',
      });
    }
  }
  return { raw, baseDir: abs };
}

/**
 * 校验并编译一份通用 `lw-work/v1` 作品箱子（可直接传对象、JSON 文件路径或作品目录路径）。
 */
export function compileLwWork(source, { openingId = null, scheduleGoals = false, useDeclaredScheduleGoals = false } = {}) {
  const { raw, baseDir } = loadLwWorkPackage(source);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw fail('LW_WORK_INVALID', '作品包必须是对象');
  }
  if (raw.format !== undefined && raw.format !== LW_WORK_FORMAT && raw.format !== SETTING_LIBRARY_FORMAT) {
    throw fail('LW_WORK_INVALID', `不支持的作品包格式：${raw.format}`);
  }
  if (!raw.world || typeof raw.world !== 'object') {
    throw fail('LW_WORK_INVALID', '作品包缺少 world 定义');
  }

  const manifestRaw = raw.manifest && typeof raw.manifest === 'object' ? raw.manifest : {};
  const id = asText(manifestRaw.id ?? raw.world.id, 'manifest.id', { maxLen: 80 });
  const title = asText(manifestRaw.title ?? raw.world.title, 'manifest.title', { maxLen: 120 });
  const version = asText(manifestRaw.version ?? raw.world.version ?? '1.0.0', 'manifest.version', { maxLen: 40 });
  const summary = manifestRaw.summary !== undefined
    ? asText(manifestRaw.summary, 'manifest.summary', { allowEmpty: true, maxLen: 600 })
    : (raw.world.premise ?? '');
  const tags = asStringList(manifestRaw.tags, 'manifest.tags');
  const defaultWritingPreset = manifestRaw.defaultWritingPreset ?? null;
  const { defaultDifficultyMode } = manifestRaw;
  if (defaultDifficultyMode !== undefined && !LW_DIFFICULTY_MODES.includes(defaultDifficultyMode)) {
    throw fail('LW_WORK_INVALID', `manifest.defaultDifficultyMode 须为 ${LW_DIFFICULTY_MODES.join(' / ')}`);
  }

  const openings = normalizeOpenings(raw.openings, raw.world.opening);
  const selectedOpening = openingId
    ? openings.find(o => o.id === openingId)
    : openings[0];
  if (!selectedOpening) {
    throw fail('LW_WORK_OPENING_NOT_FOUND', `不存在开局入口：${openingId}（可用：${openings.map(o => o.id).join(', ')}）`);
  }

  const ledger = normalizeLedgerSpec(raw.ledger);
  const ui = normalizeUiSpec(raw.ui, baseDir);
  validateAnchorDeclaration(raw);

  // 将选定开局覆盖进设定库 world.opening，编译成引擎标准 4 抽屉设定库
  const mergedRules = [
    ...(Array.isArray(raw.rules) ? raw.rules : []),
    ...(Array.isArray(raw.lore?.rules) ? raw.lore.rules : []),
  ];
  const mergedEntries = [
    ...(Array.isArray(raw.lore?.entries) ? raw.lore.entries : []),
    ...(Array.isArray(raw.lore?.global) ? raw.lore.global : []),
  ];
  const mergedClocks = [
    ...(Array.isArray(raw.lore?.clocks) ? raw.lore.clocks : []),
    ...(Array.isArray(raw.clocks) ? raw.clocks : []),
  ];
  const libInput = {
    format: SETTING_LIBRARY_FORMAT,
    world: {
      ...raw.world,
      id,
      title,
      version,
      premise: raw.world.premise ?? (summary || title),
      opening: {
        time: selectedOpening.time,
        phase: selectedOpening.phase,
        locationId: selectedOpening.locationId,
        present: [...selectedOpening.present],
        summary: selectedOpening.summary,
        ...(selectedOpening.playerOpening ? { playerOpening: selectedOpening.playerOpening } : {}),
      },
    },
    rules: mergedRules,
    lore: {
      locations: Array.isArray(raw.lore?.locations) ? raw.lore.locations : [],
      entries: mergedEntries,
      clocks: mergedClocks,
    },
    characters: raw.characters ?? {},
    playSkills: raw.playSkills ?? [],
  };
  const library = normalizeSettingLibrary(libInput);
  if (useDeclaredScheduleGoals) {
    scheduleGoals = library.characters.fixed.some(actor => actor.schedule.some(slot => slot.goal));
  }
  const actions = normalizeActions(raw.actions ?? [], {
    goalActions: scheduleGoals === true ? raw.scheduleGoalActions ?? [] : [],
    ledger,
    library,
  });

  // 合并选定开局的硬账初值覆盖
  const initialLedger = {};
  for (const [k, def] of Object.entries(ledger.fields)) {
    if (Object.hasOwn(def, 'rebirthRoster')) {
      const roster = def.rebirthRoster, events = roster?.events;
      if (!Number.isSafeInteger(roster?.limit) || roster.limit < 1 || !events || typeof events !== 'object' || Array.isArray(events)
          || (roster.requiredEvent !== undefined && library.index.entriesById.get(roster.requiredEvent)?.family !== 'event_node')
          || !validRoster(library, roster, def.initial) || !validRoster(library, roster, selectedOpening.ledgerOverrides?.[k] ?? def.initial)) {
        throw fail('LW_WORK_INVALID', '跨世名单定义或初值无效：' + k);
      }
      for (const [actorId, eventId] of Object.entries(events)) {
        const node = library.index.entriesById.get(eventId);
        if (!library.index.charactersById.has(actorId) || node?.family !== 'event_node' || !node.once
            || node.initialVisibility.scope !== 'world_only' || !node.excludeRoles?.includes('arbiter')
            || node.timeWindow || library.index.guardedEvents.has(eventId)) {
          throw fail('LW_WORK_INVALID', '跨世名单人物或事件无效：' + actorId);
        }
      }
    }
    initialLedger[k] = def.initial;
  }
  for (const [k, val] of Object.entries(selectedOpening.ledgerOverrides ?? {})) {
    const def = ledger.fields[k];
    if (!def) throw fail('LW_WORK_INVALID', `开局 ${selectedOpening.id} 的 ledgerOverrides 引用了未定义字段：${k}`);
    if (def.type === 'number') {
      const n = Number(val);
      if (!Number.isFinite(n)) throw fail('LW_WORK_INVALID', `ledgerOverrides.${k} 必须是数字`);
      if ((def.min !== undefined && n < def.min) || (def.max !== undefined && n > def.max)) {
        throw fail('LW_WORK_INVALID', `ledgerOverrides.${k} 超出允许范围`);
      }
      initialLedger[k] = n;
    } else if (def.type === 'boolean') {
      initialLedger[k] = Boolean(val);
    } else if (def.type === 'json') {
      if (val === null || typeof val !== 'object') {
        throw fail('LW_WORK_INVALID', `ledgerOverrides.${k} 必须是对象或数组`);
      }
      initialLedger[k] = structuredClone(val);
    } else {
      initialLedger[k] = String(val);
    }
  }

  return Object.freeze({
    format: LW_WORK_FORMAT,
    ...((raw.writingPresetId ?? manifestRaw.writingPresetId) != null && {
      writingPresetId: asText(raw.writingPresetId ?? manifestRaw.writingPresetId, 'writingPresetId', { maxLen: 120 }) }),
    manifest: Object.freeze({ id, title, version, summary, tags, defaultWritingPreset,
      ...(defaultDifficultyMode !== undefined ? { defaultDifficultyMode } : {}) }),
    narrationMode: validateNarrationMode(raw.narrationMode === undefined ? 'limited' : raw.narrationMode),
    ...(raw.scenePerception !== undefined && { scenePerception: scenePolicy(raw.scenePerception, library.index.charactersById) }),
    opening: selectedOpening,
    openings,
    library,
    ledger,
    scheduleGoals: scheduleGoals === true,
    actions,
    ui,
    initialLedger: Object.freeze(initialLedger),
  });
}
