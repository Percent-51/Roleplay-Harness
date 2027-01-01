// The meter follows the writer; the physical timeline and totals include every call.
export function contextMeterSession(session) {
  const latest = session?.latestWriter;
  if (!latest || latest.id === session.latest?.id) return session;
  const { projection } = latest;
  return { ...session, latest, composition: projection.segments, alerts: projection.alerts,
    breakdown: latest.breakdown, shouldSuggestCompact: projection.shouldSuggestCompact,
    promptTokens: latest.promptTokens, cachedTokens: latest.cachedTokens, cacheReported: latest.cacheReported,
    completionTokens: latest.completionTokens,
    latencyMs: latest.latencyMs, cacheHitRate: latest.cacheHitRate, contextPct: latest.contextPct };
}
