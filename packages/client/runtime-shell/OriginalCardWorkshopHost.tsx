import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { RphOriginalWorkshopPanel, SillyTavernOriginalWorkshopPanel } from './OriginalCardWorkshopPanel.tsx';
import { createOriginalCardWorkshopSessions } from './original-card-workshop-sessions.mjs';
import { OriginalWorldbookPanel } from './OriginalWorldbookPanel.tsx';
import { OriginalRegexPanel } from './OriginalRegexPanel.tsx';
import { OriginalBasicPanel } from './OriginalBasicPanel.tsx';
import originalCardWorkshopCss from './original-card-workshop.css';
import { isLegacyTemplateRuntime } from '../../compatibility/legacy-template-namespace.mjs';

/** Keep opened panels mounted so navigation does not discard unapplied source text. */
export function OriginalCardWorkshopHost({ service, scope, visible, disabled = false, canSaveFields = false, tab = 'source', sourceFocus = 'ui', currentPlay, onSaved }: {
  service?: any; scope: { runtimeId: string; workId: string } | null; visible: boolean; disabled?: boolean; canSaveFields?: boolean; tab?: 'basic' | 'source' | 'worldbook' | 'regex'; sourceFocus?: 'ui' | 'preset'; currentPlay?: any; onSaved?(): Promise<any>;
}) {
  const sessions = useMemo(() => createOriginalCardWorkshopSessions(service), [service]);
  const [pendingSources, setPendingSources] = useState<Record<string, boolean>>({});
  const [applicationError, setApplicationError] = useState<string | null>(null);
  const rows = useSyncExternalStore(sessions.subscribe, sessions.getSnapshot, sessions.getSnapshot);
  useEffect(() => () => sessions.dispose(), [sessions]);
  useEffect(() => { if (visible && scope && !disabled) void sessions.open(scope); }, [sessions, visible, scope?.runtimeId, scope?.workId, disabled]);
  const selected = rows.find((row: any) => row.scope.runtimeId === scope?.runtimeId && row.scope.workId === scope?.workId);
  const save = async (row: any, snapshot: any) => {
    const receipt = await row.save(snapshot); setApplicationError(null);
    try { await onSaved?.(); }
    catch (error: any) { setApplicationError(`已保存版本 ${receipt.revision}，当前聊天读取失败：${error.message}`); }
    return receipt;
  };
  const definition = currentPlay?.stShellState?.compiled?.definition;
  const receipt = selected?.saveReceipt;
  const applied = receipt && definition?.displayRevision === receipt.revision;
  const firstTurn = definition && receipt && definition.requestRevision === receipt.revision ? definition.requestTurn : definition?.nextTurn;
  const changeLabels = (application: string) => [...new Set((receipt?.changes ?? []).filter((item: any) => item.application === application).map((item: any) => item.label))].join('、');
  return <div hidden={!visible} data-region="original-card-workshop-host">
    <style>{originalCardWorkshopCss}</style>
    {visible && receipt && <p role="status" aria-live="polite" data-region="workshop-save-receipt">
      已保存版本 {receipt.revision}。{changeLabels('next-turn') && `${changeLabels('next-turn')}：${definition ? `当前局从第 ${firstTurn} 轮使用新版` : '下一次生成读取新版'}。`}
      {changeLabels('display-and-next-turn') && `${changeLabels('display-and-next-turn')}：${applied ? '当前消息已重画' : '返回当前局后重画'}，${definition ? `送模从第 ${firstTurn} 轮使用新版` : '送模从下一轮使用新版'}。`}
      {changeLabels('new-session') && `${changeLabels('new-session')}：仅对新会话生效，当前存档开场不变。`}
      {changeLabels('reload') && `${changeLabels('reload')}：继续原档后加载。`}
      {receipt?.sourceError && `原卡这次读不到，内容已经存下，但改了哪几项列不出来（${receipt.sourceError.code}）。`}
      {definition?.requestRevision !== undefined && `当前局上一次生成使用版本 ${definition.requestRevision}（第 ${definition.requestTurn} 轮）。`}
    </p>}
    {visible && applicationError && <p role="alert">{applicationError}</p>}
    {visible && tab === 'source' && sourceFocus === 'ui' && <p role="status">{selected?.save ? '应用后保存到作品工作副本；原卡文件保留，重开客户端后继续使用已保存内容。' : canSaveFields ? '下方卡字段编辑保存到作品；此完整源代码区保留原文并用于下载。' : '这里可编辑完整原文并下载；尚未连接作品工作副本保存。'}</p>}
    {visible && !scope && <p role="status">请从左侧明确选择原卡，再编辑{tab === 'basic' ? '基本字段草稿' : tab === 'worldbook' ? '世界书工作副本' : tab === 'regex' ? '正则工作副本' : sourceFocus === 'preset' ? '预设' : 'UI 模板与变量'}。</p>}
    {visible && scope && !sessions.ready() && <p role="status">完整原卡读取与下载尚未连接；不会从有限字段重建原卡。</p>}
    {visible && selected?.phase === 'loading' && <p role="status">正在读取完整原卡…</p>}
    {visible && selected?.error && <div><p role="alert">{selected.error.code ? `${selected.error.code}：` : ''}{selected.error.message ?? String(selected.error)}</p>
      <button type="button" className="mrs-quiet" disabled={disabled} onClick={() => void sessions.open(scope)}>重新读取原卡</button></div>}
    {rows.filter((row: any) => row.draft).map((row: any) => <div key={row.draft.id} hidden={row !== selected}>
      <fieldset disabled={disabled || row.saving === true} style={{ border: 0, margin: 0, padding: 0, minWidth: 0 }}>
        <div hidden={tab !== 'basic'}><OriginalBasicPanel draft={row.draft} pngAvailable={row.pngAvailable} onExport={row.export} onSave={row.save ? snapshot => save(row, snapshot) : undefined} savedDraftRevision={row.savedDraftRevision} active={visible && row === selected && tab === 'basic'} disabled={disabled} sourcePending={pendingSources[row.draft.id] === true || pendingSources[`${row.draft.id}:preset`] === true} /></div>
        <div hidden={tab !== 'worldbook'}><OriginalWorldbookPanel draft={row.draft} pngAvailable={row.pngAvailable} onExport={row.export} onSave={row.save ? snapshot => save(row, snapshot) : undefined} savedDraftRevision={row.savedDraftRevision} active={visible && row === selected && tab === 'worldbook'} disabled={disabled} sourcePending={pendingSources[row.draft.id] === true || pendingSources[`${row.draft.id}:preset`] === true} /></div>
        <div hidden={tab !== 'regex'}><OriginalRegexPanel draft={row.draft} pngAvailable={row.pngAvailable} onExport={row.export} onSave={row.save ? snapshot => save(row, snapshot) : undefined} savedDraftRevision={row.savedDraftRevision} active={visible && row === selected && tab === 'regex'} disabled={disabled} sourcePending={pendingSources[row.draft.id] === true || pendingSources[`${row.draft.id}:preset`] === true} /></div>
        <div hidden={tab !== 'source' || !isLegacyTemplateRuntime(row.scope.runtimeId) && sourceFocus !== 'ui'}>{isLegacyTemplateRuntime(row.scope.runtimeId) ? <RphOriginalWorkshopPanel draft={row.draft} pngAvailable={row.pngAvailable} onExport={row.export} onSave={row.save ? snapshot => save(row, snapshot) : undefined} savedDraftRevision={row.savedDraftRevision} active={visible && row === selected && tab === 'source'} onPendingChange={pending => setPendingSources(previous => ({ ...previous, [row.draft.id]: pending }))} />
          : <SillyTavernOriginalWorkshopPanel focus="ui" draft={row.draft} pngAvailable={row.pngAvailable} onExport={row.export} onSave={row.save ? snapshot => save(row, snapshot) : undefined} savedDraftRevision={row.savedDraftRevision} active={visible && row === selected && tab === 'source' && sourceFocus === 'ui'} onPendingChange={pending => setPendingSources(previous => ({ ...previous, [row.draft.id]: pending }))} />}</div>
        {!isLegacyTemplateRuntime(row.scope.runtimeId) && <div hidden={tab !== 'source' || sourceFocus !== 'preset'}><SillyTavernOriginalWorkshopPanel focus="preset" draft={row.draft} pngAvailable={row.pngAvailable} onExport={row.export} onSave={row.save ? snapshot => save(row, snapshot) : undefined} savedDraftRevision={row.savedDraftRevision} active={visible && row === selected && tab === 'source' && sourceFocus === 'preset'} onPendingChange={pending => setPendingSources(previous => ({ ...previous, [`${row.draft.id}:preset`]: pending }))} /></div>}
      </fieldset>
    </div>)}
  </div>;
}
