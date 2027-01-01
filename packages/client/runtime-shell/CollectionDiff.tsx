import { OriginalWorkbenchDiffField } from './OriginalWorkbenchDiff.tsx';
import { collectionDiffTextLimit, collectionStringChange, describeNativeCardCollectionDiff } from './native-card-collection-diff.mjs';

const kindLabels = { added: '新增', removed: '移除', changed: '变化' };
function TextSide({ value, other, side }: { value: string | null; other: string | null; side: 'before' | 'after' }) {
  if (value === null) return <span>（原项不存在）</span>;
  if (value === '') return <span>（空字符串）</span>;
  const span = other === null ? { start: 0, end: value.length }
    : side === 'before' ? collectionStringChange(value, other).before : collectionStringChange(other, value).after;
  const context = Math.floor(Math.max(0, collectionDiffTextLimit - (span.end - span.start)) / 2);
  let start = Math.max(0, span.start - context), end = Math.min(value.length, start + collectionDiffTextLimit);
  if (end === value.length) start = Math.max(0, end - collectionDiffTextLimit);
  // Shrink boundary context rather than split a UTF16 surrogate pair.
  if (start > 0 && /[\uDC00-\uDFFF]/.test(value[start])) ++start;
  if (end < value.length && /[\uD800-\uDBFF]/.test(value[end - 1])) --end;
  const visible = value.slice(start, end), markStart = Math.max(0, Math.min(visible.length, span.start - start)),
    markEnd = Math.max(markStart, Math.min(visible.length, span.end - start));
  return <>{start > 0 && <span>…（前文省略）</span>}
    <span data-diff-excerpt data-offset-start={start} data-offset-end={end} style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
      {visible.slice(0, markStart)}<mark>{visible.slice(markStart, markEnd)}</mark>{visible.slice(markEnd)}
    </span>{end < value.length && <span>…（后文省略）</span>}
    {(start > 0 || end < value.length) && <span>（摘要截选；全文见下方）</span>}
    <span style={{ display: 'block', fontSize: 14 }}>原文 UTF16 [{start},{end})</span>
  </>;
}

/** Display only; original full field diff and parent collapse remain available. */
export function CollectionDiff({ runtimeId, fieldId, label, before, after, beforeText, afterText }: {
  runtimeId: string; fieldId: string; label: string; before: any; after: any; beforeText: string; afterText: string;
}) {
  const summary = describeNativeCardCollectionDiff({ runtimeId, fieldId, before, after });
  return <div className="od-stack" style={{ gap: 12, minWidth: 0 }} data-region="native-collection-diff" data-collection-diff-field={fieldId}>
    <strong>{label} · 对比当前改动</strong>
    {!summary.supported ? <p style={{ margin: 0 }}>此原结构不作条目摘要，请核对下方完整 JSON 差额。</p> : <>
      <p className="od-ws-field-hint" style={{ margin: 0 }}>按原索引对比，不根据名称或身份匹配重排。</p>
      {summary.rows.map((row: any, index: number) => <div key={index} className="od-stack" style={{ gap: 8 }} data-collection-diff-kind={row.kind}>
        <strong style={{ fontSize: 14 }}>{row.label} · {kindLabels[row.kind as keyof typeof kindLabels]}</strong>
        {row.entry ? <p style={{ margin: 0 }}>该位置的原条目{row.kind === 'added' ? '新增' : '移除'}，完整内容见下方。</p>
          : row.emptyList ? <p style={{ margin: 0 }}>空关键词数组{row.kind === 'added' ? '新增' : '移除'}，缺项与空数组不同。</p>
            : <><div className="ws-diff-line is-del" aria-label={`${row.label} 修改前`}><TextSide value={row.before} other={row.after} side="before" /></div>
              <div className="ws-diff-line is-add" aria-label={`${row.label} 修改后`}><TextSide value={row.after} other={row.before} side="after" /></div></>}
      </div>)}
      {summary.notes.map((note: string) => <p key={note} style={{ margin: 0 }}>{note}</p>)}
      {(summary.omitted > 0 || summary.notesOmitted > 0) && <p role="status" style={{ margin: 0 }}>摘要已截选：另有 {summary.omitted} 项差额、{summary.notesOmitted} 项结构提示；请核对完整 JSON。</p>}
    </>}
    <details><summary style={{ cursor: 'pointer', paddingBlock: 8 }}>完整字段 Before/After（不截断）</summary>
      <OriginalWorkbenchDiffField fieldId={fieldId} label={label} before={beforeText} after={afterText} />
    </details>
  </div>;
}
