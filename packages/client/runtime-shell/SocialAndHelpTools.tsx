import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { BUILTIN_HELP } from './builtin-help.mjs';
import { publicGuideText, OFFICIAL_RUNTIME_NAMES } from './official-runtime-names.mjs';
import { createSocialChatBrowser, resolveSocialChatService } from './social-chat-browser.mjs';
import { SocialChatPlayView } from './SocialChatPlayView.tsx';
import css from './social-help.css';

function GuideText({ text }: { text: string }) {
  const lines = text.split('\n'), blocks: any[] = []; let paragraph: string[] = [], code: string[] | null = null;
  const flush = () => { if (paragraph.length) { blocks.push(<p key={blocks.length}>{paragraph.join('\n')}</p>); paragraph = []; } };
  for (const line of lines) {
    if (line.startsWith('```')) { flush(); if (code) { blocks.push(<pre key={blocks.length}>{code.join('\n')}</pre>); code = null; } else code = []; }
    else if (code) code.push(line);
    else if (/^#{1,3} /.test(line)) { flush(); blocks.push(<h4 key={blocks.length}>{line.replace(/^#+ /, '')}</h4>); }
    else if (!line.trim()) flush();
    else if (/^- /.test(line)) { flush(); blocks.push(<ul key={blocks.length}><li>{line.slice(2)}</li></ul>); }
    else paragraph.push(line);
  }
  flush(); return <>{blocks}</>;
}

export function BuiltinHelpDrawer({ open, onClose, onAgent, onQuickStart }: any) {
  const [topic, setTopic] = useState('01');
  if (!open) return null;
  const guide = BUILTIN_HELP.find(row => row.id === topic)!;
  return <aside className="builtin-help" role="dialog" aria-modal="false" aria-label="内置使用指南" onKeyDown={event => {
    if (event.key === 'Escape') { event.stopPropagation(); onClose(); }
  }}>
    <style>{css}</style><header><div><span>随包帮助</span><h2>使用指南</h2></div><button type="button" onClick={onClose} aria-label="关闭使用指南">关闭</button></header>
    <nav aria-label="指南主题">{BUILTIN_HELP.map(row => <button type="button" key={row.id} aria-pressed={topic === row.id} onClick={() => setTopic(row.id)}>{row.title}</button>)}</nav>
    <div className="builtin-help-actions"><button type="button" onClick={onQuickStart}>重新查看 30 秒引导</button>
      <button type="button" onClick={() => onAgent(`请用 search_help 检索“${guide.title}”，再用 read_help 读取相关指南，解释我应该如何操作。`)}>把此问题带到通用 Agent</button></div>
    <article aria-label={guide.title}><GuideText text={publicGuideText(guide.id, guide.text)} /></article>
  </aside>;
}

/** Optional fourth-slot owner. Navigation hides views, not session drafts or native DOM. */
export function SocialAndHelpTools({ ecosystem, ecosystemService, host, mounted, nav, corePlay, beforeOpen, navigate,
  helpOpen, onHelp, onHelpClose, onAgent, onQuickStart }: any) {
  const service = useMemo(() => resolveSocialChatService(ecosystem, ecosystemService), [ecosystem, ecosystemService]);
  const controller = useMemo(() => createSocialChatBrowser(service), [service]);
  const snapshot = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
  const [filter, setFilter] = useState('core'), [active, setActive] = useState(false), [opening, setOpening] = useState(false), [error, setError] = useState<any>(null);
  const inOpen = useRef(false), owner = useRef(controller), previousOwner = useRef(controller); owner.current = controller;
  useEffect(() => { if (corePlay) setActive(false); }, [corePlay?.runtimeId, corePlay?.workId, corePlay?.sessionId]);
  useEffect(() => { if (previousOwner.current !== controller) { previousOwner.current = controller; setActive(false); setFilter('core'); } }, [controller]);
  useEffect(() => {
    if (!mounted || !host) return;
    host.toggleAttribute('data-social-play', active && nav === 'play');
    host.toggleAttribute('data-social-works', filter === 'social' && nav === 'works');
    return () => { host.removeAttribute('data-social-play'); host.removeAttribute('data-social-works'); };
  }, [mounted, host, active, filter, nav]);
  const open = async (id: string, create = false) => {
    if (inOpen.current) return;
    const issued = controller; inOpen.current = true; setOpening(true); setError(null);
    try {
      if (!await beforeOpen()) throw new Error('当前游玩尚未安全关闭，请处理原保存或在途动作后再打开群聊。');
      if (create) await issued.create(id); else await issued.read(id);
      if (owner.current === issued) { setActive(true); navigate('play'); }
    } catch (cause) { if (owner.current === issued) setError(cause); }
    finally { inOpen.current = false; setOpening(false); }
  };
  const target = mounted && host ? host.querySelector(nav === 'works' ? '#view-works .works-header' : nav === 'settings' ? '#view-settings .section-body' : '#view-play .play-topbar') : null;
  const stage = mounted && host ? host.querySelector('#view-play .play-stage') : null;
  const busy = opening || snapshot.phase !== 'idle';
  return <>
    <style>{css}</style>
    {target && ['works', 'settings', 'play'].includes(nav) && createPortal(<div className="social-help-toolbar">
      <button type="button" onClick={onHelp}>使用指南</button>
      {nav === 'works' && <><div role="group" aria-label="运行系统筛选"><button type="button" aria-pressed={filter === 'core'} onClick={() => setFilter('core')}>SillyTavern / Agent-Tavern / Living-World</button>
        <button type="button" aria-pressed={filter === 'social'} onClick={() => setFilter('social')}>{OFFICIAL_RUNTIME_NAMES['social-chat-runtime']}</button></div>
        {filter === 'social' && <section aria-label="Live-Chat作品"><h2>{OFFICIAL_RUNTIME_NAMES['social-chat-runtime']}</h2><p>独立群聊会话，沿玩家可见范围读取；不与其它系统串档。</p>
          {!service && <p role="status">Live-Chat宿主尚未连接；不会创建会话或请求模型。</p>}
          <button type="button" disabled={!service || busy || snapshot.error?.unknown} onClick={() => void controller.examples().catch(setError)}>查看群聊作品</button>
          {snapshot.examples?.map((row: any) => <div className="social-work-row" key={row.id}><strong>{row.title}</strong><span>Live-Chat</span>
            <button type="button" disabled={busy || snapshot.error?.unknown} onClick={() => void open(row.id, true)}>新建群聊 · {row.title}</button></div>)}
          {snapshot.sessions.map((row: any) => <div className="social-work-row" key={row.id}><span>{row.title} · 已有存档</span>
            <button type="button" disabled={busy} onClick={() => void open(row.id)}>继续群聊 · {row.title}</button></div>)}
        </section>}
      </>}
      {nav === 'play' && active && <button type="button" disabled={busy} onClick={() => { setActive(false); navigate('works'); }}>返回作品库</button>}
      {nav === 'play' && active && controller.supports('close') && <button type="button" disabled={!['idle','send','close'].includes(snapshot.phase)}
        onClick={() => void controller.close().then(() => { setActive(false); navigate('works'); }, setError)}>保存并退出群聊</button>}
      {nav === 'play' && !active && snapshot.current && <button type="button" disabled={busy} onClick={() => void open(snapshot.current.id)}>继续群聊</button>}
      {(error || snapshot.error) && <p role="alert">{(error || snapshot.error).code}：{(error || snapshot.error).message}</p>}
    </div>, target)}
    {stage && snapshot.current && createPortal(<SocialChatPlayView controller={controller} visible={active && nav === 'play'} />, stage)}
    <BuiltinHelpDrawer open={helpOpen} onClose={onHelpClose} onAgent={onAgent} onQuickStart={onQuickStart} />
  </>;
}
