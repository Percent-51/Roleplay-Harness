// One field draft, not a separate collection store or persistence owner.
import { createCardCollectionEntry } from '../../runtime-adapters/native-editing/card-collection-entry/index.mjs';
import { describeCardEntryRules, applyCardEntryRule } from './native-card-entry-rules.mjs';
import { isTraditionalCardRuntime } from './traditional/card-runtime.mjs';
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const fail = message => Object.assign(new Error(message), { code: 'NATIVE_CARD_COLLECTION_DRAFT' });
const textField = (entry, key, label) => Object.hasOwn(entry, key) && typeof entry[key] === 'string'
  ? [{ key, label, value: entry[key] }] : [];
const isKeywords = value => Array.isArray(value) && Array.from(value).every(item => typeof item === 'string');
const keywordField = (entry, key, label) => Object.hasOwn(entry, key) && isKeywords(entry[key])
  ? [{ key, label, value: entry[key] }] : [];

function entryKeywords(runtimeId, fieldId, entry) {
  if (fieldId !== 'worldbook' || !isRecord(entry)) return [];
  if (runtimeId === 'agent-tavern') return keywordField(entry, 'keywords', '主关键词');
  return [...keywordField(entry, 'keys', '主关键词'),
    ...(runtimeId === 'sillytavern' ? keywordField(entry, 'secondary_keys', '副关键词') : [])];
}

function entryFields(runtimeId, fieldId, entry) {
  if (!isRecord(entry)) return [];
  if (runtimeId === 'agent-tavern' && fieldId === 'worldbook') return [...textField(entry, 'title', '条目名称'), ...textField(entry, 'text', '条目正文')];
  if (fieldId === 'worldbook') return [
    ...textField(entry, 'comment', '条目注释'), ...textField(entry, 'content', '条目正文'),
  ];
  if (runtimeId === 'sillytavern' || runtimeId === 'agent-tavern') return [
    ...textField(entry, 'scriptName', '规则名称'), ...textField(entry, 'findRegex', '正则表达式'),
    ...textField(entry, 'replaceString', '替换内容'),
  ];
  return [
    ...textField(entry, 'name', '规则名称'), ...textField(entry, 'scriptName', '兼容规则名称'),
    ...textField(entry, 'regex', '正则表达式'), ...textField(entry, 'findRegex', '兼容正则表达式'),
    ...textField(entry, 'replacement', '替换内容'), ...textField(entry, 'replaceString', '兼容替换内容'),
  ];
}

export function describeNativeCardCollection({ runtimeId, fieldId, text }) {
  if (!(isTraditionalCardRuntime(runtimeId) || ['sillytavern', 'agent-tavern'].includes(runtimeId)) || !['worldbook', 'regex'].includes(fieldId)) {
    return { supported: false, reason: 'unsupported' };
  }
  let value;
  try { value = JSON.parse(text); }
  catch { return { supported: false, reason: 'invalid-json' }; }
  const wrapped = runtimeId === 'sillytavern' && fieldId === 'worldbook';
  if (wrapped && !isRecord(value)) return { supported: false, reason: 'unknown-shape' };
  const entries = wrapped && isRecord(value) ? value.entries : value;
  if (!Array.isArray(entries)) return { supported: false, reason: 'unknown-shape' };
  return { supported: true, value, entries, wrapped, rows: entries.map((entry, index) => ({
    index, editable: isRecord(entry), fields: entryFields(runtimeId, fieldId, entry),
    keywords: entryKeywords(runtimeId, fieldId, entry),
    rules: describeCardEntryRules({ runtimeId, fieldId, entry }),
    label: isRecord(entry) ? (fieldId === 'worldbook' ? runtimeId === 'agent-tavern' ? entry.title : entry.comment
      : runtimeId !== 'rph' ? entry.scriptName : entry.name || entry.scriptName) : null,
    reading: runtimeId === 'rph' && fieldId === 'regex' && isRecord(entry) ? {
      name: entry.name ? 'name' : 'scriptName', pattern: entry.regex ? 'regex' : 'findRegex',
      replacement: Object.hasOwn(entry, 'replacement') ? 'replacement' : 'replaceString',
    } : null,
  })) };
}

/** Reparse the exact current text; replace one known string or explicit keyword string[] only. */
export function editNativeCardCollection({ runtimeId, fieldId, text, index, key, value }) {
  const parsed = describeNativeCardCollection({ runtimeId, fieldId, text });
  if (!parsed.supported || !Number.isSafeInteger(index) || index < 0 || index >= parsed.rows.length
    || !(typeof value === 'string' && parsed.rows[index].fields.some(field => field.key === key)
      || isKeywords(value) && parsed.rows[index].keywords.some(field => field.key === key))) {
    throw fail('当前条目或字段不能按原结构编辑，请使用完整 JSON 核对。');
  }
  parsed.entries[index][key] = value;
  return JSON.stringify(parsed.value, null, 2);
}

/** Remove only the explicitly selected draft entry, not any native/global record. */
export function removeNativeCardCollectionEntry({ runtimeId, fieldId, text, index }) {
  const parsed = describeNativeCardCollection({ runtimeId, fieldId, text });
  if (!parsed.supported || !Number.isSafeInteger(index) || index < 0 || index >= parsed.entries.length) {
    throw fail('当前条目已变化，不能移除旧选择；请核对当前字段草稿。');
  }
  parsed.entries.splice(index, 1);
  return JSON.stringify(parsed.value, null, 2);
}

/** Use the frozen native constructor only for the new row; never normalize old rows. */
export function addNativeCardCollectionEntry({ runtimeId, fieldId, text, present }) {
  const value = present ? JSON.parse(text) : undefined;
  let row;
  if (runtimeId === 'agent-tavern') {
    if (value !== undefined && !Array.isArray(value)) throw fail('作品条目必须为数组。');
    if (fieldId === 'regex') row = createCardCollectionEntry({ runtimeId: 'sillytavern', fieldId, existingValue: value });
    else {
      const original = createCardCollectionEntry({ runtimeId: 'sillytavern', fieldId, existingValue: { entries: (value ?? []).map((entry, index) => ({ ...entry, id: index })) } });
      let index = original.id; while ((value ?? []).some(entry => entry.id === `lore-${index}`)) ++index;
      row = { id: `lore-${index}`, title: '新世界书条目', text: original.content, keywords: original.keys, knownBy: ['player'], constant: original.constant, enabled: original.enabled };
    }
  } else row = createCardCollectionEntry({ runtimeId, fieldId, existingValue: value });
  const wrapped = runtimeId === 'sillytavern' && fieldId === 'worldbook';
  const entries = wrapped ? value?.entries ?? [] : value ?? [];
  const next = wrapped ? { ...value, entries: [...entries, row] } : [...entries, row];
  return { text: JSON.stringify(next, null, 2), index: entries.length };
}

export function editNativeCardCollectionRule({ runtimeId, fieldId, text, index, key, value }) {
  const parsed = describeNativeCardCollection({ runtimeId, fieldId, text });
  if (!parsed.supported || !Number.isSafeInteger(index) || index < 0 || index >= parsed.entries.length)
    throw fail('当前条目已变化，不能修改旧规则。');
  applyCardEntryRule({ runtimeId, fieldId, entry: parsed.entries[index], key, value });
  return JSON.stringify(parsed.value, null, 2);
}

/** Swap one ST card regex entry with its immediate neighbour in the exact field draft. */
export function moveNativeCardCollectionEntry({ runtimeId, fieldId, text, index, delta }) {
  const parsed = describeNativeCardCollection({ runtimeId, fieldId, text });
  if (runtimeId !== 'sillytavern' || fieldId !== 'regex' || !parsed.supported
    || !Number.isSafeInteger(index) || index < 0 || index >= parsed.entries.length
    || ![-1, 1].includes(delta) || index + delta < 0 || index + delta >= parsed.entries.length) {
    throw fail('当前正则条目不能按此方向移动，请核对当前字段草稿。');
  }
  const nextIndex = index + delta;
  [parsed.entries[index], parsed.entries[nextIndex]] = [parsed.entries[nextIndex], parsed.entries[index]];
  return { text: JSON.stringify(parsed.value, null, 2), index: nextIndex };
}
