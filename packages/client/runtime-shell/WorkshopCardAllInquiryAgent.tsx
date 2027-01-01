import { useId, useRef, useState } from 'react';
import { OriginalWorkbenchDiff, OriginalWorkbenchDiffField } from './OriginalWorkbenchDiff.tsx';
import './workshop-card-edit.css';

type Character = { character: string; fieldPath: (string | number)[]; value: string };
type Card = { title: string; characters: Character[] };
type Item = Omit<Character, 'value'> & { itemId: string; number: number; before: string; after: string; status: 'pending' | 'confirmed' | 'rejected' };
type Batch = { batchId: string; items: Item[]; recordId: string | null; savedCount: number; rejectedCount: number };
export type WorkshopCardAllInquiryPort = {
  read(input: { workId: string }): Promise<Card>;
  proposeBatch(input: { workId: string; text: string }): Promise<Batch>;
  decideItem(input: { batchId: string; itemId: string; decision: 'confirm' | 'reject' }): Promise<Batch>;
};
const pathLabel = (path: (string | number)[]) => path.map((key, index) => typeof key === 'number' ? `[${key}]` : `${index ? '.' : ''}${key}`).join('');

function AllInquiryConversation({ host, workId, initialText }: { host: WorkshopCardAllInquiryPort; workId: string; initialText?: string }) {
  const [card, setCard] = useState<Card | null>(null), [batch, setBatch] = useState<Batch | null>(null);
  const [text, setText] = useState(initialText ?? '给这三个人各补一条交谈边界，一条一条让我决定。');
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('');
  const running = useRef(false), id = useId(), pending = batch?.items.some(row => row.status === 'pending') ?? false;
  const run = async (action: () => Promise<void>) => {
    if (running.current) return;
    running.current = true; setBusy(true); setError(''); setNotice('');
    try { await action(); }
    catch (cause: any) { setError(`${cause?.code ? `${cause.code}：` : ''}${cause?.message ?? String(cause)}`); }
    finally { running.current = false; setBusy(false); }
  };
  const decide = (item: Item, decision: 'confirm' | 'reject') => void run(async () => {
    const next = await host.decideItem({ batchId: batch!.batchId, itemId: item.itemId, decision });
    setBatch(next);
    if (decision === 'confirm') setCard({ ...card!, characters: card!.characters.map(row =>
      pathLabel(row.fieldPath) === pathLabel(item.fieldPath) ? { ...row, value: item.after } : row) });
    setNotice(decision === 'confirm' ? `第 ${item.number} 条已确认并保存。其他条目仍按各自决定处理。` : `第 ${item.number} 条被拒，作品中的该字段未改动。`);
  });
  return <section className="ws-card-agent" data-region="workshop-card-all-inquiry" aria-label="全询问改卡对话" aria-busy={busy}>
    <header className="ws-card-agent-head"><h3>工坊 Agent</h3><span>全询问 · 每条单独确认 · Mock</span></header>
    <button type="button" className="mrs-quiet" disabled={busy || pending} onClick={() => void run(async () => {
      setCard(await host.read({ workId })); setBatch(null); setNotice('作品已打开。');
    })}>{card ? '重新打开作品' : '打开已有作品'}</button>
    {card && <>
      <article className="ws-card-agent-read"><h4>《{card.title}》</h4><p>{card.characters.map(row => row.character).join(' · ')}</p></article>
      <form onSubmit={event => { event.preventDefault(); if (!text.trim() || batch) return; void run(async () => {
        const next = await host.proposeBatch({ workId, text }); setBatch(next); setNotice(`${next.items.length} 处修改均未写回，请逐条确认或拒绝。`);
      }); }}>
        <label htmlFor={id}>想改什么</label><textarea id={id} rows={2} value={text} disabled={busy || !!batch} onChange={event => setText(event.target.value)} />
        <button type="submit" className="mrs-primary" disabled={busy || !!batch || !text.trim()}>{card.characters.length === 3 ? '提出三处修改' : '提出一处修改'}</button>
      </form>
    </>}
    {batch && <>
      <p role="status">已保存 {batch.savedCount} 条 · 已拒绝 {batch.rejectedCount} 条 · 待决定 {batch.items.filter(row => row.status === 'pending').length} 条</p>
      {batch.items.map(item => <article className="ws-card-agent-proposal" key={item.itemId} data-item-number={item.number} data-item-status={item.status}>
        <OriginalWorkbenchDiff summary={`第 ${item.number} 条 · ${item.character}`} actions={item.status === 'pending' ? <>
          <button type="button" className="mrs-quiet" disabled={busy} onClick={() => decide(item, 'reject')}>拒绝第 {item.number} 条</button>
          <button type="button" className="mrs-primary" disabled={busy} onClick={() => decide(item, 'confirm')}>确认第 {item.number} 条</button>
        </> : <p role="status">{item.status === 'confirmed' ? `第 ${item.number} 条已确认并保存` : `第 ${item.number} 条被拒，未写入作品`}</p>}>
          <OriginalWorkbenchDiffField fieldId={pathLabel(item.fieldPath)} label={`${item.character} · ${pathLabel(item.fieldPath)}`} before={item.before} after={item.after} />
        </OriginalWorkbenchDiff>
      </article>)}
      {batch.recordId && <p className="ws-card-agent-record">逐条差异记录 <code>{batch.recordId}</code></p>}
    </>}
    {error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
  </section>;
}
export function WorkshopCardAllInquiryAgent(props: { host: WorkshopCardAllInquiryPort; workId: string; initialText?: string }) {
  return <AllInquiryConversation key={props.workId} {...props} />;
}
