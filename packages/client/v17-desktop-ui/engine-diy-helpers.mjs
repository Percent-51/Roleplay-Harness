// Pure shared helpers for Engine DIY effective-scope clarity & safe sampling resets
// on Desktop v17 and Mobile v27 (Pool 2).

import { readStPresetSamplingFields } from './st-preset-sampling-helpers.mjs';

const ST_SAMPLING_OVERRIDE_KEYS = Object.freeze([
  'temperature',
  'temp_openai',
  'top_p',
  'top_k',
  'min_p',
  'top_a',
  'repetition_penalty',
  'frequency_penalty',
  'presence_penalty',
  'openai_max_context',
  'contextLength',
  'openai_max_tokens',
  'maxOutputTokens',
  'stream_openai',
  'stream'
]);

/**
 * Strictly distinguish unset (`undefined | null | ''`) from explicit `0`, explicit `false`,
 * explicit `true`, and other explicit values.
 */
export function describeOptionalParam(
  value,
  { suffix = '', unsetLabel = '跟随默认', booleanLabels = ['关闭', '开启'] } = {}
) {
  if (value === undefined || value === null || value === '') {
    return { status: 'unset', label: unsetLabel };
  }
  if (typeof value === 'boolean') {
    return {
      status: 'explicit',
      label: value ? booleanLabels[1] : booleanLabels[0]
    };
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return { status: 'unset', label: unsetLabel };
    return { status: 'explicit', label: `${value}${suffix}` };
  }
  const text = String(value);
  return text === ''
    ? { status: 'unset', label: unsetLabel }
    : { status: 'explicit', label: `${text}${suffix}` };
}

function formatRenderDepthLabel(renderDepth) {
  if (renderDepth === undefined || renderDepth === null || renderDepth === '') {
    return { status: 'unset', label: '跟随默认（最近 5 层）' };
  }
  const num = Number(renderDepth);
  if (!Number.isFinite(num) || num < 0) {
    return { status: 'unset', label: '跟随默认（最近 5 层）' };
  }
  if (Math.trunc(num) === 0) {
    return { status: 'explicit', label: '全部楼层激活' };
  }
  return { status: 'explicit', label: `最近 ${Math.trunc(num)} 层` };
}

function countEnabled(list) {
  const arr = Array.isArray(list) ? list : [];
  const enabled = arr.filter((item) => item && item.enabled !== false).length;
  return { enabled, total: arr.length };
}

/**
 * Summarize currently effective SillyTavern Engine DIY overrides at a glance.
 */
export function summarizeStEffectiveDiyState({
  activePreset = null,
  globalWorldbooks = [],
  globalRegexes = [],
  allowCardRegex = false,
  stCompat = {},
  renderDepth = null
} = {}) {
  const isNativeDefault = !activePreset || !activePreset.id;
  const presetLabel = isNativeDefault
    ? '原味默认（未叠加自定义预设）'
    : String(activePreset.name || activePreset.id);
  const raw = activePreset?.preset && typeof activePreset.preset === 'object'
    ? activePreset.preset
    : (activePreset && typeof activePreset === 'object' ? activePreset : {});
  const generation = activePreset?.generation && typeof activePreset.generation === 'object'
    ? activePreset.generation
    : {};
  const effective = readStPresetSamplingFields(raw, generation);

  const temp = describeOptionalParam(effective.temperature);
  const topP = describeOptionalParam(effective.topP);
  const maxCtx = describeOptionalParam(effective.contextLength, { suffix: ' tokens' });
  const stream = describeOptionalParam(effective.stream, { booleanLabels: ['显式关闭', '显式开启'] });
  const wb = countEnabled(globalWorldbooks);
  const rx = countEnabled(globalRegexes);
  const depth = formatRenderDepthLabel(renderDepth);
  const compat = stCompat && typeof stCompat === 'object' ? stCompat : {};

  return {
    presetLabel,
    isNativeDefault,
    items: [
      { key: 'preset', label: '当前预设', value: presetLabel, status: isNativeDefault ? 'unset' : 'explicit' },
      { key: 'temperature', label: '温度', value: temp.label, status: temp.status },
      { key: 'top_p', label: 'Top-P', value: topP.label, status: topP.status },
      { key: 'max_context', label: '上下文上限', value: maxCtx.label, status: maxCtx.status },
      { key: 'stream', label: '流式输出', value: stream.label, status: stream.status },
      { key: 'worldbooks', label: '全局世界书', value: `${wb.enabled} / ${wb.total} 已启用`, status: wb.enabled > 0 ? 'explicit' : 'unset' },
      { key: 'regex', label: '全局正则', value: `${rx.enabled} / ${rx.total} 已启用 · 单卡正则${allowCardRegex ? '允许' : '关闭'}`, status: rx.enabled > 0 || allowCardRegex ? 'explicit' : 'unset' },
      { key: 'compat', label: '兼容开关', value: `放宽标签${compat.relaxedDisplayTags ? '开启' : '关闭'} · 默认信任卡内界面${compat.trustCardUi ? '开启' : '关闭'}`, status: compat.relaxedDisplayTags || compat.trustCardUi ? 'explicit' : 'unset' },
      { key: 'renderDepth', label: '互动楼层渲染', value: depth.label, status: depth.status }
    ]
  };
}

/**
 * Summarize currently effective Agent-Tavern Engine DIY overrides.
 * Honestly treats `modelHabits.enabled === false` as disabled even if a stale family override was present.
 */
export function summarizeAtEffectiveDiyState({
  atConfig = {},
  writingPresets = [],
  writingPresetDefault = '',
  modelHabits = null,
  renderDepth = null
} = {}) {
  const cfg = atConfig && typeof atConfig === 'object' ? atConfig : {};
  const presets = Array.isArray(writingPresets) ? writingPresets : [];
  const defaultWp = writingPresetDefault
    ? presets.find((p) => p && (p.id === writingPresetDefault || p.presetId === writingPresetDefault))
    : null;
  const wpLabel = defaultWp
    ? String(defaultWp.name || writingPresetDefault)
    : (writingPresetDefault ? String(writingPresetDefault) : '遵从作品自带文风');

  const habitsEnabled = Boolean(modelHabits?.enabled);
  const rawFamily = habitsEnabled ? String(modelHabits?.familyOverride || 'auto') : 'auto';
  const habitsLabel = !habitsEnabled
    ? '已关闭'
    : (rawFamily && rawFamily !== 'auto' ? `已开启 · ${rawFamily}` : '已开启 · 自动识别');

  const depth = formatRenderDepthLabel(renderDepth);
  const recallDesc = describeOptionalParam(cfg.recallThreshold);

  return {
    writingPresetLabel: wpLabel,
    items: [
      { key: 'writingPreset', label: '全局默认写作预设', value: wpLabel, status: writingPresetDefault ? 'explicit' : 'unset' },
      { key: 'modelHabits', label: '防癖好纠偏', value: habitsLabel, status: habitsEnabled ? 'explicit' : 'unset' },
      { key: 'recallThreshold', label: '召回阈值', value: recallDesc.label, status: recallDesc.status },
      { key: 'renderDepth', label: '互动楼层渲染', value: depth.label, status: depth.status }
    ]
  };
}

/**
 * Summarize currently effective Living-World Engine DIY overrides.
 */
export function summarizeLwEffectiveDiyState({ lwConfig = {}, activePresetName = '' } = {}) {
  const cfg = lwConfig && typeof lwConfig === 'object' ? lwConfig : {};
  const presetLabel = activePresetName ? String(activePresetName) : '作品默认配置';
  const targetLen = describeOptionalParam(cfg.writingTargetLength, { suffix: ' 字', unsetLabel: '随作品' });
  const hasGuide = typeof cfg.writingGuide === 'string' && cfg.writingGuide.trim().length > 0;
  const anchor = cfg.styleAnchor && typeof cfg.styleAnchor === 'object' ? cfg.styleAnchor : {};
  const anchorLabel = !anchor.enabled
    ? '未启用'
    : (anchor.source === 'custom' ? '自定义参考样文' : '自动取作品开场白');

  return {
    presetLabel,
    items: [
      { key: 'preset', label: '当前预设', value: presetLabel, status: activePresetName ? 'explicit' : 'unset' },
      { key: 'writingTargetLength', label: '单轮目标字数', value: targetLen.label, status: targetLen.status },
      { key: 'writingGuide', label: '主笔写作指导', value: hasGuide ? '已填写' : '未填写', status: hasGuide ? 'explicit' : 'unset' },
      { key: 'styleAnchor', label: '固定文风样文参考', value: anchorLabel, status: anchor.enabled ? 'explicit' : 'unset' }
    ]
  };
}

const ST_GENERATION_SAMPLING_OVERRIDE_KEYS = Object.freeze([
  'temperature',
  'top_p',
  'topP',
  'top_k',
  'topK',
  'min_p',
  'minP',
  'top_a',
  'topA',
  'repetition_penalty',
  'repetitionPenalty',
  'frequency_penalty',
  'frequencyPenalty',
  'presence_penalty',
  'presencePenalty',
  'openai_max_context',
  'contextLength',
  'openai_max_tokens',
  'maxOutputTokens',
  'maxTokens',
  'stream_openai',
  'stream'
]);

/**
 * Clone an ST preset object and remove ONLY sampling/stream/context override keys
 * so they cleanly revert to "未指定 / 跟随默认". Preserves `prompts`, `prompt_order`,
 * world-info config, and all unknown author fields untouched.
 */
export function buildStSamplingResetPatch(rawPreset = {}) {
  const source = rawPreset && typeof rawPreset === 'object' ? rawPreset : {};
  const next = structuredClone(source);
  for (const key of ST_SAMPLING_OVERRIDE_KEYS) {
    if (Object.hasOwn(next, key)) delete next[key];
  }
  if (next.generation && typeof next.generation === 'object' && !Array.isArray(next.generation)) {
    const nextGen = buildStGenerationSamplingResetPatch(next.generation);
    if (Object.keys(nextGen).length > 0) next.generation = nextGen;
    else delete next.generation;
  }
  return next;
}

/**
 * Clone an ST preset `generation` object and remove ONLY sampling/stream/context override keys,
 * preserving world-info config (`scanDepth`, `wiBudgetPct`, `wiBudgetCap`, recursion flags) and
 * all unknown fields untouched.
 */
export function buildStGenerationSamplingResetPatch(rawGeneration = {}) {
  const source = rawGeneration && typeof rawGeneration === 'object' ? rawGeneration : {};
  const next = structuredClone(source);
  for (const key of ST_GENERATION_SAMPLING_OVERRIDE_KEYS) {
    if (Object.hasOwn(next, key)) delete next[key];
  }
  return next;
}

/**
 * Resolve the ST preset currently being viewed/edited in the DIY inspector,
 * strictly separate from which preset is globally active (`p.active`).
 * Falls back to the active preset if `viewedId` is absent or no longer exists.
 */
export function resolveStViewedPreset(presets, viewedId) {
  const list = Array.isArray(presets) ? presets : [];
  if (viewedId) {
    const found = list.find((p) => p && p.id === viewedId);
    if (found) return found;
  }
  return list.find((p) => p && p.active) || null;
}

/**
 * Identify the preset entry that was just added by `importStPreset` without mutating
 * or activating the globally active preset.
 */
export function findNewlyImportedPreset(beforeIds, presets, importedName = '') {
  const list = Array.isArray(presets) ? presets : [];
  const seen = beforeIds instanceof Set ? beforeIds : new Set(Array.isArray(beforeIds) ? beforeIds : []);
  const added = list.filter((p) => p && p.id && !seen.has(p.id));
  if (added.length > 0) return added[added.length - 1];
  const targetName = String(importedName || '').trim();
  if (targetName) {
    const byName = list.filter((p) => p && p.name === targetName);
    if (byName.length > 0) return byName[byName.length - 1];
  }
  return null;
}
