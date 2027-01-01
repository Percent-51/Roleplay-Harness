export type FieldDiagnostics = {
  declaredCount: number; acceptedCount: number; droppedCount: number; schemaRootCount: number;
  accepted: { field: string; sources: string[] }[];
  dropped: { field: string; reason: string; sources: string[]; declaredType?: string }[];
  bodyStateBlocks?: { code: string; block: string; fields: string[]; sources: string[]; message: string }[];
};

const reasons: Record<string, string> = {
  'unsupported-type': '类型不支持', 'nested-too-deep': '嵌套路径越过非对象字段',
  'outside-schema': '超出 schema', 'invalid-name': '名字非法',
};

/** Read-only import receipt; the workshop keeps the current schema editor intact. */
export function ImportFieldDiagnostics({ value }: { value?: FieldDiagnostics }) {
  if (!value) return null;
  return <section data-region="import-field-diagnostics" aria-label="字段诊断" style={{ minWidth: 0 }}>
    <h4>字段诊断</h4>
    <p>原卡声明 {value.declaredCount} 个字段，接纳 {value.acceptedCount} 个，未接纳 {value.droppedCount} 个；schema 有 {value.schemaRootCount} 个根键。</p>
    {value.droppedCount ? <details>
      <summary>查看 {value.droppedCount} 个未接纳字段及原因</summary>
      <ul style={{ paddingInlineStart: 24, overflowWrap: 'anywhere', lineHeight: 1.7 }}>
        {value.dropped.map(row => <li key={row.field} data-dropped-field={row.field} title={`声明来源：${row.sources.join('、')}`}>
          <code>{row.field}</code> · {reasons[row.reason]}{row.reason === 'unsupported-type' && row.declaredType ? `（${row.declaredType}）` : ''}
        </li>)}
      </ul>
    </details> : <p>{value.declaredCount ? '声明字段均可进入当前状态。' : '没有导入可结算字段。'}</p>}
    {Boolean(value.bodyStateBlocks?.length) && <details data-region="body-state-block-diagnostics">
      <summary>正文显示数据没有状态消费者</summary>
      <p>显示数据不等于会话状态。请使用已接入的状态协议并声明字段；显示正则只负责面板呈现。</p>
      <ul style={{ paddingInlineStart: 24, overflowWrap: 'anywhere', lineHeight: 1.7 }}>
        {value.bodyStateBlocks?.map((row, index) => <li key={index} data-body-state-block={row.block} data-diagnostic-code={row.code}
          title={`声明来源：${row.sources.join('、')}`}>
          <code>{row.block}</code> · {row.message}
        </li>)}
      </ul>
    </details>}
  </section>;
}
