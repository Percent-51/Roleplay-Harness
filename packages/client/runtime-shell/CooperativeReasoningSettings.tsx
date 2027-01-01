import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createCooperativeReasoningController, REASONING_MODE_LABELS, FAST_TIER_NOTICE } from './cooperative-reasoning-controller.mjs';

/** 仅由显式宿主boot提供service；不推断旧三端实例或发模型请求。 */
export function CooperativeReasoningSettings({ service, onDiagnostic }: any) {
  if (!service) return null;
  return <BoundReasoningSettings service={service} onDiagnostic={onDiagnostic} />;
}
function BoundReasoningSettings({ service, onDiagnostic }: any) {
  const [controller, setController] = useState<any>(null);
  const diagnostic = useRef(onDiagnostic);
  useEffect(() => { diagnostic.current = onDiagnostic; }, [onDiagnostic]);
  useEffect(() => {
    // effect重放要创建新controller；不能在cleanup永久dispose后复用旧对象。
    const current = createCooperativeReasoningController({ service, onDiagnostic: value => diagnostic.current?.(value) });
    setController(current);
    void current.refresh();
    return () => current.dispose();
  }, [service]);
  return controller ? <ReasoningSettingsControls controller={controller} /> : null;
}
function ReasoningSettingsControls({ controller }: any) {
  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
  const current = state.current, operating = Boolean(state.operation);
  const selectedKey = state.selected ? JSON.stringify([state.selected.runtimeId, state.selected.workId, state.selected.sessionId]) : '';
  const saveBlocked = operating || state.stale || !current || current.busy || !state.choice || current.config.reasoningMode === state.choice;
  return <details className="mrs-diagnostics" data-cooperative-reasoning="settings">
    <summary>Living-World 实例设置</summary>
    <div><label>作品与会话<select aria-label="作品与会话" value={selectedKey} disabled={operating}
      onChange={event => { if (event.target.value) void controller.select(event.target.value); }}>
      <option value="" disabled>选择宿主已打开的实例</option>
      {state.instances.map(row => { const key = JSON.stringify([row.runtimeId, row.workId, row.sessionId]);
        return <option key={key} value={key}>{row.workId} · {row.sessionId}</option>; })}
    </select></label>
    {!state.instances.length && !operating && !state.error && <p role="status">当前没有可配置的 Living-World 实例。</p>}
    <button type="button" disabled={operating} onClick={() => controller.refresh()}>刷新实例</button>
    {current && <fieldset disabled={operating || state.stale || current.busy}>
      <legend>下一轮推理模式</legend>
      <p>已保存：{current.config.reasoningMode ? REASONING_MODE_LABELS[current.config.reasoningMode] : '未设置'}</p>
      <label>推理模式<select aria-label="推理模式" value={state.choice} onChange={event => controller.choose(event.target.value)}>
        <option value="" disabled>未设置，请明确选择</option>
        {current.supportedModes.map(mode => <option key={mode} value={mode}>{REASONING_MODE_LABELS[mode]}</option>)}
      </select></label>
      {state.choice === 'fast' && <p role="status">{FAST_TIER_NOTICE}</p>}
      <button type="button" disabled={saveBlocked} onClick={() => controller.save()}>保存下一轮模式</button>
    </fieldset>}
    {current?.busy && <p role="status">本轮正在运行，结束后重新读取再设置。</p>}
    {state.selected && <button type="button" disabled={operating} onClick={() => controller.read()}>读取当前配置</button>}
    {state.operation && <p role="status">{state.operation === 'set' ? '正在保存下一轮模式…' : '正在读取实例配置…'}</p>}
    {state.error && <div role="alert"><p>{state.error.message}</p><code>{state.error.code}</code></div>}
    {state.notice && <p role="status">{state.notice}</p>}
    </div>
  </details>;
}
