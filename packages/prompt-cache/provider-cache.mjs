import { createHash } from 'node:crypto';
import { resolveProviderQuirks, CLAUDE_FINAL_ROUND_SYSTEM_GATE } from './provider-quirks.mjs';

const cachedText = text => ({ type: 'text', text, cache_control: { type: 'ephemeral' } });

// 只在最终协议副本上标记。工具循环可能在本轮输入后继续追加助手调用和回填。
function markClaude(body, native, rows) {
  const messages = body.messages.slice();
  const first = rows[0];
  const system = first?.role === 'system' && first.content.trim() && first.content !== CLAUDE_FINAL_ROUND_SYSTEM_GATE;
  if (system && !native) messages[0] = { ...first, content: [cachedText(first.content)] };
  const tool = messages.findIndex(m => m.role === 'tool' || m.tool_calls?.length);
  const end = tool < 0 ? messages.length : tool;
  let input = end - 1;
  while (input >= 0 && messages[input].role !== 'user') input--;
  for (let i = input - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role !== 'assistant' || !m.content?.trim()) continue;
    messages[i] = { ...m, content: [cachedText(m.content)] };
    break;
  }
  if (!native || !system) return { ...body, messages };
  const tail = body.system.slice(first.content.length);
  return { ...body, messages, system: [cachedText(first.content), ...(tail.trim() ? [{ type: 'text', text: tail }] : [])] };
}

export function withProviderCache(body, { api, baseURL, rows, card, role }) {
  if (api === 'anthropic') return markClaude(body, true, rows);
  const { origin, hostname, protocol } = new URL(baseURL);
  if (protocol !== 'https:') return body;
  const enabled = process.env.RPH_PROMPT_CACHE_ORIGINS?.split(',').some(entry => entry.trim() === origin);
  if (api === 'openai-completions' && (enabled || hostname === 'openrouter.ai') && resolveProviderQuirks(body.model).isClaude)
    return markClaude(body, false, rows);
  if (!enabled && hostname !== 'api.openai.com' && !hostname.endsWith('.openai.azure.com')) return body;
  const lane = [card?.runtimeId, card?.sessionId, card?.branchId, role];
  if (!lane.every(id => typeof id === 'string' && id.trim())) return body;
  const key = createHash('sha256').update(JSON.stringify(lane)).digest('hex');
  return { ...body, prompt_cache_key: key };
}
