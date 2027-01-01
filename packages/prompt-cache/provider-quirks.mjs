// 跨厂商工具收尾与思考链保活适配（零硬编码密钥，纯模型名/供应商特征判定）。
// 参考/复用自：Anthropic Prompt Caching 规格与 Kimi/DeepSeek-R1 reasoning_content 协议规范（零外部代码拷贝）；自写理由：统一 AT/LW 收尾轮缓存保护与思考链回合内保活。

export const CLAUDE_FINAL_ROUND_SYSTEM_GATE =
  '[SYSTEM_GATE: 工具轮次已满，本轮严禁再调用任何工具，请立即基于已知信息直接输出正文]';

function modelSignature(modelSelection) {
  if (!modelSelection) return '';
  if (typeof modelSelection === 'string') return modelSelection.trim().toLowerCase();
  if (typeof modelSelection !== 'object') return '';
  return [
    modelSelection.provider,
    modelSelection.vendor,
    modelSelection.family,
    modelSelection.model,
    modelSelection.id,
  ]
    .filter(value => typeof value === 'string' && value.trim())
    .join('/')
    .toLowerCase();
}

/**
 * 解析模型厂商特征：
 * - Claude 族（anthropic|claude）：收尾轮禁止传 toolChoice:'none'（会打穿 Anthropic messages KV 缓存），
 *   改为在末尾追加系统门控文案 [SYSTEM_GATE: ...]；
 * - 思考模型（Kimi / DeepSeek-R1 等）与通用模型：回合内工具循环须原样回传 assistant.reasoning_content，
 *   但落盘存档前必须剥离以防存档膨胀。
 */
export function resolveProviderQuirks(modelSelection) {
  const sig = modelSignature(modelSelection);
  const isClaude = /\b(?:anthropic|claude)\b|anthropic|claude/i.test(sig);
  const isThinkingModel = /kimi|moonshot|deepseek-r1|deepseek-reasoner|\breasoner\b|\bthinking\b|\bqwq\b|(?:^|\/|-)o[134](?:\b|-)/i.test(sig);
  return Object.freeze({
    family: isClaude ? 'claude' : (isThinkingModel ? 'thinking' : 'standard'),
    isClaude,
    isThinkingModel,
    omitToolChoiceNoneOnFinalRound: isClaude,
    finalRoundSystemGate: isClaude ? CLAUDE_FINAL_ROUND_SYSTEM_GATE : null,
    preserveReasoningContentInToolLoop: true,
    stripReasoningContentOnPersist: true,
  });
}

/** 剥离落盘前不需要持久化的 reasoning_content，防止存档与历史体积膨胀。 */
export function stripReasoningContentFromMessage(message) {
  if (!message || typeof message !== 'object') return message;
  if (!('reasoning_content' in message) && !('reasoningContent' in message)) return message;
  const { reasoning_content: _rc1, reasoningContent: _rc2, ...rest } = message;
  return rest;
}
