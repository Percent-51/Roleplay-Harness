type Drift = { turnId: string; turnNumber: number; message: string; domains: Array<{
  field: string; mode: string; beforeKeys: number; afterKeys: number; proposalKeys?: number;
  lostKeys: Array<{ key: string; reason: string }>;
}> };

const reasons: Record<string, string> = {
  'merge-dropped': '提案里有这个键，提交后却没有——合并侧问题',
  'author-declared': '原声明允许删除，按作者规则消失',
  'model-omitted': '模型这次没写这个键，按合并语义本应保留',
};
const modes: Record<string, string> = {
  merge: '按作者声明合并',
  snapshot: '按作者声明完整快照',
  undeclared: '未声明合并，整值替换',
};

/** 只读回执：上一轮结算里 JSON 领域顶层内键变少的记录。不拦截、不改状态。 */
export function StateKeyDriftDiagnostics({ value }: { value?: Drift }) {
  if (!value?.domains?.length) return null;
  return <section className="od-stack" data-region="state-key-drift-diagnostics" aria-label="状态内键减少记录" style={{ gap: 12, minWidth: 0 }}>
    <h4 style={{ margin: 0 }}>第 {value.turnNumber} 轮状态内键减少</h4>
    <p style={{ margin: 0, color: 'var(--text-secondary)' }}>{value.message}。这只是记录，结算本身已按作者声明完成。</p>
    <ul style={{ margin: 0, paddingInlineStart: 24 }}>
      {value.domains.map(row => <li key={row.field} data-drift-field={row.field} data-drift-before={row.beforeKeys} data-drift-after={row.afterKeys}
        style={{ paddingBlock: 6, lineHeight: 1.6, overflowWrap: 'anywhere' }}>
        <code>{row.field}</code> · {modes[row.mode] ?? row.mode} · {row.beforeKeys} → {row.afterKeys} 个顶层键
        {row.proposalKeys === undefined ? '（本轮提案未包含该领域）' : `（提案 ${row.proposalKeys} 个）`}
        <ul style={{ margin: '4px 0 0', paddingInlineStart: 20 }}>
          {row.lostKeys.map(key => <li key={key.key} data-lost-key={key.key} data-lost-reason={key.reason}>
            <code>{key.key}</code> · {reasons[key.reason] ?? key.reason}
          </li>)}
        </ul>
      </li>)}
    </ul>
  </section>;
}
