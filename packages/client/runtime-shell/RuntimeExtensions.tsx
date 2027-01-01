import { useId, useRef, useState } from 'react';
import { OFFICIAL_RUNTIME_NAMES } from './official-runtime-names.mjs';
import { OriginalSystemRow, OriginalSystemsList, OriginalSystemsStatus } from './OriginalServicesPresentation.tsx';

const runtimeState = { ready: '已就绪', starting: '正在启动', stopped: '未启动', error: '发生故障' };
const extensionErrorMessage = error => error?.publicMessage ?? error?.message;

export function RuntimeExtensions({ view, service, installer, installation, heading, refresh, feedback, standalone = false, managedHeader = false }: any) {
  const modal = useRef<HTMLDialogElement>(null);
  const installTrigger = useRef<HTMLButtonElement>(null);
  const readStatus = useRef<HTMLButtonElement>(null);
  const modalName = useId();
  const [expandedRows, setExpandedRows] = useState<string[]>([]);
  const edition = installation.catalog;
  const busy = Boolean(installation.operation);
  const canInstall = !busy && edition?.installed === false;
  const closeDialog = (confirmed = false) => {
    modal.current?.close();
    if (confirmed) readStatus.current?.focus({ preventScroll: true });
    else installTrigger.current?.focus({ preventScroll: true });
  };
  const install = () => {
    if (!modal.current?.open || !canInstall) return;
    closeDialog(true);
    void installer.install(service.runtimeId);
  };
  const systems = Object.entries(OFFICIAL_RUNTIME_NAMES).map(([runtimeId, name]) => {
    const id = runtimeId === 'agent-tavern'
      ? view.runtimeIds.find(id => ['agent-tavern', 'agent-tavern-runtime', 'dsh-tavern'].includes(id)) ?? runtimeId : runtimeId;
    return { id, name, entry: view.catalog[id] ?? { status: 'idle', works: [], stale: false } };
  });
  const readyIds = systems.filter(({ entry }) => {
    return entry.status === 'ready' && !entry.stale && entry.runtime?.state === 'ready';
  }).map(row => row.id);
  const confirmedIds = new Set<string>(systems.filter(row => readyIds.includes(row.id) && Array.isArray(row.entry.works)).map(row => row.id));
  const totalWorks = systems.reduce((sum, row) => sum + (confirmedIds.has(row.id) ? row.entry.works.length : 0), 0);
  const installBadge = installation.operation === 'install' ? { text: '安装中', cls: 'is-loading' }
    : installation.operation === 'read' ? { text: '查询中', cls: 'is-loading' }
    : edition?.installed === true ? { text: '已安装', cls: 'is-ready' }
    : edition?.installed === false ? { text: '未安装', cls: 'is-stopped' }
    : { text: '待查询', cls: 'is-pending' };
  const SystemsList = standalone ? OriginalSystemsList : 'section';
  return <section className="multi-runtime-shell od-extensions" aria-label="运行系统">
    {standalone && managedHeader ? (
    <OriginalSystemsStatus disabled={Boolean(view.playOperation || view.operation) || view.runtimeIds.some(id => view.catalog[id].status === 'loading')}
      refresh={refresh} summary={<>已就绪 {readyIds.length}/4 · {confirmedIds.size ? <>已加载作品 {totalWorks} 部</> : '暂无已确认目录'}</>} />
    ) : <header className="workshop-section-header">
      <div>
        <p>扩展</p>
        <h1 ref={heading} tabIndex={-1}>运行系统</h1>
        {standalone && <div className="od-ext-summary-pills" aria-label="运行系统概览">
          <span className="od-ext-metric">已就绪 <strong>{readyIds.length}/4</strong></span>
          <span className="od-ext-metric">{confirmedIds.size ? <>已加载作品 <strong>{totalWorks}</strong> 部</> : '暂无已确认目录'}</span>
        </div>}
      </div>
      <button type="button" disabled={Boolean(view.playOperation || view.operation) || view.runtimeIds.some(id => view.catalog[id].status === 'loading')} onClick={refresh}>刷新运行状态</button>
    </header>}
    {feedback}
    <SystemsList className="list-card" aria-label="当前运行状态">
      {systems.map(({ id, name, entry }) => {
        const unconfirmed = entry.status === 'error' || entry.stale || Boolean(entry.error && !entry.runtime);
        const status = entry.status === 'loading' ? '正在读取' : unconfirmed ? '状态未确认' : runtimeState[entry.runtime?.state] ?? '尚未连接';
        const stateKind = entry.status === 'loading' ? 'loading'
          : unconfirmed ? 'error'
          : entry.runtime?.state === 'ready' ? 'ready'
          : entry.runtime?.state === 'error' ? 'error'
          : entry.runtime?.state === 'starting' ? 'starting' : 'stopped';
        const verifiedWorks = confirmedIds.has(id) ? entry.works.length : null;
        const detail = <>
            {standalone && <p className="od-fold-meta">{name}{verifiedWorks !== null ? ` · 当前目录 ${verifiedWorks} 部作品` : ''}</p>}
            {entry.runtime?.version && <p>{entry.stale || entry.status === 'loading' ? '上次读取的版本' : '版本'} <code>{entry.runtime.version}</code></p>}
            {entry.runtime?.message && <p>{entry.runtime.message}</p>}
            {entry.error && <p><code>{entry.error.code}</code> · {extensionErrorMessage(entry.error)}</p>}
            {!entry.runtime && !entry.error ? <p>当前安装尚未连接此运行系统。</p> : !entry.runtime?.version && !entry.runtime?.message && !entry.error && <p>没有返回版本详情。</p>}
          </>;
        const badge = <span className={`status-pill ${status === '已就绪' ? 'is-installed' : 'is-uninstalled'}`} data-ready={status === '已就绪' || undefined} data-state={stateKind}>{status}</span>;
        if (standalone) return <OriginalSystemRow key={id} runtimeId={id} name={name} status={badge}
          summary={verifiedWorks === null ? entry.error && extensionErrorMessage(entry.error) : `${verifiedWorks} 部作品`}
          expanded={expandedRows.includes(id)} toggle={() => setExpandedRows(rows => rows.includes(id) ? rows.filter(item => item !== id) : [...rows, id])}
          detailsId={`${modalName}-runtime-${id}`} details={detail} />;
        return <details key={id} className="od-system-row" data-runtime={id}>
          <summary><span className="od-system-row-main"><strong>{name}</strong></span><span className="status-pill" data-ready={status === '已就绪' || undefined} data-state={stateKind}>{status}</span></summary>
          <div className="fold-content">{detail}</div>
        </details>;
      })}
    </SystemsList>
    {service && installer && <section className="list-card od-install-card" aria-label="旧卡兼容组件">
      <div className="od-install-head">
        <div><h2>旧卡兼容组件</h2><p>安装的是宿主选定的发行组件，不会启用或切换正在运行的系统。</p></div>
        {standalone && <span className={`od-install-pill ${installBadge.cls}`}>{installBadge.text}</span>}
      </div>
      {edition && <dl className="mrs-identity"><dt>组件</dt><dd>{edition.id}</dd><dt>源码版本</dt><dd>{edition.sourceCommit}</dd><dt>许可</dt><dd>{edition.license}</dd></dl>}
      <p role="status">{installation.operation === 'install' ? '正在安装本地组件…' : installation.operation === 'read' ? '正在查询本地组件…'
        : edition?.installed === true ? '组件已安装' : edition?.installed === false ? '组件未安装' : '安装状态待查询'}</p>
      {installation.error && <div className="mrs-error" role="alert"><strong>{extensionErrorMessage(installation.error)}</strong><p><code>{installation.error.code}</code></p></div>}
      <div className="od-install-actions">
        <button ref={readStatus} type="button" aria-disabled={busy || undefined} onClick={() => { if (!busy) void installer.read(service.runtimeId); }}>查询安装状态</button>
        {edition?.installed !== true && <button ref={installTrigger} className="mrs-primary" type="button" disabled={!canInstall} onClick={() => modal.current?.showModal()}>安装兼容组件</button>}
      </div>
      {standalone && managedHeader ? (
  <dialog ref={modal} id={`${modalName}-install`} className="modal-dialog" aria-labelledby={modalName} onCancel={event => { event.preventDefault(); closeDialog(); }}>
    <div className="modal-head">
      <strong id={modalName} className="modal-title">安装兼容组件？</strong>
      <button type="button" className="icon-btn" aria-label="关闭窗口" onClick={() => closeDialog()}>
        <svg className="od-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>
      </button>
    </div>
    <div id={`${modalName}-body`} className="modal-body"><p>安装当前宿主配置的本地发行组件。正在游玩的作品和会话不变。</p></div>
    <div className="modal-foot">
      <button type="button" className="btn-secondary" autoFocus onClick={() => closeDialog()}>返回</button>
      <button type="button" className="btn-primary" disabled={!canInstall} onClick={install}>确认安装</button>
    </div>
  </dialog>
      ) : (
      <dialog ref={modal} className="od-install-dialog" aria-labelledby={modalName} onCancel={event => { event.preventDefault(); closeDialog(); }}>
        <h2 id={modalName}>安装兼容组件？</h2>
        <p>安装当前宿主配置的本地发行组件。正在游玩的作品和会话不变。</p>
        <div className="od-install-actions"><button type="button" autoFocus onClick={() => closeDialog()}>返回</button>
          <button type="button" className="mrs-primary" disabled={!canInstall} onClick={install}>确认安装</button></div>
      </dialog>
      )}
    </section>}
  </section>;
}
