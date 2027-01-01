import { useEffect, useRef, useState } from 'react';
import type { ComponentProps, ReactNode } from 'react';
import { WorkshopCardCreateAgent } from './WorkshopCardCreateAgent.tsx';
import type { WorkshopCardCreatePort } from './WorkshopCardCreateAgent.tsx';
import type { WorkshopCreatePreview } from './WorkshopCardCreateAgent.tsx';
import { WorkshopCardEditAgent } from './WorkshopCardEditAgent.tsx';
import type { WorkshopCardEditPort } from './WorkshopCardEditAgent.tsx';
import { WorkshopCardImportAgent } from './WorkshopCardImportAgent.tsx';
import type { WorkshopCardImportPort } from './WorkshopCardImportAgent.tsx';
import { WorkshopVersionSummary, WorkshopVersionHistory } from './WorkshopVersionHistory.tsx';
import type { WorkshopPublishedVersion } from './WorkshopVersionHistory.tsx';
import './workshop-home.css';

type Work = { runtimeId: string; workId: string; title: string; missing?: (string | { message?: string; label?: string })[]; draftOnly?: boolean };
type Draft = { draftId: string; fileName: string; title: string; state: 'draft' | 'publishable' | 'missing';
  pendingCount: number | null; requiredCount: number | null; firstPendingField: string | null; error?: { message: string }; published?: unknown };
type Published = WorkshopPublishedVersion;
type StartTarget = Parameters<NonNullable<ComponentProps<typeof WorkshopCardCreateAgent>['onStartTrialPlay']>>[0];
type Props = { libraryService: { listWorks(input: { runtimeId: string }): Promise<Omit<Work, 'runtimeId'>[]> }; runtimeIds: string[];
  createHost: WorkshopCardCreatePort & { listDrafts(input: Record<string, never>): Promise<Draft[]>;
    listPublished?(input: Record<string, never>): Promise<Published[]>;
    readPublished?(input: { workId: string; version: string }): Promise<WorkshopCreatePreview>;
    loadImportedDraft?(input: { importId: string }): Promise<WorkshopCreatePreview>;
    publicationCapabilities?(input: Record<string, never>): Promise<{ canPublishImports: boolean; canStartNew?: boolean }>;
    setAvailability?(input: { workId: string; state: 'listed' | 'delisted' }): Promise<{ listed: boolean }>;
    startPublishedGame?(input: { workId: string; version: string }): Promise<StartTarget> };
  editHostFor: (work: Work) => WorkshopCardEditPort | undefined; onPublished?: () => Promise<void>;
  onStartTrialPlay?: ComponentProps<typeof WorkshopCardCreateAgent>['onStartTrialPlay']; importHost?: WorkshopCardImportPort;
  renderEditor?: (work: Work) => ReactNode; homeRequest?: number;
  initialPage?: 'home' | 'create' | 'select' | 'import' | 'edit'; initialWork?: Work; initialDraftId?: string; onReturnWorkbench?: () => void; onSelectWork?: (work: Work) => void };
const statusLabel = { draft: '草稿', publishable: '可发布', missing: '缺件' };
const workState = (work: Work) => work.missing?.length ? 'missing' : work.draftOnly ? 'draft' : 'publishable';
const missingText = (work: Work) => work.missing?.map(value => typeof value === 'string' ? value : value.message ?? value.label ?? '缺少必需内容').join('；');

export function WorkshopHome({ libraryService, runtimeIds, createHost, editHostFor, onPublished, onStartTrialPlay, importHost, renderEditor, homeRequest, initialPage = 'home', initialWork, initialDraftId, onReturnWorkbench, onSelectWork }: Props) {
  const [works, setWorks] = useState<Work[]>([]), [drafts, setDrafts] = useState<Draft[]>([]), [loading, setLoading] = useState(true);
  const [error, setError] = useState(''), [revision, setRevision] = useState(0), [page, setPage] = useState<'home' | 'create' | 'select' | 'edit' | 'import' | 'publication'>('home');
  const [versions, setVersions] = useState<Published[]>([]), [publication, setPublication] = useState<WorkshopCreatePreview | null>(null);
  const [canPublishImports, setCanPublishImports] = useState(false);
  const [canStartNew, setCanStartNew] = useState(false), [availabilityBusy, setAvailabilityBusy] = useState(''), [availabilityNotice, setAvailabilityNotice] = useState('');
  const availabilityRunning = useRef(false);
  const [draft, setDraft] = useState<Draft | null>(null), [selected, setSelected] = useState<Work | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const versionRead = useRef(0);
  const runtimeKey = runtimeIds.join('\n');
  useEffect(() => { versionRead.current++; setPage(initialPage); if (initialWork) setSelected(initialWork); }, [homeRequest, initialPage, initialWork]);
  useEffect(() => () => { versionRead.current++; }, []);
  useEffect(() => {
    let current = true; setLoading(true); setError('');
    void Promise.all([Promise.all(runtimeKey.split('\n').map(async runtimeId =>
      (await libraryService.listWorks({ runtimeId })).map(work => ({ ...work, runtimeId })))), createHost.listDrafts({}), createHost.listPublished?.({}) ?? Promise.resolve([]),
      createHost.publicationCapabilities?.({}) ?? Promise.resolve({ canPublishImports: false, canStartNew: false })])
      .then(([rows, readDrafts, published, capabilities]) => { if (current) { setWorks(rows.flat()); setDrafts(readDrafts); setVersions(published); setCanPublishImports(capabilities.canPublishImports); setCanStartNew(capabilities.canStartNew === true); } },
        cause => { if (current) setError(`${cause.code ? cause.code + '：' : ''}${cause.message}`); })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [libraryService, createHost, runtimeKey, revision]);
  useEffect(() => { if (page !== 'publication') heading.current?.focus({ preventScroll: true }); }, [page]);
  const publish = async () => { setRevision(value => value + 1); await onPublished?.(); };
  const openPublished = async (row: Published) => {
    const readId = ++versionRead.current;
    setError('');
    try {
      const next = await createHost.readPublished!({ workId: row.workId, version: row.version });
      if (readId !== versionRead.current) return;
      setPublication(next); setPage('publication');
    } catch (cause: any) { if (readId === versionRead.current) setError(cause.message); }
  };
  const readOnly = (work: Work) => versions.some(row => row.workId === work.workId);
  const availabilityAction = async (key: string, action: () => Promise<void>) => {
    if (availabilityRunning.current) return;
    availabilityRunning.current = true; setAvailabilityBusy(key); setError(''); setAvailabilityNotice('');
    try { await action(); } catch (cause: any) { setError(`${cause.code ? cause.code + '：' : ''}${cause.message}`); }
    finally { availabilityRunning.current = false; setAvailabilityBusy(''); }
  };
  const changeAvailability = (row: Published) => void availabilityAction(row.workId, async () => {
    const state = row.listed === false ? 'listed' : 'delisted'; await createHost.setAvailability!({ workId: row.workId, state });
    setVersions(await createHost.listPublished!({})); setRevision(value => value + 1);
    setAvailabilityNotice(state === 'delisted' ? '作品已下架；已有会话与存档可以继续。' : '已重新上架，同一版本可以新开。');
  });
  const editing = selected && editHostFor(selected);
  return <section className="ws-home" data-region="workshop-home" aria-label="工坊任务">
    <header className="ws-home-header"><div><h2 ref={heading} tabIndex={-1}>{page === 'home' ? '草稿与作品版本' : page === 'publication' ? '作品发布与版本' : page === 'import' ? '从别人卡导入改造' : page === 'select' ? '选一张卡来改' : page === 'edit' ? selected?.title : draft ? '继续你的草稿' : '从零建卡'}</h2></div>
      {!onReturnWorkbench && (page === 'home' ? <button type="button" className="mrs-quiet" disabled={loading} onClick={() => setRevision(value => value + 1)}>刷新作品与草稿</button>
        : <button type="button" className="mrs-quiet" onClick={() => { versionRead.current++; setPage('home'); setRevision(value => value + 1); }}>返回工坊首页</button>)}
    </header>
    {page === 'home' && <>
      {!onReturnWorkbench && <nav className="ws-home-actions" aria-label="创作入口">
        <button type="button" className="mrs-primary" onClick={() => { setDraft(null); setPage('create'); }}>从零建卡</button>
        <button type="button" className="mrs-quiet" onClick={() => setPage('select')}>打开一张卡来改</button>
        {importHost ? <button type="button" className="mrs-quiet" onClick={() => setPage('import')}>从别人卡导入改造</button>
          : <div className="ws-home-unsupported"><span>从别人卡导入改造</span><span>待支持</span></div>}
      </nav>}
      <section aria-label="我的作品"><h3>我的作品</h3>
        {loading && <p role="status">正在读取作品目录与草稿…</p>}
        {!loading && !works.length && !error && <p>作品库还没有作品。先从零建卡，补齐后保存。</p>}
        <ul className="ws-home-list">{works.map(work => <li key={work.runtimeId + ':' + work.workId} data-work-id={work.workId} data-work-state={workState(work)}>
          <div><strong>{work.title}</strong><span className="ws-home-state">{statusLabel[workState(work)]}</span>
            <p>{workState(work) === 'missing' ? missingText(work) : work.draftOnly ? '工作草稿' : '已在作品库'}</p></div>
          {readOnly(work) ? <span>已发布 · 修改请新建版本</span> : <button type="button" className="mrs-quiet" disabled={!!work.missing?.length || !editHostFor(work)} onClick={() => { setSelected(work); setPage('edit'); }}>打开来改</button>}
        </li>)}</ul>
      </section>
      {versions.length > 0 && <section aria-label="已发布作品版本"><h3>已发布版本</h3><ul className="ws-home-list">{versions.map(row =>
        <li key={`${row.workId}:${row.version}`} data-publication-work={row.workId} data-publication-version={row.version}>
          <div><strong>{row.title} · {row.version}</strong><WorkshopVersionSummary version={row} /><p>只读 · 旧版保留可回看</p></div>
          <button type="button" className="mrs-quiet" disabled={!createHost.readPublished} onClick={() => void openPublished(row)}>查看 {row.version}</button>
          {createHost.setAvailability && <button type="button" className="mrs-quiet" disabled={!!availabilityBusy} onClick={() => changeAvailability(row)}>
            {row.listed === false ? '重新上架' : '下架作品'}</button>}
          {canStartNew && createHost.startPublishedGame && <button type="button" className="mrs-primary" disabled={!!availabilityBusy || row.listed === false || !onStartTrialPlay}
            onClick={() => void availabilityAction(row.workId, async () => {
              const target = await createHost.startPublishedGame!({ workId: row.workId, version: row.version });
              if (await onStartTrialPlay!(target) !== true) throw new Error('新局已创建，尚未打开；请从已有会话继续。');
              setAvailabilityNotice('已新建独立会话。');
            })}>新开 {row.version} 一局</button>}
        </li>)}</ul></section>}
      <section aria-label="草稿区"><h3>继续草稿</h3>
        {!loading && !drafts.length && !error && <p>保存过的建卡草稿会出现在这里，点开就去补空白。</p>}
        <ul className="ws-home-list">{drafts.map(row => <li key={row.fileName} data-draft-id={row.draftId} data-draft-state={row.state}>
          <div><strong>{row.title}</strong><span className="ws-home-state">{statusLabel[row.state]}</span>
            <p>{row.pendingCount === null ? '待填数无法读取' : `待填 ${row.pendingCount} 处 · 必填 ${row.requiredCount} 处`}</p>
            {row.error && <p>{row.error.message}</p>}<small>草稿位置：{row.fileName}</small></div>
          {row.state !== 'missing' && <button type="button" className="mrs-quiet" onClick={() => { setDraft(row); setPage('create'); }}>{row.published ? '查看已发布稿' : '继续填写'}</button>}
        </li>)}</ul>
      </section>
    </>}
    {error && <p role="alert">{error}</p>}
    {availabilityNotice && <p role="status">{availabilityNotice}</p>}
    {page === 'select' && <><p>这里只打开已授权的卡，不新建副本或改运行系统。</p>
      {loading && <p role="status">正在读取作品目录…</p>}
      <ul className="ws-home-list" aria-label="可选作品">{works.map(work => <li key={work.runtimeId + ':' + work.workId}>
        <div><strong>{work.title}</strong><p>{readOnly(work) ? '已发布；修改请基于旧版新建版本' : work.missing?.length ? missingText(work) : !editHostFor(work) ? '此卡尚未开放工坊读取' : '可以打开来改'}</p></div>
        <button type="button" className="mrs-primary" aria-label={`选择《${work.title}》`} disabled={readOnly(work) || !!work.missing?.length || !editHostFor(work) && !onSelectWork}
          onClick={() => { if (onSelectWork) onSelectWork(work); else { setSelected(work); setPage('edit'); } }}>选择这张卡</button>
      </li>)}</ul></>}
    {page === 'create' && <WorkshopCardCreateAgent key={initialDraftId ?? draft?.draftId ?? 'new'} host={createHost} initialDraftId={initialDraftId ?? draft?.draftId}
      focusPending={!!initialDraftId || !!draft} publicationMode={!!createHost.preparePublication} onPublished={publish} onStartTrialPlay={onStartTrialPlay} />}
    {page === 'edit' && selected && (renderEditor ? renderEditor(selected) : editing && <WorkshopCardEditAgent host={editing} workId={selected.workId} />)}
    {page === 'import' && importHost && <WorkshopCardImportAgent host={importHost} onPreparePublication={canPublishImports && createHost.loadImportedDraft ? async importId => {
      setPublication(await createHost.loadImportedDraft!({ importId })); setPage('publication');
    } : undefined} />}
    {page === 'publication' && publication && <>
      {publication.published && <WorkshopVersionHistory versions={versions.filter(row => row.workId === publication.published!.workId)}
        selectedVersion={publication.card?.version ?? String(publication.groups[0].fields.find(row => row.fieldId === 'version')?.value)}
        onSelect={row => void openPublished(row)} disabled={!createHost.readPublished} />}
      <WorkshopCardCreateAgent key={publication.proposalId} host={createHost} initialView={publication}
        publicationMode focusPending onPublished={publish} onStartTrialPlay={onStartTrialPlay} />
    </>}
  </section>;
}
