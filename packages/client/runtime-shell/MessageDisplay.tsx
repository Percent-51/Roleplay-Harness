import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { buildStaticDisplayDocument } from './custom-ui/sandboxed-surface.mjs';
import { statusDisplayRows } from './message-display.mjs';
import { fillStaticDisplayDraft, prepareStaticDisplayImages, receiveStaticDisplayDraft, staticDisplayDraftOptions } from './static-display-host.mjs';

export const StaticDisplayContext = createContext<any>(null);

/** Static display executes only host-generated sizing and declared draft interactions. */
export function StaticMessageDisplay({ html, css = '', title = '消息状态栏' }: { html: string; css?: string; title?: string }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const context = useContext(StaticDisplayContext);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const iframe = frame.current; if (!iframe) return;
    const doc = iframe.ownerDocument, win = doc.defaultView!;
    const bytes = new Uint32Array(4); win.crypto.getRandomValues(bytes);
    const token = Array.from(bytes, n => n.toString(16)).join('-');
    const options = staticDisplayDraftOptions(doc, html);
    let retired = false, resource: any;
    const resize = (event: MessageEvent) => {
      if (event.source !== iframe.contentWindow || event.data?.type !== 'message-display.resize' || event.data.token !== token) return;
      if (Number.isSafeInteger(event.data.height) && event.data.height > 0)
        iframe.style.height = `${Math.max(80, Math.min(24000, event.data.height))}px`;
    };
    const fill = (event: MessageEvent) => receiveStaticDisplayDraft(event, { iframe, token, options,
      onFill: (text: string) => fillStaticDisplayDraft(doc, text) });
    win.addEventListener('message', resize);
    win.addEventListener('message', fill);
    setError(null);
    iframe.srcdoc = buildStaticDisplayDocument({ document: doc, html, css, nonce: token, token });
    if (context) void prepareStaticDisplayImages({ document: doc, html, play: context.play, networkAuthorization: context.networkAuthorization })
      .then(value => {
        if (retired) { void value.close(); return; }
        resource = value;
        if (value.html !== html) iframe.srcdoc = buildStaticDisplayDocument({ html: value.html, css, nonce: token, token });
      }, cause => { if (!retired) setError(`图片加载失败：${cause.code ?? ''} ${cause.message}`); });
    return () => { retired = true; win.removeEventListener('message', resize); win.removeEventListener('message', fill);
      iframe.removeAttribute('srcdoc'); void resource?.close(); };
  }, [html, css, context?.play?.cardUiIdentity?.workspaceId, context?.play?.cardUiIdentity?.runtimeId,
    context?.play?.cardUiIdentity?.workId, context?.play?.cardUiIdentity?.cardRevision, context?.play?.memoryScope?.sessionId,
    context?.play?.memoryScope?.branchId, context?.networkAuthorization?.revision]);
  return <><iframe ref={frame} title={title} data-message-display="static" sandbox="allow-scripts"
    referrerPolicy="no-referrer" style={{ display: 'block', width: '100%', border: 0, height: 160 }} />
    {error && <p role="alert">{error}</p>}</>;
}

export function MessageStatus({ value }: { value: string }) {
  if (/<(?:section|div|table|style|dl)\b/i.test(value)) return <StaticMessageDisplay html={value} />;
  return <section className="msg-display-status" aria-label="消息状态栏" data-message-display="status"
    style={{ margin: '12px 0', padding: '12px 16px', border: '1px solid var(--border-subtle)', borderRadius: 'var(--radius-md)', fontSize: '16px' }}>
    <dl style={{ margin: 0, display: 'flex', flexWrap: 'wrap', gap: '8px 24px' }}>
      {statusDisplayRows(value).map((row: any, index: number) => <div key={index} style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
        {row.label !== null && <dt style={{ color: 'var(--text-secondary)' }}>{row.label}</dt>}
        <dd style={{ margin: 0, whiteSpace: 'pre-wrap' }}>{row.value}</dd>
      </div>)}
    </dl>
  </section>;
}
