// 由 project-original-workbench-stream.mjs 从 OpenDesign 原制作助手模板生成。
import { useLayoutEffect, useRef } from 'react';
import type { ReactNode } from 'react';

export function OriginalWorkbenchShell({ state, children, composer, resultRevision = 0, revealGuide = false, hidden = false, region = 'od-workshop-assistant' }: { hidden?: boolean; state: 'ready' | 'unavailable'; children: ReactNode; composer: ReactNode; resultRevision?: number | string; region?: string; revealGuide?: boolean }) {
  const streamRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const stream = streamRef.current;
    if (!resultRevision || !stream) return;
    const result = stream.querySelector(revealGuide ? '[data-region="od-ws-opening-question"]' : '[data-region="od-ws-diff-preview"]');
    if (!result) return;
    // 只在原工作区对齐新差异头；不让 scrollIntoView 带动外层工坊页面。
    const offset = result.getBoundingClientRect().top - stream.getBoundingClientRect().top - stream.clientTop;
    if (offset) stream.scrollTop += offset;
  }, [resultRevision, revealGuide]);
  return (
    <section className="ws-agent-shell" hidden={hidden} style={hidden ? { display: 'none' } : undefined} data-region={region} data-assistant-state={state} aria-label="游戏外制作助手">
      <div className="ws-agent-stream" id="ws-agent-stream" role="region" aria-label="制作助手工作区" tabIndex={0} ref={streamRef}>
        {children}
      </div>
      {composer}
    </section>
  );
}

export function OriginalWorkbenchResult({ children }: { children: ReactNode }) {
  return (<div className="ws-agent-msg is-assistant">{children}</div>);
}

export function OriginalWorkbenchGuideMessage({ role, children, region }: { role: 'user' | 'assistant'; children: ReactNode; region?: string }) {
  return (<div className={`ws-agent-msg ${role === 'user' ? 'is-user' : 'is-assistant'}`} data-region={region}><div className="ws-agent-bubble">{children}</div></div>);
}
