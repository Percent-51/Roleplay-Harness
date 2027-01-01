import { useEffect, useRef, useState } from 'react';
import { RUNTIME_LABELS } from './controller.mjs';

/** ElecKoi式rail/list仅投影当前原controller；不维护第二个session目录或存档。 */
export function ReaderConversationList({ controller, state, openLibrary }: any) {
  const [query, setQuery] = useState('');
  const [narrow, setNarrow] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const navigation = useRef<HTMLElement>(null);
  useEffect(() => {
    const surface = navigation.current?.closest('.reader-design');
    if (!surface) return;
    const change = () => setNarrow(surface.getBoundingClientRect().width <= 760);
    const observer = new ResizeObserver(change);
    observer.observe(surface); change();
    return () => observer.disconnect();
  }, []);
  const play = state.play;
  const work = state.catalog[play.runtimeId]?.works.find(row => row.workId === play.workId);
  const selectedMatches = state.selected?.runtimeId === play.runtimeId && state.selected?.workId === play.workId;
  const sessions = selectedMatches ? state.sessions : [];
  const rows = sessions.filter(row => `${row.title || ''} ${row.sessionId}`.toLocaleLowerCase().includes(query.toLocaleLowerCase()));
  const blocked = Boolean(state.playOperation || state.operation);
  const openBlocked = blocked || state.stale || state.catalog[play.runtimeId]?.stale || state.catalog[play.runtimeId]?.runtime?.state !== 'ready';
  const shown = !narrow || expanded;
  return <aside ref={navigation} className={`rc-shell${shown ? ' is-expanded' : ''}`} aria-label="作品与会话导航">
    <nav className="rc-rail" aria-label="游玩导航"><span className="rc-mark" aria-hidden="true">堡</span><button onClick={openLibrary} title="展开作品库">作品</button><span className="rc-rail-current" aria-current="page">会话</span><span className="rc-rail-footer">小堡</span></nav>
    {narrow && <button className="rc-mobile-trigger" aria-expanded={shown} onClick={() => setExpanded(!expanded)}>会话列表</button>}
    {narrow && expanded && <button className="rc-backdrop" aria-label="关闭会话列表" onClick={() => setExpanded(false)} />}
    <section className="rc-list" hidden={!shown} aria-label="当前作品的会话">
      <header><h2>会话</h2><div><button onClick={openLibrary}>作品库</button>{narrow && <button onClick={() => setExpanded(false)}>收起</button>}</div></header>
      <label className="rc-search"><span className="rr-sr-only">搜索当前作品的会话</span><input type="search" value={query} placeholder="搜索会话" onChange={event => setQuery(event.target.value)} /></label>
      <div className="rc-current"><span className="rc-avatar" aria-hidden="true">{work?.coverUrl ? <img src={work.coverUrl} alt="" referrerPolicy="no-referrer" /> : (work?.title || '作').slice(0, 1)}</span><div><strong>{work?.title || '当前作品'}</strong><span>{RUNTIME_LABELS[play.runtimeId]}</span></div></div>
      <div className="rc-scroll">
        {!selectedMatches && <button disabled={blocked || !work} onClick={() => controller.select(work)}>查看当前作品的会话</button>}
        {selectedMatches && state.sessionsStatus === 'loading' && <p role="status">正在读取会话…</p>}
        {selectedMatches && state.sessionsError && <div role="alert"><p>{state.sessionsError.message}</p><button onClick={() => controller.select(work)}>重新读取会话</button></div>}
        {rows.map(row => <button className={`rc-row${row.sessionId === play.sessionId ? ' is-current' : ''}`} aria-current={row.sessionId === play.sessionId ? 'page' : undefined} disabled={openBlocked || state.sessionsStatus !== 'ready' || row.sessionId === play.sessionId} key={row.sessionId} onClick={async () => { if (await controller.open('resume', row.sessionId)) setExpanded(false); }}><span className="rc-session-avatar" aria-hidden="true">{(work?.title || '作').slice(0, 1)}</span><span><strong>{row.title || '未命名会话'}</strong><small>{row.sessionId === play.sessionId ? '正在游玩' : '继续已有进度'}</small></span></button>)}
        {selectedMatches && state.sessionsStatus === 'ready' && !rows.length && <p className="rc-empty">{query ? '没有匹配的会话' : '当前作品暂无其他会话'}</p>}
      </div>
      <footer><button disabled={openBlocked || !selectedMatches} onClick={async () => { if (await controller.open('new')) { setExpanded(false); await controller.select(work); } }}>新建会话</button><small>切换前先确认当前会话保存</small></footer>
    </section>
  </aside>;
}
