import { originalCardBodyPath } from '../../runtime-adapters/native-editing/original-workshop-draft.mjs';
import { createCardCollectionEntry } from '../../runtime-adapters/native-editing/card-collection-entry/traditional.mjs';
import { selectWorkshopWorldbook } from '../../compatibility/workshop-semantics.mjs';

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const read = (value, path) => path.reduce((node, key) => node?.[key], value);
const boolean = (value, fallback) => value == null ? fallback : typeof value === 'string' && /^(true|false)$/i.test(value)
  ? value.toLowerCase() === 'true' : !!value;
const field = (entry, names, fallback) => {
  for (const key of names) {
    if (entry.extensions?.[key] != null) return { path: ['extensions', key], value: entry.extensions[key] };
    if (entry[key] != null) return { path: [key], value: entry[key] };
  }
  return { path: [names[0]], value: fallback };
};
export const worldbookPositions = [
  ['system_top', '系统顶部'], ['global_note', '全局注释'], ['before_char', '角色设定前'], ['after_char', '角色设定后'],
  ['at_depth', '按消息深度插入'], ['user_top', '最近用户消息顶部'], ['assistant_top', '最近助手消息顶部'],
];
export const stWorldbookPositions = [[0, '角色设定前'], [1, '角色设定后'], [2, '作者注释前'], [3, '作者注释后'],
  [4, '按消息深度插入'], [5, '示例消息前 · 仅原生'], [6, '示例消息后 · 仅原生'], [7, '指定出口 · 仅原生']];
const stPositions = ['before_char', 'after_char', 'global_note', 'global_note', 'at_depth'];
const aliases = { before_character: 'before_char', after_character: 'after_char', character_top: 'before_char', character_bottom: 'after_char',
  before_examples: 'before_char', after_examples: 'after_char', example_top: 'before_char', example_bottom: 'after_char',
  an_top: 'global_note', author_note: 'global_note', an_bottom: 'global_note' };
export function worldbookPosition(value) {
  const normalized = typeof value === 'number' ? stPositions[value] : typeof value === 'string' ? value.toLowerCase().replaceAll(' ', '_') : 'at_depth';
  return aliases[normalized] ?? normalized;
}

/** List every existing container, including unequal aliases, without rebuilding the card. */
export function describeOriginalWorldbooks(card) {
  const base = originalCardBodyPath(card), paths = [];
  for (const prefix of [base, []]) for (const name of ['character_book', 'worldbook', 'world_book', 'lorebook', 'worldInfo']) {
    const path = [...prefix, name];
    if (read(card, path) !== undefined && !paths.some(other => JSON.stringify(other) === JSON.stringify(path))) paths.push(path);
  }
  if (!paths.length) paths.push([...base, 'character_book']);
  return paths.map(path => {
    const value = read(card, path), entries = Array.isArray(value) ? value : value === undefined ? [] : value?.entries;
    return { path, value, entries, wrapped: !Array.isArray(value), error: !Array.isArray(entries) ? '原世界书不是条目数组，无法逐条编辑。' :
      entries.some(entry => !object(entry)) ? '原世界书含非对象条目，需在完整原卡中核对。' : null };
  });
}

export function describeWorldbookEntry(entry, index) {
  const keys = field(entry, ['keys', 'key'], []), secondary = field(entry, ['secondary_keys', 'keysecondary', 'secondaryKeywords'], []);
  const position = field(entry, ['position'], 'at_depth'), depth = field(entry, ['depth'], 4);
  const enabled = field(entry, ['enabled'], true), disabled = field(entry, ['disable', 'disabled'], false);
  const constant = field(entry, ['constant'], false), title = field(entry, ['comment', 'title', 'name'], '');
  return { index, title: String(title.value || `未命名条目 ${index + 1}`), fields: {
    title, content: field(entry, ['content'], ''), keys, secondary, position, depth, enabled, disabled, constant,
  }, enabled: boolean(enabled.value, true) && !boolean(disabled.value, false), constant: boolean(constant.value, false),
  position: worldbookPosition(position.value), depth: depth.value };
}

/** Apply only the requested row property, retaining every other raw field. */
export function changeOriginalWorldbook(draft, { path, index, key, value, action = 'edit' }) {
  const card = draft.snapshot().card, book = describeOriginalWorldbooks(card).find(row => JSON.stringify(row.path) === JSON.stringify(path));
  if (!book || book.error) throw new Error(book?.error ?? '世界书容器已变化，请重新打开当前条目。');
  const entries = structuredClone(book.entries);
  if (action === 'add') {
    const row = createCardCollectionEntry({ runtimeId: 'sillytavern', fieldId: 'worldbook', existingValue: { entries } });
    row.comment = '新世界书条目';
    entries.push(row);
  } else {
    if (!entries[index]) throw new Error('当前条目已移除。');
    if (action === 'remove') entries.splice(index, 1);
    else {
      const description = describeWorldbookEntry(entries[index], index);
      const write = (target, next) => {
        let holder = entries[index];
        for (const segment of target.slice(0, -1)) holder = holder[segment] ??= {};
        holder[target.at(-1)] = next;
      };
      if (key === 'enabled') {
        write(description.fields.enabled.path, value);
        if (read(entries[index], description.fields.disabled.path) !== undefined) write(description.fields.disabled.path, !value);
      }
      else {
        const property = description.fields[key];
        if (!property) throw new Error('世界书字段不在当前编辑范围。');
        // Native ST positions are numeric; keep that wire meaning for representable positions.
        const position = key === 'position' && typeof property.value === 'number' && stPositions.includes(value) ? stPositions.indexOf(value) : value;
        write(property.path, position);
      }
    }
  }
  const updated = book.wrapped ? { ...book.value, entries } : entries;
  let snapshot;
  for (const mirror of describeOriginalWorldbooks(card)) if (JSON.stringify(mirror.value) === JSON.stringify(book.value))
    snapshot = draft.replaceSection({ path: mirror.path, value: updated });
  return snapshot;
}

/** The actual three-trigger selector owns matching; this adapter supplies one input and a replayable seed. */
export function previewOriginalWorldbook(book, text) {
  if (book.error) return { entries: [], trace: [], error: book.error };
  const result = selectWorkshopWorldbook({ book: { entries: book.entries }, history: [{ role: 'user', content: text }],
    settings: { scanDepth: 2, maxDepth: 0 }, selection: { seed: 'worldbook-author-self-check' } });
  return { ...result, probabilistic: Boolean(result.replay) };
}
