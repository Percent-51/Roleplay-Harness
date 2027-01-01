import { collectionStringChange, collectionDiffTextLimit } from './native-card-collection-diff.mjs';

function TextExcerpt({ value, other, side }: { value: string; other: string; side: 'before' | 'after' }) {
  if (value === '') return <span>（空文本）</span>;
  const span = collectionStringChange(side === 'before' ? value : other, side === 'before' ? other : value)[side];
  const context = Math.floor(Math.max(0, collectionDiffTextLimit - (span.end - span.start)) / 2);
  let start = Math.max(0, span.start - context), end = Math.min(value.length, start + collectionDiffTextLimit);
  if (end === value.length) start = Math.max(0, end - collectionDiffTextLimit);
  if (start > 0 && /[\uDC00-\uDFFF]/.test(value[start])) ++start;
  if (end < value.length && /[\uD800-\uDBFF]/.test(value[end - 1])) --end;
  const visible = value.slice(start, end), markStart = Math.max(0, Math.min(visible.length, span.start - start)),
    markEnd = Math.max(markStart, Math.min(visible.length, span.end - start));
  return <>{start > 0 && <span>…（前文省略）</span>}
    <span data-workbench-excerpt data-offset-start={start} data-offset-end={end} style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
      {visible.slice(0, markStart)}<mark>{visible.slice(markStart, markEnd)}</mark>{visible.slice(markEnd)}
    </span>{end < value.length && <span>…（后文省略）</span>}
    {(start > 0 || end < value.length) && <span>（摘要截选；完整两版见下方）</span>}
    <span style={{ display: 'block', fontSize: 14 }}>原文 UTF16 [{start},{end})</span>
  </>;
}

/** Read-only display; callers keep original values, types, version scope and action authority. */
export function WorkbenchTextDiff({ before, after, beforeText, afterText }: {
  before: unknown; after: unknown; beforeText: string; afterText: string;
}) {
  if (typeof before !== 'string' || typeof after !== 'string') return <>
    <div className="ws-diff-line is-del" aria-label="修改前" style={{ fontSize: 14, overflowWrap: 'anywhere' }}>- {beforeText}</div>
    <div className="ws-diff-line is-add" aria-label="修改后" style={{ fontSize: 14, overflowWrap: 'anywhere' }}>+ {afterText}</div>
  </>;
  return <>
    <div className="ws-diff-line is-del" aria-label="修改前摘要"><TextExcerpt value={before} other={after} side="before" /></div>
    <div className="ws-diff-line is-add" aria-label="修改后摘要"><TextExcerpt value={after} other={before} side="after" /></div>
    <details data-workbench-full-diff><summary style={{ cursor: 'pointer', paddingBlock: 8, fontSize: 14 }}>完整两版字段（不截断）</summary>
      <div className="ws-diff-line is-del" aria-label="修改前" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', fontSize: 14, lineHeight: 1.6 }}>- {beforeText}</div>
      <div className="ws-diff-line is-add" aria-label="修改后" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', fontSize: 14, lineHeight: 1.6 }}>+ {afterText}</div>
    </details>
  </>;
}
