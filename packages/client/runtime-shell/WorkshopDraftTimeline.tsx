import { useEffect, useId, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { OriginalWorkbenchDiff } from './OriginalWorkbenchDiff.tsx';
import { WorkbenchTextDiff } from './WorkbenchTextDiff.tsx';
import { authorDraftTimelineScope, authorDraftTimelineView, authorDraftEntryDifferences, authorDraftFieldValue } from './author-draft-timeline-view.mjs';

type ActionResult = unknown | { ok: false; error: { code?: string; message?: string } };
export type WorkshopDraftTimelineProps = {
  timeline: any;
  busy?: boolean;
  readOnly?: boolean;
  selectedEntryId?: string;
  onRefresh?: () => ActionResult | Promise<ActionResult>;
  onCreateRollback?: (input: { entryId: string; authorInput: string }) => ActionResult | Promise<ActionResult>;
  recovery?: { state: string; message: string; errorCode?: string; canStartNewRequest: boolean };
  onNewRevision?: (input: { entryId: string }) => ActionResult | Promise<ActionResult>;
};
const stack = { '--od-gap': '12px' } as CSSProperties;
const readable = { fontSize: 14, lineHeight: 1.6, overflowWrap: 'anywhere' } as CSSProperties;

export function WorkshopDraftTimeline(props: WorkshopDraftTimelineProps) {
  if (!props.timeline) return <TimelineReadState busy={props.busy} onRefresh={props.onRefresh} />;
  try {
    const view = authorDraftTimelineView(props.timeline);
    return <DraftTimelineView key={authorDraftTimelineScope(props.timeline)} {...props} view={view} />;
  } catch (error: any) {
    return <TimelineReadState key={authorDraftTimelineScope(props.timeline)} busy={props.busy} onRefresh={props.onRefresh} error={error} />;
  }
}

function TimelineReadState({ busy, onRefresh, error }: Pick<WorkshopDraftTimelineProps, 'busy' | 'onRefresh'> & { error?: any }) {
  const [running, setRunning] = useState(false), [failure, setFailure] = useState<any>(null);
  const inFlight = useRef(false), mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const refresh = async () => {
    if (busy || inFlight.current || !onRefresh) return;
    inFlight.current = true; setRunning(true); setFailure(null);
    try { const value: any = await onRefresh(); if (value?.ok === false) throw value.error; }
    catch (caught: any) { if (mounted.current) setFailure({ code: caught?.code, message: caught?.message ?? '时间线未读完整，请再次读取。' }); }
    finally { inFlight.current = false; if (mounted.current) setRunning(false); }
  };
  const shownError = failure ?? error;
  return <section className="od-stack" aria-label="草稿时间线" data-region="workshop-draft-timeline">
    {shownError ? <div role="alert" className="mrs-error"><p>{shownError.message}</p>{shownError.code && <code>{shownError.code}</code>}</div>
      : <p role="status">读取时间线后，可比较旧稿与当前确认稿。</p>}
    {onRefresh && <button type="button" className="mrs-quiet od-touch" disabled={busy || running} onClick={() => void refresh()}>
      {running ? '正在读取…' : error ? '刷新时间线' : '读取草稿时间线'}</button>}
  </section>;
}

function DraftTimelineView({ view, timeline, busy = false, readOnly = false, selectedEntryId, onRefresh, onCreateRollback,
  recovery, onNewRevision }: WorkshopDraftTimelineProps & { view: any }) {
  const initial = view.entries.some((row: any) => row.id === selectedEntryId) ? selectedEntryId : view.defaultEntryId;
  const [selected, setSelected] = useState(initial), [input, setInput] = useState(''), [running, setRunning] = useState<string | null>(null);
  const [baselineId, setBaselineId] = useState(view.current.id);
  const [failure, setFailure] = useState<any>(null), [notice, setNotice] = useState<string | null>(null);
  const inFlight = useRef(false), mounted = useRef(true), inputId = useId(), baselineInputId = useId();
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => { if (selectedEntryId && view.entries.some((row: any) => row.id === selectedEntryId)) setSelected(selectedEntryId); }, [selectedEntryId]);
  const entry = view.entries.find((row: any) => row.id === selected) ?? view.current;
  const baseline = view.entries.find((row: any) => row.id === baselineId) ?? view.current;
  const differences = authorDraftEntryDifferences(view, entry.id, baseline.id);
  const rollbackDifferences = authorDraftEntryDifferences(view, entry.id), locked = busy || running !== null;
  const authorInput = input.trim() ? input : `恢复“${entry.label}”的字段，并保留当前版本。`;
  const operate = async (kind: string, task: () => ActionResult | Promise<ActionResult>) => {
    if (busy || inFlight.current) return;
    inFlight.current = true; setRunning(kind); setFailure(null); setNotice(null);
    try {
      const value: any = await task();
      if (value?.ok === false) throw value.error;
      if (mounted.current && kind === 'rollback') setNotice('回滚提案已创建，请在工坊核对差异后确认。');
    } catch (error: any) {
      if (mounted.current) setFailure({ code: error?.code, message: error?.message ?? '操作未完成，请核对当前项目状态。' });
    } finally {
      inFlight.current = false; if (mounted.current) setRunning(null);
    }
  };
  const choose = (id: string) => { if (locked) return; setSelected(id); setInput(''); setNotice(null); setFailure(null); };
  const item = (row: any) => <button key={row.id} type="button" className={`od-ws-project-item od-touch${entry.id === row.id ? ' is-selected' : ''}`}
    style={{ textAlign: 'left', width: '100%', minWidth: 0 }} aria-pressed={entry.id === row.id} disabled={locked}
    data-timeline-entry={row.id} onClick={() => choose(row.id)}>
    <strong>{row.label}</strong>
    {row.authorInput && <span style={{ ...readable, color: 'var(--text-secondary)' }}>{row.authorInput}</span>}
    {row.kind === 'proposal' && <span style={{ color: 'var(--text-muted)' }}>基于 v{row.baseVersion}</span>}
  </button>;

  return <section className="od-stack" style={{ '--od-gap': '16px' } as CSSProperties} aria-label="草稿时间线" data-region="workshop-draft-timeline" data-timeline-project={timeline.projectId}>
    <div className="od-row">
      <div className="od-fill"><h3 style={{ margin: 0 }}>草稿时间线</h3><p style={{ ...readable, margin: '4px 0 0', color: 'var(--text-secondary)' }}>比较旧稿，回滚为一个新提案。</p></div>
      {onRefresh && <button type="button" className="mrs-quiet od-touch" disabled={locked} onClick={() => void operate('refresh', onRefresh)}>{running === 'refresh' ? '正在读取…' : '刷新时间线'}</button>}
    </div>
    <div className="od-row-top" style={{ flexWrap: 'wrap', gap: 20 }}>
      <nav className="od-stack" style={{ ...stack, flex: '1 1 200px', minWidth: 0 }} aria-label="选择草稿版本">
        <strong>确认版本</strong>{view.versions.map(item)}
        {view.proposals.length > 0 && <><strong style={{ marginTop: 8 }}>提案记录</strong>{view.proposals.map(item)}</>}
      </nav>
      <div className="od-stack" style={{ ...stack, flex: '3 1 340px', minWidth: 0 }}>
        <div className="od-stack" style={{ '--od-gap': '4px' } as CSSProperties}>
          <label htmlFor={baselineInputId}>比较基准</label>
          <select id={baselineInputId} className="mrs-input od-touch" value={baseline.id} disabled={locked}
            data-timeline-baseline onChange={event => { if (!locked) setBaselineId(event.currentTarget.value); }}>
            <optgroup label="确认版本">{view.versions.map((row: any) => <option key={row.id} value={row.id}>{row.label}</option>)}</optgroup>
            {view.proposals.length > 0 && <optgroup label="提案记录">{view.proposals.map((row: any) => <option key={row.id} value={row.id}>{row.label}</option>)}</optgroup>}
          </select>
        </div>
        <div className="od-stack" style={{ '--od-gap': '4px' } as CSSProperties}>
          <strong data-timeline-comparison>{baseline.label} → {entry.label}</strong>
          <p style={{ ...readable, margin: 0, color: 'var(--text-secondary)' }}>{readOnly ? '当前项目只读，可以查看和比较旧稿。' : '修改前为比较基准，修改后为所选草稿。'}</p>
        </div>
        {differences.length === 0 ? <p role="status">所选草稿与比较基准相同，没有字段差异。</p>
          : <OriginalWorkbenchDiff key={`${baseline.id}:${entry.id}`} summary={`${differences.length} 个字段不同`}>
            {differences.map((field: any) => <div className="od-stack" key={field.fieldId} data-diff-field={field.fieldId} style={{ '--od-gap': '8px' } as CSSProperties}>
              <strong style={readable}>{field.label}</strong>
              <WorkbenchTextDiff before={field.before} after={field.after}
                beforeText={authorDraftFieldValue(field.before)} afterText={authorDraftFieldValue(field.after)} />
            </div>)}
          </OriginalWorkbenchDiff>}
        {onCreateRollback && !readOnly && <div className="od-stack" style={stack}>
          <p role="status" style={{ ...readable, margin: 0, color: 'var(--text-secondary)' }} data-timeline-rollback-status>
            {rollbackDifferences.length === 0 ? '所选草稿与当前确认稿相同，无需回滚。' : `回滚将比较 ${view.current.label} → ${entry.label}，与比较基准无关。`}
          </p>
          <label htmlFor={inputId}>回滚说明</label>
          <input id={inputId} className="mrs-input" value={input} placeholder={authorInput} disabled={locked || rollbackDifferences.length === 0}
            onChange={event => setInput(event.currentTarget.value)} data-timeline-rollback-input />
          <button type="button" className="mrs-primary od-touch" disabled={locked || rollbackDifferences.length === 0} data-timeline-action="rollback"
            onClick={() => void operate('rollback', () => onCreateRollback({ entryId: entry.id, authorInput }))}>
            {running === 'rollback' ? '正在创建提案…' : '用这版创建回滚提案'}
          </button>
        </div>}
        {recovery && <div className="od-stack" style={stack}>
          <p role="status" style={readable}>{recovery.message}</p>{recovery.errorCode && <code>{recovery.errorCode}</code>}
          {recovery.canStartNewRequest && !readOnly && onNewRevision && <button type="button" className="mrs-quiet od-touch" disabled={locked}
            data-timeline-action="new-revision" onClick={() => void operate('revision', () => onNewRevision({ entryId: entry.id }))}>发起新的修稿</button>}
        </div>}
        {failure && <div role="alert" className="mrs-error"><p>{failure.message}</p>{failure.code && <code>{failure.code}</code>}</div>}
        {notice && <p role="status">{notice}</p>}
      </div>
    </div>
  </section>;
}
