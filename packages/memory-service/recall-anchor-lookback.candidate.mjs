import { isDeepStrictEqual } from 'node:util';
import { memoryError, scopeKey } from './index.mjs';
import { readCurrentMemorySources } from './current-sources.mjs';

const fields = ['runtimeId', 'workId', 'sessionId', 'branchId'];
const nonempty = value => typeof value === 'string' && value.trim() !== '';
const normalize = value => value.trim().normalize('NFKC').toLowerCase();
const empty = () => ({ items: [], usedChars: 0 });
const eligible = row => row.kind === 'narrative' || row.kind === 'original-utterance';
const validRef = ref => ref && fields.every(key => nonempty(ref[key])) && nonempty(ref.sourceId)
  && Number.isSafeInteger(ref.revision) && ref.revision >= 1;
const contextReferences = refs => {
  if (!Array.isArray(refs) || refs.length > 3) throw memoryError('MEMORY_LOOKBACK_CONTEXT', '上下文出处必须是最多三条的数组');
  const found = new Set();
  for (const ref of refs) {
    if (!validRef(ref)) throw memoryError('MEMORY_LOOKBACK_CONTEXT', '上下文必须有完整范围与准确修订出处');
    const key = JSON.stringify([...fields.map(field => ref[field]), ref.sourceId, ref.revision]);
    if (found.has(key)) throw memoryError('MEMORY_LOOKBACK_CONTEXT', '上下文出处不能重复');
    found.add(key);
  }
  return structuredClone(refs);
};

/** Pure selection over an already verified public native snapshot. This does
 * not read or mutate storage; the host still owns consent and final dispatch. */
export function selectCurrentAnchorNarratives(options) {
  return selectAnchorNarratives(options, 2);
}

/** A single historical quote can support a remembered statement, not a
 * complete timeline. Only explicitly selected callers consume this export. */
export function selectCurrentAnchorEvidence(options) {
  const result = selectAnchorNarratives(options, 1);
  return result.items.length === 1 ? { ...result, partialGroup: true } : result;
}

function selectAnchorNarratives({ scope, mention, refs, rows, limit = 6, maxChars = 5000, contextRefs = [] }, minimum) {
  scopeKey(scope);
  if (!nonempty(mention) || !Array.isArray(refs) || !refs.length || !Array.isArray(rows)) {
    throw memoryError('MEMORY_LOOKBACK_ANCHOR', '锚点回查需要名称、准确出处及当前原文数组');
  }
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50 || !Number.isSafeInteger(maxChars) || maxChars < 1) {
    throw memoryError('MEMORY_BUDGET', '回查条数或字符预算无效');
  }
  for (const ref of refs) {
    if (!validRef(ref)) {
      throw memoryError('MEMORY_LOOKBACK_ANCHOR', '回查定位必须提供带修订的完整出处');
    }
  }
  const context = contextReferences(contextRefs);
  if ([...refs, ...context].some(ref => fields.some(key => ref[key] !== scope[key]))) return empty();
  const name = normalize(mention), localKey = ref => JSON.stringify([ref.sourceId, ref.revision]);
  const matches = rows.filter(row => row.active === true && row.audience === 'public-narrative'
    && fields.every(key => row.ref[key] === scope[key]) && eligible(row) && normalize(row.text).includes(name));
  const found = new Set(matches.map(row => localKey(row.ref)));
  if (refs.some(ref => !found.has(localKey(ref)))) return empty();
  if (context.length && !matches.some(row => row.kind === 'narrative')) return empty();
  const cited = new Set(context.map(localKey));
  const narratives = context.length ? rows.filter(row => row.active === true && row.audience === 'public-narrative' && row.kind === 'narrative'
    && fields.every(key => row.ref[key] === scope[key])) : matches.filter(row => row.kind === 'narrative');
  const currentRefs = new Set(narratives.map(row => localKey(row.ref)));
  if (context.some(ref => !currentRefs.has(localKey(ref)))) return empty();
  const items = narratives.filter(row => normalize(row.text).includes(name) || cited.has(localKey(row.ref)))
    .sort((a, b) => a.order - b.order || a.sourceId.localeCompare(b.sourceId));
  const usedChars = items.reduce((total, row) => total + row.text.length, 0);
  return items.length < minimum || items.length > limit || usedChars > maxChars ? empty() : { items, usedChars };
}

/** A locator proposes a name in a single revision-bound quote. It does not get
 * the history and cannot write a derived fact or grant the permission to read.
 * The trusted host still holds consent and verifies the prepared packet at dispatch. */
export async function recallByAnchorLookback({ service, scope, query, audience, anchors = [], reconcileNative, limit = 6, maxChars = 5000,
  contextRefs = [], overflowReview, identityReview }) {
  // Use the existing scope, budget, recipient and pending-repair contract.
  const ordinary = service.search(scope, { query, audience, limit, maxChars });
  if (!Array.isArray(anchors)) throw memoryError('MEMORY_LOOKBACK_ANCHOR', '回查定位必须为数组');
  const context = contextReferences(contextRefs);
  if (context.length && !anchors.length) throw memoryError('MEMORY_LOOKBACK_CONTEXT', '上下文出处须绑定本次对象锚点');
  if (!anchors.length) return ordinary;

  const candidates = new Map();
  for (const anchor of anchors) {
    const { mention, ref } = anchor ?? {};
    if (!nonempty(mention) || !ref || !fields.every(key => nonempty(ref[key])) || !nonempty(ref.sourceId)
      || !Number.isSafeInteger(ref.revision) || ref.revision < 1) {
      throw memoryError('MEMORY_LOOKBACK_ANCHOR', '回查定位必须提供明确名称及带修订的完整出处');
    }
    const name = normalize(mention);
    const coordinates = fields.map(key => ref[key]);
    candidates.set(JSON.stringify([...coordinates, ref.sourceId, ref.revision, name]), { ref: { ...ref }, name });
  }
  if ([...candidates.values()].some(({ ref }) => fields.some(key => ref[key] !== scope[key]))
    || context.some(ref => fields.some(key => ref[key] !== scope[key]))) return empty();
  if (new Set([...candidates.values()].map(({ name }) => name)).size !== 1) return empty();

  const { name } = candidates.values().next().value;
  const identity = Object.freeze({ ...scope });
  const refs = [...candidates.values()].map(({ ref }) => ref);
  if (overflowReview && (typeof overflowReview.select !== 'function' || typeof overflowReview.assertAdmission !== 'function'))
    throw memoryError('MEMORY_CONTROL_BINDING', '超额回查需要可信宿主的授权检查和模型复核接口');
  const read = () => readCurrentMemorySources({ service, scope: identity, reconcileNative });
  const selectRows = (rows, bounds) => selectCurrentAnchorNarratives({ scope: identity, mention: name, refs, rows, ...bounds, contextRefs: context });
  const finalBudget = { limit, maxChars };
  if (identityReview !== undefined) {
    if (typeof identityReview?.select !== 'function' || typeof identityReview.assertAdmission !== 'function')
      throw memoryError('MEMORY_CONTROL_BINDING', '身份复核需要可信宿主的授权检查和模型回调');
    const { anchorIdentityReviewBudget, reviewAnchorIdentityGroup } = await import('./recall-anchor-identity-review.candidate.mjs');
    await identityReview.assertAdmission();
    const readGroup = async () => selectRows(await read(), anchorIdentityReviewBudget);
    const group = await readGroup();
    return reviewAnchorIdentityGroup({ query, mention: name, refs, contextRefs: context, limit, maxChars,
      group, readGroup, select: identityReview.select, assertAdmission: identityReview.assertAdmission });
  }
  if (overflowReview) await overflowReview.assertAdmission();
  const initial = await read();
  const selected = selectRows(initial, finalBudget);
  if (overflowReview) await overflowReview.assertAdmission();

  if (!selected.items.length) {
    if (!overflowReview) return selected;
    // The native chapter assemblies import the pure selector without this
    // experimental callback. Do not make those entry points load its module.
    const { overflowReviewBudget, reviewAnchoredOverflow } = await import('./recall-overflow-review.candidate.mjs');
    return reviewAnchoredOverflow({ query, mention: name, refs, contextRefs: context, limit, maxChars,
      group: selectRows(initial, overflowReviewBudget), readGroup: async () => selectRows(await read(), overflowReviewBudget),
      select: overflowReview.select, assertAdmission: overflowReview.assertAdmission });
  }
  const prepared = structuredClone(selected);
  return { ...selected,
    // Source-only validation accepts an intact prefix even when a subsequent
    // event was just saved. Verify the whole selection in the native send lease.
    async assertCurrent() {
      if (overflowReview) await overflowReview.assertAdmission();
      if (!isDeepStrictEqual(prepared, selectRows(await read(), finalBudget))) {
        throw memoryError('MEMORY_LOOKBACK_CHANGED', '这组记忆原文已改变，请明确重新准备当前请求');
      }
      if (overflowReview) await overflowReview.assertAdmission();
    },
  };
}
