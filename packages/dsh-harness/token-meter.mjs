// Copyright (c) 2026 DeepSeek. MIT; see ./LICENSE and ./NOTICE.md.
// Adapted from deepseek-harness packages/llm/token-meter (estimate.ts,
// turn-usage.ts) and experimental/client-ui-stats aggregation. The provider
// usage anchor and the fixed-density delta estimate are kept, while the Cordis
// service, replay projections and route pricing are replaced by a plain host
// object that a session compactor or a diagnostics panel can consume directly.
//
// CJK token heuristic & fixed-anchor usage ratio calibration adapted from:
// flizzywine/dsh-tavern tavern-plugin/lib/domain/cjk-compaction.js (commit 160cb03edbb56436770a9aab1ae734b91eb65425, GNU AGPL v3).

const ASCII_PER_TOKEN = 4;
const ROLE_OVERHEAD = 4;
const BLOCK_OVERHEAD = 4;
const IMAGE_TOKENS = 512;

const fail = (code, message) => { throw Object.assign(new Error(message), { code, recoverableTool: true }); };
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function nonNegativeInteger(value, name) {
  if (!Number.isSafeInteger(value) || value < 0) fail('TOKEN_USAGE_INVALID', `${name} 须为非负整数`);
  return value;
}

function firstNumber(...values) {
  for (const value of values) if (typeof value === 'number' && Number.isFinite(value)) return value;
  return undefined;
}

/** Normalize the provider usage spellings used by OpenAI-compatible routes. */
export function normalizeUsage(usage) {
  if (!object(usage)) fail('TOKEN_USAGE_INVALID', 'recordTurn 需要 provider 返回的 usage 对象');
  const inclusivePrompt = firstNumber(usage.promptTokens, usage.prompt_tokens);
  const rawInput = firstNumber(usage.inputTokens, usage.input_tokens);
  const completionTokens = firstNumber(usage.completionTokens, usage.completion_tokens, usage.outputTokens, usage.output_tokens) ?? 0;
  const cachedTokens = firstNumber(
    usage.cachedTokens,
    usage.cached_tokens,
    usage.prompt_tokens_details?.cached_tokens,
    usage.promptTokensDetails?.cached_tokens,
    usage.cacheReadTokens,
    usage.cache_read_tokens,
  );
  const hasDisjointCache = inclusivePrompt === undefined
    && rawInput !== undefined
    && (usage.cacheReadTokens !== undefined || usage.cache_read_tokens !== undefined);
  const cacheWrite = hasDisjointCache ? (firstNumber(usage.cacheWriteTokens, usage.cache_write_tokens) ?? 0) : 0;
  const promptTokens = inclusivePrompt !== undefined
    ? inclusivePrompt
    : hasDisjointCache
      ? rawInput + (cachedTokens ?? 0) + cacheWrite
      : rawInput;
  if (promptTokens === undefined) fail('TOKEN_USAGE_INVALID', 'usage 缺少 promptTokens / prompt_tokens');
  const prompt = nonNegativeInteger(promptTokens, 'usage.promptTokens');
  const completion = nonNegativeInteger(completionTokens, 'usage.completionTokens');
  const cached = cachedTokens === undefined ? null : nonNegativeInteger(cachedTokens, 'usage.cachedTokens');
  if (cached !== null && cached > prompt) fail('TOKEN_USAGE_INVALID', 'usage.cachedTokens 不能大于 promptTokens');
  return { promptTokens: prompt, completionTokens: completion, cachedTokens: cached };
}

/**
 * CJK-aware token heuristic (adapted from dsh-tavern cjk-compaction.js, AGPL-3.0):
 * CJK ideographs, Kana, Hangul and fullwidth/CJK punctuation count as 4 units (~1 token/char);
 * remaining characters count as 1 unit (~4 chars/token).
 */
export function estimateCjkTextTokens(text) {
  if (typeof text !== 'string' || text.length === 0) return 0;
  let units = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    const isCjk = (code >= 0x3000 && code <= 0x30ff)
      || (code >= 0x3400 && code <= 0x9fff)
      || (code >= 0xac00 && code <= 0xd7af)
      || (code >= 0xf900 && code <= 0xfaff)
      || (code >= 0xff00 && code <= 0xffef);
    units += isCjk ? 4 : 1;
  }
  return Math.ceil(units / ASCII_PER_TOKEN);
}

function textTokens(text) {
  return estimateCjkTextTokens(text);
}

export function estimateRequestTokens({ messages = [], tools = [], responseFormat = null } = {}) {
  let total = Array.isArray(messages) ? estimateMessagesTokens(messages) : 0;
  if (Array.isArray(tools) && tools.length) total += estimateCjkTextTokens(JSON.stringify(tools));
  else if (tools && typeof tools === 'object' && Object.keys(tools).length) total += estimateCjkTextTokens(JSON.stringify(tools));
  if (responseFormat) total += estimateCjkTextTokens(JSON.stringify(responseFormat));
  return total;
}

function imageTokens(block) {
  const width = firstNumber(block.width, block.w, block.image?.width, block.image_url?.width);
  const height = firstNumber(block.height, block.h, block.image?.height, block.image_url?.height);
  if (!(width > 0) || !(height > 0)) return IMAGE_TOKENS;
  // Conservative tile price: one 512px tile at the same flat rate as an
  // unknown-size image, so a large image never looks cheaper than a small one.
  return Math.max(1, Math.ceil(width / 512) * Math.ceil(height / 512)) * IMAGE_TOKENS;
}

function blockTokens(block) {
  if (typeof block === 'string') return textTokens(block) + BLOCK_OVERHEAD;
  if (!object(block)) return BLOCK_OVERHEAD;
  switch (block.type) {
    case 'text':
    case 'input_text':
    case 'output_text':
    case 'reasoning':
      return textTokens(block.text ?? block.content ?? '') + BLOCK_OVERHEAD;
    case 'image':
    case 'image_url':
    case 'input_image':
      return imageTokens(block);
    case 'tool-call':
    case 'tool_call':
      return textTokens(block.name ?? block.toolName ?? '')
        + textTokens(typeof block.arguments === 'string' ? block.arguments : JSON.stringify(block.arguments ?? {}))
        + BLOCK_OVERHEAD;
    case 'tool-result':
    case 'tool_result':
      return textTokens(typeof block.content === 'string' ? block.content : JSON.stringify(block.content ?? '')) + BLOCK_OVERHEAD;
    default:
      return textTokens(JSON.stringify(block)) + BLOCK_OVERHEAD;
  }
}

/** Heuristic price for one model-visible message. */
export function estimateMessageTokens(message) {
  if (typeof message === 'string') return textTokens(message) + ROLE_OVERHEAD;
  if (!object(message)) return ROLE_OVERHEAD;
  const content = message.content;
  let tokens = ROLE_OVERHEAD;
  if (typeof content === 'string') tokens += textTokens(content);
  else if (Array.isArray(content)) tokens += content.reduce((sum, block) => sum + blockTokens(block), 0);
  for (const key of ['text', 'reasoning_content', 'reasoning']) if (typeof message[key] === 'string') tokens += textTokens(message[key]);
  if (message.tool_calls !== undefined) tokens += textTokens(JSON.stringify(message.tool_calls));
  if (message.function_call !== undefined) tokens += textTokens(JSON.stringify(message.function_call));
  return tokens;
}

/** Heuristic price for a whole request message list. */
export function estimateMessagesTokens(messages) {
  if (!Array.isArray(messages)) fail('TOKEN_INPUT_INVALID', 'messages 须为数组');
  return messages.reduce((sum, message) => sum + estimateMessageTokens(message), 0);
}

function signature(message) {
  try { return JSON.stringify(message); }
  catch { return undefined; }
}

function commonPrefixLength(left, right) {
  const length = Math.min(left.length, right.length);
  let index = 0;
  while (index < length && signature(left[index]) === signature(right[index])) index++;
  return index;
}

/**
 * Provider-anchored context meter.
 *
 * `recordTurn` stores the exact `usage.promptTokens` of the request that was
 * just sent. `estimateNext` only prices messages appended after that request,
 * so a long unchanged history is never re-priced with a character heuristic.
 * If the caller edits or truncates the anchored prefix (compaction, a system
 * prompt change), the anchor is no longer valid and the full list is estimated
 * instead of treating the shorter list as a delta.
 */
export function createTokenMeter({ contextWindow = 128000, recentTurns = 5 } = {}) {
  if (!Number.isSafeInteger(contextWindow) || contextWindow < 1) throw new TypeError('contextWindow 须为正整数');
  if (!Number.isSafeInteger(recentTurns) || recentTurns < 1) throw new TypeError('recentTurns 须为正整数');

  let currentWindow = contextWindow;
  let anchor = null;
  let routeCalibration = null;
  let estimate = { estimatedTokens: 0, addedTokens: 0, anchorTokens: 0, anchored: false, prefixStable: false };
  let turnCount = 0;
  let totalPromptTokens = 0, totalCompletionTokens = 0, totalCachedTokens = 0;
  let cacheReportedCalls = 0, cacheMeasuredPromptTokens = 0;
  let modelElapsedMs = 0, toolElapsedMs = 0, totalElapsedMs = 0;
  let lastTurn = null;
  const recent = [];

  const clampRatio = (part, whole) => whole > 0 ? part / whole : null;
  const routeKeyOf = (route) => {
    if (!route || typeof route !== 'object') return 'default';
    return `${route.provider ?? ''}|${route.model ?? ''}|${route.api ?? ''}`;
  };

  function setContextWindow(nextWindow) {
    if (!Number.isSafeInteger(nextWindow) || nextWindow < 1) throw new TypeError('contextWindow 须为正整数');
    currentWindow = nextWindow;
    return currentWindow;
  }

  /**
   * Observe a completed provider request to lock fixed-anchor calibration ratio
   * alpha = max(1, U_0 / H_0) for this route (never recomputed with post-compaction denominator).
   */
  function observeRequest({ route = null, request = {}, usage } = {}) {
    const norm = normalizeUsage(usage);
    const heuristicTokens = Math.max(1, estimateRequestTokens(request));
    const ratio = Math.max(1, norm.promptTokens / heuristicTokens);
    routeCalibration = {
      routeKey: routeKeyOf(route),
      heuristicTokens,
      promptTokens: norm.promptTokens,
      ratio,
      recordedAt: Date.now(),
    };
    if (Number.isSafeInteger(route?.contextWindow) && route.contextWindow > 0) {
      currentWindow = route.contextWindow;
    }
    return { ...routeCalibration };
  }

  /**
   * Unified full-request measurement: prices messages + tools + responseFormat with CJK correction
   * and route-matched usage ratio calibration.
   */
  function measureRequest({ route = null, messages = [], tools = [], responseFormat = null, outputReserve = 0 } = {}) {
    const rawHeuristic = estimateRequestTokens({ messages, tools, responseFormat });
    const key = routeKeyOf(route);
    const matched = routeCalibration && routeCalibration.routeKey === key ? routeCalibration : null;
    const inputTokens = matched ? Math.max(rawHeuristic, Math.ceil(rawHeuristic * matched.ratio)) : rawHeuristic;
    const explicitWin = route && Object.prototype.hasOwnProperty.call(route, 'contextWindow') ? route.contextWindow : currentWindow;
    const windowKnown = Number.isSafeInteger(explicitWin) && explicitWin > 0;
    const reserve = Math.max(0, Number.isFinite(Number(outputReserve)) ? Math.floor(Number(outputReserve)) : 0);
    const remainingInputTokens = windowKnown ? Math.max(0, explicitWin - inputTokens - reserve) : null;
    return {
      inputTokens,
      rawHeuristic,
      outputReserve: reserve,
      contextWindow: windowKnown ? explicitWin : null,
      remainingInputTokens,
      windowKnown,
      basis: matched ? 'usage-calibrated' : 'heuristic',
      calibrationRatio: matched ? matched.ratio : 1,
      pressureRatio: windowKnown ? clampRatio(inputTokens + reserve, explicitWin) : null,
    };
  }

  function recordTurn(input = {}) {
    if (!object(input)) fail('TOKEN_INPUT_INVALID', 'recordTurn 参数须为对象');
    if (!Array.isArray(input.messages)) fail('TOKEN_INPUT_INVALID', 'recordTurn 需要本次 provider 请求的 messages 数组');
    const usage = normalizeUsage(input.usage);
    const elapsedMs = input.elapsedMs === undefined ? 0 : input.elapsedMs;
    const toolMs = input.toolElapsedMs === undefined ? 0 : input.toolElapsedMs;
    if (typeof elapsedMs !== 'number' || !Number.isFinite(elapsedMs) || elapsedMs < 0) fail('TOKEN_INPUT_INVALID', 'elapsedMs 须为非负数');
    if (typeof toolMs !== 'number' || !Number.isFinite(toolMs) || toolMs < 0) fail('TOKEN_INPUT_INVALID', 'toolElapsedMs 须为非负数');
    const modelId = input.modelId === undefined ? null : input.modelId;
    if (modelId !== null && typeof modelId !== 'string') fail('TOKEN_INPUT_INVALID', 'modelId 须为字符串');

    // structuredClone preserves property order, which is what the prefix
    // signature compares; the anchor is detached from caller mutation.
    anchor = { messages: structuredClone(input.messages), usage, modelId, recordedAt: Date.now() };
    estimate = { estimatedTokens: usage.promptTokens, addedTokens: 0, anchorTokens: usage.promptTokens, anchored: true, prefixStable: true };
    turnCount++;
    totalPromptTokens += usage.promptTokens;
    totalCompletionTokens += usage.completionTokens;
    const reported = usage.cachedTokens !== null;
    if (reported) {
      cacheReportedCalls++;
      cacheMeasuredPromptTokens += usage.promptTokens;
      totalCachedTokens += usage.cachedTokens;
    }
    modelElapsedMs += elapsedMs;
    toolElapsedMs += toolMs;
    totalElapsedMs += elapsedMs + toolMs;
    lastTurn = { usage, modelId, elapsedMs, toolElapsedMs: toolMs,
      cacheHitRatio: reported ? clampRatio(usage.cachedTokens, usage.promptTokens) : null };
    // Missing reports still occupy a request slot in the rolling window.
    recent.push({ promptTokens: usage.promptTokens, cachedTokens: usage.cachedTokens });
    while (recent.length > recentTurns) recent.shift();
    return snapshot();
  }

  function estimateNext(messages) {
    if (!Array.isArray(messages)) fail('TOKEN_INPUT_INVALID', 'estimateNext 需要 messages 数组');
    if (!anchor) {
      const estimatedTokens = estimateMessagesTokens(messages);
      estimate = { estimatedTokens, addedTokens: estimatedTokens, anchorTokens: 0, anchored: false, prefixStable: false };
      return { ...estimate, pressureRatio: clampRatio(estimatedTokens, currentWindow) };
    }
    const prefix = commonPrefixLength(anchor.messages, messages);
    const prefixStable = prefix === anchor.messages.length && messages.length >= anchor.messages.length;
    if (!prefixStable) {
      // A rewritten prefix invalidates the provider anchor. Re-estimating the
      // whole list is conservative and never reports a false low pressure.
      const estimatedTokens = estimateMessagesTokens(messages);
      estimate = { estimatedTokens, addedTokens: estimatedTokens, anchorTokens: 0, anchored: false, prefixStable: false };
      return { ...estimate, pressureRatio: clampRatio(estimatedTokens, currentWindow) };
    }
    const added = messages.slice(anchor.messages.length);
    const addedTokens = estimateMessagesTokens(added);
    const estimatedTokens = anchor.usage.promptTokens + addedTokens;
    estimate = { estimatedTokens, addedTokens, anchorTokens: anchor.usage.promptTokens, anchored: true, prefixStable: true };
    return { ...estimate, pressureRatio: clampRatio(estimatedTokens, currentWindow) };
  }

  function snapshot() {
    let recentPrompt = 0, recentCached = 0;
    for (const turn of recent) {
      if (turn.cachedTokens === null) continue;
      recentPrompt += turn.promptTokens;
      recentCached += turn.cachedTokens;
    }
    return Object.freeze({
      contextWindow: currentWindow,
      estimatedTokens: estimate.estimatedTokens,
      pressureRatio: clampRatio(estimate.estimatedTokens, currentWindow),
      remainingTokens: Math.max(0, currentWindow - estimate.estimatedTokens),
      anchorTokens: estimate.anchorTokens,
      addedTokens: estimate.addedTokens,
      anchored: estimate.anchored,
      prefixStable: estimate.prefixStable,
      turnCount,
      totalPromptTokens,
      totalCompletionTokens,
      totalCachedTokens: cacheReportedCalls ? totalCachedTokens : null,
      cacheReportedCalls,
      cacheMeasuredPromptTokens,
      cacheHitRatio: clampRatio(totalCachedTokens, cacheMeasuredPromptTokens),
      recentCacheHitRatio: clampRatio(recentCached, recentPrompt),
      lastCacheHitRatio: lastTurn?.cacheHitRatio ?? null,
      modelElapsedMs,
      toolElapsedMs,
      totalElapsedMs,
      averageModelElapsedMs: turnCount ? Math.round(modelElapsedMs / turnCount) : 0,
      averageToolElapsedMs: turnCount ? Math.round(toolElapsedMs / turnCount) : 0,
      lastTurn,
      modelId: anchor?.modelId ?? null,
    });
  }

  return Object.freeze({ get contextWindow() { return currentWindow; }, recordTurn, estimateNext, snapshot, setContextWindow, observeRequest, measureRequest });
}
