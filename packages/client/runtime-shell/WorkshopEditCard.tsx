import { useId, useRef, useState } from 'react';
import { OriginalWorkbenchDiff, OriginalWorkbenchDiffField } from './OriginalWorkbenchDiff.tsx';
import editCss from './workshop-card-edit.css';

const modes = { ask_all: '全询问', tiered: '分级确认', auto_draft: '全自动' };
const hints = { ask_all: '每一处修改分别确认；不接纳的内容不会写入。', tiered: '作者说明自动保存；人设、开场、世界书、变量与脚本逐处确认。', auto_draft: '改动直接保存到工作副本，完成后可查看差异并一键撤回。' };
const show = (value: any) => value === undefined ? '未设置' : typeof value === 'string' ? value : JSON.stringify(value, null, 2);

export function WorkshopEditCard({ host, work, readModel, onAdopted, onOpen }: any) {
  const [view, setView] = useState<any>(null), [permission, setPermission] = useState<keyof typeof modes>('ask_all');
  const [text, setText] = useState(''), [messages, setMessages] = useState<any[]>([]), [error, setError] = useState('');
  const [busy, setBusy] = useState(false), [receipt, setReceipt] = useState<any>(null);
  const [targetRuntimeId, setTargetRuntimeId] = useState('sillytavern');
  const running = useRef(false), inputId = useId();
  const run = async (action: () => Promise<void>) => {
    if (running.current) return;
    running.current = true; setBusy(true); setError('');
    try { await action(); } catch (cause: any) { setError(`${cause.code ? cause.code + '：' : ''}${cause.message}`); }
    finally { running.current = false; setBusy(false); }
  };
  const refresh = async () => { const next = await host.read(work); setView(next); setPermission(next.permission); };
  return <section className="ws-card-agent" data-region="workshop-edit-card" aria-label="已有卡修改助手" aria-busy={busy}
    data-work-id={work.workId} data-session-id={view?.sessionId} data-working-revision={view?.revision} data-permission={permission}>
    <style>{editCss}</style>
    <header className="ws-card-agent-head"><h2>修改《{work.title}》</h2></header>
    <label>本次改卡许可 <select aria-label="本次改卡许可" style={{ font: 'inherit', color: 'inherit', background: 'var(--bg-secondary)', border: '1px solid var(--border-color)', borderRadius: 6, padding: '8px 12px' }} value={permission} disabled={busy} onChange={event => {
      const next = event.currentTarget.value as keyof typeof modes;
      void run(async () => { setView(await host.setPermission(work, next)); setPermission(next); });
    }}>{Object.entries(modes).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
    <p>{hints[permission]}</p>
    {!view && <button type="button" className="mrs-quiet" disabled={busy} onClick={() => void run(refresh)}>读取当前卡</button>}
    {messages.length > 0 && <section role="log" aria-label="改卡对话">{messages.map((message, index) => <article key={index}>
      <strong>{message.role === 'user' ? '你' : '制作助手'}</strong><p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{message.text}</p>
    </article>)}</section>}
    {view?.proposals.map((proposal: any) => <OriginalWorkbenchDiff key={proposal.proposalId} summary={proposal.summary} actions={<>
      <button type="button" className="mrs-quiet" disabled={busy} data-action="reject-edit" data-proposal-id={proposal.proposalId}
        onClick={() => void run(async () => setView(await host.decide(work, proposal.proposalId, false)))}>不接纳这处</button>
      <button type="button" className="mrs-primary" disabled={busy} data-action="confirm-edit" data-proposal-id={proposal.proposalId}
        onClick={() => void run(async () => setView(await host.decide(work, proposal.proposalId, true)))}>确认这处修改</button>
    </>}>
      {proposal.diff.map((field: any, index: number) => <OriginalWorkbenchDiffField key={index} fieldId={field.path.join('.')} label={field.path.join('.')}
        before={show(field.before)} after={show(field.after)} />)}
    </OriginalWorkbenchDiff>)}
    {view?.edit && <OriginalWorkbenchDiff summary={`已保存：${view.edit.summary}`}>
      {view.edit.diff.map((field: any, index: number) => <OriginalWorkbenchDiffField key={index} fieldId={field.path.join('.')} label={field.path.join('.')}
        before={show(field.before)} after={show(field.after)} />)}
    </OriginalWorkbenchDiff>}
    <form onSubmit={event => { event.preventDefault(); if (!busy && text.trim()) void run(async () => {
      const current = view ?? await host.setPermission(work, permission); setView(current);
      const modelSelection = await readModel();
      const next = await host.submit(work, { text, messages, modelSelection });
      setMessages(previous => [...previous, { role: 'user', text }, { role: 'assistant', text: next.text }]);
      setView(next); setText(''); setReceipt(null);
    }); }}>
      <label htmlFor={inputId}>想改哪里、保留什么</label>
      <textarea id={inputId} aria-label="改卡要求" rows={4} value={text} disabled={busy || Boolean(view?.proposals.length)}
        placeholder="例如：保留人物与全部世界书，只修改一条关键词，并补充作者说明。" onChange={event => setText(event.target.value)} />
      <button type="submit" className="mrs-primary" disabled={busy || !text.trim() || Boolean(view?.proposals.length)}>{busy ? '正在处理…' : '交给 Agent 修改'}</button>
    </form>
    {view && <div className="ws-diff-actions">
      <button type="button" className="mrs-quiet" disabled={busy} onClick={() => void run(refresh)}>核对当前工作副本</button>
      <button type="button" className="mrs-quiet" data-action="undo-edit" disabled={busy || !view.edit?.canUndo}
        onClick={() => void run(async () => setView(await host.undo(work, view.revision)))}>撤回本次修改</button>
      <label>采用到 <select aria-label="采用目标引擎" value={targetRuntimeId} disabled={busy} onChange={event => { setTargetRuntimeId(event.currentTarget.value); setReceipt(null); }}>
        {host.adoptionRuntimeChoices?.map((row: any) => <option key={row.runtimeId} value={row.runtimeId}>{row.runtimeId === 'sillytavern' ? 'SillyTavern' : 'Agent-Tavern'}</option>)}
      </select></label>
      <button type="button" className="mrs-primary" data-action="adopt-edit" disabled={busy || !view.revision || Boolean(view.proposals.length) || Boolean(receipt)}
        onClick={() => void run(async () => { setReceipt(await host.adopt(work, targetRuntimeId, view.revision)); await onAdopted(); })}>采用为新作品</button>
    </div>}
    <p role="status">{view ? `工作副本版本 ${view.revision}；` : ''}原卡保留，采用会新增独立作品。</p>
    {receipt && <><p role="status" data-adopted-work-id={receipt.workId}>已采用《{receipt.title}》。</p><button type="button" className="mrs-primary" disabled={busy}
      onClick={() => void run(async () => { if (!await onOpen({ runtimeId: receipt.runtimeId, workId: receipt.workId, title: receipt.title, intent: 'new', source: 'publication' })) throw new Error('请在作品库打开已采用的卡。'); })}>打开游玩页</button></>}
    {error && <p role="alert">{error}</p>}
  </section>;
}
