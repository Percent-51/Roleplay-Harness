function finiteNum(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

export function formatSevenDayCacheSummary(totals) {
  const t = totals && typeof totals === 'object' ? totals : {};
  const turnCount = Math.max(0, Math.trunc(finiteNum(t.turnCount) ?? 0));
  const totalPromptTokens = Math.max(0, finiteNum(t.totalPromptTokens ?? t.promptTokens) ?? 0);
  const totalCompletionTokens = Math.max(0, finiteNum(t.totalCompletionTokens ?? t.completionTokens) ?? 0);
  const totalAllTokens = totalPromptTokens + totalCompletionTokens;
  const hasExplicitReported = t.cacheReportedCalls !== undefined && t.cacheReportedCalls !== null;
  const reportedCalls = hasExplicitReported
    ? Math.max(0, Math.trunc(finiteNum(t.cacheReportedCalls) ?? 0))
    : (t.cacheHitRate !== null && t.cacheHitRate !== undefined && turnCount > 0 ? turnCount : 0);
  const hasExplicitMeasured = t.cacheMeasuredPromptTokens !== undefined && t.cacheMeasuredPromptTokens !== null;
  const measuredPromptTokens = hasExplicitMeasured
    ? Math.max(0, finiteNum(t.cacheMeasuredPromptTokens) ?? 0)
    : (reportedCalls > 0 ? totalPromptTokens : 0);
  const unreportedPromptTokens = Math.max(0, totalPromptTokens - measuredPromptTokens);

  if (turnCount === 0 && totalAllTokens === 0) {
    return {
      hasRecords: false,
      reported: false,
      partial: false,
      rate: null,
      ratePct: null,
      rateText: '--',
      cachedTokens: null,
      cachedTokensText: '--',
      coverageText: '',
      totalPromptTokens: 0,
      totalCompletionTokens: 0,
      totalAllTokens: 0,
      measuredPromptTokens: 0,
      unreportedPromptTokens: 0,
      turnCount: 0,
      reportedCalls: 0,
      cachedShare: 0,
      uncachedMeasuredShare: 0,
      unreportedPromptShare: 0,
      completionShare: 0,
    };
  }

  const rawRate = t.cacheHitRate === null ? null : finiteNum(t.cacheHitRate);
  const rawCached = t.totalCachedTokens === null ? null : finiteNum(t.totalCachedTokens ?? t.cachedTokens);
  const isUnreportedAll = reportedCalls === 0 || (hasExplicitReported && reportedCalls === 0) || rawRate === null;

  if (isUnreportedAll) {
    return {
      hasRecords: true,
      reported: false,
      partial: false,
      rate: null,
      ratePct: null,
      rateText: '未报告',
      cachedTokens: null,
      cachedTokensText: '未报告',
      coverageText: turnCount > 0 ? `0/${turnCount} 笔已报告` : '未报告',
      totalPromptTokens,
      totalCompletionTokens,
      totalAllTokens,
      measuredPromptTokens: 0,
      unreportedPromptTokens: totalPromptTokens,
      turnCount,
      reportedCalls: 0,
      cachedShare: 0,
      uncachedMeasuredShare: 0,
      unreportedPromptShare: totalAllTokens > 0 ? Math.round((totalPromptTokens / totalAllTokens) * 100) : 0,
      completionShare: totalAllTokens > 0 ? Math.max(0, 100 - Math.round((totalPromptTokens / totalAllTokens) * 100)) : 0,
    };
  }

  const cachedTokens = Math.max(0, Math.min(measuredPromptTokens || totalPromptTokens, rawCached ?? 0));
  const clampedRate = Math.max(0, Math.min(1, rawRate));
  const ratePct = Math.round(clampedRate * 100);
  const partial = hasExplicitReported && turnCount > 0 && reportedCalls < turnCount;
  const cachedShare = totalAllTokens > 0 ? Math.round((cachedTokens / totalAllTokens) * 100) : 0;
  const uncachedMeasured = Math.max(0, (hasExplicitMeasured ? measuredPromptTokens : totalPromptTokens) - cachedTokens);
  const uncachedMeasuredShare = totalAllTokens > 0 ? Math.round((uncachedMeasured / totalAllTokens) * 100) : 0;
  const unreportedPromptShare = totalAllTokens > 0 && unreportedPromptTokens > 0
    ? Math.round((unreportedPromptTokens / totalAllTokens) * 100)
    : 0;
  const completionShare = totalAllTokens > 0
    ? Math.max(0, 100 - cachedShare - uncachedMeasuredShare - unreportedPromptShare)
    : 0;

  return {
    hasRecords: true,
    reported: true,
    partial,
    rate: clampedRate,
    ratePct,
    rateText: `${ratePct}%`,
    cachedTokens,
    cachedTokensText: String(Math.round(cachedTokens)),
    coverageText: partial ? `${reportedCalls}/${turnCount} 笔已报告` : (turnCount > 0 ? `${reportedCalls}/${turnCount} 笔已报告` : ''),
    totalPromptTokens,
    totalCompletionTokens,
    totalAllTokens,
    measuredPromptTokens,
    unreportedPromptTokens,
    turnCount,
    reportedCalls,
    cachedShare,
    uncachedMeasuredShare,
    unreportedPromptShare,
    completionShare,
  };
}

export function formatSessionTurnCache(latest) {
  if (!latest || typeof latest !== 'object' || typeof latest.promptTokens !== 'number') {
    return { hasReal: false, reported: false, ratePct: null, rateText: '--', cachedTokens: null };
  }
  const rateRaw = typeof latest.cacheHitRate === 'number'
    ? latest.cacheHitRate
    : (typeof latest.cacheHitRatio === 'number' ? latest.cacheHitRatio : null);
  const explicitlyUnreported = latest.cacheReported === false
    || latest.cacheHitRate === null
    || latest.cachedTokens === null;
  if (explicitlyUnreported || rateRaw === null) {
    return { hasReal: true, reported: false, ratePct: null, rateText: '未报告', cachedTokens: null };
  }
  const ratePct = Math.round(Math.max(0, Math.min(1, rateRaw)) * 100);
  const cachedTokens = Math.max(0, finiteNum(latest.cachedTokens) ?? 0);
  return { hasReal: true, reported: true, ratePct, rateText: `${ratePct}%`, cachedTokens };
}

export function formatSessionTotalsCache(totals, timeline = []) {
  const rows = Array.isArray(timeline) ? timeline : [];
  if (totals && typeof totals === 'object') {
    const reported = !(totals.cacheReported === false || totals.cachedTokens === null);
    if (totals.cacheReportedCalls !== undefined) {
      return formatSevenDayCacheSummary({
        ...totals,
        totalPromptTokens: totals.totalPromptTokens ?? totals.promptTokens,
        totalCachedTokens: totals.totalCachedTokens ?? totals.cachedTokens,
        totalCompletionTokens: totals.totalCompletionTokens ?? totals.completionTokens,
      });
    }
    if (!reported) {
      return {
        hasRecords: Number(totals.turnCount || 0) > 0,
        reported: false,
        cachedTokens: null,
        cachedTokensText: '未报告',
      };
    }
    return {
      hasRecords: Number(totals.turnCount || 0) > 0,
      reported: true,
      cachedTokens: Math.max(0, finiteNum(totals.cachedTokens) ?? 0),
      cachedTokensText: null,
    };
  }
  if (!rows.length) {
    return { hasRecords: false, reported: false, cachedTokens: null, cachedTokensText: '--' };
  }
  let anyReported = false;
  let cachedSum = 0;
  for (const row of rows) {
    if (row?.cacheReported === false || row?.cachedTokens === null) continue;
    if (typeof row?.cachedTokens === 'number' && Number.isFinite(row.cachedTokens)) {
      anyReported = true;
      cachedSum += Math.max(0, row.cachedTokens);
    }
  }
  return anyReported
    ? { hasRecords: true, reported: true, cachedTokens: cachedSum, cachedTokensText: null }
    : { hasRecords: true, reported: false, cachedTokens: null, cachedTokensText: '未报告' };
}
