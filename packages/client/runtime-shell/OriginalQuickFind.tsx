// 由 project-original-quick-find.mjs 从 OpenDesign 原快速找卡和短反馈模板生成。
export function OriginalQuickFindResult({ cardKey, title, system, onPick }: { cardKey: string; title: string; system: string; onPick: () => void }) {
  return (
    <button type="button" className="quick-find-item" data-action="quick-find-pick" data-card-id={cardKey} onClick={onPick}>
            <span className="od-truncate" style={{ fontWeight: 500 }}>{title}</span>
            <span style={{ fontSize: "11.5px", color: "var(--text-muted)", whiteSpace: "nowrap" }}>{system}</span>
          </button>
  );
}
export function OriginalQuickFindEmpty() {
  return (<div style={{ padding: 16, textAlign: "center", fontSize: 13, color: "var(--text-muted)" }}>未找到匹配作品</div>);
}
export const originalToastClass = "toast-item";
export const originalToastDurationMs = 2800;
