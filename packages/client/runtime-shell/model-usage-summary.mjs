const reported = value => typeof value === 'number' && Number.isFinite(value) && value >= 0;
const metric = (rows, get) => {
  const values = rows.map(get).filter(reported);
  return { value: values.length || rows.length === 0 ? values.reduce((sum, value) => sum + value, 0) : null,
    reported: values.length, total: rows.length };
};
// OpenAI 报的是含缓存的总提示量；Messages 将普通输入、读取和创建分开报告。
export function promptTokenCount({ usage, api }) {
  if (!reported(usage?.inputTokens)) return null;
  return usage.inputTokens + (usage.cacheReadTokens ?? 0) + (api === 'anthropic' ? usage.cacheWriteTokens ?? 0 : 0);
}
const cacheHit = rows => {
  const measured = rows.filter(row => reported(row.usage?.inputTokens) && reported(row.usage?.cacheReadTokens));
  const denominator = measured.reduce((sum, row) => sum + promptTokenCount(row), 0);
  const read = measured.reduce((sum, row) => sum + row.usage.cacheReadTokens, 0);
  return { value: measured.length && denominator > 0 ? read / denominator : null, reported: measured.length, total: rows.length,
    inputTokens: measured.length ? denominator - read : null, cacheReadTokens: measured.length ? read : null };
};
const summary = rows => ({ calls: rows.length,
  inputTokens: metric(rows, row => row.usage?.inputTokens), outputTokens: metric(rows, row => row.usage?.outputTokens),
  totalTokens: metric(rows, row => row.usage?.totalTokens), elapsedMs: metric(rows, row => row.elapsedMs),
  ttftMs: metric(rows, row => row.ttftMs),
  cacheReadTokens: metric(rows, row => row.usage?.cacheReadTokens), cacheWriteTokens: metric(rows, row => row.usage?.cacheWriteTokens),
  cacheHit: cacheHit(rows) });

/** Scope and call identity are the only deduplication basis; provider totals are never estimated. */
export function uniqueModelUsage(records, { scope } = {}) {
  if (records === undefined || records === null) return undefined;
  const receipts = new Map();
  for (const row of records) {
    if (scope !== undefined && row.scope !== scope) continue;
    if (typeof row.callId !== 'string' || !row.callId) throw new TypeError('用量回执需要原调用 ID。');
    receipts.set(JSON.stringify([row.scope ?? null, row.callId]), row);
  }
  return [...receipts.values()];
}

export function projectModelUsageQuery(records, { roundId, scope } = {}) {
  const rows = uniqueModelUsage(records, { scope });
  if (rows === undefined) return { round: null, cumulative: null };
  return { records: rows, round: roundId === undefined ? null : summary(rows.filter(row => row.roundId === roundId)), cumulative: summary(rows) };
}

export function aggregateModelUsage(records, options) {
  const { round, cumulative } = projectModelUsageQuery(records, options);
  return { round, cumulative };
}

const startOfDay = now => { const value = new Date(now); value.setHours(0, 0, 0, 0); return value.getTime(); };
const startOfWeek = now => { const value = new Date(startOfDay(now)); value.setDate(value.getDate() - (value.getDay() + 6) % 7); return value.getTime(); };
const timestamp = row => {
  const time = typeof row.startedAt === 'string' ? Date.parse(row.startedAt) : NaN;
  return Number.isFinite(time) ? time : null;
};
const groups = (rows, identity, label) => {
  const map = new Map();
  for (const row of rows) {
    const key = identity(row);
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(row);
  }
  return [...map].map(([id, values]) => ({ id, label: label(values[0]), ...summary(values) }))
    .sort((left, right) => right.calls - left.calls || left.label.localeCompare(right.label, 'zh-CN'));
};

/** Every view is a projection of the same durable calls; cache rate follows the explicit panel denominator. */
export function projectModelUsageDiagnostics(records, { scope, roundId, now = Date.now() } = {}) {
  if (records === undefined || records === null) return null;
  const rows = uniqueModelUsage(records, { scope });
  const day = startOfDay(now), week = startOfWeek(now);
  const timed = rows.map(row => ({ row, time: timestamp(row) }));
  const undatedCalls = timed.filter(item => item.time === null).length;
  const period = start => {
    const known = timed.filter(({ time }) => time !== null && time >= start && time <= now).map(item => item.row);
    return undatedCalls && !known.length ? null : summary(known);
  };
  return {
    session: roundId === undefined ? null : summary(rows.filter(row => row.roundId === roundId)),
    today: period(day), week: period(week), undatedCalls,
    models: groups(rows, row => row.provider && row.model ? `${row.provider}\0${row.model}` : 'unknown',
      row => row.provider && row.model ? `${row.provider} / ${row.model}` : '未记录模型'),
    cards: groups(rows, row => row.card?.runtimeId && row.card?.workId ? `${row.card.runtimeId}\0${row.card.workId}` : 'unknown',
      row => row.card?.runtimeId && row.card?.workId ? `${row.card.runtimeId} / ${row.card.workId}` : '未记录卡片'),
    calls: timed.sort((left, right) => (right.time ?? -Infinity) - (left.time ?? -Infinity)).map(item => item.row),
  };
}
