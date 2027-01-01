import { isDeepStrictEqual } from 'node:util';
import { identifier } from '../agent-tavern-runtime/protocol.mjs';
import { applyStateDelta, initialState, normalizePack, packForSession } from '../agent-tavern-runtime/pack.mjs';
import { authorSettlementProposal, settlementBlockOwner } from '../agent-tavern-runtime/author-settlement.mjs';
import { assertDeclaredSettlementFields } from '../agent-tavern-runtime/settlement-failure.mjs';
import { fields, hostError, required } from './batch1-02-host-support.mjs';
import { projectAtWorldbook } from './workshop-at-worldbook.mjs';
import { atWorldbookIdCounts } from './workshop-edit-card-policy.mjs';

const text = { type: 'string', minLength: 1 };
const list = { type: 'array', items: text };
const columns = {
  id: text, title: text, text, keywords: list, constant: { type: 'boolean' }, knownBy: list,
  contextRole: text, entityId: text, agentHint: { type: 'string' }, excludeActors: list, relatedEntryIds: list,
  properNames: list, aliases: list, linkedEntities: list, categoryPath: text,
  group: { type: 'string', description: '兼容卡包含分组。省略保留，空串清空；不是分类。' },
};
export const atWorldbookBatchSchema = {
  type: 'object', additionalProperties: false, required: ['operation', 'expectedRevision', 'entries'],
  properties: {
    operation: { type: 'string', enum: ['append', 'patch', 'repairIds'] },
    expectedRevision: { type: 'integer', minimum: 0 },
    expectedSourceRevision: { ...text, description: '原样携带 read_at_worldbook 返回的 sourceRevision（如有）' },
    entries: { type: 'array', minItems: 1, items: { type: 'object', additionalProperties: false, properties: columns } },
  },
};

const invalid = message => hostError('AGENT_PROPOSAL_INVALID', message);
const nonblank = s => typeof s === 'string' && s.trim().length > 0;

// A disabled source row is absent from the directory, but it still competes
// for the same ID when the original book is projected or rebuilt.
function ambiguousAtIds(card, ids) {
  const counts = atWorldbookIdCounts(card.worldbook, !card.stCompatibility);
  const originals = atWorldbookIdCounts(card.stCompatibility?.worldbook.entries);
  for (const id of ids ?? counts.keys()) {
    if (counts.get(id) > 1 || originals.get(id) > 1) return true;
  }
  return false;
}

function requireUniqueMapping(card) {
  if (ambiguousAtIds(card))
    throw invalid('当前设定无法按 ID 唯一对应原条目，请先核对重复编号。');
}

const updateRefusals = new Set([
  'UI_TEMPLATE_UPDATE_FORMAT', 'UI_TEMPLATE_UPDATE_PATH', 'UI_TEMPLATE_UPDATE_UNDECLARED',
  'LEGACY_WORKSHOP_VALUE', 'LEGACY_WORKSHOP_READONLY', 'AUTHOR_JSON_STATE_TYPE', 'AUTHOR_JSON_STATE_PARSE',
  'AUTHOR_JSON_STATE_INCOMPLETE', 'INPUT_INVALID', 'STATE_DELTA_INVALID', 'STATE_DELTA_REJECTED', 'STATE_INVALID', 'ST_MVU_SCHEMA_VALIDATION',
]);

// Treat the selected source literally as a standalone reply. No extraction
// heuristics, model supplement, script initialization or session writes.
function checkBookUpdate(card, entry, check) {
  fields(check, ['openingIndex', 'excerpt'], 'AGENT_DRAFT_READ');
  const { openingIndex, excerpt = entry.text } = check;
  if (!Number.isSafeInteger(openingIndex) || openingIndex < 0 || !Array.isArray(card.openings) || openingIndex >= card.openings.length)
    throw hostError('AGENT_DRAFT_READ', '核对更新样例须选择一个普通开场，序号从 0 开始。');
  const active = row => row && row.enabled !== false && !row.disabled && !row.disable;
  const source = card.stCompatibility?.worldbook.entries.find(row => row.id === entry.id);
  if (!active(entry) || !active(source) || source.content !== entry.text || !nonblank(entry.text))
    throw hostError('AGENT_DRAFT_READ', '请先核对当前条目和启用的兼容原文是否一致。');
  const start = nonblank(excerpt) ? entry.text.indexOf(excerpt) : -1;
  if (start < 0 || entry.text.lastIndexOf(excerpt) !== start)
    throw hostError('AGENT_DRAFT_READ', '请逐字选取一段只在该条中出现一次的连续原文。');
  let pack;
  try { pack = packForSession(normalizePack(card), { openingIndex }); }
  catch (error) {
    if (!['PACK_INVALID', 'AUTHOR_STATE_INVALID', 'STATE_INVALID', 'ST_MVU_SCHEMA_VALIDATION', 'INPUT_INVALID'].includes(error.code)) throw error;
    throw hostError('AGENT_DRAFT_READ', '当前稿未通过作品包校验，请先核对声明和开场。');
  }
  if (!pack.authorState?.enabled || settlementBlockOwner(pack) !== 'merge')
    throw hostError('AGENT_DRAFT_READ', '当前开场未由已授权的 merge 协议接收原面板更新。');
  const point = { entryId: entry.id, openingIndex, start, end: start + excerpt.length };
  const before = initialState(pack);
  try {
    let blocks;
    const { result } = authorSettlementProposal(pack, excerpt, { stateDelta: {} }, before, rows => { blocks = rows; });
    if (!blocks.length) return { ...point, status: 'noBlock' };
    assertDeclaredSettlementFields(pack, result.stateDelta);
    applyStateDelta(pack.stateSchema, before, result.stateDelta);
    const changedRoots = Object.keys(result.stateDelta);
    return { ...point, status: changedRoots.length ? 'changed' : 'unchanged', blocks, changedRoots };
  } catch (error) {
    // The original consumer checks the rule binding before parsing any block.
    if (error.code === 'AUTHOR_SETTLEMENT_INVALID')
      throw hostError('AGENT_DRAFT_READ', '请先核对原结算授权和所引用的有效规则。');
    if (!updateRefusals.has(error.code)) throw error;
    return { ...point, status: 'rejected', code: error.code };
  }
}

// Match normalizePack before filtering or reordering. The source rows remain
// unchanged: positional IDs are not valid edit handles for an unnumbered row.
export function atWorldbookReadRows(card) {
  const rows = card.worldbook ?? [];
  if (card.stCompatibility) return rows;
  return rows.map((row, index) => row.id === undefined ? { ...row, id: 'native-' + index } : row);
}

export function readAtWorldbook({ card, revision, sourceRevision, sourceChanged }, input) {
  fields(input, ['ids', 'query', 'expectedRevision', 'expectedSourceRevision', 'checkUpdate']);
  const { ids, query, checkUpdate } = input;
  const pinned = checkUpdate !== undefined || Object.hasOwn(input, 'expectedRevision') || Object.hasOwn(input, 'expectedSourceRevision');
  if (pinned && (sourceChanged || input.expectedRevision !== revision || input.expectedSourceRevision !== sourceRevision ||
      checkUpdate !== undefined && !Number.isSafeInteger(input.expectedRevision)))
    throw hostError('AGENT_DRAFT_CHANGED', '设定与上次点读的修订不一致，请重新核对工作稿和底本。');
  if (checkUpdate !== undefined && (query !== undefined || !Array.isArray(ids) || ids.length !== 1))
    throw hostError('AGENT_DRAFT_READ', '核对更新样例须单独点名一个条目 ID，不与 query 混用。');
  let rows = atWorldbookReadRows(card);
  const result = { revision, sourceRevision, total: rows.length };
  if (query !== undefined) required(query, 'query');
  if (ids !== undefined) {
    const index = new Map(rows.map(row => [row.id, row]));
    if (!Array.isArray(ids) || !ids.length || ids.some(id => !index.has(id)))
      throw hostError('AGENT_DRAFT_READ', '请先读 AT 设定目录，使用其中的准确 ID。');
    if (ambiguousAtIds(card, ids))
      throw hostError('AGENT_DRAFT_READ', '点名的设定 ID 对应多条原文，请核对重复编号。');
    if (query === undefined) {
      const entries = structuredClone(projectAtWorldbook(card, ids.map(id => index.get(id))));
      if (checkUpdate !== undefined) result.updateCheck = checkBookUpdate(card, entries[0], checkUpdate);
      // A rule can be the target of a one-way link. Give the author just the
      // other end's address, never splice its text into the selected entries.
      const selected = new Set(ids), referencedBy = [];
      for (const { id, title, enabled, relatedEntryIds } of rows) {
        if (enabled === false || selected.has(id) || !Array.isArray(relatedEntryIds)) continue;
        const targets = relatedEntryIds.filter(key => selected.has(key) && index.get(key).enabled !== false);
        if (targets.length) referencedBy.push({ id, title, targets });
      }
      return { ...result, entries, ...(referencedBy.length && { referencedBy }) };
    }
    rows = Array.from(new Set(ids), id => index.get(id));
  }
  if (query === undefined) return { ...result, entries: rows.map(({ id, title }) => ({ id, title })) };

  // Search the editable directory, not the backing compatibility book or private metadata.
  const contains = value => typeof value === 'string' && value.includes(query);
  const entries = [];
  for (const row of rows) {
    const matchedFields = ['title', 'text', 'agentHint'].filter(key => contains(row[key]));
    for (const key of ['keywords', 'aliases', 'properNames']) {
      if (row[key]?.some(contains)) matchedFields.push(key);
    }
    if (matchedFields.length) entries.push({ id: row.id, title: row.title, matchedFields });
  }
  return { ...result, matched: entries.length, entries };
}

function reservedAtIds(card) {
  const ids = new Set(card.worldbook.map(row => row.id));
  for (const entry of card.stCompatibility?.worldbook.entries ?? []) {
    ids.add(entry.id);
    if (entry.sourceId != null) ids.add(String(entry.sourceId));
  }
  return ids;
}

// A reference can outlive its target after a partial approval. An author can
// explicitly supply that target later, but unrelated automatic IDs must skip it.
function referencedAtIds(card, ...books) {
  const ids = new Set();
  const add = list => {
    if (Array.isArray(list)) for (const id of list) ids.add(id);
  };
  for (const rows of books) for (const row of rows ?? []) {
    add(row.relatedEntryIds);
    add(row.extensions?.rph_at?.relatedEntryIds);
  }
  add(card.authorSettlement?.ruleEntryIds);
  for (const row of card.variableUpdateRules ?? []) if (row.source === 'worldbook') ids.add(row.sourcePath);
  // Extracted rules are rebuilt during alignment. Explicit bindings are not.
  for (const row of card.authorStateRules ?? []) {
    if (row.source === 'worldbook' && !(Array.isArray(row.matchedBy) && row.matchedBy.length)) ids.add(row.entryId);
  }
  return ids;
}

// A full directory replacement must respect the same unpublished source
// identities as a batch. Unlisted entries are not writable directory rows.
export function assertAtWorldbookAdditions(card, rows) {
  if (!card.stCompatibility || !Array.isArray(rows)) return;
  const visible = new Set(card.worldbook.map(row => row.id));
  const reserved = reservedAtIds(card);
  for (const row of rows) if (!visible.has(row.id) && reserved.has(row.id)) throw reservedId();
}
const reservedId = () => invalid('新增 ID 与现有或保留条目冲突，请换 ID 或交给宿主分配。');

function invalidEntryId(id) {
  try { identifier(id); return false; }
  catch (error) {
    if (error.code !== 'INPUT_INVALID') throw error;
    return true;
  }
}

// Recovered proposals only carry the approved field diff. Match the same exact
// ID-only edit there and during preflight, before the normal compatibility merge
// could mistake the renamed source for a deletion followed by a fresh entry.
export function prepareAtWorldbookEdit(card, candidate) {
  const rows = candidate.worldbook;
  requireUniqueMapping(card);
  assertAtWorldbookAdditions(card, rows);
  if (!Array.isArray(rows) || rows.length !== card.worldbook?.length) return 'directory';
  const repairs = new Map();
  for (const [i, old] of card.worldbook.entries()) {
    if (old.id !== rows[i].id && nonblank(old.id) && invalidEntryId(old.id)) repairs.set(old.id, rows[i].id);
  }
  if (!repairs.size) return 'directory';
  const ambiguous = () => invalid('修复 ID 须能唯一定位原条目，只改编号，不能混改正文、顺序或关联。');
  const targets = new Set();
  for (const [i, old] of projectAtWorldbook(card).entries()) {
    const expected = repairs.has(old.id) ? { ...old, id: repairs.get(old.id) } : old;
    const id = expected.id === undefined && !card.stCompatibility ? 'native-' + i : expected.id;
    const submitted = Object.hasOwn(expected, 'group') ? { group: expected.group, ...rows[i] } : rows[i];
    if (targets.has(id) || !isDeepStrictEqual(submitted, expected)) throw ambiguous();
    targets.add(id);
  }
  const source = candidate.stCompatibility?.worldbook.entries;
  const referenced = referencedAtIds(card, rows, source);
  for (const id of repairs.keys()) if (referenced.has(id)) throw ambiguous();
  // The only editable value here is the ID. Carry the stored row, including
  // private fields, across the rename rather than persisting its projection.
  candidate.worldbook = structuredClone(card.worldbook);
  for (const row of candidate.worldbook) if (repairs.has(row.id)) row.id = repairs.get(row.id);
  if (!source) return 'repairIds';
  const matched = new Set();
  for (const row of source) {
    if (!repairs.has(row.id)) continue;
    if (matched.has(row.id)) throw ambiguous();
    matched.add(row.id);
    row.id = repairs.get(row.id);
  }
  if (matched.size !== repairs.size) throw ambiguous();
  return 'repairIds';
}

/** 只编辑 AT 目录。未投影的条目仍占用身份，不能把新增解释成复用原作者的停用项。 */
export function mergeAtWorldbookBatch({ card, revision, sourceRevision, sourceChanged }, batch) {
  fields(batch, Object.keys(atWorldbookBatchSchema.properties), 'AGENT_PROPOSAL_INVALID');
  if (revision !== batch.expectedRevision || sourceRevision !== batch.expectedSourceRevision ||
      (sourceRevision !== undefined && sourceChanged))
    throw hostError('AGENT_DRAFT_CHANGED', '请用 read_at_worldbook 核对当前草稿和底本修订后再提交本批。');
  const { operation, entries } = batch;
  if (!atWorldbookBatchSchema.properties.operation.enum.includes(operation) || !Array.isArray(entries) || !entries.length)
    throw invalid('请选择 append、patch 或 repairIds，并交付非空的本批条目。');
  requireUniqueMapping(card);
  const before = projectAtWorldbook(card), rows = [...before], raw = card.stCompatibility?.worldbook.entries;
  const slots = new Map(rows.map((row, i) => [row.id, i]));
  const reserved = reservedAtIds(card);
  const explicit = new Set();
  for (const entry of entries) {
    fields(entry, operation === 'repairIds' ? ['id'] : Object.keys(columns), 'AGENT_PROPOSAL_INVALID');
    if (entry.id === undefined && operation === 'append') continue;
    if (!nonblank(entry.id) || explicit.has(entry.id)) throw invalid('局改要指定 ID，每批的 ID 不能重复。');
    explicit.add(entry.id);
  }
  let serial = (raw ?? rows).length;
  let referenced;
  const entryIds = [];
  for (const edit of entries) {
    let { id } = edit;
    for (const [key, value] of Object.entries(edit)) {
      const type = columns[key].type;
      if (type === 'array' ? !Array.isArray(value) || !value.every(nonblank)
        : typeof value !== type || columns[key].minLength && !nonblank(value)) throw invalid('请核对 AT 设定字段：' + key);
    }
    if (operation === 'repairIds' && (!slots.has(id) || !invalidEntryId(id)))
      throw invalid('repairIds 只接受当前目录中的非法 ID。');
    if (id === undefined || operation === 'repairIds') {
      referenced ??= referencedAtIds(card, before, raw, entries);
      do { id = (raw ? 'lore-' : 'native-') + serial++; } while (reserved.has(id) || explicit.has(id) || referenced.has(id));
    }
    if (operation === 'append') {
      if (!nonblank(edit.title) || !nonblank(edit.text)) throw invalid('新增条目需要标题 title 和正文 text。');
      if (reserved.has(id)) throw reservedId();
      rows.push({ keywords: [], constant: false, knownBy: ['player'], ...edit, id });
    } else {
      const slot = slots.get(edit.id);
      if (slot === undefined) throw invalid('patch 只能修改 AT 目录中已有的 ID。');
      const next = { ...rows[slot], ...edit, id };
      if (isDeepStrictEqual(rows[slot], next)) throw invalid('局改中有未发生变化的条目，请核对：' + id);
      rows[slot] = next;
    }
    entryIds.push(id);
  }
  return { before, changes: [{ id: 'worldbook', value: rows }],
    receipt: { operation, beforeCount: card.worldbook.length, afterCount: rows.length, entryIds } };
}
