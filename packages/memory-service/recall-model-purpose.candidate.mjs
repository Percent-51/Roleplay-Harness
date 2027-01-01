import { isDeepStrictEqual } from 'node:util';
import { memoryError } from './index.mjs';
import { readCurrentMemorySources } from './current-sources.mjs';
import { writtenPurposeNavigation, selectCurrentWrittenPurposeGroup } from './recall-description-lookback.candidate.mjs';

const empty = () => ({ items: [], usedChars: 0 });

export function assertModelPurposeChoice(navigation, choice) {
  if (!choice || Object.keys(choice).join(',') !== 'candidateId' ||
    (choice.candidateId !== null && (!Number.isSafeInteger(choice.candidateId) ||
      !navigation.candidates.some(row => row.id === choice.candidateId)))) {
    throw memoryError('MEMORY_MODEL_LOCATOR_RESULT', '模型定位必须选择本次已有候选或明确返回未知');
  }
}

/** Reuse the same rule on a host's already verified public-source snapshot.
 * This selector neither reads the archive nor grants eligibility. */
export function selectModelPurposeLookback({ scope, query, navigation, choice, rows, limit = 6, maxChars = 5000 }) {
  assertModelPurposeChoice(navigation, choice);
  const current = writtenPurposeNavigation({ scope, query, readRows: () => rows, limit, maxChars });
  if (!isDeepStrictEqual(navigation, current)) {
    throw memoryError('MEMORY_LOOKBACK_CHANGED', '模型等待期间的原档候选已改变，请重新准备');
  }
  if (choice.candidateId === null) return null;
  const candidate = navigation.candidates.find(row => row.id === choice.candidateId);
  return selectCurrentWrittenPurposeGroup({ scope, purpose: candidate.purpose, readRows: () => rows, limit, maxChars });
}

/** locate is supplied by the authorized host's existing model connection.
 * The host owns its model budget, source permission, cancel and final send lease.
 * Model output is a candidate index, never a source or a world-state assertion. */
export async function recallByModelPurpose({ service, scope, query, audience, reconcileNative, locate,
  limit = 6, maxChars = 5000 }) {
  const ordinary = service.search(scope, { query, audience, limit, maxChars });
  const identity = Object.freeze({ ...scope });
  const navigate = rows => writtenPurposeNavigation({ scope: identity, query, readRows: () => rows, limit, maxChars });
  // The parser does not read records for an ordinary, non-purpose question.
  if (navigate([]) === null) return ordinary;
  const current = () => readCurrentMemorySources({ service, scope: identity, reconcileNative });
  const navigation = navigate(await current());
  if (!navigation.candidates.length) return empty();
  if (typeof locate !== 'function') throw memoryError('MEMORY_MODEL_LOCATOR', '已选模型定位，但缺少当前获准的模型调用接头');
  const choice = await locate(structuredClone(navigation));
  assertModelPurposeChoice(navigation, choice);
  const select = async () => selectModelPurposeLookback({ scope: identity, query, navigation, choice,
    rows: await current(), limit, maxChars });
  const selected = await select();
  if (!selected) return empty();
  const witness = structuredClone(selected);
  return { items: selected.items, usedChars: selected.usedChars, async assertCurrent() {
    if (!isDeepStrictEqual(witness, await select())) {
      throw memoryError('MEMORY_LOOKBACK_CHANGED', '原文回查已改变，请重新准备当前请求');
    }
  } };
}
