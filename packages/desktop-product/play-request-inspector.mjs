import { isDeepStrictEqual } from 'node:util';
import { promptTokenCount } from '../client/runtime-shell/model-usage-summary.mjs';
import { compareRequestProjections } from '../prompt-cache/request-prefix-probe.mjs';
import { fields, hostError } from './batch1-02-host-support.mjs';
import { memoryV2ScopeKey } from '../memory-service/v2/scope.mjs';

// Only the final protocol body enters here. Never pass a URL, request headers or a response stream.
function textProjection(body) {
  let images = 0;
  const json = JSON.stringify(body, (key, block) => {
    if (!['image', 'image_url', 'input_image'].includes(block?.type)) return block;
    images++;
    return { type: block.type, omitted: '图片已省略' };
  });
  return { json, images };
}

function comparisonLane(context, roundId) {
  const { scene, role, actorId, phase, toolRound = 0, httpRetryCount = 0, emptyResponseRetry = 0 } = context ?? {};
  if (!roundId || !scene || !role || !phase || (role === 'actor' && !actorId)) return null;
  const kind = httpRetryCount ? 'http-retry' : emptyResponseRetry ? 'empty-retry' : toolRound ? 'tool' : 'base';
  return { scene, role, actorId: actorId ?? null, phase, kind, toolRound, emptyResponseRetry, httpRetryCount };
}

const route = ({ provider, api, model }) => ({ provider, api, model });
function usageChange(a, b) {
  const before = a.usage, after = b.usage;
  const change = (a, b) => ({ before: a ?? null, after: b ?? null, delta: a == null || b == null ? null : b - a });
  return { inputTokens: change(promptTokenCount(a), promptTokenCount(b)), outputTokens: change(before?.outputTokens, after?.outputTokens),
    cacheWriteTokens: change(before?.cacheWriteTokens, after?.cacheWriteTokens),
    cacheReadTokens: change(before?.cacheReadTokens, after?.cacheReadTokens) };
}

function compare(previous, current) {
  if (previous.json === null || current.json === null) throw hostError('ENGINE_TRACE_OVERSIZED', '请求过大，未保留可供对比的正文。');
  const a = previous.summary, b = current.summary;
  return { previousCallId: a.callId, callId: b.callId, lane: b.lane,
    route: { before: route(a), after: route(b), providerChanged: a.provider !== b.provider,
      apiChanged: a.api !== b.api, modelChanged: a.model !== b.model },
    tokens: usageChange(a, b), images: { before: a.images, after: b.images },
    ...compareRequestProjections(previous.json, current.json) };
}

export function createPlayRequestInspector({ maxCalls = 64, maxBytes = 16 * 1024 * 1024 } = {}) {
  const enabled = new Set(), calls = new Map();
  let bytes = 0;
  function remove(id) {
    bytes -= calls.get(id).size;
    calls.delete(id);
  }
  return {
    get active() { return enabled.size > 0; },
    start(projection, { scope, roundId }) {
      if (!enabled.has(scope)) return;
      const { callId, provider, api, callContext, startedAt, body } = projection;
      const { json, images } = textProjection(body);
      const length = Buffer.byteLength(json), oversized = length > maxBytes;
      const size = oversized ? 0 : length;
      while (calls.size >= maxCalls || bytes + size > maxBytes) remove(calls.keys().next().value);
      calls.set(callId, { scope, size, json: oversized ? null : json, summary: {
        callId, roundId, startedAt, provider, api, model: body.model, callContext, lane: comparisonLane(callContext, roundId), images, oversized, state: 'running',
      } });
      bytes += size;
    },
    finish({ callId, state, usage, elapsedMs, firstTextMs, finishReason, error }) {
      const entry = calls.get(callId);
      if (entry) Object.assign(entry.summary, { state, usage, elapsedMs, firstTextMs, finishReason, errorCode: error?.code });
    },
    invoke(workspaceId, method, input, assertAccess) {
      fields(input, ['card', ...(method === 'diff' ? ['callId', 'previousCallId'] : method === 'read' ? ['callId'] : [])]);
      fields(input.card, ['runtimeId', 'workId', 'sessionId', 'branchId']);
      const scope = memoryV2ScopeKey({ ...input.card, workspaceId });
      assertAccess('usage', scope);
      const lookup = id => {
        const entry = calls.get(id);
        if (entry?.scope !== scope) throw hostError('ENGINE_TRACE_MISSING', '记录已清除或不属于当前存档，请刷新列表。');
        return entry;
      };
      if (method === 'read') return { json: lookup(input.callId).json };
      if (method === 'diff') {
        const current = lookup(input.callId), { lane, roundId } = current.summary;
        const chosen = input.previousCallId === undefined ? undefined : lookup(input.previousCallId);
        let previous;
        for (const candidate of calls.values()) {
          if (candidate === current) break;
          if (candidate.scope !== scope || (chosen && candidate !== chosen)) continue;
          if (candidate.summary.roundId !== roundId && isDeepStrictEqual(candidate.summary.lane, lane)) previous = candidate;
        }
        if (!lane || (chosen && !previous)) throw hostError('ENGINE_TRACE_NOT_COMPARABLE', '请选择更早轮次中同岗位、同角色、同阶段的请求。');
        if (!previous) throw hostError('ENGINE_TRACE_NO_PREVIOUS', '尚无相同条件的更早请求。');
        return compare(previous, current);
      }
      if (method === 'start') enabled.add(scope);
      else if (method === 'stop') {
        enabled.delete(scope);
        for (const [id, entry] of calls) if (entry.scope === scope) remove(id);
      } else if (method !== 'list') throw hostError('ENGINE_TRACE_METHOD', '未知的请求查看操作');
      return { enabled: enabled.has(scope), calls: [...calls.values()].filter(row => row.scope === scope).map(row => row.summary) };
    },
    dispose() { calls.clear(); enabled.clear(); bytes = 0; },
  };
}
