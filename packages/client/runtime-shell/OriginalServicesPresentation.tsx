// 由 project-original-services.mjs 从 OpenDesign 原扩展与记忆模板生成。
// 原系统状态行由 project-original-systems-header.mjs 直接提取，同原页头一起消费。
import type { CSSProperties, ReactNode } from 'react';

export function OriginalSystemsList({ children }: { children: ReactNode }) {
  return (
        <div className="list-card" aria-label="当前运行状态">
          {children}
        </div>
  );
}

export function OriginalSystemRow({ runtimeId, name, status, summary, expanded, toggle, detailsId, details }: { runtimeId: string; name: string; status: ReactNode; summary: ReactNode; expanded: boolean; toggle: () => void; detailsId: string; details: ReactNode }) {
  return (
              <div data-runtime={runtimeId} style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                <div className="list-row" style={{ borderBottom: 0 }}>
                  <button type="button" className="od-field od-fill" style={{ textAlign: 'left' }} data-action="toggle-ext-detail" data-ext-id={runtimeId} aria-expanded={expanded} aria-controls={detailsId} onClick={toggle}>
                    <div className="od-row" style={{ '--od-gap': '8px' } as CSSProperties}>
                      <strong style={{ fontSize: '15px' }}>{name}</strong>
                      {status}
                    </div>
                    {summary && <span style={{ fontSize: '13px', color: 'var(--text-secondary)' }}>{summary}</span>}
                  </button>
                </div>
                <div className="fold-content" id={detailsId} style={{ background: 'var(--bg-surface)', fontSize: '13px', color: 'var(--text-secondary)' }} hidden={!expanded}>
                  {details}
                </div>
              </div>
  );
}


export function OriginalSystemsStatus({ summary, disabled, refresh }: { summary: ReactNode; disabled: boolean; refresh: () => void }) {
  return (
                  <div className="od-row od-fixed" style={{ "--od-gap": "8px" } as CSSProperties} data-region="od-original-systems-status">
                    <span className="od-nowrap" style={{ fontSize: "12px", color: "var(--text-muted)" }} role="status">{summary}</span>
                    <button type="button" className="btn-secondary" disabled={disabled} onClick={refresh}>刷新运行状态</button>
                  </div>
  );
}

export function OriginalMemoryEmpty({ art, alt, title, description, action }: { art: string; alt: string; title: string; description?: string; action?: { label: string; onClick: () => void } }) {
  return (
        <div className="mascot-empty-state">
          <img className="mascot-empty-art" src={art} width={184} height={138} alt={alt} />
          <p className="mascot-empty-title">{title}</p>
          {description && <p className="mascot-empty-sub">{description}</p>}
          {action && <button type="button" className="btn-primary" onClick={action.onClick}>{action.label}</button>}
        </div>
  );
}
