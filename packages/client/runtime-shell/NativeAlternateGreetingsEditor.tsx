import { useEffect, useId, useRef, useState } from 'react';
import { describeAlternateGreetings } from './native-alternate-greetings-model.mjs';
type Props = { owner: object; text: string; present: boolean; deleted: boolean; writable: boolean; disabled: boolean;
  onChange: (input: { sourceText: string; present: boolean; action: 'edit' | 'add' | 'remove' | 'up' | 'down'; index?: number; value?: string }) => { index: number } | null };
export function NativeAlternateGreetingsEditor({ owner, text, present, deleted, writable, disabled, onChange }: Props) {
  const [selected, setSelected] = useState(0), [error, setError] = useState<string | null>(null), id = useId();
  const mounted = useRef(false), generation = useRef(0), observed = useRef({ owner, text, present, deleted });
  if (observed.current.owner !== owner || observed.current.text !== text || observed.current.present !== present || observed.current.deleted !== deleted) {
    ++generation.current; observed.current = { owner, text, present, deleted };
  }
  const current = useRef<{ owner: object; index: number; locked: boolean } | null>(null); current.current = null;
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => { setSelected(0); setError(null); }, [owner]);
  if (deleted) return <p className="od-ws-field-hint">备选开场字段已标记移除，取消移除后可逐条编辑。</p>;
  const parsed = describeAlternateGreetings({ text, present });
  if (!parsed.supported) return <p role="status" className="od-ws-field-hint">{parsed.reason === 'invalid-json'
    ? '完整 JSON 尚未有效，逐条编辑已暂停。' : '原值不是纯字符串数组，内容保留在完整 JSON。'}</p>;
  const index = Math.min(selected, Math.max(0, parsed.entries.length - 1)), locked = disabled || !writable, acceptedGeneration = generation.current;
  current.current = { owner, index, locked };
  const change = (action: 'edit' | 'add' | 'remove' | 'up' | 'down', value?: string) => {
    if (!mounted.current || !current.current || current.current.owner !== owner || current.current.index !== index
      || current.current.locked || generation.current !== acceptedGeneration) return;
    try {
      const accepted = onChange({ sourceText: text, present, action, index, value });
      if (accepted) { ++generation.current; setSelected(accepted.index); setError(null); }
      else setError('字段草稿已变化，本次旧操作未覆盖它；请核对当前备选开场。');
    } catch (cause: any) { setError(`${cause?.code ? `${cause.code}：` : ''}${cause?.message ?? String(cause)}`); }
  };
  return <section data-region="native-alternate-greetings" className="od-stack" aria-label="逐条编辑备选开场" style={{ gap: 16, minWidth: 0 }}>
    {parsed.entries.length > 0 ? <>
      <label htmlFor={`${id}-select`}>选择备选开场</label>
      <select id={`${id}-select`} value={index} disabled={locked} style={{ minHeight: 44, fontSize: 14 }} onChange={event => {
        if (locked || !mounted.current || !current.current || current.current.owner !== owner || current.current.locked
          || generation.current !== acceptedGeneration) return;
        ++generation.current; setSelected(Number(event.target.value)); setError(null);
      }}>{parsed.entries.map((entry: string, i: number) => <option key={i} value={i}>{i + 1} · {entry === '' ? '（空开场）' : entry.slice(0, 48)}</option>)}</select>
      <label htmlFor={`${id}-text`}>备选开场 {index + 1}</label>
      <textarea id={`${id}-text`} value={parsed.entries[index]} rows={6} readOnly={!writable} disabled={locked}
        data-alternate-greeting-input spellCheck style={{ width: '100%', boxSizing: 'border-box', minHeight: 120, resize: 'vertical', fontSize: 14, lineHeight: 1.6 }}
        onChange={event => change('edit', event.target.value)} />
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
        <button type="button" className="mrs-quiet" disabled={locked || index === 0} style={{ minHeight: 44 }} onClick={() => change('up')}>上移此开场</button>
        <button type="button" className="mrs-quiet" disabled={locked || index === parsed.entries.length - 1} style={{ minHeight: 44 }} onClick={() => change('down')}>下移此开场</button>
        <button type="button" className="mrs-quiet" disabled={locked} style={{ minHeight: 44 }} onClick={() => change('remove')}>从草稿移除此开场</button>
      </div>
    </> : <p className="od-ws-field-hint" style={{ margin: 0 }}>{present ? '暂无备选开场。' : '原卡未设置备选开场。'}明确新增后可逐条编辑。</p>}
    {writable && <button type="button" className="mrs-quiet" disabled={locked} style={{ alignSelf: 'flex-start', minHeight: 44 }} onClick={() => change('add')}>新增备选开场</button>}
    {error && <p role="alert" style={{ margin: 0 }}>{error}</p>}
  </section>;
}
