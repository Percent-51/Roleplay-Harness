import { useEffect, useRef, useState } from 'react';

/** The original document owns both the editor text and the confirmation callback. */
export function PlayMessageMutation({ control, busy, onAction }: { control: any; busy: boolean;
  onAction: (operation: string, payload: any) => unknown }) {
  const [text, setText] = useState(control.editor?.text ?? '');
  const panel = useRef<HTMLElement>(null), input = useRef<HTMLTextAreaElement>(null);
  useEffect(() => setText(control.editor?.text ?? ''), [control.editor?.editId]);
  useEffect(() => {
    panel.current?.scrollIntoView({ block: 'nearest' });
    if (control.editor) input.current?.focus({ preventScroll: true });
  }, [control.editor?.editId, control.confirmation?.confirmationId]);
  if (control.editor) return <section ref={panel} className="od-stack" role="region" aria-label="编辑消息正文" style={{ gap: 12 }}>
    <label htmlFor="play-message-edit">消息正文</label>
    <textarea ref={input} id="play-message-edit" className="form-textarea" value={text} disabled={busy}
      onChange={event => setText(event.target.value)} rows={8} />
    <div className="od-row">
      <button type="button" className="btn-primary" disabled={busy} onClick={() => onAction('save-edit', { editId: control.editor.editId, text })}>保存消息</button>
      <button type="button" className="btn-secondary" disabled={busy} onClick={() => onAction('cancel-edit', { editId: control.editor.editId })}>取消编辑</button>
    </div>
  </section>;
  if (control.confirmation) return <section ref={panel} role="region" aria-label="确认消息操作" className="od-stack" style={{ gap: 12 }}>
    <p>{control.confirmation.label}</p>
    <div className="od-row">
      <button type="button" className="btn-primary" disabled={busy} onClick={() => onAction('confirm', { confirmationId: control.confirmation.confirmationId })}>确认执行</button>
      <button type="button" className="btn-secondary" disabled={busy} onClick={() => onAction('cancel', { confirmationId: control.confirmation.confirmationId })}>保留原消息</button>
    </div>
  </section>;
  return null;
}
