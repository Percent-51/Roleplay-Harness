import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { createAtomicJsonFile, fields, hostError, object, required } from './batch1-02-host-support.mjs';
import { checkedPath, leaf, readBoundFile, withBoundFile } from './rph-0.2-real-host-files.mjs';
import { approvedEntryAliases, assertWorkshopLocalWorldbookEdit, entryReader, hasUniqueMilestoneEntries, mergeEntries } from './workshop-entry-patch.mjs';
import { savedWorkshopHealth } from '../dsh-harness/workshop-health.mjs';
import { exportOriginalCardPng, importOriginalCardJson } from './rph-0.2-card-codec.mjs';
import { hasSingleCharacterBook, parseCleanRoomCard } from '../compatibility/clean-room-card-mapper.mjs';
import { atWorldbookIdCounts, workshopEditDiff } from './workshop-edit-card-policy.mjs';

const stOnlyFields = ['personality', 'mesExample', 'mes_example', 'systemPrompt', 'system_prompt',
  'postHistory', 'post_history_instructions', 'depthPrompt', 'depth_prompt', 'creatorNotes', 'creator_notes'];
const beforeWrite = (code, message) => Object.assign(hostError(code, message), { beforeWrite: true });

function checkAtBookIds(before, after, native) {
  let previous;
  for (const [id, count] of atWorldbookIdCounts(after, native)) {
    if (count === 1) continue;
    // A damaged draft must still accept unrelated edits and explicit repairs.
    previous ??= atWorldbookIdCounts(before, native);
    if (count > (previous.get(id) ?? 0))
      throw beforeWrite('WORKSHOP_ENTRY_CONFLICT', '世界书条目 ID 重复，请核对原稿与新增条目。');
  }
}

function singleChapter(card) {
  return Array.isArray(card.chapters) && card.chapters.length === 1 ? card.chapters[0] : undefined;
}

export function derivedAtChapter(card) {
  const chapter = singleChapter(card);
  return chapter?.rphOutlineSource === 'premise' && chapter.outline === card.premise ? chapter : undefined;
}

// Only a link in the stored baseline can derive an outline. A full-card edit may
// replace that outline independently, including in the same save as a new premise.
export function alignAtOutline(before, card) {
  const chapter = singleChapter(card);
  if (chapter?.rphOutlineSource !== 'premise') return card;
  const original = singleChapter(before);
  if (original?.rphOutlineSource !== 'premise' || chapter.id !== original.id)
    throw beforeWrite('WORKSHOP_AT_FIELD_UNSUPPORTED', '不能为独立大纲补写场景来源');
  if (chapter.outline === original.outline && card.premise === before.premise) return card;
  const linked = derivedAtChapter(before);
  if (linked && chapter.outline === card.premise) return card;
  const next = { ...chapter };
  if (linked && chapter.outline === original.outline) next.outline = card.premise;
  else delete next.rphOutlineSource;
  return { ...card, chapters: [next] };
}

function applyAtTextChanges(card, changes) {
  const invalid = () => beforeWrite('WORKSHOP_AT_FIELD_UNSUPPORTED', '请只提交 AT 作品名、场景、首位角色人设或已有开场的文本修改');
  const conflict = () => beforeWrite('WORKSHOP_FIELD_CONFLICT', '目标内容已变化，请保留本地修改并核对最新草稿');
  if (!Array.isArray(changes) || !changes.length) throw invalid();
  const next = structuredClone(card), seen = new Set();
  for (const change of changes) {
    const id = change?.id;
    const selector = id === 'profile' ? ['characterId'] : id === 'opening' ? ['index'] : id === 'scenario' ? ['alsoOutline'] : [];
    fields(change, ['id', 'before', 'value', ...selector], 'WORKSHOP_AT_FIELD_UNSUPPORTED');
    if (typeof change.before !== 'string' || typeof change.value !== 'string') throw invalid();
    let target = next, key;
    if (id === 'name') key = 'title';
    else if (id === 'scenario') {
      key = 'premise';
      if (Object.hasOwn(change, 'alsoOutline')) {
        const outline = change.alsoOutline;
        fields(outline, ['chapterId', 'before'], 'WORKSHOP_AT_FIELD_UNSUPPORTED');
        if (typeof outline.chapterId !== 'string' || !outline.chapterId.trim() || typeof outline.before !== 'string') throw invalid();
        const chapter = singleChapter(next);
        if (!chapter || Object.hasOwn(chapter, 'rphOutlineSource') || chapter.id !== outline.chapterId ||
            chapter.outline !== outline.before || outline.before !== change.before) throw conflict();
        chapter.outline = change.value;
      }
    } else if (id === 'profile') {
      target = next.characters[0]; key = 'profile';
      if (!target || !change.characterId || target.id !== change.characterId) throw conflict();
    } else if (id === 'opening') {
      target = next.openings; key = change.index;
      if (!Number.isSafeInteger(key) || key < 0 || key >= target.length) throw conflict();
    } else throw invalid();
    if (seen.has(key)) throw invalid();
    seen.add(key);
    if (target[key] !== change.before) throw conflict();
    target[key] = change.value;
  }
  return next;
}

function savedChanges(before, after) {
  const labels = { description: '人设', personality: '性格', scenario: '场景', mes_example: '对话示例',
    system_prompt: '系统提示', post_history_instructions: '历史后提示', first_mes: '开场', alternate_greetings: '备选开场', name: '卡名', creator_notes: '创作者备注' };
  return workshopEditDiff(before, [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .map(id => Object.hasOwn(after, id) ? { id, value: after[id] } : { id, delete: true })).map(({ path }) => {
    const field = path.find(key => Object.hasOwn(labels, key));
    const regex = path.findIndex(key => /^(?:regex_scripts|regexScripts|regex_scripts_global)$/.test(key));
    const worldbook = path.includes('character_book') || path.includes('worldInfo');
    const ruleLabels = { findRegex: '查找表达式', replaceString: '替换文本', scriptName: '名称', disabled: '启用状态', markdownOnly: '显示阶段', promptOnly: '提示词阶段', placement: '作用位置', minDepth: '最小深度', maxDepth: '最大深度' };
    return { path, label: regex !== -1 ? `正则${/^\d+$/.test(path[regex + 1] ?? '') ? ` ${Number(path[regex + 1]) + 1}` : ''}${path.length > regex + 2 ? ` · ${ruleLabels[path.at(-1)] ?? '规则设置'}` : ''}`
      : worldbook ? `世界书 · ${path.at(-1)}` : labels[field] ?? path.join('.'),
      application: 'draft-only' };
  });
}

const MILESTONE_STAGES = Object.freeze(['core', 'worldbook', 'ui-regex', 'polish', 'custom']);
// The digest-to-key map belongs to the exact card image, not to the latest draft.
const entryIdentity = source => source?.entryAliases ? { entryAliases: structuredClone(source.entryAliases) } : {};
const milestoneSummary = row => ({ milestoneId: row.milestoneId, label: row.label, stage: row.stage,
  sourceRevision: row.sourceRevision, createdAt: row.createdAt,
  ...(row.resumeCursor === undefined ? {} : { resumeCursor: structuredClone(row.resumeCursor) }), wbCount: row.wbCount });

// Saving a bookmark advances the revision of an undoable rollback too. The
// save itself owns this revision, even if it supplied no cursor. Snapshot
// equality can disprove an identity, never select among identical drafts.
function currentMilestone(stored) {
  if (!stored?.milestones?.length) return;
  const { milestones, revision, edit } = stored;
  const saved = milestones.filter(row => row.sourceRevision === revision - 1);
  if (saved.length > 1) return;
  let [target] = saved;
  if (!target) {
    if (stored.guided || edit?.revision !== revision || edit.kind !== undefined || !edit.before?.card ||
        !Array.isArray(edit.diff) || edit.diff.length) return;
    target = milestones.find(row => edit.batchId === 'rollback:' + row.milestoneId);
  }
  if (!target || target.sourceRevision >= revision || milestones.some(row => row !== target && row.milestoneId === target.milestoneId)) return;
  if (isDeepStrictEqual(target.card, stored.card) && isDeepStrictEqual(target.preset, stored.preset) &&
      isDeepStrictEqual(target.entryAliases, stored.entryAliases)) return target;
}

function pendingMilestone(stored) {
  // A rollback can make a historical snapshot current again, but it cannot
  // restore the save revision at which the author was asked to review it.
  const marked = stored?.milestones?.find(row => row.awaitingReview && row.sourceRevision === stored.revision - 1);
  if (marked && currentMilestone(stored) !== marked)
    throw hostError('WORKSHOP_COPY_INVALID', '待抽检里程碑与当前工作副本不一致');
  return marked;
}

function unsupportedPart() {
  throw hostError('WORKSHOP_MILESTONE_PART_UNAVAILABLE', '无法单独恢复这部分，请核对两版草稿的原始栏目与条目身份。');
}

function milestoneSection(snapshot, part) {
  const { card } = snapshot;
  if (!object(card) || Object.hasOwn(card, 'data') && !object(card.data)) return;
  const body = card.data ?? card;
  if (card.character !== undefined || body.extensions?.embedded_character !== undefined ||
      card.extensions?.embedded_character !== undefined) return;
  if (part === 'worldbook') {
    if (!hasSingleCharacterBook(card) || !hasUniqueMilestoneEntries(snapshot)) return;
    return { character_book: body.character_book, entryAliases: snapshot.entryAliases };
  }
  if (typeof body.first_mes !== 'string' || body.alternate_greetings !== undefined &&
      (!Array.isArray(body.alternate_greetings) || !body.alternate_greetings.every(text => typeof text === 'string'))) return;
  if (body.extensions !== undefined && !object(body.extensions)) return;
  const titles = body.extensions?.rph_greeting_titles;
  if (titles !== undefined && (!Array.isArray(titles) || titles.length !== 1 + (body.alternate_greetings?.length ?? 0) ||
      !titles.every(title => typeof title === 'string'))) return;
  for (const source of [card, card.extensions, body, body.extensions]) {
    if (!object(source)) continue;
    if (source !== body.extensions && Object.hasOwn(source, 'rph_greeting_titles')) return;
    if (source !== body && (Object.hasOwn(source, 'first_mes') || Object.hasOwn(source, 'alternate_greetings'))) return;
    if (['firstMessage', 'greeting', '开场白', 'alternateGreetings', '备用开场', 'embedded_opening_states']
      .some(key => Object.hasOwn(source, key))) return;
  }
  return { first_mes: body.first_mes, alternate_greetings: body.alternate_greetings, titles };
}

function rollbackPartsFor(stored) {
  if (!stored || stored.guided || stored.scope.runtimeId !== 'sillytavern') return [];
  return ['worldbook', 'greetings'].filter(part => milestoneSection(stored, part));
}

// Private evidence for the two named sections only. The complete milestone
// list, draft and undo image stay in their original record.
export function milestonePartBasis(current, scope, { expectedRevision, milestoneId, part }) {
  if (typeof milestoneId !== 'string' || !milestoneId || !['worldbook', 'greetings'].includes(part))
    throw hostError('WORKSHOP_MILESTONE_INPUT', '请指定里程碑和要恢复的部分');
  if (!current || current.revision !== expectedRevision)
    throw hostError('WORKSHOP_COPY_STALE', '草稿已改变，请重新读取里程碑和草稿');
  if (scope.runtimeId !== 'sillytavern' || current.guided || current.scope.runtimeId !== scope.runtimeId ||
      current.scope.workId !== scope.workId) unsupportedPart();
  if (pendingMilestone(current)) throw hostError('WORKSHOP_CHECKPOINT_PENDING', '请先确认或取消当前里程碑抽检');
  const matches = current.milestones?.filter(row => row.milestoneId === milestoneId);
  if (!matches?.length) throw hostError('WORKSHOP_MILESTONE_MISSING', '里程碑不存在或已被有界历史淘汰');
  const [target] = matches;
  if (matches.length !== 1 || target.sourceRevision >= expectedRevision ||
      Object.hasOwn(target.card, 'data') !== Object.hasOwn(current.card, 'data')) unsupportedPart();
  const before = milestoneSection(current, part), selected = milestoneSection(target, part);
  if (!before || !selected) unsupportedPart();
  return { scope: { runtimeId: scope.runtimeId, workId: scope.workId }, stOrigin: current.stOrigin, expectedRevision, part, milestoneId,
    sourceRevision: target.sourceRevision, createdAt: target.createdAt, nested: Object.hasOwn(target.card, 'data'), before, selected };
}

function restorePart(current, part, selected) {
  const body = { ...(current.card.data ?? current.card) };
  if (part === 'worldbook') body.character_book = selected.character_book;
  else {
    body.first_mes = selected.first_mes;
    if (selected.alternate_greetings === undefined) delete body.alternate_greetings;
    else body.alternate_greetings = selected.alternate_greetings;
    if (selected.titles !== undefined) {
      body.extensions = { ...body.extensions, rph_greeting_titles: selected.titles };
    } else if (body.extensions?.rph_greeting_titles !== undefined) {
      body.extensions = { ...body.extensions };
      delete body.extensions.rph_greeting_titles;
    }
  }
  const card = current.card.data ? { ...current.card, data: body } : body;
  return { card, ...entryIdentity(part === 'worldbook' ? selected : current) };
}

function rollbackPartBatch({ proposalId, milestoneId, part, fromRevision }) {
  return 'rollback-part:' + JSON.stringify([proposalId, milestoneId, part, fromRevision]);
}

export function milestonePartReceipt(stored) {
  const { edit, revision, scope } = stored;
  const receipt = edit?.rollback;
  if (!receipt || scope.runtimeId !== 'sillytavern' || stored.guided || edit.revision !== revision ||
      !edit.before?.card || edit.kind !== undefined || !Array.isArray(edit.diff) || edit.diff.length) return;
  const { proposalId, milestoneId, part, fromRevision } = receipt;
  if (typeof proposalId !== 'string' || !proposalId || edit.batchId !== rollbackPartBatch(receipt) ||
      !Number.isSafeInteger(fromRevision) || fromRevision + 1 !== revision) return;
  const prior = { ...edit.before, scope, revision: fromRevision, milestones: stored.milestones };
  try {
    const { selected } = milestonePartBasis(prior, scope, { expectedRevision: fromRevision, milestoneId, part });
    const expected = restorePart(prior, part, selected);
    if (isDeepStrictEqual(expected.card, stored.card) && isDeepStrictEqual(expected.entryAliases, stored.entryAliases) &&
        isDeepStrictEqual(prior.preset, stored.preset)) return { proposalId, milestoneId, part, fromRevision };
  } catch (error) {
    if (!['WORKSHOP_MILESTONE_INPUT', 'WORKSHOP_MILESTONE_MISSING', 'WORKSHOP_MILESTONE_PART_UNAVAILABLE',
      'WORKSHOP_COPY_INVALID', 'WORKSHOP_CHECKPOINT_PENDING'].includes(error.code)) throw error;
  }
}

const entryCount = book => {
  const entries = Array.isArray(book) ? book : book?.entries;
  return Array.isArray(entries) ? entries.length : entries && typeof entries === 'object' ? Object.keys(entries).length : 0;
};
const editableBook = card => Array.isArray(card?.worldbook) ? card.worldbook
  : card?.data?.character_book ?? card?.character_book ?? card?.data?.worldInfo ?? card?.worldInfo;
const worldbookCount = card => entryCount(editableBook(card));

export function worldbookReduction(before, after) {
  const beforeCount = entryCount(before), afterCount = entryCount(after);
  if (afterCount < beforeCount) return { beforeCount, afterCount };
}

export function requireBookConsent(expected, confirmed) {
  if (!isDeepStrictEqual(expected, confirmed))
    throw beforeWrite('AGENT_WORLDBOOK_REDUCTION', '世界书条目会减少，请逐项核对这组差异和条数，单独确认后再保存。');
}

// Compare the actual native snapshot inside the write transaction. On import,
// AT can omit disabled rows from its directory without deleting source entries.
function checkAgentBook(before, after, confirmed) {
  const original = before.stCompatibility?.worldbook;
  if (!original) return requireBookConsent(worldbookReduction(editableBook(before), editableBook(after)), confirmed);
  const change = worldbookReduction(original, after.stCompatibility?.worldbook);
  if (!change) return requireBookConsent(undefined, confirmed);
  const beforeCount = entryCount(before.worldbook);
  const afterCount = beforeCount - (change.beforeCount - change.afterCount);
  if (afterCount < 0) throw beforeWrite('AGENT_WORLDBOOK_REDUCTION', '不能删除编辑目录以外的原始条目。请核对原稿。');
  requireBookConsent({ beforeCount, afterCount }, confirmed);
}
const validateMilestone = (row, scope, revision) => {
  if (!row || typeof row !== 'object' || typeof row.milestoneId !== 'string' || !row.milestoneId ||
    typeof row.label !== 'string' || !row.label.trim() || !MILESTONE_STAGES.includes(row.stage) ||
    !Number.isSafeInteger(row.sourceRevision) || row.sourceRevision < 1 ||
    row.awaitingReview !== undefined && (row.awaitingReview !== true || row.sourceRevision >= revision) ||
    typeof row.createdAt !== 'string' || !row.card || typeof row.card !== 'object' ||
    row.resumeCursor !== undefined && (!row.resumeCursor || typeof row.resumeCursor !== 'object' || Array.isArray(row.resumeCursor)) ||
    !Number.isSafeInteger(row.wbCount) || row.wbCount < 0)
    throw hostError('WORKSHOP_COPY_INVALID', '工作副本里程碑记录无效');
  if (row.scope?.runtimeId !== scope.runtimeId || row.scope.workId !== scope.workId)
    throw hostError('WORKSHOP_COPY_INVALID', '工作副本里程碑与当前作品不一致');
  return row;
};

/** Prefer the full author card unless the retained payload is a project envelope. */
export async function readWorkshopCardSource({ persistenceRoot, readOriginal, scope, includePng = true, listNative }) {
  const source = await readOriginal(scope);
  const { pngBytes, ...contents } = source;
  const original = includePng ? source : contents;
  const imported = scope.runtimeId === 'sillytavern' && /^import-([a-f0-9-]{36})\.png$/.exec(scope.workId);
  if (!imported) return original;
  const draft = JSON.parse((await readBoundFile(join(persistenceRoot, 'card-imports', imported[1]), 'draft.json')).toString('utf8'));
  if (draft.workId !== scope.workId || draft.status !== 'committed' || draft.unmappedOriginal?.encoding !== 'base64-json')
    throw hostError('ST_IMPORT_SOURCE', '导入作品的原卡来源未确认');
  const retained = JSON.parse(Buffer.from(draft.unmappedOriginal.data, 'base64').toString('utf8'));
  const authorCard = parseCleanRoomCard(retained.card).original;
  // Only the importer records this adaptation. draft.card is separately editable.
  const embedded = draft.agentAdaptationItems?.find(item => item.kind === 'embedded-character');
  if (embedded) {
    const profile = original.card.data?.extensions?.embedded_character;
    if (draft.importId !== imported[1] || draft.runtimeId !== scope.runtimeId || !profile ||
        embedded.original?.encoding !== 'base64-json' ||
        !isDeepStrictEqual(profile, JSON.parse(Buffer.from(embedded.original.data, 'base64').toString('utf8'))))
      throw hostError('ST_IMPORT_SOURCE', '内嵌角色包与作品库底本不一致');
  }
  const card = embedded ? original.card : authorCard;
  const { importedAt, createdAt } = listNative && listNative === draft.importNative && draft.importId === imported[1]
    && draft.runtimeId === scope.runtimeId ? draft : {};
  return { ...original, card, ...(importedAt && !createdAt && { importedAt }), ...(createdAt && !importedAt && { createdAt }),
    ...(original.pngBytes && !embedded ? { pngBytes: exportOriginalCardPng(original.pngBytes, card) } : {}) };
}

export const stFileIdentity = s => [s.dev, s.ino, s.size, s.mtimeNs, s.ctimeNs].join(':');

// Only the native file, retained import and pre-draft published edit feed an ST play session.
// A replacement by atomic rename can preserve size and mtime, so compare file identity as well.
export async function stPlaySourceVersion({ charactersRoot, persistenceRoot, workId }) {
  const stamp = (root, file) => withBoundFile(root, file, async handle => {
    return stFileIdentity(await handle.stat({ bigint: true }));
  });
  const native = await stamp(charactersRoot, leaf(workId));
  const imported = /^import-([a-f0-9-]{36})\.png$/.exec(workId);
  const retained = imported ? await stamp(join(persistenceRoot, 'card-imports', imported[1]), 'draft.json') : null;
  let published = null;
  try { published = await stamp(join(persistenceRoot, 'workshop', 'cards', workId), 'working-copy.json'); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  return { native, retained, published };
}

/** Earlier ST releases used this copy in play. Keep that version readable, never write new drafts into it. */
export function createPublishedStCards02({ persistenceRoot, readOriginal }) {
  const legacy = createCardWorkingCopy02({ persistenceRoot, readOriginal, storageDirectory: 'cards' });
  return Object.freeze({
    read: (scope, { includePng, listNative } = {}) => legacy.read(scope, { includePng, listNative }),
    readStored: scope => legacy.readStored(scope),
  });
}

// A guided approval belongs to one revision only. Never expose the saved card through the editor receipt.
export function guidedEditReceipt(row) {
  const approval = row?.guided?.savedApproval, edit = row?.edit;
  if (!approval || edit?.kind !== 'guided' || !edit.before?.card || typeof edit.beforeManual !== 'boolean' ||
      typeof approval.proposalId !== 'string' || !approval.proposalId.trim() || approval.proposalId !== edit.batchId ||
      approval.revision !== row.revision || approval.beforeRevision !== row.revision - 1 || edit.revision !== row.revision ||
      approval.autoDraftId !== undefined) return;
  return { canUndo: true, proposalId: approval.proposalId, beforeRevision: approval.beforeRevision,
    revision: row.revision, summary: edit.summary };
}

function carryGuidedLock(current, value) {
  if (!current?.guided) return;
  value.guided = { canEditManually: current.guided.canEditManually };
  delete value.edit;
}

// Only the host's goal-apply path supplies this binding. It is neither part of
// the editable snapshot nor an approval that another write can inherit.
function validateGoalCommit(commit, stored = false) {
  const code = stored ? 'WORKSHOP_COPY_INVALID' : 'WORKSHOP_COPY_INPUT';
  fields(commit, ['workspaceId', 'goalId', 'proposalId', 'checkpoint', 'beforeRevision', 'source', ...(stored ? ['revision'] : [])], code);
  const invalid = () => beforeWrite(code, '目标合入凭据无效，请核对目标、检查点与工作稿修订。');
  if (![commit.workspaceId, commit.goalId, commit.proposalId].every(id => typeof id === 'string' && id.trim()) ||
      !Number.isSafeInteger(commit.checkpoint) || commit.checkpoint < 1 ||
      !Number.isSafeInteger(commit.beforeRevision) || commit.beforeRevision < 0 ||
      (stored && (!Number.isSafeInteger(commit.revision) || commit.revision !== commit.beforeRevision + 1))) throw invalid();
  if (commit.source !== undefined) {
    if (typeof commit.source !== 'string') throw invalid();
    try { JSON.parse(commit.source); } catch { throw invalid(); }
  }
}

export function createCardWorkingCopy02({ persistenceRoot, readOriginal, storageDirectory,
  readSource = readOriginal ? (scope, { includePng, listNative } = {}) => readWorkshopCardSource({ persistenceRoot, readOriginal, scope, includePng, listNative }) : null,
  readDraftSource = null, rememberOriginal }) {
  let pageCache;
  const published = storageDirectory === undefined && createPublishedStCards02({ persistenceRoot, readOriginal });
  const draftDirectory = scope => join(persistenceRoot, 'workshop',
    storageDirectory ?? join('drafts', leaf(scope.runtimeId)), leaf(scope.workId));
  async function draftGeneration({ scope }) {
    try {
      return await withBoundFile(draftDirectory(scope), 'working-copy.json', async file =>
        stFileIdentity(await file.stat({ bigint:true })));
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      return null; // No overlay yet. Inherited content belongs to the source stamp.
    }
  }
  const record = async scope => {
    const file = await checkedPath(join(draftDirectory(scope), 'working-copy.json'));
    const store = createAtomicJsonFile({ file });
    if (!published || scope.runtimeId !== 'sillytavern') return store;
    // Inherit old edits, undo and milestones lazily. The first new write forks the entire record.
    return {
      read: async () => await store.read() ?? published.readStored(scope),
      change: transform => store.change(async current => {
        const update = await transform(current ?? await published.readStored(scope));
        if (update.value?.stOrigin) await rememberOriginal?.(scope.workId, update.value.stOrigin);
        return update;
      }),
    };
  };
  const originalOf = async (scope, options) => {
    if (!readSource) throw hostError('WORKSHOP_SOURCE_UNAVAILABLE', '此工作副本没有可读取的原卡来源');
    return readSource(scope, options);
  };
  const validate = (row, scope) => {
    if (row === undefined) return;
    fields(row, ['schema', 'scope', 'revision', 'card', 'preset', 'edit', 'milestones', 'sourceRevision', 'entryAliases', 'stOrigin', 'guided', 'goalCommit']);
    if (row.schema !== 'original-card-working-copy@0.2' || row.scope?.runtimeId !== scope.runtimeId || row.scope.workId !== scope.workId ||
      !Number.isSafeInteger(row.revision) || row.revision < 1)
      throw hostError('WORKSHOP_COPY_INVALID', '工作副本与当前作品不一致');
    if (row.guided !== undefined && (scope.runtimeId !== 'sillytavern' || typeof row.guided?.canEditManually !== 'boolean'))
      throw hostError('WORKSHOP_COPY_INVALID', '分步工作副本的手改状态无效');
    if (row.goalCommit !== undefined) validateGoalCommit(row.goalCommit, true);
    if (row.milestones !== undefined) {
      if (!Array.isArray(row.milestones) || row.milestones.length > 20)
        throw hostError('WORKSHOP_COPY_INVALID', '工作副本里程碑列表无效');
      row.milestones.forEach(milestone => validateMilestone(milestone, scope, row.revision));
    }
    return row;
  };
  // AT versions belong to the library, not to the editable fields. A successful update
  // can be recognised after a restart without a second write to the draft file.
  const atBaseline = (stored, original) => {
    if (stored.sourceRevision === undefined) return stored;
    const card = { ...stored.card, version: original.card.version };
    if (original.sourceRevision !== stored.sourceRevision && !isDeepStrictEqual(card, original.card)) return stored;
    return { ...stored, card, sourceRevision: original.sourceRevision };
  };
  const restoredFields = async (scope, current, card) => {
    if (current.stOrigin !== undefined) return { card, stOrigin: current.stOrigin };
    if (current.sourceRevision === undefined) return { card };
    const base = atBaseline(current, await originalOf(scope));
    return { card: { ...card, version: base.card.version }, sourceRevision: base.sourceRevision };
  };
  return Object.freeze({
    draftGeneration,
    async page(input, sourceVersion) {
      const { scope } = input;
      const stamp = async () => JSON.stringify([scope.runtimeId,scope.workId,await draftGeneration(input),await sourceVersion()]);
      const key = await stamp();
      if (pageCache?.key !== key) {
        const source = await this.read(scope, { includePng:false });
        if (key !== await stamp()) throw hostError('WORKSHOP_COPY_STALE', '草稿已改变，请刷新');
        pageCache = { key, read:entryReader(source, scope) };
      }
      return pageCache.read(input);
    },
    async readStored(scope) {
      const row = validate(await (await record(scope)).read(), scope);
      if (row) delete row.goalCommit;
      return row;
    },
    async matchGoalCommit({ scope, goalCommit, beforeCard, card, prepareAtDraft }) {
      const row = validate(await (await record(scope)).read(), scope);
      if (!row?.goalCommit) return;
      const { revision, ...binding } = row.goalCommit;
      if (revision !== row.revision || !isDeepStrictEqual(binding, goalCommit)) return;
      if (scope.runtimeId === 'agent-tavern') {
        if (!beforeCard || !card) return;
        // A refused candidate may itself be unfit for AT. Do not try to
        // materialize it on every status read without a matching save.
        try {
          if (prepareAtDraft) card = prepareAtDraft(beforeCard, card);
          card = alignAtOutline(beforeCard, card);
        }
        catch (error) {
          if (error.code === 'WORKSHOP_AT_FIELD_UNSUPPORTED') return;
          throw error;
        }
      }
      if (isDeepStrictEqual(row.card, card)) return revision;
    },
    async read(scope, { includePng = true, listNative, onAtSource } = {}) {
      const stored = await this.readStored(scope);
      if (typeof readDraftSource === 'function') {
        const draft = await readDraftSource(scope);
        if (draft) {
          if (!stored) return { ...draft, revision: draft.revision ?? 0 };
          const card = importOriginalCardJson(stored.card);
          return { ...draft, card, revision: stored.revision, cardRevision: `workshop-${stored.revision}`,
            ...(stored.preset === undefined ? {} : { preset: stored.preset }) };
        }
      }
      const original = await originalOf(scope, { includePng, listNative });
      // Only the local state editor needs the library identity before the
      // editable card replaces it. Do not expose the source on the draft DTO.
      if (scope.runtimeId === 'agent-tavern') onAtSource?.(original);
      if (!stored) return { ...original, revision: 0 };
      const base = atBaseline(stored, original);
      const card = importOriginalCardJson(base.card);
      return { ...original, card, ...(scope.runtimeId === 'sillytavern' && { stOrigin: stored.stOrigin }), ...(stored.entryAliases && { entryAliases: stored.entryAliases }), revision: stored.revision, cardRevision: `workshop-${stored.revision}`,
        ...(base.sourceRevision === undefined ? {} : { sourceRevision: base.sourceRevision,
          sourceChanged: base.sourceRevision !== original.sourceRevision }),
        ...(original.pngBytes ? { pngBytes: exportOriginalCardPng(original.pngBytes, card) } : {}),
        ...(stored.preset === undefined ? {} : { preset: stored.preset }) };
    },
    async patchAtFields(input) {
      fields(input, ['scope', 'expectedRevision', 'expectedSourceRevision', 'changes']);
      const { scope, expectedRevision, expectedSourceRevision, changes } = input;
      fields(scope, ['runtimeId', 'workId']); required(scope.workId, 'workId');
      if (scope.runtimeId !== 'agent-tavern') throw hostError('WORKSHOP_AT_FIELD_UNSUPPORTED', '仅支持已有 AT 作品');
      const source = await this.read(scope, { includePng: false });
      if (source.revision !== expectedRevision) throw hostError('WORKSHOP_COPY_STALE', '请重新读取草稿并核对本地修改');
      if (source.generation || source.card.id !== scope.workId || source.sourceChanged ||
          source.sourceRevision === undefined || source.sourceRevision !== expectedSourceRevision)
        throw hostError('NATIVE_EDIT_CONFLICT', '请核对正式作品与草稿来源');
      const card = applyAtTextChanges(source.card, changes);
      const saved = await this.save({ scope, expectedRevision, initialSource: source, snapshot: { card, preset: source.preset } });
      return { ...saved, draftOnly: true, version: card.version };
    },
    async save({ scope, snapshot, expectedRevision, edit, initialSource, ops, guidedCommit },
      { goalCommit, verifyStateBasis, expectedSourceRevision } = {}) {
      if (goalCommit !== undefined) {
        validateGoalCommit(goalCommit);
        if (!initialSource?.card || edit !== undefined || ops !== undefined || guidedCommit !== undefined)
          throw beforeWrite('WORKSHOP_COPY_INPUT', '合入目标须从已读底稿整稿保存。');
        goalCommit = { ...goalCommit };
      }
      const storage = await record(scope);
      let patchSnapshots;
      const receipt = await storage.change(async current => {
        const revision = validate(current, scope)?.revision ?? 0;
        if (revision !== expectedRevision || goalCommit && goalCommit.beforeRevision !== revision)
          throw hostError('WORKSHOP_COPY_STALE', '工作副本已在别处修改，请重新读取后再应用');
        if (goalCommit && pendingMilestone(current))
          throw hostError('WORKSHOP_CHECKPOINT_PENDING', '请先确认或取消当前里程碑抽检，再合入目标稿');
        if (current?.guided && !guidedCommit && (!current.guided.canEditManually || edit))
          throw hostError('AGENT_AUTHORING_NOT_SUBMITTED', '请在原分步项目核对当前版本和手改权限');
        if (ops !== undefined) {
          const base = current ?? await originalOf(scope, { includePng: false });
          const card = structuredClone(base.card);
          const { entryAliases, updated } = mergeEntries(card, base.entryAliases, ops, { scope, stOrigin: base.stOrigin });
          const value = { schema: 'original-card-working-copy@0.2', scope, ...current, card, entryAliases, ...(base.stOrigin && { stOrigin: base.stOrigin }), revision: revision + 1 };
          delete value.goalCommit;
          carryGuidedLock(current, value);
          patchSnapshots = { before: { card: base.card, revision }, saved: value };
          return { value, result: { saved: true, draftOnly: true, updated, revision: value.revision } };
        }
        // readSource supplies the source when opening a card. Saving uses the stored
        // copy or the caller's already-read baseline (a blank for new cards); it never
        // adds an original-library read prerequisite to source-free writers.
        const before = current ?? initialSource ?? edit?.before;
        if (scope.runtimeId === 'sillytavern' && before) assertWorkshopLocalWorldbookEdit(before.card, snapshot.card);
        if (edit?.agent === true) checkAgentBook(before.card, snapshot.card, edit.worldbookReduction);
        const manualAt = scope.runtimeId === 'agent-tavern' && initialSource && !edit;
        if (manualAt) {
          checkAtBookIds(before.card.worldbook, snapshot.card.worldbook, !snapshot.card.stCompatibility);
          if (snapshot.card.stCompatibility)
            checkAtBookIds(before.card.stCompatibility?.worldbook?.entries, snapshot.card.stCompatibility.worldbook?.entries, false);
          snapshot = { ...snapshot, card: alignAtOutline(before.card, snapshot.card) };
        }
        const changes = before ? savedChanges(before.card, snapshot.card) : [];
        if (before && JSON.stringify(before.preset) !== JSON.stringify(snapshot.preset))
          changes.push({ path: ['preset'], label: '预设', application: 'draft-only' });
        if (manualAt) {
          for (const key of stOnlyFields) {
            if (!isDeepStrictEqual(before.card[key], snapshot.card[key]))
              throw beforeWrite('WORKSHOP_AT_FIELD_UNSUPPORTED', 'AT 不支持单独保存该字段，请保留输入并核对角色人设和作品规则');
          }
          // The first compatibility snapshot pins the source revision for technical preflight.
          if (!changes.length && (current || !before.card.stCompatibility))
            throw beforeWrite('WORKSHOP_NO_CHANGES', '未检测到可保存的 AT 修改，请保留输入并核对字段');
        }
        const sourceRevision = initialSource?.sourceRevision ?? current?.sourceRevision;
        const value = { schema: 'original-card-working-copy@0.2', scope, revision: revision + 1, card: snapshot.card,
          ...(current?.entryAliases && { entryAliases: current.entryAliases }),
          ...(scope.runtimeId === 'sillytavern' && before?.stOrigin && { stOrigin: before.stOrigin }),
          ...(sourceRevision === undefined ? {} : { sourceRevision }),
          ...(snapshot.preset === undefined ? {} : { preset: snapshot.preset }),
          ...(current?.milestones === undefined ? {} : { milestones: current.milestones }) };
        if (guidedCommit) {
          const { proposalId, autoDraftId, userApproved, beforeManual, canEditManually, summary } = guidedCommit;
          if (scope.runtimeId !== 'sillytavern' || typeof beforeManual !== 'boolean' || typeof canEditManually !== 'boolean' ||
              (current?.guided && current.guided.canEditManually !== beforeManual))
            throw hostError('WORKSHOP_COPY_STALE', '分步制作状态已改变，请重新读取');
          value.guided = { canEditManually, savedApproval: { proposalId, ...(autoDraftId && { autoDraftId }),
            beforeRevision: revision, revision: value.revision } };
          if (userApproved === true && !autoDraftId && typeof proposalId === 'string' && proposalId.trim()) {
            value.edit = { kind: 'guided', batchId: proposalId, revision: value.revision, summary, beforeManual,
              before: { card: before.card, ...(before.preset === undefined ? {} : { preset: before.preset }) } };
          }
        } else if (current?.guided) carryGuidedLock(current, value);
        else if (edit) {
          if (scope.runtimeId === 'sillytavern') {
            const aliases = approvedEntryAliases(before, value.card, edit.diff, changes);
            if (aliases) value.entryAliases = aliases;
          }
          const sameBatch = current?.edit && current.edit.batchId === edit.batchId && current.edit.revision === current.revision;
          value.edit = { batchId: edit.batchId, before: sameBatch ? current.edit.before : { ...edit.before, ...entryIdentity(current) },
            summary: edit.summary, diff: [...(sameBatch ? current.edit.diff : []), ...edit.diff], revision: value.revision };
        } else if (current?.edit) value.edit = current.edit;
        const unchanged = manualAt && !changes.length;
        if (goalCommit && !unchanged) value.goalCommit = { ...goalCommit, revision: value.revision };
        // An extraction can reach save after the registration changed, even
        // when the source still has the same text and card version.
        const approvedRevision = expectedSourceRevision ?? (edit?.agent === true ? initialSource?.sourceRevision : undefined);
        if (scope.runtimeId === 'agent-tavern' && approvedRevision !== undefined) {
          const published = await originalOf(scope, { includePng: false });
          if (initialSource?.sourceRevision !== approvedRevision || initialSource.sourceChanged || published.sourceRevision !== approvedRevision)
            throw beforeWrite('AGENT_DRAFT_CHANGED', '正式底本已变化，请核对当前工作稿并重新提案。');
        }
        if (verifyStateBasis) await verifyStateBasis();
        return { value, result: { ...(unchanged ? { saved: false, unchanged: true } : { saved: true }), revision: value.revision, changes,
          ...(sourceRevision === undefined ? {} : { sourceRevision }) } };
      });
      if (patchSnapshots) receipt.health = savedWorkshopHealth(scope.runtimeId, expectedRevision, receipt.revision, patchSnapshots);
      return receipt;
    },
    async saveMilestone({ scope, label, stage, resumeCursor, expectedRevision, milestoneCheckpoint }) {
      if (typeof label !== 'string' || !label.trim()) throw hostError('WORKSHOP_MILESTONE_INPUT', '里程碑名称须为非空字符串');
      if (!MILESTONE_STAGES.includes(stage)) throw hostError('WORKSHOP_MILESTONE_INPUT', '里程碑阶段须为 core、worldbook、ui-regex、polish 或 custom');
      if (resumeCursor !== undefined && (!resumeCursor || typeof resumeCursor !== 'object' || Array.isArray(resumeCursor)))
        throw hostError('WORKSHOP_MILESTONE_INPUT', '续做游标须为对象');
      if (milestoneCheckpoint !== undefined && typeof milestoneCheckpoint !== 'boolean')
        throw hostError('WORKSHOP_MILESTONE_INPUT', '里程碑抽检标记须为布尔值');
      const storage = await record(scope);
      return storage.change(current => {
        validate(current, scope);
        if (!current) throw hostError('WORKSHOP_MILESTONE_EMPTY', '当前作品还没有可保存的工作副本草稿');
        if (current.revision !== expectedRevision) throw hostError('WORKSHOP_COPY_STALE', '工作副本已在别处修改，请重新读取后再保存里程碑');
        if (pendingMilestone(current)) throw hostError('WORKSHOP_CHECKPOINT_PENDING', '请先确认或取消当前里程碑抽检');
        const milestone = { milestoneId: randomUUID(), scope: { runtimeId: scope.runtimeId, workId: scope.workId },
          ...(milestoneCheckpoint === true && { awaitingReview: true }),
          label: label.trim(), stage, sourceRevision: current.revision, createdAt: new Date().toISOString(),
          ...(resumeCursor === undefined ? {} : { resumeCursor: structuredClone(resumeCursor) }),
          wbCount: worldbookCount(current.card), card: structuredClone(current.card), ...entryIdentity(current),
          ...(current.preset === undefined ? {} : { preset: structuredClone(current.preset) }) };
        const milestones = [...(current.milestones ?? []), milestone].slice(-20);
        const value = { ...current, revision: current.revision + 1, milestones };
        delete value.goalCommit;
        if (current.guided) {
          carryGuidedLock(current, value);
          // A bookmark changes no content. Keep the basis for a fresh proposal,
          // never the old approval, undo image or proposal number.
          if (!current.guided.canEditManually && (guidedEditReceipt(current) ||
              current.guided.lastUndo?.revision === current.revision || current.guided.revisableAt === current.revision))
            value.guided.revisableAt = value.revision;
        } else if (current.edit?.revision === current.revision) value.edit = { ...current.edit, revision: value.revision };
        return { value, result: { saved: true, revision: value.revision, ...milestoneSummary(milestone) } };
      });
    },
    async pendingCheckpoint({ scope }) {
      const stored = validate(await (await record(scope)).read(), scope);
      const pending = pendingMilestone(stored);
      return pending ? { milestoneId: pending.milestoneId, revision: stored.revision } : null;
    },
    async releaseCheckpoint({ scope, milestoneId, expectedRevision }) {
      const storage = await record(scope);
      return storage.change(current => {
        const pending = pendingMilestone(validate(current, scope));
        if (!pending || pending.milestoneId !== milestoneId || current.revision !== expectedRevision)
          throw hostError('WORKSHOP_COPY_STALE', '待抽检里程碑已改变，请重新核对当前草稿');
        delete pending.awaitingReview;
        return { value: current, result: { released: true, milestoneId, revision: current.revision } };
      });
    },
    async listMilestones({ scope, expectedRevision, onRollbackParts }) {
      const stored = validate(await (await record(scope)).read(), scope);
      if (expectedRevision !== undefined && expectedRevision !== (stored?.revision ?? 0))
        throw hostError('WORKSHOP_COPY_STALE', '工作副本已在别处修改，请重新读取里程碑。');
      const current = currentMilestone(stored);
      onRollbackParts?.(rollbackPartsFor(stored));
      return (stored?.milestones ?? []).map(row => row === current ? { ...milestoneSummary(row), current: true } : milestoneSummary(row));
    },
    async rollbackMilestonePart({ scope, part, milestoneId, expectedRevision, proposalId, basis }) {
      const storage = await record(scope);
      return storage.change(current => {
        const verified = milestonePartBasis(validate(current, scope), scope, { part, milestoneId, expectedRevision });
        if (!isDeepStrictEqual(verified, basis) || typeof proposalId !== 'string' || !proposalId)
          throw hostError('WORKSHOP_COPY_STALE', '局部恢复的原稿或里程碑已改变，请重新核对');
        const milestone = current.milestones.find(row => row.milestoneId === milestoneId);
        const revision = current.revision + 1;
        const prior = { card: current.card, ...entryIdentity(current),
          ...(current.preset === undefined ? {} : { preset: current.preset }) };
        const rollback = { proposalId, milestoneId, part, fromRevision: expectedRevision };
        const label = part === 'worldbook' ? '世界书' : '开场与备选开场';
        const value = { ...current, revision, edit: { batchId: rollbackPartBatch(rollback), revision, rollback,
          before: prior, diff: [], summary: '只恢复里程碑「' + milestone.label + '」中的' + label } };
        delete value.entryAliases;
        delete value.goalCommit;
        Object.assign(value, restorePart(current, part, verified.selected));
        return { value, result: { rolledBack: true, revision, part, milestone: milestoneSummary(milestone) } };
      });
    },
    async rollbackToMilestone({ scope, milestoneId, expectedRevision }) {
      if (typeof milestoneId !== 'string' || !milestoneId)
        throw hostError('WORKSHOP_MILESTONE_INPUT', '请指定里程碑');
      const storage = await record(scope);
      return storage.change(async current => {
        validate(current, scope);
        if (!current || current.revision !== expectedRevision)
          throw hostError('WORKSHOP_COPY_STALE', '工作副本已在别处修改，请重新读取后再回滚');
        const milestone = current.milestones?.find(row => row.milestoneId === milestoneId);
        if (!milestone) throw hostError('WORKSHOP_MILESTONE_MISSING', '里程碑不存在或已被有界历史淘汰');
        const value = { schema: current.schema, scope, revision: current.revision + 1,
          ...await restoredFields(scope, current, structuredClone(milestone.card)), ...entryIdentity(milestone),
          ...(milestone.preset === undefined ? {} : { preset: structuredClone(milestone.preset) }),
          milestones: current.milestones,
          edit: { batchId: `rollback:${milestoneId}`, before: { card: structuredClone(current.card), ...entryIdentity(current),
            ...(current.preset === undefined ? {} : { preset: structuredClone(current.preset) }) },
            summary: `回滚到里程碑「${milestone.label}」`, diff: [], revision: current.revision + 1 } };
        carryGuidedLock(current, value);
        return { value, result: { rolledBack: true, revision: value.revision, milestone: milestoneSummary(milestone) } };
      });
    },
    async undoGuidedEdit({ scope, expectedRevision, expectedProposalId }) {
      const storage = await record(scope);
      return storage.change(current => {
        const receipt = guidedEditReceipt(validate(current, scope));
        if (!receipt || receipt.revision !== expectedRevision || receipt.proposalId !== expectedProposalId)
          throw hostError('WORKSHOP_COPY_STALE', '这笔批准已失效，请重新核对当前草稿');
        const revision = current.revision + 1;
        const lastUndo = { proposalId: receipt.proposalId, beforeRevision: current.revision, revision };
        const value = { ...current, ...current.edit.before, revision,
          guided: { canEditManually: current.edit.beforeManual, lastUndo } };
        delete value.edit;
        delete value.goalCommit;
        return { value, result: { undone: true, revision, undoneProposalId: receipt.proposalId } };
      });
    },
    async undoEdit({ scope, expectedRevision }) {
      const storage = await record(scope);
      return storage.change(async current => {
        validate(current, scope);
        if (current?.guided || current?.edit?.kind === 'guided' || !current?.edit || current.revision !== expectedRevision || current.edit.revision !== expectedRevision)
          throw hostError('WORKSHOP_COPY_STALE', '本次修改之后工作副本已变化，请核对当前版本');
        const value = { schema: current.schema, scope, revision: current.revision + 1, ...current.edit.before,
          ...await restoredFields(scope, current, current.edit.before.card),
          ...(current.milestones === undefined ? {} : { milestones: current.milestones }) };
        delete value.goalCommit;
        return { value, result: { undone: true, revision: value.revision } };
      });
    },
  });
}
