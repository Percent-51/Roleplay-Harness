import { isDeepStrictEqual } from 'node:util';
import { createMemoryRecallEngine } from '../../memory-service/v2/engine.mjs';
import { createMemoryV2NativePort } from '../../memory-service/v2/native-port.mjs';
import { validateRecallBudget, withinRecallDeadline } from '../../memory-service/v2/budget.mjs';
import { createLocalRecallEstimator } from '../../memory-service/v2/estimator.mjs';
import { memoryV2Error, memoryV2ScopeKey } from '../../memory-service/v2/scope.mjs';

const fail = (code, message) => { throw memoryV2Error(code, message); };
const synchronous = (fn, label, ...args) => {
  if (typeof fn !== 'function') fail('COOPERATIVE_MEMORY_BINDING', `${label}需要宿主私有同步入口`);
  const result = fn(...args);
  if (result?.then) {
    void Promise.resolve(result).catch(() => {});
    fail('COOPERATIVE_MEMORY_BINDING', `${label}不能在最终发送证明中异步等待`);
  }
  return result;
};
const snapshotOptions = options => {
  const { signal, ...data } = options;
  return { signal, data: structuredClone(data) };
};
const text = value => typeof value === 'string' && value.trim().length > 0;
const promptSDK = messages => messages.map(message => {
  if (!message || typeof message !== 'object' || Array.isArray(message))
    fail('COOPERATIVE_MEMORY_SERIALIZER', '原SDK封装须为完整消息对象数组');
  const { id, ...prompt } = message;
  return prompt;
});

/** Optional host-private final-start consumer; it grants no authority from public packet fields. */
export function createCooperativeMemoryDispatch({ readAuthority, maxAliasHops = 1 } = {}) {
  if (![1, 2].includes(maxAliasHops)) fail('COOPERATIVE_MEMORY_BINDING', '可信别称展开只支持原一跳或显式两跳');
  if (typeof readAuthority !== 'function') fail('COOPERATIVE_MEMORY_BINDING', '需要原runtime私有岗位carrier读取口');
  return Object.freeze({
    async begin({ packet, rows, connection, messagesFor, streamOptions, usageObservation,
      target, serializer, readTarget, memoryTransport } = {}) {
      const beginStart = performance.now();
      const authority = synchronous(readAuthority, '岗位carrier', packet);
      // No hook/old usage, actor, host and work-program paths have their original stream entry.
      if (authority === undefined || authority?.receiver?.role !== 'narrate') return undefined;
      const assertAuthority = () => synchronous(authority.assertAuthority, '原岗位权限');
      assertAuthority();
      const scope = structuredClone(authority.scope), scopeKey = memoryV2ScopeKey(scope);
      if (typeof authority.control?.status !== 'function') fail('COOPERATIVE_MEMORY_BINDING', '需要原范围控制实例');
      const readPreparationCost = () => {
        const preparationCostMs = authority.getPreparationCostMs === undefined ? 0
        : synchronous(() => {
          if (typeof authority.getPreparationCostMs !== 'function') fail('COOPERATIVE_MEMORY_BINDING', '准备成本需要原carrier同步getter');
          return authority.getPreparationCostMs();
        }, '已捕获准备成本');
      if (!Number.isFinite(preparationCostMs) || preparationCostMs < 0)
        fail('COOPERATIVE_MEMORY_BINDING', '准备成本须为本request已发生的有限非负毫秒');
        return preparationCostMs;
      };
      const publish = result => {
        if (authority.observeNativePort !== undefined) synchronous(() => {
          if (typeof authority.observeNativePort !== 'function') fail('COOPERATIVE_MEMORY_BINDING', '原factory透明读口无效');
          return authority.observeNativePort(result);
        }, '原factory累计透明读口');
        return result;
      };
      const preflightStart = beginStart;
      const limit = authority.budget?.maxLatencyMs;
      const preflight = await withinRecallDeadline({ maxLatencyMs: Number.isFinite(limit) && limit > 0 ? limit : 250,
        signal: packet?.signal }, () => authority.control.status());
      if (preflight.status === 'deadline') {
        // Same-stack final proof and baseline start: returning undefined would insert the caller's await gap.
        const preparationCostMs = readPreparationCost();
        assertAuthority(); synchronous(authority.assertLive, '原实例活体'); packet?.signal?.throwIfAborted();
        const proofElapsedMs = performance.now() - beginStart + preparationCostMs;
        const stream = usageObservation === undefined ? connection.stream(streamOptions)
          : connection.stream(streamOptions, usageObservation);
        const dispatchBudget = Object.freeze({ maxLatencyMs: Number.isFinite(limit) && limit > 0 ? limit : 250,
          preparationCostMs, preflightElapsedMs: proofElapsedMs - preparationCostMs,
          proofElapsedMs, totalElapsedMs: performance.now() - beginStart + preparationCostMs,
          status: 'skipped', deadline: true });
        return publish(Object.freeze({ stream, used: false, recordCompletion() {},
          readTransparency: () => ({ format: 'memory-v2-transparency@1', scope: { ...scope }, turn: null,
            dispatchBudget: { ...dispatchBudget } }) }));
      }
      const status = preflight.value;
      assertAuthority();
      if (memoryV2ScopeKey(status.scope) !== scopeKey) fail('COOPERATIVE_MEMORY_BINDING', '控制实例范围不同');
      // Off must not instantiate an estimator, read sources, create an index or change old prerequisites.
      if (!status.enabled) return undefined;
      const preparationCostMs = readPreparationCost();
      if (memoryTransport !== undefined) {
        const transport = synchronous(memoryTransport, '同笔prepared transport');
        target = transport?.memoryTarget;
        serializer = transport?.memorySerializer;
        readTarget = transport?.readMemoryTarget;
      }
      if (!Array.isArray(rows) || !rows.length || !streamOptions || typeof connection?.stream !== 'function'
        || typeof messagesFor !== 'function' || typeof authority.readSnapshot !== 'function'
        || typeof authority.withDispatchLease !== 'function')
        fail('COOPERATIVE_MEMORY_BINDING', '启用路径需要完整原rows、SDK消息、实际连接、来源与保存短lease');
      if (!['provider', 'model', 'api'].every(key => text(target?.[key]))
        || !text(serializer?.name) || !text(serializer?.version))
        fail('COOPERATIVE_MEMORY_IDENTITY', '须明确实际provider/model/api与SDK serializer名称和版本');
      const identity = Object.freeze({ ...structuredClone(target), serializer: serializer.name,
        serializerVersion: serializer.version });
      const assertTarget = () => {
        const actual = synchronous(readTarget, '实际SDK/模型身份');
        if (!actual || ['provider', 'model', 'api', 'serializer', 'serializerVersion'].some(key => actual[key] !== identity[key]) || connection.metadata?.provider !== identity.provider
          || connection.metadata?.model !== identity.model
          || (connection.metadata.api !== undefined && connection.metadata.api !== identity.api)
          || serializer.name !== identity.serializer || serializer.version !== identity.serializerVersion)
          fail('COOPERATIVE_MEMORY_IDENTITY', '准备后实际连接或SDK serializer身份改变');
      };
      const bounds = validateRecallBudget({ ...authority.budget, budgetMode: 'estimated' });
      const preflightElapsedMs = performance.now() - beginStart;
      const originalOptions = snapshotOptions(streamOptions);
      const assertBaseline = () => {
        assertAuthority(); synchronous(authority.assertLive, '原实例活体'); assertTarget();
        if (!isDeepStrictEqual(snapshotOptions(streamOptions), originalOptions))
          fail('COOPERATIVE_MEMORY_REQUEST', '准备后完整原SDK请求已改变');
        packet?.signal?.throwIfAborted();
      };
      let retired = false, attemptDeadline, port, dispatchResult, completion, started, startError;
      // Role proof performed after begin is already in this wall clock; show its cumulative getter, do not charge it twice.
      const elapsed = () => performance.now() - beginStart + preparationCostMs;
      const remaining = bounds.maxLatencyMs - elapsed();
      const assertAttempt = () => {
        if (retired) fail('MEMORY_V2_DEADLINE', '本轮记忆已退休，迟到任务不能发送');
        attemptDeadline.assertRemaining();
      };
      const startOnce = (options, used) => {
        if (started) fail('COOPERATIVE_MEMORY_REQUEST', '同request不能二次发送');
        // Set the one-start latch before invoking the original stream, including a throwing start.
        started = { used, stream: undefined, proofElapsedMs: elapsed() };
        try {
          started.stream = usageObservation === undefined ? connection.stream(options)
            : connection.stream(options, usageObservation);
          return started.stream;
        } catch (error) { startError = error; throw error; }
      };
      const execution = remaining <= 0 ? { status: 'deadline' }
        : await withinRecallDeadline({ maxLatencyMs: remaining, signal: packet?.signal }, async deadline => {
          attemptDeadline = deadline;
          let selectedSDK;
          const finalOptionsFor = new WeakMap();
          const assertLive = () => {
            assertBaseline();
            if (selectedSDK && !isDeepStrictEqual(selectedSDK.messages, selectedSDK.snapshot))
              fail('COOPERATIVE_MEMORY_REQUEST', '最终SDK消息不是已预算的完整封装');
            assertAttempt();
          };
          assertLive();
          const sdkCache = new Map(), keyFor = value => JSON.stringify(value);
          const baselineKey = keyFor(rows);
          if (!Array.isArray(streamOptions.messages)) fail('COOPERATIVE_MEMORY_BINDING', '需要实际原SDK messages');
          const saveSDK = (key, sdkMessages) => {
            if (!Array.isArray(sdkMessages)) fail('COOPERATIVE_MEMORY_SERIALIZER', 'SDK消息构造不能异步或省略封装');
            const serialized = JSON.stringify(promptSDK(sdkMessages));
            sdkCache.set(key, { messages: sdkMessages, snapshot: structuredClone(sdkMessages), serialized });
            return serialized;
          };
          saveSDK(baselineKey, streamOptions.messages);
          const estimator = createLocalRecallEstimator({ ...target, serializer: {
            name: serializer.name, version: serializer.version,
            serialize(value) {
              assertTarget();
              const key = keyFor(value), cached = sdkCache.get(key);
              if (cached) return cached.serialized;
              const sdkMessages = synchronous(messagesFor, '原SDK消息构造', value);
              assertTarget();
              return saveSDK(key, sdkMessages);
            },
          } });
          let sourceSnapshot;
          const readSnapshot = async input => {
            assertAttempt(); assertAuthority();
            const result = await authority.readSnapshot(input);
            assertAuthority(); assertAttempt(); sourceSnapshot = result;
            return result;
          };
          const assertSourceProof = () => synchronous(sourceSnapshot?.assertCurrent, '已捕获来源快照');
          const originalEngine = createMemoryRecallEngine({ scope, control: authority.control, readSnapshot,
            budgetMode: 'estimated', estimator, messageFormat: 'text-before-final', maxAliasHops });
          const engine = { ...originalEngine,
            withControlLease: task => originalEngine.withControlLease(lease => { assertAttempt(); return task(lease); }),
            async prepare(input) {
              const result = await originalEngine.prepare(input);
              assertAttempt();
              selectedSDK = sdkCache.get(keyFor(result.messages));
              if (!selectedSDK) fail('COOPERATIVE_MEMORY_REQUEST', '最终SDK消息缺已预算的完整封装');
              finalOptionsFor.set(result.messages, result.messages === rows ? streamOptions
                : { ...streamOptions, messages: selectedSDK.messages });
              return result;
            } };
          // Include all prepared transport options and the original SDK envelope in the request proof.
          const { messages: transportMessages, signal, ...options } = streamOptions;
          const request = { messages: rows, transportMessages, options, signal };
          if (authority.createNativePort !== undefined && typeof authority.createNativePort !== 'function')
            fail('COOPERATIVE_MEMORY_BINDING', '原factory NativePort入口无效');
          const createPort = authority.createNativePort === undefined ? createMemoryV2NativePort : options => {
            assertAuthority(); assertAttempt();
            return synchronous(() => authority.createNativePort(options), '原factory NativePort');
          };
          port = createPort({ scope, engine,
            withDispatchLease: task => authority.withDispatchLease(() => { assertAttempt(); return task(); }),
            assertLive, assertSourceProof,
            start(outgoing) {
              // The port has already checked live/source/SDK/signal before its final budget gate.
              // Only identity lookup and one original start remain; no proof scan or serialization here.
              const finalOptions = outgoing.messages === rows ? streamOptions : finalOptionsFor.get(outgoing.messages);
              if (!finalOptions) fail('COOPERATIVE_MEMORY_REQUEST', '发送缺已准备的完整SDK请求');
              assertAttempt();
              return startOnce(finalOptions, outgoing.messages !== rows);
            },
          });
          const prepared = await port.prepare({ request, query: authority.query, intent: authority.intent,
            baselineSupport: authority.baselineSupport, budget: { ...bounds, maxLatencyMs: remaining }, signal: deadline.signal });
          assertAttempt();
          dispatchResult = await port.dispatch(prepared.token);
          if (completion) dispatchResult.recordCompletion(completion);
          return dispatchResult;
        });
      // Retirement blocks every asynchronous continuation, even when its original dependency ignores abort.
      retired = true;
      if (startError) throw startError;
      if (!started) {
        // A discarded packet takes the original baseline route, not another optional-memory queue.
        // Its original final live/SDK proof remains; no source permission is needed for an unused packet.
        assertBaseline(); startOnce(streamOptions, false);
      }
      const finalPreparationCostMs=readPreparationCost();
      const dispatchBudget = Object.freeze({ maxLatencyMs: bounds.maxLatencyMs, preparationCostMs:finalPreparationCostMs,
        preparationCostAtBeginMs:preparationCostMs, preparationCostWithinWallMs:Math.max(0,finalPreparationCostMs-preparationCostMs),
        preflightElapsedMs, proofElapsedMs: started.proofElapsedMs, totalElapsedMs: elapsed(), status: started.used ? 'dispatched' : 'skipped',
        deadline: execution.status === 'deadline' });
      const result = Object.freeze({ stream: started.stream, used: started.used,
        recordCompletion({ status } = {}) {
          // Whole-request SDK usage does not establish the memory increment.
          completion = { status, sdkUsage: null };
          return dispatchResult?.recordCompletion(completion);
        },
        readTransparency() {
          const observation = port?.readTransparency() ?? { format: 'memory-v2-transparency@1', scope: { ...scope }, turn: null };
          if (dispatchBudget.deadline && !started.used && observation.turn) {
            observation.turn = { ...observation.turn, status: 'skipped', reason: 'latency-budget', items: [], used: false };
            delete observation.turn.recallCoverage;
            if (observation.turn.budget) observation.turn.budget = { ...observation.turn.budget,
              preparedAddedTokens: observation.turn.budget.preparedAddedTokens ?? observation.turn.budget.addedTokens, addedTokens: 0,
              ...(observation.turn.budget.addedBytes === undefined ? {} : {
                preparedAddedBytes: observation.turn.budget.preparedAddedBytes ?? observation.turn.budget.addedBytes, addedBytes: 0 }) };
          }
          if (observation.turn?.budget) observation.turn.budget = { ...observation.turn.budget,
            enginePortElapsedMs: observation.turn.budget.elapsedMs, maxLatencyMs: bounds.maxLatencyMs,
            elapsedMs: dispatchBudget.totalElapsedMs, preparationCostMs:finalPreparationCostMs, preflightElapsedMs };
          return { ...observation, dispatchBudget: { ...dispatchBudget } };
        },
      });
      // The existing factory publishes this same request's cumulative projection, not a second ledger.
      return publish(result);
    },
  });
}



