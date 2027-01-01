import { useRef, useState, useSyncExternalStore } from 'react';
import { WorkbenchTextDiff } from './WorkbenchTextDiff.tsx';
import { playFailureGuidance } from './play-failure-recovery.mjs';
import agentCss from './conversation-agent.css';

export const agentPermissionLabels = { ask_all: '全询问', tiered: '分级确认', auto_draft: '全自动草稿' };
const formatted = (value: any) => typeof value === 'string' ? value : value === undefined ? '（未设置）' : JSON.stringify(value, null, 2);

export function ConversationAgentWorkbench({ agent, title, referenceChoices = [], draftPort, defaultPermission, onDefaultPermission,
  onStructure, onHelp, onModelSettings, disabled = false }: any) {
  const state = useSyncExternalStore(agent.subscribe, agent.getSnapshot, agent.getSnapshot);
  const [referenceId, setReferenceId] = useState(''), [history, setHistory] = useState<any[] | null>(null), [localError, setLocalError] = useState<any>(null);
  const referenceKey = (row: any) => JSON.stringify([row.runtimeId, row.workId]);
  const reference = referenceChoices.find((row: any) => referenceKey(row) === referenceId);
  const locked = disabled || !['idle'].includes(state.phase);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const error = state.error || localError, failure = playFailureGuidance(error);
  const historyAction = async (id?: any) => {
    try { if (id !== undefined) await draftPort.rollbackDraft(id); setHistory(await draftPort.readHistory()); setLocalError(null); }
    catch (error) { setLocalError(error); }
  };
  return <section className="conversation-agent" aria-label={title} data-region="conversation-agent">
    <style>{agentCss}</style>
    <header className="agent-head"><div><h2>{title}</h2><p>连续对话 · 改动先落工作草稿</p></div>
      {onHelp && <button type="button" onClick={onHelp}>使用指南</button>}
      {state.phase !== 'closed' && <button type="button" disabled={state.phase === 'closing' && !state.error} onClick={() => void agent.close()}>{state.phase === 'closing' ? state.error ? '重试关闭会话' : '正在关闭…' : '关闭会话'}</button>}</header>
    <div className="agent-permissions">
      <label>本会话改卡许可<select aria-label="本会话改卡许可" value={state.permission} disabled={locked} onChange={event => agent.setPermission(event.currentTarget.value)}>
        {Object.entries(agentPermissionLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
      {onDefaultPermission && <label>新会话默认<select aria-label="新会话默认许可" value={defaultPermission} onChange={event => onDefaultPermission(event.currentTarget.value)}>
        {Object.entries(agentPermissionLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>}
    </div>
    {!agent.ready() && <p role="status" className="agent-missing">对话 Agent 后端待连接；当前可查看草稿和参考卡，不会向游戏发送消息。</p>}
    <div className="agent-transcript" role="log" aria-live="polite" aria-label="Agent 连续对话">
      {!state.messages.length && <p className="agent-empty">从一个想法开始。也可以选参考卡，说明想保留什么、改变什么。</p>}
      {state.messages.map((row: any, index: number) => <article key={index} data-agent-role={row.role}><strong>{row.role === 'user' ? '你' : row.role === 'tool' ? '草稿工具' : 'Agent'}</strong><p>{row.text}</p></article>)}
    </div>
    {state.proposals.map((row: any) => <section key={row.id} className="agent-proposal" aria-label="待确认草稿提案">
      <h3>{row.proposal.summary}</h3><p>接纳只写工作草稿，不保存原卡。</p>
      {row.proposal.changes.map((change: any) => <div key={change.id}><strong>{change.id}</strong><WorkbenchTextDiff
        before={row.before[change.id]} after={change.delete ? undefined : change.value}
        beforeText={formatted(row.before[change.id])} afterText={change.delete ? '移除此字段' : formatted(change.value)} /></div>)}
      <button type="button" disabled={locked} onClick={() => void agent.accept(row.id)}>确认写入草稿</button>
      <button type="button" disabled={locked} onClick={() => agent.reject(row.id)}>不接纳</button>
    </section>)}
    {draftPort && <div className="agent-draft-actions">
      {onStructure && <button type="button" onClick={onStructure}>查看字段与 Diff</button>}
      {draftPort.readHistory && <button type="button" disabled={locked} onClick={() => void historyAction()}>查看草稿时间线</button>}
      {typeof draftPort.rollbackDraft === 'function' && history?.map(row => <button type="button" key={row.id} disabled={locked} onClick={() => void historyAction(row.id)}>恢复输入：{row.label}</button>)}
    </div>}
    {(state.references.length > 0 || referenceChoices.length > 0) && <div className="agent-references" aria-label="只读参考卡">
      {state.references.map((row: any) => <span key={row.runtimeId + ':' + row.workId}>{row.title}<button type="button" aria-label={`移除参考卡 ${row.title}`} disabled={locked}
        onClick={() => agent.removeReference(row.runtimeId, row.workId)}>×</button></span>)}
      <label>选参考卡<select aria-label="选参考卡" value={referenceId} disabled={locked} onChange={event => setReferenceId(event.currentTarget.value)}>
        <option value="">选择只读参考…</option>{referenceChoices.map((row: any) => <option key={referenceKey(row)} value={referenceKey(row)}>{row.title} · {row.runtimeId}</option>)}</select></label>
      <button type="button" disabled={locked || !reference} onClick={() => { if (reference) agent.addReference(reference); setReferenceId(''); }}>关联参考卡</button>
    </div>}
    {agent.ready() && <form onSubmit={event => { event.preventDefault(); if (!locked) void agent.send(); }}>
      <label className="agent-input-label">给 Agent 的消息<textarea ref={inputRef} aria-label="给 Agent 的消息" rows={3} value={state.input} disabled={locked}
        placeholder="继续聊你的设想，或请助手读卡、改稿…" onChange={event => agent.setInput(event.currentTarget.value)} /></label>
      <button type="submit" disabled={locked || state.error?.unknown === true || !agent.ready() || !state.input.trim()}>{state.phase === 'running' ? '正在回复…' : '发送'}</button>
    </form>}
    {error && <div role="alert" data-region="agent-failure" data-failure-kind={failure?.kind ?? 'other'}>
      {failure ? <><strong>{failure.message}</strong><p>{failure.description}</p>
        <details><summary>技术详情</summary><p>{error.code}：{error.message ?? String(error)}</p></details>
        {onModelSettings && <button type="button" data-action="repair-model" disabled={locked} onClick={() => onModelSettings(failure.kind)}>{failure.settingsLabel}</button>}
        {failure.kind === 'filter' && <button type="button" data-action="rewrite-input" disabled={locked} onClick={() => inputRef.current?.focus()}>改写这句</button>}
        {failure.kind === 'service' && state.error === error && error.unknown !== true && <button type="button" data-action="retry-agent" disabled={locked || !agent.ready() || !state.input.trim()} onClick={() => void agent.send()}>重试</button>}
      </> : <p>{error.code}：{error.message ?? String(error)}</p>}
    </div>}
    {state.error?.unknown === true && <p role="status">这次结果尚未确认，原输入保留。请由原服务查询结果或明确关闭，不再次发送。</p>}
    {state.phase === 'closed' && <p role="status">会话已关闭。重新进入可开始新对话；旧消息仍保留在本页。</p>}
  </section>;
}
