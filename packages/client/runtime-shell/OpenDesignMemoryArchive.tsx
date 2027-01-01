import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import type { MemoryPanelScope } from './MemoryTransparencyPanel.tsx';
import { memorySourceTarget, memorySourceRound } from './memory-source-navigation.mjs';
import { memoryHighlightParts } from './memory-search-highlights.mjs';
import { matchesMemoryCategory } from './memory-category.mjs';

const categories = [
  ['entity_registry', '人／地／物档案'], ['relationship_impression', '关系与印象'],
  ['story_diary', '剧情日记'], ['player_note', '手写笔记'],
] as const;
const groups = [['people', '人物'], ['places', '地点'], ['events', '事件'], ['relationships', '关系'], ['diary', '日记']] as const;
type Group = typeof groups[number][0] | 'other';
type Match = { field: string; start: number; end: number };
type Entry = { id: string; kind: string; title: string; text: string; originalText: string; sourceId: string; sourceMessageId?: string;
  time: string | number | null; cycle: number | null; cycleId?: number | string; knownBy: string[]; pinned: boolean; status: string; origin: string;
  summary?: string; contextRole?: string; revision?: number; imported?: boolean;
  searchHit?: { query: string; matches: Match[]; snippet: { text: string; matches: Match[] } };
  crossLife?: { sourceCycle: number; currentCycle: number };
  presentationArchive?: { id: string; members: Entry[] };
  contentSource?: 'ai' | 'player' | 'player-over-ai'; aiText?: string; aiRevision?: number; baseRevision?: number | null };
type Options = { view?: string; actorId?: string; cycle?: number | 'all'; includeSuppressed?: boolean; kind?: string; query?: string; offset?: number; presentation?: boolean };
type Page = { scope: MemoryPanelScope; view: string; actorId: string | null; cycle: number | null; canDebug: boolean;
  actors: { id: string; name: string }[]; items: Entry[]; total: number; hasMore: boolean; crossLifeEnabled?: boolean;
  presentation?: { displayEntries: number; originalEntries: number; contentBytes: number; archives: { id: string; count: number }[] } };
export type MemoryArchiveBinding = { service: {
  list: (options?: Options) => Page | Promise<Page>;
  create: (input: { kind: string; title: string; text: string }, options?: Options) => unknown;
  update: (id: string, patch: { title?: string; text?: string; pinned?: boolean; status?: 'deleted' }, options?: Options) => unknown;
  suppress: (id: string, options?: Options) => unknown;
  restore: (id: string, options?: Options) => unknown;
  archiveDiaries?: (input: { cycle: number; beforeTime?: number | string }) => unknown;
  undoDiaryArchive?: (id: string) => unknown;
  exportMemories?: () => unknown | Promise<unknown>;
  importMemories?: (payload: unknown) => { imported: number; skipped: number } | Promise<{ imported: number; skipped: number }>;
}; scope: MemoryPanelScope; bindingKey: string; bindingId?: string; capabilities?: { presentation?: boolean } };

const scopeFields = ['workspaceId', 'runtimeId', 'workId', 'sessionId', 'branchId'] as const;
const groupOf = (entry: Entry): Group => entry.kind === 'entity_registry'
  ? entry.contextRole === 'actor' ? 'people' : entry.contextRole === 'location' ? 'places' : 'other'
  : entry.kind === 'relationship_impression' ? 'relationships'
  : entry.presentationArchive || entry.kind === 'player_note' || entry.kind === 'story_diary' && entry.origin === 'player' ? 'diary' : 'events';
const kindLabel = (kind: string) => categories.find(([id]) => id === kind)?.[1] ?? kind;
const highlighted = (text: string, matches: Match[] = [], field = 'text') => memoryHighlightParts(text, matches, field)
  .map((part: { text: string; hit: boolean }, index: number) => part.hit ? <mark data-memory-hit key={index}>{part.text}</mark> : part.text);
const cycleOf = (entry: Entry) => typeof entry.cycleId === 'number' ? entry.cycleId : entry.cycle;
const summaryOf = (entry: Entry) => (entry.summary ?? entry.text.split(/[\r\n。！？!?]/u)[0] ?? entry.text).replace(/\s+/gu, ' ').trim();
const aiSourceUpdated = (entry: Entry) => entry.contentSource === 'player-over-ai' && typeof entry.baseRevision === 'number'
  && typeof entry.aiRevision === 'number' && entry.aiRevision > entry.baseRevision;
const contentSourceLabel = (entry: Entry) => entry.imported ? '玩家导入' : entry.contentSource === 'player-over-ai'
  ? aiSourceUpdated(entry) ? '玩家编辑 · AI 来源已更新' : '玩家编辑'
  : entry.contentSource === 'player' ? entry.baseRevision !== undefined ? '玩家编辑' : '玩家手写'
  : entry.contentSource === 'ai' ? 'AI 登记' : entry.origin === 'player' ? '玩家手写' : 'AI 登记';

export function OpenDesignMemoryArchive({ binding, title, play, onSource, category = 'all', recallSources }: { binding: MemoryArchiveBinding; title: string; play?: any;
  onSource?: (entry: Entry, scope: MemoryPanelScope) => void; category?: string; recallSources?: () => Promise<string[]> }) {
  const [page, setPage] = useState<Page | null>(null);
  const [recallIds, setRecallIds] = useState<Set<string> | null>(null);
  const [query, setQuery] = useState('');
  const [view, setView] = useState('player');
  const [actorId, setActorId] = useState('');
  const [suppressed, setSuppressed] = useState(false);
  const [generation, setGeneration] = useState<number | 'all' | 'current'>('current');
  const [currentCycle, setCurrentCycle] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [needsRead, setNeedsRead] = useState(false);
  const [editor, setEditor] = useState<{ id?: string; kind: string; title: string; text: string } | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [organizer, setOrganizer] = useState<{ cycle: number; beforeTime: string } | null>(null);
  const [importFile, setImportFile] = useState<{ name: string; payload: unknown } | null>(null);
  const fileInput = useRef<HTMLInputElement | null>(null);
  const epoch = useRef(0), pending = useRef<object | null>(null);
  const hasPerspective = ['cooperative-rp-runtime', 'social-chat-runtime', 'agent-tavern'].includes(binding.scope.runtimeId);
  const explicitPerspective = hasPerspective && (view !== 'player' || binding.scope.runtimeId === 'cooperative-rp-runtime');
  const canOrganize = binding.capabilities?.presentation === true;
  const options: Options = { ...(explicitPerspective ? { view, ...(view === 'actor' ? { actorId } : {}) } : {}),
    ...(hasPerspective && view === 'player' && generation !== 'current' ? { cycle: generation } : {}),
    query, includeSuppressed: suppressed };
  const mutationView: Options = explicitPerspective ? { view, ...(view === 'actor' ? { actorId } : {}) } : {};
  const readPage = async (selection: Options, current: () => boolean, append = false) => {
    selection = { ...selection, ...(canOrganize ? { presentation: true } : {}) };
    const currentGeneration = hasPerspective && (selection.view ?? 'player') === 'player' && selection.cycle === undefined;
    const requested = { ...selection, ...(currentGeneration && currentCycle !== null ? { cycle: currentCycle } : {}) };
    let result = await binding.service.list(requested);
    if (!scopeFields.every(field => result.scope?.[field] === binding.scope[field])) throw new Error('记忆结果不属于当前会话，请重新打开记忆页。');
    if (!current()) return;
    const restart = append && currentGeneration && currentCycle !== null && result.cycle !== currentCycle;
    if (currentGeneration && Number.isSafeInteger(result.cycle) && requested.cycle !== result.cycle &&
      (result.crossLifeEnabled || requested.cycle !== undefined)) {
      result = await binding.service.list({ ...selection, ...(restart ? { offset: 0 } : {}), cycle: result.cycle });
      if (!scopeFields.every(field => result.scope?.[field] === binding.scope[field])) throw new Error('记忆结果不属于当前会话，请重新打开记忆页。');
    }
    if (current()) {
      if (hasPerspective && (selection.view ?? 'player') === 'player') setCurrentCycle(result.cycle);
      setPage(previous => append && !restart && previous ? { ...result, items: [...previous.items, ...result.items] } : result);
      setNeedsRead(false);
    }
  };
  const run = async (operation: (current: () => boolean) => unknown | Promise<unknown>) => {
    if (pending.current) return;
    const token = {}, generation = epoch.current;
    pending.current = token; setBusy(true); setError(''); setNotice('');
    const current = () => pending.current === token && epoch.current === generation;
    try { await operation(current); }
    catch (failure: any) { if (current()) { setError(failure?.message ?? String(failure)); setNeedsRead(true); } }
    finally { if (current()) { pending.current = null; setBusy(false); } }
  };
  useEffect(() => {
    epoch.current++; pending.current = null;
    setPage(null); setEditor(null); setDeleteId(null); setOrganizer(null); setImportFile(null); setRecallIds(null); setView('player'); setActorId(''); setQuery(''); setSuppressed(false); setGeneration('current'); setCurrentCycle(null); setNeedsRead(false);
    void run(current => readPage(binding.scope.runtimeId === 'cooperative-rp-runtime' ? { view: 'player' } : {}, current));
    return () => { epoch.current++; pending.current = null; };
  }, [binding.service, binding.bindingKey, binding.bindingId, binding.scope.workspaceId, binding.scope.runtimeId,
    binding.scope.workId, binding.scope.sessionId, binding.scope.branchId, canOrganize]);

  const select = (selection: Partial<Options>) => {
    if (pending.current) return;
    setEditor(null); setDeleteId(null); setOrganizer(null); setImportFile(null); setPage(null);
    if (selection.view !== undefined) { setView(selection.view); setActorId(selection.actorId ?? ''); }
    if (selection.actorId !== undefined) setActorId(selection.actorId);
    if (selection.includeSuppressed !== undefined) setSuppressed(selection.includeSuppressed);
    const next = { ...options, ...selection };
    if (selection.view !== undefined) { setGeneration('current'); delete next.cycle; }
    void run(current => readPage(next, current));
  };
  const selectGeneration = (value: string) => {
    if (pending.current) return;
    const next = value === 'current' || value === 'all' ? value : Number(value);
    setGeneration(next); setEditor(null); setDeleteId(null); setOrganizer(null); setPage(null);
    const { cycle, ...rest } = options;
    void run(current => readPage({ ...rest, ...(next === 'current' ? {} : { cycle: next }) }, current));
  };
  const save = (event: FormEvent) => {
    event.preventDefault();
    if (!editor || needsRead) return;
    void run(async current => {
      const selection = editor.id ? options : { ...options, query: '' };
      if (editor.id) await binding.service.update(editor.id, { title: editor.title, text: editor.text }, mutationView);
      else await binding.service.create({ kind: editor.kind, title: editor.title, text: editor.text }, mutationView);
      if (!current()) return;
      // 写回执已收到后关闭表单；回读失败只能重读，不把新增再次提交成重复条目。
      if (!editor.id) setQuery('');
      setEditor(null); setNotice('保存回执已收到，正在读取当前内容…');
      await readPage(selection, current);
      if (current()) setNotice('记忆已保存。');
    });
  };
  const mutate = (entry: Entry, action: 'pin' | 'suppress' | 'restore') => void run(async current => {
    if (action === 'pin') await binding.service.update(entry.id, { pinned: !entry.pinned }, mutationView);
    else await binding.service[action](entry.id, mutationView);
    if (!current()) return;
    await readPage(options, current);
    if (current()) setNotice(action === 'pin' ? entry.pinned ? '已取消置顶。' : '已置顶，优先供给模型。'
      : action === 'suppress' ? '已屏蔽，不再供给模型；原文保留在屏蔽历史中。' : '记忆已恢复。');
  });
  const deleteEntry = (entry: Entry) => void run(async current => {
    await binding.service.update(entry.id, { status: 'deleted' }, mutationView);
    if (!current()) return;
    setDeleteId(null); setEditor(null);
    await readPage(options, current);
    if (current()) setNotice('前世记忆已删除，当前和后续世不再供给；来源原文保留。');
  });
  const archiveDiaries = (event: FormEvent) => {
    event.preventDefault();
    if (!organizer || needsRead || !binding.service.archiveDiaries) return;
    void run(async current => {
      const time = organizer.beforeTime.trim();
      await binding.service.archiveDiaries({ cycle: organizer.cycle,
        ...(time ? { beforeTime: Number.isFinite(Number(time)) ? Number(time) : time } : {}) });
      if (!current()) return;
      setOrganizer(null); setQuery(''); setGeneration(organizer.cycle);
      setNotice('合并回执已收到，正在读取回顾摘要…');
      await readPage({ ...options, query: '', cycle: organizer.cycle }, current);
      if (current()) setNotice('日记已合并展示；原文与模型供给保持不变。');
    });
  };
  const undoArchive = (id: string) => void run(async current => {
    await binding.service.undoDiaryArchive?.(id);
    if (!current()) return;
    setNotice('撤销回执已收到，正在读取原日记…');
    await readPage(options, current);
    if (current()) setNotice('已撤销归档，恢复逐篇展示。');
  });
  const exportMemories = () => void run(async current => {
    const payload = await binding.service.exportMemories?.();
    if (!current()) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2) + '\n'], { type: 'application/json' }));
    const link = document.createElement('a'); link.href = url; link.download = 'rph-memory.json';
    document.body.appendChild(link);
    try { link.click(); setNotice('已发起记忆 JSON 下载。'); }
    finally { link.remove(); setTimeout(() => URL.revokeObjectURL(url), 0); }
  });
  const chooseImport = (file: File | undefined) => {
    if (!file) return;
    void run(async current => {
      const payload = JSON.parse(await file.text());
      if (current()) { setEditor(null); setOrganizer(null); setImportFile({ name: file.name, payload }); }
    });
  };
  const importMemories = () => void run(async current => {
    if (!importFile || !binding.service.importMemories) return;
    const receipt = await binding.service.importMemories(importFile.payload);
    if (!current()) return;
    setImportFile(null); setQuery('');
    setNotice(`导入回执已收到：新增 ${receipt.imported} 条，跳过 ${receipt.skipped} 条；正在读取…`);
    await readPage({ ...options, query: '' }, current);
    if (current()) setNotice(`导入完成：新增 ${receipt.imported} 条，同 ID 跳过 ${receipt.skipped} 条。`);
  });
  const locked = busy || needsRead;
  const editForm = <form className="od-archive-editor" onSubmit={save}>
    {!editor?.id && <label>分类<select value={editor?.kind} disabled={busy} onChange={event => setEditor(current => current && { ...current, kind: event.target.value })}>
      {categories.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
    </select></label>}
    <label>标题<input required value={editor?.title ?? ''} disabled={busy} onChange={event => setEditor(current => current && { ...current, title: event.target.value })} /></label>
    <label>内容<textarea required rows={5} value={editor?.text ?? ''} disabled={busy} onChange={event => setEditor(current => current && { ...current, text: event.target.value })} /></label>
    <p className="od-mem-hint">仅修改记忆与叙事，不改变金钱、物品或生死状态。</p>
    <div className="od-archive-actions"><button type="submit" className="mrs-primary" disabled={locked}>保存</button>
      <button type="button" disabled={busy} onClick={() => setEditor(null)}>取消</button></div>
  </form>;
  const toggleRecall = () => {
    if (recallIds) { setRecallIds(null); return; }
    if (!recallSources) return;
    void run(async current => { const ids = await recallSources(); if (current()) setRecallIds(new Set(ids)); });
  };
  const visible = page?.items.filter(entry => matchesMemoryCategory(entry, category) && (!recallIds || recallIds.has(entry.sourceId))) ?? [];
  const pinned = visible.filter(entry => entry.pinned && entry.status === 'normal');
  const rest = visible.filter(entry => !entry.pinned || entry.status !== 'normal');
  const previousLife = (entry: Entry) => hasPerspective && view === 'player' && cycleOf(entry) !== null && cycleOf(entry)! < (currentCycle ?? 0);
  const readOnly = (entry: Entry) => previousLife(entry) && !entry.crossLife;
  const card = (entry: Entry) => entry.presentationArchive ? <article className="memory-card" key={entry.id}
    data-archive-id={entry.id} data-memory-cycle={cycleOf(entry)} data-memory-diary-archive>
    <h3>{entry.title} {previousLife(entry) && <span data-memory-crosslife>前世</span>}</h3>
    <p>{entry.summary}</p><p className="memory-source-text">{entry.text}</p>
    <details className="od-archive-source"><summary>展开 {entry.presentationArchive.members.length} 篇原文</summary>
      <div className="od-archive-source-body">{entry.presentationArchive.members.map(member => <details key={member.id} data-memory-diary-original={member.id}>
        <summary>{member.title} · 第 {cycleOf(member)} 世 · {memorySourceRound(member, binding.scope, play) === null ? '轮次未记录' : `第 ${memorySourceRound(member, binding.scope, play)} 轮`}</summary>
        <p className="memory-source-text">{member.text}</p><h4>原文片段</h4><blockquote>{member.originalText}</blockquote>
        <p>来源：{member.sourceId}{member.sourceMessageId && <> · 消息：{member.sourceMessageId}</>}</p>
        {onSource && memorySourceTarget(member, binding.scope, play) && <button type="button" disabled={busy} onClick={() => onSource(member, binding.scope)}>返回来源楼层</button>}
      </details>)}</div>
    </details>
    {canOrganize && view === 'player' && typeof binding.service.undoDiaryArchive === 'function' && <div className="od-archive-actions"><button type="button" disabled={locked} onClick={() => undoArchive(entry.presentationArchive!.id)}>撤销归档</button></div>}
  </article> : <article className="memory-card" key={entry.id} data-archive-id={entry.id} data-status={entry.status}
    data-memory-cycle={cycleOf(entry)}
    data-pinned={entry.pinned} data-memory-group={groupOf(entry)}>
    <details className="od-archive-source">
      <summary aria-label={`${entry.title}：原文出处`}>
        <span className="od-archive-card-heading"><strong>{highlighted(entry.title, entry.searchHit?.matches, 'title')}</strong><span className="od-archive-badges">
          {(entry.crossLife || previousLife(entry)) && <span data-memory-crosslife>前世</span>}
          {entry.pinned && <span>置顶 · 高优先</span>}{entry.status === 'suppressed' && <span>已屏蔽</span>}{entry.status === 'deleted' && <span>已删除</span>}</span></span>
        <span className="od-archive-summary">{entry.searchHit ? highlighted(entry.searchHit.snippet.text, entry.searchHit.snippet.matches) : summaryOf(entry)}</span>
        <span className="memory-meta-row"><span>{cycleOf(entry) !== null && <>第 {cycleOf(entry)} 世 · </>}{entry.time !== null ? String(entry.time) : '时间未记录'}</span>
          <span data-memory-source-round>{memorySourceRound(entry, binding.scope, play) === null ? '轮次未记录' : `第 ${memorySourceRound(entry, binding.scope, play)} 轮`}</span>
          <span data-memory-content-source={entry.contentSource ?? entry.origin}>{contentSourceLabel(entry)}</span><span className="od-archive-expand"><span className="od-archive-open-label">原文出处</span><span className="od-archive-close-label">收起原文</span></span></span>
      </summary>
      <div className="od-archive-source-body"><h4>记忆全文</h4><p className="memory-source-text">{highlighted(entry.text, entry.searchHit?.matches)}</p>
        {entry.crossLife && <p data-memory-crosslife-source>来源：第 {entry.crossLife.sourceCycle} 世 · 当前：第 {entry.crossLife.currentCycle} 世。前世线索不代表本世现状。</p>}
        {readOnly(entry) && <p>历史回看 · 只读；未授权供给本世模型。</p>}
        {entry.contentSource === 'player-over-ai' && typeof entry.aiText === 'string' && <>
          <h4>{aiSourceUpdated(entry) ? '更新后的 AI 登记' : 'AI 登记版本'}{entry.aiRevision !== undefined && <> · 修订 {entry.aiRevision}</>}</h4>
          <blockquote data-memory-ai-text>{entry.aiText}</blockquote>
          {typeof entry.baseRevision === 'number' && <p>玩家编辑基于 AI 修订 {entry.baseRevision}。</p>}
        </>}
        <h4>原文片段</h4><blockquote data-memory-original-text>{entry.originalText}</blockquote>
        <p>原始分类：{kindLabel(entry.kind)}</p>
        <p>来源：{entry.sourceId}{entry.sourceMessageId && <> · 消息：{entry.sourceMessageId}</>}{entry.revision !== undefined && <> · 修订 {entry.revision}</>}</p>
        {view !== 'player' && entry.knownBy.length > 0 && <p>知情：{entry.knownBy.join('、')}</p>}
        {onSource && memorySourceTarget(entry, binding.scope, play) && <button type="button" disabled={busy} onClick={() => onSource(entry, binding.scope)}>返回来源楼层</button>}
        {entry.status !== 'deleted' && !readOnly(entry) && <div className="od-archive-actions">
          {typeof binding.service.update === 'function' && <><button type="button" disabled={locked} onClick={() => { setDeleteId(null); setEditor({ id: entry.id, kind: entry.kind, title: entry.title, text: entry.text }); }}>编辑</button>
            <button type="button" aria-pressed={entry.pinned} disabled={locked} onClick={() => mutate(entry, 'pin')}>{entry.pinned ? '取消置顶' : '置顶'}</button></>}
          {typeof binding.service[entry.status === 'suppressed' ? 'restore' : 'suppress'] === 'function' && <button type="button" disabled={locked} onClick={() => mutate(entry, entry.status === 'suppressed' ? 'restore' : 'suppress')}>{entry.status === 'suppressed' ? '恢复' : '屏蔽'}</button>}
          {entry.crossLife && typeof binding.service.update === 'function' && <button type="button" disabled={locked} onClick={() => { setEditor(null); setDeleteId(entry.id); }}>删除</button>}
        </div>}
      </div>
    </details>
    {editor?.id === entry.id && editForm}
    {deleteId === entry.id && <div className="od-archive-actions" role="group" aria-label={`删除前世记忆：${entry.title}`}>
      <p>删除后当前和后续世不再供给这条记忆；来源原文保留，不能从此页恢复。</p>
      <button type="button" disabled={locked} onClick={() => deleteEntry(entry)}>删除前世记忆</button>
      <button type="button" disabled={busy} onClick={() => setDeleteId(null)}>取消</button></div>}
  </article>;
  const section = (id: Group, label: string) => {
    const items = rest.filter(entry => groupOf(entry) === id);
    if (id === 'other' && !items.length) return null;
    return <section className="od-archive-group" key={id} aria-label={label} data-memory-section={id}>
      <h3>{label}<span>{visible.filter(entry => groupOf(entry) === id).length}</span></h3>
      {items.map(card)}{!items.length && <p className="od-mem-hint">{pinned.some(entry => groupOf(entry) === id) ? '本类记录已显示在上方置顶区。' : page?.hasMore ? '当前已读条目中没有这一类，可继续读取。' : '暂无记录'}</p>}
    </section>;
  };
  return <section className="multi-runtime-shell od-memory" aria-label="统一记忆与档案" aria-busy={busy}>
    <div className="od-memory-body">
      <div className="od-archive-heading"><div><h2>记忆与档案</h2><p className="od-memory-scope">{title}{page?.cycle && <> · 第 {page.cycle} 世</>}</p></div>
        <div className="od-archive-filters">
          {recallSources && <button type="button" className="od-archive-recall-chip" aria-pressed={Boolean(recallIds)} disabled={busy} onClick={toggleRecall}>仅看本轮召回</button>}
          {hasPerspective && view === 'player' && ((currentCycle ?? 1) > 1 || page?.crossLifeEnabled) && <label className="od-archive-actor">分世<select aria-label="世代" value={String(generation)} disabled={busy || !page}
            onChange={event => selectGeneration(event.target.value)}>
            <option value="current">{currentCycle ? `第 ${currentCycle} 世（当前）` : '当前世'}</option>
            {Array.from({ length: Math.max(0, (currentCycle ?? 1) - 1) }, (_, i) => <option key={i + 1} value={i + 1}>第 {i + 1} 世</option>)}
            <option value="all">全部</option>
          </select></label>}
          {hasPerspective && (page?.canDebug || view !== 'player') && <label className="od-archive-perspective"><input type="checkbox" role="switch" aria-label="上帝视角"
            checked={view !== 'player'} disabled={busy} onChange={event => select({ view: event.target.checked ? 'debug' : 'player', actorId: '' })} />
            {view === 'player' ? '玩家视角' : '上帝视角'}</label>}
        </div>
      </div>
      {hasPerspective && <p className="od-mem-hint">{view === 'player' ? generation !== 'current' ? '玩家视角：回看你已知的记录；模型供给仍按作品授权。' : '玩家视角：只显示你在本世已知的内容。' : '调试视角会显示未公开剧情。选择一位人物，查看或修正其记忆。'}</p>}
      {hasPerspective && view !== 'player' && page && <label className="od-archive-actor">知情人物<select aria-label="知情人物" disabled={busy} value={view === 'actor' ? actorId : ''}
        onChange={event => select({ view: event.target.value ? 'actor' : 'debug', actorId: event.target.value })}>
        <option value="">全部人物（上帝视角）</option>{page.actors.map(actor => <option key={actor.id} value={actor.id}>{actor.name}</option>)}
      </select></label>}
      <div className="od-archive-toolbar">
        <form className="od-archive-search" onSubmit={event => { event.preventDefault(); void run(current => readPage(options, current)); }}>
          <input type="search" aria-label="查找记忆与档案" placeholder="关键词、人物名或地点" value={query} disabled={busy} onChange={event => setQuery(event.target.value)} />
          <button type="submit" disabled={busy}>查找</button>
          {query && <button type="button" disabled={busy} onClick={() => { setQuery(''); void run(current => readPage({ ...options, query: '' }, current)); }}>清除</button>}
        </form>
        {typeof binding.service.create === 'function' && <button type="button" className="mrs-primary" disabled={locked} onClick={() => { setOrganizer(null); setEditor({ kind: ['entity_registry', 'relationship_impression', 'story_diary'].includes(category) ? category : 'player_note', title: '', text: '' }); }}>{category === 'player_note' || category === 'all' ? '写笔记' : '新增一条'}</button>}
        {canOrganize && view === 'player' && page?.cycle && typeof binding.service.archiveDiaries === 'function' && <button type="button" disabled={locked} onClick={() => { setEditor(null); setDeleteId(null); setOrganizer({ cycle: typeof generation === 'number' ? generation : page!.cycle!, beforeTime: '' }); }}>归档早期日记</button>}
        {view === 'player' && typeof binding.service.exportMemories === 'function' && <button type="button" disabled={locked} onClick={exportMemories}>导出记忆 JSON</button>}
        {view === 'player' && typeof binding.service.importMemories === 'function' && <>
          <button type="button" disabled={locked} onClick={() => fileInput.current?.click()}>导入记忆 JSON</button>
          <input ref={fileInput} type="file" accept="application/json,.json" aria-label="选择记忆 JSON 文件" hidden disabled={locked}
            onChange={event => { chooseImport(event.target.files?.[0]); event.target.value = ''; }} />
        </>}
        <button type="button" disabled={busy} onClick={() => void run(current => readPage(options, current))}>刷新记忆</button>
        <label className="od-archive-suppressed"><input type="checkbox" checked={suppressed} disabled={busy}
          onChange={event => select({ includeSuppressed: event.target.checked })} />{page?.crossLifeEnabled ? '显示已屏蔽／已删除' : '显示已屏蔽'}</label>
      </div>
      {error && <div className="od-archive-error" role="alert"><p>{error}</p><button type="button" disabled={busy} onClick={() => void run(current => readPage(options, current))}>重新读取</button></div>}
      {canOrganize && organizer && <form className="od-archive-editor" aria-label="归档早期日记" onSubmit={archiveDiaries}>
        <label>归档世次<select aria-label="归档世次" value={organizer.cycle} disabled={busy} onChange={event => setOrganizer({ ...organizer, cycle: Number(event.target.value) })}>
          {Array.from({ length: currentCycle ?? page?.cycle ?? 1 }, (_, i) => <option key={i + 1} value={i + 1}>第 {i + 1} 世</option>)}
        </select></label>
        <label>早于时间（可留空）<input aria-label="早于时间" placeholder="记录的数值时间或 ISO 日期" value={organizer.beforeTime} disabled={busy} onChange={event => setOrganizer({ ...organizer, beforeTime: event.target.value })} /></label>
        <p className="od-mem-hint">只合并所选世次的日记与手写笔记。原文逐篇保留，可撤销；档案、事实与模型供给不变。</p>
        <div className="od-archive-actions"><button type="submit" disabled={locked}>合并展示</button><button type="button" disabled={busy} onClick={() => setOrganizer(null)}>取消</button></div>
      </form>}
      {importFile && <div className="od-archive-editor" role="group" aria-label="确认导入记忆">
        <p>文件：{importFile.name}</p><p>导入到当前作品与玩家；同 ID 跳过，不覆盖编辑、屏蔽或删除状态。</p>
        <div className="od-archive-actions"><button type="button" disabled={locked} onClick={importMemories}>确认导入</button>
          <button type="button" disabled={busy} onClick={() => setImportFile(null)}>取消导入</button></div>
      </div>}
      {editor && !editor.id && <div className="memory-card">{editForm}</div>}
      {busy && <p role="status">正在保存或读取记忆…</p>}
      {notice && <p className="od-mem-hint" role="status">{notice}</p>}
      {page && <p className="od-mem-hint" role="status" data-memory-size>{page.presentation ? <>展示 {page.presentation.displayEntries} 条 / 原记录 {page.presentation.originalEntries} 条 / 正文 {(page.presentation.contentBytes / 1024).toFixed(2)} KiB（UTF-8）</> : <>共 {page.total} 条</>}{page.hasMore && <> · 已读取 {page.items.length} 条</>}</p>}
      {canOrganize && view === 'player' && typeof binding.service.undoDiaryArchive === 'function' && page?.presentation?.archives.filter(archive => !page.items.some(entry => entry.presentationArchive?.id === archive.id)).map((archive, index) =>
        <div className="od-archive-actions" key={archive.id}><span>日记归档 {index + 1} · 当前匹配 {archive.count} 篇</span><button type="button" disabled={locked} onClick={() => undoArchive(archive.id)}>撤销归档</button></div>)}
      {page && visible.length === 0 && <p className="od-archive-empty">{query ? '没有找到，试试别的说法。' : recallIds ? '本轮没有召回这一类记忆。' : '这一类还没有记忆。可以写下一条，也会收纳游玩中已有出处的经历。'}</p>}
      {page && <div className="memory-list od-archive-list">
        {view === 'player' && generation === 'all' ? [...new Set(visible.map(cycleOf))].sort((a, b) => (a ?? 0) - (b ?? 0)).map(cycle => {
          const entries = visible.filter(entry => cycleOf(entry) === cycle);
          return <section className="od-archive-group" key={cycle ?? 'unknown'} aria-label={cycle === null ? '世次未记录' : `第 ${cycle} 世`} data-memory-generation={cycle ?? 'unknown'}>
            <h3>{cycle === null ? '世次未记录' : `第 ${cycle} 世`}<span>{entries.length}</span></h3>{entries.map(card)}</section>;
        }) : category !== 'all' ? <>{pinned.map(card)}{rest.map(card)}</> : <>
          {pinned.length > 0 && <section className="od-archive-group" aria-label="置顶记忆" data-memory-section="pinned"><h3>置顶<span>{pinned.length}</span></h3>{pinned.map(card)}</section>}
          {groups.map(([id, label]) => section(id, label))}{section('other', '其它档案')}
        </>}
      </div>}
      {page?.hasMore && <button type="button" disabled={busy} onClick={() => void run(current => readPage({ ...options, offset: page.items.length }, current, true))}>读取更多</button>}
    </div>
  </section>;
}
