// 由 project-original-reading.mjs 投影 OpenDesign 原章节、消息壳、操作栏和楼层轨。
import type { CSSProperties, ReactNode } from 'react';
import { useEffect, useRef, useState } from 'react';
import { MessageActionBar } from './MessageActionBar.tsx';
import { highlightMessageNarration, projectMessageDisplay } from './message-display.mjs';
import { MessageStatus, StaticMessageDisplay } from './MessageDisplay.tsx';
import { jumpMessageReading, messageCopyText, readMessageQuote, shouldCollapseMessage } from './message-reading.mjs';
import { MessageReadingNavigation, useMessageReadingExpansion } from './MessageReadingState.tsx';
import type { MessageQuote } from './MessageQuotePreview.tsx';
import { MessageMediaAttachments } from './MessageMediaAttachments.tsx';
import { mountMessageAuthorPanels } from './st-author-panel-runtime.mjs';

export function OriginalReadingChapter({ title }: { title: string }) {
  return (
          <div className="story-chapter-head">
            <div className="story-chapter-meta">{title}</div>
          </div>
  );
}

export function OriginalReadingWelcome({ art, title, description, actions }: { art: {src: string; width: number; height: number; alt: string}; title: string; description: string; actions?: ReactNode }) {
  return (
          <div className="mascot-welcome-card">
            <img className="mascot-welcome-art" src={art.src} width={art.width} height={art.height} alt={art.alt} />
            <h3 className="mascot-welcome-title">{title}</h3>
            <p className="mascot-welcome-sub">{description}</p>
            {actions}
          </div>
  );
}

export function OriginalReadingRail({ children }: { children: ReactNode }) {
  return (
        <div className="floor-index-list">
          {children}
        </div>
  );
}

export function OriginalReadingTick({ floor, isUser, active, text, onJump }: { floor: number; isUser: boolean; active: boolean; text?: string; onJump: () => void }) {
              const rawText = projectMessageDisplay(text, { isUser }).text.split("\n", 1)[0].replace(/<[^>]+>/g, "").trim();
              const snippet = rawText.length > 18 ? `${rawText.slice(0, 18)}…` : rawText;
  return (
    <button type="button" className={`floor-index-btn ${isUser ? "is-user" : "is-assistant"}${active ? " is-active" : ""}`} data-action="jump-to-floor" data-floor={floor} aria-current={active ? "true" : undefined} title={`#${floor}：${snippet}`} aria-label={`跳转到第 ${floor} 层`} onClick={onJump}>
                  <span className="floor-index-tick"></span>
                </button>
  );
}

type FileSummary = { name: string; bytes: number };

function SavedAttachments({ files }: { files: FileSummary[] }) {
  return (
    <div className="msg-attachment-thumb od-stack" role="list" aria-label="已保存附件"
      style={{ width: 'fit-content', maxWidth: '100%', padding: '6px 10px', '--od-gap': '4px' } as CSSProperties}>
      {files.map(({ name, bytes }, index) => (
        <div key={index} className="od-row" role="listitem">
          <span className="od-fill" style={{ overflowWrap: 'anywhere' }}>{name}</span>
          <small className="od-nowrap" style={{ color: 'var(--text-muted)' }}>{bytes.toLocaleString('zh-CN')} B</small>
        </div>
      ))}
    </div>
  );
}

// 原段落 DOM 与 12px 间距来自 OpenDesign；空行是正文 DTO 的分段边界。
// 分隔符保留为原文本节点，让既有 .mrp-text 读取仍得到整条原文。
export function OriginalReadingProse({ text, narration = false }: { text?: string; narration?: boolean }) {
  const target = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (narration && target.current) return highlightMessageNarration(target.current);
  }, [text, narration]);
  const parts = (text ?? '').split(/((?:\r?\n)[\t ]*(?:\r?\n)(?:[\t ]*(?:\r?\n))*)/u);
  return (
    <div ref={target} className={`msg-prose mrp-text${narration ? ' msg-prose-agent-tavern' : ''}`}>
    {parts.map((part, index) => index % 2 ? part : part ? <p key={index}>{part}</p> : null)}
    </div>
  );
}

type MessageSpeaker = { name?: string; original_avatar?: string; avatarUrl?: string };

function MessageAuthorPanels({ panels, context }: { panels: any[]; context: any }) {
  const target = useRef<HTMLDivElement>(null), latest = useRef(context), owner = useRef<any>(null);
  const [error, setError] = useState<any>(null);
  latest.current = context;
  const signature = JSON.stringify(panels);
  useEffect(() => {
    let retired = false, binding: any;
    setError(null);
    if (!context?.play) { setError({ code: 'AUTHOR_PANEL_HOST_REQUIRED', message: '消息面板缺少当前会话挂载入口' }); return; }
    void mountMessageAuthorPanels({ document: target.current!.ownerDocument, target: target.current!, authorPanels: panels,
      play: context.play, networkAuthorization: context.networkAuthorization,
      dispatch: async ({ payload, expectedRevision }: any) => {
        const accepted = await latest.current.onCommand(payload, expectedRevision);
        if (!accepted) throw Error('原面板动作未完成，请查看游玩页错误');
        return accepted === true ? { status: 'completed' } : accepted;
      }, onDiagnostic: (cause: any) => { if (!retired) setError(cause); } }).then(value => {
        binding = value;
        if (retired) void value.close(); else { owner.current = value; value.publish(latest.current.play); }
      }).catch(cause => { if (!retired) setError(cause); });
    return () => { retired = true; owner.current = null; void binding?.close(); };
  }, [signature, context?.networkAuthorization?.revision]);
  useEffect(() => { owner.current?.publish(context.play); }, [context?.play]);
  return <div data-message-author-panels><div ref={target} />{error && <p role="alert">{error.code}：{error.message}</p>}</div>;
}

function OriginalMessageAvatar({ src }: { src: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) return <>
    <span role="status" style={{ color: 'var(--text-muted)', fontSize: '14px' }}>头像加载失败</span>
    <button type="button" className="msg-micro-btn" data-action="reload-speaker-avatar"
      aria-label="重载当前发言者头像" onClick={() => setFailed(false)}>重载头像</button>
  </>;
  return <span className="story-capsule-avatar">
    <img className="od-media" src={src} width={26} height={26} alt="发言者头像" onError={() => setFailed(true)} />
  </span>;
}

function OriginalMessageSpeaker({ speaker }: { speaker?: MessageSpeaker }) {
  if (!speaker || (speaker.name === undefined && speaker.avatarUrl === undefined)) return null;
  return <div className="msg-header-right" data-message-speaker="true" data-original-avatar={speaker.original_avatar}
    style={{ flexWrap: 'wrap', maxWidth: '100%' }}>
    {speaker.avatarUrl && <OriginalMessageAvatar key={speaker.avatarUrl} src={speaker.avatarUrl} />}
    {speaker.name !== undefined && <span data-speaker-name="true"
      style={{ color: 'var(--text-secondary)', fontSize: '14px', minWidth: 0, overflowWrap: 'anywhere' }}>{speaker.name}</span>}
  </div>;
}

export function OriginalReadingMessage({ messageId, floor, isUser, runtimeId, text, displayText, displayRules, templateProtocol, activeSurfaceIds, streaming = false, speaker, attachments, mediaAttachments, mediaActions, authorContent, panelContext, onCopy, onQuote, onEdit, onDelete, onRetry, onFork, forkLabel, forkBlocked = false, editActionId, editLabel, editBlocked = false }: { messageId: string; floor: number; isUser: boolean; runtimeId?: string; text?: string; displayText?: string; displayRules?: any[]; templateProtocol?: any; activeSurfaceIds?: string[]; streaming?: boolean; speaker?: MessageSpeaker; attachments?: FileSummary[]; mediaAttachments?: Parameters<typeof MessageMediaAttachments>[0]['attachments']; mediaActions?: ReactNode; authorContent?: ReactNode; panelContext?: any; onCopy?: () => void; onQuote?: (quote: MessageQuote) => void; onEdit?: (button: HTMLButtonElement) => void; onDelete?: () => void; onRetry?: () => void; onFork?: () => void; forkLabel?: string; forkBlocked?: boolean; editActionId?: string; editLabel?: string; editBlocked?: boolean }) {
  const [expanded, setExpanded] = useMessageReadingExpansion(messageId);
  const [selected, setSelected] = useState<{ quote: MessageQuote; source: string } | null>(null);
  const prose = useRef<HTMLDivElement>(null);
  const files = isUser && Array.isArray(attachments) ? attachments.filter(row => typeof row?.name === 'string' && row.name.trim()
    && !/[/\\:\x00-\x1f]/u.test(row.name) && Number.isSafeInteger(row.bytes) && row.bytes >= 0) : [];
  const saved = files.length > 0 ? <SavedAttachments files={files} /> : null;
  const display = projectMessageDisplay(displayText ?? text, { isUser, runtimeId, rules: displayRules, templateProtocol, activeSurfaceIds, streaming, depth: floor - 1, cardTitle: panelContext?.title,
    data: panelContext?.play?.visualUi?.snapshot.values, lastMessageId: panelContext?.play ? panelContext.play.messages.length - 1 : undefined });
  const collapsed = shouldCollapseMessage(messageCopyText(text, { isUser }), { streaming, expanded });
  const collapsible = shouldCollapseMessage(messageCopyText(text, { isUser }), { streaming });
  const selectedQuote = selected?.source === text ? selected.quote : null;
  const selectQuote = () => {
    if (!onQuote || !prose.current) return;
    const quote = readMessageQuote(prose.current, { messageId, source: text ?? '', displayedText: display.text, isUser });
    setSelected(quote ? { quote, source: text ?? '' } : null);
  };
  const body = !saved || text ? <>
    {display.staticHtml ? <>
      {collapsed && <OriginalReadingProse text={display.text} />}
      <div hidden={collapsed}><StaticMessageDisplay html={display.html ?? display.text} css={display.css} title="消息显示内容" /></div>
    </> : <div ref={prose} onMouseUp={selectQuote} onKeyUp={selectQuote} onTouchEnd={selectQuote}><OriginalReadingProse text={display.text} narration={runtimeId === 'agent-tavern' && !isUser} /></div>}
    {display.statuses.map((value: string, index: number) => <MessageStatus key={index} value={value} />)}
    {display.authorPanels?.length > 0 && panelContext?.visible !== false && !collapsed &&
      <MessageAuthorPanels panels={display.authorPanels} context={panelContext} />}
  </> : null;
  return (
    <article id={`msg-floor-${floor}`} className={`msg-block mrp-message ${isUser ? "is-user" : "is-assistant"}`} data-message-id={messageId} data-floor={floor} data-streaming={streaming ? 'true' : undefined}>
      <OriginalMessageSpeaker speaker={speaker} />
      {collapsible && !collapsed && <MessageReadingNavigation />}
      <div id={`message-reading-${floor}`} className={`message-reading-body${collapsed ? ' is-collapsed' : ''}`} data-message-collapsed={String(collapsed)}>
        {authorContent ? <>{saved && <div className="msg-user-bubble">{saved}</div>}
          {collapsed && <OriginalReadingProse text={messageCopyText(text, { isUser })} />}<div hidden={collapsed}>{authorContent}</div></>
          : isUser ? <div className="msg-user-bubble">{saved}{body}</div> : body}
        <MessageMediaAttachments attachments={mediaAttachments} />
      </div>
      {collapsible && <button type="button" className="msg-micro-btn message-reading-toggle" data-action="toggle-message-reading"
        aria-expanded={!collapsed} aria-controls={`message-reading-${floor}`} onClick={event => {
          jumpMessageReading(event.currentTarget, 'start'); setExpanded(!expanded);
        }}>{collapsed ? '展开全文' : '收起'}</button>}
      {collapsible && !collapsed && <MessageReadingNavigation />}
      {onQuote && selectedQuote && <button type="button" className="msg-micro-btn" data-action="quote-message-selection"
        onMouseDown={event => event.preventDefault()} onClick={() => { onQuote(selectedQuote); setSelected(null); }}>引用这段来回复</button>}
      <MessageActionBar messageId={messageId} isUser={isUser} onCopy={onCopy} onEdit={onEdit} onDelete={onDelete}
        onRetry={onRetry} onFork={onFork} forkLabel={forkLabel} forkBlocked={forkBlocked}
        editActionId={editActionId} editLabel={editLabel} editBlocked={editBlocked} mediaActions={mediaActions} />
    </article>
  );
}

// Reuse the approved OpenDesign play-polish button, unchanged.
export function ScrollToBottomButton({ visible, hasUnread, onClick }: {
  visible: boolean;
  hasUnread: boolean;
  onClick: () => void;
}) {
  if (!visible) return null;
  return (
    <button
      type="button"
      className={`od-scroll-bottom-btn${hasUnread ? ' has-unread' : ''}`}
      data-has-unread={hasUnread ? 'true' : undefined}
      aria-label={hasUnread ? '有新内容，回到底部' : '回到底部'}
      onClick={onClick}
    >
      <svg className="od-micro-glyph" viewBox="0 0 24 24" aria-hidden="true">
        <path d="m7 10 5 5 5-5" />
        <path d="m7 15 5 5 5-5" />
      </svg>
      <span>{hasUnread ? '有新内容 · 回到底部' : '回到底部'}</span>
    </button>
  );
}
