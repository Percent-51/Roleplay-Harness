import { useEffect, useId, useState } from 'react';
import type { OriginalWorkshopPanelProps } from './OriginalCardWorkshopPanel.tsx';
import { NativeAlternateGreetingsEditor } from './NativeAlternateGreetingsEditor.tsx';
import { editAlternateGreetings } from './native-alternate-greetings-model.mjs';
import { changeOriginalBasicField, describeOriginalBasicFields } from './original-basic-model.mjs';

/** Basic fields share the existing full-card draft with worldbook, regex and UI. */
export function OriginalBasicPanel({ draft, onExport, onSave, savedDraftRevision, pngAvailable, active = true, disabled = false, sourcePending = false }: OriginalWorkshopPanelProps & { active?: boolean; disabled?: boolean; sourcePending?: boolean }) {
  const [snapshot, setSnapshot] = useState(draft.snapshot), [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState(''), [busy, setBusy] = useState(false), id = useId();
  useEffect(() => { if (active) setSnapshot(draft.snapshot()); }, [active, draft]);
  const fields = describeOriginalBasicFields(snapshot.card, draft.runtimeId), locked = disabled || busy;
  const change = (fieldId: string, value: any) => {
    if (locked) return;
    try { setSnapshot(changeOriginalBasicField(draft, fieldId, value)); setError(null); setNotice(onSave ? '未保存' : '已写入独立草稿'); }
    catch (cause: any) { setError(cause?.message ?? String(cause)); }
  };
  const save = async () => {
    setBusy(true); setError(null);
    try { await onSave!(draft.snapshot()); setNotice('草稿已保存'); }
    catch (cause: any) { setError(`保存失败：${cause?.message ?? String(cause)}`); setNotice('未保存'); }
    finally { setBusy(false); }
  };
  const download = async (format: 'json' | 'png') => {
    setBusy(true); setError(null);
    try { await onExport({ snapshot: draft.snapshot(), format, target: 'card' }); setNotice('工作副本已下载'); }
    catch (cause: any) { setError(`下载失败：${cause?.message ?? String(cause)}`); }
    finally { setBusy(false); }
  };
  return <section className="original-ws-panel od-stack" data-region="workshop-basic" aria-label="基本字段独立草稿">
    <div className="original-ws-controls">
      {onSave && <><button type="button" className="mrs-primary" disabled={locked || sourcePending || snapshot.revision === savedDraftRevision} onClick={() => void save()}>保存草稿</button>
        <span role="status">{busy ? '正在处理…' : snapshot.revision === savedDraftRevision ? '已保存' : '未保存'}</span></>}
      <button type="button" className="mrs-quiet" disabled={locked || sourcePending} onClick={() => void download('json')}>下载工作副本 JSON</button>
      {pngAvailable && <button type="button" className="mrs-quiet" disabled={locked || sourcePending} onClick={() => void download('png')}>下载工作副本 PNG</button>}
    </div>
    <p className="od-ws-field-hint">{onSave ? '保存草稿后可重开继续编辑，原卡保留。' : '修改立即写入独立草稿，原卡保留。'}</p>
    {sourcePending && <p role="status">源代码页还有未应用文本，请先应用或丢弃该段修改，再保存或下载。</p>}
    <div className="od-ws-fields">
      {fields.map((field: any) => <div key={field.id} className="od-ws-field-row" data-field-id={field.id}>
        {field.id === 'alternateGreetings' ? <strong>{field.label}</strong> : <label htmlFor={`${id}-${field.id}`} className="od-ws-field-check"><strong>{field.label}</strong></label>}
        {!field.supported ? <p role="alert">{field.label}原值不是{field.id === 'alternateGreetings' ? '文本数组' : '文本'}，请核对完整原卡。</p>
          : field.id === 'alternateGreetings' ? <NativeAlternateGreetingsEditor owner={draft} text={JSON.stringify(field.value ?? [])} present={field.present}
            deleted={false} writable={true} disabled={locked} onChange={input => {
              const next = editAlternateGreetings({ ...input, text: input.sourceText }); change(field.id, JSON.parse(next.text)); return { index: next.index };
            }} />
          : <textarea id={`${id}-${field.id}`} className="form-textarea" aria-label={field.label} rows={field.id === 'name' ? 2 : 5}
            value={field.value ?? ''} disabled={locked} placeholder={field.present ? undefined : '原卡未设置，填写后加入草稿'}
            style={{ width: '100%', boxSizing: 'border-box', resize: 'vertical', fontSize: 14, lineHeight: 1.6 }}
            onChange={event => change(field.id, event.target.value)} />}
      </div>)}
    </div>
    {error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
  </section>;
}
