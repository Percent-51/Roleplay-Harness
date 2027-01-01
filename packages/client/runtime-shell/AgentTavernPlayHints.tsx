import { useEffect, useState } from 'react';
import css from './agent-tavern-play-hints.css';

export function AgentTavernPlayHints({ play, draft = '', blocked, onFill }: any) {
  const [pending, setPending] = useState<any>(null);
  const hints = play.agentTavern, disabled = blocked || play.generation.state !== 'idle' || !onFill;
  const key = hints ? JSON.stringify([hints.scope, hints.revision]) : null;
  useEffect(() => setPending(null), [key, draft]);
  if (!hints) return null;
  const fill = (suggestion: any) => { if (disabled) return; if (draft.trim()) setPending(suggestion); else onFill(suggestion.id); };
  return <section className="agent-tavern-hints" data-region="agent-tavern-hints" aria-label="当前幕与建议行动">
    <style>{css}</style><header><strong>{hints.outline.title}</strong><span>本幕 {hints.outline.step} / {hints.outline.total}</span></header>
    <p>{hints.outline.summary}</p>
    {hints.publicationNotices?.map((notice: string) => <small key={notice} role="status">{notice}</small>)}
    <div role="group" aria-label="建议行动">{hints.suggestedActions.map((suggestion: any) =>
      <button type="button" key={suggestion.id} disabled={disabled} onClick={() => fill(suggestion)}>{suggestion.label}</button>)}</div>
    <small>点击只填入草稿；可以修改、忽略或自由输入，再由你发送。</small>
    {pending && <div role="alertdialog" aria-label="保留或替换当前输入">
      <p>输入框已有未发送内容。要用这条建议替换吗？</p><blockquote>{pending.text}</blockquote>
      <button type="button" onClick={() => setPending(null)}>保留原稿</button>
      <button type="button" disabled={disabled} onClick={() => { onFill(pending.id); setPending(null); }}>替换输入</button>
    </div>}
  </section>;
}
