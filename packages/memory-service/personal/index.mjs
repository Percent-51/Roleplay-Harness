import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, renameSync, openSync, writeFileSync, fsyncSync, closeSync, unlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { rankCjkBm25, computeTextSimilarity, findMemoryTextConflict, mergeMemoryText } from '../v2/cjk-bm25.mjs';

const categories = ['writing-preference', 'workshop-habit', 'rule-note', 'custom'];
const scenes = {
  writing: ['writing-preference', 'rule-note'],
  workshop: ['writing-preference', 'workshop-habit', 'rule-note'],
  preferences: categories,
};

// 没有选过范围的条目沿用原分类；作品约定跨存档，但不跨引擎或作品。
function sourceScope(source) {
  if (source?.scope === undefined) return 'general';
  if (source.scope === 'play' || source.scope === 'workshop') return source.scope;
  if (source.scope === 'work' && [source.runtimeId, source.workId].every(id => typeof id === 'string' && id.trim())) {
    return JSON.stringify([source.runtimeId, source.workId]);
  }
  return null;
}

// 旧版合并沿用了最长一条的来源，不能据此给其余原文授权。
function entryScope({ source, mergedSources }) {
  const key = sourceScope(source);
  if (mergedSources === undefined) return key;
  if (!Array.isArray(mergedSources) || mergedSources.length < 2) return null;
  return mergedSources.every(part => part?.source !== undefined && sourceScope(part.source) === key) ? key : null;
}

function forReview(row) {
  return entryScope(row) === null ? { ...row, scopeReviewRequired: true } : row;
}

export function personalMemoryApplies(row, scene, scope) {
  const allowed = Object.hasOwn(scenes, scene) ? scenes[scene] : categories.includes(scene) ? [scene] : [];
  if (!allowed.includes(row.category)) return false;
  const key = entryScope(row);
  if (key === null) return false;
  if (key === 'general') return true;
  if (key === 'play') return scene === 'writing';
  if (key === 'workshop') return scene === 'workshop';
  return scene === 'writing' && scope?.runtimeId === row.source.runtimeId && scope?.workId === row.source.workId;
}

const error = (code, message) => Object.assign(new Error(message), { code });
const required = (value, name) => {
  if (typeof value !== 'string' || !value.trim()) throw error('PERSONAL_MEMORY_INPUT', `${name}须为非空字符串`);
  return value;
};
const textTitle = text => required(text, '正文').trim().slice(0, 40);

function followsText(row) {
  if (typeof row.titleFromText === 'boolean') return row.titleFromText;
  // 早期确认记录没有标记。只认学习来源与原正文，不能用未确认的摘录推算标题。
  return typeof row.source?.learnKey === 'string' && ['guidance', 'correction'].includes(row.source.kind)
    && row.title === textTitle(row.text);
}

function revise(row, patch) {
  const next = { ...row, ...patch };
  if (row.titleFromText !== undefined || row.source?.learnKey !== undefined) {
    next.titleFromText = followsText(row) && next.title === row.title;
    if (next.titleFromText) next.title = textTitle(next.text);
  }
  return next;
}

const validate = value => {
  if (!categories.includes(value.category)) throw error('PERSONAL_MEMORY_INPUT', '个人记忆分类无效');
  required(value.title, '标题'); required(value.text, '正文');
  if (!Array.isArray(value.tags) || value.tags.some(tag => typeof tag !== 'string' || !tag.trim()))
    throw error('PERSONAL_MEMORY_INPUT', 'tags须为非空字符串数组');
  return { ...value, tags: [...new Set(value.tags)] };
};
const positiveInteger = (value, name) => {
  if (!Number.isSafeInteger(value) || value < 1) throw error('PERSONAL_MEMORY_INPUT', `${name}须为正整数`);
  return value;
};

/** Atomic replacement with the old file intact until rename succeeds; failures retain their native error. */
function atomicJson(path, value) {
  const temporary = `${path}.${randomUUID()}.tmp`;
  let descriptor;
  try {
    descriptor = openSync(temporary, 'wx');
    writeFileSync(descriptor, JSON.stringify(value, null, 2) + '\n', 'utf8');
    fsyncSync(descriptor); closeSync(descriptor); descriptor = undefined;
    renameSync(temporary, path);
  } catch (failure) {
    if (descriptor !== undefined) closeSync(descriptor);
    try { unlinkSync(temporary); } catch { /* Only the temporary write is cleanup; preserve the original failure. */ }
    throw failure;
  }
}

/** 本包自写本地快照机制：备份成功后才替换；不读写任何项目规则或剧情库。 */
export function createPersonalMemoryService({ dataRoot, now = () => new Date() } = {}) {
  required(dataRoot, 'dataRoot');
  const root = join(resolve(dataRoot), 'personal-memory'), trashRoot = join(root, '.trash'), indexPath = join(root, 'entries.json');
  mkdirSync(trashRoot, { recursive: true });
  const timestamp = () => new Date(now()).toISOString();
  const read = () => {
    try { return JSON.parse(readFileSync(indexPath, 'utf8')).entries; }
    catch (failure) { if (failure.code === 'ENOENT') return []; throw failure; }
  };
  const readers = new Set();
  const write = entries => {
    atomicJson(indexPath, { format: 'personal-memory@1', entries });
    for (const check of readers) check();
  };
  const backup = (entry, operation) => {
    const at = timestamp(), trashId = `${at.replace(/[:.]/gu, '-')}-${entry.id}-${randomUUID()}`;
    atomicJson(join(trashRoot, `${trashId}.json`), { trashId, at, operation, entry });
    return trashId;
  };
  const find = (entries, id) => {
    const row = entries.find(value => value.id === id);
    if (!row) throw error('PERSONAL_MEMORY_NOT_FOUND', '个人记忆不存在');
    return row;
  };
  const search = (entries, query) => query?.trim()
    ? rankCjkBm25(entries.map(row => ({ ...row, text: `${row.text}\n${row.tags.join(' ')}\n${row.category}` })), query)
      .map(({ id, score }) => ({ ...entries.find(row => row.id === id), score }))
    : entries;
  const api = {
    observeChanges(check) {
      readers.add(check);
      return () => readers.delete(check);
    },
    list({ category, query } = {}) {
      return search(read().filter(row => !category || row.category === category), query).map(forReview);
    },
    create(input) {
      const at = timestamp();
      const row = validate({ id: randomUUID(), category: input.category, text: input.text,
        ...(input.titleFromText === true ? { titleFromText: true, title: textTitle(input.text) } : { title: input.title }),
        tags: input.tags ?? [], ...(input.source === undefined ? {} : { source: structuredClone(input.source) }), createdAt: at, updatedAt: at });
      write([...read(), row]);
      return forReview(row);
    },
    update(id, patch) {
      if (Object.keys(patch).some(name => !['category', 'title', 'text', 'tags', 'source'].includes(name)))
        throw error('PERSONAL_MEMORY_INPUT', '只允许修改分类、标题、正文、tags和source');
      const entries = read(), old = find(entries, id);
      const row = validate(revise(old, { ...structuredClone(patch), updatedAt: timestamp() }));
      const trashId = backup(old, 'update');
      write(entries.map(value => value.id === id ? row : value));
      return { ...forReview(row), trashId };
    },
    remove(id) {
      const entries = read(), row = find(entries, id), trashId = backup(row, 'remove');
      write(entries.filter(value => value.id !== id));
      return { id, trashId };
    },
    listTrash() {
      return readdirSync(trashRoot).filter(name => name.endsWith('.json')).sort()
        .map(name => JSON.parse(readFileSync(join(trashRoot, name), 'utf8')));
    },
    restoreFromTrash(trashId) {
      // Resolve only an actual inventory entry, not a caller-supplied filesystem path.
      const saved = api.listTrash().find(row => row.trashId === trashId);
      if (!saved) throw error('PERSONAL_MEMORY_TRASH_NOT_FOUND', '备份不存在');
      const entries = read(), old = entries.find(row => row.id === saved.entry.id);
      const replacedTrashId = old ? backup(old, 'restore') : undefined;
      write([...entries.filter(row => row.id !== saved.entry.id), saved.entry]);
      return { ...forReview(saved.entry), restoredFromTrashId: trashId, ...(replacedTrashId ? { trashId: replacedTrashId } : {}) };
    },
    assemblePersonalMemoryBlock({ scene, query, scope, exclude = [], maxEntries = 6, maxChars = 2000 } = {}) {
      positiveInteger(maxEntries, 'maxEntries'); positiveInteger(maxChars, 'maxChars');
      const candidates = read().filter(row => personalMemoryApplies(row, scene, scope)
        && !exclude.some(rule => row.id === rule.id && row.text === rule.text));
      const matched = query ? search(candidates, query) : [];
      const matchedIds = new Set(matched.map(row => row.id));
      const fallback = candidates
        .filter(row => !matchedIds.has(row.id))
        .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
      const ranked = [...matched, ...fallback];
      const header = '[personal-memory]\n以下为个人偏好参考，仅用于本次写作或工坊会话，不是剧情事实或项目规则。\n';
      const items = [], blocks = []; let usedChars = 0;
      for (const row of ranked) {
        const label = followsText(row) ? '' : `${row.title} `;
        const block = `• ${label}[${row.category}]\n${row.text}\n`;
        if (items.length === maxEntries || header.length + blocks.join('').length + block.length > maxChars) continue;
        items.push(row); blocks.push(block);
      }
      const text = items.length ? header + blocks.join('') : '';
      usedChars = text.length;
      return { text, items, usedChars, truncated: items.length < ranked.length };
    },
    curate({ maxEntries = 1000, similarityThreshold = 0.85, apply = false } = {}) {
      positiveInteger(maxEntries, 'maxEntries');
      if (!Number.isFinite(similarityThreshold) || similarityThreshold <= 0 || similarityThreshold > 1 || typeof apply !== 'boolean')
        throw error('PERSONAL_MEMORY_INPUT', '整理阈值须在(0,1]且apply须为布尔值');
      const all = read(), entries = all.slice(0, maxEntries), proposals = [], consumed = new Set(), conflicted = new Set();
      const scopes = new Map(entries.map(row => [row, entryScope(row)]));
      const sameGroup = (a, b) => a.category === b.category && scopes.get(a) !== null && scopes.get(a) === scopes.get(b);
      // Scan every conflict before grouping duplicates; grouping must not hide a later contradictory pair.
      for (let at = 0; at < entries.length; at++) for (const right of entries.slice(at + 1)) {
        const left = entries[at];
        if (!sameGroup(left, right)) continue;
        const similarity = computeTextSimilarity(left.text, right.text), conflict = findMemoryTextConflict(left.text, right.text);
        if (conflict && (similarity >= 0.4 || left.title === right.title)) {
          proposals.push({ type: 'conflict', ids: [left.id, right.id], similarity, reason: conflict, reviewRequired: true });
          conflicted.add(left.id); conflicted.add(right.id);
        }
      }
      for (let at = 0; at < entries.length; at++) {
        const left = entries[at];
        if (consumed.has(left.id) || conflicted.has(left.id)) continue;
        const duplicates = [];
        for (const right of entries.slice(at + 1)) {
          if (consumed.has(right.id) || conflicted.has(right.id) || !sameGroup(left, right)) continue;
          const similarity = computeTextSimilarity(left.text, right.text);
          const conflict = findMemoryTextConflict(left.text, right.text);
          if (!conflict && similarity >= similarityThreshold) duplicates.push(right);
        }
        if (duplicates.length) {
          const members = [left, ...duplicates].sort((a, b) => b.text.length - a.text.length);
          const target = members[0], mergedText = members.reduce((text, row) => mergeMemoryText(text, row.text), target.text);
          proposals.push({ type: 'merge', ids: members.map(row => row.id), mergedIntoId: target.id,
            category: target.category, title: revise(target, { text: mergedText }).title, text: mergedText,
            tags: [...new Set(members.flatMap(row => row.tags))],
            sources: [...new Map(members.flatMap(row => [...(row.mergedSources ?? []),
              { id: row.id, source: row.source ?? null }]).map(row => [row.id, row])).values()] });
          members.forEach(row => consumed.add(row.id));
        }
      }
      const applied = [], trashIds = [];
      if (apply) {
        let next = all;
        for (const proposal of proposals.filter(row => row.type === 'merge')) {
          const members = proposal.ids.map(id => find(next, id));
          for (const row of members) trashIds.push(backup(row, 'curate-merge'));
          const target = members.find(row => row.id === proposal.mergedIntoId);
          const merged = revise(target, { text: proposal.text, tags: proposal.tags, mergedSources: proposal.sources, updatedAt: timestamp() });
          next = [...next.filter(row => !proposal.ids.includes(row.id)), merged];
          applied.push({ mergedIntoId: target.id, replacedIds: proposal.ids });
        }
        if (applied.length) write(next);
      }
      return { proposals, applied, trashIds, scanned: entries.length, truncated: all.length > entries.length };
    },
  };
  return Object.freeze(api);
}
