import { memoryError } from './index.mjs';

const scopeFields = ['runtimeId', 'workId', 'sessionId', 'branchId'];
const refKey = ref => JSON.stringify([...scopeFields.map(key => ref[key]), ref.sourceId, ref.revision]);
const nonempty = value => typeof value === 'string' && value.trim() !== '';
const normalize = text => text.trim().normalize('NFKC').toLowerCase();
const empty = () => ({ items: [], usedChars: 0 });

/** 离线候选。调用者须持本档授权、已核当前原档，并沿原派发末门复核。 */
export function recallWithEvidenceGroups({ service, scope, query, audience, groups = [], limit = 6, maxChars = 5000 }) {
  // 复用原检索的范围、受众、预算和待修复检查；不改原入口。
  const ordinary = service.search(scope, { query, audience, limit, maxChars });
  if (!Array.isArray(groups)) throw memoryError('MEMORY_RECALL_GROUP', '检索原文组须为数组');
  const normalizedQuery = normalize(query);
  const matches = new Map();
  for (const group of groups) {
    if (!Array.isArray(group?.aliases) || !group.aliases.length || !Array.from(group.aliases).every(nonempty)
      || !Array.isArray(group.refs) || !group.refs.length || !Array.from(group.refs).every(ref =>
        ref && scopeFields.every(key => nonempty(ref[key])) && nonempty(ref.sourceId)
        && Number.isSafeInteger(ref.revision) && ref.revision > 0)) {
      throw memoryError('MEMORY_RECALL_GROUP', '别称组必须提供非空定位短语及完整带修订的出处');
    }
    if (!group.aliases.some(alias => normalizedQuery.includes(normalize(alias)))) continue;
    const keys = [...new Set(group.refs.map(refKey))].sort();
    matches.set(JSON.stringify(keys), keys);
  }
  if (!matches.size) return ordinary;
  if (matches.size !== 1) return empty();

  const keys = matches.values().next().value;
  if (keys.length > limit) return empty();
  const current = new Map(service.history(scope).filter(source => source.active && source.audience === audience)
    .map(source => [refKey(source.ref), source]));
  const items = keys.map(key => current.get(key));
  if (items.some(item => !item)) return empty();
  const usedChars = items.reduce((total, item) => total + item.text.length, 0);
  if (usedChars > maxChars) return empty();
  items.sort((a, b) => a.order - b.order || a.sourceId.localeCompare(b.sourceId));
  return { items, usedChars };
}
