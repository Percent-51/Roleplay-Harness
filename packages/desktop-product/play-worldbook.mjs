import { hostError, fields } from './batch1-02-host-support.mjs';
import { isWorldbookEntryExcluded } from '../agent-tavern-runtime/writer-isolation.mjs';

const pageSize = 40;
const scopeKeys = ['workspaceId', 'runtimeId', 'workId', 'sessionId', 'branchId'];
export function validateWorldbookQuery(input) {
  const detail = Object.hasOwn(input ?? {}, 'index');
  fields(input, ['scope', 'cardRevision', ...(detail ? ['index'] : ['query', 'category', 'offset', 'recent'])]);
  fields(input.scope, scopeKeys);
  const invalid = detail ? !Number.isSafeInteger(input.index) || input.index < 0 :
    typeof input.query !== 'string' || !Number.isSafeInteger(input.offset) || input.offset < 0 || input.offset % pageSize !== 0 ||
    (input.category !== undefined && typeof input.category !== 'string') || (input.recent !== undefined && typeof input.recent !== 'boolean');
  if (invalid || ![input.cardRevision, ...scopeKeys.map(key => input.scope[key])].every(value => typeof value === 'string' && value.trim()))
    throw hostError('RPH_02_INPUT', '世界书查阅范围或页码无效');
}

const text = value => typeof value === 'string' ? value : '';
const category = row => text(row.cat);
const content = row => text(row.content ?? row.text);
function visible(row) {
  return row && row.contextRole !== 'actor' && !isWorldbookEntryExcluded(row, 'player') &&
    !isWorldbookEntryExcluded(row.extensions?.rph_at, 'player') &&
    (row.knownBy === undefined || (Array.isArray(row.knownBy) && row.knownBy.includes('player')));
}
function summary(row, index) {
  const name = text(row.name) || text(row.title) || text(row.comment) || `条目 ${index + 1}`;
  return { index, name, title: text(row.title), category: category(row), subtitle: text(row.sub), era: text(row.era),
    enabled: !(row.enabled === false || row.disabled || row.disable) };
}

// The index is relative to the exact bound version, never a title or a
// client-supplied worldbook. Details recheck visibility even for guessed IDs.
export function queryPlayWorldbook(entries, input, referenced) {
  if (input.index !== undefined) {
    const row = entries[input.index];
    if (!visible(row)) throw hostError('PLAY_SCOPE_INVALID', '当前世界书没有此条目');
    return { ...summary(row, input.index), comment: text(row.comment), content: content(row) };
  }
  const needle = input.query.trim().toLowerCase(), categories = new Map(), titles = [], bodies = [];
  const matches = value => text(value).toLowerCase().includes(needle);
  for (let i = 0; i < entries.length; i++) {
    const row = entries[i];
    if (!visible(row) || input.recent && !referenced?.(row, i)) continue;
    const cat = category(row);
    categories.set(cat, (categories.get(cat) ?? 0) + 1);
    if (input.category !== undefined && input.category !== cat) continue;
    if (!needle || [row.name, row.title, row.comment, row.sub, row.era].some(matches)) titles.push(i);
    else if (matches(content(row))) bodies.push(i);
  }
  const total = titles.length + bodies.length;
  const items = [];
  for (let at = input.offset; at < Math.min(total, input.offset + pageSize); at++) {
    const index = at < titles.length ? titles[at] : bodies[at - titles.length];
    const row = entries[index], body = content(row);
    const start = at < titles.length ? 0 : Math.max(0, body.toLowerCase().indexOf(needle) - 18);
    const excerpt = body.slice(start, start + 96).replace(/\s+/g, ' ').trim();
    items.push({ ...summary(row, index), excerpt: (start ? '…' : '') + excerpt + (body.length > start + 96 ? '…' : '') });
  }
  return { items, total, pageSize, ...(input.recent && { recorded: Boolean(referenced) }),
    categories: [...categories].map(([name, count]) => ({ name, count })) };
}
