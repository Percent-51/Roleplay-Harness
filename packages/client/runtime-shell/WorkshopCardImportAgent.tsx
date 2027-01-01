import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { WorkshopCardEditAgent } from './WorkshopCardEditAgent.tsx';
import { WorkshopCardAllInquiryAgent } from './WorkshopCardAllInquiryAgent.tsx';
import { WorkshopCardAutomaticAgent } from './WorkshopCardAutomaticAgent.tsx';
import './workshop-card-edit.css';

type Permission = 'graded' | 'all-inquiry' | 'automatic';
type Field = { fieldId: string; title: string; value: unknown; missing: boolean; optional: boolean; source: string };
type ImportPreview = { proposalId: string; importId?: string; permission?: Permission; card: { id: string; title: string | null };
  groups: { id: string; title: string; fields: Field[] }[]; pendingCount: number; requiredCount: number; editable: boolean;
  mappedFields: { sourceFields: string[]; targetField: string }[]; unmapped: { sourceField: string; status: string; reason: string }[]; published?: { workId: string; version: string } };
type Saved = { importId: string; title: string; pendingCount: number | null; state: 'draft' | 'missing' | 'published'; version?: string; error?: { message: string } };
export type WorkshopCardImportPort = {
  importCard(input: { fileName: string; base64: string }): Promise<ImportPreview>;
  save(input: { proposalId: string; permission: Permission }): Promise<ImportPreview>;
  open(input: { importId: string }): Promise<ImportPreview>;
  listImports(input: Record<string, never>): Promise<Saved[]>;
  edit(input: { importId: string; method: string; input: any }): Promise<any>;
};
const permissionNames = { graded: '分级确认', 'all-inquiry': '全询问', automatic: '全自动' };
const display = (field: Field) => field.missing ? field.optional ? '待补（可后加）' : '待你填'
  : typeof field.value === 'string' ? field.value : JSON.stringify(field.value);
function ImportedEditor({ host, preview }: { host: WorkshopCardImportPort; preview: ImportPreview }) {
  const port = useMemo(() => Object.fromEntries(['read', 'propose', 'confirm', 'cancel', 'proposeBatch', 'decideItem', 'apply', 'reject', 'undoLast']
    .map(method => [method, (input: any) => host.edit({ importId: preview.importId!, method, input })])) as any, [host, preview.importId]);
  if (preview.published) return <p>{preview.published.version} 已发布，此导入稿只读；修改请基于已发布版本新建草稿。</p>;
  if (!preview.editable) return <p>人物设定未映射，待你补齐后才能提出人物改稿；当前可保存为草稿。</p>;
  if (preview.permission === 'all-inquiry') return <WorkshopCardAllInquiryAgent host={port} workId={preview.card.id} initialText="给这个角色补一条禁忌，逐条让我决定。" />;
  if (preview.permission === 'automatic') return <WorkshopCardAutomaticAgent host={port} workId={preview.card.id} initialScenario="catchphrase"
    initialText="给这个角色加一句口头禅。" allowedScenarios={['catchphrase', 'overwrite-large']} showStartPlay={false} />;
  return <WorkshopCardEditAgent host={port} workId={preview.card.id} />;
}
export function WorkshopCardImportAgent({ host, onPreparePublication }: { host: WorkshopCardImportPort; onPreparePublication?: (importId: string) => Promise<void> }) {
  const [preview, setPreview] = useState<ImportPreview | null>(null), [saved, setSaved] = useState<Saved[]>([]);
  const [permission, setPermission] = useState<Permission>('graded'), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const running = useRef(false), id = useId();
  useEffect(() => {
    let current = true;
    void host.listImports({}).then(rows => { if (current) setSaved(rows); }, cause => { if (current) setError(cause.message); });
    return () => { current = false; };
  }, [host]);
  const run = async (action: () => Promise<void>) => {
    if (running.current) return;
    running.current = true; setBusy(true); setError('');
    try { await action(); } catch (cause: any) { setError(`${cause.code ? cause.code + '：' : ''}${cause.message}`); }
    finally { running.current = false; setBusy(false); }
  };
  return <section className="ws-card-agent" data-region="workshop-card-import" aria-label="导入卡片改造" aria-busy={busy}>
    <header className="ws-card-agent-head"><h3>先映射，再改造</h3><span>尽量映射 · 缺口交给你</span></header>
    <p>原卡不会被改动；世界书、脚本和界面不会自动复刻。{onPreparePublication ? '先保留草稿，补齐后可以发布为作品。' : '导入稿只保存为草稿，不发布、不开局。'}</p>
    {!preview && <><label htmlFor={id}>选择 PNG / JSON / CHARX 卡片</label>
      <input id={id} type="file" accept=".png,.json,.charx" disabled={busy} onChange={event => {
        const file = event.target.files?.[0]; if (!file) return;
        void run(async () => {
          const base64 = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader(); reader.onerror = () => reject(reader.error ?? new Error('文件读取失败。'));
            reader.onload = () => resolve(String(reader.result).split(',')[1]); reader.readAsDataURL(file);
          });
          setPreview(await host.importCard({ fileName: file.name, base64 }));
        });
      }} />
      <section aria-label="已保存导入草稿"><h4>继续导入草稿</h4>
        {!saved.length && <p>保存过的导入稿会列在这里。</p>}
        <ul className="ws-home-list">{saved.map(row => <li key={row.importId} data-import-id={row.importId} data-import-state={row.state}>
          <div><strong>{row.title}</strong><p>{row.state === 'missing' ? `缺件：${row.error?.message}` : row.state === 'published' ? `已发布 ${row.version} · 原导入稿只读` : `草稿 · 待填 ${row.pendingCount} 处`}</p></div>
          {row.state !== 'missing' && <button type="button" className="mrs-quiet" disabled={busy} onClick={() => void run(async () => setPreview(await host.open({ importId: row.importId })))}>打开导入草稿</button>}
        </li>)}</ul>
      </section></>}
    {preview && <>
      <h4>《{preview.card.title ?? '未命名导入稿'}》</h4>
      <p data-import-pending-count={preview.pendingCount}>八组骨架 · 待填 {preview.pendingCount} 处 · 必填 {preview.requiredCount} 处</p>
      <section aria-label="实际映射清单"><h4>已映射原文</h4><ul>{preview.mappedFields.map((row, index) =>
        <li key={index}><code>{row.sourceFields.join(' + ')}</code> → <code>{row.targetField}</code></li>)}</ul></section>
      <section aria-label="未映射清单"><h4>未映射／待你补 · {preview.unmapped.length} 项</h4>
        <ul>{preview.unmapped.map((row, index) => <li key={index} data-unmapped-field={row.sourceField}><code>{row.sourceField}</code>：{row.reason}</li>)}</ul>
      </section>
      <section aria-label="导入骨架预览">{preview.groups.map(group => <details key={group.id} data-import-group={group.id} open={group.fields.some(field => field.missing)}>
        <summary>{group.title}</summary>{group.fields.map(field => <article key={field.fieldId} data-import-field={field.fieldId} className="ws-card-agent-read">
          <h5>{field.title} · <code>{field.fieldId}</code></h5><p>{display(field)}</p><small>{field.source}</small>
        </article>)}
      </details>)}</section>
      {!preview.importId ? <>
        <label htmlFor={`${id}-permission`}>改卡许可</label><select id={`${id}-permission`} className="form-input" value={permission} disabled={busy}
          onChange={event => setPermission(event.target.value as Permission)}>{Object.entries(permissionNames).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
        <button type="button" className="mrs-primary" disabled={busy} onClick={() => void run(async () => {
          setPreview(await host.save({ proposalId: preview.proposalId, permission })); setSaved(await host.listImports({}));
        })}>保存导入草稿并进入改卡</button>
        <button type="button" className="mrs-quiet" disabled={busy} onClick={() => setPreview(null)}>放弃预览</button>
      </> : <>
        <p role="status">已保存导入草稿 · {permissionNames[preview.permission!]} · <code>{preview.importId}</code></p>
        {!preview.published && <p>{preview.permission === 'automatic' ? '下方安全改动自动保存，危险改动仍要确认。' : '下方确认的修改会立即保存到这份草稿。'}原件与未映射清单保留。</p>}
        <button type="button" className="mrs-quiet" disabled={busy} onClick={() => void run(async () => setPreview(await host.open({ importId: preview.importId! })))}>刷新骨架与待填数</button>
        <ImportedEditor key={preview.importId} host={host} preview={preview} />
        {onPreparePublication && <button type="button" className="mrs-primary" disabled={busy} onClick={() => void run(async () => onPreparePublication(preview.importId!))}>
          {preview.published ? '查看已发布版本' : '补齐并发布'}</button>}
      </>}
    </>}
    {error && <p role="alert">{error}</p>}
  </section>;
}
