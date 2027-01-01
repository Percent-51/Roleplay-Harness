import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { mountStShellPlay } from './st-card-shell-play.mjs';
import { jumpMessageReading, messageCopyText, shouldCollapseMessage } from './message-reading.mjs';
import { OriginalReadingProse } from './OriginalReadingPresentation.tsx';
import { MessageReadingNavigation, useMessageReadingExpansion } from './MessageReadingState.tsx';
import css from './message-actions.css';

/** Read-only collapse of the published native card slot; keep the original iframe mounted. */
export function NativeMessageReading({ actionSlot, message, streaming = false }: { actionSlot: HTMLElement; message: any; streaming?: boolean }) {
  const [expanded, setExpanded] = useMessageReadingExpansion(message?.messageId);
  const text = messageCopyText(message?.text, { isUser: message?.role === 'user' });
  const collapsed = shouldCollapseMessage(text, { expanded, streaming });
  const collapsible = shouldCollapseMessage(text, { streaming });
  useLayoutEffect(() => {
    // Native rows can contain either an inline_card or author-callback content.
    const surfaces = Array.from(actionSlot.parentElement?.children ?? []).filter(node => node !== actionSlot) as HTMLElement[];
    const hidden = surfaces.map(surface => surface.hidden);
    surfaces.forEach(surface => { surface.hidden = collapsed; });
    return () => { surfaces.forEach((surface, index) => { surface.hidden = hidden[index]; }); };
  }, [actionSlot, collapsed]);
  return <><style>{css}</style>
    {collapsible && !collapsed && <MessageReadingNavigation />}
    {collapsed && <div className="message-reading-body is-collapsed" data-message-collapsed="true"><OriginalReadingProse text={text} /></div>}
    {collapsible && <button type="button" className="msg-micro-btn message-reading-toggle" data-action="toggle-message-reading"
      aria-expanded={!collapsed} onClick={event => {
        jumpMessageReading(event.currentTarget, 'start'); setExpanded(!expanded);
      }}>{collapsed ? '展开全文' : '收起'}</button>}
    {collapsible && !collapsed && <MessageReadingNavigation />}
  </>;
}

/** Root keeps its existing composer/controller; this consumer owns only the card display. */
export function StCardShellPlay({ session, bridge, onDiagnostic, visible = true, renderMessageActions, messages = [], generating = false }: any) {
  const target = useRef<HTMLDivElement>(null), [error, setError] = useState<any>(null);
  const [bridgeGeneration, setBridgeGeneration] = useState(0), [authorizing, setAuthorizing] = useState(false);
  const needsGrant = session.compiled?.cardUi?.iframe === true && bridge?.card && !bridge.capabilityGate.isGranted(bridge.card, 'card_iframe');
  const [actionTargets, setActionTargets] = useState<Array<{ messageId: string; element: HTMLElement }>>([]);
  useEffect(() => {
    let active = true, mounted: any;
    setError(null);
    setActionTargets([]);
    if (needsGrant) return;
    const origin = session.cardBridge?.origin;
    const approvedOrigins = document.querySelector('meta[name="st-card-bridge-origin"]')?.getAttribute('content')?.split(' ') ?? [];
    if (origin && !approvedOrigins.includes(origin)) {
      location.hash = `st-card-bridge-resume=${encodeURIComponent(JSON.stringify(session.scope))}`; location.reload(); return;
    }
    void mountStShellPlay({ document, target: target.current, session, bridge, composer: false, ownsSession: false,
      onMessageMount: (messageId: string, element: HTMLElement) => { if (active) setActionTargets(previous => [...previous, { messageId, element }]); },
      onDiagnostic: (value: any) => { onDiagnostic?.(value); if (active) setError(value); } }).then(value => {
      mounted = value; if (!active) void mounted.close();
    }).catch(value => { if (active) setError(value); });
    return () => { active = false; void mounted?.close(); };
  }, [session, bridge, bridgeGeneration, needsGrant]);
  return <section hidden={!visible} data-region="st-card-shell-root"><div ref={target} />
    {needsGrant && <div role="group" aria-label="卡内界面授权"><p>仅原生：尚未授权卡内 iframe；授权后运行原作者界面。</p>
      <button type="button" disabled={authorizing} onClick={async () => {
        setAuthorizing(true); setError(null);
        try {
          const result = await bridge.authorize();
          const origins = document.querySelector('meta[name="st-card-bridge-origin"]')?.getAttribute('content')?.split(' ') ?? [];
          if (result.origin && !origins.includes(result.origin)) {
            location.hash = `st-card-bridge-resume=${encodeURIComponent(JSON.stringify(result.scope))}`; location.reload();
          } else setBridgeGeneration(value => value + 1);
        }
        catch (value) { setError(value); } finally { setAuthorizing(false); }
      }}>{authorizing ? '正在授权…' : '授权卡内界面'}</button></div>}
    {renderMessageActions && actionTargets.map(row => createPortal(<>
      <NativeMessageReading actionSlot={row.element} message={messages.find((message: any) => message.messageId === row.messageId)}
        streaming={generating && messages.at(-1)?.messageId === row.messageId} />
      {renderMessageActions(row.messageId)}</>, row.element, row.messageId))}
    {error && <p role="alert">{error.code ?? 'ST_CARD_DISPLAY_FAILED'}：{error.message}</p>}</section>;
}
