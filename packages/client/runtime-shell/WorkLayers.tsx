import { useEffect, useRef, useState } from 'react';

/** 布局只发给本层文档；adapter负责原SDK/事件/存储，不把卡内容交shell执行。 */
function WorkLayer({ layer, Frame, stageRef, messagesRef, visible, occluded, blocked, action, onError }: any) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const pushLayout = useRef<() => void>(() => {});
  const [compact, setCompact] = useState(true);
  const [userExpanded, setUserExpanded] = useState<boolean | null>(null);
  const expanded = userExpanded ?? !compact;
  const shown = visible && (layer.placement !== 'hud' || expanded);
  const shownRef = useRef(shown); shownRef.current = shown;
  const hudWidth = layer.hudWidth ?? 300;
  useEffect(() => {
    const stage = stageRef.current, messages = messagesRef.current;
    const readingColumn = messages?.querySelector('.mrp-reading-column');
    if (!stage || !messages || !readingColumn) return;
    const origin = new URL(layer.surface.url).origin;
    const motion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const send = () => {
      const element = frameRef.current;
      if (!element?.contentWindow) return;
      const box = element.getBoundingClientRect(), area = stage.getBoundingClientRect(), viewport = messages.getBoundingClientRect();
      const column = readingColumn.getBoundingClientRect();
      if (![box.width, box.height, area.width, column.left, column.right, viewport.top, viewport.bottom, box.left, box.top].every(Number.isFinite)) return;
      setCompact(area.width < hudWidth + 640);
      element.contentWindow.postMessage({ type: 'runtime-surface-layout', width: box.width, height: box.height,
        column: { left: column.left - box.left, right: column.right - box.left, top: viewport.top - box.top, bottom: viewport.bottom - box.top },
        scheme: document.body.hasAttribute('data-ds-dark-theme') ? 'dark' : 'light',
        reducedMotion: Boolean(motion?.matches), visible: shownRef.current && document.visibilityState !== 'hidden' }, origin);
    };
    pushLayout.current = send;
    const request = (event: MessageEvent) => {
      if (event.source === frameRef.current?.contentWindow && event.origin === origin && event.data?.type === 'runtime-surface-layout-request') send();
    };
    const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(send);
    resize?.observe(stage); resize?.observe(messages); resize?.observe(readingColumn); if (frameRef.current) resize?.observe(frameRef.current);
    const theme = typeof MutationObserver === 'undefined' ? null : new MutationObserver(send);
    theme?.observe(document.body, { attributes: true, attributeFilter: ['data-ds-dark-theme'] });
    window.addEventListener('message', request); window.addEventListener('resize', send);
    document.addEventListener('visibilitychange', send); document.addEventListener('scroll', send, true);
    motion?.addEventListener('change', send);
    send();
    return () => {
      pushLayout.current = () => {}; resize?.disconnect(); theme?.disconnect();
      window.removeEventListener('message', request); window.removeEventListener('resize', send);
      document.removeEventListener('visibilitychange', send); document.removeEventListener('scroll', send, true);
      motion?.removeEventListener('change', send);
    };
  }, [layer.surface.url, hudWidth, stageRef, messagesRef]);
  useEffect(() => { pushLayout.current(); }, [shown]);
  const isHud = layer.placement === 'hud', isBackdrop = layer.placement === 'backdrop';
  return <div className={`mrp-layer is-${layer.placement}${isHud && !expanded ? ' is-collapsed' : ''}`} data-layer-id={layer.layerId}
    aria-hidden={isBackdrop || occluded || undefined} {...{ inert: occluded ? '' : undefined }}>
    {isHud && <button type="button" className="mrp-layer-toggle" aria-expanded={expanded}
      onClick={() => setUserExpanded(!expanded)}>{expanded ? '收起作品面板' : '展开作品面板'}</button>}
    {layer.placement === 'takeover' && <button type="button" className="mrp-layer-exit" disabled={blocked}
      onClick={event => action(layer.exitActionId, event.currentTarget)}>文字模式</button>}
    <div className="mrp-layer-document" hidden={isHud && !expanded} style={isHud ? { width: hudWidth } : undefined}>
      <Frame surface={layer.surface} layerPlacement={layer.placement} frameRef={frameRef} onLoad={() => pushLayout.current()} onError={onError} />
    </div>
  </div>;
}

export function WorkLayers({ layers = [], occluded = false, ...props }: any) {
  const takeover = layers.some(layer => layer.placement === 'takeover');
  return layers.map(layer => <WorkLayer key={`${layer.layerId}:${layer.placement}:${layer.surface.url}`} layer={layer} {...props}
    occluded={occluded || takeover && layer.placement !== 'takeover'} visible={props.visible && !occluded && (!takeover || layer.placement === 'takeover')} />);
}
