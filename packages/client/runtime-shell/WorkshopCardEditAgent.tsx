import { useId, useRef, useState } from 'react';
import { OriginalWorkbenchDiff, OriginalWorkbenchDiffField } from './OriginalWorkbenchDiff.tsx';
import './workshop-card-edit.css';

type Card = { workId: string; title: string; character: string; fieldPath: (string | number)[]; value: string };
type Proposal = Omit<Card, 'value'> & { proposalId: string; before: string; after: string; summary: string };
export type WorkshopCardEditPort = {
  read(input: { workId: string }): Promise<Card>;
  propose(input: { workId: string; text: string }): Promise<Proposal>;
  cancel(input: { proposalId: string }): Promise<{ cancelled: boolean }>;
  confirm(input: { proposalId: string }): Promise<{ committed: boolean; recordId: string; value: string }>;
};

function CardEditConversation({ host, workId }: { host: WorkshopCardEditPort; workId: string }) {
  const [card, setCard] = useState<Card | null>(null), [proposal, setProposal] = useState<Proposal | null>(null);
  const [text, setText] = useState('给这个角色加一条禁忌');
  const [busy, setBusy] = useState(''), [error, setError] = useState(''), [notice, setNotice] = useState('');
  const [recordId, setRecordId] = useState('');
  const running = useRef(false), id = useId();
  const run = async (operation: string, action: () => Promise<void>) => {
    if (running.current) return;
    running.current = true; setBusy(operation); setError(''); setNotice('');
    try { await action(); }
    catch (cause: any) { setError(`${cause?.code ? `${cause.code}：` : ''}${cause?.message ?? String(cause)}`); }
    finally { running.current = false; setBusy(''); }
  };
  const path = card?.fieldPath.map((key, index) => typeof key === 'number' ? `[${key}]` : `${index ? '.' : ''}${key}`).join('');
  return <section className="ws-card-agent" data-region="workshop-card-edit-agent" aria-label="工坊改卡对话" aria-busy={!!busy}>
    <header className="ws-card-agent-head"><h3>工坊 Agent</h3><span>分级确认 · Mock 提议</span></header>
    <button type="button" className="mrs-quiet" disabled={!!busy || !!proposal} onClick={() => void run('read', async () => {
      setCard(await host.read({ workId })); setProposal(null); setRecordId(''); setNotice('作品已打开。');
    })}>{busy === 'read' ? '正在打开…' : card ? '重新打开作品' : '打开已有作品'}</button>
    {card && <>
      <article className="ws-card-agent-read" aria-label="已读取人物设定">
        <h4>《{card.title}》 · {card.character}</h4><code>{path}</code><p>{card.value}</p>
      </article>
      <form onSubmit={event => { event.preventDefault(); if (!text.trim() || proposal) return; void run('propose', async () => {
        const next = await host.propose({ workId, text }); setProposal(next);
      }); }}>
        <label htmlFor={id}>想改什么</label>
        <textarea id={id} rows={2} value={text} disabled={!!busy || !!proposal} onChange={event => setText(event.target.value)} />
        <button type="submit" className="mrs-primary" disabled={!!busy || !!proposal || !text.trim()}>{busy === 'propose' ? '正在生成预览…' : '提出一处修改'}</button>
      </form>
    </>}
    {proposal && <div className="ws-card-agent-proposal">
      <p><strong>Agent：</strong>{proposal.summary}。确认后才写回。</p>
      <OriginalWorkbenchDiff summary={`1 个字段 · ${proposal.character}`} actions={<>
        <button type="button" className="mrs-quiet" disabled={!!busy} onClick={() => void run('cancel', async () => {
          const result = await host.cancel({ proposalId: proposal.proposalId });
          if (!result.cancelled) throw new Error('工坊尚未确认取消。');
          setProposal(null); setNotice('已取消，作品文件未改动。');
        })}>取消</button>
        <button type="button" className="mrs-primary" disabled={!!busy} onClick={() => void run('confirm', async () => {
          const result = await host.confirm({ proposalId: proposal.proposalId });
          if (!result.committed) throw new Error('工坊尚未确认写回。');
          setCard({ ...card!, value: result.value }); setRecordId(result.recordId); setProposal(null); setNotice('已确认写回，差异记录已保存。');
        })}>{busy === 'confirm' ? '正在写回…' : '确认写回'}</button>
      </>}>
        <OriginalWorkbenchDiffField fieldId={path!} label={`${proposal.character} · 人物设定（${path}）`} before={proposal.before} after={proposal.after} />
      </OriginalWorkbenchDiff>
    </div>}
    {error && <p role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {recordId && <p className="ws-card-agent-record">差异记录 <code>{recordId}</code></p>}
  </section>;
}

/** Use in the existing workshop conversation slot; changing work resets the view. */
export function WorkshopCardEditAgent(props: { host: WorkshopCardEditPort; workId: string }) {
  return <CardEditConversation key={props.workId} {...props} />;
}
