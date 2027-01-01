// Pure read-only audit helper for ST preset prompt orchestration.
// Never mutates the input preset and never invents or injects missing markers.

import { stPromptDefinitions, stPromptOrder } from '../../compatibility/st-preset-options.mjs';

export const CORE_ST_CARD_MARKERS = Object.freeze([
  { id: 'worldInfoBefore', label: '角色前世界书' },
  { id: 'charDescription', label: '角色描述' },
  { id: 'charPersonality', label: '性格' },
  { id: 'scenario', label: '场景' },
  { id: 'personaDescription', label: '玩家人设' },
  { id: 'worldInfoAfter', label: '角色后世界书' },
  { id: 'dialogueExamples', label: '对话示例' }
]);

const BARE_MODULE_RE = /^module-\d+$/;

function markerLabels(ids) {
  const labelMap = new Map(CORE_ST_CARD_MARKERS.map(m => [m.id, m.label]));
  return ids.map(id => labelMap.get(id) || id);
}

/**
 * Inspect an ST preset's `prompt_order` against the 7 core card-context markers.
 * Distinguishes:
 * - `default-card-order`: no `prompt_order` array present
 * - `additive-bare-list`: all non-chatHistory entries match `module-<n>` and all 7 core markers are absent
 * - `custom-omits-core`: explicit ST orchestration omits or disables >=1 core card-context marker
 * - `full-orchestration`: all 7 core card-context markers present and enabled
 */
export function inspectStPresetOrchestration(preset) {
  const order = stPromptOrder(preset);
  if (!Array.isArray(order) || order.length === 0) {
    return {
      mode: 'default-card-order',
      missingCoreMarkers: [],
      disabledCoreMarkers: [],
      looksLikeAdditiveList: false,
      summary: '沿用原卡默认装配顺序（未自定义编排）。',
      warning: ''
    };
  }

  const presentIds = new Set();
  const enabledIds = new Set();
  for (const row of order) {
    const id = String(row?.identifier ?? '');
    if (!id) continue;
    presentIds.add(id);
    if (row?.enabled !== false) enabledIds.add(id);
  }
  const missingCoreMarkers = [];
  const disabledCoreMarkers = [];
  for (const { id } of CORE_ST_CARD_MARKERS) {
    if (!presentIds.has(id)) missingCoreMarkers.push(id);
    else if (!enabledIds.has(id)) disabledCoreMarkers.push(id);
  }

  const nonHistoryIds = [...presentIds].filter(id => id && id !== 'chatHistory');
  const looksLikeAdditiveList = nonHistoryIds.length > 0
    && nonHistoryIds.every(id => BARE_MODULE_RE.test(id))
    && missingCoreMarkers.length === CORE_ST_CARD_MARKERS.length;

  if (missingCoreMarkers.length === 0 && disabledCoreMarkers.length === 0) {
    return {
      mode: 'full-orchestration',
      missingCoreMarkers: [],
      disabledCoreMarkers: [],
      looksLikeAdditiveList: false,
      summary: '已包含全部 7 项核心卡片上下文占位。',
      warning: ''
    };
  }

  if (looksLikeAdditiveList) {
    const missingText = markerLabels(missingCoreMarkers).join('、');
    return {
      mode: 'additive-bare-list',
      missingCoreMarkers,
      disabledCoreMarkers,
      looksLikeAdditiveList: true,
      summary: `检测到裸列表附加模块编排（共 ${nonHistoryIds.length} 项），缺少全部核心卡片占位。`,
      warning: `该预设未包含 ${missingText} 等核心占位。若作为完整 ST 编排激活，实际请求可能丢失角色设定、玩家人设与世界书，请确认是否应以附加写作模块方式使用。`
    };
  }

  const parts = [];
  if (missingCoreMarkers.length) parts.push(`未编排：${markerLabels(missingCoreMarkers).join('、')}`);
  if (disabledCoreMarkers.length) parts.push(`已关闭：${markerLabels(disabledCoreMarkers).join('、')}`);
  return {
    mode: 'custom-omits-core',
    missingCoreMarkers,
    disabledCoreMarkers,
    looksLikeAdditiveList: false,
    summary: `自定义编排省略或关闭了部分核心卡片占位（${parts.join('；')}）。`,
    warning: `当前预设编排未完整启用全部核心占位（${parts.join('；')}）。若非作者有意省略，请核对实际发给模型的请求。`
  };
}

/**
 * Pure read-only check for embedded regex rule sources inside an ST preset.
 * Never mutates the input preset, never merges or sums across sources, and
 * never guesses whether rules are enabled or stacked.
 */
export function inspectStPresetEmbeddedRegexes(preset) {
  const sources = [];
  const regexScripts = preset?.extensions?.regex_scripts;
  if (Array.isArray(regexScripts) && regexScripts.length > 0) {
    sources.push({ key: 'extensions.regex_scripts', count: regexScripts.length });
  }
  const spresetRegexes = preset?.extensions?.SPreset?.RegexBinding?.regexes;
  if (Array.isArray(spresetRegexes) && spresetRegexes.length > 0) {
    sources.push({ key: 'extensions.SPreset.RegexBinding.regexes', count: spresetRegexes.length });
  }
  const hasEmbeddedRegexes = sources.length > 0;
  const notice = hasEmbeddedRegexes
    ? `检测到当前查看预设附带正则来源：${sources.map(s => `${s.key}（${s.count} 条）`).join('、')}。规则已随预设保留，当前普通 ST 游玩不会执行这些预设规则。`
    : '';
  return { hasEmbeddedRegexes, sources, notice };
}

const ST_MARKER_IDS = new Set([
  'worldInfoBefore',
  'charDescription',
  'charPersonality',
  'scenario',
  'personaDescription',
  'worldInfoAfter',
  'dialogueExamples',
  'chatHistory'
]);

const ST_BLOCK_NAMES = new Map([
  ['main', '主指令'],
  ['worldInfoBefore', '角色前世界书'],
  ['charDescription', '角色描述'],
  ['charPersonality', '性格'],
  ['scenario', '场景'],
  ['personaDescription', '玩家人设'],
  ['worldInfoAfter', '角色后世界书'],
  ['dialogueExamples', '对话示例'],
  ['chatHistory', '聊天历史'],
  ['jailbreak', '后置指令']
]);

const DEFAULT_ST_ORDER_ROWS = Object.freeze([
  { name: '主指令', roleKey: 'system', roleTag: 'SYSTEM', posText: '相对顺序', chars: '默认原卡' },
  { name: '角色前世界书', roleKey: 'marker', roleTag: 'MARKER', posText: '相对顺序', chars: '动态注入' },
  { name: '角色描述', roleKey: 'marker', roleTag: 'MARKER', posText: '相对顺序', chars: '动态注入' },
  { name: '性格 / 场景 / 玩家人设', roleKey: 'marker', roleTag: 'MARKER', posText: '相对顺序', chars: '动态注入' },
  { name: '角色后世界书', roleKey: 'marker', roleTag: 'MARKER', posText: '相对顺序', chars: '动态注入' },
  { name: '对话示例', roleKey: 'marker', roleTag: 'MARKER', posText: '相对顺序', chars: '动态注入' },
  { name: '聊天历史', roleKey: 'marker', roleTag: 'MARKER', posText: '相对顺序', chars: '动态注入' },
  { name: '后置指令', roleKey: 'system', roleTag: 'SYSTEM', posText: '相对顺序', chars: '默认原卡' }
]);

/**
 * Build read-only prompt-stack preview rows aligned strictly with runtime `stPresetOptions` / `stPromptOrder`.
 * Supports flat `prompt_order`, nested `character_id: 100001 | "100001"`, and first-group fallback.
 * Filters out enabled order rows whose identifier is missing from `prompts` (mirroring runtime `.filter(Boolean)`).
 */
export function buildStPromptPreviewRows(blocks) {
  const prompts = Array.isArray(blocks?.prompts) ? blocks.prompts : [];
  const rawOrder = prompts.length && blocks && typeof blocks === 'object' ? stPromptOrder(blocks) : undefined;
  const rawOrderList = Array.isArray(rawOrder) ? rawOrder : [];
  const hasCustomOrder = rawOrderList.length > 0 && prompts.length > 0;
  if (!hasCustomOrder) {
    return {
      rawOrderList: [],
      assembledRows: DEFAULT_ST_ORDER_ROWS.map(row => ({ ...row })),
      hasCustomOrder: false,
      skippedMissingDefCount: 0
    };
  }
  const defMap = stPromptDefinitions(prompts);
  let skippedMissingDefCount = 0;
  const assembledRows = [];
  for (const r of rawOrderList) {
    if (!r || r.enabled !== true) continue;
    const def = defMap.get(r.identifier);
    if (!def) {
      skippedMissingDefCount++;
      continue;
    }
    const isDyn = ST_MARKER_IDS.has(r.identifier) || Boolean(def.marker);
    const roleKey = isDyn ? 'marker' : (def.role === 'user' ? 'user' : def.role === 'assistant' ? 'assistant' : 'system');
    const roleTag = isDyn ? 'MARKER' : roleKey.toUpperCase();
    const posText = def.injection_position === 1 ? `动态深度 ${Number(def.injection_depth ?? 4)}` : '相对顺序';
    const chars = isDyn ? '动态注入' : `${String(def.content || '').length} 字`;
    assembledRows.push({
      name: def.name || ST_BLOCK_NAMES.get(r.identifier) || r.identifier,
      roleKey,
      roleTag,
      posText,
      chars
    });
  }
  return { rawOrderList, assembledRows, hasCustomOrder: true, skippedMissingDefCount };
}
