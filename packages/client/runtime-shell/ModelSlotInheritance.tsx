import { useEffect, useRef, useState } from 'react';
import { modelSlots, resolveModelSlots } from './model-slot-inheritance.mjs';
import type { DefaultSelection } from './ModelDefaultApplication.tsx';

type Overrides = Record<string, { provider?: string; model: string; reasoningEffort?: string }>;
export type ModelSlotConfiguration = { overrides?: Overrides; mainCapabilities?: Record<string, boolean>;
  saveOverrides?: (overrides: Overrides) => Promise<{ ok: true; overrides: Overrides } | { ok: false; message: string }> };

export function ModelSlotInheritance({ main, configuration, providers = [], blocked = false }: {
  main?: DefaultSelection; configuration?: ModelSlotConfiguration; providers?: { id: string; title: string }[]; blocked?: boolean;
}) {
  const [draft, setDraft] = useState<Overrides>(configuration?.overrides ?? {});
  const [confirmed, setConfirmed] = useState<Overrides>(configuration?.overrides ?? {});
  const [busy, setBusy] = useState(false), [message, setMessage] = useState('');
  const source = useRef(configuration), saving = useRef(false);
  useEffect(() => { source.current = configuration; saving.current = false; setBusy(false);
    setDraft(configuration?.overrides ?? {}); setConfirmed(configuration?.overrides ?? {}); setMessage('');
    return () => { source.current = undefined; };
  }, [configuration]);
  const rows = resolveModelSlots({ main, overrides: confirmed, mainCapabilities: configuration?.mainCapabilities });
  const save = async () => {
    if (saving.current || blocked || !configuration?.saveOverrides) return;
    try { resolveModelSlots({ main, overrides: draft, mainCapabilities: configuration.mainCapabilities }); }
    catch (error) { setMessage((error as Error).message); return; }
    saving.current = true; setBusy(true); setMessage('');
    try { const result = await configuration.saveOverrides(draft);
      if (source.current !== configuration) return;
      if (result.ok) { setDraft(result.overrides); setConfirmed(result.overrides); setMessage('分槽位覆盖已保存。'); } else setMessage(result.message);
    } catch { if (source.current === configuration) setMessage('未收到分槽位保存回执，请重新读取后再决定。'); }
    finally { if (source.current === configuration) { saving.current = false; setBusy(false); } }
  };
  const editable = !blocked && !busy && Boolean(configuration?.saveOverrides);
  return <section className="od-model-slots" aria-label="模型槽位继承" aria-busy={busy}>
    <ul>{rows.map((row: any) => <li key={row.id} data-model-slot={row.id}>
      <span>{row.label}</span><span>{row.status === 'inherited' ? '继承主模型' : row.status === 'overridden' ? '已单独配置'
        : row.status === 'main-unconfigured' ? '继承主模型 · 主模型尚未保存' : '未配置 / 暂不可用'}</span>
      {row.route && <code>{row.route.provider} / {row.route.model}</code>}</li>)}</ul>
    {configuration?.saveOverrides && <details><summary>展开进阶分槽位</summary>
      {modelSlots.map((slot: any) => <fieldset key={slot.id} disabled={!editable}>
        <legend>{slot.label}</legend><label><input type="checkbox" aria-label={`${slot.label}单独配置`} checked={Boolean(draft[slot.id])}
          onChange={event => { const next = { ...draft }; if (event.target.checked) next[slot.id] = { model: '' }; else delete next[slot.id]; setDraft(next); }} /> 单独配置</label>
        {draft[slot.id] && <div className="od-slot-fields"><label>提供方<select className="form-select" aria-label={`${slot.label}提供方`} value={draft[slot.id].provider ?? ''}
          onChange={event => setDraft({ ...draft, [slot.id]: { ...draft[slot.id], provider: event.target.value || undefined } })}>
          <option value="">继承主 API</option>{draft[slot.id].provider && !providers.some(row => row.id === draft[slot.id].provider)
            && <option value={draft[slot.id].provider}>{draft[slot.id].provider}</option>}
          {providers.map(row => <option key={row.id} value={row.id}>{row.title}</option>)}</select></label>
          <label>模型 ID<input className="form-input" aria-label={`${slot.label}模型 ID`} value={draft[slot.id].model}
            onChange={event => setDraft({ ...draft, [slot.id]: { ...draft[slot.id], model: event.target.value } })} /></label></div>}
      </fieldset>)}
      {configuration?.saveOverrides && <button type="button" className="btn-secondary" disabled={!editable} onClick={() => void save()}>保存分槽位覆盖</button>}
      {message && <p role="status">{message}</p>}
    </details>}
  </section>;
}
