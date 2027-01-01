import { useEffect, useId, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { NativeSettingsOperations } from './NativeSettingsOperations.tsx';
import type { NativeSettingsOperationService } from './NativeSettingsOperations.tsx';
import styles from './NativeRuntimeSettings.css';

export type NativeSettingsScope = { instanceId: string; runtimeId: 'rph' | 'sillytavern'; kind: 'settings'; workId: null; sessionId: null };
type Field = { id: string; present: boolean; value?: unknown; writable: boolean };
export type NativeSettingsDto = { contract: 'native-editing@1'; scope: NativeSettingsScope; revision: string; fields: Field[];
  capabilities: { fields: Record<string, boolean>; operations: Record<string, boolean> } };
type Change = { id: string; value: unknown } | { id: string; delete: true };
export type NativeSettingsService = { read(scope: NativeSettingsScope): Promise<NativeSettingsDto>;
  save(input: { scope: NativeSettingsScope; revision: string; changes: Change[] }): Promise<NativeSettingsDto> };
type Group = 'models' | 'sampling' | 'rules';
type Definition = { id: string; label: string; type: 'string' | 'number' | 'boolean' | 'collection'; group: Group };
type Draft = { present: boolean; value?: unknown };
type Resolution = { committed: boolean; latest?: NativeSettingsDto; choices: Record<string, 'mine' | 'stored'> };
const common: Definition[] = [
  { id: 'temperature', label: '温度', type: 'number', group: 'sampling' },
  { id: 'contextSize', label: '上下文长度', type: 'number', group: 'sampling' },
  { id: 'stream', label: '流式输出', type: 'boolean', group: 'sampling' },
];
const definition = (id: string, label: string, type: Definition['type'], group: Group): Definition => ({ id, label, type, group });
const rph: Definition[] = [
  ...[['model', '主模型'], ['qualityModel', '质量模型'], ['balancedModel', '均衡模型'], ['fastModel', '快速模型'], ['visionModel', '视觉模型'], ['uiTemplateModel', 'UI 模板模型']].map(([id, label]) => definition(id, label, 'string', 'models')),
  ...common, definition('uiTemplateEnabled', '启用 UI 模板', 'boolean', 'sampling'), definition('uiTemplateMainModelAnalysis', '主模型分析 UI 模板', 'boolean', 'sampling'),
  definition('worldbook', '全局世界书', 'collection', 'rules'), definition('regex', '全局正则', 'collection', 'rules'), definition('presets', '预设启用列表', 'collection', 'rules'),
];
const stModels = ['openai', 'claude', 'google', 'vertexai', 'openrouter', 'custom', 'deepseek', 'ai21', 'mistralai', 'cohere', 'perplexity', 'groq', 'chutes', 'siliconflow', 'minimax', 'electronhub', 'nanogpt', 'aimlapi', 'xai', 'pollinations', 'moonshot', 'fireworks', 'cometapi', 'zai', 'workers_ai', 'azure_openai'];
const st: Definition[] = [...stModels.map(id => definition(`${id}_model`, `${id} 模型`, 'string', 'models')), ...common,
  definition('maxTokens', '最大输出长度', 'number', 'sampling'), definition('worldbookDepth', '世界书扫描深度', 'number', 'rules')];
const groups: { id: Group; label: string }[] = [{ id: 'models', label: '模型槽位' }, { id: 'sampling', label: '生成参数' }, { id: 'rules', label: '世界书与正则' }];
const equal = (a: unknown, b: unknown): boolean => {
  if (Object.is(a, b)) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every(key => Object.hasOwn(b, key) && equal((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]));
};
const fieldDraft = (field: Field, def?: Definition): Draft => ({ present: field.present,
  ...(field.present ? { value: def?.type === 'number' ? String(field.value) : structuredClone(field.value) } : {}) });
const writable = (dto: NativeSettingsDto, field: Field) => field.writable === true && dto.capabilities.fields[field.id] === true;
const display = (draft?: Draft) => !draft?.present ? '未设置' : typeof draft.value === 'boolean' ? draft.value ? '开启' : '关闭'
  : typeof draft.value === 'object' ? JSON.stringify(draft.value, null, 2) : String(draft.value);
function collect(dto: NativeSettingsDto, drafts: Record<string, Draft>, definitions: Definition[]) {
  const changes: Change[] = [], errors: Record<string, string> = {};
  for (const field of dto.fields) {
    const draft = drafts[field.id], def = definitions.find(row => row.id === field.id);
    if (!draft || !def || !writable(dto, field)) continue;
    if (equal(draft, fieldDraft(field, def))) continue;
    if (!draft.present) { if (field.present) changes.push({ id: field.id, delete: true }); continue; }
    let value = draft.value;
    if (def.type === 'number') {
      if (typeof value !== 'string' || value.trim() === '' || !Number.isFinite(Number(value))) { errors[field.id] = '请输入有效数值。'; continue; }
      value = Number(value);
    }
    if (!field.present || !equal(value, field.value)) changes.push({ id: field.id, value });
  }
  return { changes, errors };
}
function validateDto(value: NativeSettingsDto, scope: NativeSettingsScope) {
  if (value?.contract !== 'native-editing@1' || !equal(value.scope, scope) || !value.revision || !Array.isArray(value.fields)) throw new Error('原设置返回了不同范围，未采用这份结果。');
  return value;
}

export function NativeRuntimeSettings({ service, scope, onOpenNative, operationService }: {
  service: NativeSettingsService; scope: NativeSettingsScope; onOpenNative?: () => void; operationService?: NativeSettingsOperationService;
}) {
  const uid = useId(), key = JSON.stringify(scope), definitions = scope.runtimeId === 'rph' ? rph : st;
  const [dto, setDto] = useState<NativeSettingsDto>();
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [group, setGroup] = useState<Group>('models');
  const [busy, setBusy] = useState(false), [notice, setNotice] = useState(''), [error, setError] = useState('');
  const [resolution, setResolution] = useState<Resolution>();
  const epoch = useRef(0), pending = useRef<object | null>(null);
  const state = dto ? collect(dto, drafts, definitions) : { changes: [], errors: {} };
  const operationBlock = useRef('');
  operationBlock.current = !dto ? '先读取原底座设置，再使用预设与规则。'
    : resolution ? '先读取当前实存并完成比较，再操作预设与规则。'
    : state.changes.length || Object.keys(state.errors).length ? '先保存或撤销字段草稿，再操作预设与规则。' : '';
  const adopt = (next: NativeSettingsDto) => { setDto(next); setDrafts(Object.fromEntries(next.fields.map(field => [field.id, fieldDraft(field, definitions.find(def => def.id === field.id))]))); };
  const run = async (operation: (current: () => boolean) => Promise<void>) => {
    if (pending.current) return;
    const token = {}, generation = epoch.current; pending.current = token; setBusy(true);
    const current = () => epoch.current === generation && pending.current === token;
    try { await operation(current); }
    catch { if (current()) setError('原设置暂时不可用。草稿仍保留，请重新读取确认。'); }
    finally { if (current()) { pending.current = null; setBusy(false); } }
  };
  useEffect(() => {
    epoch.current++; pending.current = null; setDto(undefined); setDrafts({}); setResolution(undefined); setNotice(''); setError('');
    void run(async current => {
      try { const next = validateDto(await service.read(scope), scope); if (current()) adopt(next); }
      catch { if (current()) setError('未能读取原底座设置。请重新读取。'); }
    });
    return () => { epoch.current++; pending.current = null; };
  }, [service, key]);
  const edit = (id: string, draft: Draft) => { if (pending.current) return; operationBlock.current = '先保存或撤销字段草稿，再操作预设与规则。'; setDrafts(before => ({ ...before, [id]: draft })); setNotice(''); setError(''); };
  const beginOperation = () => {
    if (pending.current || operationBlock.current) return null;
    const token = {}, generation = epoch.current; pending.current = token; setBusy(true);
    return () => { if (epoch.current === generation && pending.current === token) { pending.current = null; setBusy(false); } };
  };
  const save = (event: FormEvent) => {
    event.preventDefault();
    if (!dto || resolution || !state.changes.length || Object.keys(state.errors).length) return;
    void run(async current => {
      setNotice(''); setError('');
      try {
        const next = validateDto(await service.save({ scope: dto.scope, revision: dto.revision, changes: state.changes }), dto.scope);
        if (current()) { adopt(next); setNotice('已保存到原底座。'); }
      } catch (failure) {
        if (!current()) return;
        const code = (failure as { code?: string })?.code;
        if ((failure as { committed?: boolean })?.committed === true) {
          setResolution({ committed: true, choices: {} }); setError('保存已提交，原底座采用的值需要确认。请读取当前实存，与草稿比较。');
        } else if (code === 'NATIVE_EDIT_CONFLICT' || code === 'RPH_STORE_READ_CHANGED' || code?.includes('CONFLICT')) {
          setResolution({ committed: false, choices: {} }); setError('原设置已被其他操作修改。草稿已保留，请先读取最新并比较。');
        } else {
          setResolution({ committed: false, choices: {} }); setError('原底座未确认保存结果。草稿已保留，请重新读取确认后再决定。');
        }
      }
    });
  };
  const reload = () => void run(async current => {
    try {
      const next = validateDto(await service.read(scope), scope);
      if (!current()) return;
      if (resolution || state.changes.length || Object.keys(state.errors).length) {
        setResolution({ committed: resolution?.committed ?? false, latest: next, choices: {} }); setError('');
      } else { adopt(next); setError(''); setNotice('已读取原底座当前设置。'); }
    } catch { if (current()) setError(resolution?.committed ? '保存已提交，但暂时无法读取当前实存。草稿仍保留。' : '未能读取最新设置。草稿仍保留。'); }
  });
  const editedIds = dto ? definitions.filter(def => drafts[def.id] && !equal(drafts[def.id], fieldDraft(dto.fields.find(field => field.id === def.id) ?? { id: def.id, present: false, writable: false }, def))).map(def => def.id) : [];
  const acceptComparison = () => {
    const latest = resolution?.latest;
    if (!latest || editedIds.some(id => !resolution.choices[id])) return;
    const nextDrafts = Object.fromEntries(latest.fields.map(field => [field.id, fieldDraft(field, definitions.find(def => def.id === field.id))]));
    for (const id of editedIds) if (resolution.choices[id] === 'mine') {
      const field = latest.fields.find(row => row.id === id);
      if (field && writable(latest, field)) nextDrafts[id] = drafts[id];
    }
    setDto(latest); setDrafts(nextDrafts); setResolution(undefined); setError(''); setNotice('已采用比较结果。保留的修改仍需点击保存。');
  };
  const locked = busy || Boolean(resolution);
  const renderField = (def: Definition, field: Field) => {
    const draft = drafts[def.id] ?? fieldDraft(field, def), allowed = writable(dto!, field), id = `${uid}-${def.id}`;
    const validOriginalType = !field.present || (def.type === 'collection' ? field.value !== null && typeof field.value === 'object'
      : def.type === 'number' ? typeof field.value === 'number' && Number.isFinite(field.value) : typeof field.value === def.type);
    if (!validOriginalType) return <div className="nrs-field" key={def.id}><strong>{def.label}</strong><p>原字段类型与此控件不同，请用原生设置编辑。</p></div>;
    if (def.type === 'collection') return <section key={def.id} className="nrs-rule-section" aria-label={def.label}>
      <h3>{def.label}</h3>
      {!draft.present ? <p>未设置。请在原生设置中建立条目。</p> : Array.isArray(draft.value) ? <ul className="nrs-rule-list">{draft.value.map((entry, index) => {
        const hasSwitch = Boolean(entry && typeof entry === 'object' && !Array.isArray(entry) && typeof entry.enabled === 'boolean');
        const label = entry && typeof entry === 'object' ? String(entry.name ?? entry.comment ?? entry.id ?? `条目 ${index + 1}`) : `条目 ${index + 1}`;
        return <li key={index}>{hasSwitch ? <label className="nrs-toggle"><input type="checkbox" checked={entry.enabled} disabled={locked || !allowed}
          onChange={event => edit(def.id, { present: true, value: (draft.value as unknown[]).map((row, at) => at === index ? { ...(row as object), enabled: event.target.checked } : row) })} /><span>{label}</span></label>
          : <span>{label}</span>}
          {!hasSwitch && <span className="nrs-hint">无明确布尔开关，保留原生编辑</span>}</li>;
      })}</ul> : <p>原集合结构须由原生编辑器修改。</p>}
      {Array.isArray(draft.value) && !draft.value.length && <p>当前列表为空。</p>}
    </section>;
    return <div className="nrs-field" key={def.id}>
      <label htmlFor={id}>{def.label}</label>
      {def.type === 'boolean' ? <select id={id} data-field={def.id} disabled={locked || !allowed} value={!draft.present ? 'absent' : draft.value === true ? 'true' : 'false'}
        onChange={event => edit(def.id, event.target.value === 'absent' ? { present: false } : { present: true, value: event.target.value === 'true' })}>
        <option value="absent">未设置</option><option value="true">开启</option><option value="false">关闭</option>
      </select> : draft.present ? <input id={id} data-field={def.id} type="text" inputMode={def.type === 'number' ? 'decimal' : undefined}
        disabled={locked || !allowed} value={String(draft.value ?? '')} spellCheck={false} aria-invalid={Boolean(state.errors[def.id])} aria-describedby={state.errors[def.id] ? `${id}-error` : undefined}
        onChange={event => edit(def.id, { present: true, value: event.target.value })} />
        : <div className="nrs-absent"><span>未设置</span>{allowed && <button type="button" aria-label={`添加值：${def.label}`} disabled={locked} onClick={() => edit(def.id, { present: true, value: '' })}>添加值</button>}</div>}
      {!allowed && <p className="nrs-hint">{scope.runtimeId === 'rph' && def.id === 'contextSize' ? '原底座固定上下文为 1000000，此处只读。'
        : scope.runtimeId === 'rph' && def.id === 'stream' ? '原底座加载时固定开启流式，此处只读。' : '原底座当前未开放此字段写入。'}</p>}
      {state.errors[def.id] && <p id={`${id}-error`} role="alert">{state.errors[def.id]}</p>}
      {allowed && draft.present && def.type !== 'boolean' && <button className="nrs-remove" type="button" aria-label={`移除此设置：${def.label}`} disabled={locked} onClick={() => edit(def.id, { present: false })}>移除此设置</button>}
    </div>;
  };
  return <section className="nrs-settings" aria-label="原底座运行设置" aria-busy={busy}>
    <style>{styles}</style>
    <header className="nrs-header"><div><h2>{scope.runtimeId === 'rph' ? '旧卡兼容' : 'SillyTavern'} 运行设置</h2><p>修改当前底座的原设置，作品和其它底座保持各自配置。</p></div>
      {onOpenNative && <button type="button" disabled={busy} onClick={onOpenNative}>打开原生设置</button>}</header>
    <nav className="nrs-tabs" aria-label="设置分类">{groups.map(tab => <button key={tab.id} type="button" aria-pressed={group === tab.id} onClick={() => setGroup(tab.id)}>{tab.label}</button>)}</nav>
    {busy && <p role="status">正在与原底座同步…</p>}
    {error && <p className="nrs-error" role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {dto && <form onSubmit={save}>
      <div className="nrs-fields">{definitions.filter(def => def.group === group && dto.fields.some(field => field.id === def.id && (group !== 'models' || field.present))).map(def => renderField(def, dto.fields.find(field => field.id === def.id)!))}</div>
      {group === 'models' && definitions.some(def => def.group === group && dto.fields.some(field => field.id === def.id && !field.present)) && <details className="nrs-more-models"><summary>添加其它模型槽位</summary>
        <div className="nrs-fields">{definitions.filter(def => def.group === group && dto.fields.some(field => field.id === def.id && !field.present)).map(def => renderField(def, dto.fields.find(field => field.id === def.id)!))}</div>
      </details>}
      {group === 'models' && <p className="nrs-hint">模型 ID 按各自提供商填写；接口地址与密钥在模型连接中配置。</p>}
      {group === 'rules' && <p className="nrs-hint">{operationService ? '预设与规则原生操作在下方独立目录中应用，不与字段草稿混存。' : scope.runtimeId === 'sillytavern' ? '全局世界书、正则与预设载入继续使用原生设置。' : '开关只改变当前全局条目的启用状态，保留原内容与顺序。'} 单卡正则授权与预览仍使用原入口。</p>}
      <footer className="nrs-actions"><span>{resolution?.committed ? '保存已提交，待确认实际值' : state.changes.length ? `${state.changes.length} 项待保存` : '没有待保存的修改'}</span>
        <button type="button" disabled={busy} onClick={reload}>{resolution || state.changes.length || Object.keys(state.errors).length ? '读取最新并比较' : '重新读取'}</button>
        <button type="submit" className="btn-primary" disabled={locked || !state.changes.length || Boolean(Object.keys(state.errors).length)}>保存原底座设置</button></footer>
    </form>}
    {!dto && !busy && <button type="button" onClick={reload}>重新读取</button>}
    {resolution?.latest && dto && <section className="nrs-comparison" aria-label="草稿与当前实存比较">
      <h3>{resolution.committed ? '确认保存后的实际值' : '选择要保留的设置'}</h3>
      {editedIds.length === 0 && <p>没有草稿差额，可直接采用最新设置。</p>}
      {editedIds.map(id => {
        const def = definitions.find(row => row.id === id)!, latest = resolution.latest!.fields.find(field => field.id === id), mayKeep = latest && writable(resolution.latest!, latest);
        return <fieldset key={id}><legend>{def.label}</legend><div className="nrs-diff"><div><strong>当前实存</strong><pre>{display(latest && fieldDraft(latest, def))}</pre></div><div><strong>我的草稿</strong><pre>{display(drafts[id])}</pre></div></div>
          <div className="nrs-choices"><label><input type="radio" name={`${uid}-choice-${id}`} checked={resolution.choices[id] === 'stored'} onChange={() => setResolution(before => ({ ...before!, choices: { ...before!.choices, [id]: 'stored' } }))} />采用当前实存</label>
            <label><input type="radio" name={`${uid}-choice-${id}`} disabled={!mayKeep} checked={resolution.choices[id] === 'mine'} onChange={() => setResolution(before => ({ ...before!, choices: { ...before!.choices, [id]: 'mine' } }))} />保留我的修改</label></div></fieldset>;
      })}
      <button type="button" disabled={busy || editedIds.some(id => !resolution.choices[id])} onClick={acceptComparison}>采用比较结果</button>
    </section>}
    {operationService && <div hidden={group !== 'rules'}><NativeSettingsOperations service={operationService} editingBinding={service} scope={scope}
      disabledReason={operationBlock.current} beginOperation={beginOperation}
      onCurrent={value => { adopt(validateDto(value, scope)); setNotice('已读取该操作返回的原设置。'); setError(''); }}
      onUnconfirmed={committed => { setResolution({ committed, choices: {} }); setError('原生操作结果需要核对，请读取当前实存并比较。'); }} /></div>}
  </section>;
}
