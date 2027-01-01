type Diagnostic = { turnId: string; turnNumber: number; packVersion: string; entries: Array<{
  entryId: string | number; title: string; status: string; reason: string; probability?: number; roll?: number;
}> };

const reasons: Record<string, string> = {
  'empty-content': '条目正文为空', 'cooldown-rejected': '条目仍在冷却', 'group-rejected': '竞争组选择了其他条目',
  'author-note-disabled': '作者注释已关闭', 'no-assistant-not-injected': '没有可插入的助手消息',
  'recursion-delayed': '尚未达到递归触发档位', 'not-recorded': '执行记录未说明原因',
};

/** Saved turn evidence inside the existing worldbook editor, independent of draft self-checks. */
export function WorldbookExecutionDiagnostics({ value }: { value?: Diagnostic }) {
  if (!value?.entries.length) return null;
  return <section className="od-stack" data-region="worldbook-execution-diagnostics" aria-label="本轮常驻注入诊断" style={{ gap: 12, minWidth: 0 }}>
    <h4 style={{ margin: 0 }}>第 {value.turnNumber} 轮常驻注入 · 作品版本 {value.packVersion}</h4>
    <ul style={{ margin: 0, paddingInlineStart: 24 }}>
      {value.entries.map(row => <li key={row.entryId} data-entry-id={row.entryId} data-injection-status={row.status}
        data-injection-reason={row.reason} style={{ paddingBlock: 6, lineHeight: 1.6, overflowWrap: 'anywhere' }}>
        <strong>{row.title}</strong> <span>（{row.entryId}）</span> · {row.status === 'injected' ? '已注入'
          : row.reason === 'rejected-by-probability' ? <>未注入：概率 {row.probability}%，抽到 <span title={String(row.roll)}>roll={row.roll!.toFixed(3)}</span></>
            : row.status === 'selected' ? '已选入；未保存注入结果'
              : `未注入：${reasons[row.reason] ?? row.reason}`}
      </li>)}
    </ul>
  </section>;
}
