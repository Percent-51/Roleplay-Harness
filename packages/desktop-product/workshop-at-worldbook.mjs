import { isDeepStrictEqual } from 'node:util';
import { authorRuleProjection } from '../agent-tavern-runtime/author-state-rules.mjs';
import { legacyWorldbookRows } from '../agent-tavern-runtime/legacy-card-compat.mjs';
import { normalizeLoreDecorators } from '../agent-tavern-runtime/lore-decorators.mjs';
import { stWorldbookGroup } from '../compatibility/st-compat/worldbook/index.mjs';
import { hostError } from './batch1-02-host-support.mjs';

const shared = { title: 'comment', text: 'content', keywords: 'keys', constant: 'constant', enabled: 'enabled',
  knownBy: 'knownBy', contextRole: 'contextRole', entityId: 'entityId', agentHint: 'agentHint',
  excludeActors: 'excludeActors', relatedEntryIds: 'relatedEntryIds' };
const entryConflict = message => Object.assign(hostError('WORKSHOP_ENTRY_CONFLICT', message), { beforeWrite: true });

// A disabled twin still owns its ID. Reads can omit the ambiguous projection;
// a write must not join either copy to a row chosen by array order.
function byId(rows, writing = false) {
  const index = new Map();
  for (const row of rows) {
    if (index.has(row.id)) {
      if (writing) throw entryConflict('世界书条目 ID 重复，请核对原稿与新增条目。');
      index.set(row.id, null);
    } else index.set(row.id, row);
  }
  return index;
}

const groupError = () => hostError('AGENT_PROPOSAL_INVALID', '请核对 AT 设定字段：group');
const ownsGroup = row => Object.hasOwn(row ?? {}, 'group');
const groupBook = card => card.workshopSemantics?.enabled ? undefined : card.stCompatibility?.worldbook;
const hasGroupField = (entry, book) => ownsGroup(entry?.extensions) || !book.groupIsCategory && ownsGroup(entry);

/** Only the editor sees this field. The runtime selects groups from the original book, never the AT directory. */
export function projectAtWorldbook(card, rows = card.worldbook) {
  const book = groupBook(card);
  const originals = book && byId(book.entries);
  const directory = book && byId(card.worldbook);
  return rows.map(row => {
    const entry = originals && originals.get(row.id);
    if (entry && directory.get(row.id) !== null && hasGroupField(entry, book))
      return { ...row, group: stWorldbookGroup(entry, book) };
    if (!ownsGroup(row)) return row;
    const { group, ...rest } = row;
    return rest;
  });
}

// Older drafts may contain an unrelated, ineffective directory value. Never
// treat it as an instruction or overwrite it while saving a projected edit.
function takeGroupEdits(before, candidate, previous, originals, dialogue) {
  const edits = new Map(), book = groupBook(before);
  for (const [index, row] of candidate.worldbook.entries()) {
    const old = row.id === undefined ? before.worldbook?.[index] : previous.get(row.id);
    if (!ownsGroup(row) && !ownsGroup(old) && !ownsGroup(row.extensions)) continue;
    if (ownsGroup(row.extensions) && !isDeepStrictEqual(row.extensions.group, old?.extensions?.group)) throw groupError();
    if (ownsGroup(row) && (dialogue || row.group !== old?.group)) {
      const entry = originals?.get(row.id);
      if (!book || typeof row.group !== 'string' || old && !entry) throw groupError();
      const current = entry ? stWorldbookGroup(entry, book) : '';
      if (row.group !== current) {
        if (edits.has(row.id) || previous.size !== before.worldbook.length || originals.size !== book.entries.length)
          throw groupError();
        edits.set(row.id, row.group);
      } else if (!row.group && !hasGroupField(entry, book)) {
        throw hostError('AGENT_PROPOSAL_INVALID', '这项修改与当前值相同');
      }
    }
    if (ownsGroup(old)) row.group = old.group;
    else delete row.group;
  }
  return edits;
}

function reconcileAuthoredGroup(entry, old, book, edits, active) {
  // A manual edit supplies the compatibility rows themselves. An omitted
  // alias is not a request to clear it or expose the lower-priority alias.
  if (ownsGroup(old) && !ownsGroup(entry)) entry.group = old.group;
  if (ownsGroup(old?.extensions) && !ownsGroup(entry.extensions)) (entry.extensions ??= {}).group = old.extensions.group;
  const actual = stWorldbookGroup(entry, book);
  if (edits.has(entry.id) && edits.get(entry.id) !== actual) throw groupError();
  if (!old) return;
  if (!active && stWorldbookGroup(old, book) !== actual) throw groupError();
  if (!book.groupIsCategory && entry.group !== old.group && entry.group !== actual) throw groupError();
}

/** 编辑 AT 字段时只改差额，不能用扁平条目覆盖作者原有的条件、位置和扩展。 */
function updateEntry(entry, previous, row) {
  const next = entry ? structuredClone(entry) : { id: row.id, sourceId: row.id, sourceIdExplicit: true, secondary_keys: [] };
  for (const [field, key] of Object.entries(shared)) {
    if (isDeepStrictEqual(previous?.[field], row[field])) continue;
    if (Object.hasOwn(row, field)) next[key] = row[field];
    else delete next[key];
    if (key === 'enabled') {
      if (Object.hasOwn(next, 'disabled')) next.disabled = row.enabled === false;
      if (Object.hasOwn(next, 'disable')) next.disable = row.enabled === false;
    }
    const ext = next.extensions?.rph_at;
    if (ext && Object.hasOwn(ext, field) && ['agentHint', 'knownBy', 'excludeActors', 'relatedEntryIds'].includes(field)) {
      if (Object.hasOwn(row, field)) ext[field] = row[field];
      else delete ext[field];
    }
  }
  return next;
}

const readerFields = ['knownBy', 'excludeActors', 'contextRole', 'entityId'];
const hasReaderAlias = key => key === 'knownBy' || key === 'excludeActors';
const bookValue = (entry, key) => entry?.[key] ?? (hasReaderAlias(key) ? entry?.extensions?.rph_at?.[key] : undefined);

function checkReaderLists(row, old) {
  for (const key of ['knownBy', 'excludeActors']) {
    const direct = row[key], nested = row.extensions?.rph_at?.[key];
    if (isDeepStrictEqual(direct, old?.[key]) && isDeepStrictEqual(nested, old?.extensions?.rph_at?.[key])) continue;
    for (const value of [direct, nested]) {
      if (value !== undefined && (!Array.isArray(value) || value.some(id => typeof id !== 'string' || !id.trim())))
        throw entryConflict('请核对世界书读者和排除名单，空名单请使用空数组。');
    }
    if (direct !== undefined && nested !== undefined && !isDeepStrictEqual(direct, nested))
      throw entryConflict('世界书条目与扩展中的读者或排除名单不同，请核对后再保存。');
  }
}

function put(row, key, value) {
  if (value === undefined) delete row[key];
  else if (!isDeepStrictEqual(row[key], value)) row[key] = structuredClone(value);
}

// The two saved values can already differ. Compare each edit to its own
// baseline, not to a fresh import of the other representation.
function reconcileReaders(entry, original, submitted, previous, active, authored) {
  if (!active && !previous) return;
  if (active && !previous && original) checkReaderLists(entry);
  // A compatibility row can be active while its native counterpart is not.
  // A fresh projection omits enabled, which would silently re-enable it.
  if (active && previous?.enabled !== undefined) {
    if (authored && previous.enabled === false && submitted?.enabled === true)
      throw entryConflict('原设定在 AT 目录中已停用，请单独确认启用后再修改。');
    put(active, 'enabled', submitted?.enabled ?? previous.enabled);
  }
  for (const key of readerFields) {
    const beforeBook = bookValue(original, key), beforeDirectory = previous?.[key];
    let fromBook = bookValue(entry, key), fromDirectory = (submitted ?? previous)?.[key];
    // The existing form clears a nonempty exclusion by removing it from
    // both copies. A missing reader list is not an explicit grant to player.
    const clearExcluded = key === 'excludeActors' && fromBook === undefined && beforeBook?.length &&
      isDeepStrictEqual(beforeBook, beforeDirectory);
    if (authored && fromDirectory === undefined && !clearExcluded) fromDirectory = beforeDirectory;
    const directoryChanged = !isDeepStrictEqual(fromDirectory, beforeDirectory);
    // The manual form strips empty lists and fields it does not edit. Do not
    // turn that serialization into a request to drop the native restriction.
    if (authored && !directoryChanged && fromBook === undefined && beforeBook !== undefined) {
      if (Object.hasOwn(original, key)) put(entry, key, original[key]);
      if (hasReaderAlias(key) && Object.hasOwn(original.extensions?.rph_at ?? {}, key)) {
        entry.extensions ??= {};
        put(entry.extensions.rph_at ??= {}, key, original.extensions.rph_at[key]);
      }
      fromBook = beforeBook;
    }
    const bookChanged = authored && fromBook !== undefined && !isDeepStrictEqual(fromBook, beforeBook);
    if (bookChanged && directoryChanged && !isDeepStrictEqual(fromBook, fromDirectory))
      throw entryConflict('同一条设定提交了不同的读者或人物归属，请核对后再保存。');
    const value = bookChanged || !previous && !directoryChanged ? fromBook : fromDirectory;
    // Keep import defaults only on new entries, not on existing rows which
    // may deliberately omit the field.
    if (active && (previous || value !== undefined)) put(active, key, value);
    if (isDeepStrictEqual(value, fromBook)) continue;
    // When disabled, the source is the only surviving copy. Preserve the
    // reader boundary there for a later activation, including an empty list.
    if (!active && !directoryChanged) {
      if (key === 'knownBy' && isDeepStrictEqual(value ?? ['player'], fromBook ?? ['player'])) continue;
      if (key === 'excludeActors' && value === undefined && fromBook?.length === 0) continue;
      if (fromBook !== undefined)
        throw entryConflict('停用将丢失不同的读者或人物归属，请先核对这条设定。');
    }
    if (active && !directoryChanged) continue;
    put(entry, key, value);
    const ext = entry.extensions?.rph_at;
    if (hasReaderAlias(key) && Object.hasOwn(ext ?? {}, key)) put(ext, key, value);
  }
  // These native identity hints are not part of legacyWorldbookRows.
  for (const key of ['properNames', 'aliases', 'linkedEntities']) {
    if (!active && (submitted ?? previous)[key] !== undefined)
      put(entry, key, (submitted ?? previous)[key]);
    if (active && !previous && original && entry[key] !== undefined) put(active, key, entry[key]);
  }
}

/** 手改传完整兼容世界书；对话只传 AT 数组。两种入口都在形成候选时对齐，不改原件。 */
export function alignWorkshopAtWorldbook(before, candidate, { edit } = {}) {
  const aligned = () => Object.assign(candidate, authorRuleProjection(candidate, { refreshOnly: true, beforeEdit: before }));
  const original = before.stCompatibility?.worldbook?.entries;
  const book = candidate.stCompatibility?.worldbook;
  if (original && (!Array.isArray(book?.entries) || !Array.isArray(candidate.worldbook)))
    throw hostError('NATIVE_EDIT_TYPE', '兼容卡须保留原世界书和 AT 条目数组；清空条目请传空数组');
  const authored = original && !isDeepStrictEqual(original, book.entries);
  if (!authored && !edit && isDeepStrictEqual(before.worldbook, candidate.worldbook)) return candidate;
  if (!original && !Array.isArray(candidate.worldbook)) return aligned();
  const originals = original && byId(original, true), previous = byId(before.worldbook ?? [], !!original);
  // prepareAtWorldbookEdit has already verified the exact old slots and
  // changed only the IDs on both copies. There is no old-ID lookup to do.
  if (edit === 'repairIds') return aligned();
  for (const [i, row] of candidate.worldbook.entries())
    checkReaderLists(row, row.id === undefined ? before.worldbook?.[i] : previous.get(row.id));
  const groups = takeGroupEdits(before, candidate, previous, originals, edit === 'directory');
  if (!original) return aligned();
  const rows = byId(candidate.worldbook, true);
  if (authored) {
    // 手改界面可能只回传 lore id；作者 id 是换版后辨认同一条目的依据。
    for (const entry of byId(book.entries, true).values()) {
      const old = originals.get(entry.id);
      reconcileAuthoredGroup(entry, old, book, groups, groupBook(before));
      if (old?.sourceId !== undefined) entry.sourceId = old.sourceId;
      if (old?.sourceIdExplicit !== undefined) entry.sourceIdExplicit = old.sourceIdExplicit;
      // 编辑页仅掌握三项 AT 提示字段，不能随它们一起删掉作者自定义的扩展。
      if (old?.extensions?.rph_at) {
        const { agentHint, excludeActors, relatedEntryIds, ...extra } = old.extensions.rph_at;
        if (Object.keys(extra).length) {
          entry.extensions ??= {};
          entry.extensions.rph_at = { ...extra, ...entry.extensions.rph_at };
        }
      }
      checkReaderLists(entry, old);
    }
  } else {
    const edits = candidate.worldbook.map(row => {
      const entry = updateEntry(originals.get(row.id), previous.get(row.id), row);
      if (groups.has(row.id)) {
        const target = book.groupIsCategory || ownsGroup(entry.extensions) ? (entry.extensions ??= {}) : entry;
        target.group = groups.get(row.id);
      }
      return entry;
    });
    // 导入时未列进 AT 目录的禁用项、空项仍是作者原文，不能当成本次删除。
    const entries = [];
    let cursor = 0;
    for (const entry of original) {
      if (!previous.has(entry.id) && !rows.has(entry.id)) entries.push(entry);
      else if (cursor < edits.length) entries.push(edits[cursor++]);
    }
    book.entries = entries.concat(edits.slice(cursor));
  }
  // 与原卡导入顺序一致：先将正文头部的装饰转成触发条件，再投影 AT 的有效目录和纯正文。
  book.entries = book.entries.map(normalizeLoreDecorators);
  const directory = legacyWorldbookRows(candidate.stCompatibility);
  const active = byId(directory, true);
  for (const entry of book.entries) {
    const id = entry.id;
    reconcileReaders(entry, originals.get(id), rows.get(id), previous.get(id), active.get(id), authored);
  }
  candidate.worldbook = directory.map(row => {
    const extra = { ...rows.get(row.id) };
    for (const field of Object.keys(shared)) delete extra[field];
    return { ...extra, ...row };
  });
  for (const id of groups.keys()) if (!active.has(id)) throw groupError();
  return aligned();
}
