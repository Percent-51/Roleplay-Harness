import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { readWorkshopAuthorInput, workshopAuthorInputKey, writeWorkshopAuthorInput } from './workshop-author-input-draft.mjs';

/** The UI draft has no backend execution, question answer, or approval authority. */
export function useWorkshopAuthorInputDraft({ storage, service, initial, ...identity }: any): any {
  const [legacyValue, setLegacyValue] = useState(initial);
  const key = storage ? workshopAuthorInputKey(identity) : null;
  const enabled = Boolean(storage && key);
  const context = useMemo(() => ({ storage, service, key }), [storage, service, key]);
  const restored = useMemo(() => storage && key ? readWorkshopAuthorInput(storage, key) : { text: '', error: null }, [context]);
  const [local, setLocal] = useState<any>(null);
  const current = local?.context === context ? local : { context, ...restored, restored: Boolean(restored.text) };
  const text = enabled ? current.text : legacyValue;
  const live = useRef<any>(null);
  // Commit the current view before handlers can run; old asynchronous setters cannot mutate another question.
  useLayoutEffect(() => {
    live.current = { context, text };
    return () => { if (live.current?.context === context) live.current = null; };
  }, [context, text]);
  const setText = (update: string | ((value: string) => string)) => {
    if (!enabled) { setLegacyValue(update); return; }
    if (!key || live.current?.context !== context) return;
    const next = typeof update === 'function' ? update(live.current.text) : update;
    live.current.text = next;
    const error = writeWorkshopAuthorInput(storage, key, next);
    setLocal({ context, text: next, error, restored: false });
  };
  // Navigating away clears only the unscoped UI value, never the outgoing key.
  // A scoped input is restored by its next exact project/question context.
  const resetInputView = () => setLegacyValue('');
  return [text, setText, enabled ? current.error : null, enabled && current.restored, enabled, resetInputView];
}
