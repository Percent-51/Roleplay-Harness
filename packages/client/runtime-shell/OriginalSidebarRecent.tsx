// 由 project-original-sidebar-recent.mjs 从 OpenDesign 原 renderSidebar 模板生成。
export function OriginalSidebarRecent({ cardKey, title, hint, isCurrent, onPick }: {
  cardKey: string; title: string; hint: string; isCurrent: boolean; onPick: () => void;
}) {
  return (<button type="button" className={"drawer-recent-item" + (isCurrent ? " is-active" : "")} data-action="quick-play-recent" data-card-id={cardKey} title={hint} onClick={onPick}>
    <span className="drawer-recent-title">{title}</span>
    {isCurrent && <span className="drawer-recent-dot" aria-hidden="true"></span>}
  </button>);
}
