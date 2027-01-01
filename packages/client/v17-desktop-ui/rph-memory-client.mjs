// Shared rph-memory@1 client helpers for Desktop v17 and Mobile v27.
// Strict contract alignment with docs/rph-memory-1.md and C-memory-unified-spec-final.md.

export const RPH_MEMORY_CONTRACT_VERSION = "rph-memory@1";

export const MEMORY_V1_COLLECTION_META = Object.freeze({
  journal: { label: "剧情日记", shortLabel: "日记", roleHint: "剧情日记" },
  entities: { label: "人物与地点", shortLabel: "人物", roleHint: "经历卡" },
  relationships: { label: "关系脉络", shortLabel: "关系", roleHint: "关系经历" },
  notes: { label: "我的手记", shortLabel: "手记", roleHint: "玩家手记" },
  sources: { label: "已录原楼", shortLabel: "原楼", roleHint: "原楼记录" }
});

export const MEMORY_V1_ROLE_LABELS = Object.freeze({
  "stage-summary": "剧情日记",
  experience: "经历卡",
  "relation-arc": "关系经历",
  "player-note": "我的手记",
  "raw-turn": "原楼记录",
  profile: "档案卡",
  "writing-preference": "文风与叙事",
  "rule-note": "互动约定",
  "workshop-habit": "制卡习惯",
  decision: "设计决策",
  redline: "禁改红线",
  character: "人物备忘",
  foreshadow: "伏笔线索",
  style: "全局写作风格"
});

export const KNOWN_MEMORY_V1_ITEM_ACTIONS = new Set([
  "openSource",
  "editNote",
  "undoEdit",
  "pinDisplay",
  "pinRecall",
  "suppressRecall",
  "restore"
]);

let memoryReqSeq = 0;

export function makeMemoryRequestId(prefix = "mem") {
  memoryReqSeq += 1;
  const rand = typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return `${String(prefix || "mem").slice(0, 24)}:${memoryReqSeq}:${rand}`.slice(0, 120);
}

export function isUnifiedMemoryBinding(binding) {
  return Boolean(
    binding &&
    typeof binding === "object" &&
    binding.contractVersion === RPH_MEMORY_CONTRACT_VERSION &&
    typeof binding.bindingId === "string" &&
    binding.bindingId.trim() &&
    binding.memoryCapabilities &&
    typeof binding.memoryCapabilities === "object" &&
    Array.isArray(binding.memoryCapabilities.collections)
  );
}

export function primaryMemoryCollections(capabilities) {
  const cols = Array.isArray(capabilities?.collections) ? capabilities.collections : [];
  return cols.filter((c) => typeof c === "string" && c.trim() && c !== "sources");
}

export function hasSourcesCollection(capabilities) {
  return Array.isArray(capabilities?.collections) && capabilities.collections.includes("sources");
}

export function memoryCollectionLabel(collection) {
  return MEMORY_V1_COLLECTION_META[collection]?.label || String(collection || "记忆");
}

export function memoryRoleLabel(entryRole, collection) {
  if (entryRole && MEMORY_V1_ROLE_LABELS[entryRole]) return MEMORY_V1_ROLE_LABELS[entryRole];
  return MEMORY_V1_COLLECTION_META[collection]?.roleHint || "记录";
}

export function memoryAttributionBadges(attribution) {
  if (!attribution || typeof attribution !== "object") return [];
  const out = [];
  if (attribution.perspective === "player") out.push("玩家视角");
  else if (attribution.perspective === "assistant") out.push("角色/旁白");
  if (attribution.certainty === "source") out.push("原话有据");
  else if (attribution.certainty === "interpretation") out.push("阶段归纳");
  return out;
}

export function hasCapabilityAction(capabilities, action) {
  return Array.isArray(capabilities?.actions) && capabilities.actions.includes(action);
}

export function hasItemAction(item, capabilities, action) {
  if (!KNOWN_MEMORY_V1_ITEM_ACTIONS.has(action)) return false;
  if (!Array.isArray(item?.controls?.actions) || !item.controls.actions.includes(action)) return false;
  if (capabilities && Array.isArray(capabilities.actions) && !capabilities.actions.includes(action)) return false;
  return true;
}

export function canToggleRecallOnNote({ capabilities, mode = "create", initialRecallPinned = false, sourceChanged = false }) {
  const recallEnabled = capabilities?.recall?.enabled === true;
  if (mode === "create") {
    return {
      disabled: !recallEnabled,
      hint: recallEnabled
        ? "默认仅自己可见；勾选后，AI 在后续剧情中会优先记住这条手记。"
        : "开启 ST 记忆增强后生效（当前默认保真模式不会注入手记）"
    };
  }
  if (!recallEnabled) {
    if (initialRecallPinned) {
      return {
        disabled: false,
        hint: "当前未开启记忆增强；你可以保留原勾选状态，或取消勾选改为仅自己可见。"
      };
    }
    return {
      disabled: true,
      hint: "开启 ST 记忆增强后生效"
    };
  }
  if (sourceChanged && !initialRecallPinned) {
    return {
      disabled: true,
      hint: "来源原楼已改写，手记内容已保留，暂不可新开启让 AI 记住。"
    };
  }
  return {
    disabled: false,
    hint: "勾选后，AI 在后续剧情中会优先参考这条手记。"
  };
}

export async function resolveMemorySourceTarget(api, bindingId, source) {
  if (!api?.memory?.resolveSource || !bindingId || !source?.ref) return null;
  if (source.state !== "available") return null;
  const res = await api.memory.resolveSource({ bindingId, ref: source.ref });
  if (!res || typeof res !== "object") return null;
  if (res.precision === "range" && res.from) {
    const start = await api.memory.resolveSource({ bindingId, ref: res.from }).catch(() => null);
    const end = res.to && res.to !== res.from
      ? await api.memory.resolveSource({ bindingId, ref: res.to }).catch(() => null)
      : start;
    return {
      isRange: true,
      label: res.label || source.label || "",
      start,
      end,
      messageId: start?.messageId || null,
      index: Number.isSafeInteger(start?.index) ? start.index : null,
      turnId: start?.turnId || null
    };
  }
  return {
    isRange: false,
    label: res.label || source.label || "",
    messageId: res.messageId || null,
    index: Number.isSafeInteger(res.index) ? res.index : null,
    turnId: res.turnId || null,
    swipeId: res.swipe_id
  };
}

export function classifyMemoryError(error) {
  const code = String(error?.code || "");
  if (code === "MEMORY_STALE") {
    return { kind: "stale", message: "记忆档案已有更新，已为你刷新最新内容，请核对后再试。" };
  }
  if (code === "PLAY_ARCHIVE_RETIRED") {
    return { kind: "retired", message: "当前存档或分支已切换，正在重新对齐最新存档记忆。" };
  }
  if (code === "MEMORY_BUSY") {
    return { kind: "busy", message: "后台已有回顾整理任务进行中，请稍后再试。" };
  }
  if (code === "MEMORY_SOURCE_CHANGED") {
    return { kind: "source-changed", message: "该条记忆对应的原楼已被改写或回退，无法直接定位原楼；记忆文字已保留。" };
  }
  if (code === "MEMORY_CONTEXT_STALE") {
    return { kind: "context-stale", message: "记忆目录或阅读页已随最新剧情更新，已为你重新对齐当前存档上下文。" };
  }
  if (code === "MEMORY_CONTEXT_EXCEEDED") {
    return { kind: "context-exceeded", message: "本次点读记忆超出当前上下文预算，请改用精简摘录或减少置顶条目后再试。" };
  }
  if (code === "MEMORY_UNAVAILABLE") {
    return { kind: "unavailable", message: "该条记忆或任务当前不可用，已刷新列表。" };
  }
  return { kind: "other", message: error?.message || "记忆操作未能完成，请稍后重试。" };
}

export function describeMemoryEntryRecallFooter(item, capabilities) {
  const controls = item?.controls || {};
  const recallEnabled = capabilities?.recall?.enabled === true;
  const suppressed = controls.recallSuppressed === true || item?.status === "suppressed";
  const sourceChanged = Array.isArray(item?.sources) && item.sources.some((s) => s?.state === "changed");
  if (item?.collection === "notes") {
    if (suppressed) return "已屏蔽召回（仅自己保留查看）";
    if (controls.recallPinned === true) {
      if (!recallEnabled) return "已勾选允许召回（当前记忆增强未开启，仅自己可见）";
      if (sourceChanged) return "已允许召回（关联原楼已变动，手记已保留）";
      return "已允许召回（后续剧情可能按需引用）";
    }
    if (sourceChanged) return "仅自己可见（关联原楼已变动，未允许 AI 召回）";
    return "仅自己可见（未允许 AI 召回）";
  }
  if (suppressed) return "已屏蔽召回（仅保留查阅）";
  if (!recallEnabled) return "仅查阅模式（默认原卡保真）";
  if (sourceChanged) return "记忆召回已启用（关联原楼已变动）";
  if (controls.recallPinned === true) return "记忆召回已启用 · 已置顶优先召回";
  return "记忆召回已启用（按需参考）";
}
