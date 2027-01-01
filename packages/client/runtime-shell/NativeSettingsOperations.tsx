import { useEffect, useRef, useState } from 'react';
import type { NativeSettingsDto, NativeSettingsScope } from './NativeRuntimeSettings.tsx';
import styles from './NativeSettingsOperations.css';

type OperationId = 'selectPreset' | 'setPresetEnabled' | 'setPresetOrder' | 'setRegexEnabled' | 'setWorldbookEnabled' | 'grantScopedRegex' | 'reloadPreview';
type Target = { targetId: string; kind: string; label: string; storedEnabled?: boolean; effectiveEnabled?: boolean };
type Catalog = { contract: 'native-operation-catalog@1'; scope: NativeSettingsScope; revision: string;
  operations: Record<OperationId, boolean>; targets: Target[] };
type Operation = { id: 'selectPreset'; targetId: string } | { id: 'setPresetOrder'; targetIds: string[] }
  | { id: 'setPresetEnabled' | 'setRegexEnabled' | 'setWorldbookEnabled'; targetId: string; enabled: boolean };
type Receipt = { contract: 'native-operation@1'; scope: NativeSettingsScope; operationId: string; operation: string;
  committed: boolean; applied: boolean; requiresReopen: boolean; current: NativeSettingsDto };
export type NativeSettingsOperationService = { contract: 'native-operations-remote@1';
  readOperations(scope: NativeSettingsScope): Promise<Catalog>;
  operate(input: { scope: NativeSettingsScope; revision: string; operation: Operation }): Promise<Receipt> };
type Outcome = { message?: string; code?: string; operationId?: string; committed: boolean; applied: boolean;
  unknown: boolean; requiresReopen?: boolean; failed: boolean };
type Props = { service: NativeSettingsOperationService; editingBinding: object; scope: NativeSettingsScope; disabledReason?: string;
  beginOperation: () => (() => void) | null; onCurrent: (value: NativeSettingsDto) => void;
  onUnconfirmed: (committed: boolean) => void };
const sameScope = (a: NativeSettingsScope, b: NativeSettingsScope) =>
  ['instanceId', 'runtimeId', 'kind', 'workId', 'sessionId'].every(key => a?.[key as keyof NativeSettingsScope] === b[key as keyof NativeSettingsScope]);
const kinds = {
  rph: { preset: 'rph-settings-preset', regex: ['rph-settings-regex'], worldbook: 'rph-settings-worldbook' },
  sillytavern: { preset: 'preset', regex: ['st-regex-global', 'st-regex-scoped', 'st-regex-preset'], worldbook: 'worldbook-entry' },
} as const;
const stRegexGroups = [
  { kind: 'st-regex-global', label: '全局正则 · GLOBAL' },
  { kind: 'st-regex-scoped', label: '当前单卡正则 · SCOPED' },
  { kind: 'st-regex-preset', label: '当前预设正则 · PRESET' },
] as const;
const enabledText = (value?: boolean) => value === undefined ? '未公告' : value ? '开启' : '关闭';

export function NativeSettingsOperations({ service, editingBinding, scope, disabledReason, beginOperation, onCurrent, onUnconfirmed }: Props) {
  const [catalog, setCatalog] = useState<Catalog>();
  const [order, setOrder] = useState<string[]>([]);
  const [expired, setExpired] = useState(false);
  const [busy, setBusy] = useState(false);
  const [readError, setReadError] = useState('');
  const [outcome, setOutcome] = useState<Outcome>();
  const [confirmRead, setConfirmRead] = useState(false);
  const epoch = useRef(0), pending = useRef<object | null>(null);
  const releasePending = useRef<(() => void) | null>(null);
  const key = JSON.stringify(scope), targetKinds = kinds[scope.runtimeId];
  const presets = catalog?.targets.filter(row => row.kind === targetKinds.preset) ?? [];
  const reordered = order.length > 0 && order.some((id, index) => id !== presets[index]?.targetId);
  const unresolved = Boolean(outcome?.failed && (outcome.unknown || outcome.committed || outcome.applied));
  const blocked = busy || expired || unresolved || Boolean(disabledReason);
  useEffect(() => {
    epoch.current++; pending.current = null; releasePending.current?.(); releasePending.current = null; setCatalog(undefined); setOrder([]); setExpired(false);
    setBusy(false); setReadError(''); setOutcome(undefined); setConfirmRead(false);
    return () => { epoch.current++; pending.current = null; releasePending.current?.(); releasePending.current = null; };
  }, [service, editingBinding, key]);

  const run = async (action: (isCurrent: () => boolean) => Promise<void>) => {
    if (pending.current) return;
    const release = beginOperation();
    if (!release) return;
    const token = {}, generation = epoch.current;
    pending.current = token; releasePending.current = release; setBusy(true);
    const isCurrent = () => epoch.current === generation && pending.current === token;
    try { await action(isCurrent); }
    finally { release(); if (isCurrent()) { pending.current = null; releasePending.current = null; setBusy(false); } }
  };
  const read = (discardOrder = false) => {
    if (pending.current || disabledReason) return;
    if (reordered && !discardOrder) { setConfirmRead(true); return; }
    void run(async isCurrent => {
      setReadError('');
      try {
        const value = await service.readOperations(scope);
        if (!isCurrent()) return;
        if (value.contract !== 'native-operation-catalog@1' || !sameScope(value.scope, scope) || !value.revision) throw new Error('scope');
        setCatalog(value); setOrder(value.targets.filter(row => row.kind === targetKinds.preset).map(row => row.targetId));
        setExpired(false); setConfirmRead(false);
      } catch { if (isCurrent()) setReadError('预设与规则目录未能读取。保留当前目录和草稿，请明确重试。'); }
    });
  };
  const execute = (operation: Operation) => {
    if (!catalog || pending.current || blocked || reordered && operation.id !== 'setPresetOrder' || catalog.operations[operation.id] !== true) return;
    void run(async isCurrent => {
      setReadError(''); setOutcome(undefined);
      // A catalog identifies exactly one explicit operation journey. Never
      // re-read and remap opaque target IDs by label or index behind the click.
      setExpired(true);
      try {
        const result = await service.operate({ scope, revision: catalog.revision, operation });
        if (!isCurrent()) return;
        if (result.contract !== 'native-operation@1' || !sameScope(result.scope, scope) || result.operation !== operation.id) throw new Error('receipt');
        setOutcome({ committed: result.committed, applied: result.applied, unknown: false,
          requiresReopen: result.requiresReopen, failed: false, operationId: result.operationId });
        onCurrent(result.current);
        setOrder(presets.map(row => row.targetId));
      } catch (failure) {
        if (!isCurrent()) return;
        const value = failure as { message?: unknown; code?: unknown; operationId?: unknown; committed?: boolean; applied?: boolean; unknown?: boolean };
        const known = typeof value?.code === 'string' && typeof value?.message === 'string';
        const next: Outcome = { committed: value?.committed === true, applied: value?.applied === true,
          unknown: value?.unknown === true || !known, failed: true,
          message: known ? value.message as string : '操作回执未能确认。请读取当前实值，不会自动再次操作。',
          code: known ? value.code as string : undefined, operationId: typeof value?.operationId === 'string' ? value.operationId : undefined };
        setOutcome(next);
        if (next.committed || next.applied || next.unknown) onUnconfirmed(next.committed);
      }
    });
  };
  const move = (index: number, step: number) => {
    if (blocked || pending.current || !catalog?.operations.setPresetOrder) return;
    setOrder(before => { const next = [...before]; [next[index], next[index + step]] = [next[index + step], next[index]]; return next; });
  };
  const renderSwitch = (target: Target, action: 'setPresetEnabled' | 'setRegexEnabled' | 'setWorldbookEnabled') => <li key={target.targetId}>
    <div className="nso-target"><strong>{target.label || '未命名条目'}</strong>
      <span>已保存：{enabledText(target.storedEnabled)} · 当前文档：{enabledText(target.effectiveEnabled)}</span></div>
    {catalog?.operations[action] === true && typeof target.storedEnabled === 'boolean'
      ? <label className="nso-switch"><input type="checkbox" aria-label={`启用：${target.label || '未命名条目'}${scope.runtimeId === 'sillytavern' && action === 'setRegexEnabled' ? ` · ${stRegexGroups.find(group => group.kind === target.kind)!.label}` : ''}`} checked={target.storedEnabled} disabled={blocked || reordered}
        onChange={event => execute({ id: action, targetId: target.targetId, enabled: event.target.checked })} />启用</label>
      : <span className="nso-native-note">此条目保留原生编辑</span>}
  </li>;
  const renderWorldbookSwitch = (target: Target) => {
    const globalBinding = target.kind === 'worldbook-global-binding';
    const selectedText = (value?: boolean) => value === undefined ? '未公告' : value ? '已选择' : '未选择';
    return <li key={target.targetId}>
      <div className="nso-target"><strong>{target.label || '未命名条目'}</strong>
        <span>{globalBinding ? <>全局持久选择：{selectedText(target.storedEnabled)}
          {typeof target.effectiveEnabled === 'boolean' && <> · 当前文档全局：{selectedText(target.effectiveEnabled)}</>}</>
          : <>条目开关：{enabledText(target.storedEnabled)}</>}</span></div>
      {catalog?.operations.setWorldbookEnabled === true && typeof target.storedEnabled === 'boolean'
        ? <label className="nso-switch"><input type="checkbox" aria-label={`${globalBinding ? '全局选择' : '条目开关'}：${target.label || '未命名条目'}`} checked={target.storedEnabled} disabled={blocked || reordered}
          onChange={event => execute({ id: 'setWorldbookEnabled', targetId: target.targetId, enabled: event.target.checked })} />{globalBinding ? '全局选择' : '条目开关'}</label>
        : <span className="nso-native-note">此条目保留原生编辑</span>}
    </li>;
  };
  const isRegex = (target: Target) => targetKinds.regex.some(kind => kind === target.kind);
  const unknown = catalog?.targets.filter(row => row.kind !== targetKinds.preset && row.kind !== targetKinds.worldbook && !isRegex(row)
    && !(scope.runtimeId === 'sillytavern' && row.kind === 'worldbook-global-binding')) ?? [];
  return <section className="nso-operations" aria-label="原预设与规则操作" aria-busy={busy}>
    <style>{styles}</style>
    <header><div><h3>预设与规则</h3><p>读取当前目录后，明确应用一笔原底座操作。</p></div>
      <button type="button" disabled={busy || Boolean(disabledReason)} onClick={() => read()}>{catalog ? '重新读取预设与规则' : '读取预设与规则'}</button></header>
    {disabledReason && <p role="status">{disabledReason}</p>}
    {busy && <p role="status">正在与原底座同步操作…</p>}
    {readError && <p role="alert" className="nso-error">{readError}</p>}
    {confirmRead && <div className="nso-read-confirm" role="status"><p>重新读取会退休当前预设排序草稿，不会改动原底座。</p>
      <button type="button" disabled={busy} onClick={() => read(true)}>放弃排序草稿并读取</button>
      <button type="button" onClick={() => setConfirmRead(false)}>保留草稿</button></div>}
    {outcome && <div className={outcome.failed ? 'nso-outcome nso-error' : 'nso-outcome'} role={outcome.failed ? 'alert' : 'status'}>
      {outcome.message && <p>{outcome.message}</p>}
      <p>{outcome.unknown ? '提交结果未知，未自动重试。' : outcome.committed ? '已提交到原底座。' : outcome.failed ? '未收到已提交的证明。' : '本次未产生新的持久提交。'}
        {outcome.applied ? ' 当前文档已应用。' : outcome.failed ? ' 当前文档应用未确认。' : ' 当前文档尚未应用。'}{outcome.requiresReopen ? ' 需要重新打开文档。' : ''}</p>
      {outcome.operationId && <p>操作回执：<code>{outcome.operationId}</code></p>}
      {unresolved && <p>可读取当前实值；该故障仍需宿主完成清退，读取不确认上一笔操作结果。</p>}
    </div>}
    {expired && !unresolved && <p role="status">这份目录已用于上一笔操作。下一笔请先重新读取。</p>}
    {catalog && <>
      <section className="nso-group" aria-label="原预设"><h4>预设</h4>
        {scope.runtimeId === 'sillytavern' ? <ul>{presets.map(row => <li key={row.targetId}><span className="nso-target">{row.label || '未命名预设'}</span>
          {catalog.operations.selectPreset ? <button type="button" aria-label={`应用此预设：${row.label || '未命名预设'}`} disabled={blocked} onClick={() => execute({ id: 'selectPreset', targetId: row.targetId })}>应用此预设</button>
            : <span className="nso-native-note">预设选择保留原生入口</span>}</li>)}</ul>
          : <><p>多个预设可同时启用；上下顺序按原底座保存。</p><ol>{order.map((id, index) => {
            const target = presets.find(row => row.targetId === id)!;
            return <li key={id}><div className="nso-target"><strong>{target.label || '未命名预设'}</strong><span>已保存：{enabledText(target.storedEnabled)} · 当前文档：{enabledText(target.effectiveEnabled)}</span></div>
              <div className="nso-row-actions">{catalog.operations.setPresetEnabled && typeof target.storedEnabled === 'boolean'
                ? <label className="nso-switch"><input type="checkbox" aria-label={`启用：${target.label || '未命名预设'}`} checked={target.storedEnabled} disabled={blocked || reordered}
                  onChange={event => execute({ id: 'setPresetEnabled', targetId: id, enabled: event.target.checked })} />启用</label> : <span className="nso-native-note">启用状态保留原生编辑</span>}
              {catalog.operations.setPresetOrder && <><button type="button" aria-label={`上移 ${target.label}`} disabled={blocked || index === 0} onClick={() => move(index, -1)}>上移</button>
                <button type="button" aria-label={`下移 ${target.label}`} disabled={blocked || index === order.length - 1} onClick={() => move(index, 1)}>下移</button></>}</div></li>;
          })}</ol>{catalog.operations.setPresetOrder && <button type="button" className="btn-primary" disabled={blocked || !reordered}
            onClick={() => execute({ id: 'setPresetOrder', targetIds: order })}>应用预设顺序</button>}</>}
        {!presets.length && <p>目录没有提供可见预设。</p>}
      </section>
      <section className="nso-group" aria-label="原世界书"><h4>世界书条目</h4><ul>{catalog.targets.filter(row => row.kind === targetKinds.worldbook).map(row =>
        scope.runtimeId === 'sillytavern' ? renderWorldbookSwitch(row) : renderSwitch(row, 'setWorldbookEnabled'))}</ul>
        {scope.runtimeId === 'sillytavern' && catalog.targets.some(row => row.kind === 'worldbook-global-binding') &&
          <section aria-label="全局世界书选择"><h5>全局世界书选择</h5>
            <p className="nso-native-note">取消全局选择不会移除角色、聊天或 persona 的其它绑定；是否触发仍由原底座判断。</p>
            <ul>{catalog.targets.filter(row => row.kind === 'worldbook-global-binding').map(renderWorldbookSwitch)}</ul>
          </section>}
        {!catalog.operations.setWorldbookEnabled && <p className="nso-native-note">世界书操作未接入，使用原生设置入口。</p>}</section>
      <section className="nso-group" aria-label="原正则"><h4>正则条目</h4>
        {scope.runtimeId === 'sillytavern' ? <><p className="nso-native-note">开关只修改该条目；执行许可与插件开关仍由原底座管理。</p>
          {stRegexGroups.map(group => {
            const targets = catalog.targets.filter(row => row.kind === group.kind);
            return <section className="nso-regex-scope" aria-label={group.label} key={group.kind}><h5>{group.label}</h5>
              {targets.length ? <ul>{targets.map(row => renderSwitch(row, 'setRegexEnabled'))}</ul> : <p className="nso-native-note">本次目录未提供这类条目。</p>}</section>;
          })}</> : <ul>{catalog.targets.filter(isRegex).map(row => renderSwitch(row, 'setRegexEnabled'))}</ul>}
        {!catalog.operations.setRegexEnabled && <p className="nso-native-note">正则操作未接入，使用原生设置入口。</p>}</section>
      {unknown.length > 0 && <section className="nso-group" aria-label="其它原生条目"><h4>其它原生条目</h4><ul>{unknown.map(row => <li key={row.targetId}><span>{row.label || '未命名条目'}</span><span className="nso-native-note">未知类型，保留原生编辑</span></li>)}</ul></section>}
    </>}
  </section>;
}
