import { AsyncLocalStorage } from 'node:async_hooks';
import { openSqlite } from '../../storage-port/sqlite-file.mjs';
import { isDeepStrictEqual } from 'node:util';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isAbsolute } from 'node:path';

const fail = code => Object.assign(new Error(code), { code });
const need = (value, code = 'MIDTERM_DSH_HISTORY_BINDING') => { if (!value) throw fail(code); };
export const historyNativeKey = installation => `midterm-dsh-history-native:${resolve(installation)}`;
const named = kind => ['memory-chapter-locator', 'memory-chapter-summary'].includes(kind);

/** No loader, database, adapter or permission is created by this constructor. */
export function createMidtermDshHistoryNativeCaller({ ctx, playerOwner, boundary, budgets,
  createLocator, createSummaryPort, createRecordStore, databaseFactory = openSqlite,
  onSummaryReady } = {}) {
  need(ctx?.llm && typeof playerOwner?.captureMemoryPreparation === 'function'
    && typeof boundary?.withNativeProviderDispatch === 'function'
    && typeof createLocator === 'function' && typeof createSummaryPort === 'function' && typeof createRecordStore === 'function');
  need(['maxCalls', 'maxInputChars', 'maxOutputTokens'].every(key => Number.isSafeInteger(budgets?.[key]) && budgets[key] > 0));
  const preparation = new AsyncLocalStorage(), idleSave = new AsyncLocalStorage(), origins = new Map(), pending = new Set(), errors = [];
  const stamped = new WeakMap(), ready = new Map();
  let closing = false, resources, gate, database, records, summary;
  const check = () => need(!closing, 'MIDTERM_DSH_HISTORY_CLOSING');
  const recordStore = Object.freeze(Object.fromEntries(['get', 'replace', 'remove'].map(method => [method, (...args) => {
    need(database, 'MIDTERM_DSH_HISTORY_DATABASE_NOT_OPEN');
    records ??= createRecordStore(database);
    return records[method](...args);
  }])));
  function bindMemoryResources(value) {
    need(!resources && value?.service && typeof value.withOwner === 'function');
    resources = value;
    summary = createSummaryPort({ ...budgets, includeSparseLeaves: true,
      service: value.service, withOwner: value.withOwner, recordStore });
  }
  function track(task) {
    pending.add(task);
    task.then(() => {}, error => errors.push(error)).finally(() => pending.delete(task));
    return task;
  }
  async function withPreparation(payload, work) {
    check();
    if (typeof playerOwner.allowsMemoryPreparation === 'function' && !playerOwner.allowsMemoryPreparation(payload)) return work();
    const origin = await playerOwner.captureMemoryPreparation({ ...payload, session: payload.agent.session });
    let result;
    try {
      result = await preparation.run(origin, work);
      playerOwner.finishMemoryPreparation?.(origin);
    }
    catch (error) { playerOwner.releaseMemoryOrigin(origin); throw error; }
    const prior = origins.get(origin.session.id);
    if (prior !== origin) playerOwner.releaseMemoryOrigin(prior);
    origins.set(origin.session.id, origin);
    return result;
  }
  function currentPreparation(payload) {
    const origin = preparation.getStore();
    if (!origin) return undefined;
    need(origin && origin.session === payload.session && origin.turn === payload.turn
      && isDeepStrictEqual(origin.scope, payload.scope));
    playerOwner.assertMemoryOrigin(origin, 'memory-chapter-locator');
    return origin;
  }
  async function model(origin, kind, input, assertSourcesFromRows) {
    check(); need(gate && named(kind) && typeof assertSourcesFromRows === 'function');
    return playerOwner.runMemoryTask(origin, kind, async () => {
      const task = Object.freeze({ origin, kind, assertSourcesFromRows,
        assertCurrent: () => playerOwner.assertMemoryOrigin(origin, kind) });
      const call = await ctx.llm.prepareCall({ provider: budgets.provider, model: budgets.model,
        maxTokens: input.maxTokens }, origin.signal);
      task.assertCurrent();
      const request = await gate.stampMemoryTaskRequest({ ...call.config, sessionId: origin.session.id,
        purpose: kind, signal: origin.signal,
        messages: input.messages, tools: [] }, task);
      stamped.set(boundary.nativeProviderDispatchOf(request), task);
      let text = '', finish;
      for await (const chunk of call.stream(request)) {
        task.assertCurrent();
        if (chunk.type === 'text-delta') text += chunk.text;
        if (chunk.type?.startsWith('tool')) throw fail('MIDTERM_DSH_HISTORY_TOOLS_FORBIDDEN');
        if (chunk.type === 'finish') finish = chunk.reason;
      }
      task.assertCurrent();
      need(finish?.kind === 'stop' && text.length > 0, finish?.failure?.code ?? 'MIDTERM_DSH_HISTORY_MODEL_INCOMPLETE');
      return text;
    });
  }
  async function locateMemoryChapter(page, context) {
    check();
    const origin = context?.memoryPreparation;
    need(origin && origin.session === context.session && origin.turn === context.turn);
    await context.assertPreparation();
    const locator = createLocator({ maxOutputTokens: budgets.maxOutputTokens,
      callModel: input => model(origin, 'memory-chapter-locator', input, context.assertSourcesFromRows) });
    return locator(page);
  }
  // Explicit transport metadata is pure; do not construct a locator before its origin exists.
  if (typeof createLocator.measureResurfacePage === 'function')
    Object.defineProperty(locateMemoryChapter, 'measureResurfacePage', { value: createLocator.measureResurfacePage });
  if (typeof createLocator.measureDirectoryPage === 'function')
    Object.defineProperty(locateMemoryChapter, 'measureDirectoryPage', { value: createLocator.measureDirectoryPage });
  if (createLocator.retainDirectoryRecallHints === true)
    Object.defineProperty(locateMemoryChapter, 'retainDirectoryRecallHints', { value: true });
  async function afterSaved(session) {
    if (closing) return;
    const origin = origins.get(session.id);
    if (!origin || origin.session !== session) return;
    // Only a natural completed/idle save is a producer. Shutdown/cancel saves are not.
    const end = session.snapshotEvents().findLast(event => event.type === 'turn/end' && event.data.turn === origin.turn);
    if (end?.data?.reason?.kind !== 'completed') return;
    playerOwner.assertMemoryOrigin(origin, 'memory-chapter-summary');
    need(summary && resources);
    const receipt = await summary.prepareRefresh(origin.scope);
    if (closing || receipt.kind !== 'ready') return receipt;
    const snapshot = await resources.withOwner(origin.scope, owner => owner.sources());
    check(); playerOwner.assertMemoryOrigin(origin, 'memory-chapter-summary');
    const entry = Object.freeze({ receipt, origin, rows: structuredClone(snapshot.items) });
    ready.set(session.id, entry);
    if (onSummaryReady) await onSummaryReady(Object.freeze({ sessionId: session.id, receipt, run: () => runSummary(session.id, entry) }));
    return receipt;
  }
  async function runSummary(sessionId, expected = ready.get(sessionId)) {
    check(); need(expected && ready.get(sessionId) === expected, 'MIDTERM_DSH_HISTORY_SUMMARY_NOT_READY');
    ready.delete(sessionId);
    const { origin, rows, receipt } = expected;
    return track(receipt.run({ callModel: input => model(origin, 'memory-chapter-summary', input, actual => {
      need(isDeepStrictEqual(actual, rows), 'MEMORY_CHAPTER_CHANGED');
    }) }));
  }
  function beginClosing() {
    closing = true; ready.clear();
  }
  async function drain() {
    while (pending.size) await Promise.allSettled([...pending]);
    if (errors.length === 1) throw errors[0];
    if (errors.length > 1) throw new AggregateError(errors, 'DSH章节后台任务失败');
  }
  async function withCallerUse(work) {
    const task = Promise.resolve().then(work); pending.add(task);
    try { return await task; } finally { pending.delete(task); }
  }
  async function prepareShutdown() { beginClosing(); await drain(); }
  return Object.freeze({ withPreparation, currentPreparation, locateMemoryChapter, bindMemoryResources,
    withIdleSave(payload, work) { return idleSave.run(payload?.status === 'idle' ? payload.agent?.session : undefined, work); },
    isIdleSave: session => idleSave.getStore() === session,
    bindGate(value) { need(!gate && typeof value?.stampMemoryTaskRequest === 'function'); gate = value; },
    taskOf: request => stamped.get(boundary.nativeProviderDispatchOf(request)),
    readMemoryChapterSummary: (...args) => { check(); need(summary); return withCallerUse(() => summary.readMemoryChapterSummary(...args)); },
    memoryDatabaseFactory(file) { need(!database); database = databaseFactory(file); return database; },
    notifySaved(session) { if (!closing) track(afterSaved(session)); }, runSummary, beginClosing, drain, prepareShutdown,
    status: () => ({ closing, pending: pending.size, ready: ready.size, databaseOpened: !!database }),
  });
}

/** Loaded only by the explicitly projected native factory. Original entries remain independent. */
export async function getMidtermHistoryNativeDependencies(ctx, config, installation) {
  const value = globalThis[Symbol.for(historyNativeKey(installation))];
  need(value && resolve(value.installation) === resolve(installation) && typeof value.createCaller === 'function', 'MIDTERM_DSH_HISTORY_NOT_PREPARED');
  value.assertCurrent();
  const caller = await value.createCaller(ctx, config);
  value.assertCurrent();
  const activity = value.assertMemoryConsentActivity ?? captureNativeHistoryActivityPort(ctx, config);
  return { historyCaller: caller, locateMemoryChapter: caller.locateMemoryChapter,
    readMemoryChapterSummary: caller.readMemoryChapterSummary, memoryDatabaseFactory: caller.memoryDatabaseFactory,
    assertMemoryConsentActivity: activity };
}

/** Capture the ORIGINAL successful native ready service; never copy its methods or construct a port. */
export function captureNativeHistoryActivityPort(ctx, config) {
  const key = 'roleplayHarnessNativeMemoryConsentRecords', port = ctx.get(key);
  need(port && ['assertMemoryConsentActivity', 'assertNativeParentMutationIdle', 'readRecords', 'updateRecords', 'withCurrentChat']
    .every(method => typeof port[method] === 'function') && resolve(port.dataRoot) === resolve(config.memory.dataRoot),
    'MIDTERM_DSH_MEMORY_ACTIVITY_PORT_REQUIRED');
  const assert = port.assertMemoryConsentActivity;
  return input => {
    need(ctx.get(key) === port && port.assertMemoryConsentActivity === assert, 'MIDTERM_DSH_MEMORY_ACTIVITY_PORT_CHANGED');
    const result = assert(input);
    need(result === undefined, 'MIDTERM_DSH_MEMORY_ACTIVITY_ASSERT_REQUIRED');
  };
}

export async function createInstalledHistoryCaller(ctx, { installation, playerOwner, boundary, budgets, onSummaryReady }) {
  need(budgets?.provider === 'linmou-authorized-native-test' && budgets.model === 'deepseek-v4.1-flash');
  const load = file => import(pathToFileURL(join(installation, 'packages/memory-service', file)).href);
  const [locator, port, store] = await Promise.all(['chapter-model-locator.candidate.mjs',
    'chapter-summary-owner-port.candidate.mjs', 'chapter-summary-sqlite-store.candidate.mjs'].map(load));
  return createMidtermDshHistoryNativeCaller({ ctx, playerOwner, boundary, budgets, onSummaryReady,
    createLocator: locator.createChapterModelLocator, createSummaryPort: port.createChapterSummaryOwnerPort,
    createRecordStore: store.createChapterSummarySqliteStore });
}

/** Already-installed exact cold hooks are retained by the original owner until exit. */
export function prepareHistoryNativeCaller({ installation, playerOwner, boundary, budgets, onSummaryReady,
  assertMemoryConsentActivity, assertInstallation, createCaller = createInstalledHistoryCaller }) {
  need(isAbsolute(installation) && typeof assertInstallation === 'function'
    && typeof boundary?.attachNativeProviderStartGate === 'function');
  const key = Symbol.for(historyNativeKey(installation)); need(!globalThis[key]);
  const callers = new WeakMap(); let retired = false;
  const value = Object.freeze({ installation, boundary, assertMemoryConsentActivity,
    assertCurrent() { need(!retired, 'MIDTERM_DSH_HISTORY_CLOSING'); assertInstallation(); },
    async createCaller(ctx, config) {
      value.assertCurrent();
      if (!callers.has(ctx)) callers.set(ctx, Promise.resolve(createCaller(ctx,
        { installation, playerOwner, boundary, budgets, onSummaryReady, config })));
      return callers.get(ctx);
    },
    deregister() { retired = true; if (globalThis[key] === value) delete globalThis[key]; },
  });
  globalThis[key] = value;
  return value;
}

/** Original scope/Chat queue closures are supplied by the projected run-control, not rebuilt here. */
export function createHistoryRunExtensions({ ctx, rows, bindingRows, controlFor, serialize, withCurrentChat, chatIds,
  loadCurrentSources, historyCaller, boundary }) {
  const tasks = new WeakMap(); let closing = false;
  const check = () => need(!closing, 'MIDTERM_DSH_HISTORY_CLOSING');
  function same(scope) {
    const identity = rows.get(scope?.sessionId);
    need(identity && isDeepStrictEqual(identity, scope), 'MEMORY_BINDING'); return identity;
  }
  function sessionCheck(identity, session) {
    check(); need(session && ctx.get('sessions').get(identity.sessionId) === session, 'MEMORY_BINDING');
  }
  function withOwner(scope, operation, assertCurrent = () => {}) {
    const identity = same(scope), session = ctx.get('sessions').get(scope.sessionId);
    const binding = bindingRows.find(row => row.scope.sessionId === scope.sessionId);
    return serialize(identity, () => withCurrentChat(chatIds.get(scope.sessionId), async chat => {
      let alive = true, accepting = true; const issued = [];
      const guard = () => {
        need(alive, 'MEMORY_CONTROL_BINDING'); sessionCheck(identity, session); assertCurrent();
        need(chat?.sessionId === identity.sessionId && chat.cardPath === identity.workId
          && chat.timeline?.branchId === identity.branchId && ['story', 'script'].includes(chat.mode)
          && chat.macroState?.userName === binding.playerName && chat.cardName === binding.narratorName, 'MEMORY_NATIVE_IDENTITY');
      };
      const call = work => {
        const p = (async () => { guard(); need(accepting, 'MEMORY_CONTROL_BINDING'); const value = await work(); guard(); return value; })();
        issued.push(p); p.catch(() => {}); return p;
      };
      const owner = Object.freeze({ status: () => call(() => controlFor(identity).status()),
        sources: () => call(() => controlFor(identity).sources(loadCurrentSources)) });
      let result, primary;
      try {
        guard(); try { result = await operation(owner); } catch (error) { primary = error; }
        accepting = false;
        const outcomes = await Promise.allSettled(issued);
        if (primary) throw primary;
        const rejected = outcomes.find(row => row.status === 'rejected'); if (rejected) throw rejected.reason;
        guard(); return result;
      } finally { accepting = false; alive = false; }
    }));
  }
  async function stampMemoryTaskRequest(request, task) {
    // Kept async: capture the original consent revision before installing the one capability.
    check(); need(historyCaller && named(task?.kind) && task.kind === request.purpose
      && task.origin.session.id === request.sessionId && task.origin.signal === request.signal);
    const identity = same(task.origin.scope), status = await controlFor(identity).status();
    await controlFor(identity).assertAdmission(status.revision); task.assertCurrent();
    const stamped = boundary.withNativeProviderDispatch(request, start => withOwner(identity, async owner => {
      task.assertCurrent();
      const sources = await owner.sources();
      task.assertSourcesFromRows(sources.items);
      await controlFor(identity).assertAdmission(status.revision);
      task.assertCurrent(); request.signal.throwIfAborted();
      // No await from this point through the actual fetch invocation.
      try { return { result: start() }; } catch (error) { return { result: Promise.reject(error) }; }
    }, task.assertCurrent));
    tasks.set(boundary.nativeProviderDispatchOf(stamped), task);
    return stamped;
  }
  function beginNativeDispatch(request, begin, adapter) {
    const task = tasks.get(boundary.nativeProviderDispatchOf(request));
    if (!task) return null;
    check(); need(adapter?.nativeMemoryDispatchFetchVersion === 1 && request.purpose === task.kind, 'MEMORY_CONTROL_BINDING');
    task.assertCurrent(); return { value: begin() };
  }
  return Object.freeze({ withOwner, stampMemoryTaskRequest, beginNativeDispatch,
    withPreparation: (payload, work) => historyCaller ? historyCaller.withPreparation(payload, work) : work(),
    currentPreparation: payload => historyCaller?.currentPreparation(payload),
    beginClosing() { closing = true; historyCaller?.beginClosing(); },
  });
}

/** Native consent bridge: a private same-host evidence object, never a permission DTO. */
export function createHistoryConsentBridge({ ctx, bindings, gate, withCurrentChat, assertMemoryConsentActivity }) {
  const evidences = new WeakSet(); let closing = false;
  const requireActivity = () => need(typeof assertMemoryConsentActivity === 'function', 'MIDTERM_DSH_MEMORY_ACTIVITY_PORT_REQUIRED');
  function captureMemoryConsentEvidence(input, assertDocument, { mode } = {}) {
    requireActivity(); need(!closing && typeof assertDocument === 'function' && ['story', 'script'].includes(mode));
    const session = ctx.get('sessions').get(input?.sessionId), row = bindings.find(row => row.scope.sessionId === input?.sessionId);
    need(session && row?.scope.workId === input.workId, 'MEMORY_BINDING'); assertDocument();
    const evidence = Object.freeze({ session, row, mode, assertDocument }); evidences.add(evidence); return evidence;
  }
  function withMemoryConsentControl(input, assertDocument, action, evidence) {
    requireActivity(); need(evidences.has(evidence) && evidence.assertDocument === assertDocument && typeof action === 'function');
    const { session, row, mode } = evidence;
    need(input?.sessionId === session.id && input.workId === row.scope.workId, 'MEMORY_BINDING');
    let currentChat;
    const check = () => {
      need(!closing && evidences.has(evidence) && ctx.get('sessions').get(session.id) === session, 'MEMORY_BINDING');
      assertDocument();
      if (currentChat) {
        need(currentChat.sessionId === session.id && currentChat.cardPath === row.scope.workId
          && currentChat.timeline?.branchId === row.scope.branchId && currentChat.mode === mode
          && currentChat.macroState?.userName === row.playerName && currentChat.cardName === row.narratorName, 'MEMORY_NATIVE_IDENTITY');
        const result = assertMemoryConsentActivity({ session, chat: currentChat, row });
        need(result === undefined, 'MIDTERM_DSH_MEMORY_ACTIVITY_ASSERT_REQUIRED');
      }
    };
    const withLease = work => withCurrentChat(row.chatId, async chat => { need(chat, 'MEMORY_NATIVE_IDENTITY'); currentChat = chat; check(); return work(); });
    return gate.withMemoryConsentControl(row.scope, check, action, { withLease });
  }
  return Object.freeze({ captureMemoryConsentEvidence, withMemoryConsentControl,
    releaseMemoryConsentEvidence(evidence) { evidences.delete(evidence); }, beginClosing() { closing = true; } });
}

/** Compose closing/drain with the original lifetime; failed cleanup retains its original error. */
export function retainHistoryHost(host, { caller, extensions, consent }) {
  const beginClosing = () => { consent.beginClosing(); extensions.beginClosing(); caller?.beginClosing(); };
  const drain = async () => {
    const outcomes = await Promise.allSettled([host.drain(), caller?.drain()]);
    const errors = outcomes.filter(row => row.status === 'rejected').map(row => row.reason);
    if (errors.length === 1) throw errors[0];
    if (errors.length > 1) throw new AggregateError(errors, '原native和章节排空均失败', { cause: errors[0] });
    return outcomes[0].value;
  };
  return Object.freeze({ ...host, ...consent, beginClosing, drain, async prepareShutdown() {
    beginClosing(); await caller?.drain(); return host.prepareShutdown();
  } });
}
