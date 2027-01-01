import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { mountSocialChatShell } from '../../social-chat-runtime/ui/social-chat-shell.mjs';
import socialCss from '../../social-chat-runtime/ui/social-chat-shell.css';

export function SocialChatPlayView({ controller, visible = true }: any) {
  const snapshot = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
  const currentVisible = useRef(visible); currentVisible.current = visible;
  useEffect(() => {
    void controller.setPageActive?.(visible).catch(() => {});
    if (!visible || !snapshot.replyRequested) return;
    const timer = setInterval(() => { if (controller.getSnapshot().phase === 'idle') void controller.pulse?.().catch(() => {}); }, 10 * 60000);
    return () => { clearInterval(timer); void controller.setPageActive?.(false).catch(() => {}); };
  }, [controller, visible, snapshot.current?.id, snapshot.replyRequested]);
  useEffect(() => {
    const hide = () => { void controller.setPageActive?.(false, { keepalive: true }).catch(() => {}); };
    const show = () => { void controller.setPageActive?.(currentVisible.current).catch(() => {}); };
    window.addEventListener('pagehide', hide);
    window.addEventListener('pageshow', show);
    return () => { window.removeEventListener('pagehide', hide); window.removeEventListener('pageshow', show); void controller.setPageActive?.(false).catch(() => {}); };
  }, [controller]);
  const [query, setQuery] = useState(''), [sources, setSources] = useState<any[]>([]), [original, setOriginal] = useState<any>(null);
  const currentSource = useRef(snapshot.current); currentSource.current = snapshot.current;
  useEffect(() => { setSources([]); setOriginal(null); }, [snapshot.current?.id, snapshot.current?.revision, snapshot.current?.state.activeRoomId]);
  const element = useRef<HTMLDivElement>(null), native = useRef<any>(null);
  useEffect(() => {
    if (!snapshot.current || !element.current) return;
    native.current = mountSocialChatShell(element.current, {
      pack: snapshot.current.pack, getState: () => controller.getSnapshot().current.state,
      onSendMessage: (input: any) => controller.send(input),
      onSwitchRoom: (roomId: string) => controller.read(controller.getSnapshot().current.id, roomId),
    });
    return () => { native.current?.destroy(); native.current = null; };
  }, [controller, snapshot.current?.id]);
  useEffect(() => {
    const container = element.current;
    if (!container) return;
    const rejectUnknown = (event: Event) => { if (controller.getSnapshot().error?.unknown) { event.preventDefault(); event.stopPropagation(); } };
    container.addEventListener('submit', rejectUnknown, true);
    return () => container.removeEventListener('submit', rejectUnknown, true);
  }, [controller]);
  useEffect(() => { native.current?.update(); }, [snapshot.current]);
  return <section className="social-play" hidden={!visible} aria-label="Live-Chat游玩" data-region="social-play">
    <style>{socialCss}</style>
    <div className="social-play-note"><span>玩家视角 · 当前房间为宿主返回的最近消息；人物未公开名称时显示成员 ID。</span>
      <button type="button" disabled={!snapshot.current || snapshot.phase !== 'idle'} onClick={() => void controller.read(snapshot.current.id, native.current?.activeRoomId).catch(() => {})}>核对群聊存档</button></div>
    {controller.modelReplyAvailable() && <div className="social-play-note" role="group" aria-label="群聊回复设置">
      <label><input type="checkbox" checked={snapshot.replyRequested} disabled={snapshot.phase !== 'idle' || snapshot.error?.unknown || snapshot.status?.modelState !== 'configured'}
        onChange={event => controller.setReplyRequested(event.target.checked)} />启用本卡人物对话</label>
      <span>{snapshot.status?.modelState === 'configured'
        ? '卡页开着时各群和私聊独立运行；离开整卡暂停，回来不补算。切会话先看未读摘要。'
        : '群聊模型尚未配置；仍可保存玩家消息。'}</span>
      <button type="button" disabled={snapshot.phase !== 'idle'} onClick={() => void controller.status().catch(() => {})}>读取群聊模型状态</button>
      {controller.supports('cancel') && <button type="button" disabled={!['send', 'read', 'pulse'].includes(snapshot.phase) || !snapshot.pendingRequest?.requestId}
        onClick={() => void controller.cancel().catch(() => {})}>停止本次群聊回复</button>}
    </div>}
    {snapshot.error && <p role="alert">{snapshot.error.code}：{snapshot.error.message}{snapshot.error.unknown ? ' · 保留原输入，先核对存档，不再次发送。' : ''}</p>}
    {controller.supports('memorySearch') && controller.supports('readOriginal') && <details>
      <summary>查找本房间原话</summary>
      <form onSubmit={event => { event.preventDefault(); const issued = snapshot.current;
        void controller.searchLocal(query).then((result: any) => { if (currentSource.current === issued) { setSources(result.items); setOriginal(null); } }).catch(() => {}); }}>
        <input aria-label="查找本房间原话" value={query} onChange={event => setQuery(event.target.value)} />
        <button type="submit" disabled={!query.trim() || snapshot.phase !== 'idle' || snapshot.error?.unknown}>查找</button>
      </form>
      {sources.map(row => <div key={row.id}><span>{row.title} · {row.text}</span><button type="button" disabled={snapshot.phase !== 'idle' || snapshot.error?.unknown}
        onClick={() => { const issued = snapshot.current; void controller.readOriginal(row.id).then((result: any) => { if (currentSource.current === issued) setOriginal(result); }).catch(() => {}); }}>查看原话出处</button></div>)}
      {original && <blockquote>{original.originalText}<p>来源消息：{original.sourceMessageId}</p>
        {snapshot.current?.state.messages.some((row: any) => row.id === original.sourceMessageId) && <button type="button" onClick={() => {
          const target = [...(element.current?.querySelectorAll<HTMLElement>('[data-message-id]') ?? [])].find(row => row.dataset.messageId === original.sourceMessageId);
          target?.scrollIntoView({ block: 'center', behavior: 'smooth' }); }}>返回来源消息</button>}
      </blockquote>}
    </details>}
    <div ref={element} />
  </section>;
}
