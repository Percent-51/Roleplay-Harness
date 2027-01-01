import { useEffect, useId, useMemo, useRef, useSyncExternalStore } from 'react';
import { createStoryCaptureView, storyCaptureRowText, storyCaptureScopeKey } from './story-capture-view.mjs';

type Scope = { workId: string; sessionId: string; revision: string | number } | null;
type Props = { scope: Scope; service: any; busy?: boolean; onPendingChanged?: (pending: boolean) => void;
  onAdapted?: (value: any) => void | Promise<void>; onContinued?: (value: any) => void | Promise<void>; onError?: (error: unknown) => void };
const readable = { fontSize: 14, lineHeight: 1.6, whiteSpace: 'pre-wrap' as const, overflowWrap: 'anywhere' as const, margin: 0 };
export function WorkshopStoryCapture(props: Props) {
  const callbacks = useRef(props); callbacks.current = props;
  const drafts = useRef(new Map());
  const view = useMemo(() => createStoryCaptureView({ service: props.service, drafts:drafts.current,
    onPendingChanged: value => callbacks.current.onPendingChanged?.(value), onError: error => callbacks.current.onError?.(error),
    onAdapted: value => callbacks.current.onAdapted?.(value), onContinued: value => callbacks.current.onContinued?.(value) }), [props.service]);
  const state = useSyncExternalStore(view.subscribe, view.getSnapshot, view.getSnapshot), id = useId();
  useEffect(() => { view.setScope(props.scope); }, [view, storyCaptureScopeKey(props.scope)]);
  useEffect(() => { view.activate(); return () => view.dispose(); }, [view]);
  useEffect(() => typeof props.service.subscribe==='function'?props.service.subscribe(()=>view.syncPending()):undefined,[view,props.service]);
  const pending = ['pending', 'unknown', 'checking'].includes(state.phase), locked = props.busy || pending || state.phase === 'reading';
  const preview = state.capture?.preview, missing = preview && !preview.complete;
  return <section className="od-stack" data-region="workshop-story-capture" aria-label="长剧情改编与续写" style={{ gap: 20, minWidth: 0 }}>
    <header className="od-stack" style={{ gap: 8 }}><h3 style={{ margin: 0 }}>长剧情改编与续写</h3>
      <p style={{ ...readable, color: 'var(--text-secondary)' }}>先读取存档中的剧情范围，再选择改编成新草稿，或继续当前剧情。</p></header>
    {!state.scope ? <p role="status" style={readable}>请先打开同作品的真实存档，再从游玩头进入工坊。此处不会自动选择存档。</p> : <>
      <p style={{ ...readable, color: 'var(--text-secondary)' }}>作品 {state.scope.workId} · 存档 {state.scope.sessionId}</p>
      <div className="od-stack" style={{ gap: 12 }}><div className="od-action-row" style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'end' }}>
        <label className="od-stack" style={{ gap: 6 }} htmlFor={id + '-from'}>开始轮次<input id={id + '-from'} className="mrs-input" type="number" min="1" step="1" value={state.fromTurn} disabled={locked}
          onChange={event => view.edit('fromTurn', event.currentTarget.value)} data-story-range="from" /></label>
        <label className="od-stack" style={{ gap: 6 }} htmlFor={id + '-through'}>结束轮次<input id={id + '-through'} className="mrs-input" type="number" min="1" step="1" value={state.throughTurn} disabled={locked}
          onChange={event => view.edit('throughTurn', event.currentTarget.value)} data-story-range="through" /></label>
        <button type="button" className="mrs-quiet od-touch" disabled={locked} data-story-action="capture" onClick={() => void view.capture()}>{state.phase === 'reading' ? '正在读取…' : '读取剧情范围'}</button>
      </div></div>
    </>}
    {preview && <div className="od-stack" style={{ gap: 16 }} data-story-preview>
      <div><h4 style={{ margin: '0 0 8px' }}>第 {preview.range.fromTurn}–{preview.range.throughTurn} 轮 · 原存档正文</h4><p style={{ ...readable, color: 'var(--text-secondary)' }}>存档版本 {preview.revision}</p></div>
      {missing && <div role="status" className="mrs-error"><p style={readable}>该范围有缺段或未完成正文，目前只能预览。请核实存档后重新选择范围。</p>
        {[...preview.gaps, ...preview.problems].map((entry: any, index: number) => <p key={index} style={readable}>{entry.fromTurn !== undefined ? `第 ${entry.fromTurn}–${entry.throughTurn} 轮` : `记录位置 ${entry.position}`} · {entry.reason}</p>)}</div>}
      <div className="od-stack" style={{ gap: 20, maxHeight: 560, overflow: 'auto' }}>{preview.rows.map((row: any) => <article key={row.position} data-story-row={row.position} className="od-stack" style={{ gap: 8 }}>
        <header style={{ fontSize: 14, color: 'var(--text-secondary)' }}>{row.name || row.role}{row.turn !== undefined ? ` · 第 ${row.turn} 轮` : ''}{row.selectedSwipe ? ` · 已选稿 ${row.selectedSwipe.index}` : ''}</header>
        <p style={readable}>{storyCaptureRowText(row)}</p>
        {typeof row.sourceText === 'string' && row.sourceText !== storyCaptureRowText(row) && <details><summary>查看原 sourceText</summary><p style={readable}>{row.sourceText}</p></details>}
      </article>)}</div>
      <div className="od-stack" style={{ gap: 12 }}><label htmlFor={id + '-adapt'}>改编要求</label><textarea id={id + '-adapt'} rows={4} className="mrs-input" style={readable}
        value={state.authorInput} disabled={locked} onChange={event => view.edit('authorInput', event.currentTarget.value)} data-story-input="adapt" />
        {state.canAdapt ? <button type="button" className="mrs-primary od-touch" disabled={locked || missing || !state.authorInput.trim()} data-story-action="adapt" onClick={() => void view.execute('adapt')}>改编为新草稿</button>
          : <p role="status" style={readable}>尚未接入新草稿生成。读取与核对剧情不受影响。</p>}</div>
      <div className="od-stack" style={{ gap: 12 }}><label htmlFor={id + '-continue'}>新的剧情输入</label><textarea id={id + '-continue'} rows={4} className="mrs-input" style={readable}
        value={state.playerText} disabled={locked} onChange={event => view.edit('playerText', event.currentTarget.value)} data-story-input="continue" />
        {state.canContinue ? <button type="button" className="mrs-quiet od-touch" disabled={locked || missing || !state.playerText.trim()} data-story-action="continue" onClick={() => void view.execute('continue')}>提交新的剧情续写</button>
          : <p role="status" style={readable}>尚未接入当前存档续写。请使用原游玩输入入口。</p>}</div>
    </div>}
    {pending && <p role="status" style={readable}>{state.phase === 'unknown' ? '该次执行结果或释放尚未核实。输入仍保留，请先核对，不要重复生成。' : '本次执行正在结清，原存档与输入保持。'}</p>}
    {pending && state.phase !== 'checking' && typeof props.service.read === 'function' && <button type="button" className="mrs-quiet od-touch" data-story-action="read-pending" onClick={() => void view.control('read')}>核对本次结果与释放</button>}
    {pending && state.phase !== 'checking' && typeof props.service.stop === 'function' && <button type="button" className="mrs-quiet od-touch" disabled={!state.requestId} data-story-action="stop" onClick={() => void view.control('stop')}>停止本次生成</button>}
    {state.error && <div role="alert" className="mrs-error"><p style={readable}>{state.error.message}</p>{state.error.code && <code>{state.error.code}</code>}</div>}
    {state.notice && <p role="status" style={readable}>{state.notice}</p>}
  </section>;
}
