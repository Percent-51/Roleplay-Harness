import { estimateWorldBookTokens } from '../agent-tavern-runtime/vendor/dsh-worldbook-budget.mjs';
import { hostError } from './batch1-02-host-support.mjs';
export { estimateToolCallTokens } from '../agent-tavern-runtime/tool-call-tokens.mjs';

// Keep planning and the provider's final preflight on the same representation.
// Validation and protocol-specific image encoding still belong to the provider.
export function modelMessageRow(message) {
  return { role: message.role, content: message.text ?? message.content ?? null,
    ...(message.tool_calls === undefined ? {} : { tool_calls: message.tool_calls }),
    ...(message.role === 'tool' ? { tool_call_id: message.tool_call_id } : {}) };
}

export function modelToolsForApi(tools, api) {
  if (!tools?.length) return undefined;
  if (api !== 'openai-responses') return tools;
  return tools.map(tool => tool?.type === 'function' && tool.function && typeof tool.function === 'object'
    ? { type: 'function', ...tool.function } : tool);
}

// The tools supplied here are declarations in the selected protocol, not handlers.
export function estimateModelInput(rows, tools) {
  return estimateWorldBookTokens(JSON.stringify({ messages: rows, ...(tools?.length && { tools }) }));
}

// The protocol and output ceiling must come from the same selected provider and model.
export function toolModelProfile(provider, modelId) {
  const model = (provider?.modelDetails ?? provider?.models)?.find(row => (row.id ?? row.model) === modelId);
  return { protocol: provider?.protocol, maxAutoOutputTokens: model?.max_output_tokens };
}

// Only the local preflight can attach this diagnostic. Never publish a provider's error text.
const capacity = Symbol('modelCapacity');
export function modelCapacityReceipt(error) {
  return error?.code === 'MODEL_OUTPUT_CAP_INVALID' ? error[capacity] : undefined;
}

// Use the same output allowance when showing a quote and dispatching its prompt.
export function modelOutputLimit(info, inputTokens, requested) {
  const remaining = info.contextWindow === undefined ? null : info.contextWindow - inputTokens;
  const maxTokens = requested === undefined ? Math.min(info.max_output_tokens ?? 32768, remaining ?? Infinity) : requested;
  function reject(reason, message) {
    const error = hostError('MODEL_OUTPUT_CAP_INVALID', message);
    error[capacity] = { message, capacity: { reason,
      ...(remaining !== null && { contextWindow: info.contextWindow, inputTokens }),
      ...(info.max_output_tokens !== undefined && { maxOutputTokens: info.max_output_tokens }),
      ...(requested !== undefined && { requested }),
    } };
    throw error;
  }
  if (requested !== undefined && (!Number.isSafeInteger(requested) || requested < 1))
    throw hostError('MODEL_OUTPUT_CAP_INVALID', '输出上限须为正整数');
  if (remaining !== null && remaining <= 0)
    reject('input_exhausted', `本轮输入估计占 ${inputTokens} 个 token，当前窗口为 ${info.contextWindow}，已无回复空间。请换用更大窗口或精简输入。`);
  if (!Number.isSafeInteger(maxTokens) || maxTokens < 1)
    throw hostError('MODEL_OUTPUT_CAP_INVALID', '输出上限须为正整数');
  if (info.max_output_tokens !== undefined && maxTokens > info.max_output_tokens)
    reject('output_limit', `请求输出 ${maxTokens} 个 token，超过模型声明的上限 ${info.max_output_tokens}。请核对输出设置或更换模型。`);
  if (remaining !== null && maxTokens > remaining)
    reject('remaining_limit', `当前窗口估计仅剩 ${remaining} 个 token，放不下请求的 ${maxTokens} 个输出 token。请核对输出设置或换用更大窗口。`);
  return maxTokens;
}
