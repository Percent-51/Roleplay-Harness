// 由 project-original-workshop-pages.mjs 从原工坊模板生成。
import type { CSSProperties } from 'react';

export const originalWorkshopPages = {
    assistant: {
      title: "制作助手",
      tabs: []
    },
    coop: {
      title: "Living-World",
      agentTag: "Living-World · 世界建模与多角色制卡 Agent",
      tabs: [
        { key: "assistant", label: "制作助手" },
        { key: "world", label: "世界与建模槽位" },
        { key: "cast", label: "人物与关系" },
        { key: "scene", label: "场景与触发" },
        { key: "ui", label: "UI 展示" }
      ]
    },
    st: {
      title: "SillyTavern",
      agentTag: "SillyTavern · 传统角色卡制作 Agent",
      tabs: [
        { key: "assistant", label: "制作助手" },
        { key: "persona", label: "基本与开场" },
        { key: "worldbook", label: "世界书" },
        { key: "regex", label: "正则脚本" },
        { key: "uitemplate", label: "UI 模板与变量" },
        { key: "preset", label: "预设" }
      ]
    },
    dsh: {
      title: "Agent-Tavern",
      agentTag: "Agent-Tavern · 剧情与角色创作 Agent",
      tabs: [
        { key: "assistant", label: "制作助手" },
        { key: "persona", label: "基本与开场" },
        { key: "worldbook", label: "世界书与智能注入" },
        { key: "regex", label: "正则与脚本" },
        { key: "uitemplate", label: "UI 模板与变量" }
      ]
    },
    chat: {
      title: "Live-Chat",
      agentTag: "Live-Chat · 群聊作品制作 Agent",
      tabs: [
        { key: "assistant", label: "制作助手" },
        { key: "rooms", label: "房间与群拓扑" },
        { key: "members", label: "群友与发言习性" },
        { key: "relations", label: "关系网与隔离" },
        { key: "rules", label: "群规与机制" }
      ]
    }
  };

export function OriginalWorkshopTab({ tab, selected, onSelect, disabled = false }: { tab: { key: string; label: string }; selected: boolean; onSelect: () => void; disabled?: boolean }) {
  return (<button type="button" className="subtab-btn" role="tab" data-action="set-workshop-subtab" data-subtab={tab.key} aria-selected={selected} disabled={disabled} onClick={onSelect}>{tab.label}</button>);
}

interface ConvertProps {
  sources: { key: string; title: string; runtimeName: string }[];
  targets: { id: string; label: string }[];
  sourceKey: string;
  targetKey: string;
  onSource: (value: string) => void;
  onTarget: (value: string) => void;
}

export function OriginalWorkshopConvert({ sources, targets, sourceKey, targetKey, onSource, onTarget }: ConvertProps) {
  return null;
}
