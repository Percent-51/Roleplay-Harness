/**
 * C 客户端装配：locale/slots/remote 接入原 Panel。
 * 2026-11-09 05:02：按 D011 修观察接收端（默认不注入回调、过渡态不致命、失败终态、原抛值保留）。
 */
export function installCreatorPanelClient(ctx, deps) {
  const {
    panelId,
    ns,
    zh,
    en,
    Panel,
    PanelIcon,
    createController,
    createRemoteQuery,
    queryErrorCode
  } = deps;
  const hostUnavailable = Object.freeze({
    ok: false,
    error: Object.freeze({ code: queryErrorCode.HOST_UNAVAILABLE, message: 'Creator panel host is unavailable' })
  });
  ctx.effect(() => ctx.locale.register(ns, { zh, en }));
  const t = ctx.locale.bind(ns);
  let remoteQuery = null;
  const diagnostics = [];

  // ---- APP-PANEL-OBSERVE-C 受控接收端 -------------------------------------
  const observationSink = typeof deps?.onPanelObservation === 'function' ? deps.onPanelObservation : null;
  const observationState = typeof deps?.onObservationState === 'function' ? deps.onObservationState : null;
  const scopeConfig = deps?.observationScope ?? {};
  const observationScope = {
    panelId,
    runId: typeof scopeConfig.runId === 'string' ? scopeConfig.runId : null,
    projectId: typeof scopeConfig.projectId === 'string' ? scopeConfig.projectId : null,
    observer: typeof scopeConfig.observer === 'string' ? scopeConfig.observer : null,
    committed: false,
    hasFailed: false,
    failedValue: undefined,
    revoked: false,
    inFlight: 0,
    completion: null,
    claim: null,
    finalizePromise: null,
    snapshot: null,
    stateErrors: [],
    stateQueue: Promise.resolve()
  };

  const emitState = (phase) => {
    if (observationState === null) return Promise.resolve();
    const state = Object.freeze({ phase, panelId, runId: observationScope.runId, projectId: observationScope.projectId, observer: observationScope.observer, committed: observationScope.committed, hasFailed: observationScope.hasFailed, failedValue: observationScope.failedValue, revoked: observationScope.revoked, inFlight: observationScope.inFlight });
    observationScope.stateQueue = observationScope.stateQueue.then(() => observationState(state)).then(() => undefined, (error) => { observationScope.stateErrors.push(error); observationScope.hasFailed = true; observationScope.committed = false; });
    return observationScope.stateQueue;
  };
  const markFailed = (value) => {
    observationScope.hasFailed = true;
    observationScope.failedValue = value;
    observationScope.committed = false;
    emitState('fail');
  };
  // 原值可以是 null/undefined：用独立 hasFailed 标志判断，不用真假值。
  const failAndThrow = (value) => {
    markFailed(value);
    throw value;
  };
  const nonSuccess = () => undefined;

  const receivePanelObservation = (snapshot) => {
    if (observationScope.revoked) return nonSuccess();
    if (observationScope.hasFailed) return nonSuccess();
    if (snapshot === null || typeof snapshot !== 'object') return nonSuccess();

    // 正常过渡（断连/加载/空目录/未选择/无详情）：不产生候选，也不抛错、不锁死。
    if (snapshot.connected !== true) return nonSuccess();
    if (snapshot.loading !== false || snapshot.status === 'loading') return nonSuccess(); // 严格 false：缺失/null 不算正常
    if (snapshot.status === 'disconnected' || snapshot.status === 'empty') return nonSuccess();
    if (!Array.isArray(snapshot.catalogProjectIds) || snapshot.catalogProjectIds.length === 0) return nonSuccess();
    if (snapshot.selectedProjectId === null || snapshot.selectedProjectId === undefined) return nonSuccess();
    if (snapshot.detail === null || typeof snapshot.detail !== 'object') return nonSuccess();
    // 错误读态：保留旧内容时也不签成功，但不把观察机制判死。
    if (snapshot.error !== false || snapshot.status === 'error') return nonSuccess(); // 严格 false；status/code 保留事实
    if (snapshot.stale !== false) return nonSuccess();
    if (snapshot.panelId !== undefined && snapshot.panelId !== panelId) return nonSuccess();
    if (snapshot.detail.projectId !== snapshot.selectedProjectId) return nonSuccess();
    if (!snapshot.catalogProjectIds.includes(snapshot.selectedProjectId)) return nonSuccess();
    if (observationScope.projectId !== null && snapshot.selectedProjectId !== observationScope.projectId) return nonSuccess();
    if (observationScope.projectId !== null && !snapshot.catalogProjectIds.includes(observationScope.projectId)) return nonSuccess();
    if (observationSink === null) return nonSuccess();

    if (observationScope.claim !== null) return observationScope.claim; // 已认领：返回同一 completion

    const mapped = Object.freeze({
      contract: 'creator-panel-panel-observation@1',
      layer: 'browser-panel',
      panelId,
      runId: observationScope.runId,
      projectId: snapshot.detail.projectId,
      observer: observationScope.observer,
      source: 'Panel.tsx onPanelObservation (React commit snapshot)',
      sequence: snapshot.sequence,
      status: snapshot.status,
      code: snapshot.code ?? null,
      connected: true,
      stale: false,
      loading: false,
      error: null,
      catalog: Object.freeze([...snapshot.catalogProjectIds]),
      selectedProjectId: snapshot.selectedProjectId,
      detail: Object.freeze({
        projectId: snapshot.detail.projectId,
        authorRevision: snapshot.detail.authorRevision,
        authorConfirmation: Object.freeze({ status: snapshot.detail.authorConfirmationStatus })
      }),
      observedAt: new Date().toISOString()
    });

    observationScope.snapshot = mapped;
    // 唯一认领：先同步固定 claim 与权威 completion，再启动外部 sink。
    let resolveCompletion;
    const completion = new Promise((resolve) => { resolveCompletion = resolve; });
    observationScope.claim = completion;
    observationScope.completion = completion;
    observationScope.inFlight += 1;
    let sinkPromise;
    try {
      sinkPromise = Promise.resolve(observationSink(mapped));
    } catch (error) {
      observationScope.inFlight -= 1;
      markFailed(error);
      resolveCompletion(false);
      throw error; // 同步原值原样抛出
    }
    const callbackState = emitState('callback');
    (async () => {
      const sinkOk = await sinkPromise.then(() => true, (error) => { markFailed(error); return false; });
      await Promise.resolve(callbackState).catch((error) => { markFailed(error); });
      observationScope.inFlight -= 1; // 恰一次
      if (!sinkOk || observationScope.hasFailed || observationScope.revoked) {
        observationScope.committed = false;
        await emitState('fail');
        resolveCompletion(false);
        return;
      }
      // 工作事实结算后才发布终态：settle 快照必须是 true/0。
      observationScope.committed = true;
      const settleOk = await Promise.resolve(emitState('settle')).then(() => !observationScope.hasFailed, (error) => { markFailed(error); return false; });
      if (!settleOk || observationScope.hasFailed || observationScope.revoked) {
        observationScope.committed = false;
        resolveCompletion(false);
        return;
      }
      resolveCompletion(true);
    })();
    return completion;
  };

  // 同实例唯一收尾 owner：撤销/关闭接收，等待 completion 与已启动状态队列，
  // 再排空此期间必然新增的终态通知；幂等，重复调用返回同一 promise。
  observationScope.finalize = () => {
    if (observationScope.finalizePromise !== null) return observationScope.finalizePromise;
    observationScope.revoked = true;
    observationScope.committed = false;
    observationScope.finalizePromise = (async () => {
      const revokeQueued = emitState('revoke');
      await Promise.allSettled([observationScope.completion ?? Promise.resolve(), revokeQueued]);
      let previous;
      do { previous = observationScope.stateQueue; await previous; } while (previous !== observationScope.stateQueue);
      return true;
    })();
    return observationScope.finalizePromise;
  };
  ctx.effect(() => () => observationScope.finalize());
  // -------------------------------------------------------------------------

  const hooks = {
    listProjects: () => remoteQuery === null ? Promise.resolve(hostUnavailable) : remoteQuery.listProjects(),
    readProject: (input) => remoteQuery === null ? Promise.resolve(hostUnavailable) : remoteQuery.readProject(input.projectId),
    readProjectAvailability: (input) => remoteQuery === null ? Promise.resolve(hostUnavailable) : remoteQuery.readProjectAvailability(input.projectId),
    readProjectHandoff: (input) => remoteQuery === null ? Promise.resolve(hostUnavailable) : remoteQuery.readProjectHandoff(input.projectId),
    submitTextAction: (input) => remoteQuery === null ? Promise.resolve(hostUnavailable) : remoteQuery.submitTextAction(input),
    readTurnResult: (input) => remoteQuery === null ? Promise.resolve(hostUnavailable) : remoteQuery.readTurnResult(input),
    readBoundSession: (input) => remoteQuery === null ? Promise.resolve(hostUnavailable) : remoteQuery.readBoundSession(input),
    // R3-A：显式失败请求恢复（只读；原 input 由 host 封存 attempt 给出）。
    recoverFailedRequest: (input) => remoteQuery === null ? Promise.resolve(hostUnavailable) : remoteQuery.recoverFailedRequest(input),
    repairBoundMemory: (input) => remoteQuery === null ? Promise.resolve(hostUnavailable) : remoteQuery.repairBoundMemory(input),
    openPlay: (input) => remoteQuery === null ? Promise.resolve(hostUnavailable) : remoteQuery.openPlay(input),
    closePlay: (input) => remoteQuery === null ? Promise.resolve(hostUnavailable) : remoteQuery.closePlay(input),
    // R1 唯一活跃游玩：canonical controller 的重开/最近正文两个新钩子（host 按 imported 身份路由）。
    reopenPlay: (input) => remoteQuery === null ? Promise.resolve(hostUnavailable) : remoteQuery.carrierReopenPlay(input),
    readLatestTurn: (input) => remoteQuery === null ? Promise.resolve(hostUnavailable) : remoteQuery.carrierReadLatestTurnResult(input),
    // CL-IMPORT-ACTION-FIX-140：导入动作转发到既有 remote-query 的 importSource；Remote 未就绪时保留原 hostUnavailable。
    importSource: (input) => remoteQuery === null ? Promise.resolve(hostUnavailable) : remoteQuery.importSource(input),
    // CL-DRAFT-ACTION-INTEGRATION-1752：把 C03 draft.set 动作转发到既有 remote-query；未就绪保留原 hostUnavailable。
    draftActions: (input) => remoteQuery === null ? Promise.resolve(hostUnavailable) : remoteQuery.draftActions(input),
    // CL-INT-001：兼容说明（纯数据）。Remote 未就绪时明确 hostUnavailable，不伪造空成功。
    enterAuthorWorkbench: (input) => remoteQuery === null ? Promise.resolve(hostUnavailable) : remoteQuery.enterAuthorWorkbench(input),
    authorWorkbenchGetState: (input) => remoteQuery === null ? Promise.resolve(hostUnavailable) : remoteQuery.authorWorkbenchGetState(input),
    proposeAuthorWorkbench: (input) => remoteQuery === null ? Promise.resolve(hostUnavailable) : remoteQuery.proposeAuthorWorkbench(input),
    reviseAuthorWorkbench: (input) => remoteQuery === null ? Promise.resolve(hostUnavailable) : remoteQuery.reviseAuthorWorkbench(input),
    rejectAuthorWorkbench: (input) => remoteQuery === null ? Promise.resolve(hostUnavailable) : remoteQuery.rejectAuthorWorkbench(input),
    confirmAuthorWorkbench: (input) => remoteQuery === null ? Promise.resolve(hostUnavailable) : remoteQuery.confirmAuthorWorkbench(input),
    reconcileAuthorWorkbench: (input) => remoteQuery === null ? Promise.resolve(hostUnavailable) : remoteQuery.reconcileAuthorWorkbench(input),
    closeAuthorWorkbench: (input) => remoteQuery === null ? Promise.resolve(hostUnavailable) : remoteQuery.closeAuthorWorkbench(input),    readCompatibility: (input) => remoteQuery === null ? Promise.resolve(hostUnavailable) : remoteQuery.readCompatibility(input),
    // R9 native generation: two explicit stages over the same Remote; unready host keeps hostUnavailable.
    prepareNativeGeneration: (input) => remoteQuery === null ? Promise.resolve(hostUnavailable) : remoteQuery.prepareNativeGeneration(input),
    buildNativeGeneration: (input) => remoteQuery === null ? Promise.resolve(hostUnavailable) : remoteQuery.buildNativeGeneration(input)
  };

  // 本域新增：作品导入/分发/关开旅程的同形钩子；Remote 未就绪时保留原 hostUnavailable，不伪造成功。
  // R1：Section 不再自己渲染 play 面；「开始/继续」改走 canonical controller 的 openCarrierPlay/
  // continueCarrierPlay（同一 ComposeFacts/iframe 消费），只把是否已进入共同游玩区回报给 Section。
  let panelController = null;
  const carrierOpenEnvelope = (ok) => ok
    ? Object.freeze({ ok: true, value: Object.freeze({ opened: true }) })
    : Object.freeze({ ok: false, error: Object.freeze({ code: 'CREATOR_PANEL_UNAVAILABLE', message: 'Carrier play was not opened' }) });
  const carrierJourneyHooks = {
    importPreview: (input) => remoteQuery === null ? Promise.resolve(hostUnavailable) : remoteQuery.carrierImportPreview(input),
    importSave: (input) => remoteQuery === null ? Promise.resolve(hostUnavailable) : remoteQuery.carrierImportSave(input),
    works: () => remoteQuery === null ? Promise.resolve(hostUnavailable) : remoteQuery.carrierWorks(),
    playOpen: (input) => remoteQuery === null ? Promise.resolve(hostUnavailable) : remoteQuery.carrierPlayOpen(input),
    playReopen: (input) => remoteQuery === null ? Promise.resolve(hostUnavailable) : remoteQuery.carrierPlayReopen(input),
    playClose: (input) => remoteQuery === null ? Promise.resolve(hostUnavailable) : remoteQuery.carrierPlayClose(input),
    submit: (input) => remoteQuery === null ? Promise.resolve(hostUnavailable) : remoteQuery.carrierSubmit(input),
    // legacy journey controller 的「读取确认」（精确 turnRequestId）。
    readTurn: (input) => remoteQuery === null ? Promise.resolve(hostUnavailable) : remoteQuery.carrierReadTurn(input),
    // legacy journey controller 的「重开/重建后读最近正文」（权威 latest-cursor，不猜 requestId）。
    readLatestTurn: (input) => remoteQuery === null ? Promise.resolve(hostUnavailable) : remoteQuery.carrierReadLatestTurn(input),
    sources: () => remoteQuery === null ? Promise.resolve(hostUnavailable) : remoteQuery.carrierSources(),
    exportWork: (input) => remoteQuery === null ? Promise.resolve(hostUnavailable) : remoteQuery.carrierExport(input),
    // R1 唯一活跃游玩入口：开始/继续都进入同一 canonical controller 的 active play。
    // R2：成功判定必须核**本次请求的身份**（project/version/instance 与 play 一致），
    // 拒绝切换时旧 carrier 仍在也不得误报“已打开”。
    openCarrierPlay: async ({ projectId, versionId } = {}) => {
      if (panelController === null || remoteQuery === null) return hostUnavailable;
      const state = await panelController.openCarrierPlay({ projectId, versionId });
      const carrier = state.carrier ?? null;
      const play = state.play ?? null;
      return carrierOpenEnvelope(carrier !== null && carrier.projectId === projectId
        && carrier.versionId === versionId && typeof carrier.instanceId === 'string'
        && play?.status === 'ok' && play.projectId === projectId && play.instanceId === carrier.instanceId);
    },
    continueCarrierPlay: async ({ projectId, versionId, instanceId } = {}) => {
      if (panelController === null || remoteQuery === null) return hostUnavailable;
      const state = await panelController.continueCarrierPlay({ projectId, versionId, instanceId });
      const carrier = state.carrier ?? null;
      const play = state.play ?? null;
      return carrierOpenEnvelope(carrier !== null && carrier.projectId === projectId
        && carrier.versionId === versionId && carrier.instanceId === instanceId
        && play?.status === 'ok' && play.projectId === projectId && play.instanceId === instanceId);
    }
  };

  const templateEditorRpc = input => remoteQuery === null || typeof remoteQuery.templateEditor !== 'function'
    ? Promise.resolve(hostUnavailable) : remoteQuery.templateEditor(input);
  const iframeRpc = input => remoteQuery === null ? Promise.resolve(hostUnavailable) : remoteQuery.iframeHost(input);
  const cumulativeRpc = input => remoteQuery === null ? Promise.resolve(hostUnavailable) : remoteQuery.cumulativeIframeHost(input);
  // multi-ui-runtime-2320：carrier 多面板 RPC 的客户端装配。Remote 未就绪、或本代 remote-query
  // 尚未提供 carrierIframePanels 时，一律返回既有 hostUnavailable 形状（不抛、不伪造面板）。
  // 该函数被注入 Panel 后 Panel 再传给 IframeHostSection；未注入时不启用多面板路径。
  const carrierPanelsRpc = input => {
    if (remoteQuery === null) return Promise.resolve(hostUnavailable);
    if (typeof remoteQuery.carrierIframePanels !== 'function') return Promise.resolve(hostUnavailable);
    return remoteQuery.carrierIframePanels(input);
  };
  const controller = createController(hooks);
  panelController = controller;
  ctx.effect(() => () => controller.dispose());
  controller.setHostAvailable(false);
  void controller.refresh();

  ctx.inject(['remote'], (scoped) => {
    const remote = scoped.get('remote');
    if (remote === undefined) return;
    const current = createRemoteQuery({
      remote,
      resolve: (key) => scoped.get(`remote.${key}`),
      onDiagnostic: (event) => {
        diagnostics.push(event);
      }
    });
    remoteQuery = current;
    let active = true;
    // The first list must not race the Remote namespace mount. Wait for the
    // official mount readiness (no timer/retry): only then expose host
    // availability and trigger the initial refresh. A failure stays an
    // unavailable host; it is not converted to an empty/success list.
    void current.ready().then((mounted) => {
      if (!active || remoteQuery !== current) return;
      if (mounted !== true) {
        // Mount failed. Do not fabricate a successful first read, but also do
        // not permanently latch hostAvailable=false: keep the host surface
        // available so the existing explicit refresh can retry the official
        // mount. There is no timer, automatic retry, or empty/success list here.
        controller.setHostAvailable(true);
        return;
      }
      controller.setHostAvailable(true);
      void controller.refresh();
    });
    return () => {
      active = false;
      const currentAtDispose = remoteQuery;
      remoteQuery = null;
      controller.setHostAvailable(false);
      if (currentAtDispose !== null) void currentAtDispose.resetMount();
    };
  });

  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
    name: 'sidebar.panellist',
    id: panelId,
    order: 50,
    locale: ns,
    label: () => t('panel.title')
  }, PanelIcon));

  ctx.slots.inject('main', () => ctx.slots.register({
    name: 'main',
    key: panelId,
    locale: ns,
    // 默认（未配置 sink）不注入回调，保持原 Panel 行为不变。
    inject: () => (observationSink === null ? { controller, iframeRpc, cumulativeRpc, carrierJourney: carrierJourneyHooks, carrierPanelsRpc, templateEditorRpc } : { controller, iframeRpc, cumulativeRpc, carrierJourney: carrierJourneyHooks, carrierPanelsRpc, templateEditorRpc, onPanelObservation: receivePanelObservation })
  }, Panel));

  emitState('install');
  return Object.freeze({ controller, receivePanelObservation, observationScope });
}


/** D020：入口绑定的解析（缺失 / 原始查找异常 / 已配置但坏形状分开）。 */
export function resolvePanelObservationBinding(ctx) {
  let value;
  try {
    value = ctx === null || typeof ctx?.get !== 'function' ? undefined : ctx.get('creatorPanelObservationBinding', false);
  } catch (error) {
    return Object.freeze({ status: 'error', code: 'CREATOR_PANEL_OBSERVATION_LOOKUP_FAILED', error });
  }
  if (value === undefined) return Object.freeze({ status: 'absent' });
  if (value === null || typeof value !== 'object') {
    return Object.freeze({ status: 'error', code: 'CREATOR_PANEL_OBSERVATION_BINDING_INVALID', reason: 'binding must be an object' });
  }
  if (typeof value.sink !== 'function') return Object.freeze({ status: 'error', code: 'CREATOR_PANEL_OBSERVATION_BINDING_INVALID', reason: 'sink must be a function' });
  const scope = value.scope;
  if (scope === null || typeof scope !== 'object') return Object.freeze({ status: 'error', code: 'CREATOR_PANEL_OBSERVATION_BINDING_INVALID', reason: 'scope must be an object' });
  for (const key of ['runId', 'projectId', 'observer']) {
    if (typeof scope[key] !== 'string' || scope[key] === '') return Object.freeze({ status: 'error', code: 'CREATOR_PANEL_OBSERVATION_BINDING_INVALID', reason: `${key} must be a non-empty string` });
  }
  return Object.freeze({ status: 'ok', sink: value.sink, scope: Object.freeze({ runId: scope.runId, projectId: scope.projectId, observer: scope.observer }), onState: typeof value.onState === 'function' ? value.onState : null, release: typeof value.release === 'function' ? value.release : null });
}

/** 每安装实例至多一次清理；返回显式 tag：ok / error / pending（promise 结算到同一 tag）。 */
export function releasePanelObservationBinding(record) {
  if (record === null || typeof record !== 'object') return Object.freeze({ state: 'ok', value: null });
  if (record.released === true) return record.releaseTag;
  record.released = true;
  if (typeof record.release !== 'function') { const tag = Object.freeze({ state: 'ok', value: null }); record.releaseTag = tag; return tag; }
  try {
    const result = record.release(record.installed);
    if (result !== null && typeof result === 'object' && typeof result.then === 'function') {
      const pending = { state: 'pending' };
      record.releaseTag = pending;
      pending.promise = Promise.resolve(result).then(
        (value) => { const done = Object.freeze({ state: 'ok', value }); record.releaseTag = done; return done; },
        (error) => { const failed = Object.freeze({ state: 'error', error }); record.releaseTag = failed; return failed; }
      );
      return pending;
    }
    const tag = Object.freeze({ state: 'ok', value: result });
    record.releaseTag = tag;
    return tag;
  } catch (error) {
    const tag = Object.freeze({ state: 'error', error });
    record.releaseTag = tag;
    return tag;
  }
}






/** 供入口收尾者调用：同实例撤销/排空/等待，幂等。 */
export function finalizeObservationScope(scope) {
  if (scope === null || typeof scope !== 'object' || typeof scope.finalize !== 'function') return Promise.resolve();
  return scope.finalize();
}
