import {
  assertFields, assertNumber, assertString, CACHE_DROP_THRESHOLD, DAY_MS, DEFAULT_MODEL_WINDOWS,
  LW_ROLES, normalizeModelWindows, normalizeRoleBreakdown, normalizeScope, normalizeTurnEntry, SCENES,
} from './schema.mjs';
import { createContextInsightStore } from './store.mjs';
import { moduleUsage } from './module-usage.mjs';
import { projectStContext, projectAtContext, projectLwContext, projectWorkshopContext } from './projectors.mjs';

const PROJECTORS = { st: projectStContext, at: projectAtContext, lw: projectLwContext, workshop: projectWorkshopContext };
const zero = () => ({ totalPromptTokens: 0, totalCachedTokens: 0, totalCompletionTokens: 0,
  cacheReportedCalls: 0, cacheMeasuredPromptTokens: 0, turnCount: 0, hitRateSum: 0 });
const distribution = keys => Object.fromEntries(keys.map(key => [key, zero()]));
const summary = () => ({ ...zero(), byScene: distribution(SCENES), byRole: distribution(LW_ROLES) });
function add(bucket, row) {
  for (const key of ['totalPromptTokens', 'totalCompletionTokens', 'turnCount', 'hitRateSum',
    'cacheReportedCalls', 'cacheMeasuredPromptTokens']) {
    bucket[key] += row[key];
  }
  if (row.cacheReportedCalls) bucket.totalCachedTokens += row.totalCachedTokens;
}
function finish(bucket) {
  const { cacheReportedCalls, cacheMeasuredPromptTokens, turnCount } = bucket;
  if (turnCount && !cacheReportedCalls) {
    bucket.totalCachedTokens = null;
    bucket.avgCacheHitRate = null;
    bucket.cacheHitRate = null;
  } else {
    bucket.avgCacheHitRate = cacheReportedCalls ? bucket.hitRateSum / cacheReportedCalls : 0;
    bucket.cacheHitRate = cacheMeasuredPromptTokens ? bucket.totalCachedTokens / cacheMeasuredPromptTokens : 0;
  }
  delete bucket.hitRateSum;
  if (bucket.byScene) Object.values(bucket.byScene).forEach(finish);
  if (bucket.byRole) Object.values(bucket.byRole).forEach(finish);
  return bucket;
}

export function createContextInsightService(options = {}) {
  assertFields(options, ['dataRoot', 'filename', 'modelWindows', 'now'], 'service options');
  const now = options.now ?? Date.now;
  if (typeof now !== 'function') throw new TypeError('now 必须是返回毫秒时间戳的函数');
  const clock = () => assertNumber(now(), 'now', { integer: true, max: 8_640_000_000_000_000 });
  const modelWindows = normalizeModelWindows(options.modelWindows ?? DEFAULT_MODEL_WINDOWS);
  const store = createContextInsightStore({ dataRoot: options.dataRoot, filename: options.filename });

  function project(turn, settings) {
    const previous = store.findPrevious(turn);
    const previousCacheHitRate = previous?.cacheHitRate;
    let projection;
    if (turn.context !== null) {
      const input = { ...turn.context, promptTokens: turn.promptTokens,
        cachedTokens: turn.cachedTokens, contextWindow: turn.contextWindow };
      if (turn.scope.scene === 'at' && previous?.cacheReported) input.previousCacheHitRate = previousCacheHitRate;
      if (turn.scope.scene === 'workshop') input.warnPct = settings.warnPct;
      projection = PROJECTORS[turn.scope.scene](input);
    } else {
      projection = {
        scene: turn.scope.scene, promptTokens: turn.promptTokens, cachedTokens: turn.cachedTokens, cacheReported: turn.cacheReported,
        contextWindow: turn.contextWindow, contextPct: turn.contextPct, cacheHitRate: turn.cacheHitRate,
        segments: turn.segments, alerts: [], shouldSuggestCompact: turn.scope.scene === 'workshop'
          && turn.contextPct >= settings.warnPct / 100,
      };
    }
    const drop = previousCacheHitRate - turn.cacheHitRate;
    if (turn.cacheReported && previous?.cacheReported && drop + Number.EPSILON >= CACHE_DROP_THRESHOLD
      && !projection.alerts.some(alert => alert.type === 'cache-drop')) {
      projection.alerts.push({ type: 'cache-drop', previousCacheHitRate, cacheHitRate: turn.cacheHitRate, drop });
    }
    if (turn.scope.scene === 'lw') {
      const roles = projection.roleBreakdown ?? normalizeRoleBreakdown();
      roles[turn.role] = {
        promptTokens: turn.promptTokens, cachedTokens: turn.cachedTokens,
        completionTokens: turn.completionTokens, latencyMs: turn.latencyMs, events: [],
      };
      for (const role of LW_ROLES) roles[role].events = turn.events.filter(event => event.role === role);
      projection.roleBreakdown = roles;
      projection.collaborationTimeline = [...turn.events].sort((left, right) => left.at - right.at);
    }
    return { ...projection, windowEstimated: turn.windowEstimated };
  }

  return Object.freeze({
    readSettings: store.readSettings,
    saveSettings(patch) { return store.saveSettings(patch, clock()); },
    recordTurnUsage(entry, request) {
      const at = clock();
      const turn = normalizeTurnEntry(entry, { modelWindows, now: at });
      const stage = request?.callContext?.role;
      if (turn.scope.scene === 'at' && ['writer', 'settlement', 'options', 'actor'].includes(stage)) turn.atStage = stage;
      if (turn.scope.scene === 'lw') {
        turn.events = turn.events.map(event => ({ ...event, role: event.role ?? turn.role }));
        if (turn.context?.roleBreakdown !== undefined) {
          const supplied = turn.context.roleBreakdown;
          const roles = normalizeRoleBreakdown(supplied, turn.recordedAt);
          const roleBreakdown = Object.fromEntries(Object.keys(supplied).filter(role => supplied[role] !== undefined).map(role => [role, {
            ...roles[role], events: roles[role].events.map(event => ({ ...event, role: event.role ?? role })),
          }]));
          turn.context = { ...turn.context, roleBreakdown };
          turn.events.push(...Object.values(roleBreakdown).flatMap(role => role.events));
        }
      }
      const settings = store.readSettings();
      const projection = project(turn, settings);
      // HUD 可以含函数与宿主引用；持久化的只有一次确定的统计快照。
      if (turn.context?.harnessState !== undefined) {
        turn.context = { harnessState: projection.harnessStats };
      }
      if (turn.context !== null) turn.segments = projection.segments;
      turn.breakdown = moduleUsage(turn, request);
      const stored = store.insertTurn(turn, at);
      return stored === null ? null : { ...stored, projection };
    },
    readSessionInsight(input) {
      const scope = normalizeScope(input);
      const settings = store.readSettings();
      const turns = store.readRecent(scope);
      const timeline = turns.map(turn => ({ ...turn, projection: project(turn, settings) }));
      const latest = timeline.at(-1) ?? null;
      let latestWriter;
      if (scope.scene === 'at') {
        latestWriter = timeline.findLast(turn => turn.atStage === 'writer');
        if (!latestWriter && timeline.length === 20) {
          const writer = store.findLatestWriter(scope);
          if (writer) latestWriter = { ...writer, projection: project(writer, settings) };
        }
      }
      const roleBreakdown = normalizeRoleBreakdown();
      const collaborationTimeline = [];
      for (const turn of turns) {
        if (turn.role !== null) {
          const target = roleBreakdown[turn.role];
          for (const key of ['promptTokens', 'completionTokens', 'latencyMs']) target[key] += turn[key];
          if (!turn.cacheReported) target.cachedTokens = null;
          else if (target.cachedTokens !== null) target.cachedTokens += turn.cachedTokens;
        }
        for (const event of turn.events) {
          const role = event.role ?? turn.role;
          if (turn.role !== null) roleBreakdown[role].events.push(event);
          collaborationTimeline.push({ ...event, role, turnId: turn.id });
        }
      }
      collaborationTimeline.sort((left, right) => left.at - right.at || left.turnId - right.turnId);
      return {
        scope, latest, ...(latestWriter && { latestWriter }), composition: latest?.projection.segments ?? [], timeline, breakdown: latest?.breakdown ?? null,
        alerts: latest?.projection.alerts ?? [],
        shouldSuggestCompact: latest?.projection.shouldSuggestCompact ?? false,
        promptTokens: latest?.promptTokens ?? 0, cachedTokens: latest ? latest.cachedTokens : 0, cacheReported: latest?.cacheReported ?? false,
        completionTokens: latest?.completionTokens ?? 0, latencyMs: latest?.latencyMs ?? 0,
        cacheHitRate: latest ? latest.cacheHitRate : 0, contextPct: latest?.contextPct ?? 0,
        roleBreakdown, collaborationTimeline,
      };
    },
    readSevenDaySummary(input = {}) {
      assertFields(input, ['now', 'runtimeId'], 'summary input');
      const end = assertNumber(input.now ?? clock(), 'now', { integer: true, max: 8_640_000_000_000_000 });
      if (input.runtimeId !== undefined) assertString(input.runtimeId, 'runtimeId');
      const today = Math.floor(end / DAY_MS) * DAY_MS;
      const start = today - 6 * DAY_MS;
      const days = Array.from({ length: 7 }, (_, index) => ({
        day: new Date(start + index * DAY_MS).toISOString().slice(0, 10), ...summary(),
      }));
      const byDay = new Map(days.map(day => [day.day, day]));
      const totals = summary();
      for (const row of store.readDailyBuckets(start, end, input.runtimeId)) {
        for (const bucket of [byDay.get(row.day), totals]) {
          add(bucket, row);
          add(bucket.byScene[row.scene], row);
          if (row.role !== null) add(bucket.byRole[row.role], row);
        }
      }
      days.forEach(finish);
      finish(totals);
      return { start, end, timezone: 'UTC', days, totals, byScene: totals.byScene, byRole: totals.byRole };
    },
    close: store.close,
  });
}
