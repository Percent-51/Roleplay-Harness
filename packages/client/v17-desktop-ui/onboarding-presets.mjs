// Shared novice onboarding copy, popular model provider quick-presets, and user-safe error formatting
// for Desktop v17 & Mobile v27.

export const PRODUCT_POSITIONING = Object.freeze({
  brandName: "Roleplay Harness",
  shortName: "RPH",
  oneLiner: "本地 AI 角色扮演与创作书房：导入角色卡沉浸开玩，也能与 AI 一起打磨作品，存档与密钥保存在本机。",
  setupHint: "只需 3 步：选常用服务商 → 粘贴 API 密钥 → 检查连通并试聊，即可开始第一局。"
});

export const ONBOARDING_PROVIDER_PRESETS = Object.freeze([
  {
    id: "deepseek",
    name: "DeepSeek",
    badge: "中文高性价比",
    baseUrl: "https://api.deepseek.com/v1",
    apiFormat: "openai-compatible",
    v27ApiFormat: "chat",
    requiresKey: true,
    keyPlaceholder: "粘贴 DeepSeek API Key（sk-...）",
    defaultModelHint: "deepseek-chat",
    helpHint: "已自动填好官方地址与兼容格式，只需粘贴密钥。"
  },
  {
    id: "openai",
    name: "OpenAI",
    badge: "GPT 系列",
    baseUrl: "https://api.openai.com/v1",
    apiFormat: "openai-compatible",
    v27ApiFormat: "responses",
    requiresKey: true,
    keyPlaceholder: "粘贴 OpenAI API Key（sk-...）",
    defaultModelHint: "gpt-4.1",
    helpHint: "已自动填好官方地址，粘贴密钥后即可拉取可用模型。"
  },
  {
    id: "gemini",
    name: "Google Gemini",
    badge: "长上下文",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    apiFormat: "openai-compatible",
    v27ApiFormat: "gemini",
    requiresKey: true,
    keyPlaceholder: "粘贴 Gemini API Key（AIza...）",
    defaultModelHint: "gemini-2.5-pro",
    helpHint: "适合超长篇与大世界书，已自动配置兼容接口地址。"
  },
  {
    id: "anthropic",
    name: "Anthropic Claude",
    badge: "文学细腻",
    baseUrl: "https://api.anthropic.com/v1",
    apiFormat: "anthropic",
    v27ApiFormat: "anthropic",
    requiresKey: true,
    keyPlaceholder: "粘贴 Anthropic API Key（sk-ant-...）",
    defaultModelHint: "claude-sonnet-4-20250514",
    helpHint: "已切换为 Anthropic 原生协议格式，直接粘贴密钥即可。"
  },
  {
    id: "custom-relay",
    name: "中转站 / 自定义",
    badge: "OpenAI 兼容",
    baseUrl: "",
    apiFormat: "openai-compatible",
    v27ApiFormat: "chat",
    requiresKey: true,
    keyPlaceholder: "粘贴服务商提供的 API Key",
    defaultModelHint: "",
    helpHint: "适合第三方中转站，展开下方「高级设置」填写你的 Base URL。"
  },
  {
    id: "ollama-local",
    name: "本地 Ollama",
    badge: "本机免密钥",
    baseUrl: "http://127.0.0.1:11434/v1",
    apiFormat: "openai-compatible",
    v27ApiFormat: "chat",
    requiresKey: false,
    keyPlaceholder: "本地服务通常无需密钥（可留空）",
    defaultModelHint: "qwen3:32b",
    helpHint: "直接连接本机 11434 端口，无需云端 API 密钥。"
  }
]);

export function getOnboardingPresetById(presetId) {
  const key = String(presetId || "").trim().toLowerCase();
  return ONBOARDING_PROVIDER_PRESETS.find((item) => item.id === key) || null;
}

export function applyOnboardingPreset(presetId, currentDraft = {}, { client = "v17" } = {}) {
  const preset = getOnboardingPresetById(presetId);
  if (!preset) return { ...currentDraft };
  const apiFormat = client === "v27" ? preset.v27ApiFormat : preset.apiFormat;
  return {
    ...currentDraft,
    presetId: preset.id,
    name: preset.name,
    baseUrl: preset.baseUrl,
    apiFormat,
    requiresKey: preset.requiresKey
  };
}

/**
 * Strips local filesystem absolute paths (Windows drive paths, UNC paths, POSIX /Users|/home|/var)
 * so user-facing error cards stay calm and never expose machine-specific disk layouts.
 */
export function redactHostPaths(rawText) {
  const input = String(rawText ?? "");
  if (!input) return "";
  return input
    .replace(/\b[A-Za-z]:[\\/][^\s'"`<>|)]+/g, "[本机路径已省略]")
    .replace(/\\\\[^\s'"`<>|)]+/g, "[本机路径已省略]")
    .replace(/(?:^|[\s(])(\/(?:Users|home|var|tmp|opt|etc|mnt|Volumes)\/[^\s'"`<>|)]+)/g, (m, p) => m.replace(p, "[本机路径已省略]"))
    .replace(/\s+at\s+[^\n]+/g, "")
    .trim();
}

export function formatUserFriendlyModelError(error) {
  const code = String(error?.code || error?.error?.code || "").trim().toUpperCase();
  const rawMessage = String(error?.message || error?.error?.message || error || "").trim();
  const safeDetail = redactHostPaths(rawMessage);
  const lower = rawMessage.toLowerCase();

  if (code === "MODEL_SETTINGS_STALE") {
    return {
      title: "配置版本刚刚更新",
      summary: "模型设置已在后台更新过，请先刷新最新配置后再保存。",
      actionHint: "点击「重新读取配置」即可同步最新版本。",
      safeDetail
    };
  }
  if (code === "ST_CONTEXT_BUDGET_EXCEEDED" || code === "ST_PRESET_INPUT_SLOT") {
    const confirmedNotCommitted = error?.modelInvoked === false
      && error?.saveState === "not-committed"
      && error?.committed !== true
      && error?.status !== "committed";
    if (!confirmedNotCommitted) {
      return {
        title: "本轮发送结果待核实",
        summary: "未能确认本次请求是否已提交或已调用模型，请先按原请求号核对最新对话记录。",
        actionHint: "核对后再决定下一步，切勿盲目重发。",
        safeDetail
      };
    }
    if (code === "ST_CONTEXT_BUDGET_EXCEEDED") {
      return {
        title: "当前上下文窗口不足以容纳本轮输入",
        summary: "本次未调用模型也未写入楼层（未提交）。",
        actionHint: "请换用更大上下文窗口或精简预设后再决定是否发送。",
        safeDetail
      };
    }
    return {
      title: "当前预设未提供唯一可附图的聊天位置",
      summary: "本次未调用模型也未写入楼层（未提交）。",
      actionHint: "请改用只含一个聊天位置的预设或移除附图后再决定是否发送。",
      safeDetail
    };
  }
  if (code === "ST_DEFINITION_BASELINE") {
    return {
      title: "当前存档缺少可对比的原作基准版本",
      summary: "该旧档未登记原作对比基准，暂无法预览与原作的差异，不影响继续游玩。",
      actionHint: "如需体验最新版改动，可从作品库另开新档。",
      safeDetail
    };
  }
  if (rawMessage.includes("接口身份无效") || rawMessage.includes("供应商不存在")) {
    return {
      title: "服务商尚未保存",
      summary: "新建的自定义服务商需要先保存到本机后，才能添加模型或测试连通性。",
      actionHint: "请先点击「保存服务商与密钥」，再添加模型或测试连通性。",
      safeDetail
    };
  }
  if (lower.includes("401") || lower.includes("403") || lower.includes("invalid_api_key") || lower.includes("unauthorized")) {
    return {
      title: "密钥未通过验证",
      summary: "服务商拒绝了当前 API 密钥，请核对是否复制完整或额度已用完。",
      actionHint: "检查密钥首尾是否有空格，或到服务商控制台确认密钥状态。",
      safeDetail
    };
  }
  if (lower.includes("404") || lower.includes("not found")) {
    return {
      title: "接口地址或模型名不匹配",
      summary: "服务商返回 404，通常是接口地址末尾缺少 /v1，或所选模型名暂不可用。",
      actionHint: "展开「高级设置」核对接口地址与协议格式，或重新拉取模型列表。",
      safeDetail
    };
  }
  if (lower.includes("429") || lower.includes("rate limit") || lower.includes("quota")) {
    return {
      title: "服务商限流或余额不足",
      summary: "当前账号请求过于频繁或余额不足，服务商暂时拒绝了本次调用。",
      actionHint: "稍等片刻重试，或先切换其他已配置的模型。",
      safeDetail
    };
  }
  if (lower.includes("econnrefused") || lower.includes("failed to fetch") || lower.includes("network") || lower.includes("timeout") || lower.includes("enotfound")) {
    return {
      title: "暂时连不上模型服务",
      summary: "网络未接通目标接口地址，或本地模型服务尚未启动。",
      actionHint: "检查网络连接、代理设置或本地服务端口，先点「检查地址（免费）」复测。",
      safeDetail
    };
  }
  return {
    title: "模型调用未成功",
    summary: safeDetail || "服务商返回了异常响应，请检查密钥、地址与所选模型后重试。",
    actionHint: "可先用「检查地址（免费）」确认连通性。",
    safeDetail
  };
}

export function formatWorkTitleBrackets(rawTitle) {
  const title = String(rawTitle ?? "").trim();
  if (!title) return "《未命名作品》";
  if (title.startsWith("《")) return title;
  return `《${title}》`;
}

export function formatOfficialVersionLabel(version, revision) {
  const ver = version === null || version === undefined ? "" : String(version).trim();
  const hasValidVer = Boolean(ver && ver.toLowerCase() !== "null" && ver.toLowerCase() !== "undefined");
  const hasRev = Number.isInteger(revision) && revision >= 0;
  if (hasRev && hasValidVer) return `第 ${revision} 版（${ver}）`;
  if (hasRev) return `第 ${revision} 版`;
  if (hasValidVer) return ver;
  return "正式版（待读取版本号）";
}

export function formatEngineDisplayBadge(runtimeId) {
  const id = String(runtimeId || "").trim().toLowerCase();
  if (id === "agent-tavern" || id === "at") return "AT · Beta";
  if (id === "cooperative-rp-runtime" || id === "lwn" || id === "living-world") return "LWN · 预览";
  if (id === "sillytavern" || id === "st") return "ST";
  return runtimeId ? String(runtimeId) : "ST";
}
