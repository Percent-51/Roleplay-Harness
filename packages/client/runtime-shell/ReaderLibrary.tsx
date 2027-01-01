import { useEffect, useState, useSyncExternalStore } from 'react';
import { RUNTIME_LABELS, workKey } from './controller.mjs';
import { RuntimeShell } from './RuntimeShell';

function Cover({ work, large = false }: any) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [work.coverUrl]);
  return <span className={`rr-cover${large ? ' is-large' : ''}`} data-tone={work.title.length % 4}>
    {work.coverUrl && !failed ? <img src={work.coverUrl} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} />
      : <span className="rr-jacket"><span>暂无封面</span><strong>{work.title.slice(0, 1)}</strong></span>}
  </span>;
}
function Issue({ error, retry }: any) {
  if (!error) return null;
  return <div role="alert" className="rr-issue"><strong>{error.message}</strong><details><summary>错误详情</summary><code>{error.code}</code></details>{retry && <button onClick={retry}>重新读取</button>}</div>;
}

/** 仅呈现原controller目录/会话；不拥有任何native存档或新生命周期。 */
export function ReaderLibrary({ controller, legacyEditor, onReturnToPlay }: any) {
  const view = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
  const [section, setSection] = useState('library');
  const [detail, setDetail] = useState(false);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const [navigationOpen, setNavigationOpen] = useState(false);
  useEffect(() => { void controller.refresh(); }, [controller]);
  if (view.active || view.manager) return <RuntimeShell controller={controller} legacyEditor={legacyEditor} showEmptyStage={false} />;
  const all = view.runtimeIds.flatMap(id => view.catalog[id].works);
  const works = all.filter(work => (filter === 'all' || filter === work.runtimeId) && `${work.title} ${work.description ?? ''}`.toLocaleLowerCase().includes(query.toLocaleLowerCase()));
  const selected = view.selected;
  const busy = Boolean(view.operation || view.playOperation);
  const current = all.find(work => view.last && work.runtimeId === view.last.runtimeId && work.workId === view.last.workId);
  const blocked = !selected || busy || view.catalog[selected.runtimeId].stale || view.catalog[selected.runtimeId].runtime?.state !== 'ready';
  const choose = async work => { setSection('library'); setDetail(true); await controller.select(work); };
  const sessions = view.sessions;
  return <section className="rr-library" aria-label="作品库与会话">
    {navigationOpen && <button className="rr-nav-backdrop" aria-label="关闭导航" onClick={() => setNavigationOpen(false)} />}
    <aside className="rr-rail" hidden={!navigationOpen}><a className="rr-brand" href="#" onClick={event => { event.preventDefault(); setSection('library'); setDetail(false); setNavigationOpen(false); }}>小堡<span>作品与会话</span></a>
      <nav aria-label="主导航"><button aria-current={section === 'library' ? 'page' : undefined} onClick={() => { setSection('library'); setDetail(false); setNavigationOpen(false); }}>作品库</button>
        <button aria-current={section === 'history' ? 'page' : undefined} onClick={() => { setSection('history'); setDetail(false); setNavigationOpen(false); }}>继续故事</button></nav>
      <div className="rr-rail-bottom"><p>每个世界，保留自己的样子。</p><button aria-current={section === 'settings' ? 'page' : undefined} onClick={() => { setSection('settings'); setNavigationOpen(false); }}>设置与管理</button></div>
    </aside>
    <main className="rr-main">
      <header className="rr-top"><button aria-expanded={navigationOpen} onClick={() => setNavigationOpen(!navigationOpen)}>导航</button><h1>{section === 'settings' ? '设置与管理' : section === 'history' ? '继续故事' : '作品库'}{detail && selected ? ` / ${selected.title}` : ''}</h1><div>{onReturnToPlay && <button onClick={onReturnToPlay}>收起作品库</button>}<button disabled={busy || view.runtimeIds.some(id => view.catalog[id].status === 'loading')} onClick={() => controller.refresh()}>刷新作品</button></div></header>
      {view.notice && <p role="status" className="rr-notice">{view.notice}</p>}
      <Issue error={view.error} />
      {section === 'settings' ? <div className="rr-settings"><h1>设置与管理</h1><p>作品导入、模型连接和高级工具集中在这里，游玩时不必一直打开。</p>
        {view.runtimeIds.map(id => <section key={id}><div><h2>{RUNTIME_LABELS[id]}</h2><p>{view.catalog[id].runtime?.state === 'ready' ? '已连接' : '尚未就绪'}{view.catalog[id].runtime?.message ? ` · ${view.catalog[id].runtime.message}` : ''}</p></div><button disabled={busy || view.catalog[id].runtime?.state !== 'ready' || !(view.catalog[id].runtime?.nativeHomeUrl || view.catalog[id].runtime?.managerOpenRequired)} onClick={() => controller.openManager(id)}>管理作品与连接</button><Issue error={view.catalog[id].error} retry={() => controller.refresh()} /></section>)}
        {legacyEditor && <details><summary>制作工作台</summary>{legacyEditor}</details>}
      </div> : detail && selected ? <div className="rr-detail">
        <button className="rr-back" onClick={() => setDetail(false)}>返回作品库</button>
        <div className="rr-detail-hero"><Cover work={selected} large /><div><p className="rr-source">{RUNTIME_LABELS[selected.runtimeId]}</p><h1>{selected.title}</h1><p className="rr-synopsis">{selected.description || '作者尚未提供作品简介。'}</p><div className="rr-detail-actions"><button className={sessions.length ? '' : 'rr-primary'} disabled={blocked} onClick={() => controller.open('new')}>开始新故事</button>{selected.canEdit && <button disabled={blocked} onClick={() => controller.open('edit')}>高级编辑</button>}</div></div></div>
        <section className="rr-sessions" aria-label="此作品的历史会话"><h2>继续你的故事</h2><Issue error={view.sessionsError} retry={() => controller.select(selected)} />
          {view.sessionsStatus === 'loading' && <p role="status">正在读取已有会话…</p>}
          {view.sessionsStatus === 'ready' && !sessions.length && <p>还没有会话。开始新故事后，你可以从这里继续。</p>}
          {sessions.map((session, index) => <div className="rr-session" key={session.sessionId}><div><h3>{session.title || `会话 ${index + 1}`}</h3><p>{view.last?.sessionId === session.sessionId && view.last?.workId === selected.workId && view.last?.runtimeId === selected.runtimeId ? '上次打开的会话' : '已有会话，继续时保留原进度'}</p></div><button className="rr-primary" disabled={blocked || view.sessionsStatus !== 'ready'} onClick={() => controller.open('resume', session.sessionId)}>继续故事</button></div>)}
        </section><Issue error={view.catalog[selected.runtimeId].error} retry={() => controller.refresh()} />
      </div> : <div className="rr-shelf">
        <div className="rr-heading"><p>{section === 'history' ? '选择作品，查看它的已有会话。' : '选择作品开始游玩。原卡的界面与互动保持原样。'}</p></div>
        {current && <section className="rr-continue"><Cover work={current} /><div><span>上次打开</span><h2>{current.title}</h2><p>{current.description || '回到你上次停留的地方。'}</p><button className="rr-primary" disabled={busy} onClick={() => choose(current)}>查看并继续</button></div></section>}
        <div className="rr-shelf-tools"><h2>{section === 'history' ? '选择作品查看会话' : '全部作品'} <span>{all.length}</span></h2><label><span className="rr-sr-only">搜索作品</span><input type="search" placeholder="搜索名称或简介" value={query} onChange={event => setQuery(event.target.value)} /></label></div>
        <div className="rr-filters" aria-label="按来源筛选"><button aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>全部</button>{view.runtimeIds.map(id => <button key={id} aria-pressed={filter === id} onClick={() => setFilter(id)}>{RUNTIME_LABELS[id]}</button>)}</div>
        <ul className="rr-books" aria-label="作品列表">{works.map(work => <li key={workKey(work)}><button disabled={busy} data-work-id={work.workId} data-runtime={work.runtimeId} onClick={() => choose(work)}><Cover work={work} /><strong>{work.title}</strong><span>{RUNTIME_LABELS[work.runtimeId]}</span>{work.description && <p>{work.description}</p>}</button></li>)}</ul>
        {!works.length && <div className="rr-empty"><h2>{query ? '没有找到这部作品' : view.runtimeIds.some(id => view.catalog[id].status === 'loading') ? '正在整理作品库…' : '从第一部作品开始'}</h2><p>{query ? '试试作品名称中的其他词，或切换来源筛选。' : '到设置与管理中导入作品，已有作品不会被改写。'}</p>{!query && <button onClick={() => setSection('settings')}>打开设置与管理</button>}</div>}
        {view.runtimeIds.map(id => <Issue key={id} error={view.catalog[id].error} retry={() => controller.refresh()} />)}
      </div>}
    </main>
  </section>;
}
