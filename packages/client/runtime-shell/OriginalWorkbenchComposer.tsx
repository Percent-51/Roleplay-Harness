// 由 project-original-workbench.mjs 从 OpenDesign 原制作助手模板生成。
import { useRef, type KeyboardEvent } from 'react';
export function OriginalWorkbenchComposer({ value = '', placeholder, disabled = false, onChange, submitDisabled = true, submitLabel = '生成提案与差异预览', onSubmit, context, cancellation, inputId = 'ws-assistant-input', inputLabel = '制作助手改稿指令', submitOnEnter = true, nativeAuthorAction }: { value?: string; placeholder: string; disabled?: boolean; onChange?: (value: string) => void; submitDisabled?: boolean; submitLabel?: string; onSubmit?: () => void; context?: string; inputId?: string; inputLabel?: string; submitOnEnter?: boolean; nativeAuthorAction?: 'preview'; cancellation?: { action: 'cancel-author' | 'read-author-cancel'; label: string; disabled: boolean; onAction: () => void } }) {
  // DSH keymap.ts: retain the composition guard and its 10ms late-key window.
  const composition = useRef({ active: false, until: 0 });
  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (!submitOnEnter || event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing
      || Reflect.get(event.nativeEvent, 'keyCode') === 229
      || composition.current.active || Date.now() < composition.current.until) return;
    event.preventDefault();
    if (event.repeat || disabled || submitDisabled || cancellation || !onSubmit) return;
    onSubmit();
  };
  return (
          <div className="ws-agent-composer-wrap">
            <div className="ws-agent-composer">
              <textarea id={inputId} aria-label={inputLabel} placeholder={placeholder} value={value} disabled={disabled} onChange={event => onChange?.(event.target.value)}
                onCompositionStart={() => { composition.current.active = true; }}
                onCompositionEnd={() => { composition.current.active = false; composition.current.until = Date.now() + 10; }}
                onKeyDown={handleKeyDown} />
              <div className="ws-agent-composer-foot">
                <div className="ws-agent-send-group">
                  {(cancellation || onSubmit) && <button type="button" className="btn-primary" style={{ padding: '6px 14px', fontSize: '12.5px' }} key={cancellation?.action ?? 'propose'} data-ws-action={cancellation?.action ?? 'propose'} data-native-author-action={nativeAuthorAction} disabled={cancellation ? cancellation.disabled : submitDisabled} onClick={cancellation?.onAction ?? onSubmit}>{cancellation?.label ?? submitLabel}</button>}
                </div>
              </div>
            </div>
            {context && <div className="ws-agent-cache-bar" aria-live="polite">
              <span>{context}</span>
            </div>}
          </div>
  );
}
