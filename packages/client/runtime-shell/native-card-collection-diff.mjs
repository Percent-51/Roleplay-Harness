import { sameNativeEditingValue } from './native-card-editor-view.mjs';
import { isTraditionalCardRuntime } from './traditional/card-runtime.mjs';

const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const strings = value => Array.isArray(value) && value.every(item => typeof item === 'string');
export const collectionDiffLimit = 40;
export const collectionDiffTextLimit = 320;
const textKeys = (runtimeId, fieldId) => fieldId === 'worldbook' ? runtimeId === 'agent-tavern' ? ['title', 'text'] : ['comment', 'content']
  : !isTraditionalCardRuntime(runtimeId) ? ['scriptName', 'findRegex', 'replaceString']
    : ['name', 'scriptName', 'regex', 'findRegex', 'replacement', 'replaceString'];
const labels = { comment: '条目注释', content: '条目正文', name: '规则名称', scriptName: '规则名称',
  regex: '正则表达式', findRegex: '正则表达式', replacement: '替换内容', replaceString: '替换内容',
  keys: '主关键词', secondary_keys: '副关键词', title: '条目名称', text: '条目正文', keywords: '主关键词' };

/** Exact UTF16 comparison, retaining whole surrogate pairs at highlight boundaries. */
export function collectionStringChange(before, after) {
  let start = 0, tail = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) ++start;
  while (tail < before.length - start && tail < after.length - start
    && before[before.length - tail - 1] === after[after.length - tail - 1]) ++tail;
  const low = value => value >= '\uDC00' && value <= '\uDFFF';
  if (start > 0 && (low(before[start]) || low(after[start]))) --start;
  if (tail > 0 && (low(before[before.length - tail]) || low(after[after.length - tail]))) --tail;
  return { before: { start, end: before.length - tail }, after: { start, end: after.length - tail } };
}

/** Pure original-index summary. Unknown fields remain visible in the unchanged full field diff. */
export function describeNativeCardCollectionDiff({ runtimeId, fieldId, before, after }) {
  if (!(isTraditionalCardRuntime(runtimeId) || ['sillytavern', 'agent-tavern'].includes(runtimeId)) || !['worldbook', 'regex'].includes(fieldId)) return { supported: false };
  const wrapped = runtimeId === 'sillytavern' && fieldId === 'worldbook';
  const rowsOf = field => !field?.present ? [] : wrapped
    ? record(field.value) ? field.value.entries : null : field.value;
  const left = rowsOf(before), right = rowsOf(after);
  if (!Array.isArray(left) || !Array.isArray(right)) return { supported: false };
  const rows = [], notes = new Set(); let total = 0;
  const add = row => { ++total; if (rows.length < collectionDiffLimit) rows.push(row); };
  const known = textKeys(runtimeId, fieldId), keywords = fieldId === 'worldbook'
    ? runtimeId === 'agent-tavern' ? ['keywords'] : ['keys', ...(runtimeId === 'sillytavern' ? ['secondary_keys'] : [])] : [];
  for (let index = 0; index < Math.max(left.length, right.length); ++index) {
    const a = left[index], b = right[index], prefix = `条目 ${index + 1}`;
    if (index >= left.length || index >= right.length) {
      add({ label: prefix, kind: index >= left.length ? 'added' : 'removed', entry: true }); continue;
    }
    if (sameNativeEditingValue(a, b)) continue;
    if (!record(a) || !record(b)) { notes.add(`${prefix} · 原结构变化，请核对完整 JSON。`); continue; }
    for (const key of [...known, ...keywords]) {
      const ap = Object.hasOwn(a, key), bp = Object.hasOwn(b, key);
      if (ap === bp && sameNativeEditingValue(a[key], b[key])) continue;
      const base = `${prefix} · ${labels[key]}（${key}）`;
      if (keywords.includes(key)) {
        if ((ap && !strings(a[key])) || (bp && !strings(b[key]))) { notes.add(`${base} · 类型变化，请核对完整 JSON。`); continue; }
        const av = ap ? a[key] : [], bv = bp ? b[key] : [];
        if (ap !== bp && !av.length && !bv.length) add({ label: base, kind: bp ? 'added' : 'removed', emptyList: true });
        for (let i = 0; i < Math.max(av.length, bv.length); ++i) {
          if (i < av.length && i < bv.length && av[i] === bv[i]) continue;
          add({ label: `${prefix} · ${labels[key]}第 ${i + 1} 项（${key}）`, kind: i >= av.length ? 'added' : i >= bv.length ? 'removed' : 'changed',
            before: i < av.length ? av[i] : null, after: i < bv.length ? bv[i] : null });
        }
      } else if ((!ap || typeof a[key] === 'string') && (!bp || typeof b[key] === 'string')) {
        add({ label: base, kind: !ap ? 'added' : !bp ? 'removed' : 'changed', before: ap ? a[key] : null, after: bp ? b[key] : null });
      } else notes.add(`${base} · 类型变化，请核对完整 JSON。`);
    }
    const unknown = value => Object.fromEntries(Object.entries(value).filter(([key]) => !known.includes(key) && !keywords.includes(key)));
    if (!sameNativeEditingValue(unknown(a), unknown(b))) notes.add(`${prefix} · 其它原字段变化，请核对完整 JSON。`);
  }
  if (wrapped) {
    const wrapper = field => record(field?.value) ? Object.fromEntries(Object.entries(field.value).filter(([key]) => key !== 'entries')) : null;
    if (!sameNativeEditingValue(wrapper(before), wrapper(after))) notes.add('世界书包裹层变化，请核对完整 JSON。');
  }
  if (before?.present !== after?.present) notes.add(after?.present ? '原字段新增；请核对完整 JSON。' : '原字段移除；请核对完整 JSON。');
  const visibleNotes = [...notes].slice(0, collectionDiffLimit - rows.length);
  return { supported: true, rows, total, omitted: Math.max(0, total - rows.length), notes: visibleNotes,
    notesOmitted: notes.size - visibleNotes.length };
}
