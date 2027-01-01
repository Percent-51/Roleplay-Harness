// 最初由 OpenDesign 原卡片模板生成；当前组件在普通生产源码中维护。
import { RealCover } from './WorkCover.tsx';
import readinessCss from './library-work-readiness.css';

export type WorkAvailability = { state: string; label: string; message: string; canOpen: boolean; externalRuntime?: boolean; modelSettingsRequired?: boolean };
type Props = { cardKey: string; skin: string; systemName: string; title: string; coverUrl?: string | null; identityLabel?: string; availability?: WorkAvailability; isReady: boolean; isPlaying: boolean; isExpanded: boolean; selectMode?: boolean; isSelected?: boolean; onActivate: () => void; onReference?: () => void; onConfigureModel?: () => void };

export function OriginalWorksCard({ cardKey, skin, systemName, title, coverUrl, identityLabel, availability, isReady, isPlaying, isExpanded, selectMode, isSelected, onActivate, onReference, onConfigureModel }: Props) {
  return (
      <article className="spatial-card" data-card-id={cardKey} data-sys={skin}>
        <style>{readinessCss}</style>
        <button type="button" className="spatial-card-trigger" data-action="spatial-card-click" data-card-id={cardKey} aria-expanded={selectMode ? undefined : isExpanded} aria-pressed={selectMode ? isSelected : undefined} onClick={onActivate}>
          <div className="spatial-cover-wrap">
            <RealCover coverUrl={coverUrl} title={title} alt={title} />
            <div className="work-card-foil" aria-hidden="true"></div>
            <div className="work-card-prism" aria-hidden="true"></div>
            <div className="work-card-rim" aria-hidden="true"></div>
            <span className="works-select-check" aria-hidden="true">{isSelected ? "✓" : ""}</span>
            <span className="card-return-badge" aria-hidden="true"><svg className="od-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg></span>
            <span className={isReady ? "system-badge" : "system-badge is-missing"}>{systemName}</span>
            {isPlaying && <span className="playing-pill">正在游玩</span>}
            <div className="spatial-card-overlay">
              {availability && <span className="inspect-tag-chip work-availability" data-work-availability={availability.state} title={availability.message}>{availability.label}</span>}
              <div className="spatial-card-title od-truncate">{title}</div>
              {identityLabel && <div className="spatial-card-meta-row">
                <span className="spatial-card-author od-truncate">{identityLabel}</span>
              </div>}
            </div>
          </div>
          {availability && <span className="work-card-readiness" data-region="work-readiness-description">{availability.message}</span>}
        </button>
        {availability?.modelSettingsRequired && onConfigureModel && !selectMode && <button type="button" className="btn-secondary"
          data-action="configure-work-model" onClick={event => { event.stopPropagation(); onConfigureModel(); }}>去配置模型</button>}
        {availability?.externalRuntime && <details className="work-card-runtime-explanation">
          <summary data-action="work-runtime-explanation">运行说明</summary>
          <p>完整游玩需要原运行环境。本包不会自动安装或启动外部底座；角色卡与原始开场仍保留。</p>
        </details>}
        {onReference && !selectMode && <button type="button" className="btn-secondary" aria-label={`关联参考卡 ${title} 至工坊助手`} onClick={event => { event.stopPropagation(); onReference(); }}>关联至工坊助手</button>}
      </article>
  );
}
