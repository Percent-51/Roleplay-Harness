import { readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const count = n => Number.isSafeInteger(n) && n >= 0;
function median(values) {
  const sorted = values.filter(count).sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length ? (sorted[mid] + sorted[sorted.length - 1 - mid]) / 2 : null;
}

function summarize(rows) {
  let grossInput = 0, reportedInput = 0, cached = 0, output = 0;
  let excluded = 0, missingCache = 0, zeroHits = 0;
  for (const { usage: u, usageIncomplete } of rows) {
    if (usageIncomplete || !count(u?.inputTokens) || !count(u.outputTokens) ||
        (u.cacheReadTokens != null && !count(u.cacheReadTokens)) ||
        (u.totalTokens != null && u.totalTokens !== u.inputTokens + (u.cacheReadTokens ?? 0) + u.outputTokens)) {
      excluded++;
      continue;
    }
    const input = u.inputTokens + (u.cacheReadTokens ?? 0);
    grossInput += input;
    output += u.outputTokens;
    if (u.cacheReadTokens == null) missingCache++;
    else {
      reportedInput += input;
      cached += u.cacheReadTokens;
      if (u.cacheReadTokens === 0) zeroHits++;
    }
  }
  return { calls: rows.length, failed: rows.filter(row => row.state !== 'completed').length,
    excluded, missingCache, zeroHits, grossInput, reportedInput, cached, output,
    reportedRate: reportedInput ? cached / reportedInput : null,
    confirmedShare: grossInput ? cached / grossInput : null,
    medianTtftMs: median(rows.map(row => row.ttftMs)), medianFirstTextMs: median(rows.map(row => row.firstTextMs)),
    elapsedMs: rows.every(row => count(row.elapsedMs)) ? rows.reduce((sum, row) => sum + row.elapsedMs, 0) : null };
}

export function workshopCacheReport(host, physical) {
  const counts = new Map(), seen = new Set(), groups = new Map();
  for (const { callId } of physical) counts.set(callId, (counts.get(callId) ?? 0) + 1);
  for (const row of host) {
    if (row.scene !== 'workshop') continue;
    if (!row.callId || seen.has(row.callId)) throw new Error('工坊调用缺少唯一 callId，无法去重');
    seen.add(row.callId);
    const { client, provider, model, role, phase, toolCount } = row;
    const dimensions = { client, provider, model, role, phase, toolCount };
    const key = JSON.stringify(dimensions);
    if (!groups.has(key)) groups.set(key, { dimensions, rows: [] });
    groups.get(key).rows.push(row);
  }
  return Array.from(groups.values(), ({ dimensions, rows }) => {
    const last = new Map(), first = [], followup = [], ungrouped = [];
    for (const row of rows) {
      if (!row.roundId) { ungrouped.push(row); continue; }
      (last.has(row.roundId) ? followup : first).push(row);
      last.set(row.roundId, row);
    }
    return { ...dimensions, rounds: last.size,
      lastToolCalls: [...last.values()].filter(row => row.finishReason === 'tool_calls').length,
      missingPhysical: rows.filter(row => !counts.has(row.callId)).length,
      duplicatePhysical: rows.filter(row => counts.get(row.callId) > 1).length,
      all: summarize(rows), first: summarize(first), followup: summarize(followup), ungrouped: summarize(ungrouped) };
  });
}

async function ledger(dir, name) {
  const lines = (await readFile(join(dir, name), 'utf8')).split('\n');
  return lines.flatMap((line, index) => {
    if (!line.trim()) return [];
    try { return [JSON.parse(line)]; }
    catch { throw new Error(name + ' 第 ' + (index + 1) + ' 行不是有效 JSON'); }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const runs = [];
  if (!process.argv[2]) throw new Error('请指定至少一个实测目录');
  for (const dir of process.argv.slice(2)) {
    const groups = workshopCacheReport(await ledger(dir, 'host-calls.jsonl'), await ledger(dir, 'physical-calls.jsonl'));
    runs.push({ run: basename(dir), groups });
  }
  console.log(JSON.stringify(runs, null, 2));
}
