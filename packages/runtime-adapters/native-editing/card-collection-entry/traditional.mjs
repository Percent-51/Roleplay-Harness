import { createStCardWorldInfo, createStCardRegex } from './st-original.mjs';
const fail = (code, message) => Object.assign(new TypeError(message), { code });
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
/** 0.2 traditional-card draft constructor; no legacy platform dependency or storage. */
export function createCardCollectionEntry({ runtimeId, fieldId, existingValue } = {}) {
  if (runtimeId !== 'sillytavern') throw fail('NATIVE_CARD_ENTRY_RUNTIME', '传统角色卡请在酒馆工坊编辑');
  if (!['worldbook', 'regex'].includes(fieldId)) throw fail('NATIVE_CARD_ENTRY_FIELD', '仅支持 worldbook/regex 字段');
  const wrapped = fieldId === 'worldbook';
  if (existingValue !== undefined && (wrapped ? !record(existingValue) || !Array.isArray(existingValue.entries) : !Array.isArray(existingValue)))
    throw fail('NATIVE_CARD_ENTRY_SHAPE', '原卡集合结构不正确，请保留原输入');
  const rows = (wrapped ? existingValue?.entries : existingValue) ?? [];
  if (rows.some(row => !record(row))) throw fail('NATIVE_CARD_ENTRY_SHAPE', '原卡条目须为对象');
  return wrapped ? createStCardWorldInfo(rows) : createStCardRegex();
}
