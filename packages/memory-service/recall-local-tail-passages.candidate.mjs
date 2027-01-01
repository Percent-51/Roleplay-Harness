import { selectCurrentAnchorEvidence } from './recall-anchor-lookback.candidate.mjs';
import { selectCurrentAnchorLocalPassages } from './recall-local-passages.candidate.mjs';

export { anchorIdentityReviewBudget, reviewLocalPassageIdentityGroup, appendLocalPassageMemoryPacket }
  from './recall-local-passages.candidate.mjs';

const fields = ['runtimeId', 'workId', 'sessionId', 'branchId'];
const normalize = text => text.trim().normalize('NFKC').toLowerCase();
const key = row => JSON.stringify([row.ref.sourceId, row.ref.revision]);
const empty = () => ({ items: [], usedChars: 0 });
const eligible = row => row.active === true && row.audience === 'public-narrative' && row.kind === 'narrative';
const utterance = row => row.active === true && row.audience === 'public-narrative' && row.kind === 'original-utterance';
const order = (a, b) => a.order - b.order || a.sourceId.localeCompare(b.sourceId);

/** 在已准同名／夹段完整组上补最后命名cohort后的完整短尾。
 * 位置只提供弱关联，不判共指；公开玩家原话不入包、不占叙事位置。
 * 已知屏障保留，长尾不截短，最终完整候选放不下就返回空。 */
export function selectCurrentAnchorLocalTailPassages(options) {
  // 沿原local的入口验证调用者参数／ref／context，不以小预算跳过验证。
  selectCurrentAnchorEvidence(options);
  // 先按硬cap计算已准完整组；调用者较小预算只裁决最终候选。
  const base = selectCurrentAnchorLocalPassages({ ...options, limit: 6, maxChars: 5000 });
  if (!base.items.length) return empty();
  const rows = options.rows.filter(row => fields.every(field => row.ref?.[field] === options.scope[field])).toSorted(order);
  const cohorts = [];
  for (const row of rows) {
    if (cohorts.at(-1)?.[0].order !== row.order) cohorts.push([]);
    cohorts.at(-1).push(row);
  }
  const name = normalize(options.mention);
  const selected = new Map(base.items.map(row => [key(row), row]));
  const localRefs = new Map((base.localPassageRefs ?? []).map(ref => [JSON.stringify([ref.sourceId, ref.revision]), ref]));
  let segment = [];
  const retain = () => {
    const endpoint = segment.findLastIndex(cohort => cohort.some(row => normalize(row.text).includes(name)));
    if (endpoint !== -1) {
      const tail = segment.slice(endpoint + 1).flat();
      if (tail.length >= 1 && tail.length <= 2) {
        for (const row of [...segment[endpoint], ...tail]) {
          if (!selected.has(key(row))) localRefs.set(key(row), structuredClone(row.ref));
          selected.set(key(row), row);
        }
      }
    }
    segment = [];
  };
  for (const cohort of cohorts) {
    if (cohort.every(utterance)) continue;
    if (cohort.every(eligible)) segment.push(cohort);
    else retain();
  }
  retain();
  const items = [...selected.values()].toSorted(order), usedChars = items.reduce((sum, row) => sum + row.text.length, 0);
  if (items.length > Math.min(options.limit ?? 6, 6) || usedChars > Math.min(options.maxChars ?? 5000, 5000)) return empty();
  return { ...base, items, usedChars, ...(localRefs.size ? { partialGroup: true, localPassageRefs: [...localRefs.values()] } : {}) };
}
