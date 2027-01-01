import { useEffect, useId, useRef, useState } from 'react';
import { describeNativeCardCollection } from './native-card-collection-model.mjs';
import { WorldbookExecutionDiagnostics } from './WorldbookExecutionDiagnostics.tsx';

type Props = {
  runtimeId: 'rph' | 'sillytavern' | 'agent-tavern'; fieldId: 'worldbook' | 'regex'; text: string;
  owner: object; present: boolean; deleted: boolean; writable: boolean; disabled: boolean;
  onEdit: (input: { sourceText: string; index: number; key: string; value: string | string[] }) => boolean;
  onRemove?: (input: { sourceText: string; index: number }) => boolean;
  onAdd?: (input: { sourceText: string; present: boolean }) => { index: number } | null;
  addDisabled?: boolean;
  onRule?: (input: { sourceText: string; index: number; key: string; value: string | number | boolean | null }) => boolean;
  ruleDisabled?: boolean;
  onMove?: (input: { sourceText: string; index: number; delta: -1 | 1 }) => { index: number } | null;
  moveDisabled?: boolean;
  worldbookDiagnostics?: any;
};

/** Selection only; all edits are passed back to the original field draft. */
export function NativeCardCollectionEditor({ runtimeId, fieldId, text, owner, present, deleted, writable, disabled, onEdit, onRemove, onAdd, addDisabled = false, onRule, ruleDisabled = false, onMove, moveDisabled = false, worldbookDiagnostics }: Props) {
  const [selected, setSelected] = useState(0), [error, setError] = useState<string | null>(null), id = useId();
  const [removal, setRemoval] = useState<{ owner: object; index: number; sourceText: string; generation: number } | null>(null);
  const selectionGeneration = useRef(0);
  const observedDraft = useRef({ owner, text, present, deleted, runtimeId, fieldId });
  if (observedDraft.current.owner !== owner || observedDraft.current.text !== text
    || observedDraft.current.present !== present || observedDraft.current.deleted !== deleted
    || observedDraft.current.runtimeId !== runtimeId || observedDraft.current.fieldId !== fieldId) {
    ++selectionGeneration.current; observedDraft.current = { owner, text, present, deleted, runtimeId, fieldId };
  }
  const moveEligibilityGeneration = useRef(0);
  const observedMoveEligibility = useRef({ handler: onMove, disabled: moveDisabled });
  if (observedMoveEligibility.current.handler !== onMove || observedMoveEligibility.current.disabled !== moveDisabled) {
    ++moveEligibilityGeneration.current; observedMoveEligibility.current = { handler: onMove, disabled: moveDisabled };
  }
  const current = useRef<{ owner: object; index: number; locked: boolean; moveLocked: boolean; moveHandler: Props['onMove'] } | null>(null);
  const mounted = useRef(false);
  current.current = null;
  useEffect(() => { setSelected(0); setError(null); setRemoval(null); }, [owner]);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const name = fieldId === 'worldbook' ? '世界书' : '正则';
  const parsed = describeNativeCardCollection({ runtimeId, fieldId, text });
  if (deleted) return <p className="od-ws-field-hint">此字段已标记移除，取消移除后可继续条目编辑。</p>;
  const locked = disabled || !writable, generation = selectionGeneration.current, moveGeneration = moveEligibilityGeneration.current;
  const add = () => {
    if (!mounted.current || !onAdd || addDisabled || !current.current || current.current.owner !== owner || current.current.locked
      || selectionGeneration.current !== generation) return;
    try {
      const accepted = onAdd({ sourceText: text, present });
      if (!accepted) { setError('字段草稿已变化，本次旧新增未覆盖它；请核对当前字段后继续。'); return; }
      ++selectionGeneration.current; setSelected(accepted.index); setRemoval(null); setError(null);
    } catch (cause: any) { setError(`${cause?.code ? `${cause.code}：` : ''}${cause?.message ?? String(cause)}`); }
  };
  const addControl = onAdd && writable && <button type="button" className="mrs-quiet" disabled={locked || addDisabled}
    data-collection-action="add" style={{ alignSelf: 'flex-start', minHeight: 40 }} onClick={add}>新增{name}条目</button>;
  if (!present || parsed.supported && !parsed.rows.length) {
    current.current = { owner, index: 0, locked, moveLocked: locked || moveDisabled, moveHandler: onMove };
    return <section className="od-stack" style={{ gap: 12 }} data-region="native-card-collection" data-collection-field={fieldId} aria-label={`${name}条目编辑`}>
      <p className="od-ws-field-hint">{!present ? `原卡未设置${name}。` : `这份${name}没有条目。`}可新增条目，或使用完整 JSON 编辑。</p>
      {addControl}{error && <p role="alert">{error}</p>}
    </section>;
  }
  if (!parsed.supported) return <p role={parsed.reason === 'invalid-json' ? 'status' : undefined} className="od-ws-field-hint">
    {parsed.reason === 'invalid-json' ? '完整 JSON 尚未有效，条目编辑已暂停；修正原输入后继续。' : '此原结构仅支持完整 JSON 编辑，内容保持不变。'}
  </p>;
  const index = Math.min(selected, parsed.rows.length - 1), row = parsed.rows[index];
  current.current = { owner, index, locked, moveLocked: locked || moveDisabled, moveHandler: onMove };
  const edit = (key: string, value: string | string[]) => {
    if (!mounted.current || !current.current || current.current.owner !== owner || current.current.index !== index
      || selectionGeneration.current !== generation || current.current.locked) return;
    const accepted = onEdit({ sourceText: text, index, key, value });
    setError(accepted ? null : '字段草稿已变化，本次旧输入未覆盖它；请核对当前条目后继续。');
  };
  const editRule = (key: string, value: string | number | boolean | null) => {
    if (!mounted.current || !onRule || ruleDisabled || !current.current || current.current.owner !== owner
      || current.current.index !== index || selectionGeneration.current !== generation || current.current.locked) return false;
    try {
      const accepted = onRule({ sourceText: text, index, key, value });
      if (accepted) { ++selectionGeneration.current; setRemoval(null); }
      setError(accepted ? null : '字段草稿已变化，本次旧规则未覆盖它；请核对当前条目后继续。');
      return accepted;
    } catch (cause: any) { setError(`${cause?.code ? `${cause.code}：` : ''}${cause?.message ?? String(cause)}`); return false; }
  };
  const move = (delta: -1 | 1) => {
    if (!mounted.current || !onMove || moveDisabled || runtimeId !== 'sillytavern' || fieldId !== 'regex'
      || !current.current || current.current.owner !== owner || current.current.index !== index
      || selectionGeneration.current !== generation || moveEligibilityGeneration.current !== moveGeneration
      || current.current.moveLocked || current.current.moveHandler !== onMove
      || index + delta < 0 || index + delta >= parsed.rows.length) return;
    try {
      const accepted = onMove({ sourceText: text, index, delta });
      if (!accepted) { setError('字段草稿已变化，本次旧移动未覆盖它；请核对当前条目后继续。'); return; }
      ++selectionGeneration.current; setSelected(accepted.index); setRemoval(null); setError(null);
    } catch (cause: any) { setError(`${cause?.code ? `${cause.code}：` : ''}${cause?.message ?? String(cause)}`); }
  };
  const removalVisible = removal?.owner === owner && removal.index === index && removal.sourceText === text && removal.generation === generation;
  const confirmRemoval = () => {
    if (!mounted.current || !removalVisible || !onRemove || !current.current || current.current.owner !== owner
      || current.current.index !== index || selectionGeneration.current !== generation || current.current.locked) return;
    const accepted = onRemove({ sourceText: text, index });
    if (accepted) { ++selectionGeneration.current; setSelected(Math.max(0, index - 1)); setRemoval(null); }
    setError(accepted ? null : '字段草稿已变化，本次旧确认未移除条目；请核对当前字段后继续。');
  };
  return <section className="od-stack" style={{ gap: 16, minWidth: 0 }} data-region="native-card-collection" data-collection-field={fieldId} aria-label={`${name}条目编辑`}>
    {fieldId === 'worldbook' && <WorldbookExecutionDiagnostics value={worldbookDiagnostics} />}
    <div className="od-stack" style={{ gap: 8 }}>
      <label htmlFor={id}>选择{name}条目</label>
      <select id={id} value={index} disabled={locked} style={{ width: '100%', minHeight: 40, fontSize: 14 }} onChange={event => {
        if (locked) return;
        ++selectionGeneration.current; setSelected(Number(event.target.value)); setError(null); setRemoval(null);
      }}>
        {parsed.rows.map((item: any) => <option key={item.index} value={item.index}>{item.index + 1} · {typeof item.label === 'string' && item.label ? item.label : '（未命名条目）'}{!item.editable ? ' · 完整 JSON 编辑' : ''}</option>)}
      </select>
    </div>
    {onMove && runtimeId === 'sillytavern' && fieldId === 'regex' && <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
      <button type="button" className="mrs-quiet" data-collection-action="move-up" aria-label={`上移正则条目 ${index + 1}`}
        disabled={locked || moveDisabled || index === 0} style={{ minHeight: 40 }} onClick={() => move(-1)}>上移</button>
      <button type="button" className="mrs-quiet" data-collection-action="move-down" aria-label={`下移正则条目 ${index + 1}`}
        disabled={locked || moveDisabled || index === parsed.rows.length - 1} style={{ minHeight: 40 }} onClick={() => move(1)}>下移</button>
    </div>}
    {row.reading && <p className="od-ws-field-hint" style={{ margin: 0, fontSize: 14, overflowWrap: 'anywhere' }}>原宿主读取：名称 {row.reading.name} · 表达式 {row.reading.pattern} · 替换 {row.reading.replacement}。别名逐项编辑，不自动同步。</p>}
    {!row.fields.length && !row.keywords.length && <p style={{ margin: 0 }}>此条目没有可直接编辑的原文本字段，请使用完整 JSON。</p>}
    {row.fields.map((field: any) => {
      const inputId = `${id}-${field.key}`;
      return <div key={field.key} className="od-stack" style={{ gap: 8 }}>
        <label htmlFor={inputId}>{field.label} <span style={{ color: 'var(--text-secondary)' }}>（{field.key}）</span></label>
        <textarea id={inputId} value={field.value} rows={field.key === 'content' ? 6 : field.key.toLowerCase().includes('name') || field.key === 'comment' ? 2 : 4}
          aria-label={`${name}条目${index + 1} ${field.label} ${field.key}`} readOnly={!writable} disabled={locked}
          data-collection-property={field.key} spellCheck={fieldId === 'worldbook'}
          style={{ width: '100%', boxSizing: 'border-box', resize: 'vertical', minHeight: 64, fontSize: 14, lineHeight: 1.6 }}
          onChange={event => edit(field.key, event.target.value)} />
      </div>;
    })}
    {row.keywords.map((field: any) => <fieldset key={field.key} className="od-stack" disabled={locked}
      data-keyword-field={field.key} style={{ border: 0, padding: 0, margin: 0, minWidth: 0, gap: 12 }}>
      <legend style={{ padding: 0, marginBottom: 8 }}>{field.label} <span style={{ color: 'var(--text-secondary)' }}>（{field.key}）</span></legend>
      <p className="od-ws-field-hint" style={{ margin: 0, fontSize: 14 }}>{field.key === 'secondary_keys'
        ? '每项独立保留；是否参与匹配仍按原卡规则。' : '每项一个关键词；空白、重复、逗号和换行保持原样。'}</p>
      {field.value.map((keyword: string, keywordIndex: number) => {
        const keywordId = `${id}-${field.key}-${keywordIndex}`;
        return <div key={keywordIndex} className="od-stack" style={{ gap: 8, minWidth: 0 }}>
          <label htmlFor={keywordId}>{field.label} {keywordIndex + 1}</label>
          <textarea id={keywordId} value={keyword} rows={2} readOnly={!writable} disabled={locked}
            aria-label={`世界书条目${index + 1} ${field.label} ${keywordIndex + 1}`}
            data-keyword-index={keywordIndex} spellCheck={false}
            style={{ width: '100%', boxSizing: 'border-box', resize: 'vertical', minHeight: 64, fontSize: 14, lineHeight: 1.6 }}
            onChange={event => edit(field.key, field.value.map((value: string, i: number) => i === keywordIndex ? event.target.value : value))} />
          <button type="button" className="mrs-quiet" disabled={locked}
            aria-label={`移除此关键词 ${field.label} ${keywordIndex + 1}`}
            style={{ alignSelf: 'flex-start', minHeight: 40 }}
            onClick={() => edit(field.key, field.value.filter((_: string, i: number) => i !== keywordIndex))}>移除此关键词</button>
        </div>;
      })}
      {!field.value.length && <p style={{ margin: 0 }}>暂无关键词。</p>}
      <button type="button" className="mrs-quiet" disabled={locked} aria-label={`添加关键词 ${field.label}`}
        style={{ alignSelf: 'flex-start', minHeight: 40 }} onClick={() => edit(field.key, [...field.value, ''])}>添加关键词</button>
    </fieldset>)}
    {onRule && <details data-region="native-card-entry-rules" className="od-stack" style={{ gap: 12 }}>
      <summary style={{ cursor: 'pointer', paddingBlock: 8 }}>条目规则</summary>
      <div className="od-stack" style={{ gap: 16, paddingBlock: 12 }}>
        {row.rules.fields.map((rule: any) => {
          const inputId = `${id}-rule-${rule.key}`, ruleLocked = locked || ruleDisabled || !rule.editable;
          return <div key={rule.key} className="od-stack" style={{ gap: 8 }} data-entry-rule={rule.key}>
            <label htmlFor={inputId}>{rule.label} <span style={{ color: 'var(--text-secondary)' }}>（{rule.key}）</span></label>
            {rule.state ? <p className="od-ws-field-hint" style={{ margin: 0 }}>{rule.state}</p>
              : rule.type === 'boolean' ? <label style={{ display: 'flex', gap: 8, alignItems: 'center', minHeight: 40 }}>
                <input id={inputId} type="checkbox" checked={rule.value} disabled={ruleLocked} onChange={event => editRule(rule.key, event.target.checked)} />{rule.label}
              </label>
              : rule.type === 'mode' ? <select id={inputId} value={rule.value} disabled={ruleLocked} style={{ minHeight: 40 }}
                onChange={event => editRule(rule.key, event.target.value)}><option value="display">仅显示文本</option><option value="prompt">仅提示词文本</option></select>
              : <>
                {rule.nullable && <select aria-label={`${rule.label}继承方式`} value={rule.value === null ? 'null' : 'number'} disabled={ruleLocked}
                  style={{ minHeight: 40 }} onChange={event => editRule(rule.key, event.target.value === 'null' ? null : rule.value === null ? 0 : rule.value)}>
                  <option value="null">{rule.nullLabel}</option><option value="number">指定数值（从0开始）</option>
                </select>}
                {rule.value !== null && <input id={inputId} type={rule.type === 'number' ? 'number' : 'text'} value={rule.value} disabled={ruleLocked}
                  step={rule.integer ? 1 : 'any'} min={rule.min} max={rule.max} style={{ width: '100%', boxSizing: 'border-box', minHeight: 40, fontSize: 14 }}
                  onChange={event => {
                    if (rule.type === 'number' && !event.target.value.trim()) { event.target.value = String(rule.value); setError('空值不是数值，原规则保持；可明确选择继承／不限制。'); return; }
                    if (!editRule(rule.key, rule.type === 'number' ? Number(event.target.value) : event.target.value)) event.target.value = String(rule.value);
                  }} />}
              </>}
          </div>;
        })}
        {row.rules.notices.map((notice: string) => <p key={notice} className="od-ws-field-hint" style={{ margin: 0, fontSize: 14, lineHeight: 1.6 }}>{notice}</p>)}
      </div>
    </details>}
    {addControl}
    {onRemove && <div className="od-stack" style={{ gap: 12 }}>
      <button type="button" className="mrs-quiet" disabled={locked} onClick={() => setRemoval({ owner, index, sourceText: text, generation })}>移除所选{name}条目</button>
      {removalVisible && <section className="od-stack" style={{ gap: 12 }} aria-label={`确认移除${name}条目`}>
        <strong>移除第 {index + 1} 条{typeof row.label === 'string' && row.label ? ` · ${row.label}` : ''}</strong>
        <pre style={{ margin: 0, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', fontSize: 14, lineHeight: 1.6 }}>{JSON.stringify(parsed.entries[index], null, 2)}</pre>
        <p style={{ margin: 0, fontSize: 14 }}>确认只修改当前字段草稿；查看差额并保存后才会写入原卡。</p>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
          <button type="button" className="mrs-quiet" disabled={locked} onClick={confirmRemoval}>确认从草稿移除此条目</button>
          <button type="button" className="mrs-quiet" onClick={() => setRemoval(null)}>取消移除</button>
        </div>
      </section>}
    </div>}
    {error && <p role="alert" style={{ margin: 0 }}>{error}</p>}
  </section>;
}
