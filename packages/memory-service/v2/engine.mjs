import { isDeepStrictEqual } from 'node:util';
import { memoryV2Error, memoryV2ScopeKey, memoryV2SourceKey } from './scope.mjs';
import { decideMemoryRecall } from './trigger.mjs';
import { validateRecallBudget, withinRecallDeadline } from './budget.mjs';
import { createMemoryAnchorIndex } from './anchor-index.mjs';
import { selectBudgetedRecall } from './selection.mjs';
import { assertMemoryV2MessageFormat } from './packet.mjs';
import { recallEstimatorIdentity, assertRecallEstimatorIdentity, addedRecallMessageBytes } from './estimator.mjs';

/** The host owns current-source proofs, persistence and the final dispatch lease. */
export function createMemoryRecallEngine({ scope, control, readSnapshot, countTokens,
  createIndex = createMemoryAnchorIndex, clock = () => performance.now(), messageFormat = 'text-append',
  budgetMode = 'accurate', estimator, maxAliasHops = 1, allowContextQuery = false, readBaselineSourceCoverage } = {}) {
  assertMemoryV2MessageFormat(messageFormat);
  if (typeof allowContextQuery !== 'boolean') throw memoryV2Error('MEMORY_V2_ENGINE_BINDING', '主模型情景检索须由宿主明确选择');
  if (readBaselineSourceCoverage !== undefined && typeof readBaselineSourceCoverage !== 'function') {
    throw memoryV2Error('MEMORY_V2_ENGINE_BINDING', 'baseline覆盖须是受信factory绑定的可选读口');
  }
  if (![1, 2].includes(maxAliasHops)) throw memoryV2Error('MEMORY_V2_BUDGET', '明确别称展开只支持原一跳或显式两跳');
  if (!['accurate', 'estimated'].includes(budgetMode)) throw memoryV2Error('MEMORY_V2_BUDGET', '须明确准确或估计预算模式');
  const estimatorIdentity = budgetMode === 'estimated' ? Object.freeze(recallEstimatorIdentity(estimator)) : null;
  const scopeKey = memoryV2ScopeKey(scope), identity = Object.freeze({ ...scope });
  if (!control || ['status', 'filterSources', 'assertCurrent', 'withControlLease'].some(key => typeof control[key] !== 'function')) {
    throw memoryV2Error('MEMORY_V2_ENGINE_BINDING', '缺少绑定范围的两级控制及最终复核');
  }
  const prepared = new WeakMap();
  const api = {
    async prepare({ messages, query, intent, contextQuery, baselineSupport, budget, signal } = {}) {
      if (!Array.isArray(messages)) throw memoryV2Error('MEMORY_V2_PACKET', '原messages必须完整保留');
      if (budget?.budgetMode !== undefined && budget.budgetMode !== budgetMode) {
        throw memoryV2Error('MEMORY_V2_BUDGET', '本轮预算不能改变宿主已绑定的计数模式');
      }
      const bounds = Object.freeze(validateRecallBudget(budgetMode === 'estimated' ? { ...budget, budgetMode } : budget));
      const measurement = budgetMode === 'estimated' ? { budgetMode, estimator: { ...estimatorIdentity } } : null;
      const execution = await withinRecallDeadline({ maxLatencyMs: bounds.maxLatencyMs, signal, clock }, async deadline => {
        const status = await control.status(); deadline.assertRemaining();
        if (memoryV2ScopeKey(status.scope) !== scopeKey) throw memoryV2Error('MEMORY_V2_SCOPE', '控制实例不属于当前工作空间与分支');
        const empty = (state, reason) => ({ status: state, reason, messages, items: [], addedTokens: 0,
          trigger: null, stamp: status.stamp, snapshot: null, ...(measurement ? { addedBytes: 0, measurement } : {}) });
        if (!status.enabled) return empty('disabled', 'memory-disabled');
        const contextual = intent === 'context-search';
        if (contextual && (!allowContextQuery || !contextQuery
          || Object.keys(contextQuery).sort().join(',') !== 'purpose,query'
          || ['query', 'purpose'].some(key => typeof contextQuery[key] !== 'string' || !contextQuery[key].trim()))) {
          throw memoryV2Error('MEMORY_V2_CONTEXT_QUERY', '须由明确选入的原宿主准入本轮模型query/purpose，不接收身份或来源参数');
        }
        if (!contextual && contextQuery !== undefined) throw memoryV2Error('MEMORY_V2_CONTEXT_QUERY', '模型检索词只用于明确的context-search路径');
        const retrievalQuery = contextual ? contextQuery.query : query;
        const trigger = decideMemoryRecall({ query, intent, baselineSupport });
        if (!trigger.recall) return empty('skipped', trigger.reason);
        if (typeof readSnapshot !== 'function' || typeof (budgetMode === 'estimated' ? estimator : countTokens) !== 'function' || typeof createIndex !== 'function') {
          throw memoryV2Error('MEMORY_V2_ENGINE_BINDING', '启用召回需要可信当前来源、本地tokenizer及索引');
        }
        const snapshot = await readSnapshot({ scope: identity, signal: deadline.signal }); deadline.assertRemaining();
        if (!snapshot || typeof snapshot.assertCurrent !== 'function') {
          throw memoryV2Error('MEMORY_V2_ENGINE_BINDING', '原生快照必须提供最终来源复核');
        }
        const sources = control.filterSources(snapshot.items, status);
        if (!sources.length) {
          await snapshot.assertCurrent({ signal: deadline.signal }); deadline.assertRemaining();
          await control.assertCurrent(status.stamp); deadline.assertRemaining();
          return { ...empty('skipped', 'no-eligible-sources'), trigger: trigger.trigger };
        }
        const speakerDirectory = snapshot.speakerDirectory;
        // A model-generated retrieval phrase is not the player's own speech.
        const queryRoles = contextual ? undefined : snapshot.queryRoles;
        const queryRolesSnapshot = queryRoles === undefined ? undefined : structuredClone(queryRoles);
        const index = createIndex({ scope: identity, sources, ...(maxAliasHops === 2 ? { maxAliasHops } : {}),
          ...(queryRolesSnapshot === undefined ? {} : { queryRoles: structuredClone(queryRolesSnapshot) }),
          ...(speakerDirectory === undefined ? {} : { speakerDirectory,
            originalSpeakerKeys: snapshot.items.map(row => row.speaker) }) }); deadline.assertRemaining();
        // Retrieve the candidate window before the selector applies final item/content budgets.
        const lookup = index.lookup({ query: retrievalQuery, limit: Math.min(bounds.maxCandidates, 50), maxCandidates: bounds.maxCandidates });
        deadline.assertRemaining();
        let baselineCoverage, groups = lookup.groups;
        if (readBaselineSourceCoverage) {
          const coverage = await readBaselineSourceCoverage({ scope: identity, messages, snapshot, signal: deadline.signal });
          deadline.assertRemaining();
          if (!coverage || Object.keys(coverage).sort().join(',') !== 'assertCurrent,coveredRefs'
            || !Array.isArray(coverage.coveredRefs) || typeof coverage.assertCurrent !== 'function') {
            throw memoryV2Error('MEMORY_V2_BASELINE_COVERAGE', '覆盖须恰为准确ref名单及最终同步current证明');
          }
          const current = new Map(sources.map(item => [memoryV2SourceKey(item.ref), item]));
          const covered = new Set(), coveredSources = [];
          for (const ref of coverage.coveredRefs) {
            const key = memoryV2SourceKey(ref), source = current.get(key);
            if (Object.keys(ref).sort().join(',') !== 'branchId,revision,runtimeId,sessionId,sourceId,workId,workspaceId'
              || covered.has(key) || !source || !isDeepStrictEqual(ref, source.ref)) {
              throw memoryV2Error('MEMORY_V2_BASELINE_COVERAGE', '覆盖ref须唯一且准确对应同snapshot完整来源修订');
            }
            covered.add(key); coveredSources.push(structuredClone(source));
          }
          // Construct relations first. Even supplement envelopes are only skipped as a whole.
          groups = lookup.groups.filter(group => !group.items.length
            || !group.items.every(item => covered.has(memoryV2SourceKey(item.ref))));
          baselineCoverage = { coverage, assertCurrent: coverage.assertCurrent,
            coveredRefs: structuredClone(coverage.coveredRefs), coveredSources };
          deadline.assertRemaining();
        }
        const selection = await selectBudgetedRecall({ scope: identity, messages, groups,
          budget: bounds, countTokens, estimateTokens: estimator, boundEstimatorIdentity: estimatorIdentity,
          messageFormat, ...deadline });
        await snapshot.assertCurrent({ signal: deadline.signal }); deadline.assertRemaining();
        await control.assertCurrent(status.stamp); deadline.assertRemaining();
        return { ...selection, status: selection.items.length ? 'prepared' : 'skipped',
          reason: selection.items.length ? 'anchor-evidence' : lookup.groups.length && !groups.length ? 'baseline-source-covered'
            : groups.length || lookup.omittedGroups > 0 && lookup.matchedCount > 0 && lookup.truncated === true
              ? 'recall-budget-exhausted' : lookup.reason ?? 'no-anchor-match',
          trigger: trigger.trigger, stamp: status.stamp, snapshot, baselineCoverage,
          queryRolesSnapshot: selection.items.some(item => item.matches?.some(match => match.kind === 'role-speech-act-key' || match.kind === 'role-lexical-filter' || match.kind === 'role-self-described-speech-language' || match.kind === 'role-name-structure-language'))
            ? queryRolesSnapshot : undefined,
          retrieval: { recordCount: lookup.recordCount, matchedCount: lookup.matchedCount,
            candidateCount: lookup.candidateCount, truncated: lookup.truncated, completeTimeline: false } };
      });
      if (execution.status === 'deadline') return Object.freeze({ status: 'deadline', reason: 'latency-budget',
        scope: { ...identity }, messages, items: [], addedTokens: 0, elapsedMs: execution.elapsedMs, budget: bounds,
        trigger: null, realModelRequests: 0, ...(measurement ? { addedBytes: 0, measurement } : {}) });
      const { snapshot, stamp, queryRolesSnapshot, baselineCoverage, ...visible } = execution.value;
      const result = Object.freeze({ ...visible, scope: { ...identity }, elapsedMs: execution.elapsedMs, budget: bounds,
        realModelRequests: 0, tokenMeaning: budgetMode === 'estimated'
          ? 'estimated full-message differential; UTF8 content hard limit; not accurate or SDK billed tokens'
          : 'local full-message differential; actual SDK cost recorded after dispatch' });
      prepared.set(result, { stamp, snapshot, queryRolesSnapshot, baselineCoverage, messages: structuredClone(result.messages), activeElapsedMs: result.elapsedMs,
        budget: { ...bounds }, originalMessages: [...messages], lastValidation: null });
      return result;
    },
    withControlLease(task) { return control.withControlLease(task); },
    requiresValidatedDispatch(result) { return Boolean(prepared.get(result)?.baselineCoverage); },
    /** The original host's synchronous source proof and this proof protect different objects. */
    assertBaselineCoverageCurrent(result, { assertRemaining = () => {} } = {}) {
      const witness = prepared.get(result);
      if (!witness) throw memoryV2Error('MEMORY_V2_PREPARED', '覆盖复核须属于当前引擎准备结果');
      const bound = witness.baselineCoverage;
      if (!bound) return;
      const assertUnchanged = () => {
        if (bound.coverage.assertCurrent !== bound.assertCurrent
          || !isDeepStrictEqual(bound.coverage.coveredRefs, bound.coveredRefs)
          || !isDeepStrictEqual(result.messages, witness.messages)) {
          throw memoryV2Error('MEMORY_V2_BASELINE_COVERAGE_CHANGED', '当笔覆盖证明、名单或完整请求在准备后改变');
        }
        // Rebuild per check: preserve find's first row and stop before unneeded tails.
        const firstRows = new Map();
        let cursor = 0;
        for (const source of bound.coveredSources) {
          const key = memoryV2SourceKey(source.ref);
          while (!firstRows.has(key) && cursor < witness.snapshot.items.length) {
            const item = witness.snapshot.items[cursor++];
            const itemKey = memoryV2SourceKey(item.ref);
            if (!firstRows.has(itemKey)) firstRows.set(itemKey, item);
          }
          if (!isDeepStrictEqual(firstRows.get(key), source)) {
            throw memoryV2Error('MEMORY_V2_BASELINE_COVERAGE_CHANGED', '覆盖来源原文或资格在准备后改变');
          }
        }
      };
      assertRemaining(); assertUnchanged();
      const value = bound.assertCurrent.call(bound.coverage);
      if (value?.then) {
        void Promise.resolve(value).catch(() => {});
        throw memoryV2Error('MEMORY_V2_NATIVE_PROOF', 'baseline覆盖必须是原宿主同步证明');
      }
      assertRemaining(); assertUnchanged(); assertRemaining();
    },
    readValidation(result) {
      const witness = prepared.get(result);
      if (!witness) throw memoryV2Error('MEMORY_V2_PREPARED', '验证账不属于本引擎');
      return witness.lastValidation && { ...witness.lastValidation };
    },
    /** Optional synchronous final check, after the host's native source proof succeeds. */
    assertQueryRolesCurrent(result, { assertRemaining = () => {} } = {}) {
      const witness = prepared.get(result);
      if (!witness) throw memoryV2Error('MEMORY_V2_PREPARED', '查询角色复核须属于本引擎准备结果');
      if (witness.queryRolesSnapshot === undefined) return;
      assertRemaining();
      if (!isDeepStrictEqual(witness.queryRolesSnapshot, witness.snapshot.queryRoles)) {
        throw memoryV2Error('MEMORY_V2_QUERY_ROLES_CHANGED', '本轮查询角色在准备后改变，不能使用旧原话包');
      }
      assertRemaining();
    },
    /** Dispatch passes the workspace lease before acquiring the native short lease. */
    async assertCurrent(result, { controlLease, signal, assertRemaining = () => {} } = {}) {
      const witness = prepared.get(result);
      if (!witness) throw memoryV2Error('MEMORY_V2_PREPARED', '准备结果不属于当前引擎或已超时');
      if (witness.budget.budgetMode === 'estimated' && result.items.length) {
        assertRecallEstimatorIdentity(estimator, estimatorIdentity);
      }
      if (!isDeepStrictEqual(result.messages, witness.messages)) {
        throw memoryV2Error('MEMORY_V2_PREPARED', '完整原请求或记忆块在准备后被改写');
      }
      if (witness.budget.budgetMode === 'estimated'
        && addedRecallMessageBytes(witness.originalMessages, result.messages) > witness.budget.maxAddedBytes) {
        throw memoryV2Error('MEMORY_V2_PREPARED', '最终新增消息正文超出原硬字节预算');
      }
      signal?.throwIfAborted(); assertRemaining();
      await control.assertCurrent(witness.stamp, { controlLease });
      signal?.throwIfAborted(); assertRemaining();
      if (witness.snapshot && (result.items.length || witness.baselineCoverage)) await witness.snapshot.assertCurrent({ signal });
      signal?.throwIfAborted(); assertRemaining();
      await control.assertCurrent(witness.stamp, { controlLease });
      signal?.throwIfAborted(); assertRemaining();
      if (!isDeepStrictEqual(result.messages, witness.messages)) throw memoryV2Error('MEMORY_V2_PREPARED', '复核期间请求被改写');
      if (witness.budget.budgetMode === 'estimated' && result.items.length) {
        assertRecallEstimatorIdentity(estimator, estimatorIdentity);
      }
    },
    /** Only the port's synchronous final checks/start run inside this remaining budget. */
    async withValidatedDispatch(result, { controlLease, signal } = {}, start) {
      const witness = prepared.get(result);
      if (!witness || typeof start !== 'function') throw memoryV2Error('MEMORY_V2_PREPARED', '最终预算需要本引擎准备结果和同步发送入口');
      const remaining = witness.budget.maxLatencyMs - witness.activeElapsedMs;
      if (remaining <= 0) return witness.lastValidation = { status: 'deadline', elapsedMs: 0, totalElapsedMs: witness.activeElapsedMs };
      let started = false, startedValue;
      const validationStart = clock();
      try {
        const execution = await withinRecallDeadline({ maxLatencyMs: remaining, signal, clock }, async deadline => {
          await api.assertCurrent(result, { controlLease, ...deadline });
          deadline.assertRemaining();
          startedValue = start(deadline.assertRemaining);
          started = true;
          return startedValue;
        });
        witness.activeElapsedMs += execution.elapsedMs;
        witness.lastValidation = { status: started ? 'completed' : execution.status,
          elapsedMs: execution.elapsedMs, totalElapsedMs: witness.activeElapsedMs };
        // Once synchronous start occurred, elapsed recording cannot turn it into a skipped request.
        return { ...execution, ...(started ? { status: 'completed', value: startedValue } : {}),
          totalElapsedMs: witness.activeElapsedMs };
      } catch (error) {
        const elapsedMs = Math.max(0, clock() - validationStart);
        witness.activeElapsedMs += elapsedMs;
        witness.lastValidation = { status: signal?.aborted ? 'cancelled' : 'failed', elapsedMs,
          totalElapsedMs: witness.activeElapsedMs };
        throw error;
      }
    },
  };
  return Object.freeze(api);
}
