/**
 * Pure shared helpers for P1-2 Request Inspector Same-Lane Diff
 * (rph-0.2-api.md: requestInspector.diff).
 * Shared by Desktop v17 and Mobile v27 via play-request-inspector.mjs.
 */

export const REQUEST_INSPECTOR_ROLE_LABELS = Object.freeze({
  writer: '主笔',
  narrator: '叙事',
  actor: '演员',
  arbiter: '判官',
  host: '主持',
  scribe: '场记',
  settlement: '结算',
  archivist: '归档',
  summary: '摘要',
});

export const REQUEST_INSPECTOR_LANE_KIND_LABELS = Object.freeze({
  base: '基础请求',
  tool: '工具续调',
  'empty-retry': '空回重试',
  'http-retry': '网络重试',
});

export const FIRST_DIFFERENCE_DISCLAIMER =
  '仅标出脱敏后发送文本最先出现变化的位置，不等同于模型服务商的分词或缓存判定，图片内容相同与否不可判断。';

export const PARTIAL_SCAN_WARNING =
  '本次对比仅扫描前 4096 段，统计范围未覆盖全文。';

export const REQUEST_DIFF_ERROR_MESSAGES = Object.freeze({
  ENGINE_TRACE_NO_PREVIOUS: '还没有更早一轮同类请求可供对比。',
  ENGINE_TRACE_NOT_COMPARABLE: '所选两条请求所属角色、阶段或顺序不同，无法直接对比。',
  ENGINE_TRACE_OVERSIZED: '目标请求体积过大未保留全文，无法对比（不会跳过冒充相邻轮次）。',
  ENGINE_TRACE_MISSING: '这条请求记录已清除或不属于当前分支。',
});

/** Strictly extract the 4 memoryScope fields verbatim without substituting display branchId. */
export function normalizeInspectorCardScope(memoryScope) {
  if (!memoryScope || typeof memoryScope !== 'object') return null;
  const runtimeId = String(memoryScope.runtimeId || '').trim();
  const workId = String(memoryScope.workId || '').trim();
  const sessionId = String(memoryScope.sessionId || '').trim();
  const branchId = String(memoryScope.branchId || '').trim();
  if (!runtimeId || !workId || !sessionId || !branchId) return null;
  return { runtimeId, workId, sessionId, branchId };
}

export function isComparableCall(row) {
  return Boolean(row && row.lane && typeof row.lane === 'object');
}

export function formatLaneKind(kind) {
  return REQUEST_INSPECTOR_LANE_KIND_LABELS[kind] || String(kind || '');
}

export function formatLaneLabel(lane) {
  if (!lane || typeof lane !== 'object') return '';
  const role = REQUEST_INSPECTOR_ROLE_LABELS[lane.role] ?? lane.role;
  const kind = lane.kind ? formatLaneKind(lane.kind) : '';
  const toolRound = lane.toolRound != null ? `工具轮 ${lane.toolRound}` : '';
  const emptyRetry = Number(lane.emptyResponseRetry) > 0 ? `空回 #${lane.emptyResponseRetry}` : '';
  const httpRetry = Number(lane.httpRetryCount) > 0 ? `网络重试 #${lane.httpRetryCount}` : '';
  return [role, lane.actorId, lane.phase, kind, toolRound, emptyRetry, httpRetry]
    .filter(Boolean)
    .join(' · ');
}

export function sameComparableLane(earlier, current) {
  if (!isComparableCall(earlier) || !isComparableCall(current)) return false;
  if (earlier.callId === current.callId) return false;
  if (earlier.roundId && current.roundId && earlier.roundId === current.roundId) return false;
  const a = earlier.lane;
  const b = current.lane;
  return (a.scene ?? null) === (b.scene ?? null)
    && (a.role ?? null) === (b.role ?? null)
    && (a.actorId ?? null) === (b.actorId ?? null)
    && (a.phase ?? null) === (b.phase ?? null)
    && (a.kind ?? null) === (b.kind ?? null)
    && (a.toolRound ?? null) === (b.toolRound ?? null)
    && Number(a.emptyResponseRetry ?? 0) === Number(b.emptyResponseRetry ?? 0)
    && Number(a.httpRetryCount ?? 0) === Number(b.httpRetryCount ?? 0);
}

/**
 * Given `rows` in issued order from `requestInspector.list`, return all earlier
 * comparable calls matching `currentCallId`'s lane, ordered newest-first.
 */
export function findComparablePreviousCalls(rows, currentCallId) {
  if (!Array.isArray(rows) || !currentCallId) return [];
  const idx = rows.findIndex((row) => row?.callId === currentCallId);
  if (idx <= 0) return [];
  const current = rows[idx];
  if (!isComparableCall(current)) return [];
  const matches = [];
  for (let i = idx - 1; i >= 0; i -= 1) {
    if (sameComparableLane(rows[i], current)) {
      matches.push(rows[i]);
    }
  }
  return matches;
}

export function formatRequestDiffError(error) {
  const code = typeof error === 'object' ? String(error?.code || '') : '';
  if (code && Object.hasOwn(REQUEST_DIFF_ERROR_MESSAGES, code)) {
    return REQUEST_DIFF_ERROR_MESSAGES[code];
  }
  const msg = typeof error === 'object' ? String(error?.message || '').trim() : String(error || '').trim();
  return msg || '同岗位请求对比失败，请稍后重试。';
}

function formatNumber(n) {
  return typeof n === 'number' && Number.isFinite(n) ? String(n) : '—';
}

function formatDelta(n) {
  if (typeof n !== 'number' || !Number.isFinite(n)) return '—';
  if (n > 0) return `+${n}`;
  return String(n);
}

export function formatTokenMetricRow(label, metric, { isCacheRead = false } = {}) {
  const before = metric?.before ?? null;
  const after = metric?.after ?? null;
  const delta = metric?.delta ?? null;
  if (isCacheRead && before === null && after === null) {
    return {
      label,
      beforeText: '供应商未上报',
      afterText: '供应商未上报',
      deltaText: '—',
      unreported: true,
    };
  }
  const fmtSide = (val) => (val === null ? (isCacheRead ? '供应商未上报' : '—') : formatNumber(val));
  return {
    label,
    beforeText: fmtSide(before),
    afterText: fmtSide(after),
    deltaText: delta === null ? '—' : formatDelta(delta),
    unreported: isCacheRead && (before === null || after === null),
  };
}

export function buildRequestDiffSummary(diff) {
  const route = diff?.route || {};
  const beforeRoute = route.before || {};
  const afterRoute = route.after || {};
  const routeChanges = [];
  if (route.providerChanged) routeChanges.push(`供应商：${beforeRoute.provider || '—'} → ${afterRoute.provider || '—'}`);
  if (route.apiChanged) routeChanges.push(`协议：${beforeRoute.api || '—'} → ${afterRoute.api || '—'}`);
  if (route.modelChanged) routeChanges.push(`模型：${beforeRoute.model || '—'} → ${afterRoute.model || '—'}`);

  const tokens = diff?.tokens || {};
  const tokenRows = [
    formatTokenMetricRow('输入 Token（含缓存提示总量）', tokens.inputTokens),
    formatTokenMetricRow('输出 Token', tokens.outputTokens),
    formatTokenMetricRow('缓存读取（cacheRead）', tokens.cacheReadTokens, { isCacheRead: true }),
    ...(tokens.cacheWriteTokens ? [formatTokenMetricRow('缓存创建（cacheWrite）', tokens.cacheWriteTokens, { isCacheRead: true })] : []),
  ];

  const firstDiff = diff?.firstDifference && typeof diff.firstDifference === 'object'
    ? {
        field: String(diff.firstDifference.field ?? '*'),
        byteOffset: Number.isFinite(Number(diff.firstDifference.byteOffset))
          ? Number(diff.firstDifference.byteOffset)
          : 0,
      }
    : null;

  const images = {
    before: Number.isFinite(Number(diff?.images?.before)) ? Number(diff.images.before) : 0,
    after: Number.isFinite(Number(diff?.images?.after)) ? Number(diff.images.after) : 0,
  };

  const normalizeSide = (side) => ({
    count: Number.isFinite(Number(side?.count)) ? Number(side.count) : 0,
    items: Array.isArray(side?.items)
      ? side.items.map((item) => ({
          role: String(item?.role ?? ''),
          text: String(item?.text ?? ''),
        }))
      : [],
  });

  return {
    previousCallId: String(diff?.previousCallId || ''),
    callId: String(diff?.callId || ''),
    laneLabel: formatLaneLabel(diff?.lane),
    routeChanged: routeChanges.length > 0,
    routeChanges,
    routeBefore: `${beforeRoute.provider || '—'} / ${beforeRoute.api || '—'} / ${beforeRoute.model || '—'}`,
    routeAfter: `${afterRoute.provider || '—'} / ${afterRoute.api || '—'} / ${afterRoute.model || '—'}`,
    tokenRows,
    firstDifference: firstDiff,
    images,
    added: normalizeSide(diff?.added),
    removed: normalizeSide(diff?.removed),
    partial: diff?.partial === true,
    disclaimer: FIRST_DIFFERENCE_DISCLAIMER,
    partialWarning: diff?.partial === true ? PARTIAL_SCAN_WARNING : '',
  };
}
