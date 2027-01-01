import { isDeepStrictEqual } from 'node:util';
import { hostError } from './batch1-02-host-support.mjs';
import { parseSourcePath } from './card-inspection-model.mjs';
import { describeOriginalWorldbooks } from './workshop-card-source-model.mjs';
import { compileDisplayTemplate } from '../compatibility/play-display-regex.mjs';

const identityKeys = ['id', 'uid', 'sourceId'];
const entriesOf = book => Array.isArray(book) ? book : book?.entries;
const headerOf = ({ entries, ...header }) => header;

// Match normalizePack: only native rows without IDs get positional keys.
// An author's sourceId is not the key used to join the two AT books.
export function atWorldbookIdCounts(rows, native = false) {
  const counts = new Map();
  if (!Array.isArray(rows)) return counts;
  for (const [index, row] of rows.entries()) {
    const id = native && row?.id === undefined ? 'native-' + index : row?.id;
    if (id !== undefined) counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return counts;
}

/** 已有作品：整本替换要按实际行判断，摘要和净增数不能证明只追加。 */
export function worldbookEditNeedsReview(beforeBook, changes) {
  const change = changes.find(row => row.id === 'worldbook');
  const prior = entriesOf(beforeBook);
  if (!change || !prior) return false;
  const afterBook = change.value, next = entriesOf(afterBook);
  if (!next || Array.isArray(beforeBook) !== Array.isArray(afterBook) || Array.isArray(prior) !== Array.isArray(next)) return true;
  const keys = Array.isArray(prior) ? null : Object.keys(prior);
  const afterKeys = keys && Object.keys(next);
  const count = keys ? keys.length : prior.length;
  const afterCount = keys ? afterKeys.length : next.length;
  if (afterCount < count) return true;
  const growing = afterCount > count;
  if (growing && !Array.isArray(beforeBook) && !isDeepStrictEqual(headerOf(beforeBook), headerOf(afterBook))) return true;
  for (let i = 0; i < count; i++) {
    if (keys && keys[i] !== afterKeys[i]) return true;
    const slot = keys ? keys[i] : i;
    const old = prior[slot], row = next[slot];
    if (growing ? !isDeepStrictEqual(old, row) : identityKeys.some(key => old?.[key] !== row?.[key])) return true;
  }
  return false;
}

// An equal-length replacement can be many leaf changes. Reviewing the ID
// separately from the body would temporarily attach text to the wrong entry.
function bookStructureGroup(diff, changes) {
  const items = diff.filter(item => item.path[0] === 'worldbook');
  if (items.length < 2) return;
  const native = Array.isArray(changes.find(row => row.id === 'worldbook')?.value);
  const slot = native ? 1 : 2;
  if (items.some(({ path }) => (native || path[1] === 'entries') &&
    (path.length <= slot + 1 || path.length === slot + 2 && identityKeys.includes(path[slot + 1])))) return items;
}

const isHudDifference = path => path[0] === 'ui' && path[1] === 'hud' && path[2] === 'differences';

/** 分类以实际字段为准，关键词数组是一个修改，条目对象则逐属性核对。 */
export function workshopEditDiff(before, changes) {
  const diff = [];
  const compare = (path, old, next) => {
    if (isDeepStrictEqual(old, next)) return;
    const objects = old && next && typeof old === 'object' && typeof next === 'object';
    const arrays = Array.isArray(old) || Array.isArray(next);
    const comparable = objects && (!arrays || Array.isArray(old) && Array.isArray(next)
      && old.length === next.length && old.every(row => row && typeof row === 'object')
      && next.every(row => row && typeof row === 'object'));
    // The label, operands and sign describe one number. A partial swap can
    // leave a valid panel displaying the opposite of what its label says.
    if (comparable && !(path.length === 4 && isHudDifference(path))) {
      for (const key of new Set([...Object.keys(old), ...Object.keys(next)])) compare([...path, key], old[key], next[key]);
    } else diff.push({ path, ...(old === undefined ? {} : { before: structuredClone(old) }),
      ...(next === undefined ? {} : { after: structuredClone(next) }), structural: path[0] !== 'creator_notes' || next === undefined });
  };
  for (const change of changes) compare([change.id], before[change.id], change.delete ? undefined : change.value);
  return diff;
}

// AT only projects the linked chapter for the host's comparison. Its outline
// is visible in the receipt but never becomes a second model-writable field.
const outlinePath = ['chapters', '0', 'outline'];
function pairedOutline(diff) {
  const scene = diff.find(item => item.path[0] === 'scenario');
  return scene && diff.find(item => isDeepStrictEqual(item.path, outlinePath) &&
    item.before === scene.before && item.after === scene.after);
}
export function workshopAtEditDiff(fields, changes) {
  // Older whole-book clients never sent the compatibility group. Absence is
  // not a deletion; the author must explicitly submit an empty string.
  const diff = workshopEditDiff(fields, changes.map(change => {
    if (change.id !== 'worldbook' || !Array.isArray(change.value) || !Array.isArray(fields.worldbook)) return change;
    const groups = new Map(fields.worldbook.filter(row => Object.hasOwn(row, 'group')).map(row => [row.id, row.group]));
    if (!groups.size) return change;
    return { ...change, value: change.value.map(row => groups.has(row.id) && !Object.hasOwn(row, 'group')
      ? { ...row, group: groups.get(row.id) } : row) };
  }));
  const scene = diff.find(item => item.path[0] === 'scenario');
  if (scene && fields.chapters) diff.push({ ...scene, path: [...outlinePath] });
  return diff;
}

/** ST 条目在 entries 下，AT 直接编辑原生数组。无 ID 的条目按技术检查使用的遍历序号定位。 */
export function worldbookEditTargets(book) {
  const native = Array.isArray(book), entries = native ? book : book?.entries;
  const idBySlot = new Map(Object.entries(entries ?? {}).map(([slot, entry], index) => [slot, entry.id ?? index]));
  return ([field, key, index]) => {
    if (field !== 'worldbook') return;
    const slot = native ? key : key === 'entries' ? index : undefined;
    if (idBySlot.has(slot)) return { slot, id: idBySlot.get(slot) };
  };
}

// Keep the identity of a binding, not its position or the surrounding markup.
// A list entry and a template reference to the same field can change separately.
function panelBindings(value, kind, attribute) {
  const bindings = new Map();
  if (value === undefined) return bindings;
  const surfaces = kind === undefined ? Object.values(value) : [attribute ? { [attribute]: value } : value];
  for (const surface of surfaces) {
    for (const name of surface.fields ?? []) bindings.set('field:' + name, name);
    if (surface.html) for (const { path } of compileDisplayTemplate({ html: surface.html }).bindings)
      bindings.set('html:' + path.join('.'), path[0]);
  }
  return bindings;
}

function approvalLinks() {
  const linked = new Map();
  function join(a, b) {
    if (!a || !b || a === b) return;
    let left = linked.get(a) ?? new Set([a]), right = linked.get(b) ?? new Set([b]);
    if (left === right) return;
    if (left.size < right.size) [left, right] = [right, left];
    for (const item of right) { left.add(item); linked.set(item, left); }
    linked.set(a, left);
    linked.set(b, left);
  }
  return { join, linked };
}

function linkDifferenceTypes(types, rows, join) {
  if (types.size && Array.isArray(rows)) {
    for (const row of rows) join(types.get(row?.left), types.get(row?.right));
  }
}

// A saved HUD can introduce a new dependency between previously independent
// groups. Link whole decisions, never pull a type out of its existing group.
export function dependentTypeGroups(groups, differences) {
  const types = new Map(), { join, linked } = approvalLinks();
  for (const group of groups) for (const { path } of group.delta) {
    if (path[0] === 'stateSchema' && path[2] === 'type') types.set(path[1], group);
  }
  linkDifferenceTypes(types, differences, join);
  return linked;
}

// A rule can only be checked as a whole (e.g. initial and min). A changed
// display binding must be approved with the declaration it adds or removes.
function stateApprovalGroups(diff, priorHud) {
  const rules = new Map(), types = new Map(), { join, linked } = approvalLinks();
  let hudFields;
  for (const item of diff) {
    const [field, key, attribute] = item.path;
    if (field === 'ui' && key === 'hud' && attribute === 'fields') hudFields = item;
    if (field !== 'stateSchema' || key === undefined) continue;
    if (rules.has(key)) join(item, rules.get(key));
    else rules.set(key, item);
    if (attribute === undefined || attribute === 'type') types.set(key, item);
  }
  // Even without a UI edit, neither end of an existing pair can change
  // numeric type on its own. Do not bind an unrelated initial value to it.
  linkDifferenceTypes(types, priorHud?.differences, join);
  const prior = new Set(hudFields?.before), next = new Set(hudFields?.after);
  for (const item of diff) {
    const [field, kind, attribute] = item.path;
    if (field !== 'ui' || kind === 'author_templates') continue;
    if (isHudDifference(item.path)) {
      for (const row of [item.before, item.after].flat()) {
        if (!row) continue;
        for (const key of [row.left, row.right]) {
          if (prior.has(key) !== next.has(key)) join(item, hudFields);
          join(item, types.get(key));
        }
      }
    } else if (rules.size) {
      const before = panelBindings(item.before, kind, attribute);
      const after = panelBindings(item.after, kind, attribute);
      for (const [id, key] of before) if (!after.has(id)) join(item, rules.get(key));
      for (const [id, key] of after) if (!before.has(id)) join(item, rules.get(key));
    }
  }
  // Rebuild in diff order, which is also the order used on cold restore.
  const groups = new Map(), bindings = new Map();
  for (const item of diff) {
    const members = linked.get(item);
    if (!members) continue;
    if (!groups.has(members)) groups.set(members, []);
    const group = groups.get(members);
    group.push(item);
    bindings.set(item, group);
  }
  return bindings;
}

export const stWorldbookTitle = entry => String(entry?.comment ?? entry?.name ?? '').trim();
const isStTitle = path => path.length === 4 && path[0] === 'worldbook' && path[1] === 'entries' &&
  (path[3] === 'comment' || path[3] === 'name');

// Moving a title between rows is one choice. Approving only the receiving
// row would create a collision that was absent in the checked candidate.
function titleTransfers(diff, entries) {
  const previous = new Map(), groups = new Map();
  if (!Array.isArray(entries)) return groups;
  for (const { path, before } of diff) {
    if (!isStTitle(path)) continue;
    const slot = path[2];
    if (!previous.has(slot)) previous.set(slot, { comment: entries[slot].comment, name: entries[slot].name });
    previous.get(slot)[path[3]] = before;
  }
  const claims = new Map();
  for (const [slot, prior] of previous) {
    const title = stWorldbookTitle(entries[slot]);
    if (title && title !== stWorldbookTitle(prior)) claims.set(title, slot);
  }
  for (const [slot, prior] of previous) {
    const title = stWorldbookTitle(prior), recipient = claims.get(title);
    if (recipient === undefined || title === stWorldbookTitle(entries[slot])) continue;
    // Join chains and swaps, keeping independent renames separate.
    let a = groups.get(slot) ?? new Set([slot]), b = groups.get(recipient) ?? new Set([recipient]);
    if (a === b) continue;
    if (a.size < b.size) [a, b] = [b, a];
    for (const member of b) { a.add(member); groups.set(member, a); }
    groups.set(slot, a);
    groups.set(recipient, a);
  }
  return groups;
}

/** 触发用例检查的是整条设定；同一条目的差额一次批准，界面仍逐行展示。 */
export function workshopApprovalGroups(diff, changes, checkedEntryIds, priorHud) {
  const outline = pairedOutline(diff);
  const state = stateApprovalGroups(diff, priorHud);
  const book = bookStructureGroup(diff, changes);
  const candidate = changes.find(change => change.id === 'worldbook')?.value;
  const transfers = titleTransfers(diff, book ? undefined : candidate?.entries);
  if (!checkedEntryIds?.size && !outline && !state.size && !book && !transfers.size) return diff.map(item => [item]);
  const targetOf = checkedEntryIds?.size && worldbookEditTargets(candidate);
  const groups = [], bySlot = new Map();
  for (const item of diff) {
    if (item === outline) continue;
    if (book && item.path[0] === 'worldbook') {
      if (book[0] === item) groups.push(book);
      continue;
    }
    const linked = state.get(item);
    if (linked) {
      if (linked[0] === item) groups.push(linked);
      continue;
    }
    if (outline && item.path[0] === 'scenario') {
      groups.push([item, outline]);
      continue;
    }
    const target = targetOf ? targetOf(item.path) : undefined;
    const checked = target && checkedEntryIds.has(target.id);
    const transfer = (checked || isStTitle(item.path)) && transfers.get(item.path[2]);
    if (!checked && !transfer) {
      groups.push([item]);
      continue;
    }
    const slot = transfer || target.slot;
    if (!bySlot.has(slot)) {
      const group = [];
      groups.push(group); bySlot.set(slot, group);
    }
    bySlot.get(slot).push(item);
  }
  return groups;
}

function uniqueEntryId(rows, entry) {
  const id = entry.id ?? entry.uid;
  return id != null && Object.values(rows).filter(row => (row?.id ?? row?.uid) === id).length === 1;
}

/** 叶子值相同不能证明数组槽位仍指向提案中的对象。内容块还要核对投影前的原路径。 */
export function bindWorkshopEditTargets(card, blockSource) {
  let continuousRevision = card.revision;
  let blockBooks;
  return {
    assertCurrent(current, currentBlockSource, diff) {
      for (const { path } of diff) {
        if (path[0] === 'scenario' && !isDeepStrictEqual(card.fields.chapters, current.fields.chapters))
          throw hostError('AGENT_DRAFT_CHANGED', '场景与幕大纲的关联已变化，请重新提案');
        const block = path[0].startsWith('block:');
        const keys = block ? [...parseSourcePath(path[0].slice(6)).path, ...path.slice(1)] : path;
        let prior = block ? blockSource : card.fields, actual = block ? currentBlockSource : current.fields;
        for (const [index, key] of keys.entries()) {
          const beforeRows = prior, currentRows = actual;
          const slot = Array.isArray(beforeRows) || keys[index - 1] === 'entries';
          prior = prior?.[key]; actual = actual?.[key];
          if (!slot || !prior || typeof prior !== 'object') continue;
          // 原稿或现稿重号时，外部写入后核对整行；同批连续批准自己的其他字段不视为替换。
          if (block && !blockBooks) blockBooks = new Set(describeOriginalWorldbooks(blockSource).map(book => book.entries));
          const book = block ? blockBooks.has(beforeRows) : beforeRows === entriesOf(card.fields.worldbook);
          const sameIdentity = book ? identityKeys.every(k => actual?.[k] === prior[k])
            : actual?.id === prior.id && actual?.uid === prior.uid;
          const same = actual && sameIdentity &&
            (continuousRevision === current.revision || isDeepStrictEqual(prior, actual) ||
              uniqueEntryId(beforeRows, prior) && uniqueEntryId(currentRows, actual));
          if (!same) throw hostError('AGENT_DRAFT_CHANGED', '待确认的条目已移位或被替换，请重新读取并提案');
        }
      }
    },
    saved(from, to) { if (continuousRevision === from) continuousRevision = to; },
  };
}

/** 独立确认只重建当前字段；不把同批次里已拒绝的内容一并保存。 */
export function workshopEditChanges(current, diff) {
  const next = structuredClone(current);
  const outline = pairedOutline(diff);
  const ids = new Set();
  for (const item of diff) {
    let old = current;
    for (const key of item.path) old = old?.[key];
    if (!isDeepStrictEqual(old, item.before)) throw hostError('AGENT_DRAFT_CHANGED', '这处字段已变化，请重新读取并提案');
    if (item === outline) continue;
    ids.add(item.path[0]);
    let target = next;
    for (const key of item.path.slice(0, -1)) target = target[key];
    if (Object.hasOwn(item, 'after')) target[item.path.at(-1)] = structuredClone(item.after);
    else delete target[item.path.at(-1)];
  }
  return [...ids].map(id => Object.hasOwn(next, id)
    ? { id, value: next[id] } : { id, delete: true });
}
