import { technicalDelta, checkGeneratedScripts } from './workshop-technical-delta.mjs';
import { alignAtOutline, derivedAtChapter, guidedEditReceipt, milestonePartBasis, milestonePartReceipt } from './rph-0.2-card-working-copy.mjs';
import { isDeepStrictEqual } from 'node:util';
import { hash, randomUUID } from 'node:crypto';
import { fieldDefinitions, projectEditingFields, applyEditingChanges } from '../runtime-adapters/native-editing/fields.mjs';
import { createSourceDraft, legacyUiTemplateKey, originalUiTemplatePaths, readOriginalDraftSection, describeOriginalWorldbooks,
  describeWorldbookEntry, changeOriginalWorldbook, describeOriginalRegexes, describeRegexEntry, changeOriginalRegex } from './workshop-card-source-model.mjs';
import { describeTemplateVariables, changeTemplateVariable } from '../client/runtime-shell/original-template-variables.mjs';
import { fields, hostError } from './batch1-02-host-support.mjs';
import { describeWorkshopRegexMirror } from '../compatibility/clean-room-card-mapper.mjs';
import { revisionOf } from './author-operation-journal.mjs';
import { describeWorkshopLocalWorldbook, assertWorkshopLocalWorldbookEdit } from './workshop-entry-patch.mjs';
import { primaryTerms, secondaryTerms, entryEnabled, writeWorldbookFields } from './workshop-worldbook-fields.mjs';
import { createCardInspectionService } from './card-inspection-service.mjs';
import { applyCardBlockChanges, inspectCardSource, findCardBlock, parseSourcePath, sourcePath, sourceValue } from './card-inspection-model.mjs';
import { stWorldbookTitle, workshopAtEditDiff, workshopEditChanges, workshopEditDiff, worldbookEditNeedsReview, worldbookEditTargets } from './workshop-edit-card-policy.mjs';
import { candidateEditSteps, reviewChanged } from './workshop-edit-review.mjs';
import { compileLegacyWorkshopCard, renderLegacyWorkshopPanels } from '../compatibility/st-compat/legacy-workshop-card/index.mjs';
import { validateCardTech, OPENING_ACTION_CONTRACT } from './card-tech-validation.mjs';
import { normalizeTargetScope, assertWorkshopScope } from '../dsh-harness/workshop-scope.mjs';
import { createAgentTavernCard } from '../agent-tavern-runtime/card-carrier.mjs';
import { alignWorkshopAtWorldbook, projectAtWorldbook } from './workshop-at-worldbook.mjs';
import { atWorldbookBatchSchema, mergeAtWorldbookBatch, prepareAtWorldbookEdit, readAtWorldbook } from './workshop-at-worldbook-batch.mjs';
import { atFieldBindingIssues, atStatePatchSchema, candidateAtDisplay, mergeAtStatePatch, readAtState } from './workshop-at-state.mjs';
import { buildStatusBar, statusBarIssues } from './workshop-status-bar.mjs';
import { applyTextPatch } from '../dsh-harness/deliverables-and-patch.mjs';

export const WORKSHOP_REOPEN_NOTICE = '确认后只保存草稿。请先试玩，再选择采纳；已有存档不会自动换卡。';
// 只传当前稿的字段，不能从待批 diff、版本号或生成进度判断能否接上主开场。
export function guidedDraftNotice(fields, pending = false) {
  const hasText = value => typeof value === 'string' && value.trim().length > 0;
  let next;
  if (hasText(fields.first_mes)) next = '可以先试玩已保存的主开场，也可以继续制作。';
  else if (!hasText(fields.name)) next = '请先完成人物，再制作主开场。';
  else if (pending) next = '当前草稿还没有主开场，可以自由开局。主开场确认保存后就能从那里试玩。';
  else next = '当前草稿还没有主开场，建议接着制作主开场，也可以自由开局。';
  return (pending ? '待确认的改动尚未写入草稿。' : '') + next + '保存草稿不等于正式采用，不会改变已有存档。';
}
export const NEW_CARD_FIELDS_02 = ['name', 'description', 'personality', 'scenario', 'first_mes', 'mes_example', 'creator_notes'];
// Keep the prompt, approval preview and source checks on the same choice projection.
export function workshopQuestions(interactions) {
  const answeredQuestions = [], pendingInteractions = [], skippedInteractionIds = [];
  for (const row of interactions) {
    if (row.status === 'pending') pendingInteractions.push(row);
    else if (row.status === 'cancelled') skippedInteractionIds.push(row.interactionId);
    else {
      const answers = new Map(row.answers.map(answer => [answer.id, answer]));
      for (const item of row.questions) {
        const answer = answers.get(item.id);
        const selected = answer.selected.map(label => {
          const option = item.options.find(option => option.label === label);
          if (!option) throw hostError('INTERACTION_STORE_INVALID', '找不到已选项原文，请核对工坊问答记录');
          return { label, ...(option.description !== undefined && { description: option.description }) };
        });
        answeredQuestions.push({ interactionId: row.interactionId, questionId: item.id, question: item.question,
          selected, ...(answer.custom && { custom: answer.custom }) });
      }
    }
  }
  return { answeredQuestions, pendingInteractions, skippedInteractionIds };
}
const answerTexts = questions => questions.flatMap(({ selected, custom }) =>
  [...selected.flatMap(option => [option.label, option.description]), custom].filter(Boolean));
// Keep quotations intact. A negative choice is not a request; “可点击但不要发送” still needs click validation.
const answerRequest = text => text.replace(/(?:不需要|不想要|不要|不用|无需|不加|不做|不带|无按钮|没有按钮|不可点击)[^，,。；;！？\n但]*/gu, '');

const blankCard = () => ({ spec: 'chara_card_v2', spec_version: '2.0', data: {
  ...Object.fromEntries(NEW_CARD_FIELDS_02.map(id => [id, ''])), character_book: { entries: [] }, extensions: {} } });
const generationBlocks = [
  { title: '人物与作者备注', fields: ['name', 'description', 'personality', 'scenario', 'creator_notes'] },
  { title: '开场与备选开场', fields: ['first_mes'], optionalFields: ['alternateGreetings'] },
  { title: '世界书', fields: ['worldbook'] },
  { title: '示例对话', fields: ['mes_example'] },
];
function savedBlocks(source, workId) {
  const { guided, generation, authoring, revision } = source;
  if (!authoring.confirmed || !guided || guided.canEditManually !== false || generation.complete ||
      (guided.savedApproval?.revision ?? guided.lastUndo?.revision ?? guided.revisableAt) !== revision) return [];
  return generationBlocks.slice(0, Math.min(2, generation.step - 1)).map(({ fields }, index) => ({
    reviseSaved: { workId, revision, step: index + 1 }, fields: [...fields],
  }));
}

function revisionBlock(source, workId, proposal) {
  const target = savedBlocks(source, workId).find(row => isDeepStrictEqual(row.reviseSaved, proposal.reviseSaved));
  if (!target) throw hostError('AGENT_DRAFT_CHANGED', '回改依据已变化，请重新读取本项目 read_card_structure 的 savedBlocks');
  const ids = new Set();
  for (const change of proposal.changes) {
    fields(change, ['id', 'value', 'comment'], 'AGENT_PROPOSAL_INVALID');
    if (!target.fields.includes(change.id) || ids.has(change.id) || typeof change.value !== 'string' || !change.value.trim())
      throw hostError('AGENT_PROPOSAL_INVALID', '回改只接受同一已批准块内的非空文本，不可删除、重复或夹带其他步骤');
    ids.add(change.id);
  }
  if (!proposal.changes.some(({ id, value }) => source.card.data[id] !== value))
    throw hostError('AGENT_PROPOSAL_INVALID', '回改内容与原稿相同');
  return { step: target.reviseSaved.step, fields: target.fields };
}

function generationOf(card, requireVariables = false, worldbookTarget = 1) {
  const current = values(card, { runtimeId: 'sillytavern' });
  const index = generationBlocks.findIndex(block => block.fields.some(id => id === 'worldbook'
    ? (current.worldbook?.entries?.length ?? 0) < worldbookTarget : typeof current[id] !== 'string' || !current[id].trim()));
  return index < 0 ? { complete: true } : { complete: false, step: index + 1, ...generationBlocks[index],
    ...(index === 2 ? { worldbookTarget, worldbookCount: current.worldbook?.entries?.length ?? 0,
      batchSize: 13, ...(requireVariables ? { fields: ['worldbook', 'uiTemplates'] } : { optionalFields: ['uiTemplates'] }) } : {}) };
}
// A title can already belong to several original rows. Only those same
// rows may keep sharing it after an in-place edit or an append.
function worldbookTitleCheck(prior) {
  const firstSlot = new Map();
  return (entry, index) => {
    const title = stWorldbookTitle(entry);
    if (!title) return;
    const first = firstSlot.get(title);
    if (first === undefined) firstSlot.set(title, index);
    else if (stWorldbookTitle(prior?.[first]) !== title || stWorldbookTitle(prior?.[index]) !== title)
      throw hostError('AGENT_PROPOSAL_INVALID', '本批造成世界书标题重复，请换用可区分的标题。');
  };
}

// Only the declared source owns these slots. Never classify a title in a second book.
const packedLayout = Symbol('ST working-copy layout');
const mirrorBasis = Symbol('ST regex review basis');
const mirrorChanged = () => Object.assign(reviewChanged(), { beforeWrite: true });
const markerInfo = (layout, path, index) => layout?.markers.has(index) && isDeepStrictEqual(layout.path, path)
  ? { editable: false, localWorldbookRow: { kind: 'marker', sourceIndex: index } } : undefined;

const sourceRows = rows => Array.isArray(rows) ? rows : Object.values(rows ?? {});
function rejectMarker() {
  throw Object.assign(hostError('WORKSHOP_LOCAL_WORLDBOOK_READONLY', '这是只读装载标记，请选择原生条目。'),
    { beforeWrite: true, recoverableTool: true });
}
function markReadOnly(block) {
  block.editable = false;
  for (const child of block.children ?? []) markReadOnly(child);
}

function readableBooks(card, layout) {
  const books = describeOriginalWorldbooks(card);
  if (!layout) return books;
  const value = sourceValue(card, layout.path);
  const main = { path: [...layout.path], value, entries: sourceRows(value?.entries), error: null };
  return [main, ...books.filter(book => book.value !== undefined && !isDeepStrictEqual(book.path, layout.path))];
}

function mergeSourceBook(source, batch, layout) {
  const { card } = source, body = card.data ?? card;
  const path = card.data ? ['data', 'character_book'] : ['character_book'];
  const markers = isDeepStrictEqual(layout?.path, path) ? layout.markers : undefined;
  if (layout && (!markers || !Array.isArray(body.character_book?.entries)))
    throw hostError('AGENT_PROPOSAL_INVALID', '批次只接受主书条目数组。请核对原容器，不要重建世界书。');
  const book = mergeWorkshopWorldbook(body.character_book, batch, { existingCard: true, markers });
  if (markers) {
    const next = { ...body, character_book: book };
    assertWorkshopLocalWorldbookEdit(card, card.data ? { ...card, data: next } : next);
  }
  return book;
}

/** Merge only this batch; no previous entry bodies need to cross the model boundary. */
export function mergeWorkshopWorldbook(book = { entries: [] }, batch, { existingCard = false, markers } = {}) {
  fields(batch, ['operation', 'entries']);
  if (!['append', 'upsert', 'patch'].includes(batch.operation) || !Array.isArray(batch.entries) || !batch.entries.length)
    throw hostError('AGENT_PROPOSAL_INVALID', '世界书批次需要 append/upsert/patch 和非空 entries');
  const next = structuredClone(book), entries = next.entries ??= [];
  const slots = new Map(), occupied = new Set(), incoming = new Set();
  for (const [index, entry] of entries.entries()) {
    if (entry.id != null && (!markers?.has(index) || !slots.has(String(entry.id)))) slots.set(String(entry.id), index);
    if (entry.id != null || existingCard) occupied.add(String(entry.id ?? index));
    if (existingCard && entry.uid != null) occupied.add(String(entry.uid));
    if (existingCard && entry.sourceId != null) occupied.add(String(entry.sourceId));
  }
  const explicit = new Set(batch.entries.filter(row => row?.id !== undefined).map(row => String(row.id)));
  let nextId = 0;
  function allocate() {
    while (occupied.has(String(nextId)) || explicit.has(String(nextId))) nextId++;
    return nextId++;
  }
  // New-card batches assign IDs as they build the book. In an existing work
  // a missing ID belongs to the author; the directory index is read-only.
  if (!existingCard && batch.operation === 'append') for (const entry of entries) {
    if (entry.id === undefined) entry.id = allocate();
    occupied.add(String(entry.id));
  }
  for (const change of batch.entries) {
    if (!change || typeof change !== 'object' || Array.isArray(change)) throw hostError('AGENT_PROPOSAL_INVALID', '世界书条目须为对象');
    let id = change.id;
    if (id === undefined) {
      if (batch.operation === 'patch') throw hostError('AGENT_PROPOSAL_INVALID', 'patch 须指定已有条目 id');
      id = allocate();
    }
    if (incoming.has(String(id))) throw hostError('AGENT_PROPOSAL_INVALID', '本批世界书 id 重复');
    incoming.add(String(id));
    const index = slots.get(String(id)) ?? -1;
    if (markers?.has(index)) rejectMarker();
    if (batch.operation === 'patch' && index < 0)
      throw hostError('AGENT_PROPOSAL_INVALID', 'patch 须命中已有 id');
    if ((batch.operation === 'append' || index < 0) && occupied.has(String(id)))
      throw hostError('AGENT_PROPOSAL_INVALID', '新增条目不能占用原有编号，请换 ID 或交给宿主分配。');
    if (['keys', 'secondary_keys'].some(key => Object.hasOwn(change, key) && !Array.isArray(change[key])))
      throw hostError('AGENT_PROPOSAL_INVALID', '批次主副键须为数组');
    if (index >= 0) {
      entries[index] = writeWorldbookFields(entries[index], { ...structuredClone(change), id: entries[index].id });
    } else {
      const entry = writeWorldbookFields({ constant: false }, { ...structuredClone(change), id });
      const absent = key => !Object.hasOwn(entry, key) && !Object.hasOwn(entry.extensions ?? {}, key);
      if (['keys', 'key'].every(absent)) entry.keys = [];
      if (['enabled', 'disable', 'disabled'].every(absent)) entry.enabled = true;
      entries.push(entry);
    }
    occupied.add(String(id));
  }
  // Validate the effective values without serializing a second spelling.
  const native = markers ? entries.filter((_, index) => !markers.has(index)) : entries;
  if (native.length || !markers) validateWorldbookEntries(native.map(entry => {
    const keys = entry.keys ?? entry.key ?? entry.extensions?.keys ?? entry.extensions?.key;
    const secondary = entry.secondary_keys ?? entry.keysecondary ?? entry.secondaryKeywords;
    if (secondary != null && !Array.isArray(secondary) && typeof secondary !== 'string')
      throw hostError('AGENT_PROPOSAL_INVALID', '世界书副键格式不正确');
    return { ...entry, keys: typeof keys === 'string' ? primaryTerms(entry) : keys,
      enabled: Object.hasOwn(entry, 'enabled') ? entry.enabled : entryEnabled(entry) };
  }));
  const ids = new Set(), checkTitle = worldbookTitleCheck(existingCard ? book.entries : undefined);
  for (const [index, entry] of entries.entries()) {
    if (markers?.has(index)) continue;
    const id = String(entry.id);
    if (entry.id !== undefined && ids.has(id))
      throw hostError('AGENT_PROPOSAL_INVALID', '世界书 id 重复，请按原书序号核对条目。');
    if (entry.id !== undefined) ids.add(id);
    checkTitle(entry, index);
    const primary = primaryTerms(entry).map(key => key.trim()), secondary = secondaryTerms(entry);
    if (!Array.isArray(secondary) || secondary.some(key => typeof key !== 'string' || !key.trim()) ||
      new Set(primary).size !== primary.length || new Set(secondary).size !== secondary.length || secondary.some(key => primary.includes(key.trim())))
      throw hostError('AGENT_PROPOSAL_INVALID', '同一世界书条目的主副键须非空且不重复；不同条目可共享触发词');
  }
  return next;
}

function batchKeyWarnings(book, touchedEntries) {
  const literalKeys = entry => (entry.extensions?.use_regex ?? entry.extensions?.useRegex ?? entry.use_regex ?? entry.useRegex) === true
    ? [] : primaryTerms(entry).map(key => key.trim());
  const touched = new Set(touchedEntries.flatMap(literalKeys).map(key => key.toLocaleLowerCase()));
  const groups = new Map();
  for (const [index, entry] of book.entries.entries()) for (const key of new Set(literalKeys(entry))) {
    const normalized = key.toLocaleLowerCase();
    if (!touched.has(normalized)) continue;
    if (!groups.has(normalized)) groups.set(normalized, { key, entryIds: new Set() });
    groups.get(normalized).entryIds.add(entry.id ?? index);
  }
  return [...groups.values()].filter(row => row.entryIds.size >= 6 || Array.from(row.key).length === 1)
    .map(row => ({ key: row.key, hitCount: row.entryIds.size, entryIds: [...row.entryIds],
      suggestion: '建议改用更具体组合词或移入次级关键词 secondaryKeys' }));
}
// id 保留旧查询键。序号始终来自原数组，不从筛选页或 ID 推算。
const entryLocation = (entry, index) => ({ id: entry.id ?? index, sourceId: entry.id ?? null, entryNumber: index + 1 });
function checkEntryNumber(entryNumber) {
  if (!Number.isSafeInteger(entryNumber) || entryNumber < 1)
    throw Object.assign(hostError('AGENT_DRAFT_READ', '请使用从 1 开始的原书序号'), { recoverableTool: true });
}
const directoryEntry = (entry, index) => ({ ...entryLocation(entry, index),
  comment: entry.comment ?? entry.name ?? '', keys: primaryTerms(entry), secondary_keys: secondaryTerms(entry),
  constant: entry.constant ?? false, enabled: entryEnabled(entry), chars: entry.content?.length ?? 0 });
export function summarizeWorkshopCard(result) {
  const book = result.fields?.worldbook;
  if (!Array.isArray(book?.entries) || book.entries.length < 40 && JSON.stringify(book).length < 16000) return result;
  return { ...result, fields: { ...result.fields, worldbook: { ...book, entries: book.entries.map(directoryEntry),
    summaryOnly: true, total: book.entries.length } },
    reading: '世界书为目录摘要，正文用 read_worldbook_entries；增补用 propose_worldbook_batch，不要把目录当正文覆盖原书。' };
}
function validateWorldbookEntries(entries) {
  if (!Array.isArray(entries) || entries.length < 1 || entries.some(entry =>
    !entry || typeof entry.content !== 'string' || !entry.content.trim() || !Array.isArray(entry.keys) ||
    entry.keys.some(key => typeof key !== 'string' || !key.trim()) ||
    (entry.constant !== undefined && typeof entry.constant !== 'boolean') ||
    typeof entry.enabled !== 'boolean'))
    throw hostError('AGENT_PROPOSAL_INVALID', '世界书至少一条，每条需要非空正文、keys 字符串数组和明确 enabled（constant 若填写须为布尔值）');
}
function assertGenerationFields(block, changes) {
  if (!block.complete && changes.some(change => ![...block.fields, ...(block.optionalFields ?? [])].includes(change.id)))
    throw hostError('AGENT_PROPOSAL_INVALID', `本步只生成 ${block.fields.join('/')}，其余字段在后续步骤生成`);
  // Omission preserves the original list. Only an explicit empty list clears it.
  for (const { id, value } of changes) {
    if (id === 'alternateGreetings' && (!Array.isArray(value) || value.some(text => typeof text !== 'string' || !text.trim())))
      throw hostError('AGENT_PROPOSAL_INVALID', '备选开场可省略或传空数组；提供时每项须为非空字符串');
  }
}
function validateGeneration(block, next, requireVariables) {
  if (requireVariables && (block.step >= 3 || block.complete)) {
    const compiled = compileLegacyWorkshopCard(next);
    if (!compiled.templates.length || !compiled.templates.some(template => template.fields.some(field => field.field === 'turn' && field.type === 'integer' && field.initial === 0)))
      throw hostError('AGENT_VARIABLE_DECLARATION_REQUIRED', '未完成：新卡需要启用的变量声明，turn为整数且初值0；明确不要数值时先记录原话。');
    renderLegacyWorkshopPanels(compiled);
    const rules = next.data.character_book?.entries.filter(entry => entry.constant && entryEnabled(entry)) ?? [];
    if (!rules.some(entry => entry.content.includes('<ui_template_updates>') && compiled.templates.every(template => entry.content.includes(template.id)) &&
        ['at_depth', 'atDepth', 4].includes(entry.extensions?.position ?? entry.position) && (entry.extensions?.depth ?? entry.depth) === 0))
      throw hostError('AGENT_VARIABLE_PROTOCOL_REQUIRED', '未完成：世界书需要启用的常驻变量更新协议，引用当前模板id和ui_template_updates，position:at_depth、depth:0，放在本轮输入后，不埋在人设前。');
    if ((block.step === 4 || block.complete) && !next.data.mes_example.includes('<ui_template_updates>'))
      throw hostError('AGENT_VARIABLE_EXAMPLE_REQUIRED', '未完成：示例对话需要演示一次实际事件后的变量更新。');
  }
  // 四块完成后仍可增补世界书、模板、正则与助手脚本；继续校验完整卡和原审批合同。
  if (block.complete) return validateNewCard(next);
  const current = values(next, { runtimeId: 'sillytavern' });
  for (const id of block.fields) {
    if (id === 'worldbook') {
      validateWorldbookEntries(current.worldbook?.entries);
    } else if (id === 'uiTemplates') {
      if (!templatesOf(next).length) throw hostError('AGENT_VARIABLE_DECLARATION_REQUIRED', '未完成：本步需要变量模板。');
    } else if (typeof current[id] !== 'string' || !current[id].trim())
      throw hostError('AGENT_PROPOSAL_INVALID', `本步需要完整 ${id} 字段`);
  }
}
function validateNewCard(card) {
  for (const id of NEW_CARD_FIELDS_02) if (typeof card.data[id] !== 'string' || !card.data[id].trim())
    throw hostError('AGENT_PROPOSAL_INVALID', `新卡需要完整 ${id} 字段`);
  validateWorldbookEntries(card.data.character_book?.entries);
}
const editingScope = scope => ({ ...scope, kind: 'card' });
const values = (card, scope) => Object.fromEntries(projectEditingFields(editingScope(scope), card)
  .filter(row => row.present).map(row => [row.id, row.value]));
const draftOf = card => createSourceDraft(card);
const templatesOf = card => originalUiTemplatePaths(card).map(path => ({ path,
  entries: readOriginalDraftSection({ card }, 'card', path) }));
const linkedTemplatePaths = containers => containers
  .filter(row => isDeepStrictEqual(row.entries, containers[0].entries)).map(row => row.path);

function templateSourcesChanged(before, after) {
  const paths = originalUiTemplatePaths(before);
  return !isDeepStrictEqual(paths, originalUiTemplatePaths(after)) ||
    paths.some(path => !isDeepStrictEqual(sourceValue(before, path), sourceValue(after, path)));
}

// A compiler failure can hide every dependent check. Absence in that case
// is not proof that a protocol, binding or script has been repaired.
function compareTechnicalIssues(original, candidate) {
  const interrupted = issue => issue.kind === 'template-error' && !issue.paths?.length;
  const dependent = issue => issue.kind === 'template-update-protocol-missing' ||
    issue.kind === 'template-update-protocol-error' || issue.kind === 'template-update-protocol-probability' ||
    issue.kind === 'template-action-or-script-missing' || issue.kind === 'template-unbound-path' ||
    (issue.kind === 'template-error' && !interrupted(issue));
  const originalStopped = original.some(interrupted), candidateStopped = candidate.some(interrupted);
  // Index by provenance for large books. Only the full diagnostic can match,
  // and one occurrence may account for at most one candidate issue.
  const location = row => JSON.stringify([row.kind, row.templateId, row.paths, row.field, row.entryIndex, row.entryId, row.case]);
  const locations = new Map(), matched = new Set();
  for (const [index, issue] of original.entries()) {
    const key = location(issue);
    if (!locations.has(key)) locations.set(key, new Set());
    locations.get(key).add(index);
  }
  const existing = [], added = [], uncertain = [], resolved = [], unverified = [];
  for (const [index, issue] of candidate.entries()) {
    if (originalStopped && (dependent(issue) || interrupted(issue))) {
      uncertain.push(index);
      continue;
    }
    const candidates = locations.get(location(issue));
    let found = false;
    for (const prior of candidates ?? []) {
      if (!isDeepStrictEqual(original[prior], issue)) continue;
      candidates.delete(prior);
      matched.add(prior);
      found = true;
      break;
    }
    if (found) existing.push(index);
    else added.push(index);
  }
  for (const [index, issue] of original.entries()) {
    if (matched.has(index)) continue;
    if (candidateStopped && (dependent(issue) || interrupted(issue))) unverified.push(issue);
    else resolved.push(issue);
  }
  return { existing, added, uncertain, resolved, unverified };
}
// Check the original, not just the candidate: a replacement could erase evidence of a conflict.
function checkLegacyTemplateMirrors(containers) {
  const active = row => row?.id != null && row.enabled !== false && !row.disabled;
  const originals = new Map();
  for (const { path, entries } of containers) if (path.at(-1) === legacyUiTemplateKey)
    for (const row of entries) if (active(row)) originals.set(row.id, JSON.stringify(row));
  if (!originals.size) return;
  for (const { entries } of containers) for (const row of entries) {
    if (active(row) && originals.has(row.id) && originals.get(row.id) !== JSON.stringify(row))
      throw hostError('LEGACY_WORKSHOP_TEMPLATE_CONFLICT', '同ID模板镜像声明不一致，请先核对原稿');
  }
}
const cardFields = (card, scope) => {
  const result = values(card, scope), templates = templatesOf(card);
  if (scope.runtimeId === 'agent-tavern' && Array.isArray(result.worldbook))
    result.worldbook = projectAtWorldbook(card, result.worldbook);
  if (templates.length) result.uiTemplates = templates[0].entries;
  return result;
};

// Bind cases to the actual rows seen by the checker, not to titles or display order.
function selectionChecks(entries, { worldbookCases, buttonRequirements }, result) {
  if (!Array.isArray(entries) || entries.length < 2 || !worldbookCases?.length) return;
  const checked = result.worldbook[0]?.entries;
  if (checked?.length !== entries.length || checked.some((row, index) =>
    row.entryIndex !== index || row.entryId !== (entries[index].id ?? index))) return;
  const positions = new Map(checked.map(row => [row.entryId, row.entryIndex]));
  if (positions.size !== entries.length || worldbookCases.some(test => !positions.has(test.entryId) ||
      typeof test.expectedInjected !== 'boolean' || !Array.isArray(test.messages))) return;
  return structuredClone({ buttonRequirements, cases: worldbookCases.map(test => ({ index: positions.get(test.entryId), test })) });
}

// 整卡静态检查每次都跑。待批组未写入时延后该组用例；用户拒绝后不拿该组的拟议触发约束手改。
function checksForEdit(before, proposed, changes, checks) {
  const { worldbookCases, buttonRequirements } = checks ?? {};
  const entries = card => {
    const book = card.stCompatibility?.worldbook ?? card.data?.character_book ?? card.character_book;
    return new Map(Object.values(book?.entries ?? {}).map((entry, index) => [entry.id ?? index, entry]));
  };
  const originalOpening = (before.data ?? before).first_mes;
  const openingChanged = originalOpening !== (proposed.data ?? proposed).first_mes;
  const deferred = new Map();
  if (worldbookCases?.length) {
    const original = entries(before), target = entries(proposed);
    for (const { entryId } of worldbookCases) {
      if (!isDeepStrictEqual(original.get(entryId), target.get(entryId))) deferred.set(entryId, original.get(entryId));
    }
  }
  const targetOf = worldbookEditTargets(changes.find(change => change.id === 'worldbook')?.value);
  const rejected = new Set();
  const isWholeBook = diff => diff.some(({ path }) => path[0] === 'worldbook' && (path.length === 1 || path.length === 2 && path[1] === 'entries'));
  let openingRejected = false;
  const rejectGroup = diff => {
    if (openingChanged && diff.some(({ path }) => path[0] === 'first_mes')) openingRejected = true;
    if (isWholeBook(diff)) {
      for (const id of deferred.keys()) rejected.add(id);
      return;
    }
    for (const item of diff) {
      const target = targetOf(item.path);
      if (target && deferred.has(target.id)) rejected.add(target.id);
    }
  };
  const forCandidate = (candidate, diff) => {
    // A plain edit can be bound to an edition without a technical preflight.
    if (!checks) return;
    const wholeBook = isWholeBook(diff);
    const approved = new Set(diff.map(item => targetOf(item.path)?.id));
    const actual = deferred.size ? entries(candidate) : null;
    return {
      worldbookCases: worldbookCases?.filter(({ entryId }) => wholeBook || approved.has(entryId) || !deferred.has(entryId) ||
        !rejected.has(entryId) && !isDeepStrictEqual(deferred.get(entryId), actual.get(entryId))),
      buttonRequirements: openingRejected || openingChanged && originalOpening === (candidate.data ?? candidate).first_mes ? undefined : buttonRequirements,
    };
  };
  return { checkedEntryIds: new Set(worldbookCases?.map(test => test.entryId)), forCandidate, rejectGroup };
}

function applyFields(card, scope, changes, { createUiTemplate = false, existingCard = false } = {}) {
  const ordinary = changes.filter(change => change.id !== 'uiTemplates').map(change => change.id === 'worldbook' && change.value?.operation
    ? { ...change, value: mergeWorkshopWorldbook(values(card, scope).worldbook, change.value, { existingCard }) } : change);
  let next = applyEditingChanges(editingScope(scope), card, ordinary).native;
  const template = changes.find(change => change.id === 'uiTemplates');
  if (template) {
    const containers = templatesOf(next);
    checkLegacyTemplateMirrors(containers);
    if (template.delete || !Array.isArray(template.value) || !containers.length && !createUiTemplate)
      throw hostError('AGENT_PROPOSAL_INVALID', '请选择已有 UI 模板并保留原数组结构');
    const draft = draftOf(next);
    if (!containers.length) {
      draft.replaceSection({ path: ['data', 'ui_templates'], value: template.value });
      draft.replaceSection({ path: ['data', 'extensions', 'runtime_environment'],
        value: { ...next.data.extensions?.runtime_environment, family: 'declarative-card' } });
    }
    for (const path of linkedTemplatePaths(containers)) draft.replaceSection({ path, value: template.value });
    next = draft.snapshot().card;
    if (createUiTemplate) compileLegacyWorkshopCard(next);
  }
  return next;
}

/** Use the same complete-source working-copy owner as the four manual panels. */
export function createWorkshopAgentPorts02({ workingCards, editingCards = workingCards, agentTavern = false, assertAccess, isCurrent = () => true,
  captureTrialBasis }) {
  const ports = new Map();
  const read = async scope => {
    assertAccess(scope);
    const target = { runtimeId: scope.runtimeId, workId: scope.workId };
    // 助手只消费内容。由工作副本宿主逐次验源，避免每次查条目或核对差异都重新封装 PNG。
    return scope.runtimeId === 'sillytavern' ? editingCards.read(target, { includePng: false }) : editingCards.read(target);
  };
  const milestonePorts = (owner, scope) => Object.fromEntries([
    'saveMilestone', 'listMilestones', 'rollbackToMilestone',
  ].filter(method => typeof owner[method] === 'function').map(method => [method, async (input = {}) => {
    assertAccess(scope);
    return owner[method]({ ...input, scope });
  }]));
  // Only ordinary editors share this stop across conversations. Polling
  // proposals must not decode twenty full card snapshots on every read.
  function checkpointPorts(owner, scope) {
    if (!owner.pendingCheckpoint || !owner.releaseCheckpoint) return {};
    let cache;
    return {
      async pendingCheckpoint() {
        assertAccess(scope);
        const generation = await owner.draftGeneration?.({ scope });
        if (generation != null && cache?.generation === generation) return cache.pending;
        const pending = await owner.pendingCheckpoint({ scope });
        cache = { generation, pending };
        return pending;
      },
      releaseCheckpoint(input) {
        assertAccess(scope);
        return owner.releaseCheckpoint({ ...input, scope });
      },
    };
  }
  return Object.freeze({
    createBlankDraftPort(scope, { isCurrent: projectCurrent = isCurrent, guided = false, restored, onProgress: saveProgress, interactions, readGuidedHistory } = {}) {
      assertAccess(scope);
      const existing = ports.get(scope.workId);
      if (scope.runtimeId !== 'sillytavern' || existing && !(restored && (existing.editCard || !existing.isCurrent())))
        throw hostError('AGENT_PROPOSAL_INVALID', '新作需要独立空卡身份');
      let observed, reviewRequestId, briefConfirmed = false, sourceMessages, variableMode = 'none', inputRecorded, inputNeedsRecord, technicalValidation;
      let canEditManually = !guided, playStyleHistory = [];
      const decisions = {}, briefFields = ['topic', 'relationships', 'worldRules', 'playStyle'];
      let answerSources = answerTexts(restored?.answeredQuestions ?? []);
      const useAnswers = questions => {
        const next = answerTexts(questions);
        if (!isDeepStrictEqual(next, answerSources)) technicalValidation = undefined;
        answerSources = next;
      };
      const hasSource = value => sourceMessages?.some(text => text.includes(value)) || answerSources.some(text => text.includes(value));
      // A quote identifies a selection, not every occurrence of matching words.
      // Ambiguous or question-derived choices never retire an author request.
      function styleQuote(text, through = sourceMessages.length - 1) {
        if (typeof text !== 'string' || !text.trim()) return;
        let found;
        for (const [message, line] of sourceMessages.entries()) {
          if (message > through) break;
          const start = line.indexOf(text);
          if (start < 0) continue;
          if (found || start !== line.lastIndexOf(text)) return;
          found = { message, start, text };
        }
        return found;
      }
      const onProgress = saveProgress && (event => saveProgress({ ...event,
        ...(playStyleHistory.length && { playStyleHistory }) }));
      if (restored) {
        sourceMessages = restored.userMessages;
        if (Object.entries(restored.decisions).some(([key, value]) => !briefFields.includes(key) || typeof value !== 'string' ||
          !value.trim() || !hasSource(value)) ||
          restored.confirmed && !briefFields.every(key => restored.decisions[key]) ||
          restored.canEditManually && (!restored.confirmed || restored.revision < 4) ||
          restored.variableMode !== undefined && !['enabled', 'none'].includes(restored.variableMode))
          throw hostError('CREATOR_DIALOGUE_STORAGE', '引导记录缺少对应用户原话、已确认简报或草稿版本');
        for (const key of briefFields) if (restored.decisions[key]) decisions[key] = restored.decisions[key];
        const history = restored.playStyleHistory;
        // A confirmation can quote the new choice again. Resolve each saved
        // position against the messages available when it was selected.
        if (guided && readGuidedHistory && sourceMessages && Array.isArray(history) && history.length > 1 &&
            history.at(-1)?.text === decisions.playStyle && history.every((quote, i) => quote &&
              (!i || quote.message > history[i - 1].message) && isDeepStrictEqual(quote, styleQuote(quote.text, quote.message))))
          playStyleHistory = history;
        briefConfirmed = restored.confirmed;
        variableMode = restored.variableMode ?? 'none';
        canEditManually = restored.canEditManually;
        // Only a completed review from a previous turn is eligible for a NEW confirmation.
        if (briefFields.every(key => decisions[key])) reviewRequestId = randomUUID();
      }
      const requiredCreatorNotes = () => sourceMessages?.length && briefConfirmed
        ? ['用户已确认的创作要求', `首轮原话：${sourceMessages[0]}`,
          ...briefFields.map(key => `${key}：${decisions[key]}`)].join('\n') : undefined;
      const readBrief = () => ({ phase: briefConfirmed ? 'draft' : briefFields.find(key => !decisions[key]) ?? 'review',
        decisions: structuredClone(decisions), confirmed: briefConfirmed, required: guided, canEditManually,
        ...(sourceMessages ? { userMessages: [...sourceMessages], variableMode, requiredCreatorNotes: requiredCreatorNotes() } : {}) });
      const requireVariables = () => guided && sourceMessages !== undefined && variableMode !== 'none';
      const requested = test => sourceMessages?.some(test) || answerSources.some(text => test(answerRequest(text)));
      const worldbookTarget = () => requested(text => /(?:100|百条|百个|80.{0,8}120)/u.test(text) && /世界书/u.test(text)) ? 100 : 1;
      const asksButtons = text => /按钮|可点击/u.test(text);
      const needsButtons = () => {
        if (!playStyleHistory.length) return requested(asksButtons);
        if (Object.values(decisions).some(asksButtons) || answerSources.some(text => asksButtons(answerRequest(text)))) return true;
        // userMessages coalesces adjacent repeats. The project log does not:
        // an independently repeated request still needs a working button.
        const authors = readGuidedHistory().filter(row => row.role === 'user').map(row => row.text);
        if (manualRound?.input) authors.push(manualRound.input);
        const sources = authors.filter((line, i) => line !== authors[i - 1]);
        if (playStyleHistory.some(({ message }) => sources[message] !== sourceMessages[message])) return requested(asksButtons);
        const retired = new Map();
        for (const quote of playStyleHistory.slice(0, -1)) {
          if (!asksButtons(quote.text)) continue;
          const matches = authors.filter(line => line.includes(quote.text));
          if (matches.length !== 1 || matches[0] !== sourceMessages[quote.message]) return true;
          retired.set(quote.message, quote);
        }
        return sourceMessages.some((line, i) => {
          const quote = retired.get(i);
          return quote ? asksButtons(line.slice(0, quote.start)) || asksButtons(line.slice(quote.start + quote.text.length))
            : asksButtons(line);
        });
      };
      const technicalBlock = source => guided && (source.generation.complete || source.generation.step >= 3 || source.generation.step === 2 && needsButtons());
      const revisionNeedsCheck = (source, proposal) => proposal.technicalValidationId !== undefined ||
        source.generation.step === 4 || source.generation.step === 3 && needsButtons();
      const checkSavedDependencies = (source, card, revising) => {
        if (requiredCreatorNotes() && !card.data.creator_notes.includes(requiredCreatorNotes()))
          throw hostError('AGENT_AUTHORING_REQUIREMENTS_MISSING', '未提交：作者说明缺少首轮原话与已确认要求，请完整保留requiredCreatorNotes，再写使用说明。');
        // Step four has a committed book, but no example yet. Check only the former.
        if (revising && source.generation.step === 4) validateGeneration({ step: 3, fields: ['worldbook'] }, card, requireVariables());
      };
      const unsavedError = (error, proposal, source) => Object.assign(error, { recoverableTool: true,
        revision: source.revision, unsavedBlock: structuredClone(proposal.changes), generation: source.generation,
        duplicateIds: proposal.changes.filter((change, index, rows) => rows.findIndex(row => row.id === change.id) !== index).map(row => row.id) });
      const validateProposal = (source, proposal, ticket = technicalValidation) => {
        try {
          if (guided && (!proposal.changes.length || proposal.changes.some(change => Object.hasOwn(change, 'delete') ||
            !Object.hasOwn(change, 'value'))))
            throw hostError('AGENT_PROPOSAL_INVALID', '引导制卡需要本步字段和值，不接受删除。');
          if (guided && new Set(proposal.changes.map(change => change.id)).size !== proposal.changes.length)
            throw hostError('NATIVE_EDIT_FIELD', '字段重复，请按 duplicateIds 合并本步修改后重新提交。');
          const revising = Object.hasOwn(proposal, 'reviseSaved');
          const block = revising ? revisionBlock(source, scope.workId, proposal) : source.generation;
          assertGenerationFields(block, proposal.changes);
          const next = applyFields(source.card, scope, proposal.changes, { createUiTemplate: true });
          checkGeneratedScripts(source.card, next);
          checkSavedDependencies(source, next, revising);
          validateGeneration(block, next, requireVariables());
          const needsCheck = revising ? revisionNeedsCheck(source, proposal) : technicalBlock(source);
          if ((needsCheck || technicalDelta(source.card,next)) &&
              (!ticket || Date.now() >= ticket.expires || proposal.technicalValidationId !== ticket.id ||
              ticket.revision !== source.revision || !isDeepStrictEqual(ticket.card, next) || !ticket.passed))
            throw hostError('AGENT_TECH_VALIDATION_REQUIRED', '技术未完成：先用validate_card_tech检验本次changes，读到通过结果后，下一次提案携带technicalValidationId；修改后重新验证。');
          return next;
        } catch (error) { throw unsavedError(error, proposal, source); }
      };
      const assertBrief = () => {
        if (guided && !briefConfirmed) throw Object.assign(hostError('AGENT_AUTHORING_BRIEF_REQUIRED', '先引导确定题材、角色关系、世界规则和玩法，展示简报并等待下一轮用户认可，再分块出卡'), { recoverableTool: true });
      };
      const readBlank = async () => {
        assertAccess(scope);
        const stored = await workingCards.readStored(scope);
        const source = stored ?? { card: blankCard(), revision: 0 };
        const generation = generationOf(source.card, requireVariables(), worldbookTarget());
        // The committed lock wins over a stale dialogue record, in both directions.
        // Older projects only have the fourth-block completion check.
        if (guided && source.guided) canEditManually = source.guided.canEditManually;
        else if (restored && briefConfirmed && generation.complete && source.revision > restored.revision && source.revision >= 4)
          canEditManually = true;
        restored = undefined;
        if (!guided) return { ...source, generation, authoring: readBrief() };
        const { edit, milestones, ...visible } = source;
        return { ...visible, generation, authoring: readBrief() };
      };
      const evaluateTech = async (source, input) => {
        const revising = Object.hasOwn(input, 'reviseSaved');
        const proposal = { changes: input.changes ?? [], ...(revising && { reviseSaved: input.reviseSaved }) };
        let card;
        try {
          if (revising) revisionBlock(source, scope.workId, proposal);
          else if (guided) assertGenerationFields(source.generation, proposal.changes);
          card = applyFields(source.card, scope, proposal.changes, { createUiTemplate: true });
          checkGeneratedScripts(source.card,card);
          if (revising) checkSavedDependencies(source, card, true);
        }
        catch (error) { throw unsavedError(error, proposal, source); }
        const result = await validateCardTech(card, input);
        const touchesWorldbook = proposal.changes.some(change => change.id === 'worldbook');
        if (!revising && technicalBlock(source) && (source.generation.step === 3 || touchesWorldbook) &&
            !(input.worldbookCases?.some(row => row.expectedInjected === true) && input.worldbookCases.some(row => row.expectedInjected === false)))
          result.issues.push({ kind: 'worldbook-cases-missing', missing: '提交或修改世界书时须提供需求中的命中与不命中完整历史，entryId和expectedInjected' });
        if (needsButtons() && (source.generation.step >= (revising ? 3 : 2) || source.generation.complete) && !input.buttonRequirements?.length)
          result.issues.push({ kind: 'button-requirements-missing', missing: '用户要求了按钮，请列出准确文案、填入文本与fill/send动作' });
        const { generation } = source;
        // Partial checks need not constitute a submittable block. For a full
        // interactive block, check the same merged candidate as the writer.
        if (!result.issues.length && requireVariables() && [3, 4].includes(generation.step) &&
            generation.fields.every(id => proposal.changes.some(change => change.id === id && Object.hasOwn(change, 'value')))) {
          try { validateGeneration(generation, card, true); }
          catch (error) {
            if (!['AGENT_VARIABLE_DECLARATION_REQUIRED', 'AGENT_VARIABLE_PROTOCOL_REQUIRED',
              'AGENT_VARIABLE_EXAMPLE_REQUIRED', 'AGENT_PROPOSAL_INVALID'].includes(error.code)) throw error;
            result.issues.push({ kind: 'guided-generation', code: error.code, missing: error.message });
          }
        }
        result.passed = result.issues.length === 0;
        const ticket = { id: randomUUID(), expires: Date.now() + 900_000, revision: source.revision,
          card: structuredClone(card), passed: result.passed };
        if (guided && result.passed && generation.step === 3 && generation.worldbookCount === 0 &&
            card.data.character_book?.entries?.length > generation.worldbookTarget)
          ticket.checks = selectionChecks(card.data.character_book.entries, input, result);
        return { result, ticket };
      };
      const guidedFirstStep = source => guided && !source.authoring.canEditManually && source.generation.step === 1;
      // An unapproved block lives only in the current manual round, never in the draft or transcript.
      let manualRound;
      const offerNotesRepair = (error, proposal) => {
        if (!manualRound || error.code !== 'AGENT_AUTHORING_REQUIREMENTS_MISSING' || !guidedFirstStep(observed) ||
            proposal.reviseSaved || !observed.authoring.confirmed || !requiredCreatorNotes()) return;
        const { changes } = proposal;
        if (!observed.generation.fields.every(id => id === 'creator_notes' || changes.some(change =>
          change.id === id && typeof change.value === 'string' && change.value.trim()))) return;
        const repairId = randomUUID();
        manualRound.repair = { repairId, changes: structuredClone(changes), revision: observed.revision, authoring: observed.authoring };
        error.repairId = repairId;
        error.message += ' 若其余四栏仍符合作者意图，用 propose_creator_notes_repair 传 repairId 和 summary，只补备注并提交整块待审。';
      };
      const selectionAvailable = proposal => Boolean(technicalValidation?.checks && Date.now() < technicalValidation.expires &&
        technicalValidation.id === proposal.technicalValidationId && proposal.changes.length === 1 &&
        proposal.changes[0].id === 'worldbook' && !proposal.changes[0].value?.operation &&
        Array.isArray(proposal.changes[0].value?.entries));
      const guidedEditor = guided ? {
        readGuidedHistory,
        selectionAvailable,
        async prepareNotesRepair({ repairId, notes }) {
          const repair = manualRound?.repair;
          const stale = () => Object.assign(hostError('AGENT_DRAFT_CHANGED', '退回候选已失效，请核对当前稿和本轮作者要求'), { recoverableTool: true });
          if (!repair || repair.repairId !== repairId || !projectCurrent()) throw stale();
          const source = await readBlank();
          if (manualRound?.repair !== repair || !projectCurrent() || source.revision !== repair.revision ||
              !guidedFirstStep(source) || !isDeepStrictEqual(source.authoring, repair.authoring)) throw stale();
          manualRound.repair = undefined;
          const changes = repair.changes;
          let target = changes.find(change => change.id === 'creator_notes');
          if (!target) {
            target = { id: 'creator_notes', value: '' };
            changes.push(target);
          }
          const usage = notes ?? target.value;
          target.value = source.authoring.requiredCreatorNotes + (usage ? '\n' + usage : '');
          return { changes, revision: repair.revision };
        },
        async prepareWorldbookSelection(proposal, revision, keep) {
          const original = technicalValidation;
          const source = await readBlank();
          if (source.revision !== revision || source.generation.step !== 3 || !selectionAvailable(proposal))
            throw hostError('AGENT_DRAFT_CHANGED', '草稿或检查依据已变化，请重读当前提案');
          assertBrief();
          const [change] = proposal.changes;
          const positions = new Map();
          const entries = change.value.entries.filter((_, index) => {
            if (!keep.has(index + 1)) return false;
            positions.set(index, positions.size);
            return true;
          });
          if (entries.length < source.generation.worldbookTarget ||
              new Set(entries.map((entry, index) => entry.id ?? index)).size !== entries.length)
            throw hostError('AGENT_TECH_VALIDATION_REQUIRED', '请保留足够的条目并确保检查编号仍能唯一定位');
          // The validator uses a zero-based fallback for id-less rows. Move the case,
          // not the entry: never write a synthesized ID into the author's book.
          const worldbookCases = original.checks.cases.filter(({ index }) => positions.has(index)).map(({ index, test }) => {
            const next = positions.get(index);
            return { ...test, entryId: entries[next].id ?? next };
          });
          const changes = [{ id: 'worldbook', value: { ...change.value, entries } }];
          const { ticket } = await evaluateTech(source, { changes, worldbookCases, buttonRequirements: original.checks.buttonRequirements });
          if (!ticket.passed) throw hostError('AGENT_TECH_VALIDATION_REQUIRED', '所选条目未通过原技术检查，请保留依赖和正反用例后再试');
          const next = { summary: '保留世界书中的 ' + entries.length + ' 条设定', changes, technicalValidationId: ticket.id };
          validateProposal(source, next, ticket);
          // No mutation until the bridge rechecks the owner, grant, pending ID and revision.
          return { proposal: next, commit() {
            if (original !== technicalValidation || !selectionAvailable(proposal) || Date.now() >= ticket.expires)
              throw hostError('AGENT_DRAFT_CHANGED', '检查依据已变化，请重新核对待审提案');
            technicalValidation = ticket;
          } };
        },
        async readEditState() {
          assertAccess(scope);
          const source = await workingCards.readStored(scope) ?? { card: blankCard(), revision: 0 };
          const edit = guidedEditReceipt(source), lastUndo = source.guided?.lastUndo;
          return { scope: { ...scope }, card: source.card, revision: source.revision, draftOnly: true,
            ...(edit && { edit }), ...(lastUndo?.revision === source.revision && { lastUndo }) };
        },
        async undoEdit({ expectedRevision, expectedProposalId } = {}) {
          assertAccess(scope);
          if (!projectCurrent()) throw hostError('CREATOR_PROJECT_CLOSED', '请重新打开分步项目');
          const result = await workingCards.undoGuidedEdit({ scope, expectedRevision, expectedProposalId });
          observed = undefined;
          technicalValidation = undefined;
          const source = await readBlank();
          if (source.revision !== result.revision || source.guided?.lastUndo?.proposalId !== expectedProposalId)
            throw hostError('AGENT_DRAFT_READBACK_FAILED', '撤回后版本已变化，请核对当前草稿');
          if (onProgress) await onProgress({ source });
          return result;
        },
      } : {};
      const port = Object.freeze({ isCurrent: projectCurrent, requiresConfirmation: true, isNewCard: true, isGuidedCard: guided, interactions,
        get canEditManually() { return canEditManually; },
        ...guidedEditor,
        ...milestonePorts(workingCards, scope),
        readSource: readBlank,
        ...(workingCards.draftGeneration && { captureTrialBasis() {
          assertAccess(scope);
          return workingCards.draftGeneration({ scope });
        } }),
        // Only the host's one-shot approval path calls this, never a model tool.
        async confirmAutoDraft({ authoring, revision, questions }) {
          const current = workshopQuestions(await interactions.list());
          if (current.pendingInteractions.length || !isDeepStrictEqual(current, questions))
            throw hostError('AGENT_APPROVAL_REQUIRED', '问答已改变，请回答或跳过待答问题，再核对简报并授权');
          // Direct approval has no ordinary round between submitting an answer and computing the next block.
          useAnswers(current.answeredQuestions);
          const source = await readBlank();
          if (!guided || canEditManually || source.generation.complete || source.revision !== revision ||
              !isDeepStrictEqual(source.authoring, authoring) || !['review', 'draft'].includes(authoring.phase))
            throw hostError('CHECKPOINT_STALE', '简报或草稿已改变，请重新核对后授权');
          if (!briefConfirmed) {
            briefConfirmed = true;
            try { await onProgress({ source: { ...source, authoring: readBrief() } }); }
            catch (error) { briefConfirmed = false; throw error; }
          }
          return source.generation;
        },
        beginAuthoringRound(messages, answeredQuestions = []) {
          const previous = { decisions: { ...decisions }, reviewRequestId, briefConfirmed, variableMode, sourceMessages, answerSources, technicalValidation, playStyleHistory };
          if (guided) manualRound = { previous, input: messages.findLast(row => row.role === 'user')?.text };
          useAnswers(answeredQuestions);
          inputRecorded = false;
          inputNeedsRecord = guided && !briefConfirmed && briefFields.includes(readBrief().phase);
          if (!briefConfirmed) {
            const incoming = messages.filter(message => message.role === 'user').map(message => message.text ?? message.content);
            if (guided && readGuidedHistory) {
              // The project logs every turn. Repeating its latest source does not change the brief.
              if (incoming.length !== 1) throw hostError('AGENT_MESSAGES_INPUT', '分步创作每轮只接受一条作者输入');
              if (incoming[0] !== sourceMessages?.at(-1)) sourceMessages = [...(sourceMessages ?? []), incoming[0]];
            } else {
              // Standalone callers may submit a transcript or just the new messages.
              sourceMessages = sourceMessages?.length && !sourceMessages.every((text, i) => incoming[i] === text)
                ? [...sourceMessages, ...incoming] : incoming;
            }
          }
          if (guided) return () => {
            manualRound = undefined;
            for (const key of briefFields) delete decisions[key];
            Object.assign(decisions, previous.decisions);
            ({ reviewRequestId, briefConfirmed, variableMode, sourceMessages, answerSources, technicalValidation, playStyleHistory } = previous);
          };
        },
        async finishAuthoringRound({ proposalCount, messages, text, hasPendingQuestion, pendingDraft }) {
          manualRound = undefined;
          if (inputNeedsRecord && !inputRecorded)
            throw hostError('AGENT_AUTHORING_INPUT_NOT_RECORDED', '本轮选择未记录：助手没有调用简报记录工具，不能把“已记下”当作记录成功；请保留这轮输入。');
          const needsProposal = guided && briefConfirmed && !proposalCount;
          const source = needsProposal || onProgress || (guided && pendingDraft) ? await readBlank() : undefined;
          if (needsProposal && !source.generation.complete && !(await hasPendingQuestion?.()))
            throw hostError('AGENT_AUTHORING_NOT_SUBMITTED', '本轮未提交，尚未保存：没有实际卡片提案，请保留已保存版本并继续制作当前块。');
          if (guided && pendingDraft) text += '\n\n' + guidedDraftNotice(source.card.data, true);
          if (onProgress) await onProgress({ source, messages, text, proposalCount });
          if (guided && pendingDraft) return { text };
        },
        recordAuthoringBrief(input, { requestId }) {
          assertAccess(scope);
          const briefError = (code, message) => Object.assign(hostError(code, message), { recoverableTool: true });
          if (briefConfirmed)
            throw briefError('AGENT_AUTHORING_BRIEF_LOCKED', '简报已确认并进入分块生成阶段，无需再次记录简报；请直接按当前 generation.step 提交提案。');
          try { fields(input, [...briefFields, 'variableMode', 'variablePreference', 'undecided']); }
          catch (error) { throw Object.assign(error, { recoverableTool: true }); }
          if (input.undecided !== undefined && input.undecided !== true)
            throw briefError('AGENT_AUTHORING_BRIEF_INVALID', 'undecided仅用于用户尚未决定时，值为true。');
          if (!briefFields.some(key => Object.hasOwn(input, key)) && input.variableMode === undefined && input.undecided !== true)
            throw briefError('AGENT_AUTHORING_BRIEF_INVALID', '请记录用户已说清的原话；用户不知道时用undecided:true，不填假选择。');
          const next = { ...decisions };
          const previousVariableMode = variableMode;
          for (const key of briefFields) if (Object.hasOwn(input, key)) {
            if (typeof input[key] !== 'string' || !input[key].trim()) throw briefError('AGENT_AUTHORING_BRIEF_INVALID', `${key} 须为用户已定内容的非空文本`);
            next[key] = input[key].trim();
          }
          if (sourceMessages) {
            const unsupported = briefFields.filter(key => Object.hasOwn(input, key) && !hasSource(next[key]));
            if (unsupported.length) throw briefError('AGENT_AUTHORING_CHOICE_UNSUPPORTED',
              `${unsupported.join('、')}缺少连续原话，本次各栏均未写入。只重交新增或改动的栏，省略保留旧值，同栏替换不追加。` +
              '每栏从一条 userMessages 或一个已选标签、说明、自填中连续摘录，可保留中间原文；不要拼接、改写或使用题干、未选推荐。');
          }
          if (input.variableMode !== undefined) {
            if (!['enabled', 'none'].includes(input.variableMode))
              throw briefError('AGENT_AUTHORING_CHOICE_UNSUPPORTED', '数值偏好未记录：variableMode仅支持enabled或none。');
            if (input.variableMode !== previousVariableMode || input.variablePreference !== undefined) {
              const pref = typeof input.variablePreference === 'string' ? input.variablePreference.trim() : '';
              if (!pref || !hasSource(pref))
                throw briefError('AGENT_AUTHORING_CHOICE_UNSUPPORTED', '数值偏好未记录：切换variableMode时需要真实用户的variablePreference原话。');
              variableMode = input.variableMode;
            }
          }
          const changed = !isDeepStrictEqual(next, decisions) || previousVariableMode !== variableMode, complete = briefFields.every(key => next[key]);
          if (manualRound && readGuidedHistory && next.playStyle !== decisions.playStyle) {
            // Use the last completed round, not an intermediate tool call.
            const prior = manualRound.previous;
            const before = styleQuote(prior.decisions.playStyle), after = styleQuote(next.playStyle);
            if (next.playStyle === prior.decisions.playStyle) playStyleHistory = prior.playStyleHistory;
            else if (before && after && before.message < after.message && sourceMessages[after.message] === manualRound.input &&
                !answerSources.some(answer => answer.includes(before.text) || answer.includes(after.text)))
              playStyleHistory = [...(prior.playStyleHistory.length ? prior.playStyleHistory : [before]), after];
            else playStyleHistory = [];
          }
          Object.assign(decisions, next);
          if (changed) briefConfirmed = false;
          if (complete && (changed || !reviewRequestId)) reviewRequestId = requestId;
          inputRecorded = true;
          return readBrief();
        },
        confirmAuthoringBrief({ requestId }) {
          assertAccess(scope);
          const missing = briefFields.filter(key => !decisions[key]);
          if (missing.length || !reviewRequestId || reviewRequestId === requestId) {
            const message = missing.length
              ? `简报缺少 ${missing.join('、')}，暂不请作者确认。用 record_authoring_brief 补录：` +
                '每栏只取本项目一条 authoring.userMessages 或 answeredQuestions 中一个已选标签、已选说明或自填的连续原话。' +
                '已说明的不重复问；尚未决定用 undecided:true，不填默认值。回执 phase 为 review 才请作者确认。'
              : '简报已齐，请先展示完整新版，等作者在下一轮明确认可后再确认。';
            throw Object.assign(hostError('AGENT_AUTHORING_REVIEW_REQUIRED', message), { recoverableTool: true });
          }
          briefConfirmed = true;
          return readBrief();
        },
        async readCard() {
          observed = await readBlank();
          return { fields: cardFields(observed.card, scope), revision: observed.revision, draftOnly: true,
            newCard: true, authoring: readBrief(), ...(guidedFirstStep(observed) && { guidedFirstStep: true }) };
        },
        async readStructure({ includeSavedBlocks = false } = {}) {
          const source = await readBlank();
          return { revision: source.revision, fields: cardFields(source.card, scope), newCard: true,
            ...(guided && includeSavedBlocks && { savedBlocks: savedBlocks(source, scope.workId) }),
            generation: source.generation, authoring: readBrief(),
            worldbooks: describeOriginalWorldbooks(source.card).map(book => ({ path: book.path, error: book.error,
              entries: book.entries?.map((entry, index) => ({ entryNumber: index + 1, raw: entry, ...describeWorldbookEntry(entry, index) })) })),
            regexes: describeOriginalRegexes(source.card, 'sillytavern').map(container => ({ path: container.path, error: container.error,
              entries: container.entries?.map((entry, index) => ({ entryNumber: index + 1, raw: entry, ...describeRegexEntry(entry, index, 'sillytavern') })) })),
            templates: templatesOf(source.card),
            capabilities: { createCard: true, worldbook: true, regex: true, createUiTemplate: true,
              createTemplateVariables: true, uiTemplateDialect: 'declarative-card', createMvuRuntime: false,
              openingControls: OPENING_ACTION_CONTRACT, validateCardTech: true },
            application: '确认后保存通用卡 JSON，再使用正式导入入口新增作品。' };
        },
        validateChanges(proposal) {
          if (manualRound) manualRound.repair = undefined;
          assertBrief();
          if (!observed) throw hostError('AGENT_DRAFT_READ', '请先读取当前新卡草稿');
          try { validateProposal(observed, proposal); }
          catch (error) { offerNotesRepair(error, proposal); throw error; }
        },
        async validateTech(input) {
          const source = await readBlank();
          technicalValidation = undefined;
          const { ticket, result } = await evaluateTech(source, input);
          technicalValidation = ticket;
          return { ...result, revision: source.revision, technicalValidationId: ticket.id };
        },
        async applyChanges(proposal, { expectedRevision, proposalId, userApproved, autoDraftId, signal, onSavedSource } = {}) {
          assertBrief();
          const revising = Object.hasOwn(proposal, 'reviseSaved');
          if (revising && (!guided || userApproved !== true || autoDraftId || !proposalId))
            throw hostError('AGENT_APPROVAL_REQUIRED', '回改必须由作者单独批准');
          const before = await readBlank(), card = validateProposal(before, proposal);
          if (autoDraftId) {
            const next = generationOf(card, requireVariables(), worldbookTarget());
            if (before.generation.complete || (next.complete ? 5 : next.step) !== before.generation.step + 1)
              throw hostError('AGENT_AUTHORING_NOT_SUBMITTED', '本块尚未完整生成，已停止自动制作');
          }
          if (guided && before.revision !== expectedRevision) throw hostError('WORKSHOP_COPY_STALE', '草稿已改变，请重新核对提案');
          signal?.throwIfAborted();
          const saved = await workingCards.save({ scope, expectedRevision, snapshot: { card },
            ...(guided && { guidedCommit: { proposalId, userApproved, autoDraftId, summary: proposal.summary,
              beforeManual: before.authoring.canEditManually,
              canEditManually: before.authoring.canEditManually || (!revising && before.generation.step === 4) } }),
            ...(before.revision === 0 ? { initialSource: { card: before.card } } : {}) });
          const readback = await workingCards.readStored(scope);
          if (readback?.revision !== saved.revision || !isDeepStrictEqual(readback.card, card))
            throw hostError('AGENT_DRAFT_READBACK_FAILED', '保存失败：工作副本回读与本次写入不一致，不能报告保存成功，请核对实际已保存版本。');
          // 第四块保存并回读成功才解锁；后来手改暂时缺字段仍可继续补齐。
          if (!revising && before.generation.step === 4) canEditManually = true;
          if (onProgress) await onProgress({ source: { revision: readback.revision, card: readback.card, authoring: readBrief() },
            savedApproval: { proposalId, ...(autoDraftId && { autoDraftId }), beforeRevision: before.revision, revision: readback.revision } });
          onSavedSource?.(before, readback);
          return { draftVersion: readback.revision, readbackConfirmed: true,
            application: guided && !autoDraftId ? '本次改动已保存到草稿。' + guidedDraftNotice(readback.card.data)
              : '通用卡已保存并回读确认；使用正式导入入口新增作品后开玩。' };
        },
        async createDraft(proposal, options) {
          const source = await readBlank();
          if (source.revision !== 0 && !guidedFirstStep(source))
            throw Object.assign(hostError('AGENT_PROPOSAL_INVALID', '新卡已经创建，请使用 propose_card 改稿'), { recoverableTool: true });
          return port.applyChanges(proposal, options);
        },
      });
      ports.set(scope.workId, port);
      return port;
    },
    getDraftPort(scope) {
      const at = agentTavern && scope.runtimeId === 'agent-tavern';
      if (scope.kind !== 'workshop' || !at && scope.runtimeId !== 'sillytavern') return undefined;
      const key = at ? `agent-tavern:${scope.workId}` : scope.workId;
      if (!ports.has(key)) {
        const cardScope = { runtimeId: scope.runtimeId, workId: scope.workId };
        let observed, technicalValidation, cachedLayout;
        const layoutFor = source => {
          if (at) return;
          const { revision, sourceRevision, cardRevision } = source;
          if (!cachedLayout || cachedLayout.revision !== revision || cachedLayout.sourceRevision !== sourceRevision ||
              cachedLayout.cardRevision !== cardRevision) {
            const next = { revision, sourceRevision, cardRevision };
            try {
              const description = describeWorkshopLocalWorldbook(source.card);
              if (description) next.layout = { path: description.path, markers: new Set(description.markerIndexes) };
            } catch (error) {
              if (!error.code?.startsWith('CARD_LOCAL_WORLDBOOK_')) throw error;
              next.error = { code: error.code, message: error.message };
            }
            cachedLayout = next;
          }
          if (cachedLayout.error) throw Object.assign(hostError(cachedLayout.error.code, cachedLayout.error.message),
            { revision, recoverableTool: true });
          return cachedLayout.layout;
        };
        const issued = new WeakMap();
        const stale = () => Object.assign(hostError('AGENT_TECH_VALIDATION_REQUIRED',
          '请用 validate_card_tech 检查当前修订的完整候选，再带回通过凭据。'), { recoverableTool:true });
        const blockPaths = new Set();
        const blockFields = card => {
          const model = blockPaths.size ? inspectCardSource(card) : null;
          return Object.fromEntries([...blockPaths].map(path => [`block:${path}`, findCardBlock(model, path)?.value]));
        };
        const approvalFields = card => {
          const fields = { ...cardFields(card, cardScope), ...blockFields(card) };
          const chapter = at && derivedAtChapter(card);
          if (chapter) fields.chapters = [{ id: chapter.id, outline: chapter.outline }];
          return fields;
        };
        const editDiffFor = at ? workshopAtEditDiff : workshopEditDiff;
        const applyBlockFields = (source, changes) => {
          const { card } = source;
          if (at) {
            const candidate = applyEditingChanges(editingScope(cardScope), card, changes).native;
            const edit = changes.some(change => change.id === 'worldbook') ? prepareAtWorldbookEdit(card, candidate) : undefined;
            const next = alignWorkshopAtWorldbook(card, candidate, { edit });
            return derivedAtChapter(card) ? alignAtOutline(card, next) : next;
          }
          const ordinary = changes.filter(change => !change.id.startsWith('block:'));
          const batch = ordinary.findIndex(change => change.id === 'worldbook' && change.value?.operation);
          if (batch >= 0) ordinary[batch] = { ...ordinary[batch], value: mergeSourceBook(source, ordinary[batch].value, layoutFor(source)) };
          let next = applyFields(card, cardScope, ordinary, { existingCard: true });
          const blocks = changes.filter(change => change.id.startsWith('block:')).map(change => {
            if (change.delete) throw hostError('AGENT_PROPOSAL_INVALID', '块路径修改需要提供字段值。');
            return { path: change.id.slice(6), value: change.value };
          });
          if (blocks.length) next = applyCardBlockChanges(next, blocks);
          assertWorkshopLocalWorldbookEdit(card, next);
          // A recovered approval has the resulting field, not the original batch.
          // Recheck the actual title holders when replaying a same-slot change.
          if (ordinary.some(change => change.id === 'worldbook')) {
            const before = (card.data ?? card).character_book, after = (next.data ?? next).character_book;
            if (Array.isArray(before?.entries) && Array.isArray(after?.entries) &&
                before.entries.length === after.entries.length && !worldbookEditNeedsReview(before, ordinary))
              after.entries.forEach(worldbookTitleCheck(before.entries));
          }
          return next;
        };
        const checkCandidate = async (card, checks, before) => {
          // A script property inside a declarative field is a schema error.
          // Inspect permitted scripts only after validating the AT declaration.
          if (at) createAgentTavernCard(card);
          if (before) checkGeneratedScripts(before, card);
          if (!at) return validateCardTech(card, checks);
          if (!card.stCompatibility) {
            if (checks.worldbookCases?.length) throw hostError('AGENT_TECH_VALIDATION_REQUIRED', '原生 AT 卡请用隔离试玩核对实际触发');
            const issues = statusBarIssues('agent-tavern', card).concat(atFieldBindingIssues(before, card));
            return { passed: !issues.length, issues, checked: 'agent-tavern-pack' };
          }
          const result = await validateCardTech({ data: { name: card.title, character_book: card.stCompatibility.worldbook,
            first_mes: card.openings[0], ...(card.stCompatibility.examples ? { mes_example: card.stCompatibility.examples } : {}),
            extensions: { regex_scripts: card.stCompatibility.regexScripts ?? card.displayRules ?? [] } } }, checks);
          return { ...result, checked: 'agent-tavern-pack-and-compatibility-worldbook' };
        };
        const requireEdition = (source, revision) => {
          if (revision !== undefined && (source.sourceChanged || source.sourceRevision !== revision))
            throw Object.assign(hostError('AGENT_DRAFT_CHANGED', '正式底本已变化，请核对当前工作稿并重新提案。'), { beforeWrite: true });
        };
        // A working copy can keep its original carrier after publication.
        // Bind both identities, not the draft file generation: approving one
        // group should not invalidate an independent sibling on the same work.
        const stChanged = () => Object.assign(reviewChanged(), { beforeWrite: true });
        const stEdition = async () => (await captureTrialBasis(cardScope))?.source;
        const readForReview = async () => {
          if (at || !captureTrialBasis) return read(cardScope);
          const edition = await stEdition();
          const source = await read(cardScope);
          if (!edition?.origin || !isDeepStrictEqual(edition, await stEdition())) throw stChanged();
          return { ...source, stReviewEdition: edition };
        };
        const requireStEdition = (source, binding) => {
          if (binding && (binding.stOrigin !== source.stOrigin ||
              !isDeepStrictEqual(binding.edition, source.stReviewEdition))) throw stChanged();
        };
        // The two addresses are a single author decision. Neither a normal
        // field ticket nor a recovered one-sided diff can sign the other side.
        const regexBasisFor = async (source, changes) => {
          const stamp = await captureTrialBasis?.(cardScope);
          if (!source.stOrigin || captureTrialBasis && stamp?.source?.origin !== source.stOrigin) throw mirrorChanged();
          return revisionOf([cardScope, source.stOrigin, stamp?.source?.version, source.revision, source.card, source.preset, changes]);
        };
        const requireMirrorSource = (source, original) => {
          if (source.stOrigin !== original.stOrigin || source.revision !== original.revision ||
              !isDeepStrictEqual(source.card, original.card) || !isDeepStrictEqual(source.preset, original.preset)) throw mirrorChanged();
        };
        const changesMirror = (before, after) => {
          const mirror = !at && describeWorkshopRegexMirror(before);
          return mirror && [mirror.extensionPath, mirror.directPath].some(path =>
            !isDeepStrictEqual(sourceValue(before, path), sourceValue(after, path)));
        };
        const verified = (source, next, proposal, ticket, diff = editDiffFor(approvalFields(source.card), proposal.changes)) => {
          const templatePaths = !at && proposal.changes.some(change => change.id === 'uiTemplates')
            ? linkedTemplatePaths(templatesOf(source.card)) : undefined;
          if (ticket) {
            const binding = issued.get(ticket);
            if (binding?.mirror) {
              requireMirrorSource(source, binding.mirror.original);
              if (!isDeepStrictEqual(diff, binding.diff)) throw mirrorChanged();
            } else if (changesMirror(source.card, next)) throw mirrorChanged();
            requireStEdition(source, binding?.st);
            if (!binding || !diff.length ||
                diff.some(item => !binding.diff.some(allowed => isDeepStrictEqual(item, allowed)))) throw stale();
            if (templatePaths && !isDeepStrictEqual(templatePaths, binding.templatePaths)) throw stChanged();
            requireEdition(source, binding.sourceRevision);
            if (binding.expires === undefined ? technicalDelta(source.card, next) : Date.now() >= binding.expires) throw stale();
            return ticket;
          }
          const sourceRevision = at ? source.sourceRevision : undefined;
          let validation;
          if (proposal.technicalValidationId !== undefined || changesMirror(source.card, next) || technicalDelta(source.card, next)) {
            validation = technicalValidation;
            if (!validation?.passed || validation.id !== proposal.technicalValidationId || Date.now() >= validation.expires ||
                validation.revision !== source.revision) throw stale();
            if (validation.mirror) {
              const { original, changes } = validation.mirror;
              requireMirrorSource(source, original);
              if (!isDeepStrictEqual(proposal.changes, changes)) throw mirrorChanged();
            } else if (changesMirror(source.card, next)) throw mirrorChanged();
            if (validation.entryBasis) requireStEdition(source, validation.entryBasis);
            const basis = validation.fieldBasis;
            if (basis && (basis.sourceRevision !== source.sourceRevision || basis.sourceChanged !== Boolean(source.sourceChanged))) throw stale();
            if (!isDeepStrictEqual(validation.card, next)) {
              if (validation.bindFields) throw Object.assign(hostError('AGENT_TECH_VALIDATION_REQUIRED',
                '提案内容和预检通过的候选不同。请重新核验要保留的 changes；若返回 submitTool，只交 summary 和新凭据，不必重抄。'), { recoverableTool:true });
              throw stale();
            }
          } else if (sourceRevision === undefined && (at || !source.stOrigin && !source.stReviewEdition)) return;
          requireEdition(source, sourceRevision);
          const mirror = validation?.mirror;
          const st = at ? undefined : { stOrigin: source.stOrigin, edition: source.stReviewEdition };
          const checks = Object.freeze({ ...checksForEdit(source.card, next, proposal.changes, validation?.checks),
            ...(mirror && { regexBasis: mirror.basis }) });
          // Partial approvals may advance the working revision, never the approved edition.
          issued.set(checks, { expires: validation?.expires, diff, sourceRevision, mirror, st, templatePaths });
          return checks;
        };
        const port = { isCurrent, editCard: true, runtimeId: scope.runtimeId,
          ...(at && { editDiff: workshopAtEditDiff,
            assertReviewEdition(source, ticket) {
              if (!ticket && source.sourceRevision === undefined) return;
              const binding = issued.get(ticket);
              if (!binding) throw stale();
              requireEdition(source, binding.sourceRevision);
            },
            // Host-only. Do not replace observed, validateTech's pending proof
            // or an approval ticket while the author is comparing alternatives.
            async projectTrial(card, selected) {
              let next = card, current = approvalFields(card);
              const steps = candidateEditSteps(current, selected);
              const checks = { worldbookCases: new Map(), buttonRequirements: new Map() };
              for (const groups of steps) {
                const diff = groups.flatMap(group => group.diff);
                const changes = workshopEditChanges(current, diff);
                const actual = editDiffFor(current, changes);
                const expected = new Map(diff.map(item => [JSON.stringify(item.path), item]));
                if (actual.length !== diff.length || actual.some(item => !isDeepStrictEqual(item, expected.get(JSON.stringify(item.path)))))
                  throw reviewChanged();
                for (const group of groups) {
                  const ids = new Set(group.diff.map(item => item.path[0]));
                  checkWorkshopScope({ targetScope: group.targetScope, changes: changes.filter(change => ids.has(change.id)), card: next });
                  for (const [key, cases] of Object.entries(checks)) for (const test of group.checks?.[key] ?? [])
                    cases.set(JSON.stringify(test), test);
                }
                next = applyBlockFields({ card: next }, changes);
                if (steps.length > 1 && groups === steps[0]) current = approvalFields(next);
              }
              const result = await checkCandidate(next, { worldbookCases: [...checks.worldbookCases.values()],
                buttonRequirements: [...checks.buttonRequirements.values()] }, card);
              if (result.passed !== true) throw Object.assign(hostError('AGENT_TECH_VALIDATION_REQUIRED',
                '所选组合未通过技术检查，请核对原稿和待审差异。'), { issues: result.issues });
              return { card: next, steps: steps.map(groups => groups.map(group => group.copyId)), checked: result.checked };
            },
          }),
          ...milestonePorts(editingCards, cardScope),
          ...checkpointPorts(editingCards, cardScope),
          ...(!at && editingCards.rollbackMilestonePart && editingCards.readStored && {
            async checkMilestonePart(input) {
              assertAccess(cardScope);
              return milestonePartBasis(await editingCards.readStored(cardScope), cardScope, input);
            },
            rollbackMilestonePart(input) {
              assertAccess(cardScope);
              return editingCards.rollbackMilestonePart({ ...input, scope: cardScope });
            },
          }),
          readSource: ({ forReview = false } = {}) => forReview ? readForReview() : read(cardScope),
          ...(captureTrialBasis && { captureTrialBasis: () => captureTrialBasis(cardScope) }),
          ...(!at && {
            [packedLayout]: layoutFor,
            [mirrorBasis]: regexBasisFor,
            assertReviewEdition(source, ticket) {
              const binding = issued.get(ticket);
              if (binding?.mirror) requireMirrorSource(source, binding.mirror.original);
              requireStEdition(source, binding?.st);
            },
            mergeObservedWorldbook(batch, current, revision, entryReads) {
              if (!observed || observed.revision !== revision ||
                  !isDeepStrictEqual((observed.card.data ?? observed.card).character_book, current)) throw reviewChanged();
              bookBatchGuard(entryReads, batch)?.(observed, current);
              return mergeSourceBook(observed, batch, layoutFor(observed));
            },
          }),
          async registerBlockPaths(paths, { entryReads, targetScope, changes, onScopeRejection } = {}) {
            const { card, revision } = await read(cardScope);
            if (targetScope?.mode === 'section') checkWorkshopScope({ targetScope, changes, card }, onScopeRejection);
            if (entryReads) for (const path of paths) checkBlockPosition(entryReads, card, parseSourcePath(path).path);
            const model = inspectCardSource(card);
            for (const path of paths) {
              if (!findCardBlock(model, path)?.editable) throw hostError('CARD_BLOCK_READONLY', '该原卡路径不可编辑，请重新读取块。');
            }
            for (const path of paths) blockPaths.add(path);
            return revision;
          },
          async readIndex({ entryNumber } = {}) {
            if (entryNumber !== undefined) checkEntryNumber(entryNumber);
            const source = await read(cardScope), current = cardFields(source.card, cardScope);
            const layout = layoutFor(source);
            const describe = (entry, index, path) => ({ ...markerInfo(layout, path, index), entryNumber: index + 1, sourceId: entry.id ?? null, comment: entry.comment,
              keyCount: primaryTerms(entry).length, characters: entry.content?.length });
            return { revision: source.revision, name: current.name,
              fields: Object.entries(current).map(([id, value]) => ({ id, type: typeof value, characters: JSON.stringify(value).length })),
              worldbooks: readableBooks(source.card, layout).map(({ path, error, entries }) => {
                if (entryNumber === undefined) return { path, error, entries: entries?.map((entry, index) => describe(entry, index, path)) };
                if (error) return { path, error, total: null, entries: [] };
                const entry = entries[entryNumber - 1];
                return { path, error, total: entries.length, entries: entry ? [describe(entry, entryNumber - 1, path)] : [] };
              }) };
          },
          async readField(id, { includeLayout = false } = {}) {
            const bindSource = includeLayout && !at && (['worldbook', 'regex', 'uiTemplates', 'alternateGreetings'].includes(id) ||
              stFields({}).some(field => field.id === id && field.type === 'string'));
            const source = bindSource ? await readForReview() : await read(cardScope);
            const current = cardFields(source.card, cardScope);
            if (!Object.hasOwn(current, id)) throw Object.assign(hostError('AGENT_DRAFT_READ', '该字段不存在'), { recoverableTool: true });
            return { revision: source.revision, id, value: current[id],
              ...(includeLayout && !at && { entryPaths: entryPaths(source.card, source) }) };
          },
          async readWorldbookEntry(path, entryNumber, { includeLayout = false } = {}) {
            checkEntryNumber(entryNumber);
            const source = includeLayout && !at ? await readForReview() : await read(cardScope);
            const layout = layoutFor(source);
            const book = readableBooks(source.card, layout).find(row => isDeepStrictEqual(row.path, path));
            const entry = book?.entries?.[entryNumber - 1];
            if (!entry) throw Object.assign(hostError('AGENT_DRAFT_READ', '请使用索引中的世界书与条目编号'), { recoverableTool: true });
            return { revision: source.revision, path, entryNumber, sourceId: entry.id ?? null, entry, ...markerInfo(layout, path, entryNumber - 1),
              ...(includeLayout && !at && { entryPaths: entryPaths(source.card, source) }) };
          },
          async readCard({ includeBlockSource = false, includeLayout = false } = {}) {
            observed = includeBlockSource || includeLayout && !at ? await readForReview() : await read(cardScope);
            const fields = includeBlockSource ? approvalFields(observed.card) : { ...cardFields(observed.card, cardScope), ...blockFields(observed.card) };
            const layout = includeLayout && layoutFor(observed);
            return { fields, revision: observed.revision, draftOnly: true,
              ...(includeLayout && !at && { entryPaths: entryPaths(observed.card, observed) }),
              ...(layout && { localWorldbook: { path: [...layout.path], markerIndexes: [...layout.markers] } }),
              ...(includeBlockSource && blockPaths.size ? { blockSource: observed.card } : {}) };
          },
          async readStructure({ includeLayout = false } = {}) {
            const original = includeLayout && !at ? await readForReview() : await read(cardScope);
            const card = original.card;
            if (at) return { revision: original.revision, sourceRevision: original.sourceRevision,
              fields: cardFields(card, cardScope), application: WORKSHOP_REOPEN_NOTICE };
            const layout = layoutFor(original);
            return { revision: original.revision, fields: cardFields(card, cardScope),
              ...(includeLayout && { entryPaths: entryPaths(card, original) }),
              worldbooks: readableBooks(card, layout).map(book => ({ path: book.path, error: book.error,
                entries: book.entries?.map((entry, index) => ({ entryNumber: index + 1, raw: entry,
                  ...describeWorldbookEntry(entry, index), ...markerInfo(layout, book.path, index) })) })),
              regexes: describeOriginalRegexes(card, 'sillytavern').map(container => ({ path: container.path, error: container.error,
                entries: container.entries?.map((entry, index) => ({ entryNumber: index + 1, raw: entry, ...describeRegexEntry(entry, index, 'sillytavern') })) })),
              templates: templatesOf(card).map(container => ({ ...container, variables: container.entries.map(describeTemplateVariables) })),
              application: '已保存独立工作副本；采用为新作品后使用，原卡与旧存档保留。' };
          },
          validateChanges(proposal, ticket, blockRead) {
            if (!observed) throw Object.assign(hostError('AGENT_DRAFT_READ', '请先读取当前卡'), { recoverableTool: true });
            try {
              if (blockRead && !at) {
                checkReadEdition(observed, blockRead.entryBasis);
                // A single-rule submission may use the old whole-table
                // preview ticket. Re-reading the row does not renew that check.
                if (!ticket && blockRead.entryBasis && technicalValidation?.regexTableBasis &&
                    technicalValidation.id === proposal.technicalValidationId && proposal.changes.some(change => change.id === 'regex'))
                  requireStEdition(observed, technicalValidation.regexTableBasis);
                checkDeliveredBlocks(observed, blockRead.entryReads, blockRead.paths, proposal.changes, blockRead.patchPath);
              }
              const next = applyBlockFields(observed, proposal.changes);
              return verified(observed, next, proposal, ticket);
            }
            catch (error) { throw Object.assign(error, { recoverableTool: true, revision: observed.revision }); }
          },
          /** 已有 AT 卡预检通过时，candidateState 描述本批变量与差额行在候选基础稿的显示绑定。
           *  不返回变量值、不改变通过条件。它不能证明已保存、玩家实际可见或结算成功。 */
          async validateTech(input, { includeHealth = false, expectedRevision, bindFields = false, scenarioBasis, regexBasis, entryBasis } = {}) {
            const regexTable = !at && !entryBasis && Array.isArray(input.changes) && input.changes.some(change => change?.id === 'regex');
            const source = entryBasis || regexTable ? await readForReview() : await read(cardScope);
            technicalValidation = undefined;
            checkReadEdition(source, entryBasis);
            if (scenarioBasis && (source.revision !== scenarioBasis.revision || scenarioBasis.sourceChanged || source.sourceChanged ||
                source.sourceRevision !== scenarioBasis.sourceRevision || source.card.premise !== scenarioBasis.premise))
              throw Object.assign(hostError('AGENT_DRAFT_CHANGED', '场景、工作稿或底本已变化，请核对底本并用 read_card 的 field:"scenario" 重读。'),
                { recoverableTool: true });
            if (expectedRevision !== undefined && expectedRevision !== source.revision)
              throw Object.assign(hostError('AGENT_DRAFT_CHANGED', '预检期间草稿已变化，请重读目标正则'), { recoverableTool: true });
            const checks = structuredClone({ worldbookCases: input.worldbookCases, buttonRequirements: input.buttonRequirements });
            let card, result, batch, state, mirror;
            try {
              if (at && input.statePatch !== undefined) {
                if (input.changes !== undefined || input.worldbookBatch !== undefined)
                  throw hostError('AGENT_PROPOSAL_INVALID', '变量局改和其他修改请分开预检。');
                state = mergeAtStatePatch(source, input.statePatch);
              } else if (at && input.worldbookBatch !== undefined) {
                if (input.changes !== undefined) throw hostError('AGENT_PROPOSAL_INVALID', '设定增补和整字段修改请分开预检。');
                batch = mergeAtWorldbookBatch(source, input.worldbookBatch);
              }
              const changes = state?.changes ?? batch?.changes ?? input.changes;
              card = changes?.length ? applyBlockFields(source, changes) : source.card;
              if (regexBasis !== undefined || changes?.length && changesMirror(source.card, card)) {
                if (!regexBasis || at || !describeWorkshopRegexMirror(card) ||
                    regexBasis !== await regexBasisFor(source, changes)) throw mirrorChanged();
                mirror = { basis: regexBasis, original: source, changes: structuredClone(changes) };
              }
              if (batch && !isDeepStrictEqual(card.worldbook.map(row => row.id), changes[0].value.map(row => row.id)))
                throw hostError('AGENT_PROPOSAL_INVALID', '局改不能移除有效条目，请核对正文和开场指令。');
              result = await checkCandidate(card, checks, source.card);
              if (!at && source.card !== card && templateSourcesChanged(source.card, card)) {
                let baseline;
                try { baseline = await checkCandidate(source.card, checks); }
                catch (error) { result.issueComparison = { unavailable: error.code ?? 'AGENT_TECH_BASELINE_FAILED' }; }
                if (baseline) result.issueComparison = compareTechnicalIssues(baseline.issues, result.issues);
              }
            } catch (error) {
              if (!at && error.code === 'NATIVE_EDIT_FIELD')
                error.message += '。changes.id 用字段 ID；若修改已读的可写原卡块，须用 block: 加完整路径。';
              // A rejected schema is a result of the check, not a failed tool invocation.
              // The bridge compares the candidate and issues before stopping repeated checks.
              if (at && error.code === 'CARD_SCHEMA_INVALID' && (state ||
                  input.changes?.some(change => ['stateSchema', 'ui'].includes(change.id))))
                return { passed: false, revision: source.revision, checked: 'agent-tavern-pack',
                  issues: [{ kind: 'at-pack', code: error.code, message: error.message }] };
              throw Object.assign(error, { recoverableTool: true, revision: source.revision });
            }
            const id = randomUUID();
            technicalValidation = { id, expires:Date.now() + 900_000, revision: source.revision, bindFields, mirror, entryBasis,
              ...(regexTable && { regexTableBasis: readEdition(source) }),
              ...((bindFields || at) && {
                fieldBasis: { sourceRevision: source.sourceRevision, sourceChanged: Boolean(source.sourceChanged) } }),
              card:structuredClone(card), checks, passed: result.passed };
            const receipt = { ...result, revision: source.revision, technicalValidationId: id };
            if (batch) receipt.worldbookBatch = batch.receipt;
            if (state) receipt.statePatch = state.receipt;
            if (at && result.passed && (state || input.changes?.some(change => ['stateSchema', 'ui'].includes(change.id)))) {
              const candidate = candidateAtDisplay(source.card, card, state?.receipt.keys);
              if (candidate) receipt.candidateState = candidate;
            }
            return includeHealth ? withWorldbookHealth(receipt, card) : receipt;
          },
          async applyChanges(proposal, { expectedRevision, edit, technicalChecks, userApproved, onSavedSource } = {}) {
            const before = technicalChecks ? await readForReview() : await read(cardScope);
            const next = applyBlockFields(before, proposal.changes);
            if (expectedRevision !== before.revision) throw hostError('WORKSHOP_COPY_STALE', '工作副本修订已变化');
            const diff = editDiffFor(approvalFields(before.card), proposal.changes);
            if (at && edit && proposal.changes.some(change => change.id === 'scenario') && !isDeepStrictEqual(edit.diff, diff))
              throw hostError('AGENT_DRAFT_CHANGED', '场景与幕大纲的批准差异已变化，请重新提案');
            technicalChecks = verified(before, next, proposal, technicalChecks, diff);
            const approved = issued.get(technicalChecks);
            if (approved?.expires !== undefined) {
              const result = await checkCandidate(next, technicalChecks.forCandidate(next, diff), before.card);
              if (Date.now() >= approved.expires) throw stale();
              if (!result.passed) {
                const issue = result.issues[0];
                const detail = issue.message ?? [issue.kind, issue.case, issue.entryId].filter(value => value !== undefined).join(' · ');
                throw Object.assign(hostError('AGENT_TECH_VALIDATION_REQUIRED', `草稿修订 ${before.revision} 的本次差额未通过技术检查：${detail}`),
                  { recoverableTool: true, revision: before.revision, issues: result.issues });
              }
            }
            const editDiff = proposal.changes.some(change => change.id.startsWith('block:'))
              ? workshopEditDiff(before.card, Object.keys(next).map(id => ({ id, value: next[id] }))) : edit?.diff;
            if (approved?.mirror && (!userApproved || !isDeepStrictEqual(edit?.diff, diff) ||
                approved.mirror.basis !== await regexBasisFor(await read(cardScope), proposal.changes))) throw mirrorChanged();
            // This callback runs inside the copy's write lock. Reading the
            // copy itself would wait for the write; check the host stamp only.
            const verifyStateBasis = async () => {
              if (!isDeepStrictEqual(approved.st.edition, await stEdition())) throw stChanged();
            };
            const result = await editingCards.save({ scope: cardScope, expectedRevision, initialSource: before,
              ...(edit ? { edit: { ...edit, diff: editDiff, before: { card: before.card, ...(before.preset === undefined ? {} : { preset: before.preset }) } } } : {}),
              snapshot: { card: next, ...(before.preset === undefined ? {} : { preset: before.preset }) } },
              approved?.st?.edition ? { verifyStateBasis } : undefined);
            onSavedSource?.(before, { revision: result.revision, card: next });
            return { draftVersion: result.revision, application: WORKSHOP_REOPEN_NOTICE };
          },
          async readEditState() {
            const source = await read(cardScope), stored = await editingCards.readStored(cardScope);
            const rollback = !at && stored?.edit?.rollback && source.revision === stored.revision &&
              isDeepStrictEqual(source.stOrigin, stored.stOrigin) && isDeepStrictEqual(source.card, stored.card) && milestonePartReceipt(stored);
            return { scope: cardScope, card: source.card, revision: source.revision, draftOnly: true,
              ...(at ? { sourceRevision: source.sourceRevision, sourceChanged: !!source.sourceChanged } : {}),
              ...(stored?.edit && !stored.guided && stored.edit.kind !== 'guided' ? { edit: { summary: stored.edit.summary, diff: stored.edit.diff,
                canUndo: stored.revision === stored.edit.revision, ...(rollback && { rollback }) } } : {}) };
          },
          async undoEdit(input) { assertAccess(cardScope); return editingCards.undoEdit({ scope: cardScope, ...input }); },
        };
        ports.set(key, Object.freeze(port));
      }
      return ports.get(key);
    },
  });
}

const validatedAtBatch = Symbol('validated AT batch');
/** 已有 AT 手动改卡契约：read_card({field:'scenario'}) 只交本版场景，
 *  同会话 validate_card_tech({scenarioPatch}) 可原样尾增 append 或精确替换 hunks。
 *  不混交其他修改；基于读到的原文、稿与底本修订生成单一字段候选，仍须预检和原票审批。
 *  免重抄送审后助手只收状态、提案号和路径，作者仍从审批口核对完整原文与候选。 */
const readAtScenario = Symbol('read AT scenario');
const tool = (description, properties, required, execute) => Object.assign(execute,
  { description, parameters: { type: 'object', properties, required, additionalProperties: false } });
const pathSchema = { type: 'array', items: { type: 'string' }, description: '读取结果中的准确原容器 path' };
const numberSchema = { type: 'integer', minimum: 1, description: '原容器中从 1 开始的 entryNumber，不是 ID' };
const string = { type: 'string' };
const textPatchHunks = { type: 'array', minItems: 1, maxItems: 12, items: { type: 'object', additionalProperties: false,
  properties: { target: string, replacement: string, before: string, after: string }, required: ['replacement'] } };
const scenarioPatchSchema = { type: 'object', additionalProperties: false,
  properties: { append: { type: 'string', minLength: 1 }, hunks: textPatchHunks },
  oneOf: [{ required: ['append'] }, { required: ['hunks'] }] };

function atScenarioChanges(patch, basis) {
  if (!basis) throw hostError('AGENT_DRAFT_READ', '先在本会话用 read_card 的 field:"scenario" 读取场景。');
  fields(patch, ['append', 'hunks'], 'TEXT_PATCH_INPUT_INVALID');
  const { append, hunks } = patch;
  let value;
  if (typeof append === 'string' && append.length && hunks === undefined) value = basis.premise + append;
  else if (append === undefined && Array.isArray(hunks) && hunks.length && hunks.length <= textPatchHunks.maxItems) {
    for (const hunk of hunks) fields(hunk, ['target', 'replacement', 'before', 'after'], 'TEXT_PATCH_INPUT_INVALID');
    value = applyTextPatch(basis.premise, hunks);
  } else throw hostError('TEXT_PATCH_INPUT_INVALID', 'scenarioPatch 只给非空 append 或 1–12 项 hunks。');
  if (value === basis.premise) throw hostError('TEXT_PATCH_NOOP', '补丁应用后场景没有变化。');
  return [{ id: 'scenario', value }];
}

const regexEntryFields = { path: pathSchema, entryNumber: numberSchema,
  patch: { type: 'object', minProperties: 1, additionalProperties: false,
    properties: { find: string, replacement: string, flags: string, placement: { type: 'array', items: { type: 'integer' } },
      markdownOnly: { type: 'boolean' }, promptOnly: { type: 'boolean' }, enabled: { type: 'boolean' } } } };
const stFields = card => fieldDefinitions({ kind: 'card', runtimeId: 'sillytavern' }, card);
const mainBookPath = card => stFields(card).find(row => row.id === 'worldbook').path;
const regexPath = card => stFields(card).find(row => row.id === 'regex').path;
function entryPaths(card, { stOrigin, stReviewEdition } = {}) {
  const fields = stFields(card);
  const path = id => fields.find(row => row.id === id).path;
  return { worldbook: path('worldbook'), regex: path('regex'), alternateGreetings: path('alternateGreetings'),
    ...((stOrigin || stReviewEdition) && { stOrigin, stReviewEdition, textFields: fields.filter(field => field.type === 'string') }),
    uiTemplates: originalUiTemplatePaths(card)[0] };
}
function checkRegexEntry({ path, entryNumber, patch }) {
  if (!Array.isArray(path) || !path.length || path.some(key => typeof key !== 'string') || !Number.isSafeInteger(entryNumber) || entryNumber < 1)
    throw hostError('AGENT_DRAFT_READ', '用 read_card_blocks 的正则条目 meta.regexEntry 或 read_card_structure 的原容器 path 数组和从 1 开始的 entryNumber。');
  const types = regexEntryFields.patch.properties;
  if (!patch || typeof patch !== 'object' || Array.isArray(patch) || !Object.keys(patch).length ||
      Object.keys(patch).some(key => !Object.hasOwn(types, key)))
    throw hostError('AGENT_PROPOSAL_INVALID', 'patch 只给改动：查找用 find，替换用 replacement，停用用 enabled:false，不传原稿的 findRegex、replaceString 或 disabled。');
  for (const [key, value] of Object.entries(patch)) {
    if (key === 'placement' ? !Array.isArray(value) || !value.every(Number.isSafeInteger) : typeof value !== types[key].type)
      throw hostError('AGENT_PROPOSAL_INVALID', '按声明传值：启停和作用范围开关用布尔值，placement 用整数数组，表达式、替换和 flags 用字符串。');
  }
}
const batchSchema = { type: 'object', required: ['operation', 'entries'], additionalProperties: false,
  properties: { operation: { type: 'string', enum: ['append', 'upsert', 'patch'] },
    entries: { type: 'array', minItems: 1, items: { type: 'object' } } } };

const keyList = value => (Array.isArray(value) ? value : typeof value === 'string' ? value.split(',') : [])
  .map(key => String(key ?? '').trim()).filter(Boolean);
const healthEntry = (entry, index, bookPath) => {
  const id = entry.id ?? entry.uid ?? index;
  return { entryId: id, bookPath, entryNumber: index + 1,
    title: String(entry.comment ?? entry.name ?? entry.title ?? `未命名条目 ${index + 1}`),
    content: String(entry.content ?? ''),
    keys: [...new Set(keyList(primaryTerms(entry)))],
    secondaryKeys: [...new Set(keyList(secondaryTerms(entry)))],
    constant: entry.constant === true || entry.constant === 'true',
    enabled: entryEnabled(entry) };
};
const healthRef = entry => ({ entryId: entry.entryId, bookPath: entry.bookPath, entryNumber: entry.entryNumber, title: entry.title });
const keyHealthRef = entry => ({ ...healthRef(entry), keys: entry.keys, ...(entry.secondaryKeys.length ? { secondaryKeys: entry.secondaryKeys } : {}) });
const normalizedHealthText = text => String(text ?? '').replace(/\s+/gu, ' ').trim();
const healthIdentity = entry => entry.bookPath + '\u0000' + entry.entryNumber;
const fnv1a = (text, seed = 2166136261) => {
  let hash = seed >>> 0;
  for (let index = 0; index < text.length; index++) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return hash >>> 0;
};
const shinglesOf = text => {
  const chars = Array.from(text.toLocaleLowerCase());
  const size = chars.length < 8 ? 3 : 4, length = chars.length - size + 1;
  if (length <= 0) return new Set(chars.length ? [chars.join('')] : []);
  // 原有的等距取样直接落在原位置，不为超长正文先分配全部字符串。
  const step = Math.ceil(length / 2000), sampled = new Set();
  for (let i = 0; i < length; i += step) sampled.add(chars.slice(i, i + size).join(''));
  return sampled;
};
const bodySignature = (text, popularity) => {
  const shingles = shinglesOf(text), hashes = new Uint32Array(shingles.size);
  const bits = new Int32Array(64), counts = new Uint16Array(256);
  let index = 0;
  for (const shingle of shingles) {
    const low = fnv1a(shingle), high = fnv1a(shingle, 0x9e3779b9);
    hashes[index++] = low;
    counts[low >>> 24]++;
    popularity[low >>> 16]++;
    for (let bit = 0; bit < 32; bit++) {
      bits[bit] += (low >>> bit) & 1 ? 1 : -1;
      bits[32 + bit] += (high >>> bit) & 1 ? 1 : -1;
    }
  }
  let low = 0, high = 0;
  for (let bit = 0; bit < 32; bit++) {
    if (bits[bit] > 0) low |= 1 << bit;
    if (bits[32 + bit] > 0) high |= 1 << bit;
  }
  const bands = simhashBands({ low: low >>> 0, high: high >>> 0 });
  bands.push('p:' + text.slice(0, 24), 's:' + text.slice(-24));
  return { hashes, counts, bands };
};
const simhashBands = ({ low, high }) => {
  const keys = [];
  for (let band = 0; band < 12; band++) {
    const bit = band * 5, value = bit < 32 ? (low >>> bit) & 0x1f : (high >>> (bit - 32)) & 0x1f;
    keys.push(band + ':' + value);
  }
  return keys;
};
// 分桶碰撞只会缩小对称差，(总数 - 差) / (总数 + 差) 因而是 Jaccard 上界。
const canReachSimilarity = (a, b, threshold) => {
  const left = a.hashes.length, right = b.hashes.length;
  if (Math.min(left, right) / Math.max(left, right) < threshold) return false;
  const total = left + right;
  let difference = 0;
  for (let i = 0; i < a.counts.length; i++) difference += Math.abs(a.counts[i] - b.counts[i]);
  return (total - difference) / (total + difference) >= threshold;
};
const jaccard = (left, right) => {
  if (!left.size || !right.size) return left.size === right.size ? 1 : 0;
  const [small, large] = left.size <= right.size ? [left, right] : [right, left];
  let shared = 0;
  for (const value of small) if (large.has(value)) shared++;
  return shared / (left.size + right.size - shared);
};
const nearDuplicateClusters = (entries, threshold = 0.8) => {
  // Rows are dense-indexed over the eligible subset only, so empty and very short bodies can never
  // shift another row's identity. Clusters are transitive; each one reports the weakest similarity
  // that actually joined two members, so the number is never below the threshold by construction.
  const rows = entries.map((entry, index) => ({ entry, index, text: normalizedHealthText(entry.content) }))
    .filter(row => row.text.length >= 20).map((row, denseIndex) => ({ ...row, denseIndex }));
  if (rows.length < 2) return [];
  const parent = Array.from({ length: rows.length }, (_, index) => index);
  const weakest = new Map();
  const find = index => { while (parent[index] !== index) { parent[index] = parent[parent[index]]; index = parent[index]; } return index; };
  const union = (left, right, similarity) => {
    const a = find(left), b = find(right);
    if (a === b) { if (similarity < (weakest.get(a) ?? 1)) weakest.set(a, similarity); return; }
    const [root, child] = [Math.min(a, b), Math.max(a, b)];
    parent[child] = root;
    weakest.set(root, Math.min(weakest.get(root) ?? 1, weakest.get(child) ?? 1, similarity));
    weakest.delete(child);
  };
  const exact = new Map();
  for (const row of rows) {
    if (!exact.has(row.text)) exact.set(row.text, []);
    exact.get(row.text).push(row);
  }
  for (const group of exact.values()) for (const row of group.slice(1)) union(group[0].denseIndex, row.denseIndex, 1);
  // 归一化后相同的正文具有相同的长度、签名和分片，只需比较代表行。
  // 高 16 位频次只决定排序，碰撞至多多查候选，不用于认定相似。
  const popularity = new Uint32Array(1 << 16);
  for (const [row] of exact.values()) Object.assign(row, bodySignature(row.text, popularity));
  // Jaccard >= t 要求交集至少占双方各自的 t。按同一顺序把稀有分片排前面，
  // 则第一个公共分片必在双方各自的前 n - ceil(n*t) + 1 个中。
  const postings = new Map(), seen = new Uint32Array(rows.length);
  for (const [row] of exact.values()) {
    const ordered = row.hashes;
    ordered.sort((a, b) => popularity[a >>> 16] - popularity[b >>> 16] || a - b);
    const end = ordered.length - Math.ceil(ordered.length * threshold) + 1;
    for (let i = 0; i < end; i++) {
      const key = ordered[i];
      if (key === ordered[i - 1] || popularity[key >>> 16] === 1) continue;
      const bucket = postings.get(key);
      if (!bucket) { postings.set(key, [row]); continue; }
      for (const prior of bucket) {
        if (seen[prior.denseIndex] === row.denseIndex) continue;
        seen[prior.denseIndex] = row.denseIndex;
        const lengthRatio = Math.min(prior.text.length, row.text.length) / Math.max(prior.text.length, row.text.length);
        if (lengthRatio < 0.5 || !row.bands.some((band, index) => band === prior.bands[index])) continue;
        if (!canReachSimilarity(prior, row, threshold)) continue;
        // 只为可能达标的行保留完整字符串集合。分片指纹相同不等于原文相同。
        prior.shingles ??= shinglesOf(prior.text);
        row.shingles ??= shinglesOf(row.text);
        const similarity = jaccard(prior.shingles, row.shingles);
        if (similarity >= threshold) union(prior.denseIndex, row.denseIndex, similarity);
      }
      bucket.push(row);
    }
  }
  const clusters = new Map();
  for (const row of rows) {
    const root = find(row.denseIndex);
    if (!clusters.has(root)) clusters.set(root, []);
    clusters.get(root).push(row);
  }
  return [...clusters.entries()].filter(([, group]) => group.length > 1).map(([root, group]) => ({
    entryCount: group.length, similarity: Math.round((weakest.get(root) ?? 1) * 1000) / 1000,
    entries: group.map(row => healthRef(row.entry)),
  })).sort((left, right) => right.entryCount - left.entryCount);
};
/** Static diagnosis only: it never edits the working copy or predicts runtime injection. */
export function auditWorldbookHealth(card) {
  const books = describeOriginalWorldbooks(card);
  const entries = [];
  const bookRows = [];
  for (const book of books) {
    if (book.error || !Array.isArray(book.entries)) {
      bookRows.push({ path: book.path, error: book.error ?? '世界书容器不是条目数组', totalEntries: 0, constantEntries: 0, constantCharacters: 0 });
      continue;
    }
    const rows = book.entries.map((entry, index) => healthEntry(entry, index, book.path));
    entries.push(...rows);
    bookRows.push({ path: book.path, totalEntries: rows.length,
      constantEntries: rows.filter(row => row.enabled && row.constant).length,
      constantCharacters: rows.filter(row => row.enabled && row.constant).reduce((sum, row) => sum + Array.from(row.content).length, 0) });
  }
  const enabled = entries.filter(row => row.enabled);
  const constants = enabled.filter(row => row.constant);
  const constantCharacters = constants.reduce((sum, row) => sum + Array.from(row.content).length, 0);
  const group = (list, keyOf) => {
    const groups = new Map();
    for (const row of list) {
      const key = keyOf(row);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(row);
    }
    return [...groups.entries()].filter(([, rows]) => rows.length > 1)
      .map(([key, rows]) => ({ key, entries: rows.map(healthRef) }));
  };
  const duplicateTitles = group(entries.filter(row => normalizedHealthText(row.title)), row => normalizedHealthText(row.title).toLocaleLowerCase());
  const duplicateContent = nearDuplicateClusters(enabled);
  const keyGroups = (selector) => {
    const groups = new Map();
    for (const entry of enabled) {
      const words = new Set(selector(entry).map(key => key.toLocaleLowerCase()));
      for (const word of words) {
        if (!groups.has(word)) groups.set(word, { key: selector(entry).find(key => key.toLocaleLowerCase() === word) ?? word, entries: new Map() });
        groups.get(word).entries.set(healthIdentity(entry), entry);
      }
    }
    return groups;
  };
  const primaryGroups = keyGroups(entry => entry.keys);
  const secondaryGroups = keyGroups(entry => entry.secondaryKeys);
  const combinedGroups = new Map();
  for (const entry of enabled) {
    const words = new Set([...entry.keys, ...entry.secondaryKeys].map(key => key.toLocaleLowerCase()));
    for (const word of words) {
      if (!combinedGroups.has(word)) combinedGroups.set(word, { key: [...entry.keys, ...entry.secondaryKeys].find(key => key.toLocaleLowerCase() === word) ?? word, entries: new Map() });
      combinedGroups.get(word).entries.set(healthIdentity(entry), entry);
    }
  }
  const refs = row => [...row.entries.values()].slice(0, 120).map(keyHealthRef);
  const flood = groups => [...groups.values()].filter(row => row.entries.size >= 6)
    .map(row => ({ key: row.key, count: row.entries.size, entries: refs(row), truncated: row.entries.size > 120 }));
  const short = groups => [...groups.values()].filter(row => Array.from(row.key).length === 1)
    .map(row => ({ key: row.key, count: row.entries.size, entries: refs(row), truncated: row.entries.size > 120 }));
  const floodedKeys = flood(primaryGroups), floodedSecondaryKeys = flood(secondaryGroups), floodedCombinedKeys = flood(combinedGroups);
  const shortKeys = short(primaryGroups), shortSecondaryKeys = short(secondaryGroups);
  const deadEntries = enabled.filter(row => !row.constant && row.keys.length === 0).map(healthRef);
  const warnings = [];
  if (constants.length > 15) warnings.push({ code: 'constant-count-high', severity: 'warning',
    message: `启用常驻条目 ${constants.length} 条，超过 15 条；每轮都会注入，容易挤占上下文。`, count: constants.length });
  if (constantCharacters > 12000) warnings.push({ code: 'constant-characters-high', severity: 'warning',
    message: `启用常驻正文合计 ${constantCharacters} 字，超过 12000 字；请压缩或改为关键词触发。`, characters: constantCharacters });
  if (duplicateTitles.length) warnings.push({ code: 'duplicate-titles', severity: 'warning',
    message: `${duplicateTitles.length} 组条目标题重复，模型与作者难以区分。`, count: duplicateTitles.length });
  if (duplicateContent.length) warnings.push({ code: 'duplicate-content', severity: 'warning',
    message: `${duplicateContent.length} 组条目正文高度重复（相似度至少 0.8）。`, count: duplicateContent.length });
  if (floodedKeys.length) warnings.push({ code: 'flooded-keys', severity: 'warning',
    message: `${floodedKeys.length} 个主触发词出现在至少 6 条不同条目中。`, count: floodedKeys.length });
  if (floodedSecondaryKeys.length) warnings.push({ code: 'flooded-secondary-keys', severity: 'warning',
    message: `${floodedSecondaryKeys.length} 个副触发词出现在至少 6 条不同条目中；副键只在主键命中后参与逻辑判断，不等于独立触发。`, count: floodedSecondaryKeys.length });
  if (shortKeys.length) warnings.push({ code: 'short-keys', severity: 'warning',
    message: `${shortKeys.length} 个单字主触发词过于宽泛。`, count: shortKeys.length });
  if (shortSecondaryKeys.length) warnings.push({ code: 'short-secondary-keys', severity: 'warning',
    message: `${shortSecondaryKeys.length} 个单字副触发词过于宽泛。`, count: shortSecondaryKeys.length });
  if (deadEntries.length) warnings.push({ code: 'dead-entries', severity: 'warning',
    message: `${deadEntries.length} 条非常驻条目没有主触发词，正常对话不会命中。`, count: deadEntries.length });
  return { totalEntries: entries.length, enabledEntries: enabled.length, constantEntries: constants.length,
    constantCharacters, books: bookRows, duplicateTitles, duplicateContent, floodedKeys, floodedSecondaryKeys, floodedCombinedKeys,
    shortKeys, shortSecondaryKeys, deadEntries, warnings, checked: 'static-worldbook-health' };
}

export function summarizeWorldbookHealth(report, limit = 12) {
  return { totalEntries: report.totalEntries, enabledEntries: report.enabledEntries,
    constantEntries: report.constantEntries, constantCharacters: report.constantCharacters,
    duplicateTitleCount: report.duplicateTitles.length, duplicateContentCount: report.duplicateContent.length,
    floodedKeyCount: report.floodedKeys.length, floodedSecondaryKeyCount: report.floodedSecondaryKeys.length,
    floodedCombinedKeyCount: report.floodedCombinedKeys.length,
    shortKeyCount: report.shortKeys.length, shortSecondaryKeyCount: report.shortSecondaryKeys.length, deadEntryCount: report.deadEntries.length,
    warnings: report.warnings, duplicateTitles: report.duplicateTitles.slice(0, limit),
    duplicateContent: report.duplicateContent.slice(0, limit),
    floodedKeys: report.floodedKeys.slice(0, limit), floodedSecondaryKeys: report.floodedSecondaryKeys.slice(0, limit),
    floodedCombinedKeys: report.floodedCombinedKeys.slice(0, limit),
    shortKeys: report.shortKeys.slice(0, limit), shortSecondaryKeys: report.shortSecondaryKeys.slice(0, limit),
    deadEntries: report.deadEntries.slice(0, limit) };
}
const withWorldbookHealth = (result, card) => {
  const health = auditWorldbookHealth(card);
  return health.totalEntries >= 30 ? { ...result, worldbookHealth: summarizeWorldbookHealth(health) } : result;
};

function worldbookCandidate(card, { path, entryNumber, patch }, singleBook) {
  const index = entryNumber - 1;
  const apply = (draft, path, index) => {
    for (const [key, value] of Object.entries(patch)) changeOriginalWorldbook(draft, { path, index, key, value });
    return draft.snapshot().card;
  };
  // 容器间可能联动。仅唯一、已核对的标准主书可缩小编辑范围；逐字段仍走原生写法。
  if (!singleBook?.wrapped || singleBook.error || !singleBook.entries[index] ||
      !isDeepStrictEqual(path, card.data ? ['data', 'character_book'] : ['character_book']))
    return apply(draftOf(card), path, index);
  const row = apply(draftOf({ character_book: { entries: [singleBook.entries[index]] } }), ['character_book'], 0);
  // 这里共享的未改行只供同步投影；cardFields 在跨出组装边界前复制整份提案。
  const entries = singleBook.entries.slice();
  entries[index] = row.character_book.entries[0];
  const character_book = { ...singleBook.value, entries };
  return card.data ? { ...card, data: { ...card.data, character_book } } : { ...card, character_book };
}

// 只压缩技术预览。按实际落到原卡的字段生成块路径，不能直接把 patch 键当作原生键。
function compactEntryPreview(card, candidate, before, changes, { path, entryNumber }) {
  if (changes.length !== 1 || changes[0].id !== 'worldbook' ||
      !isDeepStrictEqual(path, card.data ? ['data', 'character_book'] : ['character_book'])) return changes;
  const index = entryNumber - 1, blocks = [];
  for (const diff of workshopEditDiff(before.fields, changes)) {
    const [, entries, slot, ...keys] = diff.path;
    if (entries !== 'entries' || slot !== String(index) || !keys.length || !Object.hasOwn(diff, 'after')) return changes;
    blocks.push({ path: sourcePath([...path, 'entries', index, ...keys]), value: diff.after });
  }
  const compact = blocks.map(({ path, value }) => ({ id: 'block:' + path, value }));
  if (!blocks.length || Buffer.byteLength(JSON.stringify(compact)) >= Buffer.byteLength(JSON.stringify(changes))) return changes;
  let replay;
  try { replay = applyCardBlockChanges(card, blocks); }
  catch (error) {
    if (error.code === 'CARD_BLOCK_READONLY') return changes;
    throw error;
  }
  return isDeepStrictEqual(replay, candidate) && isDeepStrictEqual(replay, applyFields(card, { runtimeId: 'sillytavern' }, changes))
    ? compact : changes;
}

// Observe only the guard itself, never a failed source read or a returned tool payload.
export function checkWorkshopScope(input, onScopeRejection) {
  try { assertWorkshopScope(input); }
  catch (error) {
    if (error.code === 'WORKSHOP_SCOPE_RESTRICTED') onScopeRejection?.(error.rejectedFields);
    throw error;
  }
}

// The caller's approval is for one saved revision. A file generation is a
// read cache key, not an edition: AT may retain history without changing the work.
function savedTrialCheck(port, source, initialBasis) {
  const blocked = (errorCode, message) => Object.assign(hostError('AGENT_TOOL_BLOCKED', message), {
    retryable: false, blocker: { tool: 'run_workshop_trial', errorCode, attempts: 1, nextStep: 'review' },
  });
  const stale = () => blocked('WORKSHOP_TRIAL_STALE', '试玩所用的工作稿或底本已变化。请核对原请求和用量，重新读取要试的版本。');
  const sameDraft = current => current && !current.sourceChanged && current.revision === source.revision &&
    current.sourceRevision === source.sourceRevision && current.stOrigin === source.stOrigin &&
    isDeepStrictEqual(current.card, source.card) && isDeepStrictEqual(current.preset, source.preset);
  let basis = initialBasis;
  return async (saved, verifyReservation) => {
    if (port.isCurrent?.() === false || source.sourceChanged || saved && !sameDraft(saved)) throw stale();
    try { await verifyReservation?.(); }
    catch (error) {
      if (error.code === 'WORKSHOP_TRIAL_STALE' || error.code === 'WORKSHOP_TRIAL_RECORD_UNAVAILABLE')
        throw blocked(error.code, error.message);
      throw error;
    }
    const current = await port.captureTrialBasis?.();
    if (basis !== undefined && isDeepStrictEqual(basis, current)) return;
    if (basis?.source?.origin !== current?.source?.origin || !sameDraft(await port.readSource())) throw stale();
    if (current !== undefined && !isDeepStrictEqual(current, await port.captureTrialBasis())) throw stale();
    basis = current;
  };
}

// One position belongs to one original container, not a filtered result or a
// similarly named mirror. Keep a digest of the entire row, not just its ID.
const entryDigest = entry => hash('sha256', JSON.stringify(entry));
function checkPosition(entryReads, { path, entryNumber }, target) {
  const seen = entryReads.get(JSON.stringify(path));
  const digest = seen?.rows.get(entryNumber - 1)?.digest;
  if ((seen?.complete || digest) && (target == null || digest !== entryDigest(target)))
    throw Object.assign(hostError('AGENT_DRAFT_CHANGED', seen.kind === 'worldbook'
      ? '世界书已变化，请重新定位并用 read_card_blocks 或 read_worldbook_entry 读取目标条目后再提案'
      : '已读条目发生变化，请用 read_card_blocks 或 read_card_structure 重新核对路径、标识和序号后再提案'),
      { recoverableTool: true });
  return digest !== undefined;
}
function* blockPositions(path) {
  // The row can contain an array (book keys) or belong to one (a character's openings).
  for (const [index, part] of path.entries()) {
    if (!Number.isInteger(part)) continue;
    const container = path.slice(0, index);
    if (container.at(-1) === 'entries') container.pop();
    yield { path: container, entryNumber: part + 1, end: index + 1 };
  }
}
function checkBlockPosition(entryReads, card, path) {
  for (const position of blockPositions(path)) {
    if (checkPosition(entryReads, position, sourceValue(card, path.slice(0, position.end)))) return;
  }
}

// The same draft revision may refer to another published ST card. Keep
// these bindings on the receiving session, not on the shared draft port.
const deliveredBlocks = new WeakMap();
function readEdition(source) {
  if (source?.stOrigin || source?.stReviewEdition) return { stOrigin: source.stOrigin, edition: source.stReviewEdition };
}
function checkReadEdition(source, basis) {
  if (basis && (basis.stOrigin !== source.stOrigin || !isDeepStrictEqual(basis.edition, source.stReviewEdition)))
    throw Object.assign(hostError('AGENT_DRAFT_CHANGED', '已读内容的底本或正式版本已变化，请重读目标原行或原卡块后再提案。'),
      { recoverableTool: true });
}
function readAtPosition(entryReads, { path, entryNumber }) {
  return entryReads.get(JSON.stringify(path))?.rows.get(entryNumber - 1);
}
// The field and batch tools both accept operations. Check the target IDs
// before merging: the resulting whole book no longer says which rows were named.
function bookBatchGuard(entryReads, batch) {
  const receipts = deliveredBlocks.get(entryReads)?.bookIds;
  if (!receipts?.size || !['patch', 'upsert'].includes(batch?.operation) || !Array.isArray(batch.entries)) return;
  const ids = batch.entries.filter(row => row?.id != null).map(row => String(row.id)).filter(id => receipts.has(id));
  if (!ids.length) return;
  return (source, book) => {
    const path = mainBookPath(source.card), key = JSON.stringify(path);
    const changed = () => hostError('AGENT_DRAFT_CHANGED', '世界书条目已变动，请重读目标原行。要重建已删除的条目，请先重读当前主书。');
    let present;
    for (const id of ids) {
      const seen = receipts.get(id);
      if (seen.key !== key) throw changed();
      checkReadEdition(source, seen.basis);
      if (seen.index === undefined) {
        if (seen.revision !== source.revision || !Array.isArray(book?.entries)) throw changed();
        present ??= new Set(book.entries.filter(row => row.id != null).map(row => String(row.id)));
        if (present.has(id)) throw changed();
      } else {
        const position = { path, entryNumber: seen.index + 1 };
        if (readAtPosition(entryReads, position) !== seen) throw changed();
        checkPosition(entryReads, position, book?.entries?.[seen.index]);
      }
    }
  };
}
function checkDeliveredBlocks(source, entryReads, paths, changes, patchPath) {
  const index = deliveredBlocks.get(entryReads);
  if (!index) return;
  const targets = new Set(paths);
  // A scalar field can name the same leaf as a block. A whole collection
  // does not identify a particular entry the assistant previously read.
  const textFields = new Map();
  if (changes) for (const field of stFields(source.card)) {
    if (field.type !== 'string') continue;
    const path = sourcePath(field.path);
    if (changes.some(change => change.id === field.id)) targets.add(path);
    if (targets.has(path)) textFields.set(path, field.path);
  }
  for (const path of targets) {
    let seen = index.byPath.get(path);
    // A later full row supplies its children too, even across read tools.
    if (path.includes('[')) for (const position of blockPositions(parseSourcePath(path).path)) {
      const row = readAtPosition(entryReads, position);
      if (row?.basis && (!seen || row.order > seen.order)) seen = row;
    }
    checkReadEdition(source, seen?.basis);
    // A literal patch was computed on this revision's text. A replacement
    // must instead match the last value actually delivered at this address.
    if (seen?.text !== undefined && path !== patchPath && textFields.has(path) &&
        sourceValue(source.card, textFields.get(path)) !== seen.text)
      throw Object.assign(hostError('AGENT_DRAFT_CHANGED', '已读字段的内容已变化，请重读这一栏后再提案。'),
        { recoverableTool: true });
  }
}

// Snapshot one tool result, not a whole batch. A page updates only the
// original positions it contains. A list replaces only its own container.
function entryRead(entryReads, pending, basis, mainPath) {
  const mainKey = JSON.stringify(mainPath);
  const changes = new Map();
  if (!deliveredBlocks.has(entryReads)) deliveredBlocks.set(entryReads, { order: 0, byPath: new Map() });
  const deliveries = deliveredBlocks.get(entryReads);
  const order = ++deliveries.order;
  let publishBlocks;
  const row = (path, index, entry, kind = 'worldbook') => {
    const key = JSON.stringify(path);
    if (!changes.has(key)) changes.set(key, { kind, rows: new Map() });
    const id = kind === 'worldbook' && key === mainKey && entry?.id != null ? String(entry.id) : undefined;
    changes.get(key).rows.set(index, { digest: entryDigest(entry), id });
  };
  function list(path, kind, entries) {
    if (!path || !Array.isArray(entries)) return;
    changes.set(JSON.stringify(path), { kind, complete: true, rows: new Map() });
    entries.forEach((entry, index) => row(path, index, entry, kind));
  }
  function bindPaths(paths) {
    if (!basis || !paths.length) return;
    publishBlocks = () => {
      for (const [path, text] of paths) {
        if (deliveries.byPath.get(path)?.order > order) continue;
        deliveries.byPath.set(path, { basis, order, text });
      }
    };
    return publishBlocks;
  }
  // An old spill may reach EOF after another tool delivered a newer draft.
  // Keep the revision fence and break ties by read order. In particular an
  // opening's original row and its block must agree after a late spill.
  function publish(revision) {
    publishBlocks?.();
    for (const [key, next] of changes) {
      // Revisions are comparable only within the same edition. A new
      // source can start at zero; a delayed spill must not supersede it.
      const stamp = basis ? { revision, order, basis } : { revision, order };
      const newer = previous => previous && (previous.revision === revision || !isDeepStrictEqual(previous.basis, stamp.basis)
        ? previous.order > order : previous.revision > revision);
      if (!entryReads.has(key)) entryReads.set(key, { kind: next.kind, rows: new Map() });
      const current = entryReads.get(key);
      if (newer(current.list)) continue;
      // Batch IDs belong to the main book only. A newer neighbour at the
      // old position must not erase the receipt of a moved or deleted row.
      const primary = next.kind === 'worldbook' && key === mainKey && !newer(deliveries.bookList);
      const ids = primary ? deliveries.bookIds ??= new Map() : undefined;
      if (next.complete) {
        if (ids) {
          const list = deliveries.bookList = { ...stamp, key };
          // Only a complete delivery can supersede a former ID with absence.
          // Rows actually present get their own receipt below.
          for (const [id, previous] of ids) if (!newer(previous)) ids.set(id, list);
        }
        current.complete = true;
        current.list = stamp;
        for (const [index, previous] of current.rows) {
          if (!newer(previous) && !next.rows.has(index)) current.rows.delete(index);
        }
      }
      for (const [index, { digest, id }] of next.rows) {
        const received = { digest, ...stamp, ...(ids && id !== undefined && { key, index }) };
        if (ids && id !== undefined && !newer(ids.get(id))) ids.set(id, received);
        if (!newer(current.rows.get(index))) current.rows.set(index, received);
      }
    }
  }
  return {
    row,
    list,
    bindPaths,
    scalars(layout, fields) {
      if (!layout?.textFields) return;
      const paths = layout.textFields.filter(field => typeof fields?.[field.id] === 'string')
        .map(field => [sourcePath(field.path), fields[field.id]]);
      bindPaths(paths);
    },
    blocks(blocks, positions) {
      const paths = [];
      function visit(block, covered) {
        if (block.editable) {
          // Whole rows already bind their contents. Do not keep a second
          // copy of the text of every item in a large book.
          const scalar = !covered && !positions.has(block.path) && typeof block.value === 'string';
          paths.push([block.path, scalar ? block.value : undefined]);
        }
        // Whole rows already cover their children. A section header or
        // an editable slot that does not exist is not delivered material.
        if (!covered && block.editable && block.meta.present) positions.add(block.path);
        const included = covered || positions.has(block.path);
        for (const child of block.children) visit(child, included);
      }
      for (const block of blocks) visit(block, false);
      bindPaths(paths);
    },
    book(path, book) {
      list(path, 'worldbook', Array.isArray(book) ? book : book?.entries);
    },
    completeBooks() {
      // A block query can span several books. It only names containers
      // that still have a returned row, never an absent or empty alias.
      for (const change of changes.values()) if (change.kind === 'worldbook') change.complete = true;
    },
    finish(value, { fieldPath, positions, wholeCard = false } = {}) {
      // A standalone caller receives exactly this object. A bound transport
      // can still replace it with a locator, or never deliver it at all.
      if (!pending) publish(value.revision);
      else if (changes.size || publishBlocks) {
        // A field's path is part of its private page identity: different
        // fields can share entire runs of bytes between their distinct ends.
        const path = fieldPath ?? value.path;
        const rows = Array.isArray(path) && changes.get(JSON.stringify(path));
        // A reduced book can accompany real card fields. The catalogue
        // itself and an empty list do not supply an original row.
        const bound = wholeCard ? publishBlocks || [...changes.values()].some(change => change.rows.size)
          : fieldPath ? publishBlocks || rows?.rows.size : rows?.kind === 'worldbook' && rows.rows.size;
        let bookEdition;
        if ((bound || positions?.size) && basis?.stOrigin && basis.edition?.origin) {
          const source = [basis.stOrigin, basis.edition.origin, basis.edition.version];
          if (fieldPath) source.push(fieldPath);
          bookEdition = positions ? { source, positions: [...positions].sort() } : source;
        }
        pending.set(value, { publish: publish.bind(null, value.revision), bookEdition });
      }
      return value;
    },
  };
}

// Reserve the save's position among this conversation's reads. Only the
// transport may publish it, after the complete reply reaches the next step.
export function savedTextDelivery(entryReads, { before, saved }, diff) {
  const basis = readEdition(before);
  if (!basis) return;
  const paths = [];
  for (const field of stFields(saved.card)) {
    if (field.type !== 'string') continue;
    const path = sourcePath(field.path);
    const item = diff.find(row => row.path.length === 1 &&
      (row.path[0] === field.id || row.path[0] === 'block:' + path));
    if (typeof item?.after === 'string' && item.after === sourceValue(saved.card, field.path))
      paths.push([path, item.after]);
  }
  if (paths.length) return entryRead(entryReads, undefined, basis).bindPaths(paths);
}

/** Granular adapters produce the existing proposal contract, never commit by themselves. */
export function bindWorkshopCardTools02({ port, propose, atFieldProposal, targetScope, runTrial, trialRecords, hasPendingEdits, requestRollback, checkpoint, assertWriteAllowed,
  guidedDiscovery = false, automatic = false, entryReads = new Map(), pendingEntryReads, onScopeRejection }) {
  const selected = normalizeTargetScope(targetScope);
  if (!port?.readStructure) return {};
  // port 按作品共享；原文只属于读到它的会话，不能用另一会话的重读解除冲突。
  const existingSt = port.editCard && port.runtimeId === 'sillytavern';
  const regexCheck = existingSt && typeof port.validateTech === 'function';
  const showRegexCheck = regexCheck && (selected.mode === 'full' || selected.section === 'regex');
  const beginRead = source => existingSt ? entryRead(entryReads, pendingEntryReads, readEdition(source),
    source?.card ? mainBookPath(source.card) : source?.worldbook) : undefined;
  const indexedEdit = async (id, input, context) => {
    if (!existingSt) return { before: await port.readStructure(), draft: draftOf((await port.readSource()).card), context };
    const source = await port.readSource({ forReview: true }), { card, revision } = source;
    const before = { fields: cardFields(card, { runtimeId: port.runtimeId }) };
    const checkRow = (path, entries) => {
      const position = { path, entryNumber: input.entryNumber };
      checkPosition(entryReads, position, entries?.[input.entryNumber - 1]);
      checkReadEdition(source, readAtPosition(entryReads, position)?.basis);
    };
    checkRow(entryPaths(card)[id] ?? input.path, before.fields[id]);
    return { before, draft: draftOf(card), checkRow,
      context: { ...context, textPatchProposal: { revision, entryBasis: readEdition(source) } } };
  };
  const inspection = createCardInspectionService();
  const guidedCheck = guidedDiscovery || port.validateTech ? { preview:{type:'boolean'}, technicalValidationId: { type: 'string', description: '先用 validate_card_tech 核对同一候选并携带通过凭据' } } : {};
  const assertChanges = async (changes, card) => {
    if (selected.mode === 'full') return;
    checkWorkshopScope({ targetScope: selected, changes, card: card ?? (await port.readSource()).card }, onScopeRejection);
  };
  // Derive the changed leaves with the original row writer, including any
  // coupled fields (for example enabled and disabled). Never search by ID.
  const regexChanges = async input => {
    fields(input, Object.keys(regexEntryFields));
    checkRegexEntry(input);
    const source = await port.readSource({ forReview: true }), { card, revision } = source;
    const entryBasis = readEdition(source);
    const { path, entryNumber, patch } = input, index = entryNumber - 1;
    if (!isDeepStrictEqual(path, regexPath(card)))
      throw hostError('AGENT_DRAFT_READ', '不是主正则容器。请用 read_card_blocks 核对 meta.regexEntry；其他来源按可写块原路径核对。');
    const container = describeOriginalRegexes(card).find(row => isDeepStrictEqual(row.path, path));
    if (container?.error) throw hostError('AGENT_DRAFT_READ', container.error);
    const rules = container?.entries, target = rules?.[index];
    checkPosition(entryReads, input, target);
    checkReadEdition(source, readAtPosition(entryReads, input)?.basis);
    if (!target || typeof target !== 'object' || Array.isArray(target))
      throw hostError('AGENT_DRAFT_READ', '此处没有正则，请从 read_card_blocks 取目标的 meta.regexEntry，不使用 ID 或筛选页内序号。');
    const draft = draftOf({ regex_scripts: [target] });
    for (const [key, value] of Object.entries(patch)) changeOriginalRegex(draft, { path: ['regex_scripts'], index: 0, key, value });
    const next = draft.snapshot().card.regex_scripts[0];
    if (isDeepStrictEqual(next, target)) throw hostError('AGENT_PROPOSAL_INVALID', '这项修改与当前值相同');
    const mirror = describeWorkshopRegexMirror(card);
    if (mirror) {
      if (!isDeepStrictEqual(path, mirror.extensionPath) || !port[mirrorBasis]) throw reviewChanged();
      checkReadEdition(source, readAtPosition(entryReads, { path: mirror.directPath, entryNumber })?.basis);
      const keys = Object.keys(next).filter(key => !isDeepStrictEqual(next[key], target[key]));
      const changes = [mirror.extensionPath, mirror.directPath].flatMap(base => keys.map(key => ({
        id: 'block:' + sourcePath([...base, index, key]), value: structuredClone(next[key]),
      })));
      const paths = changes.map(change => change.id.slice(6));
      const seen = await port.registerBlockPaths(paths, { entryReads, targetScope: selected, changes, onScopeRejection });
      if (seen !== revision) throw reviewChanged();
      return { changes, revision, entryBasis, regexBasis: await port[mirrorBasis](source, changes) };
    }
    const changes = [{ id: 'regex', value: structuredClone(rules.with(index, next)) }];
    await assertChanges(changes, card);
    if (port[packedLayout]?.(source)) assertWorkshopLocalWorldbookEdit(card, applyFields(card, { runtimeId: 'sillytavern' }, changes));
    return { changes, revision, entryBasis };
  };
  const proposeDraft = async (input, before, candidate, context, entrySource) => {
    const { summary, technicalValidationId, preview } = input;
    const after = cardFields(candidate, { runtimeId: 'sillytavern' });
    const changes = Object.keys(after).filter(id => !isDeepStrictEqual(after[id], before.fields[id])).map(id => ({ id, value: after[id] }));
    if (!changes.length) throw hostError('AGENT_PROPOSAL_INVALID', '这项修改与当前值相同');
    await assertChanges(changes);
    if (preview === true) return { changes: entrySource ? compactEntryPreview(entrySource, candidate, before, changes, input) : changes };
    return propose({ summary, changes, ...(technicalValidationId === undefined ? {} : { technicalValidationId }) }, context);
  };
  const readBlockSource = async paths => {
    const index = existingSt && deliveredBlocks.get(entryReads);
    if (!index || !paths.some(path => index.byPath.has(path))) return port.readSource();
    const source = await port.readSource({ forReview: true });
    checkDeliveredBlocks(source, entryReads, paths);
    return source;
  };
  const proposeCardBlocks = async (input, context) => {
    fields(input, ['summary', 'changes', 'technicalValidationId']); for (const change of input.changes) fields(change, ['path', 'value']);
    const paths = input.changes.map(change => change.path);
    const source = await readBlockSource(paths), base = source.card.data && typeof source.card.data === 'object' ? 'data.' : '';
    if (context?.textPatchProposal && context.textPatchProposal.revision !== source.revision)
      throw Object.assign(hostError('AGENT_DRAFT_CHANGED', '计算文本补丁期间草稿已变化，请重新读取相关块'), { recoverableTool: true });
    if (existingSt) {
      if (!context?.textPatchProposal) for (const path of paths) checkBlockPosition(entryReads, source.card, parseSourcePath(path).path);
      const patchPath = context?.textPatchProposal ? paths[0] : undefined;
      context = { ...context, textPatchProposal: { revision: source.revision, paths, patchPath } };
    }
    const notes = `${base}creator_notes`;
    const changes = input.changes.map(change => ({ id: change.path === notes ? 'creator_notes' : `block:${change.path}`, value: change.value }));
    await assertChanges(changes, source.card);
    await port.registerBlockPaths(input.changes.filter(change => change.path !== notes).map(change => change.path));
    return propose({ summary: input.summary, changes, ...(input.technicalValidationId !== undefined && {technicalValidationId:input.technicalValidationId}) }, context);
  };
  const trialInputs = { engine: { type: 'string', enum: ['sillytavern', 'agent-tavern'] },
    openingIndex: { type: 'integer', minimum: 0,
      description: '按当前稿的普通开场顺序从 0 计，1 是第一条备用。省略时使用默认开场；指定时按 opening.index 核对本局。' },
    prompts: { type: 'array', minItems: 1, items: string } };
  if (hasPendingEdits) trialInputs.compareSaved = {
    type: 'object', additionalProperties: false, required: ['expectedRevision'],
    properties: { expectedRevision: { type: 'integer', minimum: 0 },
      ...(port.runtimeId === 'agent-tavern' && { expectedSourceRevision: string }) },
    description: '有待审改动时先等作者处理，再重读试玩。仅在作者明确要求对照已存版时传入，待审改动不参与。' +
      (port.runtimeId === 'agent-tavern' ? '用 read_at_worldbook 或 read_at_state 的最新 batchBasis。' : '用 read_card_index 的 revision 填 expectedRevision。'),
  };
  if (trialRecords) trialInputs.readLast = { type: 'boolean', enum: [true],
    description: '中断后只传 readLast:true，查本段同版最近一次报告，不另开局。trialRecord.status 为 notSaved 或 superseded 时以当次回执为准，不重跑。' };
  if (port.runtimeId === 'agent-tavern') {
    trialInputs.watchHud = {
      type: 'array', minItems: 1, uniqueItems: true, items: string,
      description: '用 read_at_state 核对 hud.fields 后点名数值键。每楼 variables.hud 返回 key、before、after；差额两端都点名才在 display.hudDifferences 报告该行实际投影。null 表示该楼未读到数值。',
    };
    trialInputs.watchEntries = {
      type: 'array', minItems: 1, uniqueItems: true, items: string,
      description: '用 read_at_worldbook 的 ID 分岗核对。用 writerAdoption.requestId 在本楼 writerRequests 找到采稿包：final 末答、tool-fallback 空停沿用工具轮答文，unknown 或缺项不推断。各包看 entries 的 delivery 和 via（直接注入、留用、对照或工具读取）。settlementRules 的 deliveries 与 settlementRequests 同序：exact 同文、changed 不同、partial 片段、omitted 预算省略、notListed 此栏未列、unknown 未知。每次结算另看 deliveredTurn 的原话 input 和存档原答 text；omitted 数组是缺段的码点范围[起,止)，writerTruncated 指主笔未写完，deliveredTurn 为 null 表示无法核实。请求数组为空表示未观察到调用。injectedIds 只计引擎新注入，retainedIds 是静态留用，执行结果另核数值。',
    };
  }
  const trialTools = typeof runTrial === 'function' ? {
    run_workshop_trial: tool('用当前已应用稿隔离试玩，不写正式档。返回逐楼回复、字数、世界书注入 ID 与常驻/关键词统计、解析错误和协议泄露。核对 settlement 与变量变化，正文不证明已记账。no-writer 表示本楼未调用主笔。stopped 表示已停，remainingPrompts 是未发送条数；reason 为 inquiry 时查卡没有产生正文楼。界面须另验。engine 可选 sillytavern 或 agent-tavern。',
      trialInputs, trialRecords ? [] : ['prompts'], async (input, context) => {
        try {
          fields(input, Object.keys(trialInputs));
          if (input.readLast !== undefined && (input.readLast !== true || Object.keys(input).length !== 1))
            throw hostError('WORKSHOP_TRIAL_INPUT', '查上次报告只传 readLast:true，不能同时请求试玩。');
          if (input.compareSaved !== undefined) fields(input.compareSaved, Object.keys(trialInputs.compareSaved.properties));
        }
        catch (error) { throw Object.assign(error, { recoverableTool: true }); }
        if (input.readLast) return trialRecords.read(async () => {
          const source = await port.readSource();
          if (await hasPendingEdits(source)) throw Object.assign(hostError('WORKSHOP_EDIT_PENDING',
            '本段仍有改动待审。请先处理差异，再核对上次试玩所用的版本。'), { recoverableTool: true });
          return source;
        });
        if (!Array.isArray(input.prompts) || !input.prompts.length ||
            input.prompts.some(text => typeof text !== 'string' || !text.trim()))
          throw Object.assign(hostError('WORKSHOP_TRIAL_INPUT', '试玩需要非空玩家输入'), { recoverableTool: true });
        const initialBasis = await port.captureTrialBasis?.();
        const source = await port.readSource();
        const pending = await hasPendingEdits?.(source);
        if (pending && !input.compareSaved)
          throw Object.assign(hostError('WORKSHOP_EDIT_PENDING', '本段有改动尚未应用，未开始试玩。请等作者确认或拒绝后重读工作稿。只有作者明确要求对照已存版时才用 compareSaved。'),
            { recoverableTool: true });
        const basis = input.compareSaved;
        if (basis && (basis.expectedRevision !== source.revision || basis.expectedSourceRevision !== source.sourceRevision || source.sourceChanged))
          throw Object.assign(hostError('AGENT_DRAFT_CHANGED', '对照版本与当前已存稿不符，未开始试玩。请重读工作稿及底本修订。'), { recoverableTool: true });
        const finish = await trialRecords?.begin(source, input.engine ?? port.runtimeId);
        const checkDraft = savedTrialCheck(port, source, initialBasis);
        const verifySavedTrial = saved => checkDraft(saved, finish?.verify);
        const report = await runTrial({ ...(input.engine ? { engine: input.engine } : {}), prompts: input.prompts,
          ...(input.openingIndex !== undefined && { openingIndex: input.openingIndex }),
          ...(input.watchHud !== undefined && { watchHud: input.watchHud }),
          ...(input.watchEntries !== undefined && { watchEntries: input.watchEntries }) }, {
          ...(context?.signal ? { signal: context.signal } : {}),
          verifySavedTrial, expectedRevision: source.revision,
          ...(source.sourceRevision === undefined ? {} : { expectedSourceRevision: source.sourceRevision }) });
        await verifySavedTrial();
        const result = pending ? { ...report, pendingChangesExcluded: true } : report;
        if (!finish) return result;
        const recorded = await finish(result);
        // Recording the report can yield to a manual save. Its reservation
        // is now complete; verify the draft, not the spent reservation.
        await checkDraft();
        return recorded;
      }),
  } : {};
  if (trialRecords) trialTools.run_workshop_trial.parameters.oneOf = [
    { required: ['prompts'], not: { required: ['readLast'] } }, { required: ['readLast'], maxProperties: 1 },
  ];
  const tools = {
    ...trialTools,
    ...(!automatic && port.prepareNotesRepair ? {
      propose_creator_notes_repair: tool('仅本轮首块退回且其余四栏仍符合作者意图时使用。自动补入已确认要求；notes 只写使用说明，省略保留退回备注。整块仍须批准。',
        { repairId: string, summary: string, notes: string }, ['repairId', 'summary'], async (input, context) => {
          try {
            fields(input, ['repairId', 'summary', 'notes']);
            if (typeof input.summary !== 'string' || !input.summary.trim() ||
                (Object.hasOwn(input, 'notes') && typeof input.notes !== 'string'))
              throw hostError('AGENT_PROPOSAL_INVALID', '请提供修改摘要，使用说明须为文字');
          } catch (error) { throw Object.assign(error, { recoverableTool: true }); }
          const { changes, revision } = await port.prepareNotesRepair(input);
          await assertChanges(changes);
          // Reuse the text patch fence for the bridge's own read after assembly.
          return propose({ summary: input.summary, changes }, { ...context, textPatchProposal: { revision } });
        }),
    } : {}),
    ...(port.saveMilestone && port.listMilestones ? {
      save_workshop_milestone: tool('保存当前已写入草稿的完整里程碑和续跑游标；保存推进revision。milestoneCheckpoint=true在阶段结束后停顿，等待作者抽检或试玩确认。',
        { label: string, stage: { type: 'string', enum: ['core', 'worldbook', 'ui-regex', 'polish', 'custom'] },
          resumeCursor: { type: 'object' }, expectedRevision: { type: 'integer', minimum: 0 }, milestoneCheckpoint: { type: 'boolean' } },
        ['label', 'stage', 'expectedRevision'], async (input, context) => {
          try { fields(input, ['label', 'stage', 'resumeCursor', 'expectedRevision', 'milestoneCheckpoint']); }
          catch (error) { throw Object.assign(error, { recoverableTool: true }); }
          if (input.milestoneCheckpoint && !checkpoint) throw hostError('AGENT_APPROVAL_REQUIRED', '阶段停顿需要宿主作者审批入口');
          await assertWriteAllowed?.();
          context?.signal?.throwIfAborted();
          const { milestoneCheckpoint, ...saveInput } = input;
          let saved;
          try { saved = await port.saveMilestone(port.pendingCheckpoint ? input : saveInput); }
          catch (error) {
            if (['WORKSHOP_MILESTONE_INPUT', 'WORKSHOP_COPY_STALE', 'WORKSHOP_CHECKPOINT_PENDING'].includes(error?.code))
              throw Object.assign(error, { recoverableTool: true });
            throw error;
          }
          context?.signal?.throwIfAborted();
          return milestoneCheckpoint ? { ...saved, ...await checkpoint({ milestoneId: saved.milestoneId, expectedRevision: saved.revision }) } : saved;
        }),
      list_workshop_milestones: tool('按保存顺序返回里程碑摘要数组。只用标有 current:true 的那一项自己的 resumeCursor 续做。没有当前项或该项没有游标时，先核对当前稿和待办，不按顺序或相同内容借用其他游标。游标不代表写入许可。', {}, [], async input => {
        fields(input, []); return port.listMilestones();
      }),
    } : {}),
    ...(port.rollbackToMilestone && requestRollback ? {
      rollback_workshop_milestone: tool('申请回滚到旧里程碑；始终等待作者显式确认，不直接覆盖当前草稿。确认后仍可用撤销反悔。',
        { milestoneId: string, expectedRevision: { type: 'integer', minimum: 0 } }, ['milestoneId', 'expectedRevision'], async (input, context) => {
          fields(input, ['milestoneId', 'expectedRevision']);
          if (selected.mode !== 'full') throw Object.assign(hostError('WORKSHOP_SCOPE_RESTRICTED',
            '里程碑回滚恢复整张卡；请切换到完整工坊范围后由作者确认'), { recoverableTool: true });
          await assertWriteAllowed?.();
          return requestRollback(input, context);
        }),
    } : {}),
    propose_card_fields: tool('提出当前工作副本字段修改；仅当前区由宿主硬限制，仍由原工坊许可决定保存或确认。',
      { summary: string, technicalValidationId: string, changes: { type: 'array', minItems: 1, items: { type: 'object',
        properties: { id: string, value: {}, delete: { type: 'boolean', const: true }, comment: string },
        required: ['id'], additionalProperties: false, oneOf: [
          { required: ['value'], not: { required: ['delete'] } },
          { required: ['delete'], not: { required: ['value'] } },
        ] } } }, ['summary', 'changes'], async input => {
        fields(input, ['summary', 'changes', 'technicalValidationId']);
        await assertChanges(input.changes);
        return propose(input);
      }),
    read_card: tool('小卡返回完整字段；大卡默认世界书目录摘要。正文用 read_worldbook_entries，按 nextOffset 续页；溢出用 read_spill 按原游标续读。新增用 propose_worldbook_batch。', {}, [],
      async () => {
        const { entryPaths: paths, ...raw } = await port.readCard({ includeLayout: existingSt });
        const result = summarizeWorkshopCard(raw);
        const read = beginRead(paths);
        read?.scalars(paths, result.fields);
        if (result === raw) read?.book(paths?.worldbook, raw.fields?.worldbook);
        read?.list(paths?.regex, 'regex', result.fields?.regex);
        read?.list(paths?.uiTemplates, 'ui', result.fields?.uiTemplates);
        read?.list(paths?.alternateGreetings, 'opening', result.fields?.alternateGreetings);
        return read ? read.finish(result, { wholeCard: true }) : result;
      }),
    read_worldbook_entries: tool('主世界书第N条直接传entryNumber:N，不用ids或全结构。query查标题和主副关键词，contentQuery按原句查正文，均区分大小写。可先summary:true只列目录，再按原书序号点读。核对path、标题和触发词。editable:false 是装载标记，不是可改正文。sourceId为原ID，缺失时id仅为零基下标。各条件取交集，offset从0起，默认13条。',
      { entryNumber: { type: 'integer', minimum: 1, description: '原书第几条，从1开始，不是ID' },
        ids: { type: 'array', items: { type: ['string', 'integer'] }, description: '按id查，可多条；不是序号' }, query: string,
        contentQuery: { type: 'string', minLength: 1, description: '正文中的原文片段，保留标点和换行，不是正则' },
        offset: { type: 'integer', minimum: 0 }, limit: { type: 'integer', minimum: 1, maximum: 100 }, summary: { type: 'boolean' } }, [],
      async input => {
        fields(input, ['entryNumber', 'ids', 'query', 'contentQuery', 'offset', 'limit', 'summary']);
        const { entryNumber, contentQuery } = input;
        if (entryNumber !== undefined) checkEntryNumber(entryNumber);
        if (contentQuery !== undefined && (typeof contentQuery !== 'string' || !contentQuery.trim()))
          throw Object.assign(hostError('AGENT_DRAFT_READ', 'contentQuery 请填正文中的非空原文片段'), { recoverableTool: true });
        const source = existingSt && !input.summary ? await port.readSource({ forReview: true }) : await port.readSource();
        const { card, revision } = source;
        const layout = port[packedLayout]?.(source);
        const path = layout ? [...layout.path] : mainBookPath(card);
        const book = sourceValue(card, path);
        const rows = layout ? sourceRows(book?.entries) : book == null ? [] : book.entries;
        if (!Array.isArray(rows)) throw Object.assign(hostError('AGENT_DRAFT_READ',
          '主世界书不是条目数组，请用 read_card_index 核对原容器'), { recoverableTool: true });
        const matches = [];
        const start = entryNumber === undefined ? 0 : entryNumber - 1;
        const end = entryNumber === undefined ? rows.length : Math.min(entryNumber, rows.length);
        for (let index = start; index < end; index++) {
          const entry = rows[index];
          if (input.ids && !input.ids.some(id => String(id) === String(entry.id ?? index))) continue;
          if (contentQuery !== undefined && (typeof entry.content !== 'string' || !entry.content.includes(contentQuery))) continue;
          if (input.query && ![entry.comment, entry.name, ...primaryTerms(entry), ...secondaryTerms(entry)]
            .some(value => String(value ?? '').includes(input.query))) continue;
          matches.push(index);
        }
        const offset = input.offset ?? 0, limit = input.limit ?? 13;
        const read = beginRead(source);
        const full = !input.summary && entryNumber === undefined && !input.ids && !input.query && contentQuery === undefined &&
          offset === 0 && limit >= rows.length;
        if (full) read?.book(path, rows);
        const entries = matches.slice(offset, offset + limit).map(index => {
          const entry = rows[index];
          const info = markerInfo(layout, path, index);
          if (input.summary) return { ...directoryEntry(entry, index), ...info };
          if (!full) read?.row(path, index, entry);
          return { ...entry, ...entryLocation(entry, index), ...info };
        });
        const result = { revision, path, total: rows.length, matched: matches.length, offset, entries: structuredClone(entries),
          ...(input.ids && { lookup: '按 ID 查询，非序号。sourceId 为 null 时 id 是零基下标；第 N 条请传 entryNumber:N 核对。' }),
          nextOffset: offset + limit < matches.length ? offset + limit : null };
        return read ? read.finish(result) : result;
      }),
    propose_worldbook_batch: tool('只增补用 append，只传新条目，不传整书。改已有条目用 patch，允许增改合并用 upsert。宿主合并、分配新 id 并检查键和标题，再走原审批。核对回执后继续。',
      { summary: string, batch: batchSchema, technicalValidationId: string,
        planRevision: { type: 'integer', minimum: 0 }, blueprintStep: string, milestoneCheckpoint: { type: 'boolean' } }, ['summary', 'batch'], async (input, context) => {
        try { fields(input, ['summary', 'batch', 'technicalValidationId', 'planRevision', 'blueprintStep', 'milestoneCheckpoint']); }
        catch (error) { throw Object.assign(error, { recoverableTool: true }); }
        const checkBatch = existingSt ? bookBatchGuard(entryReads, input.batch) : undefined;
        const source = checkBatch ? await port.readSource({ forReview: true }) : await port.readSource();
        const book = cardFields(source.card, { runtimeId: 'sillytavern' }).worldbook;
        await assertChanges([{ id: 'worldbook', value: input.batch }], source.card);
        let next;
        try {
          checkBatch?.(source, book);
          next = existingSt ? mergeSourceBook(source, input.batch, port[packedLayout]?.(source))
            : mergeWorkshopWorldbook(book, input.batch);
        }
        catch (error) { throw Object.assign(error, { recoverableTool: true }); }
        const receipt = await propose({ summary: input.summary, changes: [{ id: 'worldbook', value: next }],
          ...(input.technicalValidationId ? { technicalValidationId: input.technicalValidationId } : {}),
          ...(input.planRevision === undefined ? {} : { planRevision: input.planRevision }),
          ...(input.blueprintStep === undefined ? {} : { blueprintStep: input.blueprintStep }),
          ...(input.milestoneCheckpoint === undefined ? {} : { milestoneCheckpoint: input.milestoneCheckpoint }) },
          { ...context, worldbookBatch: input.batch, ...(existingSt && { worldbookProposal: { before: book } }),
            ...(checkBatch && { textPatchProposal: { revision: source.revision, entryBasis: readEdition(source) } }) });
        const touchedEntries = next.entries.flatMap((entry, index) =>
          isDeepStrictEqual(book?.entries?.[index], entry) ? [] : [directoryEntry(entry, index)]);
        return { status: receipt.status, proposalId: receipt.proposalId, draftVersion: receipt.draftVersion,
          ...(receipt.health ? { health: receipt.health } : {}),
          ...(receipt.milestoneCheckpoint ? { milestoneCheckpoint: true } : {}),
          ...(receipt.milestoneId ? { milestoneId: receipt.milestoneId, revision: receipt.revision } : {}),
          ...(receipt.applied ? { applied: receipt.applied } : {}),
          ...(receipt.proposals ? { proposals: receipt.proposals.map(row => ({ proposalId: row.proposalId,
            paths: row.diff.map(diff => diff.path) })) } : {}),
          ...(receipt.diff ? { paths: receipt.diff.map(row => row.path) } : {}),
          total: next.entries.length, batchCount: input.batch.entries.length, entries: touchedEntries,
          keyWarnings: batchKeyWarnings(next, next.entries.filter((entry, index) => index >= (book?.entries?.length ?? 0) ||
            input.batch.entries.some(change => change.id !== undefined && String(change.id) === String(entry.id)))) };
      }),
    audit_worldbook_health: tool('静态体检当前工作副本全部世界书：总条数、常驻条数与字数、重复标题、重复正文、泛滥触发词、单字泛词、无触发词死条目，并给出准确条目ID；泛滥词与单字词条目已附带当前主副触发词，可直接用propose_worldbook_batch(operation:"patch")按ID批量收拢，无需逐条读正文。只诊断，不自动改卡。',
      {}, [], async () => {
        const source = await port.readSource();
        return { ...auditWorldbookHealth(source.card), revision: source.revision };
      }),
    validate_card_tech: tool('只读验证当前工作副本及候选changes的真实技术效果，不保存、不生成对话。世界书给需求正例和负例的完整messages历史、entryId、expectedInjected、expectedScanDepth；按钮给label/text/action（fill或send）。先读结果，下一次提案带technicalValidationId；未通过不能声称技术完成。' +
      (showRegexCheck ? '单条正则用 regexEntry（read_card_blocks 的 meta.regexEntry 加 patch），不混传 changes 或 worldbookBatch。' : '') +
      (existingSt ? '模板改动看 issueComparison：existing、added、uncertain 是 issues 从0起的既有、新增、待核下标，resolved、unverified 是已消除、未能复查的旧诊断。整卡旧问题仍挡审批，不等于本次输入错。' : ''),
      { ...(showRegexCheck && { regexEntry: { type: 'object', properties: regexEntryFields,
          required: Object.keys(regexEntryFields), additionalProperties: false } }),
        worldbookBatch: batchSchema, changes: { type: 'array', items: { type: 'object', properties: { id: string, value: {}, delete:{type:'boolean',const:true}, comment: string }, required: ['id'], additionalProperties: false } },
        worldbookCases: { type: 'array', items: { type: 'object', properties: { name: string, entryId: { type: ['string', 'integer'] },
          expectedInjected: { type: 'boolean' }, expectedScanDepth: { type: 'integer', minimum: 0 }, selection: { type: 'object' },
          messages: { type: 'array', items: { type: 'object', properties: { id: string, role: { type: 'string', enum: ['user', 'assistant', 'system'] }, content: string }, required: ['id', 'role', 'content'], additionalProperties: false } } },
          required: ['name', 'messages', 'entryId', 'expectedInjected'], additionalProperties: false } },
        buttonRequirements: { type: 'array', items: { type: 'object', properties: { label: string, text: string, action: { type: 'string', enum: ['fill', 'send'] } }, required: ['label', 'text', 'action'], additionalProperties: false } } }, [],
      async input => {
        try { fields(input, ['changes', 'worldbookCases', 'buttonRequirements', 'worldbookBatch',
          ...(regexCheck ? ['regexEntry'] : []), ...(port.isGuidedCard && !automatic ? ['reviseSaved'] : [])]);
          if (input.regexEntry !== undefined) {
            const { regexEntry, ...rest } = input;
            if (rest.changes !== undefined || rest.worldbookBatch !== undefined)
              throw hostError('AGENT_PROPOSAL_INVALID', '单条正则请只传 regexEntry，不混入其他修改。');
            const { changes, revision, regexBasis, entryBasis } = await regexChanges(regexEntry);
            return port.validateTech({ ...rest, changes }, { includeHealth: true, expectedRevision: revision, regexBasis, entryBasis });
          }
        } catch (error) { throw Object.assign(error, { recoverableTool: true }); }
        if (input.worldbookBatch) {
          const source = await port.readSource();
          const { worldbookBatch, ...rest } = input;
          let mergedBook;
          try {
            mergedBook = existingSt ? mergeSourceBook(source, worldbookBatch, port[packedLayout]?.(source))
              : mergeWorkshopWorldbook(cardFields(source.card, { runtimeId: 'sillytavern' }).worldbook, worldbookBatch);
          }
          catch (error) { throw Object.assign(error, { recoverableTool: true }); }
          input = { ...rest, changes: [...(rest.changes ?? []), { id: 'worldbook', value: mergedBook }] };
        }
        const healthOf = async () => {
          const source = await port.readSource();
          const worldbookChange = input.changes?.filter(change => change.id === 'worldbook').at(-1);
          return withWorldbookHealth({}, worldbookChange
            ? applyFields(source.card, { runtimeId: 'sillytavern' }, [worldbookChange]) : source.card).worldbookHealth;
        };
        if (port.validateTech) {
          if (existingSt) return port.validateTech(input, { includeHealth: true });
          const result = await port.validateTech(input);
          const health = await healthOf();
          return health ? { ...result, worldbookHealth: health } : result;
        }
        const source = await port.readSource();
        let card;
        try { card = input.changes?.length ? applyFields(source.card, { runtimeId: 'sillytavern' }, input.changes) : source.card; }
        catch (error) { throw Object.assign(error, { recoverableTool: true, revision: source.revision }); }
        return { ...withWorldbookHealth(await validateCardTech(card, input), card), revision: source.revision };
      }),
    read_card_blocks: tool('按统一原卡路径读取可定位块；世界书支持标题/关键词搜索、常驻/递归过滤及0起始分页，正文保留全文。' +
      (showRegexCheck ? '已有卡用 section:"regex" 取主正则 meta.regexEntry，按原位置改一条。' : ''),
      { section: { type: 'string', enum: ['basic', 'character', 'opening', 'worldbook', 'variable', 'regex', 'ui', 'system'] }, query: string,
        filter: { type: 'string', enum: ['all', 'constant', 'keyword', 'recursive'] }, offset: { type: 'integer', minimum: 0 }, limit: { type: 'integer', minimum: 1, maximum: 100 } }, [],
      async input => {
        fields(input, ['section', 'query', 'filter', 'offset', 'limit']);
        const source = existingSt ? await port.readSource({ forReview: true }) : await port.readSource();
        const result = await inspection.inspectCard({ card: source.card, ...input });
        const read = beginRead(source);
        const positions = new Set();
        if (read) for (const block of result.blocks) if (block.kind === 'worldbook') {
          const { path } = parseSourcePath(block.meta.containerPath);
          read.row(path, block.meta.entryIndex, block.value);
          positions.add(block.path);
        }
        if (read && result.offset === 0 && !input.query && (!input.filter || input.filter === 'all') &&
            result.blocks.filter(block => block.kind === 'worldbook').length === result.counts.worldbook) read.completeBooks();
        const layout = result.blocks.some(block => block.kind === 'worldbook') && port[packedLayout]?.(source);
        if (layout) for (const block of result.blocks) {
          if (block.kind !== 'worldbook' || block.meta.containerPath !== sourcePath(layout.path)) continue;
          const info = markerInfo(layout, layout.path, block.meta.entryIndex);
          if (info) {
            Object.assign(block, info);
            markReadOnly(block);
          }
        }
        const primary = showRegexCheck && regexPath(source.card);
        if (read) for (const block of result.blocks) if (block.kind === 'regex' || block.kind === 'ui' || block.kind === 'opening') {
          const { path } = parseSourcePath(block.path), index = path.pop();
          if (!Number.isInteger(index)) continue;
          read.row(path, index, block.value, block.kind);
          positions.add(block.path);
          if (block.kind === 'regex' && isDeepStrictEqual(path, primary)) block.meta.regexEntry = { path, entryNumber: index + 1 };
        }
        read?.blocks(result.blocks, positions);
        const page = { ...result, revision: source.revision };
        return read ? read.finish(page, { positions }) : page;
      }),
    ...(port.registerBlockPaths ? {
      propose_card_blocks: tool('使用read_card_blocks返回的准确path提出字段修改；路径与手动RPC共用，仍由原三档许可决定保存或逐处确认。',
        { summary: string, technicalValidationId:string, changes: { type: 'array', minItems: 1, items: { type: 'object', properties: { path: string, value: {} }, required: ['path', 'value'], additionalProperties: false } } },
        ['summary', 'changes'], input => proposeCardBlocks(input)),
      propose_card_text_patch: tool('先用read_card_blocks读块；target必须在before/after区间内唯一；不做空白、标点或换行归一化；提案仍需作者批准。',
        { summary: string, path: string,
          hunks: textPatchHunks,
          technicalValidationId: string },
        ['summary', 'path', 'hunks'], async input => {
          const source = await readBlockSource([input.path]);
          if (source.authoring?.canEditManually === false)
            throw Object.assign(hostError('AGENT_AUTHORING_NOT_SUBMITTED', '请先完成引导制卡'), { recoverableTool: true });
          let parsed;
          try { parsed = parseSourcePath(input.path); }
          catch { throw Object.assign(hostError('TEXT_PATCH_PATH_INVALID', '请使用read_card_blocks返回的准确路径；路径缺段或无法唯一定位'), { recoverableTool: true }); }
          if (existingSt) checkBlockPosition(entryReads, source.card, parsed.path);
          const block = findCardBlock(inspectCardSource(source.card), input.path);
          if (!block || block.meta?.present === false)
            throw Object.assign(hostError('TEXT_PATCH_PATH_INVALID', '请使用read_card_blocks返回的准确路径；路径缺段或无法唯一定位'), { recoverableTool: true });
          if (typeof block.value !== 'string')
            throw Object.assign(hostError('TEXT_PATCH_TARGET_NOT_TEXT', '目标块不是字符串文本'), { recoverableTool: true });
          let value;
          try {
            fields(input, ['summary', 'path', 'hunks', 'technicalValidationId'], 'TEXT_PATCH_INPUT_INVALID');
            if (typeof input.summary !== 'string' || input.technicalValidationId !== undefined && typeof input.technicalValidationId !== 'string' ||
                !Array.isArray(input.hunks) || input.hunks.length < 1 || input.hunks.length > 12)
              throw hostError('TEXT_PATCH_INPUT_INVALID', 'summary须为字符串，technicalValidationId若提供须为字符串，hunks须为1–12项数组');
            for (const hunk of input.hunks) fields(hunk, ['target', 'replacement', 'before', 'after'], 'TEXT_PATCH_INPUT_INVALID');
            value = applyTextPatch(block.value, input.hunks);
          }
          catch (error) {
            if (typeof error?.code === 'string' && error.code.startsWith('TEXT_PATCH_')) {
              error.recoverableTool = true;
              error.message = `${error.message}；请先用 read_card_blocks 重读该块再给更长的唯一锚点`;
            }
            throw error;
          }
          if (value === block.value)
            throw Object.assign(hostError('TEXT_PATCH_NOOP', '补丁应用后文本没有变化'), { recoverableTool: true });
          return proposeCardBlocks({ summary: input.summary, changes: [{ path: input.path, value }],
            ...(input.technicalValidationId === undefined ? {} : { technicalValidationId: input.technicalValidationId }) },
          { textPatchProposal: { revision: source.revision } });
        }),
    } : {}),
    ...(port.readIndex ? {
      read_card_index: tool('字段目录与世界书路径、标题、关键词数。已知编号传 entryNumber，每本仅列该条及总数；省略列全目录。',
        { entryNumber: { type: 'integer', minimum: 1 } }, [], (input = {}) => {
          fields(input, ['entryNumber']);
          return port.readIndex(input);
        }),
      read_card_field: tool('按read_card_index准确id读取一个字段；作者说明使用creator_notes。', { id: string }, ['id'], async input => {
        fields(input, ['id']);
        const { entryPaths: paths, ...field } = await port.readField(input.id, { includeLayout: existingSt });
        const read = beginRead(paths);
        read?.scalars(paths, { [field.id]: field.value });
        if (input.id === 'worldbook') read?.book(paths?.worldbook, field.value);
        if (['regex', 'uiTemplates', 'alternateGreetings'].includes(input.id)) read?.list(paths?.[input.id], input.id, field.value);
        const path = paths?.textFields?.find(row => row.id === field.id)?.path ?? paths?.[field.id];
        return read ? read.finish(field, { fieldPath: path }) : field;
      }),
      read_worldbook_entry: tool('按 read_card_index 的路径和编号读取单条原文。', { path: pathSchema, entryNumber: numberSchema }, ['path', 'entryNumber'], async input => {
        fields(input, ['path', 'entryNumber']);
        const { entryPaths: paths, ...result } = await port.readWorldbookEntry(input.path, input.entryNumber, { includeLayout: existingSt });
        const read = beginRead(paths);
        read?.row(result.path, result.entryNumber - 1, result.entry);
        return read ? read.finish(result) : result;
      }),
    } : {}),
    read_card_structure: tool(existingSt
      ? '读取全卡结构；巨卡目录也可能溢出。主世界书第N条用read_worldbook_entries({entryNumber:N})，多本用read_card_index({entryNumber:N})。'
      : '读取卡结构与当前生成步骤；大卡世界书仅目录，正文按需读取。', {}, [], async () => {
      const { entryPaths: paths, ...structure } = existingSt ? await port.readStructure({ includeLayout: true })
        : port.isGuidedCard && !automatic ? await port.readStructure({ includeSavedBlocks: true }) : await port.readStructure();
      const read = beginRead(paths);
      if (read) {
        read.list(paths?.alternateGreetings, 'opening', structure.fields?.alternateGreetings);
        for (const { path, entries } of structure.regexes ?? []) read.list(path, 'regex', entries?.map(entry => entry.raw));
        for (const { path, entries } of structure.templates ?? []) read.list(path, 'ui', entries);
      }
      const source = port.isGuidedCard && !automatic
        ? { ...structure, application: guidedDraftNotice(structure.fields) } : structure;
      const reduced = summarizeWorkshopCard(source);
      if (read && reduced === source) for (const book of source.worldbooks ?? []) {
        if (!book.error) read.book(book.path, book.entries?.map(entry => entry.raw));
      }
      const result = reduced === source ? source : { ...reduced, worldbooks: source.worldbooks?.map(book => ({ path: book.path, error: book.error,
        entries: book.entries?.map((entry, index) => ({ ...directoryEntry(entry.raw ?? entry, index),
          ...(entry.localWorldbookRow && { localWorldbookRow: entry.localWorldbookRow, editable: false }) })) })) };
      read?.scalars(paths, result.fields);
      return read ? read.finish(result, { wholeCard: true }) : result;
    }),
    propose_worldbook_entry: tool('按原书path和一基entryNumber修改单条，不用id代替序号。先核对原文，仅传改动字段。按许可直接保存或待确认，以返回状态为准。',
      { summary: string, ...guidedCheck, path: pathSchema, entryNumber: numberSchema, patch: { type: 'object', additionalProperties: false,
        properties: { content: string, keys: { type: 'array', items: string }, secondary: { type: 'array', items: string },
          constant: { type: 'boolean' }, position: { type: ['string', 'integer'] }, depth: { type: 'integer' }, scan_depth: { type: 'integer', minimum: 0 }, scanDepth: { type: 'integer', minimum: 0 }, enabled: { type: 'boolean' },
          probability: { type: 'number' }, useProbability: { type: 'boolean' } } } },
      ['summary', 'path', 'entryNumber', 'patch'], async (input, context) => {
        checkEntryNumber(input.entryNumber);
        const structure = existingSt ? undefined : await port.readStructure();
        const entryBasis = existingSt && readAtPosition(entryReads, input)?.basis;
        const source = entryBasis ? await port.readSource({ forReview: true }) : await port.readSource();
        const { card } = source;
        const before = structure ?? { fields: cardFields(card, { runtimeId: port.runtimeId }) };
        let singleBook;
        if (existingSt) {
          const layout = port[packedLayout]?.(source);
          if (markerInfo(layout, input.path, input.entryNumber - 1)) rejectMarker();
          const books = describeOriginalWorldbooks(card);
          const book = books.find(row => isDeepStrictEqual(row.path, input.path));
          if (books.length === 1) singleBook = book;
          const entry = book?.entries?.[input.entryNumber - 1];
          const checked = checkPosition(entryReads, input, entry);
          checkReadEdition(source, entryBasis);
          const title = entry && describeWorldbookEntry(entry, input.entryNumber - 1).fields.title.value;
          const label = typeof title === 'string' && title.trim() ? ' ' + title.trim().replace(/\s+/gu, ' ').slice(0, 80) : '';
          input = { ...input, summary: `世界书第${input.entryNumber}条${label}：${input.summary}` };
          // 从同一快照生成差异；桥接层接收整本，接收前其他行也不能被旧副本覆盖。
          context = { ...context, worldbookProposal: { before: before.fields.worldbook },
            ...(checked && { textPatchProposal: { revision: source.revision, entryBasis } }) };
        }
        let candidate;
        try {
          fields(input, ['summary', ...Object.keys(guidedCheck), 'path', 'entryNumber', 'patch']);
          candidate = worldbookCandidate(card, input, singleBook);
          if (existingSt) assertWorkshopLocalWorldbookEdit(card, candidate);
        } catch (error) { throw Object.assign(error, { recoverableTool: true }); }
        return proposeDraft(input, before, candidate, context, existingSt ? card : undefined);
      }),
    propose_status_bar: tool('仅按作者要求新增或精修简洁单正则状态栏。labels 顺序为地点、时间、体力、好感，按作品润色；首次需全卡许可。preview:true 返回 changes 供 validate_card_tech 核验，验证后带回凭据再提案。',
      { summary:string, technicalValidationId:string, preview:{type:'boolean'}, labels:{type:'array',minItems:4,maxItems:4,items:string},
        tone:{type:'string',enum:['jade','ink']} }, ['summary','labels','tone'], async (input, context) => {
        let changes, source;
        try {
          fields(input, ['summary','technicalValidationId','preview','labels','tone']);
          if (input.preview !== undefined && typeof input.preview !== 'boolean') throw hostError('WORKSHOP_STATUS_BAR','preview 须为布尔值');
          source = await port.readSource();
          const {card} = source;
          ({changes} = buildStatusBar(port.runtimeId ?? 'sillytavern', card, {labels:input.labels,tone:input.tone}));
          await assertChanges(changes,card);
          if (!changes.length) throw hostError('AGENT_PROPOSAL_INVALID','当前状态栏已经是此配置');
        } catch (error) { throw Object.assign(error,{recoverableTool:true}); }
        if (input.preview) return {changes,preview:true,revision:source.revision};
        return propose({summary:input.summary,changes,...(input.technicalValidationId && {technicalValidationId:input.technicalValidationId})},
          { ...context, statusBarProposal:{revision:source.revision} });
      }),
    propose_regex_entry: tool('只改原条目。patch 用 find、replacement，停用用 enabled:false，勿传 findRegex 或 disabled。' +
      (showRegexCheck ? '先把 meta.regexEntry 加 patch 交 validate_card_tech 的 regexEntry；通过后在此平铺相同的 path、entryNumber、patch，另带 summary 和 technicalValidationId。' : ''),
      { summary: string, ...guidedCheck, ...regexEntryFields },
      ['summary', 'path', 'entryNumber', 'patch'], async (input, context) => {
        let edit;
        try {
          fields(input, ['summary', ...Object.keys(guidedCheck), ...Object.keys(regexEntryFields)]);
          const { summary, technicalValidationId, preview, ...entry } = input;
          if (preview !== undefined && typeof preview !== 'boolean') throw hostError('AGENT_PROPOSAL_INVALID', 'preview 须为布尔值。');
          if (existingSt) {
            const { changes, revision, regexBasis, entryBasis } = await regexChanges(entry);
            if (preview) return { changes };
            return propose({ summary, changes, ...(technicalValidationId !== undefined && { technicalValidationId }) },
              { ...context, textPatchProposal: { revision, entryBasis }, regexBasis });
          }
          checkRegexEntry(entry);
          edit = await indexedEdit('regex', input, context);
          for (const [key, value] of Object.entries(input.patch)) changeOriginalRegex(edit.draft,
            { path: input.path, index: input.entryNumber - 1, key, value });
        } catch (error) { throw Object.assign(error, { recoverableTool: true }); }
        return proposeDraft(input, edit.before, edit.draft.snapshot().card, edit.context);
      }),
    propose_template_variable: tool('提出已有 UI 模板的变量初值或说明修改，按原 variableSchema 和变量状态字段保存，宿主按用户许可执行。',
      { summary: string, ...guidedCheck, path: pathSchema, entryNumber: numberSchema, name: string, value: {}, description: string },
      ['summary', 'path', 'entryNumber', 'name'], async (input, context) => {
        const edit = await indexedEdit('uiTemplates', input, context);
        const { draft } = edit;
        try {
          fields(input, ['summary', ...Object.keys(guidedCheck), 'path', 'entryNumber', 'name', 'value', 'description']);
          const containers = templatesOf(draft.snapshot().card), container = containers.find(row => isDeepStrictEqual(row.path, input.path));
          if (!container?.entries[input.entryNumber - 1]) throw hostError('AGENT_PROPOSAL_INVALID', '请选择已有模板');
          checkLegacyTemplateMirrors(containers);
          if (!isDeepStrictEqual(container.entries, containers[0].entries))
            throw hostError('AGENT_PROPOSAL_INVALID', '该来源不是主模板数组的等值镜像，不能用主模板提案修改');
          // Applying this field replaces every equal array, not just the requested path.
          const linked = containers.filter(row => isDeepStrictEqual(row.entries, container.entries));
          if (existingSt) for (const row of linked.slice(1)) edit.checkRow(row.path, row.entries);
          const entries = structuredClone(container.entries); let template = entries[input.entryNumber - 1];
          if (Object.hasOwn(input, 'value')) template = changeTemplateVariable(template, input.name, 'value', input.value);
          if (Object.hasOwn(input, 'description')) template = changeTemplateVariable(template, input.name, 'description', input.description);
          entries[input.entryNumber - 1] = template;
          for (const row of linked) draft.replaceSection({ path: row.path, value: entries });
        } catch (error) { throw Object.assign(error, { recoverableTool: true }); }
        return proposeDraft(input, edit.before, draft.snapshot().card, edit.context);
      }),
  };
  if (port.runtimeId !== 'agent-tavern') return tools;
  // A native pack has array worldbook and displayRules, not ST character_book / regex_scripts.
  // Publish only native field operations; handing these entries to the ST batch writer loses data.
  const proposeAtBatch = (kind, description, merge) => tool(description,
    { summary: string, technicalValidationId: string }, ['summary', 'technicalValidationId'], async (input, context) => {
      fields(input, ['summary', 'technicalValidationId']);
      // The port is shared by the work. Keep the validated input in this session only.
      const saved = entryReads.get(validatedAtBatch);
      if (!saved || saved.kind !== kind || saved.id !== input.technicalValidationId) throw Object.assign(
        hostError('AGENT_TECH_VALIDATION_REQUIRED', '请先在本会话预检本批 ' + kind + '，带回有效的 technicalValidationId。'),
        { recoverableTool: true });
      // Consume before any await: parallel calls cannot submit the same validated batch twice.
      entryReads.delete(validatedAtBatch);
      const source = await port.readSource();
      let edit;
      try { edit = merge(source, saved.batch); }
      catch (error) { throw Object.assign(error, { recoverableTool: true }); }
      await assertChanges(edit.changes, source.card);
      const receipt = await propose({ ...input, changes: edit.changes }, kind === 'worldbookBatch'
        ? { ...context, worldbookProposal: { before: edit.before } } : context);
      // Keep the complete diff for the author, not in every subsequent model call.
      return { status: receipt.status, [kind]: edit.receipt,
        ...(receipt.proposals && { proposalIds: receipt.proposals.map(p => p.proposalId) }),
        ...(receipt.draftVersion !== undefined && { draftVersion: receipt.draftVersion, application: receipt.application }) };
    });
  if (atFieldProposal) {
    // Keep the original, explicit proposal path. Only an omitted changes field
    // selects the checked copy; never substitute it for a changed candidate.
    const submitFields = tool(atFieldProposal.description + ' 整字段 changes 预检通过后只交 summary 和 technicalValidationId，不用重抄。改过内容须重验。',
      atFieldProposal.parameters.properties, ['summary'], async (input, context) => {
        if (input?.technicalValidationId === undefined) return atFieldProposal(input, context);
        const saved = entryReads.get(validatedAtBatch);
        if (saved?.kind !== 'changes' || saved.id !== input.technicalValidationId) throw Object.assign(
          hostError('AGENT_TECH_VALIDATION_REQUIRED', '请用本会话 validate_card_tech 检查本次 changes，按返回的 submitTool 提交摘要和凭据。'),
          { recoverableTool: true });
        const explicit = Object.hasOwn(input, 'changes');
        if (!explicit) fields(input, ['summary', 'technicalValidationId']);
        entryReads.delete(validatedAtBatch);
        const receipt = await atFieldProposal(explicit ? input : { ...input, changes: saved.batch }, context);
        if (!saved.scenarioPatch || explicit || receipt.status !== 'awaiting_confirmation') return receipt;
        // A linked outline repeats the entire scene twice in each of proposals and diff.
        return { status: receipt.status, proposalIds: receipt.proposals.map(p => p.proposalId),
          paths: receipt.diff.map(d => d.path) };
      });
    submitFields.parameters.anyOf = [{ required: ['changes'] }, { required: ['technicalValidationId'] }];
    tools.propose_card_fields = submitFields;
  }
  tools.propose_card_fields.description += 'AT 按整字段替换，worldbook 空数组即清空。局改用 validate_card_tech 的 worldbookBatch 或 statePatch，再用对应工具送审。';
  tools.propose_status_bar.description += '只处理随文四项，不记账。AT 先 read_at_state 看 supportsStatusBar；持久变量和固定面板改用 statePatch。';
  return { ...trialTools, ...(atFieldProposal && { propose_card: tools.propose_card_fields }),
    propose_card_fields: tools.propose_card_fields, propose_status_bar:tools.propose_status_bar,
    read_card: tool('读取 AT 草稿的原生编辑字段；name 对应标题、scenario 对应前提，worldbook 是整书数组。设定局改用 read_at_worldbook。改场景先用 validate_card_tech 核验；已关联的同文单幕会同步更新，无需提交大纲。' +
      (atFieldProposal ? '局改场景传 field:"scenario" 单读原文，不取整书。' : ''),
      atFieldProposal ? { field: { type: 'string', enum: ['scenario'] } } : {}, [], async (input = {}) => {
        if (!atFieldProposal) return port.readCard();
        fields(input, ['field']);
        if (input.field === undefined) return port.readCard();
        if (input.field !== 'scenario') throw Object.assign(hostError('AGENT_DRAFT_READ', 'field 仅可单读 scenario。'), { recoverableTool: true });
        const { card, revision, sourceRevision, sourceChanged } = await port.readSource();
        if (typeof card.premise !== 'string') throw Object.assign(hostError('AGENT_DRAFT_READ', '没有可局改的原场景文本。'), { recoverableTool: true });
        entryReads.set(readAtScenario, { revision, sourceRevision, sourceChanged, premise: card.premise });
        return { revision, fields: { scenario: card.premise }, draftOnly: true };
      }),
    read_card_structure: atFieldProposal ? tool(
      '先看稿件规模选 overview，不含正文。目标明确可直接在脚本外用 read_at_worldbook 查设定、read_at_state 查变量，或用 read_card 单读场景。仅需全部编辑字段和整书时选 full。',
      { view: { type: 'string', enum: ['overview', 'full'] } }, ['view'], async (input = {}) => {
        fields(input, ['view']);
        // Existing callers and saved scripts used {} for the complete structure.
        if (!Object.hasOwn(input, 'view') || input.view === 'full') return port.readStructure();
        if (input.view !== 'overview') throw Object.assign(hostError('AGENT_DRAFT_READ', 'view 请选择 overview 或 full。'), { recoverableTool: true });
        const { card, revision, sourceRevision, sourceChanged } = await port.readSource();
        return { view: 'overview', id: card.id, title: card.title, revision, sourceRevision, sourceChanged,
          worldbookCount: card.worldbook?.length ?? 0,
          readHint: '脚本外用 read_at_worldbook({query}) 查目录，再用 read_at_worldbook({ids,...batchBasis}) 读原文；变量用 read_at_state，场景用 read_card({field:"scenario"})。' };
      }) : tool('读取 AT 草稿修订、正式来源修订及当前字段。', {}, [], () => port.readStructure()),
    read_at_worldbook: tool('在脚本外读当前 AT 设定和修订。query 在标题、正文、agentHint、关键词、别名和专名查原串（区分大小写），返回命中目录与 matchedFields；可用 ids 缩小范围。只传 ids 点读原文，referencedBy 列出另有哪些条目指向所读条目。沿 relatedEntryIds 和 referencedBy 按需点读，目录与引用不算读过原文。增补或局改用本次修订预检 worldbookBatch。',
      { ids: { type: 'array', minItems: 1, items: string }, query: { type: 'string', minLength: 1 },
        checkUpdate: { type: 'object', additionalProperties: false, required: ['openingIndex'],
          description: '带 batchBasis 的修订和一个 ID，把原书 ui_template_updates 样例当独立答文，按已授权 merge 和开场初值核对。updateCheck 区分净变、无净变、无块和拒收；不改稿，不代表实局入账。',
          properties: { openingIndex: { type: 'integer', minimum: 0 },
            excerpt: { type: 'string', minLength: 1, description: '逐字选取唯一一段连续原文，省略时连前后说明一起核对。' } } },
        expectedRevision: { type: 'integer', minimum: 0, description: '沿点读地址查同稿时，原样带回 batchBasis 内的修订字段。' },
        expectedSourceRevision: atWorldbookBatchSchema.properties.expectedSourceRevision }, [], async input => {
        const source = await port.readSource();
        try { return readAtWorldbook(source, input); }
        catch (error) {
          if (input?.checkUpdate !== undefined && !['AGENT_DRAFT_READ', 'AGENT_DRAFT_CHANGED', 'HOST_02_INPUT'].includes(error.code)) throw error;
          throw Object.assign(error, { recoverableTool: true });
        }
      }),
    read_at_state: tool('只读 AT 变量目录、固定面板、开场与修订。传 keys 查声明和 displayByKey：hudList 是稿内列表，textBindings 只查原生模板，templateIssues 标明未查区域，watchHudBase 是基础稿可点名核账。stateScope 为 template-local 时按面板 ID 读 templateRefs 和 localKeys，通用 HUD 取不到这些根。ruleRefs 只列地址，取 entryId 用 read_at_worldbook({ids,...batchBasis}) 核同版原文。显示不证明入账。原生余额和库存用 statePatch，见 settlement 分册。',
      { keys: { type: 'array', minItems: 1, items: string }, openingIndex: { type: 'integer', minimum: 0,
        description: '与 keys 同传。普通开场从 0 编号，与试玩一致。看 opening.byKey 中该开场的类型、watchHud 资格及允许核对的数字初值 initial。' } }, [], async input => {
        const source = await port.readSource();
        try { return readAtState(source, input); }
        catch (error) { throw Object.assign(error, { recoverableTool: true }); }
      }),
    validate_card_tech: tool('验证 AT 包。changes、worldbookBatch、statePatch' +
      (atFieldProposal ? '、scenarioPatch 四选一。场景先 read_card 单读 scenario，再用 scenarioPatch.append 只给新增原文，或 hunks 唯一定位替换，不传修订；按 submitTool 提交摘要和凭据。' : ' 三选一。') +
      '先 read_at_worldbook 再增补（append 给 title、text）或局改（patch 给 id 和变化字段）。修复 ENTRY_ID_INVALID 时用 worldbookBatch.operation=repairIds，entries 每项只给旧 id，预检分配新号，通过后用 propose_at_worldbook_batch 送审。兼容卡可给 worldbookCases，原生卡触发看隔离试玩。变量或固定面板先 read_at_state，带回草稿及底本修订。' +
      '若要求面板显示，送审前核对 candidateState.displayByKey 的列表和模板绑定；stateScope 为 template-local 时改通用 HUD 无效。改差额时核对 differences 的左右顺序和截零方式。passed 只代表技术检查通过。',
      { changes: tools.validate_card_tech.parameters.properties.changes, worldbookBatch: atWorldbookBatchSchema,
        ...(atFieldProposal && { scenarioPatch: scenarioPatchSchema }),
        statePatch: atStatePatchSchema, worldbookCases: tools.validate_card_tech.parameters.properties.worldbookCases }, [], async input => {
        let scenarioBasis;
        try {
          const patchScene = atFieldProposal && input?.scenarioPatch !== undefined;
          if (patchScene) fields(input, ['scenarioPatch', 'worldbookCases'], 'AGENT_PROPOSAL_INVALID');
          else fields(input, ['changes', 'worldbookCases', 'worldbookBatch', 'statePatch']);
          entryReads.delete(validatedAtBatch);
          if (patchScene) {
            scenarioBasis = entryReads.get(readAtScenario);
            const changes = atScenarioChanges(input.scenarioPatch, scenarioBasis);
            await assertChanges(changes);
            input = { changes, worldbookCases: input.worldbookCases };
          }
        } catch (error) { throw Object.assign(error, { recoverableTool: true }); }
        const kind = input.statePatch !== undefined ? 'statePatch' : input.worldbookBatch !== undefined ? 'worldbookBatch' : 'changes';
        if (kind === 'changes' && !(atFieldProposal && Array.isArray(input.changes) && input.changes.length))
          return port.validateTech(input);
        const batch = structuredClone(input[kind]);
        if (kind === 'worldbookBatch') await assertChanges([{ id: 'worldbook', value: batch }]);
        else if (kind === 'statePatch') {
          const changes = [];
          if (batch?.variables !== undefined) changes.push({ id: 'stateSchema', value: batch.variables });
          if (batch?.hud !== undefined) changes.push({ id: 'ui', value: batch.hud });
          await assertChanges(changes);
        }
        const result = await port.validateTech({ ...input, [kind]: batch }, { bindFields: kind === 'changes', scenarioBasis });
        if (result.passed && result.technicalValidationId) {
          entryReads.set(validatedAtBatch, { kind, id: result.technicalValidationId, batch, scenarioPatch: !!scenarioBasis });
          if (kind === 'changes') return { ...result, submitTool: 'propose_card' };
        }
        return result;
      }),
    propose_at_worldbook_batch: proposeAtBatch('worldbookBatch', '只提交本会话通过 validate_card_tech 的 worldbookBatch。传摘要与凭据即可，不重写正文。待审不等于已保存，批准后按实际 ID 回读。', mergeAtWorldbookBatch),
    propose_at_state_patch: proposeAtBatch('statePatch', '只提交本会话预检通过的 statePatch。待审不会生效，批准后用 read_at_state 核对。', mergeAtStatePatch),
    ...(tools.save_workshop_milestone ? { save_workshop_milestone: tools.save_workshop_milestone,
      list_workshop_milestones: tools.list_workshop_milestones } : {}),
    ...(tools.rollback_workshop_milestone ? { rollback_workshop_milestone: tools.rollback_workshop_milestone } : {}) };
}
