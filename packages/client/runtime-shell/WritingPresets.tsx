import { useEffect, useId, useState } from 'react';
import writingPresetCss from './writing-presets.css';
import { targetLengthLabel } from '../../agent-tavern-runtime/target-length.mjs';
import { naturalWritingLabel, writingLabel } from '../../writing-presets/specification.mjs';

type Entry = { format: string; id: string; name: string; specification: { guide: string; [key: string]: any } };
type Service = { runtimeIds: string[]; list(): Promise<{ entries: Entry[]; playerPresetId: string | null }>;
  save(input: { entry: Entry }): Promise<Entry>; setPlayer(input: { presetId: string | null }): Promise<any>;
  read(input: any): Promise<any>; selectSession(input: any): Promise<any> };

export function WritingPresetManager({ service, onChanged }: { service: Service; onChanged?: () => void }) {
  const id = useId(), [data, setData] = useState<any>(null), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const [entryId, setEntryId] = useState(''), [name, setName] = useState(''), [guide, setGuide] = useState('');
  const [selected, setSelected] = useState('new');
  const [extras, setExtras] = useState('{}');
  const load = () => service.list().then(setData);
  useEffect(() => { let current = true; service.list().then(value => { if (current) setData(value); }, reason => { if (current) setError(reason.message); }); return () => { current = false; }; }, [service]);
  const run = async (operation: () => Promise<any>, changed = false) => {
    setBusy(true); setError('');
    try { await operation(); await load(); if (changed) onChanged?.(); }
    catch (reason: any) { setError(reason.message); } finally { setBusy(false); }
  };
  const chosen = data?.entries.find((row: Entry) => row.id === selected);
  return <section className="writing-preset-manager" aria-labelledby={`${id}-title`}>
    <style>{writingPresetCss}</style>
    <h3 id={`${id}-title`}>通用写作预设</h3>
    <p>选择一套篇幅与文风规范。玩家显式选择优先于卡内写作要求；人设、隔离与账目不变。</p>
    {error && <p role="alert">{error} <button type="button" className="btn-secondary" disabled={busy} onClick={() => void run(load)}>重新读取</button></p>}
    {!data ? <p role="status">正在读取写作预设…</p> : <>
      <label htmlFor={`${id}-default`}>玩家默认选择</label>
      <select id={`${id}-default`} value={data.playerPresetId ?? ''} disabled={busy} onChange={event => void run(() => service.setPlayer({ presetId: event.target.value || null }), true)}>
        <option value="">{naturalWritingLabel}</option>{data.entries.map((row: Entry) => <option key={row.id} value={row.id}>{writingLabel(row)}</option>)}
      </select>
      <label htmlFor={`${id}-entry`}>查看或自建</label>
      <select id={`${id}-entry`} value={selected} disabled={busy} onChange={event => {
        const next = event.target.value, row = data.entries.find((entry: Entry) => entry.id === next);
        setSelected(next); setEntryId(row?.id ?? ''); setName(row?.name ?? ''); setGuide(row?.specification.guide ?? '');
        const { guide: omitted, ...fields } = row?.specification ?? {}; setExtras(JSON.stringify(fields, null, 2));
      }}><option value="new">新建一套规范</option>{data.entries.map((row: Entry) => <option key={row.id} value={row.id}>{row.name}</option>)}</select>
      {chosen && <p className="writing-preset-summary">{chosen.specification.targetLength && `${targetLengthLabel(chosen.specification.targetLength)}字 · `}
        {chosen.specification.paragraphs && `${chosen.specification.paragraphs.min}–${chosen.specification.paragraphs.max}段 · `}{chosen.specification.style}</p>}
      <form onSubmit={event => { event.preventDefault(); void run(() => service.save({ entry: { format: 'writing-preset/v1', id: entryId, name,
        specification: { ...JSON.parse(extras), guide } } }), true); }}>
        <label htmlFor={`${id}-id`}>预设 ID</label><input id={`${id}-id`} required pattern="[a-zA-Z0-9](?:[a-zA-Z0-9_]|-){0,95}" value={entryId} disabled={busy} onChange={event => setEntryId(event.target.value)} />
        <label htmlFor={`${id}-name`}>名称</label><input id={`${id}-name`} required value={name} disabled={busy} onChange={event => setName(event.target.value)} />
        <label htmlFor={`${id}-guide`}>写作规范</label><textarea id={`${id}-guide`} rows={6} required value={guide} disabled={busy} placeholder="例如：200–300字，3个自然段；对白为主，避免总结；至少包含一个具体动作。" onChange={event => setGuide(event.target.value)} />
        <details><summary>结构化篇幅与文风（可选）</summary><label htmlFor={`${id}-extras`}>JSON 字段</label>
          <textarea id={`${id}-extras`} rows={7} value={extras} disabled={busy} onChange={event => setExtras(event.target.value)} />
          <p>可填写 targetLength、paragraphs、style、forbidden 和 required；留空对象则只使用上面的写作规范。</p></details>
        <button type="submit" className="btn-primary" disabled={busy || !entryId.trim() || !name.trim() || !guide.trim()}>{busy ? '正在保存…' : '保存自建预设'}</button>
        {chosen && <p>修改内置规范时请换一个 ID，另存为自己的预设。</p>}
      </form>
    </>}
  </section>;
}

export function WritingPresetSelection({ service, play, disabled = false, generation = 0 }: { service: Service; play: any; disabled?: boolean; generation?: number }) {
  const id = useId(), [data, setData] = useState<any>(null), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const scope = play.memoryScope, key = JSON.stringify(scope), input = { scope, workId: play.workId, sessionId: play.sessionId };
  useEffect(() => { let current = true; setData(null); setError(''); service.read(input).then(value => { if (current) setData(value); }, reason => { if (current) setError(reason.message); }); return () => { current = false; }; }, [service, key, generation]);
  const select = async (value: string) => {
    setBusy(true); setError('');
    try { await service.selectSession({ ...input, ...(value === 'inherit' ? { inherit: true } : { presetId: value || null }) }); setData(await service.read(input)); }
    catch (reason: any) { setError(reason.message); } finally { setBusy(false); }
  };
  return <span className="writing-preset-selection">
    <style>{writingPresetCss}</style><label htmlFor={id}>写作预设</label>
    <select id={id} disabled={disabled || busy || !data} aria-describedby={error ? `${id}-error` : undefined}
      value={data?.source === 'session' ? data.presetId ?? '' : 'inherit'} onChange={event => void select(event.target.value)}>
      <option value="inherit">遵从默认{data?.source !== 'session' && data?.preset ? `（${data.preset.name}）` : ''}</option>
      <option value="">{naturalWritingLabel}</option>{data?.entries.map((row: Entry) => <option key={row.id} value={row.id}>{writingLabel(row)}</option>)}
    </select>{error && <span id={`${id}-error`} role="alert">{error}</span>}
  </span>;
}
