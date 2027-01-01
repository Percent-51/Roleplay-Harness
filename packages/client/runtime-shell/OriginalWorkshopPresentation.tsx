// 由 project-original-workshop.mjs 从原工坊模板生成，实际作品身份和目录仍由 Root 供给。
import { useLayoutEffect, useRef } from 'react';
import type { CSSProperties, KeyboardEvent, MouseEvent, ReactNode } from 'react';
import { RealCover } from './WorkCover.tsx';

export function OriginalWorkshopHead({ collapsed, onToggle, onRefresh, onNew, onPlay, newLabel, playLabel }: { collapsed: boolean; onToggle: () => void; onRefresh: () => void; onNew?: () => void; onPlay?: () => void; newLabel?: string; playLabel?: string }) {
  const toggleLabel = collapsed ? '展开作品列表' : '收起作品列表';
  const createLabel = newLabel ?? (onNew ? '新建卡片' : '此底座未连接新建卡片');
  const openLabel = playLabel ?? (onPlay ? '打开当前作品游玩入口' : '请选择支持统一游玩的作品');
  return (
              <div className={collapsed ? "ws-rail-head ws-rail-head--collapsed" : "ws-rail-head ws-rail-head--toolbar"}>
                {!collapsed && <div className="ws-rail-actions">
                  {onNew && <button type="button" className="icon-btn ws-rail-icon-btn" data-action="ws-rail-new-card" title={createLabel} aria-label={createLabel} onClick={onNew}>
                    <svg className="od-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 5v14"/><path d="M5 12h14"/></svg>
                  </button>}
                  {onPlay && <button type="button" className="icon-btn ws-rail-icon-btn" data-action="ws-agent-play-card" title={openLabel} aria-label={openLabel} onClick={onPlay}>
                    <svg className="od-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><line x1="6" y1="11" x2="10" y2="11"/><line x1="8" y1="9" x2="8" y2="13"/><line x1="15" y1="12" x2="15.01" y2="12"/><line x1="18" y1="10" x2="18.01" y2="10"/><path d="M17.32 5H6.68a4 4 0 0 0-3.978 3.59c-.006.052-.01.101-.017.152C2.604 9.416 2 14.456 2 16a3 3 0 0 0 3 3c1 0 1.5-.5 2-1l1.414-1.414A2 2 0 0 1 9.828 16h4.344a2 2 0 0 1 1.414.586L17 18c.5.5 1 1 2 1a3 3 0 0 0 3-3c0-1.545-.604-6.584-.685-7.258-.007-.05-.011-.1-.017-.151A4 4 0 0 0 17.32 5z"/></svg>
                  </button>}
                </div>}
                <button type="button" className="icon-btn ws-rail-icon-btn" data-action="toggle-workshop-rail" title={toggleLabel} aria-label={toggleLabel} aria-expanded={!collapsed} onClick={onToggle}>
                  {collapsed ? <svg className="od-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/><path d="m14 10 2 2-2 2"/></svg> : <svg className="od-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/><path d="m15 10-2 2 2 2"/></svg>}
                </button>
              </div>
  );
}

export function OriginalWorkshopList({ children }: { children: ReactNode }) {
  return (
              <div className="ws-rail-list" role="listbox" aria-label="作品列表">
                {children}
              </div>
  );
}

export function OriginalWorkshopCard({ cardKey, title, coverUrl, selected, onSelect, onPreview }: { cardKey: string; title: string; coverUrl?: string | null; selected: boolean; onSelect: () => void; onPreview: () => void }) {
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget || (event.key !== 'Enter' && event.key !== ' ')) return;
    event.preventDefault();
    onSelect();
  };
  const onCoverClick = (event: MouseEvent<HTMLButtonElement>) => { event.stopPropagation(); onPreview(); };
  return (
                  <div className={selected ? "ws-rail-card is-selected" : "ws-rail-card"} role="option" tabIndex={0} aria-selected={selected} onClick={onSelect} onKeyDown={onKeyDown} data-action="ws-rail-select-card" data-card-id={cardKey} data-workshop-card={cardKey} title={title}>
                    <button type="button" className="ws-rail-thumb ws-rail-thumb-btn" data-action="ws-preview-cover" data-card-id={cardKey} title="点击放大预览封面" aria-label={`预览《${title}》封面`} onClick={onCoverClick}>
                      <RealCover coverUrl={coverUrl} title={title} />
                    </button>
                    <span className="ws-rail-card-name">{title}</span>
                  </div>
  );
}

type PreviewProps = { cardKey: string; title: string; coverUrl?: string | null; systemName: string; ready: boolean; description?: string; onClose: () => void };

export function OriginalWorkshopCoverPreview({ cardKey, title, coverUrl, systemName, ready, description, onClose }: PreviewProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => { dialog.current?.showModal(); }, []);
  return (
    <dialog ref={dialog} id="ws-cover-preview-modal" className="ws-overlay-modal" aria-label={title} aria-modal="true" onClose={onClose}
        style={{ margin: 0, border: 0, width: '100%', height: '100%', maxWidth: 'none', maxHeight: 'none' }}
        onClick={event => { if (event.target === event.currentTarget) dialog.current?.close(); }}>
          <div className="inspect-unified-card" data-card-id={cardKey}>
            <div className="inspect-card-foil" aria-hidden="true"></div>
            <div className="inspect-unified-cover">
              <RealCover coverUrl={coverUrl} title={title} alt={title} />
              <div className="work-card-foil" aria-hidden="true"></div>
              <div className="work-card-prism" aria-hidden="true"></div>
              <div className="work-card-rim" aria-hidden="true"></div>
              <span className={ready ? "system-badge" : "system-badge is-missing"}>{systemName}</span>
            </div>
            <div className="inspect-unified-body">
              <div className="inspect-panel-top">
                <div className="inspect-panel-head">
                  <div className="inspect-panel-title-group">
                    <h2 className="inspect-panel-title">{title}</h2>
                  </div>
                  <div className="inspect-panel-corner-tools">
                    <button type="button" className="icon-btn" data-action="close-ws-overlay" onClick={() => dialog.current?.close()} title="收起卡片" aria-label="收起"><svg className="od-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg></button>
                  </div>
                </div>
                <div className="inspect-panel-badges">
                  <span className={ready ? "focus-sys-chip" : "focus-sys-chip is-missing"}>{systemName}</span>
                </div>
              </div>
              <div className="inspect-panel-scroll">
                <p className="inspect-panel-synopsis">{description || "暂无作品简介"}</p>
              </div>
              <div className="inspect-panel-footer">
                <div className="od-row" style={{ '--od-gap': '8px' } as CSSProperties}>
                  <button type="button" className="btn-primary od-fill" data-action="close-ws-overlay" onClick={() => dialog.current?.close()}>完成</button>
                </div>
              </div>
            </div>
          </div>
    </dialog>
  );
}
