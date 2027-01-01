import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import styles from './DesktopInstallationRollback.css';

type InstallationRecovery = {
  currentRestored?: boolean; registrationRestored?: boolean;
  currentPreservedAt?: string; previousPreservedAt?: string;
  stateUnknown?: boolean; plannedLocations?: string[];
  directoryCause?: { code: string; message: string }; registrationCause?: { code: string; message: string };
};
export type DesktopInstallationRollbackDescription = {
  installationRoot?: string | null; currentVersion?: string | null;
  previousAvailable?: boolean; previousVersion?: string | null; previousRoot?: string | null;
  capabilities?: { restore?: boolean };
  recoveryState?: { needsRecovery: true; operationId?: string; code?: string; installationRecovery: InstallationRecovery;
    committed?: true; result?: DesktopInstallationRollbackResult; diagnosticCause?: { code: string; message: string } };
};
export type DesktopInstallationRollbackResult = {
  restored?: boolean; registrationRestored?: boolean; userDataModified?: boolean; started?: boolean;
  restoredVersion?: string; failedProgramPreservedAt?: string;
};
export type DesktopInstallationRollbackService = {
  read(): Promise<DesktopInstallationRollbackDescription>;
  restore(input: { confirmed: true; currentVersion: string; previousVersion: string; previousRoot: string }): Promise<DesktopInstallationRollbackResult>;
  resolveRecovery?(input: { operationId: string }): Promise<{
    resolved: true; operationId: string; evidence: string; currentRestored: true; registrationRestored: true;
  }>;
};
type Failure = { code?: unknown; operationId?: string; installationRecovery?: InstallationRecovery };
type Issue = { text: string; code?: string; recovery?: InstallationRecovery; operationId?: string; actual?: DesktopInstallationRollbackResult; original?: unknown;
  committed?: true; diagnosticCause?: { code: string; message: string };
  submittedIdentity?: { installationRoot?: string | null; previousRoot?: string | null } };
type Submission = Pick<DesktopInstallationRollbackDescription, 'installationRoot' | 'currentVersion' | 'previousVersion' | 'previousRoot'>;
const present = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
const status = (value: unknown) => value === true ? '是' : value === false ? '否' : '未确认';
const codeOf = (failure: unknown) => {
  const value = (failure as Failure)?.code;
  return typeof value === 'string' || typeof value === 'number' ? String(value) : undefined;
};
const complete = (value: DesktopInstallationRollbackDescription | undefined) => value?.previousAvailable === true
  && present(value.installationRoot) && present(value.currentVersion) && present(value.previousVersion) && present(value.previousRoot);

export function DesktopInstallationRollback({ service }: { service?: DesktopInstallationRollbackService | null }) {
  const id = useId();
  const [description, setDescription] = useState<DesktopInstallationRollbackDescription>();
  const [selected, setSelected] = useState(false), [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false), [issue, setIssue] = useState<Issue>();
  const [secondary, setSecondary] = useState(''), [locked, setLocked] = useState(false);
  const [result, setResult] = useState<DesktopInstallationRollbackResult>();
  const [notice, setNotice] = useState('');
  const epoch = useRef(0), pending = useRef<{ kind: 'read' | 'restore' | 'resolve' } | null>(null);
  const unresolved = useRef<Issue | null>(null), binding = useRef(service);
  binding.current = service;
  const reloadButton = useRef<HTMLButtonElement>(null);
  const resultTitle = useRef<HTMLHeadingElement>(null);
  const completionFocus = useRef<{ owner: DesktopInstallationRollbackService | null | undefined; generation: number; trigger: HTMLButtonElement;
    moved: boolean; destination?: 'result' | 'reload'; dispose(): void } | null>(null);
  const clearCompletionFocus = () => { completionFocus.current?.dispose(); completionFocus.current = null; };
  const beginCompletionFocus = (trigger?: HTMLButtonElement) => {
    clearCompletionFocus();
    if (!trigger || trigger.ownerDocument.activeElement !== trigger) return null;
    const request = { owner: service, generation: epoch.current, trigger, moved: false,
      destination: undefined as 'result' | 'reload' | undefined, dispose: () => {} };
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
    const target = request.destination === 'result' ? resultTitle.current : reloadButton.current;
    if (target?.isConnected && !target.matches(':disabled')) target.focus();
  });

  const lock = (next: Issue) => { unresolved.current = next; setLocked(true); setIssue(next); setSelected(false); setConfirmed(false); };
  const run = async (kind: 'read' | 'restore' | 'resolve', action: (current: () => boolean) => Promise<void>, trigger?: HTMLButtonElement) => {
    if (!service || pending.current) return;
    const focusRequest = beginCompletionFocus(trigger);
    const submission: Submission | undefined = kind === 'restore' && description ? {
      installationRoot: description.installationRoot, currentVersion: description.currentVersion,
      previousVersion: description.previousVersion, previousRoot: description.previousRoot,
    } : undefined;
    const token = { kind }, generation = epoch.current, owner = service;
    pending.current = token; setBusy(true);
    const current = () => epoch.current === generation && pending.current === token && binding.current === owner;
    try { await action(current); }
    catch (failure) {
      if (!current()) return;
      const code = codeOf(failure), original = failure as Failure;
      if (unresolved.current) {
        setSecondary(`本次${kind === 'resolve' ? '安全核定' : '读取'}未完成${code ? `（${code}）` : ''}；原恢复状态和保留位置未解除。`);
        return;
      }
      let state: DesktopInstallationRollbackDescription['recoveryState'];
      if (kind === 'restore') {
        try {
          const readback = await owner.read(), candidate = readback.recoveryState;
          if (candidate && submission) {
            const actual = candidate.result;
            const sameIdentity = readback.installationRoot === submission.installationRoot && readback.currentVersion === submission.currentVersion
              && (readback.previousVersion === undefined || readback.previousVersion === submission.previousVersion)
              && (readback.previousRoot === undefined || readback.previousRoot === submission.previousRoot)
              && (!present(original?.operationId) || candidate.operationId === original.operationId);
            const sameCommit = candidate.committed !== true || (actual?.restored === true && actual.registrationRestored === true
              && actual.userDataModified === false && actual.started === false && actual.restoredVersion === submission.previousVersion
              && present(actual.failedProgramPreservedAt));
            if (!sameIdentity || !sameCommit) {
              if (!current()) return;
              lock({ text: '本次程序恢复结果尚未确认。请保留提交时的程序位置，由正常安装入口核定，不要重复恢复。', code, original: failure,
                submittedIdentity: { installationRoot: submission.installationRoot, previousRoot: submission.previousRoot } });
              setSecondary('读回的安装身份或恢复代际与本次提交不一致，原未决恢复及提交位置保持；不采用另一代结果，请由正常安装入口核对。');
              return;
            } else state = candidate;
          } else state = candidate;
        }
        catch (secondaryFailure) { if (current()) setSecondary(`恢复状态暂时读不到${codeOf(secondaryFailure) ? `（${codeOf(secondaryFailure)}）` : ''}；原错误仍在，不要重复恢复。`); }
        if (!current()) return;
      }
      const next: Issue = { text: kind === 'read' ? '安装信息暂时读不到，请重新读取。'
        : state?.committed === true ? '程序与安装注册已恢复，但完成记录未确认。请由正常安装入口核对，不要重复恢复。'
          : '程序恢复未完成。请核对原错误和保留位置，再决定下一步。', code,
        recovery: state?.installationRecovery ?? original?.installationRecovery, operationId: state?.operationId ?? original?.operationId, original: failure,
        ...(state?.committed === true ? { committed: true, actual: state.result } : {}), diagnosticCause: state?.diagnosticCause,
        submittedIdentity: submission ? { installationRoot: submission.installationRoot, previousRoot: submission.previousRoot } : undefined };
      if (kind === 'restore'
        && (state?.needsRecovery === true || original?.installationRecovery?.currentRestored !== true || original?.installationRecovery?.registrationRestored !== true)) lock(next);
      else setIssue(next);
    } finally {
      if (completionFocus.current === focusRequest && (!current() || !focusRequest?.destination)) clearCompletionFocus();
      if (current()) { pending.current = null; setBusy(false); }
    }
  };
  const load = async (current: () => boolean) => {
    setDescription(undefined); setSelected(false); setConfirmed(false);
    const next = await service!.read();
    if (!current()) return;
    setDescription(next);
    if (!unresolved.current) {
      if (next?.recoveryState?.needsRecovery === true) lock({ text: next.recoveryState.committed === true
        ? '程序与安装注册已恢复，但完成记录未确认。请由正常安装入口核对，不要重复恢复。'
        : '上次程序恢复尚未完成。保留两代程序，由正常安装入口核定。',
        code: next.recoveryState.code, operationId: next.recoveryState.operationId, recovery: next.recoveryState.installationRecovery,
        ...(next.recoveryState.committed === true ? { committed: true, actual: next.recoveryState.result } : {}), diagnosticCause: next.recoveryState.diagnosticCause });
      else { setIssue(undefined); setSecondary(''); }
    }
  };
  useEffect(() => {
    epoch.current++; pending.current = null; setBusy(false); setDescription(undefined);
    setSelected(false); setConfirmed(false); setResult(undefined); setSecondary(''); setNotice('');
    if (!unresolved.current) setIssue(undefined);
    if (service) void run('read', load);
    return () => {
      if (pending.current?.kind === 'restore' && !unresolved.current) {
        unresolved.current = { text: '恢复过程中连接已退休，结果尚未确认。请由正常安装入口核定，不要重复恢复。' };
        setLocked(true); setIssue(unresolved.current);
      }
      clearCompletionFocus();
      epoch.current++; pending.current = null;
    };
  }, [service]);

  const canRestore = !!service && complete(description) && description?.capabilities?.restore === true && !locked && !result;
  const restore = (event: { currentTarget: HTMLButtonElement }) => {
    if (!canRestore || !selected || !confirmed || pending.current) return;
    const input = { confirmed: true as const, currentVersion: description!.currentVersion!,
      previousVersion: description!.previousVersion!, previousRoot: description!.previousRoot! };
    setConfirmed(false); setSelected(false);
    void run('restore', async current => {
      setIssue(undefined); setSecondary(''); setNotice('');
      const actual = await service!.restore(input);
      if (!current()) return;
      if (actual?.restored !== true || actual.registrationRestored !== true || actual.userDataModified !== false
        || actual.started !== false || actual.restoredVersion !== input.previousVersion || !present(actual.failedProgramPreservedAt)) {
        lock({ text: '返回状态未确认完整恢复，不能再次恢复。请保留原程序，由正常安装入口核定。', actual: actual ?? {} });
        return;
      }
      setResult(actual);
      if (completionFocus.current) completionFocus.current.destination = 'result';
    }, event.currentTarget);
  };
  const resolve = (event: { currentTarget: HTMLButtonElement }) => {
    const operationId = unresolved.current?.operationId;
    if (!present(operationId) || !service?.resolveRecovery) return;
    void run('resolve', async current => {
      setNotice('');
      const actual = await service.resolveRecovery!({ operationId });
      if (!current()) return;
      if (actual?.resolved !== true || actual.operationId !== operationId || !present(actual.evidence)
        || actual.currentRestored !== true || actual.registrationRestored !== true) {
        throw Object.assign(new Error('安装 owner 尚未确认同一恢复代际安全。'), { code: 'DESKTOP_ROLLBACK_SAFETY_UNCONFIRMED' });
      }
      unresolved.current = null; setLocked(false); setIssue(undefined); setSecondary('');
      await load(current);
      if (current() && !unresolved.current) {
        setNotice('正常安装入口已确认该恢复代际安全。请核对安装信息，重新选择并确认后再决定是否恢复。');
        if (completionFocus.current) completionFocus.current.destination = 'reload';
      }
    }, event.currentTarget);
  };
  return <section className="dir-rollback" aria-label="恢复上一版程序" aria-busy={busy}>
    <style>{styles}</style>
    <header><h2>恢复上一版程序</h2><p>更新后遇到问题？恢复保留的上一版本及安装注册，不改作品、存档和用户配置。</p></header>
    {busy && <p role="status">{pending.current?.kind === 'restore' ? '正在恢复程序与安装注册，请勿重复操作…' : '正在核对安装信息…'}</p>}
    {!service && <p role="status">正常安装服务尚未连接，当前不能恢复程序。</p>}
    {issue && <div className="dir-issue" role="alert"><p>{issue.text}{issue.code ? `（${issue.code}）` : ''}</p>
      {issue.recovery && <><dl><dt>当前程序已复原</dt><dd>{status(issue.recovery.currentRestored)}</dd>
        <dt>当前安装注册已复原</dt><dd>{status(issue.recovery.registrationRestored)}</dd></dl>
        {present(issue.recovery.currentPreservedAt) && <p>当前程序保留在：{issue.recovery.currentPreservedAt}</p>}
        {present(issue.recovery.previousPreservedAt) && <p>上一版保留在：{issue.recovery.previousPreservedAt}</p>}</>}
      {issue.recovery?.stateUnknown && <p>实际恢复状态未确认。以下为原操作计划位置，不表示程序已经移动或复原：</p>}
      {issue.recovery?.plannedLocations?.map(path => <p key={path}>计划保留位置：{path}</p>)}
      {issue.recovery?.directoryCause && <p>目录复原诊断：{issue.recovery.directoryCause.message}（{issue.recovery.directoryCause.code}）</p>}
      {issue.recovery?.registrationCause && <p>注册复原诊断：{issue.recovery.registrationCause.message}（{issue.recovery.registrationCause.code}）</p>}
      {issue.diagnosticCause && <p>记录诊断：{issue.diagnosticCause.message}（{issue.diagnosticCause.code}）</p>}
      {issue.submittedIdentity && <dl><dt>提交时核定的当前位置</dt><dd>{issue.submittedIdentity.installationRoot ?? '未确认'}</dd>
        <dt>提交时核定的上一版位置</dt><dd>{issue.submittedIdentity.previousRoot ?? '未确认'}</dd></dl>}
      {issue.actual && <dl><dt>程序已恢复</dt><dd>{status(issue.actual.restored)}</dd><dt>安装注册已恢复</dt><dd>{status(issue.actual.registrationRestored)}</dd>
        <dt>用户数据已修改</dt><dd>{status(issue.actual.userDataModified)}</dd><dt>应用已启动</dt><dd>{status(issue.actual.started)}</dd>
        <dt>实际恢复版本</dt><dd>{issue.actual.restoredVersion ?? '未确认'}</dd><dt>原程序保留位置</dt><dd>{issue.actual.failedProgramPreservedAt ?? '未确认'}</dd></dl>}
    </div>}
    {secondary && <p role="alert" className="dir-secondary">{secondary}</p>}
    {notice && <p role="status">{notice}</p>}
    {service && <div className="dir-actions"><button ref={reloadButton} type="button" disabled={busy} onClick={() => void run('read', load)}>重新读取安装信息</button></div>}
    {locked && <div className="dir-recovery"><h3>先核定未完成的恢复</h3><p>恢复已锁定。重新读取不会清除这个状态，也不会删除保留的程序。</p>
      {service?.resolveRecovery && present(unresolved.current?.operationId)
        ? <button type="button" disabled={busy} onClick={resolve}>请正常安装入口核定恢复安全</button>
        : <p className="dir-hint">安全核定接口或准确操作记录未连接，请保留两代程序及原错误。</p>}</div>}
    {description && !result && <>
      <dl className="dir-versions"><dt>当前版本</dt><dd>{present(description.currentVersion) ? description.currentVersion : '未确认'}</dd>
        <dt>当前安装位置</dt><dd>{present(description.installationRoot) ? description.installationRoot : '未确认'}</dd></dl>
      {description.previousAvailable === false ? <p className="dir-empty">尚无保留的上一版本。首次安装无需恢复；你的作品、存档与配置不受影响。</p>
        : !complete(description) ? <p className="dir-hint">上一版本或保留位置尚未确认，当前不能恢复。请重新读取安装信息。</p>
          : canRestore ? <fieldset className="dir-selection" disabled={busy}><legend>选择要恢复的版本</legend>
            <label htmlFor={`${id}-previous`}><input id={`${id}-previous`} type="radio" name={`${id}-version`} checked={selected}
              onChange={() => { setSelected(true); setConfirmed(false); }} /><span><strong>{description.previousVersion}</strong><span>保留位置：{description.previousRoot}</span></span></label>
          </fieldset> : <p className="dir-hint">保留的上一版：{description.previousVersion} · {description.previousRoot}</p>}
      {canRestore && <div className="dir-confirm"><label htmlFor={`${id}-confirm`}><input id={`${id}-confirm`} type="checkbox" checked={confirmed}
        disabled={busy || !selected} onChange={event => setConfirmed(event.target.checked)} />
        我确认从 {description.currentVersion} 恢复到 {description.previousVersion}，只恢复程序和安装注册，不改用户数据。</label>
        <p className="dir-hint">当前程序将完整保留。恢复后不自动启动，也不自动降级数据格式。</p>
        <button type="button" className="dir-primary" disabled={busy || !selected || !confirmed} onClick={restore}>恢复所选版本</button></div>}
      {complete(description) && description.capabilities?.restore !== true && <p className="dir-hint">正常全子进程退出及安装注册恢复接口尚未就绪，当前不移动程序。</p>}
    </>}
    {result && <section className="dir-result" aria-label="程序恢复结果"><h3 ref={resultTitle} tabIndex={-1}>已恢复到 {result.restoredVersion}</h3>
      <p role="status">程序与安装注册已恢复；用户数据未修改，应用尚未重新启动。</p><dl><dt>恢复前的程序仍保留在</dt><dd>{result.failedProgramPreservedAt}</dd></dl>
      <p className="dir-hint">请先由正常安装入口核定数据兼容，再决定是否重新打开应用。</p></section>}
  </section>;
}
