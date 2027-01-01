import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { memoryV2Error, memoryV2ScopeKey } from './scope.mjs';
import { createMemoryV2Transparency } from './transparency.mjs';

const synchronous = (check, label) => {
  const value = check();
  if (value?.then) { void Promise.resolve(value).catch(() => {});
    throw memoryV2Error('MEMORY_V2_NATIVE_PROOF', `${label}必须是原宿主同步证明`); }
};
const requestSnapshot = request => {
  const { signal, ...data } = request;
  return { data: structuredClone(data), signal };
};

/** A host-private, one-use consumer. Page commands never specify source or request authority. */
export function createMemoryV2NativePort({ scope, engine, withDispatchLease, assertLive, assertSourceProof, start,
  observeActiveAdmissionOutcomes = false } = {}) {
  const key = memoryV2ScopeKey(scope);
  if (typeof observeActiveAdmissionOutcomes !== 'boolean') {
    throw memoryV2Error('MEMORY_V2_NATIVE_BINDING', '准入观察选项必须是明确boolean');
  }
  if (!engine || ['prepare', 'assertCurrent', 'withControlLease', 'withValidatedDispatch', 'readValidation'].some(method => typeof engine[method] !== 'function')
    || [withDispatchLease, assertLive, start].some(fn => typeof fn !== 'function')) {
    throw memoryV2Error('MEMORY_V2_NATIVE_BINDING', '需要原宿主引擎、保存短队列、同步活体证明及原发送函数');
  }
  const runs = new Map(), panel = createMemoryV2Transparency({ scope });
  return Object.freeze({
    async prepare({ request, query, intent, contextQuery, baselineSupport, budget, signal } = {}) {
      if (!request || Array.isArray(request) || typeof request !== 'object' || !Array.isArray(request.messages)) {
        throw memoryV2Error('MEMORY_V2_NATIVE_REQUEST', '需要完整原模型请求');
      }
      signal = signal && request.signal && signal !== request.signal ? AbortSignal.any([request.signal, signal])
        : signal ?? request.signal;
      signal?.throwIfAborted(); synchronous(assertLive, '活体');
      const original = requestSnapshot(request);
      const prepared = await engine.prepare({ messages: request.messages, query, intent, contextQuery, baselineSupport, budget, signal });
      if (memoryV2ScopeKey(prepared.scope) !== key || !isDeepStrictEqual(requestSnapshot(request), original)) {
        throw memoryV2Error('MEMORY_V2_NATIVE_REQUEST', '准备期间完整原模型请求或范围已改变');
      }
      signal?.throwIfAborted(); synchronous(assertLive, '活体');
      const outgoing = prepared.messages === request.messages ? request : { ...request, messages: prepared.messages };
      const validateCoverage = typeof engine.requiresValidatedDispatch === 'function' && engine.requiresValidatedDispatch(prepared);
      const observeAdmissionOutcome = observeActiveAdmissionOutcomes && prepared.status !== 'deadline'
        && prepared.items.length === 0 && prepared.trigger != null;
      const token = randomUUID();
      const panelBudget = { addedTokens: prepared.addedTokens, maxAddedTokens: prepared.budget.maxAddedTokens,
        elapsedMs: prepared.elapsedMs, maxLatencyMs: prepared.budget.maxLatencyMs,
        ...(prepared.measurement ? { ...structuredClone(prepared.measurement), addedBytes: prepared.addedBytes,
          maxAddedBytes: prepared.budget.maxAddedBytes } : {}) };
      if (prepared.items.length) panel.prepare({ turnId: token, items: prepared.items, trigger: prepared.trigger,
        budget: panelBudget, ...(prepared.recallCoverage ? { recallCoverage: prepared.recallCoverage } : {}) });
      else panel.skip({ turnId: token, reason: prepared.reason, trigger: prepared.trigger, validateBeforeStart: validateCoverage,
        observeAdmissionOutcome,
        ...(prepared.measurement || validateCoverage || prepared.trigger != null ? { budget: panelBudget } : {}) });
      runs.set(token, { prepared, outgoing, snapshot: requestSnapshot(outgoing),
        originalRequest: request, originalSnapshot: original, signal, validateCoverage, observeAdmissionOutcome });
      return { token, status: prepared.status, reason: prepared.reason, scope: { ...scope },
        items: structuredClone(prepared.items), trigger: structuredClone(prepared.trigger),
        addedTokens: prepared.addedTokens, elapsedMs: prepared.elapsedMs, budget: { ...prepared.budget },
        ...(prepared.recallCoverage ? { recallCoverage: structuredClone(prepared.recallCoverage) } : {}),
        ...(prepared.measurement ? { addedBytes: prepared.addedBytes, measurement: structuredClone(prepared.measurement) } : {}) };
    },
    async dispatch(token) {
      const run = runs.get(token);
      if (!run) throw memoryV2Error('MEMORY_V2_NATIVE_RUN', '准备结果不属于本范围或已消费');
      // Admission itself can fail before either lease invokes its callback.
      // Consume once before admission, and record that failure outside the callbacks.
      runs.delete(token);
      try {
        const pending = await engine.withControlLease(controlLease => withDispatchLease(async () => {
        run.signal?.throwIfAborted();
        const finalStart = (request, used, assertRemaining = () => {}, validateCoverage = false) => {
          if (!isDeepStrictEqual(requestSnapshot(run.originalRequest), run.originalSnapshot)
            || !isDeepStrictEqual(requestSnapshot(run.outgoing), run.snapshot)) {
            throw memoryV2Error('MEMORY_V2_NATIVE_REQUEST', '原请求在发送前被改写');
          }
          synchronous(assertLive, '活体'); run.signal?.throwIfAborted();
          if (used || validateCoverage) {
            if (typeof assertSourceProof !== 'function') throw memoryV2Error('MEMORY_V2_NATIVE_PROOF', '召回缺原生同步来源证明');
            synchronous(() => assertSourceProof(run.prepared), '来源');
            run.signal?.throwIfAborted();
            if (typeof engine.assertQueryRolesCurrent === 'function') {
              synchronous(() => engine.assertQueryRolesCurrent(run.prepared, { assertRemaining }), '查询角色');
            }
            if (validateCoverage) synchronous(() => engine.assertBaselineCoverageCurrent(run.prepared, { assertRemaining }), 'baseline覆盖');
          }
          if (validateCoverage && (!isDeepStrictEqual(requestSnapshot(run.originalRequest), run.originalSnapshot)
            || !isDeepStrictEqual(requestSnapshot(run.outgoing), run.snapshot))) {
            throw memoryV2Error('MEMORY_V2_NATIVE_REQUEST', '覆盖最终证明期间完整原请求被改写');
          }
          assertRemaining();
          run.startAttempted = true;
          const response = start(request);
          if (used) panel.dispatch(token);
          return { response, used,
          recordCompletion: ({ status, sdkUsage } = {}) => used
            ? panel.finish({ turnId: token, status, sdkUsage }) : panel.read(token).turn };
        };
        if (run.prepared.items.length || run.validateCoverage) {
          const validation = await engine.withValidatedDispatch(run.prepared, { controlLease, signal: run.signal },
            assertRemaining => finalStart(run.outgoing, run.prepared.items.length > 0, assertRemaining, run.validateCoverage));
          panel.recordValidation({ turnId: token, preparedElapsedMs: run.prepared.elapsedMs,
            validationElapsedMs: validation.elapsedMs, totalElapsedMs: validation.totalElapsedMs,
            skipped: validation.status === 'deadline' });
          run.validationRecorded = true;
          if (validation.status === 'completed') return validation.value;
          return finalStart(run.originalRequest, false);
        }
        if (run.prepared.status !== 'deadline') await engine.assertCurrent(run.prepared, { controlLease, signal: run.signal });
        return finalStart(run.originalRequest, false);
        }));
        return pending; // Do not assimilate response/model latency into the short queue.
      } catch (error) {
        try {
          if ((run.prepared.items.length || run.validateCoverage) && !run.validationRecorded) {
            const validation = engine.readValidation(run.prepared);
            if (validation) panel.recordValidation({ turnId: token, preparedElapsedMs: run.prepared.elapsedMs,
              validationElapsedMs: validation.elapsedMs, totalElapsedMs: validation.totalElapsedMs });
          }
        } catch (diagnosticError) { try { error.memoryValidationDiagnosticError = diagnosticError; } catch {} }
        try {
          const observeAdmissionFailure = run.observeAdmissionOutcome && !run.startAttempted;
          if ((run.prepared.items.length || run.validateCoverage || observeAdmissionFailure)
            && ['prepared', 'dispatched', ...(run.validateCoverage || observeAdmissionFailure ? ['skipped'] : [])].includes(panel.read(token).turn.status)) panel.finish({ turnId: token,
            status: run.signal?.aborted ? 'cancelled' : 'failed' });
        } catch (diagnosticError) { try { error.memoryTerminalDiagnosticError = diagnosticError; } catch {} }
        throw error;
      }
    },
    release(token) {
      const run = runs.get(token);
      if (run && (run.prepared.items.length || run.validateCoverage || run.observeAdmissionOutcome)) panel.finish({ turnId: token, status: 'cancelled' });
      return { released: runs.delete(token) };
    },
    readTransparency() { return panel.read(); },
  });
}
