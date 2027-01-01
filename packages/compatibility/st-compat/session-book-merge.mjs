import { isDeepStrictEqual as equal } from 'node:util';
import { stError } from '../st-shell-semantics.mjs';

function indexEntries(entries, identities) {
  const rows = new Map();
  for (const row of entries) {
    const id = row?.uid ?? row?.id;
    if (row?.uid != null && row.id != null && row.uid !== row.id) return;
    if (!(Number.isSafeInteger(id) && id >= 0 || typeof id === 'string' && id.trim() && !id.startsWith('global:'))) return;
    if (rows.has(id) || identities.has(String(id)) && identities.get(String(id)) !== id) return;
    identities.set(String(id), id);
    rows.set(id, row);
  }
  return rows;
}

// Constrain adjacent entries instead of sorting by a guessed array index. Only
// the unchanged side's original ordering yields to a unilateral reorder.
function mergeOrder(base, local, incoming, kept) {
  const shared = id => base.has(id) && local.has(id) && incoming.has(id);
  const original = [...base.keys()].filter(shared);
  const here = [...local.keys()].filter(shared), next = [...incoming.keys()].filter(shared);
  const movedHere = !equal(here, original), movedNext = !equal(next, original);
  if (movedHere && movedNext && !equal(here, next)) return;

  const edges = new Map(), degree = new Map();
  for (const id of kept.keys()) {
    edges.set(id, []);
    degree.set(id, 0);
  }
  function constrain(rows, yieldOrder) {
    let previous;
    for (const id of rows.keys()) {
      if (!kept.has(id)) continue;
      if (previous !== undefined && !(yieldOrder && shared(previous) && shared(id))) {
        edges.get(previous).push(id);
        degree.set(id, degree.get(id) + 1);
      }
      previous = id;
    }
  }
  constrain(incoming, movedHere && !movedNext);
  constrain(local, movedNext && !movedHere);
  const primary = [], secondary = [], order = [];
  const enqueue = id => (incoming.has(id) ? primary : secondary).push(id);
  for (const [id, count] of degree) if (!count) enqueue(id);
  while (primary.length || secondary.length) {
    const id = primary.length ? primary.pop() : secondary.pop();
    order.push(id);
    for (const after of edges.get(id)) {
      degree.set(after, degree.get(after) - 1);
      if (!degree.get(after)) enqueue(after);
    }
  }
  if (order.length === kept.size) return order;
}

export function mergeSessionBooks({ base, local, incoming, choices = {} }) {
  if (![base, local, incoming].every(book => Array.isArray(book?.entries)))
    throw stError('ST_WORLDBOOK_INPUT', '请提供底本、本档和新版世界书');
  const invalid = () => { throw stError('ST_WORLDBOOK_CHOICE', '世界书冲突选择无效，请重新预览'); };
  if (!choices || typeof choices !== 'object' || ![Object.prototype, null].includes(Object.getPrototypeOf(choices))) invalid();
  const remaining = new Set(Reflect.ownKeys(choices));
  const conflicts = [];
  function choose(conflict) {
    if (!remaining.delete(conflict.id)) {
      conflicts.push(conflict);
      return conflict.local;
    }
    const side = choices[conflict.id];
    if (side !== 'local' && side !== 'incoming') invalid();
    return conflict[side];
  }
  function finish(entries) {
    if (remaining.size) invalid();
    return { book: { ...incoming, entries }, conflicts };
  }
  const whole = kind => finish(choose({ id: 'book:' + kind, kind,
    base: base.entries, local: local.entries, incoming: incoming.entries }));
  if (equal(local.entries, base.entries) || equal(local.entries, incoming.entries)) return finish(incoming.entries);
  if (equal(incoming.entries, base.entries)) return finish(local.entries);

  const identities = new Map();
  const [before, here, next] = [base, local, incoming].map(book => indexEntries(book.entries, identities));
  if (!before || !here || !next) return whole('identity');
  const kept = new Map(), disputed = new Map();
  for (const entryId of identities.values()) {
    const original = before.get(entryId) ?? null, left = here.get(entryId) ?? null, right = next.get(entryId) ?? null;
    if (equal(left, original) || equal(left, right)) {
      if (right) kept.set(entryId, right);
    } else if (equal(right, original)) {
      if (left) kept.set(entryId, left);
    } else {
      // Resolve order before choices so a delete decision cannot change the conflict IDs.
      kept.set(entryId, left ?? right);
      disputed.set(entryId, { id: 'entry:' + JSON.stringify(entryId), kind: 'entry', entryId,
        base: original, local: left, incoming: right });
    }
  }
  const order = mergeOrder(before, here, next, kept);
  if (!order) return whole('order');
  const entries = [];
  for (const id of order) {
    const entry = disputed.has(id) ? choose(disputed.get(id)) : kept.get(id);
    if (entry) entries.push(entry);
  }
  return finish(entries);
}
