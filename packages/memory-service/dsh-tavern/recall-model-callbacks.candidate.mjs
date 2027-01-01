import { isDeepStrictEqual } from 'node:util';
import { memoryError, scopeKey } from '../index.mjs';
import { createModelQueryRecallRoutes } from '../model-query-recall.candidate.mjs';
import { createOverflowEvidenceSelector } from '../recall-overflow-review.candidate.mjs';

const invalid = () => memoryError('MEMORY_CONTROL_BINDING', 'DSH检索模型回调需要本轮原preparation与受管任务接头');
function assertContext(context, scope) {
  if (!context || typeof context !== 'object' || !context.memoryPreparation || !context.session
    || !Number.isSafeInteger(context.turn) || context.turn < 1
    || typeof context.assertPreparation !== 'function' || typeof context.assertSourcesFromRows !== 'function') throw invalid();
  scopeKey(context.scope);
  if (context.scope.runtimeId !== 'dsh-tavern' || !isDeepStrictEqual(scope, context.scope)) throw invalid();
}

/** Explicit opt-in adapter, not a task authority. The native owner maps each
 * operation to its approved route and retains usage, origin and dispatch gates.
 * Per-invocation closures preserve the original context under concurrency. */
export function createDshRecallModelCallbacks({ getMemoryService, callMemoryTask,
  queryMaxOutputTokens = 4096, overflowMaxTokens = 4096 }) {
  if (typeof getMemoryService !== 'function' || typeof callMemoryTask !== 'function') throw invalid();
  for (const value of [queryMaxOutputTokens, overflowMaxTokens])
    if (!Number.isSafeInteger(value) || value < 1) throw memoryError('MEMORY_BUDGET', 'DSH检索任务输出预算须为正安全整数');
  return Object.freeze({
    async readMemoryRecallRoutes(scope, input, guard, context) {
      assertContext(context, scope);
      if (typeof guard !== 'function') throw invalid();
      await guard();
      const routes = createModelQueryRecallRoutes({ service: getMemoryService(context),
        maxOutputTokens: queryMaxOutputTokens, restrictSearchToSnapshot: true,
        callModel: options => callMemoryTask({ operation: 'query-rewrite', context, input: options }) });
      return routes(scope, input, guard);
    },
    async selectMemoryOverflowEvidence(page, context) {
      assertContext(context, context?.scope);
      await context.assertPreparation();
      const select = createOverflowEvidenceSelector({ maxTokens: overflowMaxTokens,
        callModel: async input => {
          const text = await callMemoryTask({ operation: 'overflow-evidence', context, input });
          await context.assertPreparation();
          return text;
        } });
      return select(page);
    },
  });
}
