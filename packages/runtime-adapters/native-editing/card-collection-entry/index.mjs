import { createStCardWorldInfo, createStCardRegex } from './st-original.mjs';

const fail = (code, message) => Object.assign(new TypeError(message), { code });
const isRow = value => value !== null && typeof value === 'object' && !Array.isArray(value);

/** Pure draft constructor. It neither grants permissions nor reads/writes native storage. */
export function createCardCollectionEntry({ runtimeId, fieldId, existingValue } = {}) {
  if (!['rph', 'sillytavern'].includes(runtimeId)) throw fail('NATIVE_CARD_ENTRY_RUNTIME', '仅支持 rph/sillytavern 原卡');
  if (!['worldbook', 'regex'].includes(fieldId)) throw fail('NATIVE_CARD_ENTRY_FIELD', '仅支持原卡 worldbook/regex 字段');
  let rows;
  if (runtimeId === 'sillytavern' && fieldId === 'worldbook') {
    if (existingValue !== undefined && (!isRow(existingValue) || !Array.isArray(existingValue.entries))) {
      throw fail('NATIVE_CARD_ENTRY_SHAPE', 'ST 原卡 worldbook 须为含 entries 数组的 character_book');
    }
    rows = existingValue?.entries ?? [];
  } else {
    if (existingValue !== undefined && !Array.isArray(existingValue)) throw fail('NATIVE_CARD_ENTRY_SHAPE', '原卡集合须为数组');
    rows = existingValue ?? [];
  }
  for (const row of rows) if (!isRow(row)) throw fail('NATIVE_CARD_ENTRY_SHAPE', '原卡条目须为对象');
  // Empty serialized drafts only. No native editor, normalizer or generated legacy code.
  if (runtimeId === 'rph') {
    const defaults = { scope: 'character', enabled: true };
    if (fieldId === 'regex') return { ...defaults, name: 'New Script', regex: '', flags: 'g', replacement: '',
      placement: [1, 2], markdownOnly: false, promptOnly: false, runOnEdit: false, minDepth: null, maxDepth: null };
    return { ...defaults, comment: '', content: '', keys: [], constant: false, useRegex: false,
      position: 'global_note', order: 100, depth: 4, scanDepth: 2, useProbability: true, probability: 100 };
  }
  return fieldId === 'worldbook' ? createStCardWorldInfo(rows) : createStCardRegex();
}
