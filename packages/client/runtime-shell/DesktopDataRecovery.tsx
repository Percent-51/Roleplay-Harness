import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import styles from './DesktopDataRecovery.css';

type Snapshot = { id: string; status: 'complete' | 'incomplete'; createdAt?: string; files?: number; bytes?: number; code?: string };
type Description = { dataRoot: string; shellRoot: string; snapshotStoreRoot: string;
  capabilities: { createSnapshot: boolean; restoreSnapshot: boolean };
  recoveryState?: { needsRecovery: true; recoveryId: string; code?: string; committed?: true; result?: Restored;
    recovery: { originalRestored?: boolean; locations: { originalAt: string; snapshotAt: string }[] } } };
type Restored = { restored: true; snapshotId: string; started: false; preservedDataRoot: string; preservedShellRoot: string };
export type DesktopDataRecoveryService = {
  describe(): Promise<Description>; listSnapshots(): Promise<Snapshot[]>;
  createSnapshot(): Promise<Snapshot & { completed: true }>;
  restoreSnapshot(input: { snapshotId: string; confirmed: true }): Promise<Restored>;
  resolveRecovery?(input: { recoveryId: string }): Promise<{ resolved: true; recoveryId: string; evidence: string }>;
};
const bytes = (value: number) => value < 1024 ? `${value} 字节` : value < 1024 * 1024 ? `${(value / 1024).toFixed(1)} KiB` : `${(value / (1024 * 1024)).toFixed(1)} MiB`;
type Scope = Pick<Description, 'dataRoot' | 'shellRoot' | 'snapshotStoreRoot'>;
type Pending = { kind: 'read' | 'create' | 'restore' | 'resolve'; scope?: Scope; snapshotId?: string; submitted: boolean };
type Issue = { scope: Scope; snapshotId?: string; recoveryId: string; error: string; paths: string[]; restored?: Restored };
const scopeKey = (scope: Scope) => JSON.stringify([scope.dataRoot, scope.shellRoot, scope.snapshotStoreRoot]);
const time = (value?: string) => value ? new Date(value).toLocaleString('zh-CN', { hour12: false }) : '时间未确认';

export function DesktopDataRecovery({ service }: { service: DesktopDataRecoveryService }) {
  const [description, setDescription] = useState<Description>();
  const [snapshots, setSnapshots] = useState<Snapshot[]>([]), [selected, setSelected] = useState('');
  const [confirmed, setConfirmed] = useState(false), [busy, setBusy] = useState(false);
  const [error, setError] = useState(''), [recoveryPaths, setRecoveryPaths] = useState<string[]>([]), [notice, setNotice] = useState('');
  const [restored, setRestored] = useState<Restored>();
  const [needsRecovery, setNeedsRecovery] = useState(false), [recoveryId, setRecoveryId] = useState('');
  const [secondaryError, setSecondaryError] = useState('');
  const epoch = useRef(0), pending = useRef<Pending | null>(null);
  const currentScope = useRef<Description>();
  const unresolved = useRef(false), issues = useRef(new Map<string, Issue>()), binding = useRef(service);
  binding.current = service;
  const reloadButton = useRef<HTMLButtonElement>(null);
  const completionFocus = useRef<{ owner: DesktopDataRecoveryService; generation: number; trigger: HTMLButtonElement;
    moved: boolean; destination?: 'reload'; dispose(): void } | null>(null);
  const clearCompletionFocus = () => { completionFocus.current?.dispose(); completionFocus.current = null; };
  const beginCompletionFocus = (trigger?: HTMLButtonElement) => {
    clearCompletionFocus();
    if (!trigger || trigger.ownerDocument.activeElement !== trigger) return null;
    const request = { owner: service, generation: epoch.current, trigger, moved: false,
      destination: undefined as 'reload' | undefined, dispose: () => {} };
    const onFocus = (event: FocusEvent) => { if (event.target !== trigger) request.moved = true; };
    const onFocusOut = (event: FocusEvent) => {
      if (event.target === trigger && trigger.isConnected && !trigger.matches(':disabled')) request.moved = true;
    };
    trigger.ownerDocument.addEventListener('focusin', onFocus);
    trigger.ownerDocument.addEventListener('focusout', onFocusOut);
    request.dispose = () => {
      trigger.ownerDocument.removeEventListener('focusin', onFocus);
      trigger.ownerDocument.removeEventListener('focusout', onFocusOut);
    };
    completionFocus.current = request;
    return request;
  };
  useLayoutEffect(() => {
    if (busy) return;
    const request = completionFocus.current;
    if (!request) return;
    clearCompletionFocus();
    if (!request.destination || request.owner !== binding.current || request.generation !== epoch.current
      || request.moved || request.trigger.isConnected || request.trigger.ownerDocument.activeElement !== request.trigger.ownerDocument.body) return;
    const target = reloadButton.current;
    if (target?.isConnected && !target.matches(':disabled')) target.focus();
  });
  const showIssue = (issue?: Issue) => {
    if (issue || unresolved.current) setConfirmed(false);
    unresolved.current = !!issue; setNeedsRecovery(!!issue); setRecoveryId(issue?.recoveryId ?? '');
    if (issue) { setError(issue.error); setRecoveryPaths(issue.paths); if (issue.restored) setRestored(issue.restored); }
    else { setError(''); setRecoveryPaths([]); }
  };
  const readIssue = (next: Description) => {
    const key = scopeKey(next), previous = issues.current.get(key), durable = next.recoveryState;
    if (!durable?.needsRecovery) { showIssue(previous); return; }
    if (previous?.snapshotId && durable.result?.snapshotId !== undefined && previous.snapshotId !== durable.result.snapshotId) {
      showIssue(previous); setSecondaryError('读回的备份身份与原提交不一致，原未决恢复和位置保持；不能核定另一备份的结果。'); return;
    }
    if (previous?.recoveryId && previous.recoveryId !== durable.recoveryId) {
      showIssue(previous); setSecondaryError('读回的恢复代际与原未决恢复不一致，原状态保持；请由正常入口核对。'); return;
    }
    const committed = durable.committed === true && durable.result?.restored === true ? durable.result : undefined;
    const issue: Issue = { scope: next, snapshotId: previous?.snapshotId ?? durable.result?.snapshotId, recoveryId: durable.recoveryId,
      error: committed ? `数据已恢复，但完成记录尚未确认${durable.code ? `（${durable.code}）` : ''}。请核对这次恢复，不要再次恢复。`
        : `恢复结果还未确认${durable.code ? `（${durable.code}）` : ''}。当前数据已保护，请勿再次恢复。`,
      paths: committed ? [committed.preservedDataRoot, committed.preservedShellRoot] : durable.recovery.locations.flatMap(row => [row.originalAt, row.snapshotAt]),
      restored: committed ?? previous?.restored };
    issues.current.set(key, issue); showIssue(issue);
  };
  const run = async (action: (current: () => boolean, token: Pending) => Promise<void>, kind: 'read' | 'create' | 'restore' | 'resolve' = 'read', trigger?: HTMLButtonElement) => {
    if (pending.current) return;
    const focusRequest = beginCompletionFocus(trigger);
    const token: Pending = { kind, scope: description, snapshotId: kind === 'restore' ? selected : undefined, submitted: false }, generation = epoch.current, owner = service; pending.current = token; setBusy(true);
    const current = () => epoch.current === generation && pending.current === token && binding.current === owner;
    try { await action(current, token); }
    catch (failure) {
      if (!current()) return;
      const original = failure as { code?: string; committed?: boolean; dataRecoveryResult?: Restored; partialSnapshotRoot?: string;
        recoveryId?: string; dataRecovery?: { originalRestored?: boolean; locations?: { originalAt: string; snapshotAt: string }[] } };
      const code = typeof original?.code === 'string' ? `（${original.code}）` : '';
      if (unresolved.current) { setSecondaryError(`本次核对未完成${code}，当前数据仍受保护，请勿再次恢复。`); return; }
      if (token.kind === 'read') { setError(`备份列表无法读取${code}。请重新读取；当前数据没有改动。`); return; }
      let durable: Description['recoveryState'], readback: Description | undefined;
      try { const next = await owner.describe();
        if (token.scope && scopeKey(next) !== scopeKey(token.scope)) throw new Error('恢复状态范围与本次提交不一致。');
        durable = next.recoveryState; readback = next; }
      catch { if (current()) setSecondaryError('本次恢复状态读取失败；原错误仍在，请由正常入口核定。'); }
      if (!current()) return;
      if (token.kind === 'restore' && token.submitted && token.scope && readback && readback.recoveryState === undefined
        && !issues.current.has(scopeKey(token.scope)) && original?.code === 'DESKTOP_DATA_COMPATIBILITY_REQUIRED'
        && original.committed !== true && original.dataRecoveryResult === undefined && original.recoveryId === undefined
        && original.dataRecovery === undefined && original.partialSnapshotRoot === undefined) {
        token.submitted = false; currentScope.current = readback; setDescription(readback); setConfirmed(false);
        setError(`此备份的当前数据兼容性尚未确认${code}。本次未恢复，也没有自动重试；请重新选择备份或创建完整备份。`);
        return;
      }
      if (token.submitted || durable?.needsRecovery || original?.recoveryId || original?.dataRecovery?.originalRestored === false) {
        unresolved.current = true; setNeedsRecovery(true); setRecoveryId(durable?.recoveryId ?? original.recoveryId ?? ''); setConfirmed(false);
      }
      const committedResult = durable?.committed === true ? durable.result : original?.committed === true ? original.dataRecoveryResult : undefined;
      if (token.submitted && token.scope && token.snapshotId && committedResult?.snapshotId !== undefined && committedResult.snapshotId !== token.snapshotId) {
        const issue: Issue = { scope: token.scope, snapshotId: token.snapshotId, recoveryId: '',
          error: `数据恢复结果尚未确认${code}。请由正常入口核定，不要重复恢复。`,
          paths: [token.scope.dataRoot, token.scope.shellRoot, token.snapshotId] };
        issues.current.set(scopeKey(token.scope), issue); showIssue(issue);
        setSecondaryError('读回的备份身份与原提交不一致，原未决恢复和位置保持；不能核定另一备份的结果。'); return;
      }
      const paths = committedResult?.restored === true ? [committedResult.preservedDataRoot, committedResult.preservedShellRoot]
        : [...(original?.partialSnapshotRoot ? [original.partialSnapshotRoot] : []), ...((durable?.recovery ?? original?.dataRecovery)?.locations?.flatMap(row => [row.originalAt, row.snapshotAt]) ?? [])];
      if (!paths.length && token.submitted && token.scope) paths.push(token.scope.dataRoot, token.scope.shellRoot, ...(token.snapshotId ? [token.snapshotId] : []));
      const retain = (text: string) => {
        if (unresolved.current && token.scope) issues.current.set(scopeKey(token.scope), { scope: token.scope, snapshotId: token.snapshotId,
          recoveryId: durable?.recoveryId ?? original.recoveryId ?? '', error: text, paths, restored: committedResult });
        setError(text); setRecoveryPaths(paths);
      };
      if (committedResult?.restored === true) {
        setRestored(committedResult); setConfirmed(false);
        retain(`数据已恢复，但完成记录写入失败${code}。恢复前原档仍完整保留，不要重复恢复；请由正常入口核对后重新打开。`);
        return;
      }
      const recovery = durable?.recovery ?? original?.dataRecovery;
      retain(recovery?.originalRestored === true ? `恢复未完成，当前原档已保留或恢复${code}。请先核对保留位置，再决定下一步。`
        : recovery ? `恢复未完成，部分原档尚未回到原位置${code}。请保留所有目录，由正常运行入口处理恢复。`
          : token.submitted ? `数据恢复结果尚未确认${code}。请由正常入口核定，不要重复恢复。`
            : `数据动作未完成${code}。没有自动重试，请保留当前数据和记录。`);
    } finally {
      if (completionFocus.current === focusRequest && (!current() || !focusRequest?.destination)) clearCompletionFocus();
      if (current()) { pending.current = null; setBusy(false); }
    }
  };
  const load = async (current: () => boolean) => {
    const next = await service.describe();
    if (!current()) return;
    const previousScope = currentScope.current;
    const scopeChanged = previousScope && scopeKey(next) !== scopeKey(previousScope);
    if (scopeChanged && (unresolved.current || issues.current.has(scopeKey(previousScope)))) {
      const previous = issues.current.get(scopeKey(previousScope));
      if (previous) showIssue(previous);
      setSecondaryError('保护范围已更换，原范围的未决恢复、错误和保留位置仍在；请由正常入口核定。');
      return;
    }
    if (issues.current.has(scopeKey(next)) || next.recoveryState?.needsRecovery) { currentScope.current = next; setDescription(next); readIssue(next); }
    const list = await service.listSnapshots();
    if (current()) {
      currentScope.current = next; setDescription(next); setSnapshots(list);
      readIssue(next);
      if (!unresolved.current && previousScope && scopeChanged && selected) {
        setSelected(''); setConfirmed(false);
        setNotice('保护范围已更换，请核对新范围后重新选择备份。');
      } else if (!unresolved.current && previousScope && selected
        && !list.some(item => item.id === selected && item.status === 'complete')) {
        setSelected(''); setConfirmed(false);
        setNotice('所选备份已不可恢复，请选择新的完整备份。');
      }
    }
  };
  useEffect(() => {
    epoch.current++; pending.current = null; currentScope.current = undefined; setDescription(undefined); setSnapshots([]); setSelected(''); setConfirmed(false);
    unresolved.current = false; setNeedsRecovery(false); setRecoveryId(''); setError(''); setRecoveryPaths([]);
    setNotice(''); setSecondaryError(''); setRestored(undefined);
    void run(load);
    return () => {
      const submission = pending.current;
      if (submission?.submitted && submission.scope) {
        const key = scopeKey(submission.scope);
        if (!issues.current.has(key)) issues.current.set(key, { scope: submission.scope, snapshotId: submission.snapshotId, recoveryId: '',
          error: '恢复过程中连接已退休，结果尚未确认。请由正常入口核定，不要重复恢复。',
          paths: [submission.scope.dataRoot, submission.scope.shellRoot, ...(submission.snapshotId ? [submission.snapshotId] : [])] });
      }
      clearCompletionFocus();
      epoch.current++; pending.current = null;
    };
  }, [service]);
  const create = () => void run(async current => {
    if (unresolved.current) return;
    setError(''); setNotice(''); setRecoveryPaths([]);
    const result = await service.createSnapshot();
    if (!current()) return;
    setNotice(`完整备份已保存：${time(result.createdAt)}。`);
    try { await load(current); }
    catch { if (current()) setError('完整备份已保存，但备份列表暂时读不到。请重新读取，不必重复创建。'); }
  }, 'create');
  const restore = () => {
    if (unresolved.current || !confirmed || snapshots.find(item => item.id === selected)?.status !== 'complete') return;
    setConfirmed(false);
    void run(async (current, token) => {
      setError(''); setNotice(''); setRecoveryPaths([]);
      token.submitted = true;
      const result = await service.restoreSnapshot({ snapshotId: selected, confirmed: true });
      if (!current()) return;
      setRestored(result); setConfirmed(false); setNotice('数据已恢复，恢复前的当前档已完整保留。请经正常入口重新打开应用。');
    }, 'restore');
  };
  const resolve = (event: { currentTarget: HTMLButtonElement }) => {
    if (!service.resolveRecovery || !recoveryId || !description || issues.current.get(scopeKey(description))?.recoveryId !== recoveryId) return;
    void run(async current => {
      const result = await service.resolveRecovery!({ recoveryId });
      if (!current()) return;
      if (result?.resolved !== true || result.recoveryId !== recoveryId || typeof result.evidence !== 'string' || !result.evidence.trim()) throw new Error('正常owner没有确认当前代际安全。');
      issues.current.delete(scopeKey(description)); unresolved.current = false; setNeedsRecovery(false); setRecoveryId(''); setError(''); setSecondaryError(''); setRecoveryPaths([]);
      setNotice('正常运行入口已确认该恢复代际安全。请重新读取备份后再决定下一步。');
      await load(current);
      if (current() && !unresolved.current && completionFocus.current) completionFocus.current.destination = 'reload';
    }, 'resolve', event.currentTarget);
  };
  return <section className="ddr-recovery" aria-label="本地数据备份与恢复" aria-busy={busy}>
    <style>{styles}</style>
    <header><h2>数据与恢复</h2><p>备份作品、存档和桌面配置。恢复前保留当前数据，不删除任何一代原档。</p></header>
    {busy && <p role="status">正在处理本地数据，请勿重复操作…</p>}
    {error && <div role="alert" className="ddr-error"><p>{error}</p>{recoveryPaths.length > 0 && <details><summary>恢复诊断与原档位置</summary><ul>{[...new Set(recoveryPaths)].map(path => <li key={path}>{path}</li>)}</ul></details>}</div>}
    {secondaryError && <p role="alert">{secondaryError}</p>}
    {notice && <p role="status">{notice}</p>}
    <div className="ddr-actions"><button ref={reloadButton} type="button" disabled={busy} onClick={() => void run(load)}>重新读取备份</button>
      {description?.capabilities.createSnapshot && !needsRecovery && <button type="button" className="btn-primary" disabled={busy} onClick={create}>创建完整备份</button>}</div>
    {needsRecovery && <div className="ddr-confirm"><p>恢复结果还未确认，当前数据已保护，请勿再次恢复。</p>
      {service.resolveRecovery && recoveryId ? <button type="button" disabled={busy} onClick={resolve}>核对这次恢复</button>
        : <p className="ddr-hint">应用未接入恢复核对服务。请将上方恢复诊断交给应用维护者；创建与恢复保持锁定。</p>}</div>}
    {description && <>
      <details className="ddr-locations"><summary>本次保护的数据范围</summary><dl>
        <dt>作品、存档与用户配置</dt><dd>{description.dataRoot}</dd><dt>桌面与浏览器持久存储</dt><dd>{description.shellRoot}</dd>
        <dt>本地私有备份</dt><dd>{description.snapshotStoreRoot}</dd></dl></details>
      {!description.capabilities.createSnapshot && <p className="ddr-hint">正常停机保护接口尚未连接，当前不能复制正在使用的数据。</p>}
      <section className="ddr-snapshots" aria-label="可选备份"><h3>选择恢复点</h3>
        {!snapshots.length ? <p>尚无本地完整备份。先创建一个恢复点。</p> : <ul>{snapshots.map(item => <li key={item.id}>
          <label>{description.capabilities.restoreSnapshot && !needsRecovery && item.status === 'complete' && <input type="radio" name="desktop-data-snapshot" checked={selected === item.id} disabled={busy}
            onChange={() => { setSelected(item.id); setConfirmed(false); setRestored(undefined);
              if (notice === '所选备份已不可恢复，请选择新的完整备份。'
                || notice === '保护范围已更换，请核对新范围后重新选择备份。') setNotice(''); }} />}<span>
            <strong>{time(item.createdAt)}</strong><span>{item.status === 'complete' ? `${item.files} 个文件 · ${bytes(item.bytes ?? 0)}` : `备份损坏或不完整，不能恢复${item.code ? `（${item.code}）` : ''}`}</span></span></label>
        </li>)}</ul>}
      </section>
      {description.capabilities.restoreSnapshot && !needsRecovery && snapshots.some(item => item.status === 'complete') && <div className="ddr-confirm"><label><input type="checkbox" checked={confirmed} disabled={busy || !selected}
        onChange={event => setConfirmed(event.target.checked)} />我确认恢复所选备份；恢复前保留当前全部数据。</label>
        <button type="button" disabled={busy || !confirmed} onClick={restore}>恢复所选备份</button></div>}
      {!description.capabilities.restoreSnapshot && <p className="ddr-hint">恢复需要正常停机保护与数据兼容判定，尚未连接时不改原档。</p>}
    </>}
    {restored && <section className="ddr-preserved" aria-label="恢复前原档保留位置"><h3>恢复前的原档仍在</h3><p>{restored.preservedDataRoot}</p><p>{restored.preservedShellRoot}</p><p>尚未重新启动应用。</p></section>}
  </section>;
}
