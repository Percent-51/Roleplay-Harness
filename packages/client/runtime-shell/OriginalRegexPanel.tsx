import { useEffect, useId, useState } from 'react';
import type { OriginalWorkshopPanelProps } from './OriginalCardWorkshopPanel.tsx';
import { changeOriginalRegex, describeOriginalRegexes, describeRegexEntry, previewOriginalRegex, regexPlacements } from './original-regex-model.mjs';
import regexCss from './original-regex-panel.css';

/** The existing regex tab edits the full, isolated original-card draft. */
export function OriginalRegexPanel({ draft, onExport, onSave, savedDraftRevision, pngAvailable, active = true, disabled = false, sourcePending = false }: OriginalWorkshopPanelProps & { active?: boolean; disabled?: boolean; sourcePending?: boolean }) {
  const [snapshot, setSnapshot] = useState(draft.snapshot), [sample, setSample] = useState('');
  const [phase, setPhase] = useState('display'), [placement, setPlacement] = useState(2), [depth, setDepth] = useState(0);
  const [error, setError] = useState<string | null>(null), [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false), [removal, setRemoval] = useState<string | null>(null), id = useId();
  useEffect(() => { if (active) setSnapshot(draft.snapshot()); }, [active, draft]);
  const containers = describeOriginalRegexes(snapshot.card, draft.runtimeId), locked = disabled || busy || sourcePending;
  const change = (container: any, input: any) => {
    if (locked) return;
    try { setSnapshot(changeOriginalRegex(draft, { path: container.path, ...input })); setError(null); setRemoval(null); setNotice(onSave ? '未保存' : '已写入工作副本'); }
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
  const previewPlacements = draft.runtimeId === 'sillytavern' ? regexPlacements : regexPlacements.slice(0, 2);
  return <section className="original-ws-panel od-stack" data-region="workshop-regex" aria-label="正则工作副本">
    <style>{regexCss}</style>
    <div className="original-ws-controls">
      <label htmlFor={`${id}-sample`}>样例正文<textarea id={`${id}-sample`} className="form-textarea original-ws-code" rows={4} value={sample} onChange={event => setSample(event.target.value)} placeholder="输入一段正文，逐条查看替换后的文本" /></label>
    </div>
    <div className="original-ws-controls">
      <label htmlFor={`${id}-phase`}>自查阶段<select id={`${id}-phase`} className="form-input" value={phase} onChange={event => setPhase(event.target.value)}>
        <option value="display">显示</option><option value="prompt">提示词</option>{draft.runtimeId === 'sillytavern' && <option value="raw">原始正文</option>}
      </select></label>
      <label htmlFor={`${id}-placement`}>样例位置<select id={`${id}-placement`} className="form-input" value={placement} onChange={event => setPlacement(Number(event.target.value))}>
        {previewPlacements.map(([value, label]: any) => <option key={value} value={value}>{label}</option>)}
      </select></label>
      <label htmlFor={`${id}-depth`}>样例深度<input id={`${id}-depth`} className="form-input" type="number" value={depth} onChange={event => { if (event.target.value !== '') setDepth(Number(event.target.value)); }} /></label>
      {onSave && <><button type="button" className="mrs-primary" disabled={locked || snapshot.revision === savedDraftRevision} onClick={() => void save()}>应用到作品</button>
        <span role="status">{busy ? '正在保存…' : snapshot.revision === savedDraftRevision ? '已保存' : '未保存'}</span></>}
      <button type="button" className="mrs-primary" disabled={locked} onClick={() => void download('json')}>下载工作副本 JSON</button>
      {pngAvailable && <button type="button" className="mrs-quiet" disabled={locked} onClick={() => void download('png')}>下载工作副本 PNG</button>}
    </div>
    <p className="od-ws-field-hint">每条脚本独立处理同一段样例，不串联其它正则；结果显示为文本。</p>
    {sourcePending && <p role="status">源代码页还有未应用文本；请先应用或丢弃，再修改正则或下载工作副本。</p>}
    {containers.map((container: any, containerIndex: number) => <section key={container.path.join('.')} className="od-stack" style={{ gap: 12 }} aria-label={`正则 ${container.path.join('.')}`}>
      <div className="original-ws-controls"><strong>{containers.length > 1 ? container.path.join('.') : '全部正则脚本'} · {container.entries?.length ?? 0} 条</strong>
        <button type="button" className="mrs-quiet" disabled={locked || Boolean(container.error)} onClick={() => change(container, { action: 'add' })}>新增正则</button></div>
      {container.error ? <p role="alert">{container.error}</p> : !container.entries.length ? <p>暂无正则脚本。新增后填写查找表达式与替换文本。</p> : <div className="list-card original-regex-list">
        {container.entries.map((entry: any, index: number) => {
          const row = describeRegexEntry(entry, index, draft.runtimeId), entryId = `${id}-${containerIndex}-${index}`, removeId = `${containerIndex}:${index}`;
          const preview = previewOriginalRegex(entry, sample, draft.runtimeId, { phase, placement, depth });
          const edit = (key: string, value: any) => change(container, { index, key, value });
          const stages = draft.runtimeId === 'sillytavern' ? [row.markdownOnly && '显示', row.promptOnly && '提示词'].filter(Boolean).join('、') || '原始正文'
            : row.promptOnly && !row.markdownOnly ? '提示词' : '显示';
          return <div key={index} className="original-regex-row" data-regex-entry={index}><details className="original-wb-entry original-regex-entry">
            <summary className="list-row">
              <strong>{row.title}</strong>
              <span>{row.enabled ? '启用' : '关闭'} · {stages} · {row.placement.map((value: number) => regexPlacements.find(([key]: any) => key === value)?.[1] ?? `位置 ${value} · 仅原生`).join('、') || '未选位置'} · 深度 {row.minDepth === '' ? '不限' : row.minDepth} 至 {row.maxDepth === '' ? '不限' : row.maxDepth}</span>
              <span className="original-regex-expression">查找：{row.fields.find.value || '缺少查找表达式'} · flags：{row.flags || '无'}</span>
              <span className="original-regex-expression">替换：{row.fields.replacement.value || '空文本（删除命中内容）'}</span>
              {row.missingFind && <span className="original-regex-error" role="alert">这条不会被应用：缺少查找表达式</span>}
            </summary>
            <div className="fold-content od-stack" style={{ gap: 16 }}>
              <div className="original-ws-controls">
                <label htmlFor={`${entryId}-name`}>名称<input id={`${entryId}-name`} className="form-input" value={row.fields.name.value} disabled={locked} onChange={event => edit('name', event.target.value)} /></label>
                <label className="original-wb-toggle"><input type="checkbox" aria-label={`启用 ${row.title}`} checked={row.enabled} disabled={locked} onChange={event => edit('enabled', event.target.checked)} />启用</label>
              </div>
              <label htmlFor={`${entryId}-find`}>查找表达式<textarea id={`${entryId}-find`} className="form-textarea original-ws-code" rows={3} value={row.fields.find.value} disabled={locked} aria-invalid={row.missingFind} aria-describedby={row.missingFind ? `${entryId}-missing` : undefined} onChange={event => edit('find', event.target.value)} /></label>
              {row.missingFind && <p id={`${entryId}-missing`} className="original-regex-error" role="alert">这条不会被应用：请填写查找表达式。</p>}
              <label htmlFor={`${entryId}-replacement`}>替换<textarea id={`${entryId}-replacement`} className="form-textarea original-ws-code" rows={4} value={row.fields.replacement.value} disabled={locked} onChange={event => edit('replacement', event.target.value)} /></label>
              <div className="original-ws-controls">
                <label htmlFor={`${entryId}-flags`}>flags<input id={`${entryId}-flags`} className="form-input original-ws-code" value={row.flags} disabled={locked} onChange={event => edit('flags', event.target.value)} placeholder={draft.runtimeId === 'sillytavern' ? '例如：gi；留空不附加 flags' : '例如：gi；留空沿原规则使用 g'} /></label>
                <label className="original-wb-toggle"><input type="checkbox" aria-label={`显示 ${row.title}`} checked={row.markdownOnly} disabled={locked} onChange={event => edit('markdownOnly', event.target.checked)} />显示 (markdownOnly)</label>
                <label className="original-wb-toggle"><input type="checkbox" aria-label={`提示词 ${row.title}`} checked={row.promptOnly} disabled={locked} onChange={event => edit('promptOnly', event.target.checked)} />提示词 (promptOnly)</label>
              </div>
              <p className="od-ws-field-hint">{draft.runtimeId === 'sillytavern' ? '两个标记均关闭时作用于原始正文；均开启时分别作用于显示与提示词。' : '沿旧卡规则：仅 promptOnly 开启时作用于提示词，其余组合用于显示。'}</p>
              <fieldset className="original-regex-placements" disabled={locked}><legend>作用位置</legend>
                {regexPlacements.map(([value, label]: any) => <label key={value} className="original-wb-toggle"><input type="checkbox" aria-label={`${label} ${row.title}`} checked={row.placement.includes(value)} onChange={event => edit('placement', event.target.checked ? [...row.placement, value] : row.placement.filter((position: number) => position !== value))} />{label}</label>)}
                {row.placement.filter((value: number) => !regexPlacements.some(([key]: any) => key === value)).map((value: number) => <label key={value} className="original-wb-toggle"><input type="checkbox" checked onChange={() => edit('placement', row.placement.filter((position: number) => position !== value))} />原位置 {value} · 仅原生</label>)}
              </fieldset>
              <div className="original-ws-controls">
                <label htmlFor={`${entryId}-minDepth`}>最小深度<input id={`${entryId}-minDepth`} className="form-input" type="number" value={row.minDepth} disabled={locked} placeholder="不限" onChange={event => edit('minDepth', event.target.value === '' ? null : Number(event.target.value))} /></label>
                <label htmlFor={`${entryId}-maxDepth`}>最大深度<input id={`${entryId}-maxDepth`} className="form-input" type="number" value={row.maxDepth} disabled={locked} placeholder="不限" onChange={event => edit('maxDepth', event.target.value === '' ? null : Number(event.target.value))} /></label>
              </div>
              <div className="original-ws-controls">
                {removal === removeId ? <><span>删除「{row.title}」？</span><button type="button" className="mrs-quiet" disabled={locked} onClick={() => change(container, { index, action: 'remove' })}>确认从工作副本删除</button><button type="button" className="mrs-quiet" onClick={() => setRemoval(null)}>取消</button></>
                  : <button type="button" className="mrs-quiet" disabled={locked} onClick={() => setRemoval(removeId)}>删除正则</button>}
              </div>
            </div>
          </details><div className="original-regex-preview" data-region="regex-match-result" role="status" aria-live="polite">
            <strong>这条正则命中后长什么样 · {preview.error ? '无法自查' : preview.status}</strong>
            {preview.error && <p className="original-regex-error" role="alert">{preview.error}</p>}
            <pre className="original-regex-result">{preview.text}</pre>
          </div></div>;
        })}
      </div>}
    </section>)}
    {error && <p className="original-regex-error" role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
  </section>;
}
