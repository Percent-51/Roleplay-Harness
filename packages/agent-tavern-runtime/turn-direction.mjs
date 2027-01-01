import { failure, object } from './protocol.mjs';
import { createLoreResolver, writerCharacters, writerLore } from './writer-isolation.mjs';
import { writerLoreContext } from './setting-injection.mjs';
import { hash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';

// Reference: dsh-tavern story-director/lib/index.js and plot-compass.md
// (AGPL-3.0): one current focus grounded in actual progress, not choreography.
// The paragraph reference and AT settlement adapter below are project code.
const paragraphs = text => text.split(/\r?\n\s*\r?\n/u).map(part => part.trim()).filter(Boolean);

/** A saved direction may quote its sources in prose. Exclude the whole direction if any source lost access. */
export function visibleTurnDirection(pack, session, turn, resolveLoreId, memoryCycle) {
  if (!turn?.settled || !turn.turnDirection || turn.directionObsolete) return null;
  const sourceCycle = turn.memoryCycle ?? turn.pendingArchive?.cycle ?? turn.settlementInput?.cycle ?? 1;
  if (memoryCycle != null && memoryCycle !== sourceCycle) return null;
  const { turnDirection, turnDirectionSources, turnDirectionMode, predictedLoreIds = [] } = turn;
  resolveLoreId ??= createLoreResolver(pack, session);
  const currentId = id => resolveLoreId(id, turn.cardVersion);
  const sources = [];
  for (const ref of turnDirectionSources ?? []) {
    if (ref.entryId === undefined) { sources.push(ref); continue; }
    const entryId = currentId(ref.entryId);
    if (entryId === undefined) return null;
    sources.push({ ...ref, entryId });
  }
  return { turnDirection, ...(turnDirectionSources ? { turnDirectionSources: sources } : {}),
    ...(turnDirectionMode ? { turnDirectionMode } : {}), predictedLoreIds: predictedLoreIds.map(currentId).filter(id => id !== undefined) };
}

export function turnDirectionMaterial(pack, entryIds, session, lore = writerLore(pack, session)) {
  const ids = new Set(entryIds ?? lore.filter(row => row.constant).map(row => row.id));
  return { characters: writerCharacters(pack), paragraphs: lore.filter(row => ids.has(row.id))
    .flatMap(row => paragraphs(row.text).map((text, paragraphIndex) => ({ entryId: row.id, title: row.title, paragraphIndex, text }))) };
}

export const paragraphRevision = ({ entryId, title, paragraphIndex, text }) =>
  hash('sha256', JSON.stringify([entryId, title, paragraphIndex, text]), 'base64url');

// 只做一次按开场隔离的索引构建。静态目录不随玩家输入变化，正文只取本轮已注入的条目。
export function lightDirectionContext(pack, session, entryIds, characterFilterContext) {
  const { corpus } = writerLoreContext({ pack, session, characterFilterContext, recentTurns: 0 });
  const directory = [], selected = [], seen = new Set();
  let directoryBytes = 2, paragraphBytes = 2;
  for (const { id, title } of corpus.lore.slice(0, 64)) {
    const row = { id, title };
    directoryBytes += Buffer.byteLength(JSON.stringify(row)) + 1;
    if (directoryBytes <= 8192) directory.push(row);
    else break;
  }
  const ids = entryIds ?? corpus.lore.slice(0, 64).filter(row => row.constant).map(row => row.id);
  let inspected = 0;
  outer: for (const id of ids) {
    if (++inspected > 64) break;
    const row = corpus.byId.get(id);
    if (!row || seen.has(id)) continue;
    seen.add(id);
    // 大段落不截半句充当来源，首段过长时跳过该条。
    if (row.text.length > 8192) continue;
    for (const [paragraphIndex, text] of paragraphs(row.text).entries()) {
      const ref = { entryId: id, title: row.title, paragraphIndex, text };
      const bytes = Buffer.byteLength(JSON.stringify(ref)) + 1;
      if (paragraphBytes + bytes > 8192) continue;
      selected.push(ref);
      paragraphBytes += bytes;
      if (selected.length === 16) break outer;
    }
  }
  return { directory, material: { characters: writerCharacters(pack), paragraphs: selected }, publicIds: corpus.byId };
}

export function directionLookup(pack, session, characterFilterContext) {
  const lore = session ? writerLoreContext({ pack, session, characterFilterContext, recentTurns: 0 }).corpus.byId
    : new Map(writerLore(pack).map(row => [row.id, row]));
  return { has: id => lore.has(id), paragraph({ entryId, paragraphIndex }) {
    const row = lore.get(entryId), text = row && paragraphs(row.text)[paragraphIndex];
    if (text) return { entryId, title: row.title, paragraphIndex, text };
  } };
}

/** Validate the historical record against its own book. Access today is a separate decision. */
export function retainedDirectionLookup(book) {
  const ids = new Set(book.entryIds), refs = book.references && new Map(book.references.map(ref => [ref.id, ref]));
  // Old native saves had neither ST entry IDs nor paragraph evidence.
  const has = id => typeof id === 'string' && !!id.trim() && (refs ? refs.has(id) : !ids.size || ids.has(id));
  return { has, paragraph(ref) {
    if (!has(ref.entryId) || typeof ref.title !== 'string' || !ref.title.trim() || typeof ref.text !== 'string' || !ref.text.trim()) return;
    if (refs && !refs.get(ref.entryId).paragraphs?.includes(paragraphRevision(ref))) return;
    return ref;
  } };
}

function resolveSources(references, code, lookup, saved = false) {
  if (!Array.isArray(references) || references.length < 1 || references.length > 3)
    throw failure(code, '剧情方向需引用本卡1–3个原文段落');
  const used = new Set();
  return references.map(ref => {
    if (!object(ref) || Object.keys(ref).some(key => !(saved ? ['entryId', 'paragraphIndex', 'text', 'title'] : ['entryId', 'paragraphIndex']).includes(key)) ||
      typeof ref.entryId !== 'string' || !Number.isSafeInteger(ref.paragraphIndex) || ref.paragraphIndex < 0)
      throw failure(code, '剧情方向来源须为entryId与paragraphIndex');
    const paragraph = lookup.paragraph(ref);
    const key = `${ref.entryId}:${ref.paragraphIndex}`;
    if (!paragraph || used.has(key)) throw failure(code, '剧情方向来源不在本卡可读原文中或重复');
    used.add(key);
    return paragraph;
  });
}

export function normalizeTurnDirection(pack, value, session, characterFilterContext) {
  if (value == null) return null;
  // Saved string directions and existing callers retain their original contract.
  const text = typeof value === 'string' ? value : value?.text;
  if (pack.settingInjection?.turnDirection !== true || typeof text !== 'string' || !text.trim() || [...text].length > 60)
    throw failure('SETTLEMENT_INVALID', '剧情方向须为不超过60字的一句重心');
  if (typeof value === 'string') return { text: text.trim() };
  if (!object(value) || Object.keys(value).some(key => !['text', 'sources'].includes(key)))
    throw failure('SETTLEMENT_INVALID', '带来源的剧情方向只接受text与sources');
  return { text: text.trim(), sources: resolveSources(value.sources, 'SETTLEMENT_INVALID', directionLookup(pack, session, characterFilterContext)) };
}

export function validateSavedDirectionSources(pack, sources, lookup = directionLookup(pack)) {
  const resolved = resolveSources(sources, 'SAVE_INVALID', lookup, true);
  if (!isDeepStrictEqual(resolved, sources)) throw failure('SAVE_INVALID', '已保存剧情方向来源与本卡原文不符');
}

export const LIGHT_DIRECTOR_INSTRUCTION = '可选turnDirection为null或{"text":"一句下一轮方向，不超过150字","sources":[{"sourcePart":"assistant","text":"deliveredTurn.text中的逐字连续片段"}]}；sources也可引用directionMaterial中entryId/paragraphIndex，合计1–3项。聚焦眼下场景氛围、NPC暗线、未解伏笔和戏剧张力；只给可撤销的叙事参考，不把方向当已发生事实，不规定玩家动作、对白、承诺或选择。subtle只轻微点亮现有矛盾；active可加强现有矛盾的张力，仍不创造既成事实或替玩家决定。无依据给null。可选predictedLoreIds为最多3个公开目录ID，只作为下一轮查阅候选，不激活作者条件。';

function lightSources(turn, sources, code, saved, lookup) {
  if (!Array.isArray(sources) || sources.length < 1 || sources.length > 3) throw failure(code, '轻导演需1–3项原文来源');
  return sources.map(ref => {
    if (ref?.entryId !== undefined) {
      return resolveSources([ref], code, lookup, saved)[0];
    }
    if (!object(ref) || !['player', 'assistant'].includes(ref.sourcePart) || typeof ref.text !== 'string' || !ref.text.trim() ||
      Object.keys(ref).some(key => !['sourcePart', 'text'].includes(key)) ||
      !(ref.sourcePart === 'player' ? turn.input : turn.text).includes(ref.text)) throw failure(code, '轻导演来源须逐字来自本楼原文');
    return { sourcePart: ref.sourcePart, text: ref.text };
  });
}

export function normalizeLightDirection(pack, turn, result, mode, { saved = false, session, lookup, characterFilterContext } = {}) {
  if (result.turnDirection == null && result.predictedLoreIds === undefined) return null;
  const value = result.turnDirection;
  if (value == null) throw failure('DIRECTOR_INVALID', '预测条目需依附有来源的方向');
  if (!object(value) || Object.keys(value).some(key => !['text', 'sources'].includes(key)) || typeof value.text !== 'string' ||
    !value.text.trim() || [...value.text.trim()].length > 150)
    throw failure('DIRECTOR_INVALID', '轻导演方向须非空、不超过150字且有原文来源');
  if (/(?:玩家|你)(?:必须|决定|选择|将会|一定会)|替玩家|强迫玩家/u.test(value.text))
    throw failure('DIRECTOR_INVALID', '轻导演不能规定玩家决定');
  lookup ??= directionLookup(pack, session, characterFilterContext);
  const sources = lightSources(turn, value.sources, 'DIRECTOR_INVALID', saved, lookup);
  const ids = result.predictedLoreIds ?? [];
  if (!Array.isArray(ids) || ids.length > 3 || new Set(ids).size !== ids.length || ids.some(id => !lookup.has(id)))
    throw failure('DIRECTOR_INVALID', '导演预测须为最多3个不同公开条目ID');
  return { text: value.text.trim(), sources, mode, predictedLoreIds: ids };
}

export function validateSavedLightDirection(pack, turn, lookup) {
  const normalized = normalizeLightDirection(pack, turn, { turnDirection: { text: turn.turnDirection, sources: turn.turnDirectionSources },
    predictedLoreIds: turn.predictedLoreIds }, turn.turnDirectionMode, { saved: true, lookup });
  if (!['subtle', 'active'].includes(turn.turnDirectionMode) || !normalized || !isDeepStrictEqual(normalized.sources, turn.turnDirectionSources))
    throw failure('SAVE_INVALID', '轻导演快照或来源无效');
}
