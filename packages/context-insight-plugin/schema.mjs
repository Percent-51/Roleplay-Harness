export const SCENES = Object.freeze(['st', 'at', 'lw', 'workshop']);
export const LW_ROLES = Object.freeze(['host', 'arbiter', 'narrator', 'chronicler', 'assist', 'actor']);
export const EVENT_TYPES = Object.freeze(['collaboration', 'recall', 'compact', 'prefix-change']);
export const CACHE_DROP_THRESHOLD = 0.30;
export const DEFAULT_SETTINGS = Object.freeze({
  enabled: true, showCachePill: true, showContextRing: true, warnPct: 80, retainDays: 30,
});
export const DEFAULT_MODEL_WINDOWS = Object.freeze({ '*': 32768 });
export const DAY_MS = 86_400_000;

export function invalid(message, code = 'CONTEXT_INSIGHT_INVALID') {
  return Object.assign(new TypeError(message), { code });
}

export function assertFields(value, allowedKeys, name) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)
    || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) {
    throw invalid(`${name} 必须是普通对象`);
  }
  for (const key of Object.keys(value)) {
    if (!allowedKeys.includes(key)) throw invalid(`${name}.${key} 是未知字段`);
  }
  return value;
}

export function assertNumber(value, name, { integer = false, min = 0, max = Infinity } = {}) {
  if (typeof value !== 'number' || !Number.isFinite(value)
    || (integer && !Number.isSafeInteger(value)) || value < min || value > max) {
    throw invalid(`${name} 必须是 ${min}..${max} 范围内的${integer ? '安全整数' : '有限数值'}`);
  }
  return value;
}

export function assertBoolean(value, name) {
  if (typeof value !== 'boolean') throw invalid(`${name} 必须是布尔值`);
  return value;
}

export function assertString(value, name) {
  if (typeof value !== 'string' || !value.trim()) throw invalid(`${name} 必须是非空字符串`);
  return value;
}

function member(value, choices, name) {
  if (!choices.includes(value)) throw invalid(`${name} 必须是 ${choices.join(' | ')}`);
  return value;
}

export function normalizeScope(scope) {
  assertFields(scope, ['runtimeId', 'workId', 'sessionId', 'branchId', 'scene'], 'scope');
  return {
    runtimeId: assertString(scope.runtimeId, 'scope.runtimeId'),
    workId: assertString(scope.workId, 'scope.workId'),
    sessionId: assertString(scope.sessionId, 'scope.sessionId'),
    branchId: assertString(scope.branchId, 'scope.branchId'),
    scene: member(scope.scene, SCENES, 'scope.scene'),
  };
}

export function normalizeSettings(patch, current = DEFAULT_SETTINGS) {
  assertFields(patch, Object.keys(DEFAULT_SETTINGS), 'settings');
  const settings = { ...current, ...patch };
  for (const key of ['enabled', 'showCachePill', 'showContextRing']) {
    assertBoolean(settings[key], `settings.${key}`);
  }
  assertNumber(settings.warnPct, 'settings.warnPct', { min: 50, max: 95 });
  assertNumber(settings.retainDays, 'settings.retainDays', { integer: true, min: 1 });
  settings.showCachePill = true;
  settings.showContextRing = true;
  return settings;
}

export function normalizeMetrics({ promptTokens, cachedTokens, contextWindow }) {
  assertNumber(promptTokens, 'promptTokens', { integer: true });
  const cacheReported = cachedTokens !== null;
  if (cacheReported) assertNumber(cachedTokens, 'cachedTokens', { integer: true, max: promptTokens });
  assertNumber(contextWindow, 'contextWindow', { integer: true, min: 1 });
  return {
    promptTokens, cachedTokens, contextWindow, cacheReported,
    cacheHitRate: !cacheReported ? null : promptTokens > 0 ? cachedTokens / promptTokens : 0,
    contextPct: promptTokens / contextWindow,
  };
}

/** Provider usage 可以带 total_tokens 等附加字段；只解析有明确含义的计数。 */
export function parseUsage(usage, { preserveMissingCache = false } = {}) {
  if (usage === null || typeof usage !== 'object' || Array.isArray(usage)) {
    throw invalid('usage 必须是模型返回的对象');
  }
  let promptTokens, cachedTokens, completionTokens;
  if (usage.promptTokens !== undefined) {
    promptTokens = usage.promptTokens;
    cachedTokens = usage.cachedTokens;
    completionTokens = usage.completionTokens;
  } else if (usage.prompt_tokens !== undefined) {
    promptTokens = usage.prompt_tokens;
    cachedTokens = usage.prompt_tokens_details?.cached_tokens;
    completionTokens = usage.completion_tokens;
  } else {
    const input = assertNumber(usage.input_tokens, 'usage.input_tokens', { integer: true });
    completionTokens = usage.output_tokens;
    if (usage.cache_read_input_tokens !== undefined || usage.cache_creation_input_tokens !== undefined) {
      cachedTokens = usage.cache_read_input_tokens;
      const created = assertNumber(usage.cache_creation_input_tokens === undefined ? 0 : usage.cache_creation_input_tokens,
        'usage.cache_creation_input_tokens', { integer: true });
      if (cachedTokens !== undefined) assertNumber(cachedTokens, 'usage.cache_read_input_tokens', { integer: true });
      promptTokens = input + (cachedTokens ?? 0) + created;
    } else {
      promptTokens = input;
      cachedTokens = usage.input_tokens_details?.cached_tokens;
    }
  }
  assertNumber(promptTokens, 'usage.promptTokens', { integer: true });
  if (cachedTokens === undefined) cachedTokens = preserveMissingCache ? null : 0;
  else assertNumber(cachedTokens, 'usage.cachedTokens', { integer: true, max: promptTokens });
  assertNumber(completionTokens, 'usage.completionTokens', { integer: true });
  return { promptTokens, cachedTokens, completionTokens };
}

export function normalizeSegments(segments = []) {
  if (!Array.isArray(segments)) throw invalid('segments 必须是数组');
  const ids = new Set();
  return segments.map((segment, index) => {
    const name = `segments[${index}]`;
    assertFields(segment, ['id', 'label', 'tokens', 'chars'], name);
    const id = assertString(segment.id, `${name}.id`);
    if (ids.has(id)) throw invalid(`${name}.id 重复：${id}`);
    ids.add(id);
    const tokens = segment.tokens == null ? null
      : assertNumber(segment.tokens, `${name}.tokens`, { integer: true });
    const chars = segment.chars == null ? null
      : assertNumber(segment.chars, `${name}.chars`, { integer: true });
    if (tokens === null && chars === null) throw invalid(`${name} 至少需要 tokens 或 chars`);
    return { id, label: segment.label === undefined ? id : assertString(segment.label, `${name}.label`), tokens, chars };
  });
}

export function buildComposition(metrics, segments) {
  const normalized = normalizeSegments(segments);
  const measured = normalized.reduce((sum, segment) => sum + (segment.tokens ?? 0), 0);
  if (measured > metrics.promptTokens) throw invalid('segments Token 总和不能大于 promptTokens');
  if (measured < metrics.promptTokens) {
    if (normalized.some(segment => segment.id === 'unattributed')) {
      throw invalid('unattributed 分块必须包含完整未归因 Token 差额');
    }
    normalized.push({ id: 'unattributed', label: '未归因', tokens: metrics.promptTokens - measured, chars: null });
  }
  return normalized;
}

export function normalizeEvents(events = [], defaultAt = 0) {
  if (!Array.isArray(events)) throw invalid('events 必须是数组');
  return events.map((event, index) => {
    const name = `events[${index}]`;
    assertFields(event, ['type', 'at', 'role', 'targetRole', 'agentId', 'detail', 'latencyMs'], name);
    const result = {
      type: member(event.type, EVENT_TYPES, `${name}.type`),
      at: assertNumber(event.at ?? defaultAt, `${name}.at`, { integer: true }),
    };
    for (const key of ['role', 'targetRole']) {
      if (event[key] !== undefined) result[key] = member(event[key], LW_ROLES, `${name}.${key}`);
    }
    for (const key of ['agentId', 'detail']) {
      if (event[key] !== undefined) result[key] = assertString(event[key], `${name}.${key}`);
    }
    if (event.latencyMs !== undefined) result.latencyMs = assertNumber(event.latencyMs, `${name}.latencyMs`);
    return result;
  });
}

export function normalizeRoleBreakdown(breakdown = {}, defaultAt = 0) {
  assertFields(breakdown, LW_ROLES, 'roleBreakdown');
  return Object.fromEntries(LW_ROLES.map(role => {
    const value = breakdown[role];
    if (value === undefined) {
      return [role, { promptTokens: 0, cachedTokens: 0, completionTokens: 0, latencyMs: 0, events: [] }];
    }
    assertFields(value, ['promptTokens', 'cachedTokens', 'completionTokens', 'latencyMs', 'events'], `roleBreakdown.${role}`);
    const promptTokens = assertNumber(value.promptTokens, `${role}.promptTokens`, { integer: true });
    return [role, {
      promptTokens,
      cachedTokens: assertNumber(value.cachedTokens, `${role}.cachedTokens`, { integer: true, max: promptTokens }),
      completionTokens: assertNumber(value.completionTokens, `${role}.completionTokens`, { integer: true }),
      latencyMs: assertNumber(value.latencyMs, `${role}.latencyMs`),
      events: normalizeEvents(value.events, defaultAt),
    }];
  }));
}

export const CONTEXT_FIELDS = Object.freeze({
  st: ['cardBaseTokens', 'worldbookTokens', 'worldbookHitCount', 'presetTokens', 'historyTokens'],
  at: ['staticPrefixTokens', 'memoryRecallTokens', 'hotPushTokens', 'directorStyleTokens', 'recentTurnsTokens', 'prefixStable'],
  lw: ['staticWorldTokens', 'stateSnapshotTokens', 'historyTokens', 'roleBreakdown'],
  workshop: ['harnessState'],
});

export function normalizeModelWindows(windows = DEFAULT_MODEL_WINDOWS) {
  if (windows === null || typeof windows !== 'object' || Array.isArray(windows)) {
    throw invalid('modelWindows 必须是模型 ID 到窗口大小的对象');
  }
  const normalized = Object.create(null);
  for (const [id, window] of Object.entries(windows)) {
    assertString(id, 'modelWindows 模型 ID');
    normalized[id] = assertNumber(window, `modelWindows.${id}`, { integer: true, min: 1 });
  }
  return normalized;
}

export function normalizeTurnEntry(entry, { modelWindows = DEFAULT_MODEL_WINDOWS, now = Date.now() } = {}) {
  assertFields(entry, ['scope', 'modelId', 'contextWindow', 'promptTokens', 'cachedTokens', 'completionTokens',
    'usage', 'latencyMs', 'role', 'segments', 'events', 'context', 'recordedAt'], 'entry');
  const scope = normalizeScope(entry.scope);
  const modelId = assertString(entry.modelId, 'modelId');
  let usage;
  if (entry.usage !== undefined) {
    if (['promptTokens', 'cachedTokens', 'completionTokens'].some(key => entry[key] !== undefined)) {
      throw invalid('usage 与直接 Token 计数不能混用');
    }
    usage = parseUsage(entry.usage, { preserveMissingCache: true });
  } else {
    // Direct calls supply inclusive prompt counts. normalizeMetrics validates
    // the prompt and cache, including an explicitly unreported cache read.
    assertNumber(entry.completionTokens, 'completionTokens', { integer: true });
    usage = entry;
  }
  const windowEstimated = entry.contextWindow == null;
  const contextWindow = windowEstimated
    ? (Object.hasOwn(modelWindows, modelId) ? modelWindows[modelId] : modelWindows['*']) : entry.contextWindow;
  if (contextWindow === undefined) throw invalid(`模型 ${modelId} 的窗口未知，请配置 modelWindows`, 'CONTEXT_WINDOW_UNKNOWN');
  const metrics = normalizeMetrics({ ...usage, contextWindow });
  const recordedAt = assertNumber(entry.recordedAt ?? now, 'recordedAt', { integer: true });
  if (scope.scene === 'lw') member(entry.role, LW_ROLES, 'role');
  else if (entry.role !== undefined) throw invalid('role 仅用于 lw 场景');
  if (entry.context !== undefined && entry.segments !== undefined) throw invalid('context 与 segments 不能混用');
  if (entry.context !== undefined) assertFields(entry.context, CONTEXT_FIELDS[scope.scene], 'context');
  return {
    scope, modelId, ...metrics, windowEstimated, completionTokens: usage.completionTokens,
    latencyMs: assertNumber(entry.latencyMs, 'latencyMs'), role: entry.role ?? null, recordedAt,
    segments: buildComposition(metrics, entry.segments ?? []),
    events: normalizeEvents(entry.events, recordedAt), context: entry.context ?? null,
  };
}
