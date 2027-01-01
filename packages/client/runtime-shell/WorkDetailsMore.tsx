import { useEffect, useRef, useState } from 'react';
import { WorkshopVersionHistory } from './WorkshopVersionHistory.tsx';
import type { WorkshopPublishedVersion } from './WorkshopVersionHistory.tsx';
import editCss from './workshop-card-edit.css';

type Draft = { draftId: string; workId?: string; savedAt?: string; pendingCount: number | null; state: string; published?: unknown };
export type WorkDetailsHistoryHost = {
  listDrafts(input: Record<string, never>): Promise<Draft[]>;
  listPublished?(input: Record<string, never>): Promise<WorkshopPublishedVersion[]>;
  readPublished?(input: { workId: string; version: string }): Promise<any>;
};

/** 用户指定新增的详情“更多”；复用原次级工具位，不挂独立目录页面。 */
export function useWorkDetailsMore({ host, workId, identityKey = workId, onResume, onRemove, removeDisabled, removeReason }: {
  host?: WorkDetailsHistoryHost; workId: string; onResume?: (draftId: string) => void;
  identityKey?: string;
  onRemove?: () => Promise<void>; removeDisabled?: boolean; removeReason?: string;
}) {
  const [open, setOpen] = useState(false), [reading, setReading] = useState(false), [error, setError] = useState('');
  const [rows, setRows] = useState<WorkshopPublishedVersion[]>([]), [draft, setDraft] = useState<Draft | null>(null);
  const [selected, setSelected] = useState(''), [preview, setPreview] = useState<any>(null);
  const generation = useRef(0);
  const [confirmRemove, setConfirmRemove] = useState(false), [removing, setRemoving] = useState(false);
  const removal = useRef(false);
  useEffect(() => { generation.current++; setOpen(false); setRows([]); setDraft(null); setSelected(''); setPreview(null); setError(''); setReading(false); setConfirmRemove(false); }, [host, workId, identityKey]);
  useEffect(() => () => { generation.current++; }, []);
  const readMenu = async () => {
    if (open) { setOpen(false); return; }
    setOpen(true); setError(''); setConfirmRemove(false);
    if (!host) return;
    const ticket = ++generation.current; setReading(true);
    try {
      const [versions, drafts] = await Promise.all([host.listPublished?.({}) ?? [], host.listDrafts({})]);
      if (generation.current !== ticket) return;
      setRows(versions.filter(row => row.workId === workId));
      setDraft(drafts.filter(row => row.workId === workId && row.state !== 'missing' && !row.published && (row.pendingCount ?? 0) > 0)
        .sort((a, b) => (b.savedAt ?? '').localeCompare(a.savedAt ?? ''))[0] ?? null);
    } catch (cause: any) { if (generation.current === ticket) setError(cause.message); }
    finally { if (generation.current === ticket) setReading(false); }
  };
  const selectVersion = async (row: WorkshopPublishedVersion) => {
    const ticket = ++generation.current; setError(''); setReading(true); setOpen(false);
    try { const view = await host!.readPublished!({ workId, version: row.version });
      if (generation.current === ticket) { setSelected(row.version); setPreview(view); }
    } catch (cause: any) { if (generation.current === ticket) setError(cause.message); }
    finally { if (generation.current === ticket) setReading(false); }
  };
  const remove = async () => {
    if (!onRemove || removeDisabled || removal.current) return;
    const ticket = generation.current; removal.current = true; setRemoving(true); setError('');
    try { await onRemove(); if (generation.current === ticket) { setConfirmRemove(false); setOpen(false); } }
    catch (cause: any) { if (generation.current === ticket) setError(`${cause?.code ?? 'LIBRARY_REMOVE_FAILED'}：${cause?.message ?? String(cause)}`); }
    finally { removal.current = false; setRemoving(false); }
  };
  const trigger = <div style={{ position: 'relative' }}>
    <button type="button" className="icon-btn" data-action="work-details-more" title="更多" aria-label="更多" aria-haspopup="menu" aria-expanded={open}
      onClick={() => void readMenu()} onKeyDown={event => { if (event.key === 'Escape') setOpen(false); }}>
      <svg className="od-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" aria-hidden="true"><circle cx="5" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="19" cy="12" r="1.5"/></svg>
    </button>
    {open && <div className="floating-popover" role="menu" aria-label="作品更多" style={{ right: 0, top: '100%', minWidth: 200 }}>
      {host?.readPublished && rows.length > 0 && <button type="button" className="btn-secondary" role="menuitem" data-action="work-version-history" disabled={reading || removing}
        onClick={() => void selectVersion(rows.at(-1)!)}>版本历史</button>}
      {draft && onResume && <button type="button" className="btn-secondary" role="menuitem" data-action="work-resume-draft" disabled={reading || removing}
        onClick={() => { setOpen(false); onResume(draft.draftId); }}>继续上次草稿</button>}
      {onRemove && <button type="button" className="btn-secondary" role="menuitem" data-action="work-remove"
        disabled={removing || removeDisabled} title={removeReason} onClick={() => { setConfirmRemove(true); setError(''); }}>删除作品</button>}
      {confirmRemove && <div role="group" aria-label="确认删除作品" data-region="work-remove-confirmation">
        <p>从作品库移除，原件与全部存档保留。</p>
        <button type="button" className="btn-secondary" data-action="work-remove-keep-saves" disabled={removing || removeDisabled}
          onClick={() => void remove()}>{removing ? '正在移除…' : '删除作品但保留存档'}</button>
        <button type="button" className="btn-secondary" data-action="work-remove-cancel" disabled={removing} onClick={() => setConfirmRemove(false)}>取消</button>
      </div>}
      {reading && <p role="status">正在读取…</p>}{error && <p role="alert">{error}</p>}
      {!reading && !error && !rows.length && !draft && <p role="status">暂无版本历史或可继续草稿。</p>}
    </div>}
  </div>;
  const contents = <>
    {error && !open && <p role="alert">{error}</p>}
    {reading && !open && <p role="status">正在读取版本…</p>}
    {preview && <section className="multi-runtime-shell rph-scoped-feature" data-region="work-details-version-preview"><style>{editCss}</style>
      <WorkshopVersionHistory versions={rows} selectedVersion={selected} onSelect={row => void selectVersion(row)} disabled={reading} />
      <div aria-label="版本只读预览">{preview.groups.map((group: any) => <section key={group.id ?? group.groupId ?? group.label}>
        <h4>{group.title}</h4><dl>{group.fields.map((field: any) => <div key={field.fieldId}><dt>{field.title}</dt><dd>{typeof field.value === 'string' ? field.value : JSON.stringify(field.value)}</dd></div>)}</dl>
      </section>)}</div>
    </section>}
  </>;
  return { trigger, contents };
}
