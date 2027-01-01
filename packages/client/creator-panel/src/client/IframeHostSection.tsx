/**
 * 原卡 iframe 的产品生命周期候选。继承现有附件、错误和确认流程，
 * 只在同项目、同实例、有效 open 游玩中挂载；关闭和过期读取不能复活旧 frame。
 * 本次验证为真实 ReactDOM + domino DOM，rpc/attachment 使用可回放 Mock。
 * 旧组件的浏览器验收不自动适用于本候选；正式安装后另验。
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { attachPanelIframe } from './iframe/iframe-panel.mjs';
import { describeFrameError } from './iframe/frame-error-text.mjs';
import { CarrierMultiUiSection } from './CarrierMultiUiSection';
import { CumulativeHostSection } from './CumulativeHostSection';

type Props = {
  controller: any;
  state: any;
  connected: boolean;
  rpc: (input: any) => Promise<any>;
  /**
   * multi-ui-runtime-2320：可选多面板 RPC。**只有传入时**且 carrier 活动才启用多面板路径；
   * 未传入时本组件保持 R3 原单 iframe 行为与 DOM 逐字不变（R3 冻结 mounted 测试不传该 prop）。
   */
  panelsRpc?: (input: any) => Promise<any>;
  cumulativeRpc?: (input: any) => Promise<any>;
};

const HANDSHAKE_TIMEOUT_MS = 8000;

export function IframeHostSection(props: Props) {
  // No cumulative injection => exact old component and effects (including carrier multi-UI).
  if (!props.cumulativeRpc) return <LegacyIframeHostSection {...props} />;
  return <CumulativeOrLegacySection {...props} />;
}

function CumulativeOrLegacySection(props: Props) {
  const { state, connected, cumulativeRpc } = props;
  const projectId = state.selected?.projectId ?? state.carrier?.projectId ?? null;
  const play = state.play;
  const turn = state.turn?.status === 'ok' && state.turn.projectId === projectId ? state.turn : null;
  const active = connected && play?.status === 'ok' && play.projectId === projectId
    && !!play.instanceId && (!turn || turn.instanceId === play.instanceId);
  const instanceId = active ? play.instanceId : null;
  const requestId = active ? (turn?.requestId ?? play.resume?.requestId ?? null) : null;
  const key = active ? JSON.stringify([projectId, instanceId, requestId, turn?.turnId ?? null]) : null;
  const [view, setView] = useState<any>(null);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let cancelled = false, sessionId: string | null = null;
    setView(null);
    if (!key) return;
    void cumulativeRpc!({ operation: 'read', projectId, instanceId, requestId }).then(result => {
      if (result?.ok === true && result.value.status === 'ready') sessionId = result.value.sessionId;
      if (cancelled) {
        if (sessionId) void cumulativeRpc!({ operation: 'release', sessionId }).catch(() => {});
        return;
      }
      setView({ key, result });
    }).catch(() => { if (!cancelled) setView({ key, result: null }); });
    return () => {
      cancelled = true;
      if (sessionId) void cumulativeRpc!({ operation: 'release', sessionId }).catch(() => {});
    };
  }, [key, retry, cumulativeRpc]);
  if (!key || (view?.key === key && view.result?.ok === true
    && view.result.value?.status === 'unavailable' && view.result.value.code === 'SOURCE_UNAVAILABLE')) {
    return <LegacyIframeHostSection {...props} />;
  }
  if (view?.key === key && view.result?.ok === true && view.result.value?.status === 'ready') {
    return <CumulativeHostSection controller={props.controller} prepared={view.result.value}
      rpc={cumulativeRpc} onRetry={() => setRetry(n => n + 1)} />;
  }
  return <section aria-label="原卡界面"><h3>原卡界面</h3>
    {view?.key === key ? <><p role="alert">作品界面读取失败，请重新读取。</p>
      <button type="button" onClick={() => setRetry(n => n + 1)}>重新读取</button></>
      : <p role="status">正在读取作品界面</p>}
  </section>;
}

function LegacyIframeHostSection({ controller, state, connected, rpc, panelsRpc }: Props) {
  const frame = useRef<HTMLIFrameElement>(null);
  const attachment = useRef<any>(null);
  const [view, setView] = useState<any>({ status: 'idle' });
  const [pending, setPending] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ code: string | null; text: string } | null>(null);
  const [retry, setRetry] = useState(0);
  // R1 唯一活跃游玩：carrier 活动时 project 身份回落到 state.carrier.projectId，
  // 仍由同一 canonical controller/state 与同一 IframeHostSection 消费，不另开 iframe 路径。
  const projectId = state.selected?.projectId ?? state.carrier?.projectId ?? null;
  // revision-r2 P1-2：carrier 活动时 canonical controller 没有 creator selection；既有 iframe 身份门
  // 仍按 projectId 校验。这里只做**只读身份投影**（selected.projectId 回落到 carrier.projectId），
  // 所有写入仍直接委托同一 canonical controller 的 applyDraftSet，不新建第二 controller/draft/store。
  const carrierProjectId = state.carrier === null || state.carrier === undefined ? null : state.carrier.projectId;
  const selectedProjectId = state.selected === null || state.selected === undefined ? null : state.selected.projectId;
  const frameController = useMemo(() => {
    if (carrierProjectId === null || selectedProjectId !== null) return controller;
    return Object.freeze({
      getState: () => {
        const current = controller.getState();
        if (current.selected !== null && current.selected !== undefined) return current;
        return { ...current, selected: Object.freeze({ projectId: carrierProjectId }) };
      },
      isConnected: () => controller.isConnected(),
      subscribe: (listener: () => void) => controller.subscribe(listener),
      applyDraftSet: (text: string) => controller.applyDraftSet(text),
      getDraft: () => (typeof controller.getDraft === 'function' ? controller.getDraft() : '')
    });
  }, [controller, carrierProjectId, selectedProjectId]);
  const play = state.play;
  const turn = state.turn?.projectId === projectId && state.turn?.status === 'ok' ? state.turn : null;
  // A new instance has zero commits: its first screen is the explicit source-bound *initial*
  // display binding (requestId null, no fabricated turn). After the first submission the turn or
  // the trusted openPlay resume supplies the committed requestId and the frame is read again;
  // the initial frame is released by the ownerKey change, never kept beside the committed one.
  const active = connected && play?.status === 'ok' && play?.projectId === projectId
    && !!play?.instanceId && (turn === null || turn.instanceId === play.instanceId);
  const instanceId = active ? play.instanceId : null;
  const requestId = active ? (turn?.requestId ?? play?.resume?.requestId ?? null) : null;
  const bindingMode = requestId === null ? 'initial' : 'committed';
  const ownerKey = active && instanceId
    ? JSON.stringify([projectId, instanceId, requestId, turn?.turnId ?? null, bindingMode]) : null;
  const ready = ownerKey !== null && view.status === 'ready' && view.ownerKey === ownerKey;
  // multi-ui-runtime-2320：仅当集成方显式注入 panelsRpc 且 carrier 上下文存在时切换到多面板面；
  // 否则（panelsRpc 未传 / carrier 为 null）走下面逐字不变的 R3 单 iframe 路径。
  const multi = typeof panelsRpc === 'function'
    && state.carrier !== null && state.carrier !== undefined;
  useEffect(() => {
    if (multi) return undefined;
    let cancelled = false;
    let sessionId: string | null = null;
    attachment.current?.dispose(); attachment.current = null;
    setPending(null);
    setBusy(false);
    setError(null);
    if (!connected || !projectId || !instanceId) {
      setView({ status: 'unavailable' });
      return;
    }
    setView({ status: 'loading' });
    void rpc({ operation: 'read', projectId, instanceId, requestId }).then(result => {
      if (result?.ok !== true || result.value?.status !== 'ready') {
        if (!cancelled) setView(result?.ok === true && result.value?.status === 'unavailable'
          ? result.value : { status: 'error' });
        return;
      }
      sessionId = result.value.sessionId;
      if (cancelled) { void rpc({ operation: 'release', sessionId }).catch(() => undefined); return; }
      setView({ status: 'ready', prepared: result.value, ownerKey });
    }).catch(() => { if (!cancelled) setView({ status: 'error' }); });
    return () => {
      cancelled = true;
      attachment.current?.dispose(); attachment.current = null;
      if (sessionId) void rpc({ operation: 'release', sessionId }).catch(() => undefined);
    };
  }, [connected, projectId, instanceId, requestId, turn?.turnId, bindingMode, ownerKey, rpc, retry, multi]);
  useEffect(() => {
    if (multi) return undefined;
    if (!ready || !frame.current) return;
    let live = true;
    const current = attachPanelIframe({ windowTarget: window, frame: frame.current,
      prepared: view.prepared, controller: frameController, rpc,
      onPending: (proposal: any) => { if (live) setPending(proposal); },
      onError: (failure: any) => { if (live) setError(describeFrameError(failure)); } });
    attachment.current = current;
    // Attach listeners before navigation so even a fast srcdoc handshake is observed.
    frame.current.srcdoc = view.prepared.document;
    const deadline = Date.now() + HANDSHAKE_TIMEOUT_MS;
    let timer = window.setTimeout(function check() {
      if (!live) return;
      if (current.inspect?.().ready === true) return;
      if (Date.now() >= deadline) {
        setError({ code: 'FRAME_HANDSHAKE_TIMEOUT', text: describeFrameError('FRAME_HANDSHAKE_TIMEOUT').text });
        return;
      }
      timer = window.setTimeout(check, 250);
    }, 250);
    return () => { live = false; window.clearTimeout(timer); current.dispose(); if (attachment.current === current) attachment.current = null; };
  }, [view, ready, ownerKey, frameController, rpc, multi]);
  async function confirm() {
    if (!ready || !pending || busy || !attachment.current) return;
    const current = attachment.current;
    setBusy(true);
    setError(null);
    try { await current.confirm(pending); if (attachment.current === current) setPending(null); }
    catch (failure) { if (attachment.current === current) setError(describeFrameError(failure)); }
    finally { if (attachment.current === current) setBusy(false); }
  }
  if (multi) {
    // 多面板路径：carrier active 由 CarrierMultiUiSection 自己按 play/turn 判定与重读；
    // 这里跳过上面单 iframe 的 effect 与 DOM，但仍保持同一 canonical controller/state 输入。
    return <CarrierMultiUiSection
      controller={controller}
      state={state}
      connected={connected}
      panelsRpc={panelsRpc as (input: any) => Promise<any>}
      iframeRpc={rpc}
      projectId={state.carrier.projectId}
    />;
  }
  return <section aria-label="原卡界面" data-region="creator-panel-source-frame" style={{ minWidth: 0 }}>
    <h3>原卡界面</h3>
    {view.status === 'loading' && <p role="status">正在读取界面</p>}
    {(view.status === 'unavailable' || view.status === 'idle') && <p role="status">{view.code === 'SOURCE_UNAVAILABLE'
      ? '该作品的原卡界面尚未接通' : view.code === 'HOST_FAILED' ? '界面读取失败，请重新读取' : '尚无已绑定的作品回合'}</p>}
    {view.status === 'error' && <p role="alert">界面连接失败，请重新读取</p>}
    {error && <p role="alert" data-error-code={error.code ?? ''}>{error.text}（code={error.code ?? 'null'}）</p>}
    {view.status !== 'loading' && <button type="button" disabled={!ownerKey} onClick={() => { setError(null); setRetry(v => v + 1); }}>重新读取</button>}
    {ready && <>
      <iframe ref={frame} title="原卡界面" sandbox="allow-scripts" referrerPolicy="no-referrer"
        style={{ display: 'block', width: '100%', height: '28rem', maxHeight: '65vh', border: '1px solid currentColor' }} />
      <p role="status">界面只读，按权威状态投影</p>
      {pending && <div aria-live="polite">
        <p>{view.prepared.actions.find((a: any) => a.id === pending.actionId)?.label ?? '待确认动作'}</p>
        <button type="button" disabled={busy} onClick={() => void confirm()}>{busy ? '正在确认' : '写入草稿'}</button>
        <button type="button" disabled={busy} onClick={() => { setPending(null); setError(null); setRetry(v => v + 1); }}>取消</button>
      </div>}
    </>}
  </section>;
}
