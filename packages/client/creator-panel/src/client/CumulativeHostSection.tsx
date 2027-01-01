import { useEffect, useRef, useState } from 'react';
import { attachCumulativeApp } from './cumulative-app-runtime.mjs';

/** Caller owns both frames; the imported original artwork and controls remain unchanged. */
export function CumulativeHostSection({ controller, prepared, rpc, onRetry }: any) {
  const main = useRef<HTMLIFrameElement>(null), map = useRef<HTMLIFrameElement>(null);
  const [status, setStatus] = useState<any>({ kind: 'loading' });
  useEffect(() => {
    setStatus({ kind: 'loading' });
    const app = attachCumulativeApp({ mainFrame: main.current, mapFrame: map.current,
      prepared, controller, rpc, onStatus: setStatus });
    return () => app.dispose();
  }, [controller, prepared, rpc]);
  return <section aria-label="原卡界面" data-region="creator-panel-cumulative-frames" style={{ minWidth: 0 }}>
    <h3>原卡界面</h3>
    {status.kind === 'loading' && <p role="status">正在连接作品界面</p>}
    {status.kind === 'error' && <p role="alert" data-error-code={status.code}>
      作品界面连接已失效，请重新读取。{status.code}
    </p>}
    {status.kind === 'notice' && <p role="status">{status.text}</p>}
    <button type="button" onClick={onRetry}>重新读取</button>
    <iframe ref={main} title="作品状态与行动" sandbox="allow-scripts" referrerPolicy="no-referrer"
      style={{ display: 'block', width: '100%', height: '36rem', border: '1px solid currentColor' }} />
    <iframe ref={map} title="作品地图" sandbox="allow-scripts" referrerPolicy="no-referrer"
      style={{ display: 'block', width: '100%', height: '32rem', marginTop: '1rem', border: '1px solid currentColor' }} />
  </section>;
}
