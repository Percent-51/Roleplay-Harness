import { useEffect, useMemo, useRef, useState } from 'react';
import { cardBrowserBlocks, describeCardBrowser, selectCardBrowserRows, cardFieldPath } from './workshop-card-browser-model.mjs';
import { OriginalWorkbenchDiff, OriginalWorkbenchDiffField } from './OriginalWorkbenchDiff.tsx';
import browserCss from './workshop-card-browser.css';
import editCss from './workshop-card-edit.css';

const show = (value: any) => value === undefined ? '未设置' : typeof value === 'string' ? value : JSON.stringify(value, null, 2);
const editorText = (field: any) => show(field.value === undefined ? field.fallback : field.value);
const parse = (text: string, field: any) => {
  const value = field.value === undefined ? field.fallback : field.value;
  if (typeof value === 'string') return text;
  const result = JSON.parse(text);
  if (typeof value === 'number' && (typeof result !== 'number' || !Number.isFinite(result))) throw new Error(`${field.label}需要数字。`);
  if (typeof value === 'boolean' && typeof result !== 'boolean') throw new Error(`${field.label}需要 true 或 false。`);
  if (Array.isArray(value) && !Array.isArray(result)) throw new Error(`${field.label}需要 JSON 数组。`);
  return result;
};

export function WorkshopCardBrowser({ host, work, disabled = false, onPendingChange, onAdopted, onOpen }: any) {
  const [view, setView] = useState<any>(null), [blockKey, setBlockKey] = useState('worldbook');
  const [query, setQuery] = useState(''), [filter, setFilter] = useState('all'), [page, setPage] = useState(0);
  const [selectedId, setSelectedId] = useState(''), [draft, setDraft] = useState<Record<string, string>>({});
  const [error, setError] = useState(''), [busy, setBusy] = useState(false), [notice, setNotice] = useState('');
  const [receipt, setReceipt] = useState<any>(null);
  const [targetRuntimeId, setTargetRuntimeId] = useState('sillytavern');
  const [uiDetail, setUiDetail] = useState<any>(null), [preview, setPreview] = useState<any>(null);
  const running = useRef(false), generation = useRef(0), started = useRef(performance.now());
  const [renderMs, setRenderMs] = useState<number | null>(null), [searchMs, setSearchMs] = useState<number | null>(null);
  const searchStarted = useRef<number | null>(null);
  const model = useMemo(() => view ? describeCardBrowser(view.card) : null, [view?.card]);
  const block = model?.[blockKey], list = useMemo(() => block ? selectCardBrowserRows(block, { query, filter, page }) : null, [block, query, filter, page]);
  const selected = list?.rows.find((row: any) => row.id === selectedId) ?? list?.rows[0];
  const pending = selected?.fields.some((field: any) => draft[field.address] !== undefined && draft[field.address] !== editorText(field));
  const changesOf = () => selected.fields.filter((field: any) => !field.readonly && draft[field.address] !== undefined && draft[field.address] !== editorText(field))
    .map((field: any) => ({ path: field.path, ...(field.encoded ? { encoded: field.encoded } : {}), value: parse(draft[field.address], field) }));
  useEffect(() => {
    setUiDetail(null); setPreview(null);
    if (blockKey !== 'templates' || !selected || !host.readUi) return;
    let current = true;
    void host.readUi(work, selected.id).then((detail: any) => { if (current) setUiDetail(detail); }, (cause: any) => {
      if (current) setError(`${cause.code ? cause.code + '：' : ''}${cause.message}`);
    });
    return () => { current = false; };
  }, [host, work.workId, blockKey, selected?.id, view?.revision]);
  useEffect(() => { onPendingChange?.(Boolean(pending)); }, [pending, onPendingChange]);
  useEffect(() => () => onPendingChange?.(false), [onPendingChange]);
  useEffect(() => { if (view && renderMs === null) requestAnimationFrame(() => setRenderMs(performance.now() - started.current)); }, [view]);
  useEffect(() => { if (searchStarted.current !== null) { const start = searchStarted.current; searchStarted.current = null;
    requestAnimationFrame(() => setSearchMs(performance.now() - start)); } }, [query, filter]);
  useEffect(() => {
    const id = ++generation.current; started.current = performance.now(); setBusy(true); setError('');
    void host.read(work).then((next: any) => { if (id === generation.current) setView(next); }, (cause: any) => {
      if (id === generation.current) setError(`${cause.code ? cause.code + '：' : ''}${cause.message}`);
    }).finally(() => { if (id === generation.current) setBusy(false); });
    return () => { generation.current++; };
  }, [host, work.workId, work.runtimeId]);
  const run = async (action: () => Promise<void>) => {
    if (running.current || disabled) return; running.current = true; setBusy(true); setError('');
    try { await action(); } catch (cause: any) { setError(`${cause.code ? cause.code + '：' : ''}${cause.message}`); }
    finally { running.current = false; setBusy(false); }
  };
  const accept = (next: any, text: string) => { setView(next); setDraft({}); setNotice(text); setReceipt(null); };
  const choose = (id: string) => { setSelectedId(id); setDraft({}); setNotice(''); setPreview(null); };
  const search = (value: string, kind: 'query' | 'filter') => {
    searchStarted.current = performance.now(); kind === 'query' ? setQuery(value) : setFilter(value); setPage(0); choose('');
  };
  return <section className="ws-card-agent ws-card-browser" data-region="workshop-card-browser" aria-label="卡内容浏览器"
    aria-busy={busy} data-work-id={work.workId} data-working-revision={view?.revision} data-render-ms={renderMs ?? undefined} data-search-ms={searchMs ?? undefined}>
    <style>{editCss}{browserCss}</style>
    <header className="ws-card-agent-head"><h2>卡内容浏览器 · {work.title}</h2>
      <button type="button" className="mrs-quiet" disabled={busy || disabled || pending} onClick={() => void run(async () => accept(await host.read(work), '已读取当前工作副本。'))}>重新读取</button></header>
    {!view && !error && <p role="status">正在读取卡内容…</p>}
    {error && <p role="alert">{error}</p>}
    {view?.blockList && <p role="status" data-region="workshop-six-blocks">{[
      ['persona', '人设'], ['opening', '开场'], ['worldbook', '世界书'], ['variables', '变量'], ['regex', '正则'], ['ui', 'UI 模板'],
    ].map(([type, label]) => <span key={type} data-card-block-type={type} data-card-block-count={view.blockList.counts[type]}>{label} {view.blockList.counts[type]}　</span>)}</p>}
    {model && <div className="ws-card-browser-layout">
      <nav aria-label="卡内容类型" className="ws-card-browser-nav">{cardBrowserBlocks.map(([key, label]) => <button type="button" key={key}
        data-block={key} aria-current={blockKey === key ? 'page' : undefined} disabled={busy || disabled || Boolean(pending)}
        onClick={() => { setBlockKey(key); setQuery(''); setFilter('all'); setPage(0); choose(''); }}><span>{label}</span><span data-block-count={key}>{model[key].rows.length}</span></button>)}</nav>
      <div className="ws-card-browser-main">
        {block.errors.map((text: string) => <p role="alert" key={text}>{text}</p>)}
        <div className="ws-card-browser-tools">
          <label>搜索{blockKey === 'worldbook' ? '标题 / 关键词' : '条目'}<input type="search" aria-label="搜索卡内容" value={query}
            disabled={busy || disabled || pending} onChange={event => search(event.target.value, 'query')} /></label>
          {blockKey === 'worldbook' && <label>触发类型<select aria-label="世界书筛选" value={filter} disabled={busy || disabled || pending}
            onChange={event => search(event.target.value, 'filter')}><option value="all">全部</option><option value="constant">常驻</option><option value="keyword">关键词</option><option value="recursive">递归</option></select></label>}
          {blockKey === 'worldbook' && block.containers.map((container: any) => <button type="button" className="mrs-quiet" key={cardFieldPath(container.path)}
            data-action="browser-add-worldbook" title={container.label} disabled={busy || disabled || pending} onClick={() => void run(async () => {
              const next = await host.addWorldbook(work, view.revision, container.path); accept(next, '新条目已保存到工作副本，请填写标题、关键词与内容。');
              setQuery(''); setFilter('all'); const rows = describeCardBrowser(next.card).worldbook.rows;
              const index = rows.findIndex((row: any) => row.id === cardFieldPath(next.addedPath)); setPage(Math.floor(index / 25)); setSelectedId(cardFieldPath(next.addedPath));
            })}>新增世界书条目{block.containers.length > 1 ? ` · ${container.label}` : ''}</button>)}
        </div>
        <div className="ws-card-browser-columns">
          <div className="ws-card-browser-list"><p role="status" data-browser-result-count={list.total}>找到 {list.total} 项 · 第 {list.page + 1} / {list.pages} 页</p>
            {!list.total && <p>{block.rows.length ? '没有匹配项。换一个标题或关键词，或清除筛选。' : `这张卡没有${block.label}条目。`}</p>}
            <ul aria-label={`${block.label}条目`}>{list.rows.map((row: any) => <li key={row.id}><button type="button" data-entry-path={row.id}
              aria-pressed={row.id === selected?.id} disabled={busy || disabled || pending} onClick={() => choose(row.id)}><strong>{row.title}</strong><code>{row.id || '原卡正文'}</code></button></li>)}</ul>
            <div className="ws-card-browser-pagination"><button type="button" className="mrs-quiet" data-action="browser-prev" disabled={busy || disabled || pending || list.page === 0}
              onClick={() => { setPage(list.page - 1); choose(''); }}>上一页</button><button type="button" className="mrs-quiet" data-action="browser-next" disabled={busy || disabled || pending || list.page + 1 === list.pages}
              onClick={() => { setPage(list.page + 1); choose(''); }}>下一页</button></div>
          </div>
          {selected && <form className="ws-card-browser-detail" data-selected-path={selected.id} onSubmit={event => { event.preventDefault(); void run(async () => {
            const next = await host.save(work, view.revision, changesOf(), selected); accept(next, next.saved ? '已保存到工作副本，可在下方查看差异或撤回。' : '内容没有变化。');
          }); }}>
            <h3>{selected.title}</h3>
            {uiDetail && <p data-ui-block-id={uiDetail.block.id}>UI 工作副本版本 {uiDetail.revision}</p>}
            <div className="ws-diff-actions"><button type="button" className="mrs-quiet" disabled={!pending || busy || disabled} onClick={() => { setDraft({}); setPreview(null); }}>放弃未保存编辑</button>
              {blockKey === 'templates' && host.previewUi && <button type="button" className="mrs-quiet" data-action="browser-preview-ui" disabled={busy || disabled}
                onClick={() => void run(async () => setPreview(await host.previewUi(view.card, changesOf())))}>预览模板</button>}
              <button type="submit" className="mrs-primary" data-action="browser-save" disabled={!pending || busy || disabled}>保存到工作副本</button></div>
            {preview && <section aria-label="模板预览" data-region="workshop-ui-preview">
              <p>初始 HTML 预览 · 作者脚本不执行，未保存修改不会写入作品。</p>
              {preview.errors?.map((item: any, index: number) => <p role="alert" key={index}>{item.code}：{item.message}</p>)}
              {preview.templates?.filter((item: any) => item.templateId === selected.fields.find((field: any) => field.label === 'id')?.value).map((item: any) => <div key={item.templateId}>
                {item.documentHtml && <iframe title={`模板预览 · ${selected.title}`} sandbox="allow-scripts" srcDoc={item.documentHtml} style={{ width: '100%', minHeight: 360, border: 0 }} />}
                {item.errors?.map((error: any, index: number) => <p role="alert" key={index}>{error.code}：{error.message}</p>)}
                {item.diagnostics?.map((diagnostic: any, index: number) => <p role="status" key={index}>{diagnostic.message}</p>)}
              </div>)}
            </section>}
            {selected.fields.map((field: any) => {
              const value = field.value === undefined ? field.fallback : field.value, text = draft[field.address] ?? editorText(field);
              return <label key={field.address} className="ws-card-browser-field"><span>{field.label}{field.readonly ? ' · 只读' : ''}</span><code>{field.address}</code>
                {field.value === undefined && <small>未设置</small>}
                {field.readonly ? value && typeof value === 'object' ? <details><summary>展开完整值</summary><pre>{show(field.value)}</pre></details> : <pre>{show(field.value)}</pre> : typeof value === 'boolean' ? <select aria-label={field.label} data-field-path={field.address}
                  disabled={busy || disabled} value={text} onChange={event => setDraft(current => ({ ...current, [field.address]: event.target.value }))}><option value="true">true</option><option value="false">false</option></select>
                  : <textarea aria-label={field.label} data-field-path={field.address} rows={['内容', 'HTML', '首条消息', '开场原文'].includes(field.label) ? 10 : 3}
                    disabled={busy || disabled} value={text} onChange={event => { setDraft(current => ({ ...current, [field.address]: event.target.value })); setPreview(null); }} />}
                {!field.readonly && typeof value !== 'string' && typeof value !== 'boolean' && <small>{Array.isArray(value) ? 'JSON 数组，例如 ["关键词"]' : '使用 JSON 值；初值可填写数字、字符串、对象或 null。'}</small>}
              </label>;
            })}
            {pending && <p role="status">有未保存编辑，请先保存或放弃，再切换条目。</p>}
          </form>}
        </div>
      </div>
    </div>}
    {view?.edit && <OriginalWorkbenchDiff summary={view.edit.summary}>{view.edit.diff.map((item: any, index: number) => {
      const path = cardFieldPath(item.path);
      return <OriginalWorkbenchDiffField key={index} fieldId={path} label={path} before={show(item.before)} after={show(item.after)} />;
    })}</OriginalWorkbenchDiff>}
    {view && <div className="ws-diff-actions"><button type="button" className="mrs-quiet" data-action="browser-undo" disabled={busy || disabled || pending || !view.edit?.canUndo}
      onClick={() => void run(async () => accept(await host.undo(work, view.revision), '已撤回本次修改，工作副本恢复。'))}>撤回本次修改</button>
      {host.adopt && <><label>采用到 <select aria-label="采用目标引擎" value={targetRuntimeId} disabled={busy || disabled} onChange={event => { setTargetRuntimeId(event.currentTarget.value); setReceipt(null); }}>
        {host.adoptionRuntimeChoices?.map((row: any) => <option key={row.runtimeId} value={row.runtimeId}>{row.runtimeId === 'sillytavern' ? 'SillyTavern' : 'Agent-Tavern'}</option>)}
      </select></label><button type="button" className="mrs-primary" data-action="browser-adopt" disabled={busy || disabled || pending || !view.revision || Boolean(receipt)}
        onClick={() => void run(async () => { setReceipt(await host.adopt(work, targetRuntimeId, view.revision)); await onAdopted?.(); })}>采用为新作品</button></>}</div>}
    {view && <p role="status">工作副本版本 {view.revision} · 原卡保留；采用会新增独立作品。</p>}
    {notice && <p role="status">{notice}</p>}
    {receipt && <><p role="status">已采用《{receipt.title}》。</p><button type="button" className="mrs-primary" disabled={busy || disabled}
      onClick={() => void run(async () => { if (!await onOpen?.({ runtimeId: receipt.runtimeId, workId: receipt.workId, title: receipt.title, intent: 'new', source: 'publication' })) throw new Error('请在作品库打开已采用的卡。'); })}>打开游玩页</button></>}
  </section>;
}
