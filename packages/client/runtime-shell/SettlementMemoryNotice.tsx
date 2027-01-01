import { settlementNoteForMessage } from './settlement-diagnostic.mjs';

export function SettlementMemoryNotice({ play, messageId }: { play: any; messageId: string }) {
  const note = settlementNoteForMessage(play, messageId);
  if (!note) return null;
  if (note.affectsStateDelta) return <aside data-region="settlement-memory-notice" data-turn-id={note.turnId}
    aria-label="本楼状态更新失败" style={{ color: 'var(--text-secondary)', fontSize: '14px', margin: '0 0 20px', overflowWrap: 'anywhere' }}>
    <p role="status" style={{ margin: '0 0 6px' }}>{note.message}</p>
    <details><summary>查看未生效的更新</summary>
      <p>{note.fields.length ? `涉及字段：${note.fields.join('、')}。` : '这轮拟议的状态更新未提交。'}下一轮会以当前存档状态为准。</p>
      <p>请核对当前状态后继续，或重新生成此楼。错误：<code>{note.code}</code></p>
    </details>
  </aside>;
  return <aside data-region="settlement-memory-notice" data-turn-id={note.turnId} aria-label="本楼记忆登记说明"
    style={{ color: 'var(--text-secondary)', fontSize: '14px', margin: '0 0 20px', overflowWrap: 'anywhere' }}>
    <p role="status" style={{ margin: '0 0 6px' }}>部分记忆未登记 · 正文与作品状态已保存</p>
    <details><summary>查看未登记条目</summary>
      <p>已登记 {note.memoryExcerpts.registered} 条。本提示只反映当前会话本楼的登记结果。</p>
      <ul>{note.memoryExcerpts.diagnostics.map((row: any, i: number) => <li key={i}>
        {row.index === null ? '摘录集合' : `条目 ${row.index + 1}`} · <code>{row.code}</code>
        {row.sourceId && <> · 来源 <code>{row.sourceId}</code></>}
        {row.sourceMessageId && <> · 原楼 <code>{row.sourceMessageId}</code></>}
      </li>)}</ul>
    </details>
  </aside>;
}
