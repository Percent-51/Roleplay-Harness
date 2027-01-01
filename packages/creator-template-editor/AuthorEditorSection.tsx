import { useEffect, useId, useState, useSyncExternalStore } from 'react';
import { createAuthorEditorController } from './author-editor-controller.mjs';
import { AG_FIELD_LABELS, AG_ROLE_COPY, addAgPersonOperations, removeAgPersonOperations, movePersonOperations } from './ag-author-forms.mjs';

type Controller = ReturnType<typeof createAuthorEditorController>;
type Schema = { type?: string | string[]; properties?: Record<string, Schema>; items?: Schema; enum?: any[]; required?: string[] };
type ValueProps = { value: any; schema?: Schema; label: string; disabled?: boolean; path: string; onChange: (value: any) => void };
const title = (key: string, ag = false) => ag ? AG_FIELD_LABELS[key] ?? key : key;
const same = (a: any, b: any) => JSON.stringify(a) === JSON.stringify(b);
const lines = (value: string) => value === '' ? [] : value.split('\n');
const isObject = (value: any) => value !== null && typeof value === 'object' && !Array.isArray(value);

// Recursive value controls use ordinary inputs, never JSON/source-code editing.
function ValueEditor({ value, schema = {}, label, disabled, path, onChange }: ValueProps) {
  const id = useId();
  const declared = Array.isArray(schema.type) ? schema.type : [schema.type];
  const type = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
  if (value === undefined && declared.includes('boolean')) return <label>{label}<select data-value-path={path} value="" disabled={disabled}
    onChange={event => { if (event.target.value) onChange(event.target.value === 'yes'); }}>
    <option value="">未设置</option><option value="yes">是</option><option value="no">否</option></select></label>;
  if (value === undefined && declared.some(value => value === 'number' || value === 'integer')) return <label>{label}<input data-value-path={path}
    type="number" value="" disabled={disabled} step={declared.includes('integer') ? '1' : 'any'} onChange={event => {
      if (event.target.value !== '' && Number.isFinite(Number(event.target.value))) onChange(Number(event.target.value));
    }} /></label>;
  if (value === undefined && (declared.includes('array') || declared.includes('object'))) return <div>{label}：未设置
    <button type="button" disabled={disabled} onClick={() => onChange(declared.includes('array') ? [] : {})}>
      {declared.includes('array') ? '创建空列表' : '填写此项'}</button></div>;
  if (schema.enum && schema.enum.every(item => item === null || ['string', 'number', 'boolean'].includes(typeof item))) return <label>
    {label}<select id={id} data-value-path={path} value={String(schema.enum.findIndex(item => same(item, value)))} disabled={disabled}
      onChange={event => onChange(schema.enum![Number(event.target.value)])}>
      {schema.enum.map((item, index) => <option key={index} value={String(index)}>{item === null ? '无值' : String(item)}</option>)}
    </select></label>;
  if (type === 'boolean') return <label><input type="checkbox" data-value-path={path} checked={value} disabled={disabled}
    onChange={event => onChange(event.target.checked)} />{label}</label>;
  if (type === 'number') return <label>{label}<input type="number" data-value-path={path} value={String(value)} disabled={disabled}
    step={declared.includes('integer') ? '1' : 'any'} onChange={event => {
      const raw = event.target.value; if (raw !== '' && Number.isFinite(Number(raw))) onChange(Number(raw));
    }} /></label>;
  if (type === 'string' || value === undefined) return <label>{label}<textarea data-value-path={path} value={value ?? ''}
    rows={label.includes('正文') || label.includes('人设') ? 5 : 2} disabled={disabled} onChange={event => onChange(event.target.value)} /></label>;
  if (type === 'null') return <div><span>{label}：无值</span>{declared.includes('string') && <button type="button" disabled={disabled}
    onClick={() => onChange('')}>填写文字</button>}</div>;
  if (Array.isArray(value)) return <fieldset disabled={disabled} data-list-path={path}><legend>{label}</legend>
    {value.length === 0 && <p>暂无条目</p>}
    {value.map((item, index) => <div key={index} className="rpw-list-row">
      <ValueEditor value={item} schema={schema.items} label={`${label} ${index + 1}`} disabled={disabled}
        path={`${path}/${index}`} onChange={next => onChange(value.map((old, at) => at === index ? next : old))} />
      <div className="rpw-row-actions"><button type="button" disabled={disabled || index === 0} aria-label={`${label}第${index + 1}项上移`}
        onClick={() => { const next = [...value]; [next[index - 1], next[index]] = [next[index], next[index - 1]]; onChange(next); }}>上移</button>
        <button type="button" disabled={disabled} aria-label={`移除${label}第${index + 1}项`} onClick={() => onChange(value.filter((_, at) => at !== index))}>移除</button></div>
    </div>)}
    {schema.items?.type === 'string' && <button type="button" disabled={disabled} onClick={() => onChange([...value, ''])}>添加{label}</button>}
    {!schema.items && <p className="rpw-support-note">新增条目的结构尚未声明；已有内容保留。</p>}
  </fieldset>;
  if (isObject(value)) return <fieldset disabled={disabled}><legend>{label}</legend>{[...new Set([...Object.keys(value), ...Object.keys(schema.properties ?? {})])].map(key => <ValueEditor
    key={key} value={value[key]} schema={schema.properties?.[key]} label={title(key, true)} disabled={disabled}
    path={`${path}/${key}`} onChange={next => onChange({ ...value, [key]: next })} />)}</fieldset>;
  return <p>{label}：当前类型尚未接入编辑组件。</p>;
}

function PersonCreation({ controller, disabled }: { controller: Controller; disabled: boolean }) {
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ id: '', name: '', motive: '', oldPromise: '', knowledge: '', persona: '', initialKnowledge: '', present: '', trust: '' });
  const put = (key: string, value: string) => setForm(current => ({ ...current, [key]: value }));
  if (!open) return <button type="button" data-action="new-person" disabled={disabled} onClick={() => setOpen(true)}>新增人物</button>;
  return <fieldset disabled={disabled} data-region="new-person"><legend>新增人物及开局状态</legend>
    {(['name', 'motive', 'oldPromise', 'knowledge', 'persona', 'initialKnowledge'] as const).map(key => <label key={key}>
      {key === 'initialKnowledge' ? '开局知识（每行一项，可留空）' : key === 'knowledge' ? '人物已知信息（每行一项，可留空）' : title(key, true)}
      <textarea data-new-person={key} rows={key === 'persona' ? 5 : 2} value={form[key]} onChange={event => put(key, event.target.value)} />
    </label>)}
    <label>开局是否在场<select data-new-person="present" value={form.present} onChange={event => put('present', event.target.value)}>
      <option value="">请选择</option><option value="yes">在场</option><option value="no">不在场</option>
    </select></label>
    <label>开局信任值<input type="number" step="any" data-new-person="trust" value={form.trust} onChange={event => put('trust', event.target.value)} /></label>
    <details><summary>内部标识（必填，创建后不变）</summary><label>内部标识<input data-new-person="id" value={form.id}
      onChange={event => put('id', event.target.value)} /></label></details>
    <div className="rpw-row-actions"><button type="button" data-action="add-person" onClick={() => {
      try {
        controller.edit(addAgPersonOperations(controller.getSnapshot(), { ...form,
          knowledge: lines(form.knowledge), initialKnowledge: lines(form.initialKnowledge),
          present: form.present === 'yes' ? true : form.present === 'no' ? false : undefined,
          trust: form.trust.trim() === '' ? undefined : Number(form.trust) }));
        setOpen(false); setForm({ id: '', name: '', motive: '', oldPromise: '', knowledge: '', persona: '', initialKnowledge: '', present: '', trust: '' });
      } catch (error) { controller.reportError(error); }
    }}>加入本次修改</button><button type="button" onClick={() => setOpen(false)}>取消新增</button></div>
  </fieldset>;
}

function ModuleEditor({ module, controller, snapshot, disabled }: any) {
  const row = snapshot.draftModules.find((entry: any) => entry.moduleId === module.moduleId);
  const [chosen, setChosen] = useState<string | null>(null);
  if (!row) return <p>尚未读到此模块。</p>;
  const ag = module.typeId?.startsWith('ag.');
  const isAgPeople = snapshot.descriptor.adapterId === 'ag-six-role-editor' && snapshot.descriptor.adapterVersion === '1'
    && module.moduleId === 'people' && module.typeId === 'ag.people' && module.typeVersion === '1';
  const collection = module.kind === 'collection'; const people = collection ? row.value : [];
  const item = collection ? people.find((person: any) => person[module.idField] === chosen) ?? people[0] : row.value;
  const editable = !disabled && row.editability !== false && module.editable !== false;
  const shape = collection ? module.schema.items : module.schema;
  const sharedBy = snapshot.descriptor.layout.pages.filter((page: any) => page.moduleIds.includes(module.moduleId)).map((page: any) => page.label ?? page.id);
  return <section className="rpw-module" data-module={module.moduleId} aria-label={module.label ?? module.moduleId}>
    <h4>{module.label ?? module.moduleId}</h4>
    {sharedBy.length > 1 && <p className="rpw-support-note">共用资料 · {sharedBy.join('、')} 使用同一份内容</p>}
    {collection && <div className="rpw-person-list" aria-label="人物选择">{people.map((person: any, index: number) => <div key={person[module.idField]}>
      <button type="button" data-person-id={person[module.idField]} aria-pressed={person === item} disabled={disabled}
        onClick={() => setChosen(person[module.idField])}>{person.name ?? person[module.idField]}</button>
      {isAgPeople && <span className="rpw-row-actions"><button type="button" disabled={!editable || index === 0}
        aria-label={`${person.name}上移`} onClick={() => controller.edit(movePersonOperations(snapshot, module, person.id, -1))}>上移</button>
        <button type="button" disabled={!editable || index === people.length - 1} aria-label={`${person.name}下移`}
          onClick={() => controller.edit(movePersonOperations(snapshot, module, person.id, 1))}>下移</button>
        <button type="button" disabled={!editable} aria-label={`删除${person.name}`} onClick={() => {
          try { controller.edit(removeAgPersonOperations(snapshot, person.id)); } catch (error) { controller.reportError(error); }
        }}>删除</button></span>}
    </div>)}</div>}
    {item && module.fields.filter((field: any) => !collection || field.key !== module.idField).map((field: any) => <div key={field.fieldId}><ValueEditor
      label={field.label ?? title(field.key, ag)} value={item[field.key]} schema={shape.properties?.[field.key]}
      disabled={!editable || field.readOnly === true} path={`${module.moduleId}/${collection ? item[module.idField] + '/' : ''}${field.fieldId}`}
      onChange={value => controller.setField(module.moduleId, field.fieldId, value, collection ? item[module.idField] : undefined)} />
      {editable && !field.readOnly && !(shape.required ?? []).includes(field.key) && Object.hasOwn(item, field.key) && <button type="button"
        aria-label={`移除可选字段${field.label ?? title(field.key, ag)}`} onClick={() => controller.edit([{ op: 'unset-field', moduleId: module.moduleId,
          ...(collection ? { itemId: item[module.idField] } : {}), fieldId: field.fieldId }])}>移除可选字段</button>}
      {editable && !field.readOnly && item[field.key] !== null && (shape.properties?.[field.key]?.type === 'null' || shape.properties?.[field.key]?.type?.includes?.('null'))
        && <button type="button" onClick={() => controller.setField(module.moduleId, field.fieldId, null, collection ? item[module.idField] : undefined)}>设为无值</button>}
    </div>)}
    {isAgPeople && <PersonCreation controller={controller} disabled={!editable} />}
  </section>;
}

function ReadValue({ value, exists = true }: { value: any; exists?: boolean }) {
  if (!exists) return <span>未设置</span>;
  if (value === null) return <span>无值</span>;
  if (typeof value === 'boolean') return <span>{value ? '是' : '否'}</span>;
  if (Array.isArray(value)) return <ul>{value.map((item, index) => <li key={index}><ReadValue value={item} /></li>)}</ul>;
  if (isObject(value)) return <dl>{Object.entries(value).map(([key, item]) => <div key={key}><dt>{title(key, true)}</dt><dd><ReadValue value={item} /></dd></div>)}</dl>;
  return <span className="rpw-read-text">{String(value)}</span>;
}

export function AuthorEditorView({ controller }: { controller: Controller }) {
  const snapshot = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
  const [pageId, setPageId] = useState<string | null>(null);
  const sectionId = useId();
  const run = (fn: () => any) => { try { const value = fn(); if (value?.catch) void value.catch((error: any) => controller.reportError(error)); } catch (error) { controller.reportError(error); } };
  const descriptor = snapshot.descriptor; const state = snapshot.state;
  const page = descriptor?.layout.pages.find((entry: any) => entry.id === pageId) ?? descriptor?.layout.pages[0];
  const uncertain = state?.status === 'commit_unknown'; const locked = snapshot.busy || uncertain || snapshot.viewStale || ['closed', 'closing'].includes(state?.status);
  const proposal = state?.proposal; const currentPreview = proposal && same(proposal.operations, snapshot.operations);
  const roleCopy = descriptor?.template.id === 'ag-template' && page ? AG_ROLE_COPY[page.id] : null;
  return <section className="rpw-author-editor" aria-labelledby={sectionId} aria-busy={snapshot.busy}>
    <header><h2 id={sectionId}>编辑作品内容</h2>{state && <p>已确认工程版本 {state.version} · {snapshot.operations.length ? '有未确认修改' : '当前内容已读取'}</p>}</header>
    {snapshot.error && <div role="alert" data-region="editor-error"><p>{snapshot.error.message}</p>
      <small>{snapshot.error.code}{snapshot.error.detail?.location ? ` · ${snapshot.error.detail.location}` : ''}</small></div>}
    {snapshot.notice && <p role="status">{snapshot.notice}</p>}
    {!descriptor && <p>{snapshot.busy ? '正在读取作品内容…' : '未读到作品。请检查作者权限或重新打开工程。'}</p>}
    {descriptor && <>
      <nav aria-label="模板职责">{descriptor.layout.pages.map((entry: any) => <button type="button" key={entry.id}
        data-page={entry.id} aria-pressed={entry.id === page.id} onClick={() => setPageId(entry.id)}>{entry.label ?? entry.id}</button>)}</nav>
      <section aria-label={page.label ?? page.id}>
        <h3>职责与要求</h3><p>{roleCopy?.purpose ?? page.description ?? '按本模板声明组织的作品内容。'}</p>
        <h3>使用的资料</h3>
        {page.moduleIds.map((id: string) => <ModuleEditor key={`${page.id}/${id}`} module={descriptor.modules.find((module: any) => module.moduleId === id)}
          controller={controller} snapshot={snapshot} disabled={locked} />)}
        <h3>协作与输出</h3><p>{roleCopy?.output ?? '模块修改通过下方差异预览和作者确认保存；运行版本生成另走原有入口。'}</p>
      </section>
      {proposal && <section data-region="editor-differences" aria-label="本次修改差异"><h3>{currentPreview ? '请核对本次修改' : '内容已修改，请重新预览差异'}</h3>
        {proposal.differences.map((diff: any, index: number) => <div className="rpw-difference" key={index}>
          <h4>{descriptor.modules.find((module: any) => module.moduleId === diff.moduleId)?.label ?? diff.moduleId}
            {diff.fieldId ? ` · ${title(diff.fieldId, descriptor.template.id === 'ag-template')}` : ` · ${{ 'insert-item': '新增成员', 'remove-item': '删除成员', 'move-item': '调整顺序' }[diff.op] ?? diff.op}`}</h4>
          <div className="rpw-diff-columns"><div><h5>修改前</h5><ReadValue value={diff.before} exists={diff.beforeExists ?? true} /></div>
            <div><h5>修改后</h5><ReadValue value={diff.after} exists={diff.afterExists ?? true} /></div></div>
          {diff.related.length > 0 && <p>同时调整 {diff.related.length} 处资料引用，保持原来指向的人物。</p>}
        </div>)}
      </section>}
      <footer className="rpw-editor-actions">
        {snapshot.viewStale && !uncertain ? <button type="button" disabled={snapshot.busy} data-action="refresh-confirmed" onClick={() => run(() => controller.refreshConfirmed())}>重新读取已确认内容</button>
          : uncertain ? <button type="button" disabled={snapshot.busy} data-action="reconcile" onClick={() => run(() => controller.reconcile())}>核对保存结果</button>
          : <><button type="button" disabled={locked || !snapshot.operations.length} data-action="preview" onClick={() => run(() => controller.preview())}>查看修改差异</button>
            <button type="button" disabled={locked || !currentPreview} data-action="confirm" onClick={() => run(() => controller.confirm())}>确认保存工程修改</button>
            <button type="button" disabled={locked || (!snapshot.operations.length && !proposal)} data-action="discard" onClick={() => run(() => controller.discard())}>放弃未确认修改</button></>}
      </footer>
    </>}
  </section>;
}

export function AuthorEditorSection({ port }: { port: any }) {
  const [active, setActive] = useState<{ port: any; controller: Controller } | null>(null);
  useEffect(() => {
    const controller = createAuthorEditorController({ port });
    setActive({ port, controller }); void controller.load();
    return () => controller.dispose();
  }, [port]);
  // A new project port must never render or edit the previous project's content.
  return active?.port === port ? <AuthorEditorView controller={active.controller} /> : <p>正在打开作者编辑面板…</p>;
}
