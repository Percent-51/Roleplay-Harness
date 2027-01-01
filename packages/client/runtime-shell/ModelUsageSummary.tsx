import { useEffect, useState } from 'react';
import { projectModelUsageDiagnostics } from './model-usage-summary.mjs';

export type ModelUsageRecord = { callId: string; scope?: string; roundId?: string; provider?: string; model?: string;
  startedAt?: string; elapsedMs?: number; ttftMs?: number; state?: string; cacheHit?: boolean | null;
  card?: { runtimeId?: string; workId?: string; sessionId?: string; branchId?: string };
  usage?: { inputTokens?: number; outputTokens?: number; totalTokens?: number; cacheReadTokens?: number; cacheWriteTokens?: number } };
export type ModelUsage = { records?: readonly ModelUsageRecord[]; roundId?: string; scope?: string;
  query?: () => Promise<ModelUsage> };
const number = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 1 });
function metricText(metric: { value: number | null; reported: number; total: number } | undefined, unit = '') {
  if (!metric || metric.value === null) return '暂无';
  const value = `${number.format(metric.value)}${unit}`;
  return metric.reported === metric.total ? value : `${value}（${metric.reported}/${metric.total} 已上报）`;
}
const percent = metric => metric?.value === null || !metric ? '暂无' : `${(metric.value * 100).toFixed(1)}%`;
const time = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleString('zh-CN') : '暂无';
const hit = row => row.cacheHit === true ? '命中' : row.cacheHit === false ? '未命中'
  : typeof row.usage?.cacheReadTokens === 'number' ? row.usage.cacheReadTokens > 0 ? '命中' : '未命中' : '暂无';
const count = value => typeof value === 'number' && Number.isFinite(value) ? number.format(value) : '暂无';

function SummaryRows({ rows }: { rows: [string, any][] }) {
  return <table><caption>累计调用与缓存</caption><thead><tr><th scope="col">范围</th><th scope="col">调用</th><th scope="col">输入</th><th scope="col">输出</th><th scope="col">缓存读</th><th scope="col">缓存写</th><th scope="col">命中率</th><th scope="col">耗时</th></tr></thead>
    <tbody>{rows.map(([label, row]) => <tr key={label}><th scope="row">{label}</th><td>{row ? number.format(row.calls) : '暂无'}</td>
      <td>{metricText(row?.inputTokens)}</td><td>{metricText(row?.outputTokens)}</td><td>{metricText(row?.cacheReadTokens)}</td><td>{metricText(row?.cacheWriteTokens)}</td><td>{percent(row?.cacheHit)}</td><td>{metricText(row?.elapsedMs, ' ms')}</td></tr>)}</tbody></table>;
}

function GroupTable({ rows, heading }: { rows: any[]; heading: string }) {
  return <table><caption>{heading}</caption><thead><tr><th scope="col">{heading}</th><th scope="col">调用</th><th scope="col">输入</th><th scope="col">输出</th><th scope="col">缓存读</th><th scope="col">命中率</th></tr></thead>
    <tbody>{rows.length ? rows.map(row => <tr key={row.id}><th scope="row">{row.label}</th><td>{number.format(row.calls)}</td><td>{metricText(row.inputTokens)}</td><td>{metricText(row.outputTokens)}</td><td>{metricText(row.cacheReadTokens)}</td><td>{percent(row.cacheHit)}</td></tr>)
      : <tr><td colSpan={6}>暂无</td></tr>}</tbody></table>;
}

/** Read-only diagnostic flag: opening is the only action that reads the existing usage service. */
export function ModelUsageSummary({ records, roundId, scope, query }: ModelUsage = {}) {
  const [enabled, setEnabled] = useState(false);
  const [view, setView] = useState<'model' | 'card'>('model');
  const [current, setCurrent] = useState<ModelUsage>({ records, roundId, scope });
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  useEffect(() => { setCurrent({ records, roundId, scope }); }, [records, roundId, scope]);
  useEffect(() => {
    if (!enabled || !query) return;
    let live = true;
    setError('');
    void query().then(value => { if (live) setCurrent(value); }).catch(() => { if (live) setError('消耗记录读取失败，请保留当前数据并重试。'); });
    return () => { live = false; };
  }, [enabled, query, revision]);
  const data = projectModelUsageDiagnostics(current.records, { roundId: current.roundId, scope: current.scope });
  const reload = () => { if (query) setRevision(value => value + 1); else setCurrent({ records, roundId, scope }); };
  return <section className="od-model-usage" aria-label="消耗统计">
    <details onToggle={event => setEnabled(event.currentTarget.open)}><summary>消耗统计</summary>
      <div className="od-usage-intro"><p>按真实模型回执统计；未上报的字段显示「暂无」。</p><button type="button" className="btn-secondary" onClick={reload}>刷新</button></div>
      {error && <p role="alert">{error}</p>}
      {!data ? <p>暂无</p> : <>
        <SummaryRows rows={[['本轮（最近会话）', data.session], ['今天', data.today], ['本周', data.week]]} />
        <p className="od-usage-definition">缓存命中率 = 缓存读 token ÷（输入 token + 缓存读 token）；缓存写不计入分母。未上报不参与计算，不表示节省金额。</p>
        <div className="od-usage-groups" role="group" aria-label="消耗分组">
          <button type="button" aria-pressed={view === 'model'} onClick={() => setView('model')}>按模型</button>
          <button type="button" aria-pressed={view === 'card'} onClick={() => setView('card')}>按卡</button>
        </div>
        <GroupTable rows={view === 'model' ? data.models : data.cards} heading={view === 'model' ? '模型' : '卡片'} />
        <details className="od-usage-calls"><summary>逐笔调用（{data.calls.length}）</summary>
          <p>本轮按最近会话的当前轮次归集；今天和本周按本地时间，本周从周一开始。首 token 延迟只计实际收到的非空正文。</p>
          <table><caption>逐笔模型调用</caption><thead><tr><th scope="col">开始时间</th><th scope="col">模型</th><th scope="col">卡片</th><th scope="col">输入</th><th scope="col">输出</th><th scope="col">缓存读 / 写</th><th scope="col">缓存</th><th scope="col">首 token</th><th scope="col">耗时</th></tr></thead>
            <tbody>{data.calls.length ? data.calls.map(row => <tr key={`${row.scope ?? ''}:${row.callId}`}>
              <td>{time(row.startedAt)}</td><td>{row.provider && row.model ? `${row.provider} / ${row.model}` : '暂无'}</td>
              <td>{row.card?.runtimeId && row.card?.workId ? `${row.card.runtimeId} / ${row.card.workId}` : '暂无'}</td>
              <td>{count(row.usage?.inputTokens)}</td>
              <td>{count(row.usage?.outputTokens)}</td>
              <td>{count(row.usage?.cacheReadTokens)} / {count(row.usage?.cacheWriteTokens)}</td>
              <td>{hit(row)}</td><td>{row.ttftMs === undefined || row.ttftMs === null ? '暂无' : `${number.format(row.ttftMs)} ms`}</td>
              <td>{row.elapsedMs === undefined || row.elapsedMs === null ? '暂无' : `${number.format(row.elapsedMs)} ms`}</td>
            </tr>) : <tr><td colSpan={9}>暂无</td></tr>}</tbody></table>
        </details>
      </>}
    </details>
  </section>;
}
