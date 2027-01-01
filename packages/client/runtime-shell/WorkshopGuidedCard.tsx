import { useId, useRef, useState } from 'react';
import { OriginalWorkbenchDiff, OriginalWorkbenchDiffField } from './OriginalWorkbenchDiff.tsx';
import editCss from './workshop-card-edit.css';

const phases: Record<string, string> = { topic: '题材', relationships: '角色关系', worldRules: '世界规则', playStyle: '玩法', review: '认可创作简报', draft: '逐块确认' };
const show = (value: unknown) => value === undefined ? '未填写' : typeof value === 'string' ? value : JSON.stringify(value, null, 2);
type Props = { host: any; readModel: () => Promise<any>; onAdopted: () => Promise<void>; onOpen: (target: any) => Promise<boolean>; onClosed: () => void };

/** 复用原工坊差异与开玩入口；所有写入仍由后端提案、用户确认与正式导入负责。 */
export function WorkshopGuidedCard({ host, readModel, onAdopted, onOpen, onClosed }: Props) {
  const [view, setView] = useState<any>(null), [messages, setMessages] = useState<{ role: string; text: string }[]>([]);
  const [text, setText] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [receipt, setReceipt] = useState<any>(null), [adoptionUnknown, setAdoptionUnknown] = useState(false);
  const [targetRuntimeId, setTargetRuntimeId] = useState('sillytavern');
  const running = useRef(false), inputId = useId();
  const run = async (action: () => Promise<void>) => {
    if (running.current) return;
    running.current = true; setBusy(true); setError('');
    try { await action(); } catch (cause: any) { setError(`${cause.code ? cause.code + '：' : ''}${cause.message}`); }
    finally { running.current = false; setBusy(false); }
  };
  const submit = () => void run(async () => {
    const modelSelection = await readModel();
    const current = view ?? await host.create();
    setView(current); // 模型失败仍保留已建立项目，允许核对与继续。
    const next = await host.submit({ projectId: current.projectId, text, modelSelection });
    setMessages(previous => [...previous, { role: 'user', text }, ...(next.question?.text ? [{ role: 'assistant', text: next.question.text }] : [])]);
    setView(next); setText('');
  });
  return <section className="ws-home" data-region="workshop-guided-card" aria-label="新卡制作助手"
    data-project-id={view?.projectId} data-authoring-phase={view?.authoring?.phase} data-working-revision={view?.state?.version} aria-busy={busy}>
    <style>{editCss}</style>
    <div className="ws-card-agent">
      <header className="ws-card-agent-head"><h2>新卡制作助手</h2><span>{view ? phases[view.authoring.phase] : '从一个故事想法开始'}</span></header>
      {messages.length > 0 && <section aria-label="引导对话" className="ws-card-agent-proposal">{messages.map((message, index) => <div key={index} data-guide-role={message.role}>
        <strong>{message.role === 'user' ? '你' : '制作助手'}</strong><p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{message.text}</p>
      </div>)}</section>}
      {view?.authoring && Object.keys(view.authoring.decisions).length > 0 && <section aria-label="创作简报" data-authoring-confirmed={view.authoring.confirmed}>
        <h3>创作简报</h3><dl>{Object.entries(view.authoring.decisions).map(([key, value]) => <div key={key}><dt>{phases[key] ?? key}</dt><dd style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{show(value)}</dd></div>)}</dl>
      </section>}
      {view?.proposal && <OriginalWorkbenchDiff summary={view.proposal.summary} actions={<>
        <button type="button" className="mrs-quiet" disabled={busy} onClick={() => void run(async () => setView(await host.reject({ projectId: view.projectId, binding: view.proposal.binding, reason: '用户希望修改本块内容' })))}>退回修改</button>
        <button type="button" className="mrs-primary" disabled={busy} data-action="confirm-guided-block" onClick={() => void run(async () => setView(await host.confirm({ projectId: view.projectId, sessionId: view.sessionId, binding: view.proposal.binding, requestId: crypto.randomUUID() })))}>确认保存这一块</button>
      </>}>
        {view.proposal.diff.map((field: any, index: number) => <OriginalWorkbenchDiffField key={index} fieldId={field.path.join('.')} label={field.path.join('.')} before={show(field.before)} after={show(field.after)} />)}
      </OriginalWorkbenchDiff>}
      {!view?.proposal && !view?.complete && <form onSubmit={event => { event.preventDefault(); if (text.trim() && !busy) submit(); }}>
        <label htmlFor={inputId}>{view?.authoring.phase === 'review' ? '认可简报，或告诉助手要调整哪里' : view ? '回复制作助手' : '想做什么角色卡'}</label>
        <textarea id={inputId} rows={4} value={text} disabled={busy} placeholder="例如：我想做一个海港修钟师的故事。" onChange={event => setText(event.target.value)} />
        <button type="submit" className="mrs-primary" disabled={busy || !text.trim()}>{busy ? '制作助手正在处理…' : view?.authoring.phase === 'review' ? '发送简报决定' : view ? '发送回复' : '开始引导'}</button>
      </form>}
      {view && <p role="status">已确认保存 {view.state.version} / 4 块{view.complete ? '，可以采用到作品库。' : '。'}</p>}
      {view?.complete && <label>采用到 <select aria-label="采用目标引擎" value={targetRuntimeId} disabled={busy || adoptionUnknown} onChange={event => { setTargetRuntimeId(event.currentTarget.value); setReceipt(null); }}>
        {host.adoptionRuntimeChoices?.map((row: any) => <option key={row.runtimeId} value={row.runtimeId}>{row.runtimeId === 'sillytavern' ? 'SillyTavern' : 'Agent-Tavern'}</option>)}
      </select></label>}
      {view?.complete && !receipt && <button type="button" className="mrs-primary" data-action="adopt-guided-card" disabled={busy || adoptionUnknown} onClick={() => void run(async () => {
        try { setReceipt(await host.adopt(view.projectId, targetRuntimeId, view.state.version)); } catch (cause: any) { if (cause.unknown) setAdoptionUnknown(true); throw cause; }
        await onAdopted();
      })}>采用到作品库</button>}
      {receipt && <><p role="status" data-adopted-work-id={receipt.workId}>《{receipt.title}》已采用到作品库。</p>
        <button type="button" className="mrs-primary" onClick={() => void run(async () => {
          if (!await onOpen({ runtimeId: receipt.runtimeId, workId: receipt.workId, title: receipt.title, intent: 'new', source: 'publication' })) throw new Error('作品已采用，游玩页尚未打开，请在作品库打开此卡。');
        })} disabled={busy}>打开游玩页</button></>}
      {error && <p role="alert">{error}</p>}
      {view && error && <button type="button" className="mrs-quiet" disabled={busy} onClick={() => void run(async () => setView(await host.read(view.projectId)))}>核对当前工作副本</button>}
      <button type="button" className="mrs-quiet" disabled={busy} onClick={() => void run(async () => {
        if (view) await host.close({ projectId: view.projectId, checkpoint: view.state.checkpoint });
        onClosed();
      })}>关闭制作助手</button>
    </div>
  </section>;
}
