// 由 project-original-play.mjs 投影 OpenDesign 原游玩页。状态和动作仍由 Root 提供。
import type { CSSProperties, ReactNode } from 'react';
import { RealCover } from './WorkCover.tsx';

export function OriginalStoryCapsule({ cover, title, expanded }: { cover?: { url?: string | null; title: string }; title: string; expanded: boolean }) {
  return (<>
        {cover && <span className="story-capsule-avatar">
          <RealCover coverUrl={cover.url} title={cover.title} className="od-media od-media-cover" />
        </span>}
        <span className="story-capsule-title od-truncate">{title}</span>
        {expanded ? <svg className="od-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m18 15-6-6-6 6"/></svg> : <svg className="od-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>}
  </>);
}

type PopoverProps = { coverUrl?: string | null; title: string; systemName: string; description: string; floor: number; textLength: number; savesCount: number | string; rows: ReactNode; libraryLink: ReactNode; onInspect: () => void; onCreate?: () => void; busy: boolean };

export function OriginalStoryPopover({ coverUrl, title, systemName, description, floor, textLength, savesCount, rows, libraryLink, onInspect, onCreate, busy }: PopoverProps) {
  return (
          <div className="od-stack" style={{ '--od-gap': '12px' } as CSSProperties}>
            <button type="button" className="story-pop-card-btn" data-action="open-play-inspect" title="点击检视作品详情大卡" onClick={onInspect}>
              <div className="story-pop-cover">
                <RealCover coverUrl={coverUrl} title={title} alt={title} />
              </div>
              <div className="story-pop-meta">
                <div className="story-pop-title-row">
                  <strong className="story-pop-title od-truncate">{title}</strong>
                  <span className="story-pop-inspect-hint">检视大卡</span>
                </div>
                <span className="story-pop-sub">{systemName} · 第 <span className="od-nowrap">{floor} 层</span> · 累计 <span className="od-nowrap">{textLength} 字</span></span>
                <p className="story-pop-synopsis">{description}</p>
              </div>
            </button>
            <div className="story-pop-saves">
              <div className="story-pop-saves-head">
                <span className="story-pop-saves-label">当前作品存档（{savesCount}）</span>
                {onCreate && <button type="button" className="story-pop-new-save" data-action="story-new-save" disabled={busy} onClick={onCreate}>
                  <svg className="od-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 5v14"/><path d="M5 12h14"/></svg><span>新开存档</span>
                </button>}
              </div>
              <div className="story-pop-saves-list">
                {rows}
              </div>
            </div>
            {libraryLink}
          </div>
  );
}

export function OriginalStorySaveRow({ sessionId, name, meta, active, busy, onChoose }: { sessionId: string; name: string; meta: string; active: boolean; busy: boolean; onChoose: () => void }) {
  return (
                    <button type="button" className={active ? "story-pop-save-item is-active" : "story-pop-save-item"} data-action="story-switch-save" data-session-id={sessionId} aria-current={active ? "true" : undefined} disabled={busy} onClick={onChoose}>
                      <span className="od-fill od-truncate">{name}</span>
                      <span className="story-pop-save-meta">{meta}</span>
                      {active && <svg className="od-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>}
                    </button>
  );
}

export function countOriginalPlayText(messages: readonly { text?: unknown }[]) {
    return messages.reduce((sum, m) => {
      const txt = (typeof m.text === "string" ? m.text : "").replace(/<[^>]+>/g, "");
      return sum + txt.length;
    }, 0);
  }

const primaryIcons = {
  "send": "<svg class=\"od-icon\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.75\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"m5 12 14-7-4 14-3-5-7-2Z\"/></svg>",
  "stop": "<svg class=\"od-icon\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.75\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><rect x=\"6\" y=\"6\" width=\"12\" height=\"12\" rx=\"2\"/></svg>"
};

export function syncOriginalPlayPrimaryIcon(button: HTMLElement | null, generating: boolean) {
  if (!button) return;
  const name = generating ? 'stop' : 'send';
  if (button.dataset.primaryIcon === name) return;
  const fragment = button.ownerDocument.createElement('template');
  fragment.innerHTML = primaryIcons[name];
  const previous = button.querySelector(':scope > svg');
  if (previous) previous.replaceWith(fragment.content);
  else button.prepend(fragment.content);
  button.dataset.primaryIcon = name;
}
