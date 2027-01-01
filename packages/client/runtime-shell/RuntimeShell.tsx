import { runtimeLabel } from './runtime-registry.mjs';
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createRuntimeShellController, RUNTIME_LABELS, workKey } from './controller.mjs';
import { createRuntimeHttpService } from './transport.mjs';
import { nativeViewUrl } from './view-policy.mjs';
import { WorksStage } from './WorksStage.tsx';
import styles from './runtime-shell.css';

const STATE = { ready: '已就绪', starting: '正在启动', stopped: '未启动', error: '发生故障' };
const ACTION = { open: '打开', openManager: '打开原生管理', recoverManager: '恢复原生管理', closeManager: '保存原生管理', close: '保存并关闭', confirmOpen: '确认原生定位', listWorks: '读取作品', getStatus: '查询状态', listSessions: '读取会话', frameLoad: '加载界面' };

function WorkCover({ work }: any) {
  const [failed, setFailed] = useState(false);
  useEffect(() => { setFailed(false); }, [work.coverUrl]);
  return <span className={`mrs-cover ${!work.coverUrl || failed ? 'is-missing' : ''}`}>
    {work.coverUrl && !failed ? <img src={work.coverUrl} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setFailed(true)} />
      : <><svg width="30" height="34" viewBox="0 0 30 34" fill="none" stroke="currentColor" strokeWidth="1.2" aria-hidden="true"><path d="M5 3h20v28H5zM9 3v28M13 10h8M13 14h6" /></svg><span>{failed ? '封面暂不可用' : '暂无封面'}</span></>}
  </span>;
}

function RuntimeError({ error, retry }: any) {
  if (!error) return null;
  return <div className="mrs-error" role="alert" data-error-operation={error.operation} data-runtime={error.runtimeId ?? undefined}>
    <strong>{runtimeLabel(error.runtimeId) ?? '客户端'} · {ACTION[error.operation] ?? error.operation}失败</strong>
    <p>{error.message}</p><code>{error.code}</code>
    {retry && <button type="button" onClick={retry}>重新读取</button>}
  </div>;
}

function NativeView({ active, controller }: any) {
  let url;
  try { url = nativeViewUrl(active.view.url, typeof location === 'undefined' ? null : location.origin); }
  catch (error) { return <RuntimeError error={{ runtimeId: active.runtimeId, operation: 'frameLoad', code: 'NATIVE_ORIGIN_REJECTED', message: error.message }} />; }
  return <iframe className="mrs-native" src={url} title={`${runtimeLabel(active.runtimeId)} · ${active.title} · ${active.intent === 'edit' ? '高级编辑器' : '原生游玩区'}`}
    referrerPolicy="no-referrer" allow="clipboard-write; fullscreen"
    onLoad={() => controller.frameLoaded(active)} onError={() => controller.frameFailed()} />;
}

export function NativeManager({ manager, controller, busy, declaredAction, showFinishAction = true }: any) {
  if (manager.recoveryOnly) return <section className="mrs-manager" aria-label="原生管理恢复">
    <div className="mrs-activebar"><div><strong>{runtimeLabel(manager.runtimeId)} · 原生管理待退出</strong><span>{manager.recoveryError ? '打开回执未确认，原生服务可能仍保留管理预留' : '宿主仍保留原生管理，当前页面未重新挂载管理界面'}</span></div>
      {showFinishAction && <button type="button" data-workshop-action="recover-native-manager" disabled={busy} onClick={() => controller.recoverManager()}>恢复原生管理</button>}
      {showFinishAction && <button type="button" className={declaredAction ? 'btn-primary' : undefined} data-workshop-action={declaredAction} disabled={busy} onClick={() => controller.finishManager()}>保存并退出原生管理</button>}</div>
    <p className="mrs-load-state" role="status">页面刷新后请先恢复原生管理，再保存退出；未挂载的管理预留可直接退出。</p>
    <RuntimeError error={manager.recoveryError} />
  </section>;
  let url;
  try { url = nativeViewUrl(manager.url, typeof location === 'undefined' ? null : location.origin); }
  catch (error) { return <RuntimeError error={{ runtimeId: manager.runtimeId, operation: 'frameLoad', code: 'NATIVE_ORIGIN_REJECTED', message: error.message }} />; }
  return <section className="mrs-manager" aria-label="原生作品与连接管理">
    <div className="mrs-activebar"><div><strong>{runtimeLabel(manager.runtimeId)} · 原生管理</strong><span>导入、创建作品或设置模型连接</span></div>
      {showFinishAction && <button type="button" className={declaredAction ? 'btn-primary' : undefined} data-workshop-action={declaredAction} disabled={busy} onClick={() => controller.finishManager()}>保存并退出原生管理</button>}</div>
    <p className="mrs-load-state">请先在下方原生界面完成保存，再返回作品库。</p>
    <iframe className="mrs-native" src={url} title={`${runtimeLabel(manager.runtimeId)} · 原生作品与连接管理`} referrerPolicy="no-referrer" allow="clipboard-write; fullscreen" />
  </section>;
}

/** 挂到现有客户端；service 可为同形状 Remote 或本域 HTTP service，不创建第二个 React。 */
export function RuntimeShell({ service, controller: suppliedController, storage, onDiagnostic, legacyEditor, runtimeIds, showEmptyStage = true, drawerMode = false, gallery = false, recentKeys = [], visible = true, gallerySeed, workshopRuntime, openWorkshopEditor, workshopFeedback, openRecoveryForWork }: any) {
  const [controller] = useState(() => suppliedController ?? createRuntimeShellController({
    service: service ?? createRuntimeHttpService(),
    // 浏览器可能在访问 localStorage 属性本身时拒绝；访问留给 controller 的错误边界。
    storage: storage ?? {
      getItem: key => globalThis.localStorage?.getItem(key),
      setItem: (key, value) => globalThis.localStorage?.setItem(key, value),
    }, onDiagnostic, runtimeIds,
  }));
  const view = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
  const enabledRuntimeIds = view.runtimeIds;
  const [filter, setFilter] = useState('all');
  const [query, setQuery] = useState('');
  const [galleryQuery, setGalleryQuery] = useState('');
  const [workshopChoice, setWorkshopChoice] = useState<{ runtimeId: string; workId: string }>();
  const [lostWorkshopRuntime, setLostWorkshopRuntime] = useState<string>();
  const [workshopSection, setWorkshopSection] = useState<{ runtimeId: string; key: 'edit' | 'manager' }>();
  const workshopTitle = useRef<HTMLHeadingElement>(null);
  const workshopWasNative = useRef(false);
  const [sessionId, setSessionId] = useState('');
  const [drawerSession, setDrawerSession] = useState<{ workKey: string; sessionId: string; newRecovery?: object } | null>(null);
  const [resumePending, setResumePending] = useState(false);
  const [missingWorkKey, setMissingWorkKey] = useState('');
  const [libraryVisible, setLibraryVisible] = useState(true);
  const [legacyVisible, setLegacyVisible] = useState(false);
  const [reloadConfirm, setReloadConfirm] = useState(false);
  // 此组件不拥有原生服务生命周期；订阅由 useSyncExternalStore 回收。
  // 不在 effect 重放清理时永久销毁 controller（React StrictMode 会重放挂载）。
  useEffect(() => { void controller.refresh(); }, [controller]);
  useEffect(() => { setSessionId(''); }, [view.selected?.runtimeId, view.selected?.workId]);
  const busy = Boolean(view.operation);
  const works = enabledRuntimeIds.flatMap(id => view.catalog[id].works)
    .filter(row => (filter === 'all' || row.runtimeId === filter) && `${row.title} ${row.description ?? ''}`.toLocaleLowerCase().includes(query.toLocaleLowerCase()));
  const galleryWorks = gallery ? enabledRuntimeIds.flatMap(id => view.catalog[id].works)
    .filter(row => `${row.title} ${row.description ?? ''}`.toLocaleLowerCase().includes(galleryQuery.trim().toLocaleLowerCase())) : [];
  useLayoutEffect(() => { if (gallerySeed) setGalleryQuery(''); }, [gallerySeed]);
  const authorCatalog = workshopRuntime ? view.catalog[workshopRuntime] : undefined;
  useLayoutEffect(() => {
    if (!workshopChoice || workshopChoice.runtimeId !== workshopRuntime || authorCatalog?.status !== 'ready' || authorCatalog.stale) return;
    if (!authorCatalog.works.some(work => work.workId === workshopChoice.workId && work.canEdit === true)) {
      setLostWorkshopRuntime(workshopRuntime);
      setWorkshopChoice(undefined);
    }
  }, [authorCatalog, workshopRuntime, workshopChoice]);
  const selected = view.selected;
  const selectedRuntime = selected?.runtimeId;
  // 固定实例只允许续档，状态读取失败不会改变 boot 的契约。
  const canCreateSession = (runtimeId: string) => runtimeId !== 'cooperative-rp-runtime'
    && view.catalog[runtimeId].runtime?.canCreate !== false;
  let playUnavailable: string | undefined;
  if (selectedRuntime && Array.isArray(view.playRuntimeIds)) {
    const capability = view.capabilities?.[selectedRuntime];
    if (!view.playRuntimeIds.includes(selectedRuntime)) playUnavailable = '此运行系统当前未开放统一游玩。';
    else if (capability === undefined) playUnavailable = '正在确认此运行系统的游玩状态…';
    else if (capability === false) playUnavailable = view.capabilityErrors?.[selectedRuntime]
      ? '暂时无法读取游玩状态，请刷新目录与状态。'
      : '此运行系统当前未开放统一游玩。';
  }
  const unknownOpen = openRecoveryForWork ? openRecoveryForWork(view, selected) : view.uncertainOpen;
  const recoveringSelected = unknownOpen && selected?.runtimeId === unknownOpen.runtimeId && selected?.workId === unknownOpen.workId;
  const newRecovery = drawerMode && recoveringSelected && unknownOpen.intent === 'new' ? unknownOpen : undefined;
  const active = view.active;
  const manager = view.manager;
  const hasNative = Boolean(active || manager);
  useEffect(() => { setLibraryVisible(!hasNative); }, [hasNative]);
  useEffect(() => { setReloadConfirm(false); }, [active?.runtimeId, active?.workId, active?.sessionId]);
  useLayoutEffect(() => {
    if (!workshopRuntime) { workshopWasNative.current = false; return; }
    if (workshopWasNative.current !== hasNative) {
      workshopWasNative.current = hasNative;
      if (visible && document.activeElement === document.body) workshopTitle.current?.focus({ preventScroll: true });
    }
  }, [workshopRuntime, hasNative, visible]);
  const lastSession = selected && view.last?.runtimeId === selected.runtimeId && view.last?.workId === selected.workId
    ? view.sessions.find(row => row.sessionId === view.last.sessionId) : null;
  const recoverySessionId = recoveringSelected && unknownOpen.intent === 'resume' ? unknownOpen.sessionId : null;
  const recoveryInList = Boolean(recoverySessionId && view.sessions.some(row => row.sessionId === recoverySessionId));
  const selectionKey = selected ? workKey(selected) : '';
  const selectedCatalog = selectedRuntime ? view.catalog[selectedRuntime] : null;
  const drawerTargetReady = !drawerMode || selectedCatalog?.status === 'ready' && selectedCatalog.runtime?.state === 'ready';
  const targetBlocked = busy || Boolean(manager) || !drawerTargetReady || Boolean(selectedCatalog?.stale);
  const playBlocked = targetBlocked || Boolean(playUnavailable);
  const listedSelection = drawerMode ? selectedCatalog?.works.find(row => workKey(row) === selectionKey) : undefined;
  const selectedDetail = listedSelection ?? selected;
  const canEditSelected = drawerMode ? listedSelection?.canEdit === true : selected?.canEdit;
  const workMissing = drawerMode && selected && selectedCatalog?.status === 'ready' && !selectedCatalog.stale && !listedSelection;
  const needsReselection = drawerMode && Boolean(selectionKey) && (workMissing || missingWorkKey === selectionKey);
  useLayoutEffect(() => {
    if (workMissing) setMissingWorkKey(selectionKey);
  }, [selectionKey, workMissing]);
  useEffect(() => setDrawerSession(null), [selectionKey]);
  const chosenSession = drawerMode
    ? (drawerSession?.workKey === selectionKey && drawerSession?.newRecovery === newRecovery ? drawerSession.sessionId : '') : sessionId;
  const chosenInList = view.sessions.some(row => row.sessionId === chosenSession);
  const chosenMissing = Boolean(drawerMode && chosenSession && !chosenInList);
  const defaultSession = drawerMode && view.sessions.length > 1 ? '' : view.sessions[0]?.sessionId;
  const actualSession = chosenInList ? chosenSession : chosenMissing ? ''
    : (newRecovery ? '' : recoverySessionId ? (recoveryInList ? recoverySessionId : '') : lastSession?.sessionId || defaultSession || '');
  const resume = async () => {
    if (!drawerMode) { await controller.open('resume', actualSession); return; }
    if (!actualSession || playBlocked || resumePending || controller.getSnapshot().operation) return;
    setResumePending(true);
    try { await controller.open('resume', actualSession); }
    finally { setResumePending(false); }
  };
  const sessionLabels = new Map();
  if (drawerMode) for (const row of view.sessions) {
    const label = row.title || row.sessionId;
    sessionLabels.set(label, (sessionLabels.get(label) ?? 0) + 1);
  }
  const statuses = <div className="mrs-statuses" aria-label="运行系统状态">
    {enabledRuntimeIds.map(id => <div key={id} data-runtime={id} data-state={view.catalog[id].runtime?.state ?? 'unknown'}>
      <strong>{runtimeLabel(id)}</strong><span>{STATE[view.catalog[id].runtime?.state] ?? (view.catalog[id].status === 'loading' ? '正在读取' : '状态未知')}</span>
      {view.catalog[id].stale && <span>目录为上次读取</span>}
      {(view.catalog[id].runtime?.nativeHomeUrl || view.catalog[id].runtime?.managerOpenRequired === true)
        ? <button className="mrs-quiet" type="button" disabled={busy || Boolean(manager) || view.catalog[id].runtime?.state !== 'ready' || (drawerMode && view.catalog[id].status === 'loading')} onClick={() => controller.openManager(id)}>管理{runtimeLabel(id)}作品与连接</button>
        : canCreateSession(id) && <small>原生管理入口尚未接入</small>}
    </div>)}
  </div>;
  const diagnostics =
    <details className="mrs-diagnostics"><summary>运行诊断</summary><div>
      {(hasNative || gallery) && statuses}
      {gallery && <button className="mrs-quiet" type="button" disabled={enabledRuntimeIds.some(id => view.catalog[id].status === 'loading')} onClick={() => controller.refresh()}>刷新目录与状态</button>}
      {enabledRuntimeIds.map(id => <p key={id}><strong>{runtimeLabel(id)}</strong>{view.catalog[id].runtime?.version && <> · {view.catalog[id].runtime.version}</>}{view.catalog[id].runtime?.message && <> · {view.catalog[id].runtime.message}</>}</p>)}
      {active && <><dl className="mrs-identity"><dt>作品</dt><dd>{active.workId}</dd>{active.sessionId && <><dt>会话</dt><dd>{active.sessionId}</dd></>}</dl>
        <p className="mrs-load-state">{active.status === 'mounting' ? '正在等待原生界面确认作品与会话定位…' : active.frameLoaded ? '原生界面文档已载入；模型连接与生成状态请见下方原生界面。' : '正在载入原生界面…'}</p></>}
    </div></details>;
  const runtimeFeedback = <>
    {enabledRuntimeIds.map(id => <RuntimeError key={id} error={view.catalog[id].error} retry={() => controller.refresh()} />)}
    <RuntimeError error={view.error} retry={view.error?.operation === 'confirmOpen' && active ? () => controller.frameLoaded(active) : undefined} />
    {view.notice && <p role="status" className="mrs-notice">{view.notice}</p>}
  </>;
  const choose = work => {
    if (drawerMode && workKey(work) === missingWorkKey) { setMissingWorkKey(''); setDrawerSession(null); }
    void controller.select(work);
  };
  const loading = enabledRuntimeIds.some(id => view.catalog[id].status === 'loading');
  const empty = (q: string) => q ? '没有匹配的作品，试试其他名称。' : loading ? '正在读取原生作品库…' : enabledRuntimeIds.some(id => view.catalog[id].status === 'error') ? '目录尚未读全。请检查上方错误后重新读取。' : '这里还没有作品。请先在对应原生系统中导入或创建作品。';
  const selection = selected && <section className="mrs-selection" aria-label="作品操作">
          <p className="mrs-selection-system">{runtimeLabel(selected.runtimeId)}{gallery && selectedCatalog?.stale && ' · 上次读取'}</p>{!gallery && <h2>{selectedDetail.title}</h2>}
          {selectedDetail.description && <p className="mrs-selection-description">{selectedDetail.description}</p>}
          {needsReselection ? <p role="status">{workMissing ? '刚才选中的作品已不在最新目录中，请从列表重新选择。' : '请从最新目录重新选择这部作品，再读取它的会话。'}</p> : <>
          <RuntimeError error={view.sessionsError} retry={recoveringSelected ? undefined : () => controller.select(selected)} />
          {recoveringSelected && <button className="mrs-quiet" type="button" disabled={busy || view.sessionsStatus === 'loading'} onClick={() => controller.select(selected)}>读取已有会话</button>}
          {newRecovery && view.sessionsStatus === 'ready' && <p role="status">新开的会话结果还未确认。请选择要继续的会话；如果没找到，请再次读取已有会话。</p>}
          {view.sessionsStatus === 'loading' && <p role="status">正在读取原生会话…</p>}
          {playUnavailable && <p role="status">{playUnavailable}</p>}
          {!drawerTargetReady && !playUnavailable && !selectedCatalog?.stale && <p role="status">{selectedCatalog?.status === 'loading'
            ? '正在确认目标运行系统的状态…' : '目标运行系统尚未就绪，可刷新目录与状态。'}</p>}
          {view.sessionsStatus === 'ready' && (chosenMissing
            ? <p role="status">刚才选中的会话不在最新列表中，请重新选择。</p>
            : recoverySessionId && !recoveryInList && <p role="status">目录中未找到上次待确认的会话。可重新读取，或明确选择另一份会话。</p>)}
          {view.sessionsStatus === 'ready' && (view.sessions.length ? <div className="mrs-resume">
            <label>已有会话<select aria-label="已有会话" value={actualSession} onChange={event => drawerMode
              ? setDrawerSession({ workKey: selectionKey, sessionId: event.target.value, newRecovery }) : setSessionId(event.target.value)}>
              {(drawerMode || recoverySessionId && !recoveryInList) && <option value="" disabled>{recoverySessionId && !recoveryInList ? '请选择另一份会话' : '请选择要继续的会话'}</option>}
              {view.sessions.map(row => <option key={row.sessionId} value={row.sessionId}>{row.title || row.sessionId}{sessionLabels.get(row.title || row.sessionId) > 1 ? ` · ${row.sessionId}` : ''}{row.sessionId === lastSession?.sessionId ? ' · 上次打开' : ''}</option>)}</select></label>
            <button className="mrs-primary" type="button" disabled={!resumePending && (!actualSession || playBlocked)} aria-disabled={resumePending || undefined}
              onKeyDown={drawerMode ? event => { if (event.repeat && (event.key === 'Enter' || event.key === ' ')) event.preventDefault(); } : undefined}
              onClick={() => void resume()}>继续所选会话</button>
          </div> : <p>此作品暂无已有会话。</p>)}
          <div className="mrs-secondary-actions">{canCreateSession(selected.runtimeId) && <button className={!view.sessions.length ? 'mrs-primary' : ''} type="button" disabled={playBlocked || Boolean(unknownOpen)} onClick={() => controller.open('new')}>新开会话</button>}
          {canEditSelected && <button className="mrs-quiet" type="button" disabled={targetBlocked} onClick={() => controller.open('edit')}>高级编辑</button>}</div>
          </>}
        </section>;
  const nativeStage = (hasNative || showEmptyStage) && <main className={`mrs-stage ${hasNative || busy ? '' : 'is-idle'}`} aria-label="原生运行区域" aria-busy={busy}>
    {manager ? <NativeManager manager={manager} controller={controller} busy={busy} /> : active ? <>
      <div className="mrs-activebar"><div><strong>{active.title}</strong><span>{runtimeLabel(active.runtimeId)} · {active.intent === 'edit' ? '高级编辑' : '原生游玩'}</span></div>
        <button type="button" disabled={busy} onClick={() => controller.close()}>保存并关闭</button>
      </div>
      {active.intent === 'edit' && <p>先在下方原生编辑器保存或取消编辑，再保存并关闭。</p>}
      {(busy || active.status === 'mounting') && <p className="mrs-pending-state" role="status">{busy ? `${ACTION[view.operation.name] ?? '操作'}中，请稍候…` : '正在等待原生界面确认作品与会话定位…'}</p>}
      {view.error && !busy && <div className="mrs-recovery">
        {reloadConfirm ? <><p>重载会回到此会话已保存的数据，尚未保存的页面输入可能丢失。请优先重试保存并关闭。</p><button type="button" onClick={() => { controller.reloadNative(); setReloadConfirm(false); }}>确认重载此会话</button><button type="button" onClick={() => setReloadConfirm(false)}>保留当前界面</button></>
          : <button type="button" onClick={() => setReloadConfirm(true)}>重载原生界面…</button>}
      </div>}
      <NativeView key={`${active.runtimeId}:${active.workId}:${active.sessionId}:${active.intent}:${active.reload ?? 0}`} active={active} controller={controller} />
    </> : <div className="mrs-welcome"><h2>{busy ? '正在打开原生界面…' : '让作品保持原来的样子'}</h2><p>从左侧选择作品，新开会话或继续已有会话。原生输入、作品界面和高级编辑器会在这里打开。</p>{!busy && <p>切换作品前会先等待当前运行系统确认保存并关闭。</p>}</div>}
  </main>;
  if (workshopRuntime) {
    const nativeRuntime = manager?.runtimeId ?? active?.runtimeId ?? workshopRuntime;
    const catalog = view.catalog[workshopRuntime];
    const withEditor = catalog.works.filter(work => work.canEdit === true);
    const withManager = catalog.runtime?.managerOpenRequired === true || Boolean(catalog.runtime?.nativeHomeUrl);
    const ready = catalog.status === 'ready' && catalog.runtime?.state === 'ready' && !catalog.stale;
    const chosenWork = workshopChoice?.runtimeId === workshopRuntime ? withEditor.find(work => work.workId === workshopChoice.workId) : undefined;
    const lostWork = lostWorkshopRuntime === workshopRuntime;
    const selectedSection = workshopSection?.runtimeId === workshopRuntime ? workshopSection.key : undefined;
    const editing = withEditor.length > 0 && (selectedSection !== 'manager' || !withManager);
    const actionPrefix = view.play ? '保存当前游玩并' : '';
    const editWork = async () => {
      const snapshot = controller.getSnapshot(), row = snapshot.catalog[workshopRuntime];
      const exact = chosenWork && row?.works.find(work => workKey(work) === workKey(chosenWork) && work.canEdit === true);
      if (!exact || row.status !== 'ready' || row.stale || row.runtime?.state !== 'ready' || snapshot.operation || snapshot.active || snapshot.manager) return;
      // select publishes the exact current catalog identity synchronously; session listing is not an edit prerequisite.
      void controller.select(exact);
      if (controller.getSnapshot().selected !== exact) return;
      await openWorkshopEditor('edit');
    };
    return <section className="multi-runtime-shell od-workshop" aria-label={`${runtimeLabel(nativeRuntime)}工坊`}>
      <style>{styles}</style>
      <header className="workshop-section-header">
        <div><p>工坊</p><h1 ref={workshopTitle} tabIndex={-1}>{runtimeLabel(nativeRuntime)}</h1></div>
        {!hasNative && (withEditor.length > 0 || withManager) && <div className="subtab-bar" role="group" aria-label="工坊入口">
          {withEditor.length > 0 && <button className="subtab-btn" type="button" aria-pressed={editing} disabled={busy} onClick={() => setWorkshopSection({ runtimeId: workshopRuntime, key: 'edit' })}>原生编辑</button>}
          {withManager && <button className="subtab-btn" type="button" aria-pressed={!editing} disabled={busy} onClick={() => setWorkshopSection({ runtimeId: workshopRuntime, key: 'manager' })}>原生管理</button>}
        </div>}
      </header>
      {workshopFeedback}
      {runtimeFeedback}
      {hasNative ? nativeStage : <div className="workshop-section-body">
        {editing ? <div className="clean-panel">
          <label>选择作品<select value={chosenWork?.workId ?? ''} onChange={event => { setLostWorkshopRuntime(undefined); setWorkshopChoice({ runtimeId: workshopRuntime, workId: event.target.value }); }} disabled={busy}>
            <option value="" disabled>请选择要编辑的作品</option>
            {withEditor.map(work => <option key={workKey(work)} value={work.workId}>{work.title}{withEditor.some(other => other !== work && other.title === work.title) ? ` · ${work.workId}` : ''}</option>)}
          </select></label>
          {lostWork && <p role="status">刚才选中的作品已不可编辑，请从当前目录重新选择。</p>}
          <button className="mrs-primary" type="button" disabled={!chosenWork || !ready || busy} onClick={() => void editWork()}>{actionPrefix}打开高级编辑</button>
        </div> : withManager ? <div className="clean-panel">
          <p>在{runtimeLabel(workshopRuntime)}的原生界面管理作品与连接。</p>
          <button className="mrs-primary" type="button" disabled={!ready || busy} onClick={() => void controller.openManager(workshopRuntime)}>{actionPrefix}打开原生管理</button>
        </div> : <p role="status">当前目录没有可打开的原生编辑或管理入口。</p>}
        {!ready && (withEditor.length > 0 || withManager) && <p role="status">运行系统尚未就绪，或作品目录需要更新。</p>}
        <button className="mrs-quiet" type="button" disabled={busy || loading} onClick={() => controller.refresh()}>刷新目录与状态</button>
      </div>}
    </section>;
  }
  if (gallery) return <section className="multi-runtime-shell is-browsing" data-region="multi-runtime-shell" aria-label="运行系统作品库">
    <style>{styles}</style>
    {runtimeFeedback}
    <WorksStage key={gallerySeed?.key ?? 'library'} seed={gallerySeed} works={galleryWorks} runtimeIds={enabledRuntimeIds} recent={recentKeys} query={galleryQuery} setQuery={setGalleryQuery} choose={choose}
      artwork={work => <WorkCover work={work} />} details={selection} busy={busy || hasNative} loading={view.sessionsStatus === 'loading'} empty={empty(galleryQuery.trim())} visible={visible} />
    {diagnostics}
  </section>;
  return <section className={`multi-runtime-shell ${hasNative ? 'is-playing' : 'is-browsing'}`} data-region="multi-runtime-shell" aria-label="运行系统作品库">
    <style>{styles}</style>
    <header className="mrs-header">
      <div><h1>作品库</h1>{!hasNative && <p>选作品，回到它自己的世界。</p>}</div>
      <nav aria-label="作品导航">
        {hasNative && <button type="button" aria-pressed={libraryVisible} onClick={() => setLibraryVisible(value => !value)}>{libraryVisible ? '收起作品库' : '展开作品库'}</button>}
        {legacyEditor && <button type="button" aria-pressed={legacyVisible} onClick={() => setLegacyVisible(value => !value)}>制作工作台</button>}
        <button className="mrs-quiet" type="button" disabled={loading} onClick={() => controller.refresh()}>刷新目录与状态</button>
      </nav>
    </header>
    {!hasNative && statuses}
    {diagnostics}
    {runtimeFeedback}
    {legacyVisible && legacyEditor && <section aria-label="原制作工作台">{legacyEditor}</section>}
    <div className={`mrs-layout ${hasNative ? 'has-native' : ''} ${libraryVisible ? 'library-open' : ''}`}>
      {(libraryVisible || !hasNative) && <aside className="mrs-library" aria-label="选择作品与会话">
        <div className="mrs-filters">
          <label>运行系统<select aria-label="运行系统" value={filter} onChange={event => setFilter(event.target.value)}><option value="all">全部作品</option>{enabledRuntimeIds.map(id => <option key={id} value={id}>{runtimeLabel(id)}</option>)}</select></label>
          <label>查找作品<input aria-label="查找作品" type="search" value={query} placeholder="作品名称或简介" onChange={event => setQuery(event.target.value)} /></label>
        </div>
        <div className={`mrs-library-body ${selected ? 'has-selection' : ''}`}><div>
        <ul className="mrs-works" aria-label="作品列表">
          {works.map(work => <li key={workKey(work)}>
            <button type="button" className={drawerMode ? 'drawer-item' : undefined} disabled={busy} aria-current={selected && workKey(selected) === workKey(work) ? 'true' : undefined}
              onClick={() => choose(work)} data-work-id={work.workId} data-runtime={work.runtimeId}>
              <WorkCover work={work} /><span className="mrs-book-copy"><strong title={work.title}>{work.title}</strong><small>{runtimeLabel(work.runtimeId)}{view.catalog[work.runtimeId].stale ? ' · 上次读取' : ''}</small>
              {work.description && <span className="mrs-description">{work.description}</span>}</span>
            </button>
          </li>)}
        </ul>
        {!works.length && <p className="mrs-empty">{empty(query)}</p>}
        </div>
        {selection}
        </div>
      </aside>}
      {nativeStage}
    </div>
  </section>;
}
