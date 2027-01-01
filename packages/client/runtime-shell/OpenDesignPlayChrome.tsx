import type { ComponentProps, ReactNode, Ref } from 'react';
import { OriginalSidebarRecent } from './OriginalSidebarRecent.tsx';
import { OriginalStoryCapsule, OriginalStoryPopover, OriginalStorySaveRow } from './OriginalPlayPresentation.tsx';
import { OriginalIslandTool, OriginalModelQuick } from './OriginalIslandPopovers.tsx';
import { OriginalReadingRail, OriginalReadingTick } from './OriginalReadingPresentation.tsx';
import messageActionsCss from './message-actions.css';
import { PlayBreadcrumbs } from './PlayBreadcrumbs.tsx';

type ChromeProps = {
  slots: { recent: Ref<HTMLDivElement>; capsule: Ref<HTMLDivElement>; story: Ref<HTMLDivElement>; topbar: Ref<HTMLDivElement>;
    breadcrumb?: Ref<HTMLDivElement>;
    island: Ref<HTMLDivElement>; model: Ref<HTMLDivElement>; heading: Ref<HTMLDivElement>; floors: Ref<HTMLDivElement> };
  recent: Array<ComponentProps<typeof OriginalSidebarRecent>>;
  breadcrumb?: ComponentProps<typeof PlayBreadcrumbs>;
  capsule: ComponentProps<typeof OriginalStoryCapsule>;
  story: {
    current: Omit<ComponentProps<typeof OriginalStoryPopover>, 'rows' | 'libraryLink'> | null;
    loading: boolean; error: boolean; retryBlocked: boolean; onRetry: () => void;
    saves: Array<ComponentProps<typeof OriginalStorySaveRow>>;
    empty: { resume: { label: string; disabled: boolean; onClick: () => void } | null } | null;
    onLibrary: () => void;
  };
  topbar: { readingEnd: ReactNode; archive?: ReactNode; writingPreset?: ReactNode; save: { label: string; disabled: boolean; onClick: () => void } | null };
  island: ComponentProps<typeof OriginalIslandTool> | null;
  model: ComponentProps<typeof OriginalModelQuick> | null;
  heading: { exit: { label: string; disabled: boolean; buttonRef: Ref<HTMLButtonElement>; onClick: (button: HTMLButtonElement) => void } | null;
    banners: ReactNode };
  floors: Array<{ messageId: string } & ComponentProps<typeof OriginalReadingTick>>;
};

/** 完整游玩外层chrome；Root持有条件、原回调/ref、DOM采用与所有业务生命周期。 */
export function OpenDesignPlayChrome({ slots, recent, breadcrumb, capsule, story, topbar, island, model, heading, floors }: ChromeProps) {
  return <>
    <div ref={slots.breadcrumb} className="rph-slot-contents">{breadcrumb && <PlayBreadcrumbs {...breadcrumb} />}</div>
    <div ref={slots.recent} className="rph-slot-contents">
      {recent.map(item => <OriginalSidebarRecent key={item.cardKey} {...item} />)}
    </div>
    <div ref={slots.capsule} className="rph-slot-contents">
      <OriginalStoryCapsule {...capsule} />
    </div>
    <div ref={slots.story} className="rph-slot-contents">
      {story.current && <OriginalStoryPopover {...story.current}
        rows={<>
          {story.loading && <p className="rph-session-status" role="status">正在读取当前作品存档…</p>}
          {story.error && <div className="rph-session-error" role="alert">
            <span>读取当前作品存档失败。</span>
            <button type="button" className="btn-secondary" disabled={story.retryBlocked} onClick={story.onRetry}>重试</button>
          </div>}
          {story.saves.map(row => <OriginalStorySaveRow key={row.sessionId} {...row} />)}
        </>}
        libraryLink={<button type="button" className="btn-secondary" onClick={story.onLibrary}>前往作品库切换其他作品</button>}
      />}
      {story.empty && <div className="od-stack" style={{ '--od-gap': '10px' } as any}>
        <p className="rph-session-status">当前尚未打开作品会话。</p>
        {story.empty.resume && <button type="button" className="btn-primary" disabled={story.empty.resume.disabled} onClick={story.empty.resume.onClick}>
          {story.empty.resume.label}
        </button>}
        <button type="button" className="btn-secondary" onClick={story.onLibrary}>前往作品库选择作品</button>
      </div>}
    </div>
    <div ref={slots.topbar} className="rph-slot-contents">
      <style>{messageActionsCss}</style>
      {topbar.readingEnd}
      {topbar.writingPreset}
      {topbar.archive}
      {topbar.save && <button type="button" id="btn-play-save-close" className="rph-play-save-btn" data-action="play-save-close"
        disabled={topbar.save.disabled} onClick={topbar.save.onClick}>{topbar.save.label}</button>}
    </div>
    <div ref={slots.island} className="rph-slot-contents">
      {island && <OriginalIslandTool {...island} />}
    </div>
    <div ref={slots.model} className="rph-slot-contents">
      {model && <OriginalModelQuick {...model} />}
    </div>
    <div ref={slots.heading} className="rph-slot-contents">
      {heading.exit && <div className="mrp-content-heading">
        <strong>{heading.exit.label}</strong>
        <button ref={heading.exit.buttonRef} type="button" className="btn-secondary" disabled={heading.exit.disabled}
          onClick={event => heading.exit!.onClick(event.currentTarget)}>退回纯文字</button>
      </div>}
      {heading.banners}
    </div>
    <div ref={slots.floors} className="rph-slot-contents">
      {floors.length > 0 && <OriginalReadingRail>
        {floors.map(({ messageId, ...tick }) => <OriginalReadingTick key={messageId} {...tick} />)}
      </OriginalReadingRail>}
    </div>
  </>;
}
