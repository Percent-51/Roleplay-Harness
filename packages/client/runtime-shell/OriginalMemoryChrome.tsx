// 沿用 OpenDesign 原记忆页按钮与动效，分类直接筛选已有记录。
export const originalMemoryTabs = [{"id":"all","label":"全部"},{"id":"entity_registry","label":"人地物档案"},{"id":"relationship_impression","label":"关系印象"},{"id":"story_diary","label":"剧情日记"},{"id":"player_note","label":"手写与置顶"}] as const;
export type MemorySection = typeof originalMemoryTabs[number]['id'];

export function OriginalMemoryTab({ tab, selected, onClick }: { tab: typeof originalMemoryTabs[number]; selected: boolean; onClick: () => void }) {
  return (<button type="button" className="subtab-btn" role="tab" data-action="set-memory-scope" data-scope={tab.id} aria-selected={selected} aria-controls="memory-tab-content" onClick={onClick}>{tab.label}</button>);
}

export function OriginalMemoryRuntime({ runtimeId, name, selected, onClick }: { runtimeId: string; name: string; selected: boolean; onClick: () => void }) {
  return (<button type="button" className={selected ? "group-mode-btn is-active" : "group-mode-btn"} data-action="set-memory-system" data-sys-id={runtimeId} aria-pressed={selected} onClick={onClick}>{name}</button>);
}
