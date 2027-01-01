import { scopeKey, memoryError } from '../../../memory-service/index.mjs';
import { createMemoryUserControl } from '../../../memory-service/user-control.mjs';
import { PRODUCER, projectCurrentMemoryRequest } from '../../../memory-service/dsh-tavern/index-completion-admission-r2.candidate.mjs';
import * as historyBoundary from './native-memory-fetch-boundary.candidate.mjs';
import { createHistoryRunExtensions } from '../../../memory-service/dsh-tavern/native-history-caller.mjs';
const { withNativeProviderDispatch } = historyBoundary;

/** The native Context owns every hook. This object keeps only process-local
 * preparation witnesses; it never edits a Session or creates a completion. */
export function createNativeMemoryRunControl({ ctx, bindings, readConsent, writeConsent, loadCurrentSources, isAgentLoopRequest,
  historyMode = false, historyCaller, packetPort, readPreparationSourcesWithProof, withCurrentChat }) {
  if (typeof isAgentLoopRequest !== 'function') throw memoryError('MEMORY_CONTROL_BINDING', '需要同原AgentLoop使用的请求身份判定');
  if (typeof historyMode !== 'boolean' || (historyMode && (typeof withCurrentChat !== 'function'
    || typeof readPreparationSourcesWithProof !== 'function' || typeof packetPort?.capture !== 'function'
    || !['withPreparation', 'currentPreparation', 'bindGate', 'beginClosing', 'drain'].every(key => typeof historyCaller?.[key] === 'function'))))
    throw memoryError('MEMORY_CONTROL_BINDING', '历史模式需要同host原caller、prepared port及完整同步来源proof');
  const rows = new Map(), controls = new Map(), runs = new WeakMap(), queues = new Map();
  const historyPreparations = new WeakMap(), chatIds = new Map();
  const preparingHistory = new Set(); let historyClosing = false;
  const WITNESS = Symbol('roleplay-harness-memory-native-run');
  for (const row of bindings) {
    const identity = Object.freeze({ ...row.scope });
    if (rows.has(identity.sessionId)) throw memoryError('MEMORY_BINDING', '同一原Session不能重复安装受控记忆');
    rows.set(identity.sessionId, identity);
    chatIds.set(identity.sessionId, row.chatId);
    controls.set(scopeKey(identity), createMemoryUserControl({ scope: identity, readConsent, writeConsent, loadCurrentSources }));
  }
  const controlFor = identity => {
    const control = controls.get(scopeKey(identity));
    if (!control) throw memoryError('MEMORY_BINDING', '该记忆控制不属于本host准确绑定范围');
    return control;
  };
  const serialize = (identity, work) => {
    const key = scopeKey(identity);
    controlFor(identity);
    const task = (queues.get(key) || Promise.resolve()).catch(() => {}).then(work);
    queues.set(key, task);
    return task;
  };
  const assertSession = session => {
    if (ctx.get('sessions').get(session.id) !== session) throw memoryError('MEMORY_BINDING', '原Session承载已改变，不能沿旧轮见证派发');
  };
  const position = (session, turn) => {
    const events = session.snapshotEvents();
    const start = events.findLast(event => event.type === 'turn/start');
    if (!start || start.data.turn !== turn || events.some(event => event.seq > start.seq && event.type === 'turn/end')) {
      throw memoryError('MEMORY_CONTROL_BINDING', '准备见证需要当前原turn/start，不接受已结束或另一个回合');
    }
    return start.seq;
  };
  const activeRun = (agent, turn) => {
    const session = agent.session;
    assertSession(session);
    if (agent.phase?.kind !== 'running' || agent.phase.turn !== turn) throw memoryError('MEMORY_CONTROL_BINDING', '原Agent不在这轮运行中');
    return runs.get(session)?.get(position(session, turn));
  };
  const assertCurrentRun = run => {
    assertSession(run.session);
    const agent = ctx.get('agents').get(run.session.id);
    if (!agent || agent !== run.agent || activeRun(agent, run.turn) !== run) throw memoryError('MEMORY_CONTROL_BINDING', '请求不属于当前原Agent的准备见证');
  };
  const assertRun = async run => {
    assertCurrentRun(run);
    const result = await controlFor(run.scope).assertDispatch(run.consentRevision);
    if (historyMode && run.enabled) assertHistoryProof(run.session, run.startSeq);
    return result;
  };

  const historyBridge = historyMode ? createHistoryRunExtensions({ ctx, rows, bindingRows: bindings,
    controlFor, serialize, withCurrentChat, chatIds, loadCurrentSources, historyCaller, boundary: historyBoundary }) : null;
  const historyExtensions = historyBridge && Object.freeze({ ...historyBridge,
    beginClosing() { historyClosing = true; historyBridge.beginClosing(); },
    async drain() { while (preparingHistory.size) await Promise.allSettled([...preparingHistory]); },
  });
  if (historyExtensions) historyCaller.bindGate(historyExtensions);
  function assertProof(proof) {
    if (!proof || typeof proof.assertCurrent !== 'function')
      throw memoryError('MEMORY_CONTROL_BINDING', '历史增强缺原owner初始来源proof');
    const result = proof.assertCurrent();
    if (result?.then) {
      void Promise.resolve(result).catch(() => {});
      throw memoryError('MEMORY_CONTROL_BINDING', '原来源proof须同步核验');
    }
  }
  function assertHistoryProof(session, startSeq) {
    const prepared = historyPreparations.get(session)?.get(startSeq);
    if (!prepared) throw memoryError('MEMORY_CONTROL_BINDING', '原历史请求缺少初始来源proof');
    assertProof(prepared.initialProof);
  }
  function wrapEnhancedPreparation(build) {
    if (!historyMode || typeof build !== 'function') throw memoryError('MEMORY_CONTROL_BINDING', '增强准备需要显式历史模式');
    const prepare = async payload => {
      const { session, turn, scope } = payload, identity = rows.get(session?.id);
      if (!identity || scopeKey(identity) !== scopeKey(scope)) throw memoryError('MEMORY_BINDING', '增强准备必须属于本host原scope');
      const startSeq = position(session, turn), agent = ctx.get('agents').get(session.id);
      const memoryPreparation = historyExtensions.currentPreparation(payload);
      if (!memoryPreparation) throw memoryError('MEMORY_CONTROL_BINDING', '历史增强缺原PLAYER准备资格');
      const status = await controlFor(identity).status();
      let byStart = historyPreparations.get(session);
      if (!byStart) { byStart = new Map(); historyPreparations.set(session, byStart); }
      const prior = byStart.get(startSeq);
      const checkIdentity = () => {
        if (historyClosing) throw memoryError('MIDTERM_DSH_HISTORY_CLOSING', '原history host正在关闭');
        assertSession(session);
        if (ctx.get('agents').get(session.id) !== agent || agent?.phase?.kind !== 'running'
          || agent.phase.turn !== turn || position(session, turn) !== startSeq)
          throw memoryError('MEMORY_CONTROL_BINDING', '历史准备期间原Agent或回合已改变');
      };
      const assertPreparation = async () => {
        checkIdentity(); await controlFor(identity).assertAdmission(status.revision); checkIdentity();
        const saved = byStart.get(startSeq); if (saved) assertProof(saved.initialProof);
      };
      const readWithProof = requested => serialize(identity, async () => {
        if (scopeKey(requested) !== scopeKey(identity)) throw memoryError('MEMORY_BINDING', '原来源proof不能跨scope');
        await assertPreparation();
        const proof = await readPreparationSourcesWithProof(identity, { session, turn, memoryPreparation });
        await assertPreparation();
        if (!Array.isArray(proof?.items) || typeof proof.assertCurrent !== 'function')
          throw memoryError('MEMORY_CONTROL_BINDING', '原来源proof必须带完整items和同步guard');
        for (const item of proof.items) {
          if (scopeKey({ runtimeId: item.ref?.runtimeId, workId: item.ref?.workId,
            sessionId: item.ref?.sessionId, branchId: item.ref?.branchId }) !== scopeKey(identity)
            || item.active !== true || item.audience !== 'public-narrative')
            throw memoryError('MEMORY_PERMISSION', '历史proof返回失效、异范围或非公开来源');
        }
        assertProof(proof);
        if (!byStart.has(startSeq)) byStart.set(startSeq, { initialProof: proof, consentRevision: status.revision });
        assertHistoryProof(session, startSeq);
        return proof;
      });
      // Capture even for a no-hit/null packet. Subsequent reads cannot replace
      // the original proof and turn an already stale request into a fresh one.
      if (prior) await assertPreparation(); else await readWithProof(identity);
      const result = await build({ ...payload, memoryPreparation, assertPreparation,
        readPreparationSources: async requested => (await readWithProof(requested)).items,
        readPreparationSourcesWithProof: readWithProof });
      await assertPreparation();
      return result;
    };
    return payload => {
      const task = prepare(payload); preparingHistory.add(task);
      task.then(() => preparingHistory.delete(task), () => preparingHistory.delete(task));
      return task;
    };
  }
  const prepareInOrigin = (payload, work) => historyExtensions
    ? historyExtensions.withPreparation(payload, work) : work();

  function wrapPreStep(handler) {
    return async (payload, next) => {
      const session = payload.agent.session, identity = rows.get(session.id);
      if (!identity) return handler(payload, next);
      assertSession(session);
      const startSeq = position(session, payload.turn);
      let byStart = runs.get(session);
      if (!byStart) { byStart = new Map(); runs.set(session, byStart); }
      const prior = byStart.get(startSeq), control = controlFor(identity);
      if (prior) {
        const current = await assertRun(prior);
        assertCurrentRun(prior);
        const decision = current.enabled ? await prepareInOrigin({ ...payload, scope: identity }, () => handler(payload, next)) : await next();
        await assertRun(prior);
        assertCurrentRun(prior);
        return decision;
      }
      let decision;
      const prepared = await control.prepare({ messages: payload.messages, build: async () => {
        decision = await prepareInOrigin({ ...payload, scope: identity }, () => handler(payload, next));
        return decision.kind === 'enter' ? decision.messages : payload.messages;
      } });
      // Off must still let Tavern prepare its ordinary step, without computing
      // a memory packet. Check again after that async preparation completes.
      decision ??= await next();
      const current = await control.assertDispatch(prepared.consentRevision);
      if (decision.kind !== 'enter') return decision;
      assertSession(session);
      if (ctx.get('agents').get(session.id) !== payload.agent || position(session, payload.turn) !== startSeq
        || payload.agent.phase?.kind !== 'running' || payload.agent.phase.turn !== payload.turn) {
        throw memoryError('MEMORY_CONTROL_BINDING', '异步准备后原回合身份已改变');
      }
      byStart.set(startSeq, { session, agent: payload.agent, scope: identity, turn: payload.turn, startSeq,
        consentRevision: prepared.consentRevision, enabled: current.enabled, dispatched: false });
      return decision;
    };
  }

  function wrapMemoryStream(handler) {
    return (request, next) => request[WITNESS]?.enabled ? handler(request, next) : next();
  }
  function stampNativeRequest(request) {
    const identity = rows.get(request.sessionId);
    if (!identity || request.purpose !== undefined) return request;
    const agent = ctx.get('agents').get(request.sessionId);
    if (!agent) throw memoryError('MEMORY_CONTROL_BINDING', '原请求没有同Session活动Agent');
    const run = activeRun(agent, agent.phase.turn);
    if (!run) throw memoryError('MEMORY_CONTROL_BINDING', '原请求缺少本轮准备见证');
    const projected = !run.enabled ? projectCurrentMemoryRequest(request, null) : request;
    const witnessed = { ...projected, [WITNESS]: run };
    let stamped;
    stamped = withNativeProviderDispatch(witnessed, begin => serialize(run.scope, async () => {
      await assertRun(run);
      const sourceCheck = historyMode && run.enabled
        ? packetPort.finalDispatchCheck(historyBoundary.nativeProviderDispatchOf(stamped)) : null;
      if (sourceCheck) await sourceCheck();
      witnessed.signal?.throwIfAborted();
      assertCurrentRun(run);
      if (historyMode && run.enabled) {
        assertHistoryProof(run.session, run.startSeq);
        sourceCheck?.assertSourceProof?.();
      }
      // This callback is invoked by the provider's actual fetch, AFTER its
      // credential, payload and SDK preparation. Do not await network output.
      try {
        const result = begin();
        run.dispatched = true;
        return { result };
      } catch (error) {
        // A synchronous transport throw is not an authorization failure.
        return { result: Promise.reject(error) };
      }
    }));
    return stamped;
  }
  function nativeRun(request) {
    const run = request[WITNESS];
    if (!run && request.purpose === undefined && rows.has(request.sessionId) && isAgentLoopRequest(request))
      throw memoryError('MEMORY_CONTROL_BINDING', '受控原请求缺少构造期见证，须使用准确冷AgentLoop投影');
    if (!run) return null;
    if (request.sessionId !== run.session.id || request.purpose !== undefined) throw memoryError('MEMORY_CONTROL_BINDING', '重派请求改变了原轮身份或用途');
    if (!run.enabled && request.messages.some(message => message.source?.kind === PRODUCER))
      throw memoryError('MEMORY_CONTROL_BINDING', '关闭轮的原请求变换重新加入了记忆资料');
    return run;
  }
  function beginNativeDispatch(request, begin, adapter) {
    const task = historyExtensions?.beginNativeDispatch(request, begin, adapter);
    if (task) return task.value;
    const run = nativeRun(request);
    if (!run) return begin();
    if (adapter?.nativeMemoryDispatchFetchVersion !== 1)
      throw memoryError('MEMORY_CONTROL_BINDING', '受控请求需要准确adapter及连接的最终fetch接缝');
    if (historyMode && run.enabled)
      packetPort.bindFinalDispatch(historyBoundary.nativeProviderDispatchOf(request), request, run.scope);
    // Iterator entry remains a preparation check, NOT the dispatch witness.
    return serialize(run.scope, async () => {
      await assertRun(run);
      request.signal?.throwIfAborted();
      assertCurrentRun(run);
      return begin();
    });
  }
  function installDispatchHooks() {
    // Register after the original native and r2 middleware. The first hook
    // carries identity across their original spread/re-dispatch; the last one
    // checks consent AFTER those asynchronous request transformations.
    ctx.on('llm/stream', (request, next) => {
      nativeRun(request);
      return next();
    }, { prepend: true });
    ctx.on('llm/stream', (request, next) => (async function* () {
      const run = request[WITNESS];
      if (run) { await assertRun(run); request.signal?.throwIfAborted(); assertCurrentRun(run); }
      yield* next();
    })());
  }

  async function admitFreshCompletion({ scope, sessionId, completionId }) {
    const identity = rows.get(sessionId);
    if (!identity || scopeKey(identity) !== scopeKey(scope)) throw memoryError('MEMORY_BINDING', '完成资格必须属于同host原范围');
    const session = ctx.get('sessions').get(sessionId);
    if (!session) return false;
    const match = /^native:([0-9]+):(.+)$/.exec(completionId);
    if (!match) return false;
    const events = session.snapshotEvents();
    const origin = events.find(event => event.seq === Number(match[1]) && event.type === 'assistant/message'
      && event.data.message?.id === match[2] && (!event.surfaceOp || event.surfaceOp === 'append'));
    if (!origin) return false;
    const start = events.findLast(event => event.seq < origin.seq && event.type === 'turn/start');
    const run = start && runs.get(session)?.get(start.seq);
    if (!run || !run.dispatched || origin.data.turn !== run.turn) return false;
    try { await controlFor(identity).assertAdmission(run.consentRevision); return ctx.get('sessions').get(sessionId) === session; }
    catch (error) {
      if (['MEMORY_PERMISSION', 'MEMORY_CONTROL_CHANGED'].includes(error.code)) return false;
      throw error;
    }
  }
  function serializeBinding(binding) {
    // Keep the exact binding object published by the original installer.
    // Native sync/packet and user authorization share a short per-scope queue;
    // the model stream is never held here. This spans ALL fresh callbacks and
    // their original synchronous stageRepair writes, not just one assertion.
    const original = { sync: binding.sync, packet: binding.packet, retire: binding.retire, drain: binding.drain };
    const inScope = (session, work) => {
      const identity = binding.scope(typeof session === 'string' ? { id: session } : session);
      return identity ? serialize(identity, work) : work();
    };
    binding.sync = session => inScope(session, () => original.sync(session));
    binding.packet = (session, query) => inScope(session, () => original.packet(session, query));
    binding.retire = session => inScope(session, () => original.retire(session));
    binding.drain = async () => { await Promise.allSettled([...queues.values()]); return original.drain(); };
    return binding;
  }
  function withMemoryControl(identity, assertCurrent, action, { withLease = run => run(), methods = ['status', 'setEnabled', 'sources'] } = {}) {
    controlFor(identity);
    if (typeof assertCurrent !== 'function' || typeof action !== 'function' || typeof withLease !== 'function' || writeConsent.nativeMemoryGuardedWriteVersion !== 1)
      throw memoryError('MEMORY_CONTROL_BINDING', '玩家控制需要原文档见证及同profileData事务内guard写接口');
    // Native binding.sync already takes this scope queue before its original
    // Session flush/Chat write. Keep that same order for a player's Chat lease.
    return serialize(identity, () => withLease(async () => {
      let alive = true, accepting = true;
      const outstanding = new Set();
      const check = () => {
        if (!alive) throw memoryError('MEMORY_CONTROL_BINDING', '当前原文档的记忆控制租约已结束');
        assertCurrent();
      };
      const guarded = createMemoryUserControl({ scope: identity,
        async readConsent(scope) { check(); const value = await readConsent(scope); check(); return value; },
        writeConsent: (scope, change) => { check(); return writeConsent(scope, change, { assertCurrent: check }); },
        async loadCurrentSources(scope) { check(); const items = await loadCurrentSources(scope); check(); return items; },
      });
      const control = Object.freeze(Object.fromEntries(methods.map(method => [method, (...args) => {
        const pending = (async () => {
          check();
          if (!accepting) throw memoryError('MEMORY_CONTROL_BINDING', '原记忆控制action已结束');
          const value = await guarded[method](...args); check(); return value;
        })();
        outstanding.add(pending);
        // Keep settled failures too: a caller may forget to await a method
        // that has already failed before its action returns.
        pending.then(() => {}, () => {});
        return pending;
      }])));
      try {
        check();
        let result, failure, failed = false;
        try { result = await action(control); }
        catch (error) { failed = true; failure = error; }
        accepting = false;
        const outcomes = await Promise.allSettled([...outstanding]);
        if (failed) throw failure;
        const rejected = outcomes.find(value => value.status === 'rejected');
        if (rejected) throw rejected.reason;
        check(); return result;
      } finally { accepting = false; alive = false; }
    }));
  }
  return Object.freeze({ wrapPreStep, wrapMemoryStream, installDispatchHooks, stampNativeRequest, beginNativeDispatch, admitFreshCompletion, serializeBinding,
    withMemoryControl,
    ...(historyMode && { wrapEnhancedPreparation, historyExtensions,
      withMemoryConsentControl: (identity, assertion, action, options) => withMemoryControl(identity, assertion, action,
        { ...options, methods: ['status', 'setEnabled'] }) }),
    memoryControl: Object.freeze({
      status: identity => controlFor(identity).status(),
      setEnabled: (identity, input) => serialize(identity, () => controlFor(identity).setEnabled(input)),
      sources: identity => serialize(identity, () => controlFor(identity).sources()),
    }),
  });
}
