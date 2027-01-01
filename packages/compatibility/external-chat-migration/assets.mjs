import { object } from '../../agent-tavern-runtime/protocol.mjs';
import { resolveExternalWorldbooks } from '../external-worldbooks.mjs';
import { mapCleanRoomCard } from '../clean-room-card-mapper.mjs';
import { stPresetOptions, stPromptOrder } from '../st-preset-options.mjs';
import { fail, text } from './input.mjs';

const roles = ['system', 'user', 'assistant'];
const isRule = row => object(row) && ('findRegex' in row || 'regex' in row);

function worldbook(source, line) {
  const book = Object.hasOwn(source, 'entries') ? source : { entries: source };
  if (!object(book.entries) && !Array.isArray(book.entries)) fail('WORLDBOOK', '世界书 entries 应为数组或键值表', line);
  const entries = Object.entries(book.entries).map(([key, row], index) => {
    if (!object(row) || typeof (row.content ?? row.text) !== 'string' || row.extensions != null && !object(row.extensions))
      fail('WORLDBOOK', `世界书第 ${index + 1} 项缺正文或扩展结构无效`, line);
    const keys = row.keys ?? row.key ?? row.keywords ?? [];
    if (!(typeof keys === 'string' || Array.isArray(keys) && keys.every(k => typeof k === 'string')))
      fail('WORLDBOOK', `世界书第 ${index + 1} 项关键词无效`, line);
    return { ...row, id: row.id ?? row.uid ?? (Array.isArray(book.entries) ? index : key),
      keys: Array.isArray(keys) ? keys : [keys], content: row.content ?? row.text,
      enabled: row.enabled ?? !(row.disable ?? row.disabled ?? false) };
  });
  const file = 'external.json';
  const { worldbook } = resolveExternalWorldbooks({ original: {},
    sourceMetadata: { worldbook_files: [file], worldbook_mode: 'replace' },
    files: [{ id: file, bytes: JSON.stringify({ ...book, entries }) }] });
  return { format: 'worldbook', label: '外置世界书', itemCount: entries.length, asset: { worldbook: { ...book, ...worldbook } } };
}

function regex(source, line, unsupported) {
  for (const [i, row] of source.entries()) {
    if (!isRule(row) || ![row.findRegex, row.regex].some(text) ||
        row.placement !== undefined && (!Array.isArray(row.placement) || !row.placement.every(Number.isSafeInteger)) ||
        ['minDepth', 'maxDepth'].some(k => row[k] != null && !Number.isSafeInteger(row[k])) ||
        ['markdownOnly', 'promptOnly', 'disabled', 'enabled'].some(k => row[k] != null && typeof row[k] !== 'boolean') ||
        typeof (row.replaceString ?? row.replacement ?? '') !== 'string')
      fail('REGEX', `正则第 ${i + 1} 项查找式、作用位置、开关或深度无效`, line);
  }
  // global/character 是归属而非匹配方向；不要误读为 input/output。
  const scripts = source.map(row => row.placement === undefined && ['global', 'character'].includes(row.scope)
    ? { ...row, placement: [1, 2] } : row);
  const mapped = mapCleanRoomCard({ input: { name: '外置规则', extensions: { regex_scripts: scripts } } });
  for (const item of mapped.agentAdaptationItems) unsupported.add(item.kind, item.reason, { line });
  const regexScripts = mapped.card.data.extensions.regex_scripts;
  return { format: 'regex', label: '正则脚本', itemCount: source.length, asset: { regexScripts } };
}

function preset(source, line, warnings) {
  const simple = Array.isArray(source);
  const rows = simple ? source : source.prompts;
  const ids = new Set();
  const prompts = rows.map((row, i) => {
    if (!object(row)) fail('PRESET', `提示词第 ${i + 1} 项不是对象`, line);
    const identifier = row.identifier ?? (simple ? `fragment-${i + 1}` : null);
    const role = row.role ?? row.presetRole ?? (simple ? row.type : undefined) ?? 'system';
    if (!text(identifier) || ids.has(identifier) || !roles.includes(role) ||
        typeof row.content !== 'string' && !(row.marker === true && row.content == null) ||
        row.enabled !== undefined && typeof row.enabled !== 'boolean')
      fail('PRESET', `提示词第 ${i + 1} 项标识重复或角色、正文、开关无效`, line);
    ids.add(identifier);
    return { ...row, identifier, role };
  });
  const preset = simple ? { prompts } : { ...source, prompts };
  if (preset.prompt_order !== undefined && !Array.isArray(preset.prompt_order)) fail('PRESET', 'prompt_order 需要数组', line);
  if (!preset.prompt_order?.length) {
    preset.prompt_order = prompts.map(row => ({ identifier: row.identifier, enabled: row.enabled !== false }));
    if (!simple) warnings.add('PRESET_ORDER', '无提示词顺序，预览按源数组排列', { line });
  }
  const groups = preset.prompt_order[0]?.identifier ? [preset.prompt_order] : preset.prompt_order.map(g => g?.order);
  for (const group of groups) {
    if (!Array.isArray(group) || group.some(row => !text(row?.identifier) || typeof row.enabled !== 'boolean'))
      fail('PRESET', '提示词顺序缺少标识或启用状态', line);
    for (const row of group) if (!ids.has(row.identifier))
      warnings.add('PRESET_REFERENCE', '提示词顺序存在未解析的引用，需确认', { line, identifier: row.identifier });
  }
  if (!stPromptOrder(preset)?.some(row => row.enabled && row.identifier === 'chatHistory' && ids.has(row.identifier)))
    warnings.add('PRESET_HISTORY', '未启用历史占位，建议作为提示片段导入', { line });
  return { format: simple ? 'prompts' : 'st-preset', label: simple ? '简洁提示词预设' : 'ST 提示词预设',
    itemCount: prompts.length, asset: { preset, options: stPresetOptions(preset) } };
}

export function inspectAsset({ value, line }, warnings, unsupported) {
  if (Array.isArray(value) && value.length)
    return value.some(isRule) ? regex(value, line, unsupported) : preset(value, line, warnings);
  if (object(value)) {
    if (Array.isArray(value.prompts)) return preset(value, line, warnings);
    if ('entries' in value || Object.keys(value).length && Object.values(value).every(row => object(row) && ('content' in row || 'text' in row)))
      return worldbook(value, line);
  }
  fail('FORMAT', '无法识别聊天或外置资产结构', line);
}
