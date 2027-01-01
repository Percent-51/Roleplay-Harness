import { useEffect, useId, useState } from 'react';
import { originalCardBodyPath, originalUiTemplatePaths, readOriginalDraftSection } from '../../runtime-adapters/native-editing/original-workshop-draft.mjs';
import { changeTemplateVariable, describeTemplateVariables } from './original-template-variables.mjs';

type Snapshot = { runtimeId: 'rph' | 'sillytavern'; revision: number; card: Record<string, any>; preset?: Record<string, any> };
export type OriginalWorkshopDraft = {
  id: string; runtimeId: Snapshot['runtimeId']; snapshot(): Snapshot;
  replaceSection(input: { target?: 'card' | 'preset'; path: string[]; value: unknown }): Snapshot;
  updateUiTemplate(input: { path: string[]; index: number; patch: Record<string, unknown> }): Snapshot;
  addUiTemplate(input?: { path?: string[] }): Snapshot;
};
export type OriginalWorkshopPanelProps = {
  draft: OriginalWorkshopDraft; pngAvailable?: boolean;
  active?: boolean;
  focus?: 'ui' | 'preset';
  onPendingChange?: (pending: boolean) => void;
  savedDraftRevision?: number;
  onSave?(snapshot: Snapshot): void | Promise<void>;
  onExport(input: { snapshot: Snapshot; format: 'json' | 'png'; target: 'card' | 'preset' }): void | Promise<void>;
};
const json = (value: unknown) => JSON.stringify(value, null, 2);
const isObject = (value: any) => value !== null && typeof value === 'object' && !Array.isArray(value);
const message = (cause: any) => `${cause?.code ? `${cause.code}：` : ''}${cause?.message ?? String(cause)}`;

/** Per-entry JSON preserves unrecognised extension/metadata keys, with full source access. */
function StructuredJsonEditor({ value, label, locked, onApply, onPending }: {
  value: any; label: string; locked: boolean; onApply(value: unknown): void; onPending(pending: boolean): void;
}) {
  const id = useId(), keys = value !== null && typeof value === 'object' ? Object.keys(value) : [];
  const [selected, setSelected] = useState(keys[0] ?? ''), [full, setFull] = useState(!keys.length);
  const [text, setText] = useState(json(keys.length ? value[keys[0]] : value));
  const [pending, setPending] = useState(false), [error, setError] = useState<string | null>(null), [newKey, setNewKey] = useState('');
  const change = (next: string) => { setText(next); setPending(true); onPending(true); setError(null); };
  const choose = (key: string) => { setSelected(key); setText(json(value[key])); setError(null); };
  const toggle = () => { setFull(!full); setText(json(full ? value[selected] : value)); setError(null); };
  const apply = () => {
    try {
      const parsed = JSON.parse(text);
      if (full) onApply(parsed);
      else {
        const updated = Array.isArray(value) ? [...value] : { ...value };
        Object.defineProperty(updated, selected, { value: parsed, enumerable: true, writable: true, configurable: true });
        onApply(updated);
      }
      onPending(false);
    } catch (cause) { setError(message(cause)); }
  };
  return <section className="original-ws-source" aria-label={label}>
    <div className="original-ws-controls">
      {!full && <label htmlFor={`${id}-entry`}>条目
        <select id={`${id}-entry`} className="form-input" disabled={locked || pending} value={selected} onChange={event => choose(event.target.value)}>
          {keys.map(key => <option key={key} value={key}>{Array.isArray(value) ? `${Number(key) + 1} · ${value[key]?.name ?? value[key]?.id ?? '条目'}` : key}</option>)}
        </select>
      </label>}
      {!!keys.length && <button type="button" className="mrs-quiet" disabled={locked || pending} onClick={toggle}>{full ? '按条目编辑' : '查看完整 JSON'}</button>}
    </div>
    <label htmlFor={`${id}-source`}>{full ? `${label} · 完整 JSON` : selected}
      <textarea id={`${id}-source`} className="form-textarea original-ws-code" rows={12} disabled={locked} spellCheck={false} value={text} onChange={event => change(event.target.value)} />
    </label>
    {isObject(value) && !full && <div className="original-ws-controls">
      <label htmlFor={`${id}-new`}>新字段名<input id={`${id}-new`} className="form-input" disabled={locked || pending} value={newKey} onChange={event => setNewKey(event.target.value)} /></label>
      <button type="button" className="mrs-quiet" disabled={locked || pending || !newKey.trim() || Object.hasOwn(value, newKey.trim())} onClick={() => {
        const updated = { ...value }; Object.defineProperty(updated, newKey.trim(), { value: {}, enumerable: true }); onApply(updated);
      }}>新增字段到草稿</button>
    </div>}
    {error && <p role="alert">JSON 尚未应用：{error}</p>}
    <div className="original-ws-controls">
      <button type="button" className="mrs-primary" disabled={locked || !pending} onClick={apply}>应用到草稿</button>
      <button type="button" className="mrs-quiet" disabled={locked || !pending} onClick={() => { setText(json(full ? value : value[selected])); setPending(false); onPending(false); setError(null); }}>丢弃本段修改</button>
      {pending && <span role="status">本段尚未应用，导出已暂停</span>}
    </div>
  </section>;
}

function TemplateEditor({ row, locked, onApply, onPending }: {
  row: Record<string, any>; locked: boolean; onApply(patch: Record<string, unknown>): void; onPending(pending: boolean): void;
}) {
  const id = useId(), htmlKey = Object.hasOwn(row, 'htmlTemplate') ? 'htmlTemplate' : Object.hasOwn(row, 'template') ? 'template' : 'htmlTemplate';
  const metadata = Object.fromEntries(Object.entries(row).filter(([key]) => key !== htmlKey));
  const [html, setHtml] = useState(row[htmlKey] ?? ''), [meta, setMeta] = useState(json(metadata));
  const [initialInputs, setInitialInputs] = useState<Record<string, string>>({});
  const [pending, setPending] = useState(false), [error, setError] = useState<string | null>(null);
  const changed = () => { setPending(true); onPending(true); setError(null); };
  let parsedMetadata: Record<string, any> | null = null;
  try { const parsed = JSON.parse(meta); if (isObject(parsed)) parsedMetadata = parsed; } catch { /* The full metadata editor reports its parse error on apply. */ }
  const variables = parsedMetadata && describeTemplateVariables(parsedMetadata);
  const invalidInitial = Object.values(initialInputs).some(text => { try { JSON.parse(text); return false; } catch { return true; } });
  const apply = () => {
    try {
      let parsed = JSON.parse(meta);
      if (!isObject(parsed)) throw new Error('元数据必须是 JSON 对象');
      for (const [name, text] of Object.entries(initialInputs)) {
        let value;
        try { value = JSON.parse(text); } catch (cause) { throw new Error(`变量 ${name} 的初值不是有效 JSON：${message(cause)}`); }
        parsed = changeTemplateVariable(parsed, name, 'value', value);
      }
      onApply({ ...parsed, [htmlKey]: html }); onPending(false);
    } catch (cause) { setError(message(cause)); }
  };
  return <section className="original-ws-source" aria-label="UI 模板源代码与元数据">
    {variables && <section className="original-ws-source" aria-label="模板变量清单" data-region="template-variables">
      <h4>变量初值与说明</h4>
      {variables.stateKey !== 'initialVariableState' && <p className="od-ws-field-hint">原卡未单列初值，以下显示并编辑 {variables.stateKey} 中的原值。</p>}
      {!variables.rows.length ? <p>此模板未声明变量。</p> : <div className="original-template-variable-list">
        {variables.rows.map((variable: any, index: number) => <div className="original-template-variable" key={variable.name} data-template-variable={variable.name}>
          <strong className="original-ws-code">{variable.name}</strong>
          <label htmlFor={`${id}-variable-${index}-initial`}>初值（JSON）
            <textarea id={`${id}-variable-${index}-initial`} className="form-textarea original-ws-code" rows={2} spellCheck={false} disabled={locked}
              value={initialInputs[variable.name] ?? (variable.present ? json(variable.value) : '')} placeholder={variable.present ? undefined : '未声明初值'}
              onChange={event => {
                const text = event.target.value; setInitialInputs(previous => ({ ...previous, [variable.name]: text }));
                try { setMeta(json(changeTemplateVariable(parsedMetadata, variable.name, 'value', JSON.parse(text)))); } catch { /* Keep incomplete JSON in the input until the author applies or corrects it. */ }
                changed();
              }} />
          </label>
          {variable.editableDescription ? <label htmlFor={`${id}-variable-${index}-description`}>说明
            <textarea id={`${id}-variable-${index}-description`} className="form-textarea" rows={2} disabled={locked} value={variable.description} placeholder="未声明说明"
              onChange={event => { setMeta(json(changeTemplateVariable(parsedMetadata, variable.name, 'description', event.target.value))); changed(); }} />
          </label> : <p className="od-ws-field-hint">说明见下方原文。</p>}
        </div>)}
      </div>}
      {variables.prose !== null && <label htmlFor={`${id}-schema`}>变量说明（原文）
        <textarea id={`${id}-schema`} className="form-textarea" rows={5} disabled={locked} value={variables.prose}
          onChange={event => { setMeta(json({ ...parsedMetadata, variableSchema: event.target.value })); changed(); }} />
      </label>}
    </section>}
    <label htmlFor={`${id}-html`}>完整 HTML（含 CSS 与脚本）
      <textarea id={`${id}-html`} className="form-textarea original-ws-code" rows={16} spellCheck={false} disabled={locked} value={html} onChange={event => { setHtml(event.target.value); changed(); }} />
    </label>
    <p className="od-ws-field-hint">只编辑源代码，不在工坊运行脚本。原有样式、脚本和扩展元数据随原卡导出。</p>
    <details><summary>完整模板元数据 JSON</summary>
      <label htmlFor={`${id}-meta`}>模板元数据 JSON
        <textarea id={`${id}-meta`} className="form-textarea original-ws-code" rows={8} spellCheck={false} disabled={locked || invalidInitial} value={meta} onChange={event => { setMeta(event.target.value); setInitialInputs({}); changed(); }} />
      </label>
      {invalidInitial && <p role="status">先补全初值 JSON，再编辑完整元数据。</p>}
    </details>
    {error && <p role="alert">修改尚未应用：{error}</p>}
    <div className="original-ws-controls">
      <button type="button" className="mrs-primary" disabled={locked || !pending} onClick={apply}>应用到草稿</button>
      <button type="button" className="mrs-quiet" disabled={locked || !pending} onClick={() => { setHtml(row[htmlKey] ?? ''); setMeta(json(metadata)); setInitialInputs({}); setPending(false); onPending(false); setError(null); }}>丢弃本段修改</button>
      {pending && <span role="status">本段尚未应用，导出已暂停</span>}
    </div>
  </section>;
}

function OriginalWorkshopPanel({ draft, pngAvailable = false, onExport, onSave, savedDraftRevision, onPendingChange, active = true, focus = 'ui' }: OriginalWorkshopPanelProps) {
  const [snapshot, setSnapshot] = useState(draft.snapshot), [pending, setPendingState] = useState(false), [busy, setBusy] = useState(false);
  const setPending = (value: boolean) => { setPendingState(value); onPendingChange?.(value); };
  const [error, setError] = useState<string | null>(null), [notice, setNotice] = useState(''), [section, setSection] = useState('extensions');
  const [container, setContainer] = useState(0), [selected, setSelected] = useState(0), id = useId();
  useEffect(() => { if (active && !pending) setSnapshot(draft.snapshot()); }, [active, draft, pending]);
  const locked = busy, rph = draft.runtimeId === 'rph', body = originalCardBodyPath(snapshot.card);
  const paths = rph ? originalUiTemplatePaths(snapshot.card) : [], path = paths[container] ?? [...body, 'uiTemplates'];
  const rows = rph ? readOriginalDraftSection(snapshot, 'card', path) ?? [] : [];
  const helper = readOriginalDraftSection(snapshot, 'card', [...body, 'extensions', 'tavern_helper']);
  const refresh = async (next: Snapshot) => {
    setSnapshot(next); setPending(false); setError(null);
    if (!onSave) { setNotice('已应用到草稿，原卡未改动'); return; }
    setBusy(true); setNotice('未保存');
    try { await onSave(next); setNotice('已保存'); }
    catch (cause) { setError(`保存失败：${message(cause)}`); }
    finally { setBusy(false); }
  };
  const run = (action: () => Snapshot) => { try { void refresh(action()); } catch (cause) { setError(message(cause)); } };
  const exportFile = async (format: 'json' | 'png', target: 'card' | 'preset') => {
    setBusy(true); setError(null); setNotice('');
    try { await onExport({ snapshot: draft.snapshot(), format, target }); setNotice('导出已完成，原卡未改动'); }
    catch (cause) { setError(`导出失败：${message(cause)}`); }
    finally { setBusy(false); }
  };
  const allSections = [
    { id: 'extensions', label: '全部 extensions', target: 'card' as const, path: [...body, 'extensions'] },
    ...(Array.isArray(helper) ? [
      { id: 'helper', label: '酒馆助手 · 旧状态结构', target: 'card' as const, path: [...body, 'extensions', 'tavern_helper'] },
    ] : [
      { id: 'variables', label: '酒馆助手 · 变量状态', target: 'card' as const, path: [...body, 'extensions', 'tavern_helper', 'variables'] },
      { id: 'scripts', label: '酒馆助手 · 脚本与状态栏', target: 'card' as const, path: [...body, 'extensions', 'tavern_helper', 'scripts'] },
    ]),
    ...['TavernHelper_scripts', 'TavernHelper_characterScriptVariables'].filter(key => Object.hasOwn(readOriginalDraftSection(snapshot, 'card', [...body, 'extensions']) ?? {}, key))
      .map(key => ({ id: key, label: `旧状态块 · ${key}`, target: 'card' as const, path: [...body, 'extensions', key] })),
    ...(snapshot.preset ? Object.keys(snapshot.preset).map(key => ({ id: `preset:${key}`, label: `预设 · ${key}`, target: 'preset' as const, path: [key] })) : []),
  ];
  const sections = allSections.filter(item => (item.target === 'preset') === (focus === 'preset'));
  const current = sections.find(item => item.id === section) ?? sections[0];
  return <section className="original-ws-panel od-stack" data-region="original-card-workshop" data-runtime={draft.runtimeId} aria-label={`${rph ? '旧卡兼容' : 'SillyTavern'} 原卡草稿工坊`}>
    <header><h3>{rph ? 'UI 模板' : focus === 'preset' ? '预设' : 'UI 模板与变量'}</h3><p className="od-ws-field-hint">{onSave ? '应用后保存到作品工作副本，重开仍保留。' : '编辑工作副本，完成后下载完整原卡。'}</p></header>
    {rph ? <>
      <div className="original-ws-controls">
        {paths.length > 1 && <label htmlFor={`${id}-container`}>原模板容器<select id={`${id}-container`} className="form-input" disabled={locked || pending} value={container} onChange={event => { setContainer(Number(event.target.value)); setSelected(0); }}>{paths.map((item, index) => <option key={item.join('.')} value={index}>{item.join('.')}</option>)}</select></label>}
        {rows.length > 0 && <label htmlFor={`${id}-template`}>模板<select id={`${id}-template`} className="form-input" disabled={locked || pending} value={Math.min(selected, rows.length - 1)} onChange={event => setSelected(Number(event.target.value))}>{rows.map((row: any, index: number) => <option key={index} value={index}>{row?.name ?? row?.id ?? `模板 ${index + 1}`}</option>)}</select></label>}
        <button type="button" className="mrs-quiet" disabled={locked || pending} onClick={() => { run(() => draft.addUiTemplate({ path })); setSelected(rows.length); }}>新增 UI 模板</button>
      </div>
      {isObject(rows[selected]) ? <TemplateEditor key={`${snapshot.revision}:${container}:${selected}`} row={rows[selected]} locked={locked} onPending={setPending} onApply={patch => refresh(draft.updateUiTemplate({ path, index: selected, patch }))} />
        : rows.length ? <StructuredJsonEditor key={`${snapshot.revision}:${container}`} label="UI 模板容器" value={rows} locked={locked} onPending={setPending} onApply={value => refresh(draft.replaceSection({ path, value }))} /> : <p>原卡尚无 UI 模板。新增后可编辑完整 HTML 和元数据。</p>}
    </> : <>
      {current && <>
        <label htmlFor={`${id}-section`}>编辑内容<select id={`${id}-section`} className="form-input" disabled={locked || pending} value={current.id} onChange={event => setSection(event.target.value)}>{sections.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
        <StructuredJsonEditor key={`${snapshot.revision}:${current.id}`} label={current.label} value={readOriginalDraftSection(snapshot, current.target, current.path)} locked={locked} onPending={setPending} onApply={value => refresh(draft.replaceSection({ target: current.target, path: current.path, value }))} />
      </>}
      {focus === 'preset' && !snapshot.preset && <p className="od-ws-field-hint">尚未选择独立预设文件。预设不会自动写入原卡。</p>}
    </>}
    <footer className="original-ws-controls" aria-label="下载原卡草稿">
      {onSave && <><button type="button" className="mrs-primary" disabled={busy || pending || snapshot.revision === savedDraftRevision} onClick={() => void refresh(draft.snapshot())}>应用到作品</button>
        <span role="status">{busy ? '正在处理…' : pending || snapshot.revision !== savedDraftRevision ? '未保存' : '已保存'}</span></>}
      <button type="button" className="mrs-primary" disabled={busy || pending} onClick={() => void exportFile('json', 'card')}>导出原卡 JSON</button>
      {pngAvailable && <button type="button" className="mrs-quiet" disabled={busy || pending} onClick={() => void exportFile('png', 'card')}>导出原卡 PNG</button>}
      {snapshot.preset && <button type="button" className="mrs-quiet" disabled={busy || pending} onClick={() => void exportFile('json', 'preset')}>导出预设 JSON</button>}
      {!pngAvailable && <span>PNG 导出需要原卡图片</span>}
      {busy && <span role="status">正在导出…</span>}
    </footer>
    {error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
  </section>;
}

/** Use beside the mature basic/detail/worldbook/regex editor, not its original-card Save. */
export function RphOriginalWorkshopPanel(props: OriginalWorkshopPanelProps) {
  if (props.draft.runtimeId !== 'rph') throw new Error('旧卡面板需要旧卡草稿');
  return <OriginalWorkshopPanel key={props.draft.id} {...props} />;
}
export function SillyTavernOriginalWorkshopPanel(props: OriginalWorkshopPanelProps) {
  if (props.draft.runtimeId !== 'sillytavern') throw new Error('SillyTavern 面板需要 SillyTavern 草稿');
  return <OriginalWorkshopPanel key={props.draft.id} {...props} />;
}
