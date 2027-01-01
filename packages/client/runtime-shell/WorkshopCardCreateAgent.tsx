import { useEffect, useId, useRef, useState } from 'react';
import { OriginalWorkbenchDiff, OriginalWorkbenchDiffField } from './OriginalWorkbenchDiff.tsx';
import './workshop-card-edit.css';

type Field = { fieldId: string; title: string; value: unknown; before?: unknown; missing: boolean; optional: boolean; editable: boolean; source: string };
type Target = { runtimeId: string; workId: string; sessionId: string; intent: 'resume' };
export type WorkshopCreatePreview = { proposalId: string; card?: { id: string; version: string }; groups: { id: string; title: string; fields: Field[] }[]; pendingCount: number;
  requiredCount: number; canPublish: boolean; validationError?: { message: string } | null; published?: Target | null; base?: { workId: string; version: string } };
type Preview = WorkshopCreatePreview;
export type WorkshopCardCreatePort = { generate(input: { text: string }): Promise<Preview>; fill(input: { proposalId: string; fieldId: string; value: string }): Promise<Preview>;
  saveDraft(input: { proposalId: string }): Promise<{ draftId: string }>; loadDraft(input: { draftId: string }): Promise<Preview>;
  publish(input: { proposalId: string }): Promise<Target>; publicationOutcome(input: { proposalId: string }): Promise<{ state: string; target?: Target }>;
  preparePublication?(input: { proposalId: string }): Promise<Preview>;
  newVersion?(input: { workId: string; version: string }): Promise<Preview> };
const display = (field: Field) => field.missing ? field.optional ? '待补（可后加）' : '待你填' : typeof field.value === 'string' ? field.value : JSON.stringify(field.value);

function FillField({ field, locked, onFill }: { field: Field; locked: boolean; onFill: (value: string) => void }) {
  const [value, setValue] = useState(typeof field.value === 'string' ? field.value : ''), id = useId();
  return <form onSubmit={event => { event.preventDefault(); if (value.trim()) onFill(value); }}>
    <label htmlFor={id}>{field.missing ? '待你填' : '补充'}：{field.title}</label>
    <textarea id={id} rows={2} value={value} disabled={locked} onChange={event => setValue(event.target.value)} />
    <button type="submit" className="mrs-quiet" disabled={locked || !value.trim() || value === field.value}>填写这一处</button>
  </form>;
}
export function WorkshopCardCreateAgent({ host, onPublished, onStartTrialPlay, initialDraftId, focusPending = false, initialView, publicationMode = false }: { host: WorkshopCardCreatePort; onPublished?: () => Promise<void>;
  initialDraftId?: string; focusPending?: boolean; initialView?: Preview; publicationMode?: boolean;
  onStartTrialPlay?: (target: Target & { source: 'cooperative-publication'; title: string }) => Promise<boolean> }) {
  const [text, setText] = useState(''), [view, setView] = useState<Preview | null>(initialView ?? null), [busy, setBusy] = useState(false);
  const [draftId, setDraftId] = useState(''), [target, setTarget] = useState<Target | null>(initialView?.published ?? null), [unknown, setUnknown] = useState(false);
  const [error, setError] = useState(''), [notice, setNotice] = useState(''), running = useRef(false), id = useId();
  const section = useRef<HTMLElement>(null), loadedDraft = useRef<string | null>(null), pendingFocus = useRef(focusPending && !!initialView);
  const prepare = async (next: Preview) => publicationMode && host.preparePublication ? host.preparePublication({ proposalId: next.proposalId }) : next;
  const focusField = (fieldId: string) => {
    const field = [...(section.current?.querySelectorAll<HTMLElement>('[data-create-field]') ?? [])].find(node => node.dataset.createField === fieldId);
    if (!field) return;
    field.scrollIntoView?.({ block: 'center' }); (field.querySelector<HTMLTextAreaElement>('textarea') ?? field).focus({ preventScroll: true });
  };
  useEffect(() => {
    if (!initialDraftId || loadedDraft.current === initialDraftId) return;
    let current = true; running.current = true; setBusy(true); setError('');
    void host.loadDraft({ draftId: initialDraftId }).then(prepare).then(next => {
      if (!current) return; loadedDraft.current = initialDraftId; pendingFocus.current = focusPending;
      setDraftId(initialDraftId); setView(next); setTarget(next.published ?? null);
    }, cause => { if (current) setError(`${cause.code ? cause.code + '：' : ''}${cause.message}`); })
      .finally(() => { if (current) { running.current = false; setBusy(false); } });
    return () => { current = false; };
  }, [host, initialDraftId, focusPending]);
  useEffect(() => {
    if (!view || !pendingFocus.current) return;
    const pending = view.groups.flatMap(group => group.fields).filter(field => field.missing);
    const first = pending.find(field => !field.optional) ?? pending[0];
    if (!first) return; pendingFocus.current = false;
    focusField(first.fieldId);
  }, [view]);
  const locked = busy || unknown || !!target;
  const run = async (action: () => Promise<void>) => {
    if (running.current) return; running.current = true; setBusy(true); setError(''); setNotice('');
    try { await action(); } catch (cause: any) { if (cause.unknown) setUnknown(true); setError(`${cause.code ? cause.code + '：' : ''}${cause.message}`); }
    finally { running.current = false; setBusy(false); }
  };
  const accept = async (next: Target) => {
    setTarget(next); setUnknown(false); setNotice('作品已保存，可以开始游玩。');
    try { await onPublished?.(); } catch { setNotice('作品已保存，作品库刷新未完成；请刷新目录后再开局。'); }
  };
  const version = view?.groups[0].fields.find(field => field.fieldId === 'version')?.value;
  const workId = view?.groups[0].fields.find(field => field.fieldId === 'id')?.value;
  const missing = view?.groups.flatMap(group => group.fields).filter(field => field.missing && !field.optional) ?? [];
  return <section ref={section} className="ws-card-agent" data-region="workshop-card-create" aria-label="从零建卡对话" aria-busy={busy}>
    <header className="ws-card-agent-head"><h3>{publicationMode ? target ? '已发布版本' : '发布前补齐' : '从想法开始'}</h3><span>{publicationMode && version ? `${version} · ` : ''}八组骨架 · Mock</span></header>
    {!(publicationMode && initialView) && <form onSubmit={event => { event.preventDefault(); if (!text.trim() || locked) return; void run(async () => {
      setView(await prepare(await host.generate({ text }))); setTarget(null); setDraftId('');
    }); }}>
      <label htmlFor={id}>想做什么故事</label><textarea id={id} rows={5} value={text} disabled={locked}
        placeholder="我想做一个……题材、主角是……的故事。已有的人物、目标、开场和文风也可以一起说。" onChange={event => setText(event.target.value)} />
      <button type="submit" className="mrs-primary" disabled={locked || !text.trim()}>生成八组骨架</button>
    </form>}
    {view && <>
      <p role="status" data-pending-count={view.pendingCount}>待填 {view.pendingCount} 处 · 必填 {view.requiredCount} 处</p>
      {!view.canPublish && <p>必填补齐后才能保存为作品、开始游玩；现在可以保存草稿。</p>}
      {missing.length > 0 && <section aria-label="发布前还缺的必填"><h4>还差这些必填 · {missing.length} 处</h4>
        <ul>{missing.map(field => <li key={field.fieldId}><button type="button" className="mrs-quiet" data-publication-missing={field.fieldId}
          onClick={() => focusField(field.fieldId)}>{field.title} · {field.fieldId}</button></li>)}</ul></section>}
      {target && <p data-published-version={String(version)}>{String(version)} 已发布，内容只读；要修改请基于这版新建版本。</p>}
      {view.base && <p>基于 {view.base.version} 新建，旧版保留。</p>}
      {view.validationError && <p role="alert">{view.validationError.message}</p>}
      {view.groups.map(group => <article key={group.id} data-skeleton-group={group.id}>
        <OriginalWorkbenchDiff summary={group.title}>
          {group.fields.map(field => <div key={field.fieldId} data-create-field={field.fieldId} tabIndex={-1}>
            <OriginalWorkbenchDiffField fieldId={field.fieldId} label={`${field.title} · ${field.fieldId}`} before={field.before == null ? '未填写' : typeof field.before === 'string' ? field.before : JSON.stringify(field.before)} after={display(field)} />
            <p data-field-source={field.fieldId}>{field.source}</p>
            {field.editable && <FillField key={view.proposalId + field.fieldId + String(field.value)} field={field} locked={locked}
              onFill={value => void run(async () => setView(await host.fill({ proposalId: view.proposalId, fieldId: field.fieldId, value })))} />}
          </div>)}
        </OriginalWorkbenchDiff>
      </article>)}
      <div className="ws-diff-actions">
        <button type="button" className="mrs-quiet" disabled={locked} onClick={() => void run(async () => {
          const saved = await host.saveDraft({ proposalId: view.proposalId }); setDraftId(saved.draftId); setNotice('草稿已保存，未发布、未创建游戏。');
        })}>保存为草稿</button>
        <button type="button" className="mrs-primary" disabled={locked || !view.canPublish}
          onClick={() => void run(async () => accept(await host.publish({ proposalId: view.proposalId })))}>{publicationMode ? `发布 ${String(version)}` : '保存为作品'}</button>
      </div>
      {unknown && <button type="button" className="mrs-primary" disabled={busy} onClick={() => void run(async () => {
        const result = await host.publicationOutcome({ proposalId: view.proposalId });
        if (result.state === 'published' && result.target) await accept(result.target);
        else setNotice('这次保存结果仍未确认，请保留骨架，不重复发布。');
      })}>核对此次保存</button>}
    </>}
    <form onSubmit={event => { event.preventDefault(); if (locked || !draftId.trim()) return; void run(async () => {
      const next = await prepare(await host.loadDraft({ draftId })); setView(next); setTarget(next.published ?? null); setNotice(next.published ? '这份稿已发布，内容只读。' : '草稿已打开，可继续填写。');
    }); }}>
      <label htmlFor={`${id}-draft`}>已保存的草稿 ID</label><input id={`${id}-draft`} className="form-input" value={draftId} disabled={locked} onChange={event => setDraftId(event.target.value)} />
      <button type="submit" className="mrs-quiet" disabled={locked || !draftId.trim()}>继续已保存草稿</button>
    </form>
    {publicationMode && target && host.newVersion && <button type="button" className="mrs-primary" disabled={busy}
      onClick={() => void run(async () => {
        const next = await host.newVersion!({ workId: String(workId), version: String(version) });
        setView(next); setTarget(null); setDraftId(''); setNotice('新版本草稿已建立，旧版未改变。');
      })}>基于 {String(version)} 新建版本</button>}
    {target && <button type="button" className="mrs-primary" disabled={busy || !onStartTrialPlay}
      onClick={() => void run(async () => {
        const titleField = view!.groups[0].fields.find(field => field.fieldId === 'title');
        if (await onStartTrialPlay!({ ...target, source: 'cooperative-publication', title: String(titleField!.value) }) !== true)
          throw new Error('作品已保存，尚未打开；请再次打开同一作品。');
        setNotice('已打开新作品的开场。');
      })}>开始游玩</button>}
    {error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
  </section>;
}
