import { useId, useRef, useState } from 'react';
import { OriginalWorkbenchDiff, OriginalWorkbenchDiffField } from './OriginalWorkbenchDiff.tsx';
import './workshop-card-edit.css';

type Change = { operation: string; fieldPath: (string | number)[]; before: unknown; after: unknown; basis: string };
type Risk = { code: string; message: string; field: string; characters?: number };
type Result = { applied: boolean; proposalId?: string; applicationId?: string; canUndo?: boolean; confirmationRequired: boolean; changes: Change[]; risks?: Risk[] };
export type WorkshopFreshPlayTarget = { runtimeId: string; workId: string; sessionId: string; title: string; intent: 'resume'; source: 'cooperative-publication'; requiresRestart: boolean };
type Props = { host: WorkshopCardAutomaticPort; workId: string; onStartTrialPlay?: (target: WorkshopFreshPlayTarget) => Promise<boolean>;
  initialScenario?: string; initialText?: string; allowedScenarios?: string[]; showStartPlay?: boolean };
export type WorkshopCardAutomaticPort = {
  read(input: { workId: string }): Promise<{ title: string; canUndo: boolean; applicationId: string | null; textLimit: number; canStartPlay?: boolean }>;
  apply(input: { workId: string; text: string; scenario: string }): Promise<Result>;
  confirm(input: { proposalId: string }): Promise<Result>;
  reject(input: { proposalId: string }): Promise<{ rejected: boolean }>;
  undoLast(input: { workId: string; applicationId: string }): Promise<{ undone: boolean; canUndo: boolean }>;
  startPlay?(input: { workId: string }): Promise<WorkshopFreshPlayTarget>;
};
const pathLabel = (path: (string | number)[]) => path.map((key, index) => typeof key === 'number' ? `[${key}]` : `${index ? '.' : ''}${key}`).join('');
const content = (value: unknown) => typeof value === 'string' ? value : JSON.stringify(value, null, 2);

function AutomaticConversation({ host, workId, onStartTrialPlay, initialScenario, initialText, allowedScenarios, showStartPlay = true }: Props) {
  const [card, setCard] = useState<{ title: string; textLimit: number; canStartPlay?: boolean } | null>(null), [result, setResult] = useState<Result | null>(null);
  const [undoId, setUndoId] = useState<string | null>(null), [undone, setUndone] = useState(false);
  const [text, setText] = useState(initialText ?? '给这三个人各补一条简短的交谈边界。'), [scenario, setScenario] = useState(initialScenario ?? 'safe-three');
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('');
  const running = useRef(false), id = useId(), pending = result?.confirmationRequired === true;
  const unopenedTarget = useRef<WorkshopFreshPlayTarget | null>(null);
  const needsRead = result?.applied === true || undone;
  const run = async (action: () => Promise<void>) => {
    if (running.current) return;
    running.current = true; setBusy(true); setError(''); setNotice('');
    try { await action(); }
    catch (cause: any) { setError(`${cause?.code ? `${cause.code}：` : ''}${cause?.message ?? String(cause)}`); }
    finally { running.current = false; setBusy(false); }
  };
  const adopt = (next: Result) => {
    setResult(next); setUndone(false);
    if (next.applied) { unopenedTarget.current = null; setUndoId(next.applicationId!); setNotice('改稿已应用，差异与修改依据已保存。'); }
    else setNotice('危险改稿已拦下，确认前作品不变。');
  };
  return <section className="ws-card-agent" data-region="workshop-card-automatic" aria-label="全自动改卡对话" aria-busy={busy}>
    <header className="ws-card-agent-head"><h3>工坊 Agent</h3><span>全自动 · 危险改稿仍需确认 · Mock</span></header>
    <button type="button" className="mrs-quiet" disabled={busy || pending} onClick={() => void run(async () => {
      const next = await host.read({ workId }); unopenedTarget.current = null; setCard(next); setUndoId(next.canUndo ? next.applicationId : null); setResult(null); setUndone(false); setNotice('作品已打开。');
    })}>{card ? '重新打开作品' : '打开已有作品'}</button>
    {card && <>
      <article className="ws-card-agent-read"><h4>《{card.title}》</h4><p>删除角色、改动超过 {card.textLimit} 字、修改首条开场，仍需确认。</p></article>
      <form onSubmit={event => { event.preventDefault(); if (pending || needsRead || !text.trim()) return; void run(async () => adopt(await host.apply({ workId, text, scenario }))); }}>
        <label htmlFor={id}>想改什么</label><textarea id={id} rows={2} value={text} disabled={busy || pending || needsRead} onChange={event => setText(event.target.value)} />
        <label htmlFor={`${id}-case`}>Mock 提议</label>
        <select id={`${id}-case`} className="form-input" value={scenario} disabled={busy || pending || needsRead} onChange={event => setScenario(event.target.value)}>
          {Object.entries({ 'safe-three': '三条短文本改稿', catchphrase: '一处口头禅改稿', 'delete-character': '删除整个角色',
            'overwrite-large': '覆盖超过 500 字的文本', 'first-opening': '修改首条开场' }).filter(([value]) => !allowedScenarios || allowedScenarios.includes(value))
            .map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
        <button type="submit" className="mrs-primary" disabled={busy || pending || needsRead || !text.trim()}>生成并应用改稿</button>
        {needsRead && <p>继续改稿前，重新打开作品读取当前原文。</p>}
      </form>
      {showStartPlay && <button type="button" className="mrs-primary" disabled={busy || pending || !card.canStartPlay || !host.startPlay || !onStartTrialPlay}
        onClick={() => void run(async () => {
          const target = unopenedTarget.current ?? await host.startPlay!({ workId }); unopenedTarget.current = target;
          if (await onStartTrialPlay!(target) !== true) throw new Error('新局已创建，尚未打开；再次点击将打开同一局。');
          unopenedTarget.current = null; setNotice('已用当前卡稿打开独立新局。');
        })}>开始游玩</button>}
    </>}
    {result && <>
      {pending && <section aria-label="危险改稿确认" data-confirmation-required="true">
        <h4>这次改稿需要确认</h4><ul>{result.risks!.map((risk, index) => <li key={index}>{risk.message} <code>{risk.field}</code></li>)}</ul>
      </section>}
      {result.changes.map((change, index) => <article className="ws-card-agent-proposal" key={`${index}:${pathLabel(change.fieldPath)}`}>
        <OriginalWorkbenchDiff summary={`${index + 1} · ${pathLabel(change.fieldPath)}`}>
          <OriginalWorkbenchDiffField fieldId={pathLabel(change.fieldPath)} label={pathLabel(change.fieldPath)} before={content(change.before)} after={content(change.after)} />
          <p>修改依据：{change.basis}</p>
        </OriginalWorkbenchDiff>
      </article>)}
      {pending && <div className="ws-diff-actions">
        <button type="button" className="mrs-quiet" disabled={busy} onClick={() => void run(async () => {
          const next = await host.reject({ proposalId: result.proposalId! }); if (!next.rejected) throw new Error('危险改稿尚未拒绝。');
          setResult(null); setNotice('已拒绝危险改稿，作品未改变。');
        })}>拒绝危险改稿</button>
        <button type="button" className="mrs-primary" disabled={busy} onClick={() => void run(async () => adopt(await host.confirm({ proposalId: result.proposalId! })))}>确认危险改稿</button>
      </div>}
    </>}
    {undoId && <div className="ws-card-agent-proposal"><p className="ws-card-agent-record">应用日志 <code>{undoId}</code></p>
      <button type="button" className="mrs-quiet" disabled={busy || pending} onClick={() => void run(async () => {
        const next = await host.undoLast({ workId, applicationId: undoId }); if (!next.undone) throw new Error('撤销尚未完成。');
        unopenedTarget.current = null; setUndoId(null); setUndone(true); setNotice('已撤销上一次应用，作品恢复应用前的原始字节。');
      })}>一键撤销上一次应用</button>
    </div>}
    {undone && <p role="status">上一次应用已撤销</p>}
    {error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
  </section>;
}
export function WorkshopCardAutomaticAgent(props: Props) {
  return <AutomaticConversation key={props.workId} {...props} />;
}
