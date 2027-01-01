// 由 project-original-inspect-card.mjs 投影 OpenDesign 检视原件。真实状态和动作由 Root 供给。
import type { ReactNode } from 'react';
import { RealCover } from './WorkCover.tsx';
import type { WorkAvailability } from './OriginalWorksCard.tsx';

type Props = { mode: 'works' | 'play'; cardKey: string; coverUrl?: string | null; title: string; identity?: ReactNode; systemName: string; availability?: WorkAvailability; isReady: boolean; isPlaying: boolean; workshopLabel: string; onWorkshop?: () => void; more?: ReactNode; badges?: ReactNode; description: string; contents?: ReactNode; footer: ReactNode };

export function OriginalInspectCard({ mode, cardKey, coverUrl, title, identity, systemName, availability, isReady, isPlaying, workshopLabel, onWorkshop, more, badges, description, contents, footer }: Props) {
  return (
      <div className="inspect-unified-card" data-card-id={cardKey}>
        <div className="inspect-card-foil" aria-hidden="true"></div>
        <div className="inspect-unified-cover">
          <RealCover coverUrl={coverUrl} title={title} alt={title} />
          <div className="work-card-foil" aria-hidden="true"></div>
          <div className="work-card-prism" aria-hidden="true"></div>
          <div className="work-card-rim" aria-hidden="true"></div>
          <span className={isReady ? "system-badge" : "system-badge is-missing"}>{systemName}</span>
          {isPlaying && <span className="playing-pill">正在游玩</span>}
        </div>
        <div className="inspect-unified-body">
          <div className="inspect-panel-top">
            <div className="inspect-panel-head">
              <div className="inspect-panel-title-group">
                <h2 className="inspect-panel-title">{title}</h2>
                {identity}
              </div>
              <div className="inspect-panel-corner-tools">
                {more}
                {onWorkshop && <button type="button" className="icon-btn" data-action="edit-in-workshop" data-card-id={cardKey} title={workshopLabel} aria-label="工坊编辑" onClick={onWorkshop}><svg className="od-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg></button>}
                <button type="button" className="icon-btn" data-action={mode === "works" ? "collapse-expanded-card" : "close-play-inspect"} title={mode === "works" ? "收起卡片 (Esc)" : "收起卡片"} aria-label="收起"><svg className="od-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg></button>
              </div>
            </div>
            <div className="inspect-panel-badges">
              <span className={isReady ? "focus-sys-chip" : "focus-sys-chip is-missing"}>{systemName}</span>
              {availability && <span className="inspect-tag-chip work-availability" data-work-availability={availability.state}>{availability.label}</span>}
              {badges}
            </div>
          </div>
          <div className="inspect-panel-scroll">
            <p className="inspect-panel-synopsis">{description}</p>
            {mode === 'works' && contents}
          </div>
          <div className="inspect-panel-footer">{footer}</div>
        </div>
        {mode === "works" && <div className="inspect-card-foil" aria-hidden="true" />}
      </div>
  );
}

export function OriginalInspectLaunch({ cardKey, disabled, onLaunch, label }: { cardKey: string; disabled: boolean; onLaunch: () => void; label: string }) {
  return (
    <button type="button" className="btn-primary inspect-launch-btn" data-action="launch-card-direct" data-card-id={cardKey} disabled={disabled} onClick={onLaunch}>
                  <svg className="od-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 5.5A2.5 2.5 0 0 1 8.8 3.4l10.4 6.5a2.5 2.5 0 0 1 0 4.2L8.8 20.6A2.5 2.5 0 0 1 5 18.5v-13Z"/></svg><span>{label}</span>
                </button>
  );
}

export function OriginalInspectCheck() { return <svg className="od-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>; }
