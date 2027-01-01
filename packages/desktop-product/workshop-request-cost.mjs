import { insightUsageMetrics } from './rph-0.2-second-wave-plugins.mjs';

const bucket = () => ({ calls: 0, missingUsage: 0, missingCache: 0, promptTokens: 0, reportedTokens: 0,
  cachedTokens: 0, reportedRate: null, declarationBytes: 0, toolCalls: 0, rejected: 0 });

function reportedRead(raw) {
  if (Object.hasOwn(raw, 'inputTokens')) return raw.cacheReadTokens;
  if (raw.promptTokens !== undefined) return raw.cachedTokens;
  if (raw.prompt_tokens !== undefined) return raw.prompt_tokens_details?.cached_tokens;
  return raw.cache_read_input_tokens ?? raw.input_tokens_details?.cached_tokens;
}

export function createWorkshopRequestCost() {
  const routes = new Map();
  return {
    record({ selection, protocol, toolRound, declarationBytes, reply }) {
      const { provider, model } = selection;
      const key = JSON.stringify([provider, model, protocol]);
      if (!routes.has(key)) routes.set(key, { provider, model, protocol,
        initial: bucket(), next: bucket(), continuation: bucket() });
      const route = routes.get(key);
      const group = toolRound > 0 ? route.continuation : route.initial.calls ? route.next : route.initial;
      group.calls++;
      group.declarationBytes += declarationBytes;
      if (Array.isArray(reply?.tool_calls)) group.toolCalls += reply.tool_calls.length;
      const raw = reply?.receipt?.usage;
      let metrics;
      try { metrics = insightUsageMetrics(raw, protocol); }
      catch { /* A malformed receipt is not a zero-cost request. */ }
      if (!metrics) group.missingUsage++;
      else {
        group.promptTokens += metrics.promptTokens;
        if (reportedRead(raw) == null) group.missingCache++;
        else {
          group.reportedTokens += metrics.promptTokens;
          group.cachedTokens += metrics.cachedTokens;
          group.reportedRate = group.reportedTokens ? group.cachedTokens / group.reportedTokens : null;
        }
      }
      return () => { group.rejected++; };
    },
    snapshot: () => structuredClone([...routes.values()]),
  };
}
