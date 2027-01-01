import { OriginalWorkbenchDiff, OriginalWorkbenchDiffField } from './OriginalWorkbenchDiff.tsx';
import './workshop-card-edit.css';

type Change = { fieldId: string; operation: 'added' | 'removed' | 'changed'; before?: unknown; after?: unknown };
export type WorkshopPublishedVersion = { workId: string; version: string; title: string; readOnly: boolean; publishedAt?: string | null;
  listed?: boolean;
  comparedToVersion?: string | null; difference?: { fieldCount: number; fields: Change[] } };
const content = (row: Change, key: 'before' | 'after') => !Object.hasOwn(row, key) ? '字段不存在'
  : typeof row[key] === 'string' ? row[key] as string : JSON.stringify(row[key]);
const timeFormat = new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });

export function WorkshopVersionSummary({ version }: { version: WorkshopPublishedVersion }) {
  return <div className="ws-version-summary">
    {version.listed !== undefined && <p>{version.listed ? '已上架' : '已下架 · 已有存档可继续'}</p>}
    <p>{version.publishedAt ? <>发布于 <time dateTime={version.publishedAt}>{timeFormat.format(new Date(version.publishedAt))}</time></> : '发布时间未记录'}</p>
    <p>{version.comparedToVersion ? `较 ${version.comparedToVersion} · ${version.difference?.fieldCount ? `改动 ${version.difference.fieldCount} 处` : '内容未变，仅新版本号'}` : '首次发布'}</p>
    {!!version.difference?.fieldCount && <ul aria-label={`${version.version} 改动字段`}>{version.difference.fields.map(field =>
      <li key={field.fieldId}><code>{field.fieldId}</code> · {field.operation === 'added' ? '新增' : field.operation === 'removed' ? '删除' : '修改'}</li>)}</ul>}
  </div>;
}

export function WorkshopVersionHistory({ versions, selectedVersion, onSelect, disabled = false }: { versions: WorkshopPublishedVersion[];
  selectedVersion: string; onSelect: (version: WorkshopPublishedVersion) => void; disabled?: boolean }) {
  const selected = versions.find(row => row.version === selectedVersion);
  return <section data-region="workshop-version-history" aria-label="这个作品的版本历史">
    <h3>版本历史</h3>
    <nav className="ws-home-actions" aria-label="查看作品版本">{versions.map(row => <button key={row.version} type="button" className="mrs-quiet"
      aria-pressed={row.version === selectedVersion} disabled={disabled} onClick={() => onSelect(row)}>查看 {row.version}</button>)}</nav>
    <p>查看旧版不改变作品或玩家存档；要回退，请基于旧版新建版本。</p>
    {selected && <article data-history-version={selected.version}><h4>{selected.title} · {selected.version} · 只读</h4>
      <WorkshopVersionSummary version={selected} />
      {!!selected.difference?.fieldCount && <details className="ws-card-agent"><summary>查看字段差异</summary>
        <OriginalWorkbenchDiff summary={`${selected.comparedToVersion} → ${selected.version} · ${selected.difference.fieldCount} 处`}>
          {selected.difference.fields.map(field => <OriginalWorkbenchDiffField key={field.fieldId} fieldId={field.fieldId} label={field.fieldId}
            before={content(field, 'before')} after={content(field, 'after')} />)}
        </OriginalWorkbenchDiff>
      </details>}
    </article>}
  </section>;
}
