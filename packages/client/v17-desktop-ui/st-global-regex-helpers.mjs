// Pure shared helpers for ST global regex validation and honest scope labeling.
// Shared between v17 desktop and v27 mobile UIs.

import { inspectStRegexPattern } from '../../compatibility/st-compat/regex/index.mjs';

const VALID_FLAGS = new Set(['d', 'g', 'i', 'm', 's', 'u', 'v', 'y']);

const PLACEMENT_LABELS = Object.freeze({
  1: '用户',
  user: '用户',
  2: 'AI',
  ai: 'AI',
  3: '斜杠',
  slash: '斜杠',
  5: '世界书',
  world: '世界书',
  6: '思考',
  reasoning: '思考'
});

function nonEmptyString(value) {
  return typeof value === 'string' && value.length > 0;
}

export function parseRegexPattern(raw) {
  const source = String(raw ?? '');
  const input = source.trim();
  if (!input) {
    return { ok: false, error: '请输入匹配表达式。' };
  }
  let pattern = source;
  let flags = '';
  if (input.startsWith('/')) {
    const lastSlash = input.lastIndexOf('/');
    if (lastSlash === 0) {
      return { ok: false, error: '正则表达式语法有误：缺少结束分隔符 /' };
    }
    const candidatePattern = input.slice(1, lastSlash);
    const candidateFlags = input.slice(lastSlash + 1);
    const flagChars = [...candidateFlags];
    const invalidFlag = flagChars.find(ch => !VALID_FLAGS.has(ch));
    if (invalidFlag) {
      return { ok: false, error: `正则表达式语法有误：未知标志 "${invalidFlag}"` };
    }
    if (new Set(flagChars).size !== flagChars.length) {
      return { ok: false, error: '正则表达式语法有误：存在重复标志' };
    }
    if (!candidatePattern) {
      return { ok: false, error: '正则表达式语法有误：匹配内容不能为空' };
    }
    pattern = candidatePattern;
    flags = candidateFlags;
  }
  const inline = /^\(\?([ims]+)\)/.exec(pattern);
  if (inline) {
    pattern = pattern.slice(inline[0].length);
    flags += [...inline[1]].filter(flag => !flags.includes(flag)).join('');
  }
  const inspected = inspectStRegexPattern({ findRegex: source });
  if (inspected.status === 'invalid') {
    try {
      new RegExp(pattern, flags);
    } catch (err) {
      return { ok: false, error: `正则表达式语法有误：${err?.message || '无法编译'}` };
    }
    return { ok: false, error: `正则表达式语法有误：${inspected.code || '无法编译'}` };
  }
  return { ok: true, pattern, flags, source };
}

export const ST_REGEX_PLACEMENT_OPTIONS = Object.freeze([
  Object.freeze({ value: 2, label: 'AI 回复', runtimeActive: true }),
  Object.freeze({ value: 1, label: '玩家输入', runtimeActive: true }),
  Object.freeze({ value: 5, label: '世界书（仅提示词）', runtimeActive: true }),
  Object.freeze({ value: 6, label: '思考内容（仅保存，当前未执行）', runtimeActive: false }),
  Object.freeze({ value: 3, label: '斜杠命令（仅保存，当前未执行）', runtimeActive: false })
]);

export function verifySetRegexEnabledReceipt(res, expectedId, expectedEnabled) {
  if (!res || typeof res !== 'object' || Array.isArray(res)) return null;
  if (!Number.isInteger(res.revision) || res.revision < 0) return null;
  const entry = res.entry;
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null;
  if (typeof expectedId === 'string' && expectedId && entry.id !== expectedId) return null;
  if (typeof expectedEnabled === 'boolean') {
    if (typeof entry.disabled === 'boolean' && entry.disabled !== !expectedEnabled) return null;
    if (Object.hasOwn(entry, 'enabled') && entry.enabled !== expectedEnabled) return null;
    const effectiveEnabled = entry.disabled !== true && entry.enabled !== false;
    if (effectiveEnabled !== expectedEnabled) return null;
  }
  return { revision: res.revision, entry };
}

export function inferStGlobalRegexScopeMode(rx) {
  const markdownOnly = Boolean(rx?.markdownOnly);
  const promptOnly = Boolean(rx?.promptOnly);
  if (markdownOnly && promptOnly) return 'both';
  if (promptOnly && !markdownOnly) return 'prompt';
  if (!markdownOnly && !promptOnly) return 'raw';
  return 'display';
}

export function validateStGlobalRegexInput({
  scriptName,
  findRegex,
  replaceString = '',
  scopeMode = 'display',
  placements,
  id,
  existingEntry
} = {}) {
  const name = String(scriptName ?? '').trim();
  if (!name) {
    return { ok: false, error: '请填写全局正则名称。' };
  }
  const parsed = parseRegexPattern(findRegex);
  if (!parsed.ok) {
    return { ok: false, error: parsed.error };
  }
  const mode = String(scopeMode || 'display');
  let markdownOnly = true;
  let promptOnly = false;
  if (mode === 'prompt') {
    markdownOnly = false;
    promptOnly = true;
  } else if (mode === 'both') {
    markdownOnly = true;
    promptOnly = true;
  } else if (mode === 'raw') {
    markdownOnly = false;
    promptOnly = false;
  } else if (mode !== 'display') {
    return { ok: false, error: `未知的作用范围：${mode}` };
  }
  let normalizedPlacements;
  if (placements === undefined) {
    normalizedPlacements = [2];
  } else {
    normalizedPlacements = Array.isArray(placements)
      ? [...new Set(placements.map(p => (typeof p === 'number' ? p : Number(p))).filter(n => Number.isInteger(n) && n > 0))]
      : [];
    if (!normalizedPlacements.length) {
      return { ok: false, error: '请至少选择一个作用对象（如 AI 回复或玩家输入）。' };
    }
  }
  const base = existingEntry && typeof existingEntry === 'object' && !Array.isArray(existingEntry)
    ? structuredClone(existingEntry)
    : {};
  const preservedDisabled = existingEntry && typeof existingEntry === 'object'
    ? (existingEntry.disabled === true || existingEntry.enabled === false)
    : false;
  const resolvedId = nonEmptyString(id)
    ? id
    : (nonEmptyString(base.id) ? base.id : `rx-${Date.now()}`);
  return {
    ok: true,
    entry: {
      ...base,
      id: resolvedId,
      scriptName: name,
      findRegex: parsed.source,
      replaceString: String(replaceString ?? ''),
      disabled: preservedDisabled,
      ...(Object.hasOwn(base, 'enabled') ? { enabled: !preservedDisabled } : {}),
      placement: normalizedPlacements,
      markdownOnly,
      promptOnly
    }
  };
}

export function formatStGlobalRegexScope(rx) {
  const markdownOnly = Boolean(rx?.markdownOnly);
  const promptOnly = Boolean(rx?.promptOnly);
  if (markdownOnly && !promptOnly) return '仅显示层';
  if (promptOnly && !markdownOnly) return '仅提示词';
  if (markdownOnly && promptOnly) return '显示 + 提示词';
  return '原文 + 显示 + 提示词';
}

export function formatStGlobalRegexScopeDetail(rx) {
  const base = formatStGlobalRegexScope(rx);
  const rawPlacement = Array.isArray(rx?.placement) ? rx.placement : [];
  const labels = [...new Set(rawPlacement.map(p => PLACEMENT_LABELS[p]).filter(Boolean))];
  if (!labels.length) return base;
  return `${base}（${labels.join('/')}）`;
}

export function normalizeStGlobalRegexRow(rx) {
  const src = rx && typeof rx === 'object' ? rx : {};
  const id = String(src.id ?? '');
  const name = nonEmptyString(src.scriptName)
    ? src.scriptName
    : (nonEmptyString(src.name) ? src.name : (id || '未命名正则'));
  const pattern = nonEmptyString(src.findRegex)
    ? src.findRegex
    : (nonEmptyString(src.regex) ? src.regex : (nonEmptyString(src.pattern) ? src.pattern : ''));
  return {
    id,
    name,
    pattern,
    scope: formatStGlobalRegexScope(src),
    scopeDetail: formatStGlobalRegexScopeDetail(src),
    placement: Array.isArray(src.placement) ? [...src.placement] : [],
    enabled: src.disabled !== true && src.enabled !== false,
    rawEntry: src
  };
}
