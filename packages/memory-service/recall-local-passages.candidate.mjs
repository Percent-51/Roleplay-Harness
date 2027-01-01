import { selectCurrentAnchorEvidence } from './recall-anchor-lookback.candidate.mjs';
import { appendNativeAugmentLookbackPacket } from './recall-lookback-packet.candidate.mjs';
import { memoryError } from './index.mjs';
import { anchorIdentityReviewBudget, reviewAnchorIdentityGroup } from './recall-anchor-identity-review.candidate.mjs';

export { anchorIdentityReviewBudget };

const fields = ['runtimeId', 'workId', 'sessionId', 'branchId'];
const normalize = text => text.trim().normalize('NFKC').toLowerCase();
const key = row => JSON.stringify([row.ref.sourceId, row.ref.revision]);
const empty = () => ({ items: [], usedChars: 0 });
const eligible = row => row.active === true && row.audience === 'public-narrative' && row.kind === 'narrative';
const utterance = row => row.active === true && row.audience === 'public-narrative' && row.kind === 'original-utterance';
const order = (a, b) => a.order - b.order || a.sourceId.localeCompare(b.sourceId);

/** Explicit bounded passage selection, not a coreference judgment. Public
 * player utterances are not narrative positions or completed actions; known
 * nonpublic/inactive/mixed cohorts remain barriers before any filtering.
 * Keep the whole final group or none; this path never compresses it again. */
export function selectCurrentAnchorLocalPassages(options) {
  // Reuse original argument/ref/context validation before examining rows.
  selectCurrentAnchorEvidence(options);
  // Larger identity/overflow requests keep the same hard cap. A sufficient
  // group must not vanish solely because the caller asks for more capacity.
  const base = selectCurrentAnchorEvidence({ ...options, limit: 50, maxChars: Number.MAX_SAFE_INTEGER });
  if (!base.items.length) return empty();
  const rows = options.rows.filter(row => fields.every(field => row.ref?.[field] === options.scope[field])).toSorted(order);
  const cohorts = [];
  for (const row of rows) {
    if (cohorts.at(-1)?.[0].order !== row.order) cohorts.push([]);
    cohorts.at(-1).push(row);
  }
  const name = normalize(options.mention);
  const selected = new Map(base.items.map(row => [key(row), row]));
  const localRefs = new Map();
  let segment = [];
  const retain = () => {
    const named = segment.flatMap((group, index) => group.some(row => normalize(row.text).includes(name)) ? [index] : []);
    for (let i = 1; i < named.length; i++) {
      const left = named[i - 1], right = named[i];
      const middle = segment.slice(left + 1, right).flat();
      if (middle.length < 1 || middle.length > 2) continue;
      for (const row of segment.slice(left, right + 1).flat()) {
        if (!selected.has(key(row))) localRefs.set(key(row), structuredClone(row.ref));
        selected.set(key(row), row);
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
  return { items, usedChars, ...(base.partialGroup === true || localRefs.size ? { partialGroup: true } : {}),
    ...(localRefs.size ? { localPassageRefs: [...localRefs.values()] } : {}) };
}

/** Identity review remains optional and model-backed. This opt-in passage
 * path accepts a whole group or unknown, never a second partial selection. */
export async function reviewLocalPassageIdentityGroup(options) {
  const { group, limit, maxChars, select } = options;
  if (!group.items.length || group.items.length > Math.min(limit, 6) || group.usedChars > Math.min(maxChars, 5000)) return empty();
  const reviewed = await reviewAnchorIdentityGroup({ ...options,
    select: page => select({ ...page, evidence: page.evidence.map(item => ({ ...item, required: true })) }) });
  if (!reviewed.items.length) return reviewed;
  if (reviewed.items.length !== group.items.length) {
    throw memoryError('MEMORY_LOOKBACK_IDENTITY', '近邻原文身份复核须保留完整证据组或返回未知');
  }
  return { ...reviewed, ...(group.partialGroup === true ? { partialGroup: true } : {}),
    ...(group.localPassageRefs?.length ? { localPassageRefs: structuredClone(group.localPassageRefs) } : {}) };
}

/** Selection basis stays outside the original source payload. Proximity is
 * not entity identity, event time, or a guarantee of complete history. */
export function appendLocalPassageMemoryPacket(messages, selection) {
  const output = appendNativeAugmentLookbackPacket(messages, selection);
  if (!selection.items.length || !selection.localPassageRefs?.length) return output;
  const packet = output.at(-1), boundary = packet.content.lastIndexOf('\n');
  const note = `以下出处仅因当前公开叙事位置邻近而一并保留，未确认属于问句中的同一对象：${JSON.stringify(selection.localPassageRefs)}。按各条原话区分对象、动作和事件时间，不把邻近当作共指、原档连续或剧情连续；不能确定时保留未知。`;
  output[output.length - 1] = { ...packet, content: `${packet.content.slice(0, boundary)}\n${note}${packet.content.slice(boundary)}` };
  return output;
}
