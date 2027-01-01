import {
  CACHE_DROP_THRESHOLD,
  DEFAULT_SETTINGS,
  LW_ROLES,
  assertBoolean,
  assertFields,
  assertNumber,
  buildComposition,
  invalid,
  normalizeMetrics,
  normalizeRoleBreakdown,
  parseUsage,
} from './schema.mjs';

const METRIC_FIELDS = ['promptTokens', 'cachedTokens', 'contextWindow'];

function project(scene, input, segments) {
  const metrics = normalizeMetrics(input);
  return {
    scene,
    ...metrics,
    segments: buildComposition(metrics, segments),
    alerts: [],
    shouldSuggestCompact: false,
  };
}

export function projectStContext(input) {
  assertFields(input, [...METRIC_FIELDS,
    'cardBaseTokens', 'worldbookTokens', 'worldbookHitCount', 'presetTokens', 'historyTokens'], 'st');
  const worldbookHitCount = assertNumber(input.worldbookHitCount, 'worldbookHitCount', { integer: true });
  return {
    ...project('st', input, [
      { id: 'card-base', label: '角色卡', tokens: input.cardBaseTokens },
      { id: 'worldbook', label: '命中世界书', tokens: input.worldbookTokens },
      { id: 'preset', label: '预设', tokens: input.presetTokens },
      { id: 'history', label: '历史', tokens: input.historyTokens },
    ]),
    worldbookHitCount,
  };
}

export function projectAtContext(input) {
  assertFields(input, [...METRIC_FIELDS, 'staticPrefixTokens', 'memoryRecallTokens',
    'hotPushTokens', 'directorStyleTokens', 'recentTurnsTokens', 'prefixStable', 'previousCacheHitRate'], 'at');
  const prefixStable = assertBoolean(input.prefixStable, 'prefixStable');
  const result = {
    ...project('at', input, [
      { id: 'static-prefix', label: '静态前缀', tokens: input.staticPrefixTokens },
      { id: 'memory-recall', label: '记忆召回', tokens: input.memoryRecallTokens },
      { id: 'hot-push', label: '热推送', tokens: input.hotPushTokens },
      { id: 'director-style', label: '导演风格', tokens: input.directorStyleTokens },
      { id: 'recent-turns', label: '近期对话', tokens: input.recentTurnsTokens },
    ]),
    prefixStable,
  };
  if (!prefixStable) result.alerts.push({ type: 'prefix-changed' });
  if (input.previousCacheHitRate !== undefined) {
    const previousCacheHitRate = assertNumber(input.previousCacheHitRate, 'previousCacheHitRate', { max: 1 });
    const drop = previousCacheHitRate - result.cacheHitRate;
    if (result.cacheReported && drop + Number.EPSILON >= CACHE_DROP_THRESHOLD) {
      result.alerts.push({ type: 'cache-drop', previousCacheHitRate, cacheHitRate: result.cacheHitRate, drop });
    }
  }
  return result;
}

export function projectLwContext(input) {
  assertFields(input, [...METRIC_FIELDS,
    'staticWorldTokens', 'stateSnapshotTokens', 'historyTokens', 'roleBreakdown'], 'lw');
  const roleBreakdown = normalizeRoleBreakdown(input.roleBreakdown);
  const collaborationTimeline = LW_ROLES.flatMap(role => roleBreakdown[role].events
    .map(event => ({ ...event, role: event.role ?? role })))
    .sort((left, right) => left.at - right.at);
  return {
    ...project('lw', input, [
      { id: 'static-world', label: '静态世界', tokens: input.staticWorldTokens },
      { id: 'state-snapshot', label: '状态快照', tokens: input.stateSnapshotTokens },
      { id: 'history', label: '历史', tokens: input.historyTokens },
    ]),
    roleBreakdown,
    collaborationTimeline,
  };
}

function readHarnessStats(harnessState) {
  assertFields(harnessState, Object.keys(harnessState ?? {}), 'harnessState');
  let snapshot = harnessState;
  if (harnessState.tokenMeter !== undefined) {
    snapshot = typeof harnessState.tokenMeter?.snapshot === 'function'
      ? harnessState.tokenMeter.snapshot() : harnessState.tokenMeter;
  }
  assertFields(snapshot, Object.keys(snapshot ?? {}), 'harnessState snapshot');
  return structuredClone(snapshot);
}

export function projectWorkshopContext(input) {
  assertFields(input, [...METRIC_FIELDS, 'harnessState', 'warnPct'], 'workshop');
  const harnessStats = readHarnessStats(input.harnessState);
  const warnPct = assertNumber(input.warnPct === undefined ? DEFAULT_SETTINGS.warnPct : input.warnPct,
    'warnPct', { min: 50, max: 95 });
  let usage;
  if (input.promptTokens === undefined || input.cachedTokens === undefined) {
    if (harnessStats.lastTurn?.usage === undefined || harnessStats.lastTurn.usage === null) {
      throw invalid('harnessState.lastTurn.usage 缺少真实用量；请显式提供 promptTokens 和 cachedTokens');
    }
    usage = parseUsage(harnessStats.lastTurn.usage, { preserveMissingCache: true });
  }
  const metrics = {
    promptTokens: input.promptTokens === undefined ? usage.promptTokens : input.promptTokens,
    cachedTokens: input.cachedTokens === undefined ? usage.cachedTokens : input.cachedTokens,
    contextWindow: input.contextWindow === undefined ? harnessStats.contextWindow : input.contextWindow,
  };
  const result = project('workshop', metrics, [
    { id: 'request', label: '本次请求', tokens: metrics.promptTokens },
  ]);
  return {
    ...result,
    harnessStats,
    shouldSuggestCompact: result.contextPct >= warnPct / 100,
  };
}
