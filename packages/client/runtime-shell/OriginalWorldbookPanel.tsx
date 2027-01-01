import { useEffect, useId, useState } from 'react';
import type { OriginalWorkshopPanelProps } from './OriginalCardWorkshopPanel.tsx';
import { changeOriginalWorldbook, describeOriginalWorldbooks, describeWorldbookEntry, previewOriginalWorldbook, stWorldbookPositions, worldbookPositions } from './original-worldbook-model.mjs';

function Keywords({ label, id, value, disabled, onChange }: { label: string; id: string; value: any; disabled: boolean; onChange: (value: any) => void }) {
  if (typeof value === 'string') return <label htmlFor={id}>{label}<textarea id={id} className="form-textarea" rows={2} value={value} disabled={disabled} onChange={event => onChange(event.target.value)} /></label>;
  if (!Array.isArray(value) || value.some(item => typeof item !== 'string')) return <p role="alert">{label}原值不是文本或文本数组，请在完整原卡中核对。</p>;
  return <fieldset className="original-wb-keywords" disabled={disabled}>
    <legend>{label}</legend>
    {value.map((keyword, index) => <div key={index} className="original-ws-controls">
      <label htmlFor={`${id}-${index}`}>{label} {index + 1}<textarea id={`${id}-${index}`} className="form-textarea" rows={2} value={keyword} onChange={event => onChange(value.map((item, i) => i === index ? event.target.value : item))} /></label>
      <button type="button" className="mrs-quiet" aria-label={`移除${label} ${index + 1}`} onClick={() => onChange(value.filter((_, i) => i !== index))}>移除</button>
    </div>)}
    <button type="button" className="mrs-quiet" onClick={() => onChange([...value, ''])}>添加{label}</button>
  </fieldset>;
}

/** Full original-card draft, shown in the existing worldbook tab only. */
export function OriginalWorldbookPanel({ draft, onExport, onSave, savedDraftRevision, pngAvailable, active = true, disabled = false, sourcePending = false }: OriginalWorkshopPanelProps & { active?: boolean; disabled?: boolean; sourcePending?: boolean }) {
  const [snapshot, setSnapshot] = useState(draft.snapshot), [sentence, setSentence] = useState('');
  const [error, setError] = useState<string | null>(null), [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false), [removal, setRemoval] = useState<string | null>(null), id = useId();
  useEffect(() => { if (active) setSnapshot(draft.snapshot()); }, [active, draft]);
  const books = describeOriginalWorldbooks(snapshot.card), locked = disabled || busy;
  const change = (book: any, input: any) => {
    if (locked) return;
    try { setSnapshot(changeOriginalWorldbook(draft, { path: book.path, ...input })); setError(null); setRemoval(null); setNotice(onSave ? '未保存' : '已写入工作副本'); }
    catch (cause: any) { setError(cause?.message ?? String(cause)); }
  };
  const save = async () => {
    setBusy(true); setError(null);
    try { await onSave!(draft.snapshot()); setNotice('已保存'); }
    catch (cause: any) { setError(`保存失败：${cause?.message ?? String(cause)}`); setNotice('未保存'); }
    finally { setBusy(false); }
  };
  const download = async (format: 'json' | 'png') => {
    setBusy(true); setError(null);
    try { await onExport({ snapshot: draft.snapshot(), format, target: 'card' }); setNotice('工作副本已下载'); }
    catch (cause: any) { setError(`下载失败：${cause?.message ?? String(cause)}`); }
    finally { setBusy(false); }
  };
  const previews = books.map((book: any) => {
    try { return previewOriginalWorldbook(book, sentence); }
    catch (cause: any) { return { entries: [], trace: [], error: cause?.message ?? String(cause) }; }
  });
  return <section className="original-ws-panel od-stack" data-region="workshop-worldbook" aria-label="世界书工作副本">
    <div className="original-ws-controls">
      <label htmlFor={`${id}-sentence`}>输入一句话自查<input id={`${id}-sentence`} className="form-input" type="text" value={sentence} onChange={event => setSentence(event.target.value)} placeholder="例如：我走进图书馆，向管理员问路" /></label>
      {onSave && <><button type="button" className="mrs-primary" disabled={locked || sourcePending || snapshot.revision === savedDraftRevision} onClick={() => void save()}>应用到作品</button>
        <span role="status">{busy ? '正在保存…' : snapshot.revision === savedDraftRevision ? '已保存' : '未保存'}</span></>}
      <button type="button" className="mrs-primary" disabled={locked || sourcePending} onClick={() => void download('json')}>下载工作副本 JSON</button>
      {pngAvailable && <button type="button" className="mrs-quiet" disabled={locked || sourcePending} onClick={() => void download('png')}>下载工作副本 PNG</button>}
    </div>
    <p className="od-ws-field-hint">{onSave ? '应用后保存到作品工作副本，重开仍保留。' : '修改立即写入工作副本。'}自查只扫描这一句，沿三触发规则；副键的参与匹配仅原生。</p>
    {sourcePending && <p role="status">源代码页还有未应用文本，下载已暂停；请回到 UI 模板／内嵌状态与预设页应用或丢弃本段修改。</p>}
    <div role="status" aria-live="polite" data-region="worldbook-match-results">
      <strong>这句话会命中哪几条</strong>
      {previews.some((preview: any) => preview.error) ? <p role="alert">{previews.filter((preview: any) => preview.error).map((preview: any) => preview.error).join('；')}</p>
        : previews.some((preview: any) => preview.entries.length) ? <ul>{previews.flatMap((preview: any, bookIndex: number) => preview.entries.map((row: any) =>
          <li key={`${bookIndex}:${row.index}`}>{describeWorldbookEntry(books[bookIndex].entries[row.index], row.index).title}{row.constant ? ' · 常驻' : ` · ${row.trace.matchedKeys.join('、')}`}</li>))}</ul> : <p>没有命中条目</p>}
      {previews.some((preview: any) => preview.probabilistic) && <p>概率条目使用固定自查种子，以上为本次自查结果。</p>}
      {previews.flatMap((preview: any) => preview.trace).filter((trace: any) => trace.reason === 'invalid-key-regex').map((trace: any, index: number) =>
        <p role="alert" key={index}>关键词正则无效：{trace.key} · {trace.error}</p>)}
    </div>
    {books.map((book: any, bookIndex: number) => <section key={book.path.join('.')} className="od-stack" style={{ gap: 12 }} aria-label={`世界书 ${book.path.join('.')}`}>
      <div className="original-ws-controls"><strong>{books.length > 1 ? book.path.join('.') : '全部世界书条目'} · {book.entries?.length ?? 0} 条</strong>
        <button type="button" className="mrs-quiet" disabled={locked || Boolean(book.error)} onClick={() => change(book, { action: 'add' })}>新增条目</button></div>
      {book.error ? <p role="alert">{book.error}</p> : !book.entries.length ? <p>这份世界书没有条目，可新增后填写内容与触发词。</p> : <div className="list-card original-wb-list">
        {book.entries.map((entry: any, index: number) => {
          const row = describeWorldbookEntry(entry, index), entryId = `${id}-${bookIndex}-${index}`, removeId = `${bookIndex}:${index}`;
          const positions = draft.runtimeId === 'sillytavern' ? stWorldbookPositions : worldbookPositions;
          const positionValue = draft.runtimeId === 'sillytavern' ? row.fields.position.value : row.position ?? row.fields.position.value;
          const positionLabel = positions.find(([value]: any) => value === positionValue)?.[1]
            ?? worldbookPositions.find(([value]: any) => value === row.position)?.[1] ?? `仅原生：${String(row.fields.position.value)}`;
          const matched = previews[bookIndex].entries.some((match: any) => match.index === index);
          const edit = (key: string, value: any) => change(book, { index, key, value });
          return <details key={index} className="original-wb-entry" data-worldbook-entry={index}>
            <summary className="list-row">
              <strong>{row.title}</strong>
              <span>{row.enabled ? '启用' : '关闭'} · {row.constant ? '常驻' : '按词触发'} · {positionLabel} · 深度 {String(row.depth)}{matched ? ' · 本句命中' : ''}</span>
              <span>主键词：{Array.isArray(row.fields.keys.value) ? row.fields.keys.value.join('、') || '无' : String(row.fields.keys.value)}</span>
              <span>副键词：{Array.isArray(row.fields.secondary.value) ? row.fields.secondary.value.join('、') || '无' : String(row.fields.secondary.value)}</span>
            </summary>
            <div className="fold-content od-stack" style={{ gap: 16 }}>
              <div className="original-ws-controls">
                <label htmlFor={`${entryId}-title`}>标题／注释<input id={`${entryId}-title`} className="form-input" value={row.fields.title.value} disabled={locked} onChange={event => edit('title', event.target.value)} /></label>
                <label className="original-wb-toggle"><input type="checkbox" aria-label={`启用 ${row.title}`} checked={row.enabled} disabled={locked} onChange={event => edit('enabled', event.target.checked)} />启用</label>
                <label className="original-wb-toggle"><input type="checkbox" aria-label={`常驻 ${row.title}`} checked={row.constant} disabled={locked} onChange={event => edit('constant', event.target.checked)} />常驻</label>
              </div>
              <div className="original-ws-controls">
                <label htmlFor={`${entryId}-position`}>插入位置<select id={`${entryId}-position`} className="form-input" value={positionValue} disabled={locked} onChange={event => edit('position', draft.runtimeId === 'sillytavern' ? Number(event.target.value) : event.target.value)}>
                  {!positions.some(([value]: any) => value === positionValue) && <option value={positionValue}>{positionLabel}</option>}
                  {positions.map(([value, label]: any) => <option key={value} value={value}>{label}</option>)}
                </select></label>
                <label htmlFor={`${entryId}-depth`}>深度<input id={`${entryId}-depth`} className="form-input" type="number" value={row.depth} disabled={locked} onChange={event => { if (event.target.value !== '') edit('depth', Number(event.target.value)); }} /></label>
              </div>
              <Keywords id={`${entryId}-keys`} label="主键词" value={row.fields.keys.value} disabled={locked} onChange={value => edit('keys', value)} />
              <Keywords id={`${entryId}-secondary`} label="副键词" value={row.fields.secondary.value} disabled={locked} onChange={value => edit('secondary', value)} />
              <label htmlFor={`${entryId}-content`}>内容<textarea id={`${entryId}-content`} className="form-textarea" rows={7} value={row.fields.content.value} disabled={locked} onChange={event => edit('content', event.target.value)} /></label>
              <div className="original-ws-controls">
                {removal === removeId ? <><span>删除「{row.title}」？</span><button type="button" className="mrs-quiet" disabled={locked} onClick={() => change(book, { index, action: 'remove' })}>确认从工作副本删除</button><button type="button" className="mrs-quiet" onClick={() => setRemoval(null)}>取消</button></>
                  : <button type="button" className="mrs-quiet" disabled={locked} onClick={() => setRemoval(removeId)}>删除条目</button>}
              </div>
            </div>
          </details>;
        })}
      </div>}
    </section>)}
    {error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
  </section>;
}
