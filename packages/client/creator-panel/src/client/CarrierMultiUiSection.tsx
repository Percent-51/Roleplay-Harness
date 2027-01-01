/**
 * revision multi-ui-runtime-2320：导入作品（carrier）的**多面板**消费面。
 *
 * 只由 IframeHostSection 在「注入了 panelsRpc 且 carrier 活动」时渲染；
 * 未注入 panelsRpc 时 IframeHostSection 走 R3 原单 iframe 路径，本文件不被挂载。
 *
 * 边界：
 *   - 每个 panel 的 `ready` 与既有 `creator-panel-iframe-host@1` ready DTO 同形，直接交给
 *     既有 `attachPanelIframe`；不新建第二 controller/draft/store，不新增 iframe 协议；
 *   - 所有 panel 共用同一 canonical controller（carrier 身份用与 R3 IframeHostSection 相同的
 *     只读身份投影：`getState()` 仅在 `selected === null` 时回落 `{...state, selected:{projectId}}`）；
 *   - 每面板独立 attach/pending/错误/超时；一个面板的旧 token/迟到消息只影响它自己；
 *   - 依赖变化（instance/turn.requestId/retry）或卸载时 dispose 全部既有 attachment 并释放各自
 *     sessionId；重新读取后按 panelId 重新挂载。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { attachPanelIframe } from './iframe/iframe-panel.mjs';
import { describeFrameError } from './iframe/frame-error-text.mjs';

const HANDSHAKE_TIMEOUT_MS = 8000;
const PANEL_CONTRACT = 'creator-panel-iframe-panels@1';
const READY_CONTRACT = 'creator-panel-iframe-host@1';

type FrameError = { code: string | null; text: string };

type MultiPanelReadyDto = {
  contract?: string;
  status?: string;
  sessionId: string;
  document: string;
  token: string;
  binding: any;
  actions: ReadonlyArray<{ id: string; label: string }>;
};

type MultiPanelBase = {
  panelId: string;
  title: string;
  namespace: string | null;
};

/** 每个已声明面板都必须保留自己的位置：ready 正常挂载；unavailable 在自身 section 显示准确码。 */
type MultiPanel = (MultiPanelBase & { status: 'ready'; ready: MultiPanelReadyDto })
  | (MultiPanelBase & { status: 'unavailable'; code: string | null });

/** 公开不可用码 → 固定清晰文案（只说明本面板不可用，不伪造/不跳到别组）。 */
function describePanelUnavailable(code: string | null): string {
  switch (code) {
    case 'SOURCE_UNAVAILABLE': return '该面板来源尚未接通或不可用';
    case 'INSTANCE_UNAVAILABLE': return '该面板实例当前不可读取';
    case 'TURN_UNAVAILABLE': return '该面板的权威回合暂不可读取';
    case 'STALE_BINDING': return '该面板的界面已失效，请重新读取';
    case 'RELEASED': return '该面板的界面会话已释放';
    case 'HOST_FAILED': return '该面板界面读取失败';
    case 'ACTION_UNAVAILABLE': return '该面板动作不可用';
    case 'PANEL_SCOPE_UPDATE_REJECTED': return '该面板变量更新未通过准入';
    case 'PANEL_READY_INVALID': return '该面板返回的界面数据无效';
    default: return code === null ? '该面板暂不可用' : '该面板暂不可用（code=' + code + '）';
  }
}

type MultiPanelView = {
  status: 'idle' | 'loading' | 'ready' | 'unavailable' | 'error' | 'inactive';
  panels: MultiPanel[];
  code: string | null;
  ownerKey: string | null;
};

type Props = {
  controller: any;
  state: any;
  connected: boolean;
  panelsRpc: (input: any) => Promise<any>;
  iframeRpc: (input: any) => Promise<any>;
  projectId: string;
};

function readyOf(panel: any): MultiPanelReadyDto | null {
  const ready = panel?.ready;
  if (ready === null || typeof ready !== 'object') return null;
  if (typeof ready.sessionId !== 'string' || ready.sessionId === '') return null;
  if (typeof ready.document !== 'string' || ready.document === '') return null;
  if (typeof ready.token !== 'string' || ready.token === '') return null;
  if (ready.binding === null || typeof ready.binding !== 'object') return null;
  if (!Array.isArray(ready.actions)) return null;
  return ready as MultiPanelReadyDto;
}

/**
 * 单个面板的挂载体：只持有本面板的 attachment/pending/error，不读别的面板状态。
 * `ready` 的 DTO 变化（新 session）会让调用方用新 key 重建本组件，从而彻底换掉旧监听。
 */
function CarrierMultiPanelFrame(props: {
  panel: MultiPanelBase & { status: 'ready'; ready: MultiPanelReadyDto };
  frameController: any;
  iframeRpc: (input: any) => Promise<any>;
  onAttach: (panelId: string, attachment: any) => void;
  onDetach: (panelId: string, attachment: any) => void;
}) {
  const { panel, frameController, iframeRpc, onAttach, onDetach } = props;
  const frame = useRef<HTMLIFrameElement>(null);
  const attachment = useRef<any>(null);
  const [pending, setPending] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<FrameError | null>(null);
  const [handshaked, setHandshaked] = useState(false);
  useEffect(() => {
    if (!frame.current) return undefined;
    let live = true;
    let current: any = null;
    let timer = 0;
    setPending(null);
    setBusy(false);
    setError(null);
    setHandshaked(false);
    try {
      current = attachPanelIframe({
        windowTarget: window,
        frame: frame.current,
        prepared: panel.ready,
        controller: frameController,
        rpc: iframeRpc,
        onPending: (proposal: any) => { if (live) setPending(proposal); },
        onError: (failure: any) => { if (live) setError(describeFrameError(failure)); }
      });
    } catch (failure) {
      if (live) setError(describeFrameError(failure));
      return undefined;
    }
    attachment.current = current;
    onAttach(panel.panelId, current);
    // 先挂 listener 再导航，避免极快握手被漏掉（与 R3 IframeHostSection 同序）。
    frame.current.srcdoc = panel.ready.document;
    const deadline = Date.now() + HANDSHAKE_TIMEOUT_MS;
    timer = window.setTimeout(function check() {
      if (!live) return;
      if (current.inspect?.().ready === true) {
        if (live) setHandshaked(true);
        return;
      }
      if (Date.now() >= deadline) {
        setError({ code: 'FRAME_HANDSHAKE_TIMEOUT', text: describeFrameError('FRAME_HANDSHAKE_TIMEOUT').text });
        return;
      }
      timer = window.setTimeout(check, 250);
    }, 250);
    return () => {
      live = false;
      window.clearTimeout(timer);
      onDetach(panel.panelId, current);
      current.dispose();
      if (attachment.current === current) attachment.current = null;
    };
  }, [panel.panelId, panel.ready, frameController, iframeRpc, onAttach, onDetach]);
  async function confirm(): Promise<void> {
    if (!pending || busy) return;
    const current = attachment.current;
    if (!current) return;
    setBusy(true);
    setError(null);
    try {
      await current.confirm(pending);
      if (attachment.current === current) setPending(null);
    } catch (failure) {
      if (attachment.current === current) setError(describeFrameError(failure));
    } finally {
      if (attachment.current === current) setBusy(false);
    }
  }
  const actionLabel = pending === null
    ? null
    : (panel.ready.actions.find((action) => action.id === pending.actionId)?.label ?? '待确认动作');
  return (
    <section
      data-region="carrier-multi-panel"
      data-panel-id={panel.panelId}
      data-panel-title={panel.title}
      data-panel-namespace={panel.namespace ?? ''}
      style={{ minWidth: 0, marginTop: '0.75rem' }}
    >
      <h4 style={{ overflowWrap: 'anywhere' }}>{panel.title}</h4>
      <iframe
        ref={frame}
        title={panel.title}
        sandbox="allow-scripts"
        referrerPolicy="no-referrer"
        data-panel-id={panel.panelId}
        style={{ display: 'block', width: '100%', height: '22rem', maxHeight: '55vh', border: '1px solid currentColor' }}
      />
      {!handshaked && !error && (
        <p role="status" data-hint="carrier-multi-panel-handshake">面板界面正在握手</p>
      )}
      {handshaked && <p role="status" data-hint="carrier-multi-panel-readonly">界面只读，按权威状态投影</p>}
      {error && <p role="alert" data-error-code={error.code ?? ''}>{error.text}（code={error.code ?? 'null'}）</p>}
      {pending && (
        <div aria-live="polite" data-region="carrier-multi-panel-pending">
          <p>{actionLabel}</p>
          <button type="button" disabled={busy} onClick={() => void confirm()}>{busy ? '正在确认' : '写入草稿'}</button>
          <button type="button" disabled={busy} onClick={() => { setPending(null); setError(null); }}>取消</button>
        </div>
      )}
    </section>
  );
}

/** 已在 host 聚合结果中声明的不可用面板：保留自身位置/标题/准确码，无 iframe、无动作。 */
function CarrierMultiPanelUnavailable(props: { panel: MultiPanelBase & { status: 'unavailable'; code: string | null } }) {
  const { panel } = props;
  return (
    <section
      data-region="carrier-multi-panel"
      data-panel-id={panel.panelId}
      data-panel-title={panel.title}
      data-panel-namespace={panel.namespace ?? ''}
      data-panel-status="unavailable"
      style={{ minWidth: 0, marginTop: '0.75rem', borderTop: '1px dashed currentColor', paddingTop: '0.5rem' }}
    >
      <h4 style={{ overflowWrap: 'anywhere' }}>{panel.title}</h4>
      <p role="status" data-hint="carrier-multi-panel-unavailable" data-error-code={panel.code ?? ''}>
        {describePanelUnavailable(panel.code)}{panel.code === null ? '' : '（code=' + panel.code + '）'}
      </p>
      <p data-hint="carrier-multi-panel-unavailable-note">本面板没有可挂载的界面；其他已准面板不受影响。</p>
    </section>
  );
}

export function CarrierMultiUiSection({ controller, state, connected, panelsRpc, iframeRpc, projectId }: Props) {
  const carrier = state.carrier ?? null;
  const selected = state.selected ?? null;
  const play = state.play ?? null;
  const carrierProjectId = carrier === null ? null : carrier.projectId;
  const selectedProjectId = selected === null ? null : selected.projectId;
  const active = connected === true && carrier !== null
    && play?.status === 'ok' && play?.projectId === projectId
    && typeof play.instanceId === 'string' && play.instanceId !== '';
  const instanceId = active ? play.instanceId : null;
  // 冻结接口：requestId 取 authoritative turn 的 requestId；无 turn 时为 null。
  const requestId = active ? (state.turn?.requestId ?? null) : null;
  const ownerKey = active ? JSON.stringify([projectId, instanceId, requestId]) : null;
  // R3 同款只读身份投影：carrier 活动时 canonical controller 没有 creator selection，
  // 既有 iframe 身份门仍按 projectId 校验；所有写入仍直接委托同一 controller。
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

  const [view, setView] = useState<MultiPanelView>({ status: 'idle', panels: [], code: null, ownerKey: null });
  const [retry, setRetry] = useState(0);
  // 回调身份不进 effect 依赖：面板重渲染不触发整组重读/重挂载。
  const panelsRpcRef = useRef(panelsRpc);
  panelsRpcRef.current = panelsRpc;
  const iframeRpcRef = useRef(iframeRpc);
  iframeRpcRef.current = iframeRpc;
  const attachments = useRef<Map<string, any>>(new Map());
  const sessions = useRef<Map<string, string>>(new Map());

  const onAttach = useCallback((panelId: string, attachment: any) => {
    attachments.current.set(panelId, attachment);
    sessions.current.delete(panelId);
  }, []);
  const onDetach = useCallback((panelId: string, attachment: any) => {
    if (attachments.current.get(panelId) === attachment) attachments.current.delete(panelId);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const runSessions = new Map<string, string>();
    const releaseSessions = () => {
      for (const sessionId of runSessions.values()) {
        void Promise.resolve(iframeRpcRef.current({ operation: 'release', sessionId })).catch(() => undefined);
      }
      runSessions.clear();
    };
    const disposeAttachments = () => {
      for (const attachment of Array.from(attachments.current.values())) {
        try { attachment.dispose(); } catch { /* 单个面板的释放失败不得影响其它面板 */ }
      }
      attachments.current.clear();
    };
    if (!active || instanceId === null) {
      // carrier 不活跃：清掉上一代挂载，不再发 panels 请求。
      disposeAttachments();
      releaseSessions();
      setView({ status: 'inactive', panels: [], code: null, ownerKey: null });
      return () => { cancelled = true; };
    }
    // 依赖变化：先释放全部已有 attachment 与 session，再按新身份重读。
    disposeAttachments();
    releaseSessions();
    setView({ status: 'loading', panels: [], code: null, ownerKey });
    void Promise.resolve(panelsRpcRef.current({ projectId, instanceId, requestId }))
      .then((result: any) => {
        if (cancelled) {
          // 迟到结果：本次依赖已撤销，仍需为结果里的每个 ready session 显式 release（不 attach）。
          const lateValue = result?.ok === true ? result.value : result;
          const latePanels = lateValue !== null && typeof lateValue === 'object' && Array.isArray(lateValue.panels)
            ? lateValue.panels : [];
          for (const latePanel of latePanels) {
            const lateReady = readyOf(latePanel);
            if (lateReady !== null) {
              void Promise.resolve(iframeRpcRef.current({ operation: 'release', sessionId: lateReady.sessionId })).catch(() => undefined);
            }
          }
          return;
        }
        // 兼容两种形态：remoteQuery 封套 {ok:true,value}，或直接 DTO（仅测试 Mock）。
        const value = result?.ok === true
          ? result.value
          : (result !== null && typeof result === 'object' && result.ok === undefined ? result : null);
        if (value === null || typeof value !== 'object') {
          setView({ status: 'error', panels: [], code: null, ownerKey });
          return;
        }
        if (value.contract !== PANEL_CONTRACT) {
          setView({ status: 'error', panels: [], code: null, ownerKey });
          return;
        }
        if (value.status === 'unavailable') {
          setView({ status: 'unavailable', panels: [], code: typeof value.code === 'string' ? value.code : null, ownerKey });
          return;
        }
        if (value.status !== 'ok' || !Array.isArray(value.panels)) {
          setView({ status: 'error', panels: [], code: null, ownerKey });
          return;
        }
        // 每个已声明面板保留自身身份/顺序：ready 正常挂载；unavailable 保留为该位置的面板说明，
        // 绝不静默删除、绝不把失败变成不存在、也不折叠成整组"无 ready"。
        const panels: MultiPanel[] = [];
        const seen = new Set<string>();
        for (let index = 0; index < value.panels.length; index += 1) {
          const panel = value.panels[index];
          if (panel === null || typeof panel !== 'object') continue;
          const declaredId = typeof panel.panelId === 'string' && panel.panelId !== '' ? panel.panelId : null;
          const panelId = declaredId ?? 'panel-' + index;
          if (seen.has(panelId)) continue;
          seen.add(panelId);
          const title = typeof panel.title === 'string' && panel.title !== '' ? panel.title : panelId;
          const namespace = typeof panel.namespace === 'string' ? panel.namespace : null;
          const ready = readyOf(panel);
          const readyContractOk = ready !== null && (ready.contract === undefined || ready.contract === READY_CONTRACT);
          if (ready !== null && readyContractOk) {
            panels.push({ panelId, title, namespace, status: 'ready', ready });
            runSessions.set(panelId, ready.sessionId);
            continue;
          }
          const code = typeof panel.code === 'string' && panel.code !== ''
            ? panel.code
            : (typeof panel.ready?.code === 'string' && panel.ready.code !== '' ? panel.ready.code : 'PANEL_READY_INVALID');
          panels.push({ panelId, title, namespace, status: 'unavailable', code });
        }
        if (panels.length === 0) {
          // 仅当聚合结果确实没有声明任何面板时才是整组不可用；已有声明面板绝不进入此分支。
          setView({ status: 'unavailable', panels: [], code: 'NO_DECLARED_PANELS', ownerKey });
          return;
        }
        // 记录本次 Read 的 session：若子组件尚未 attach 就被撤销，也要显式 release。
        sessions.current = runSessions;
        setView({ status: 'ready', panels, code: null, ownerKey });
      })
      .catch(() => { if (!cancelled) setView({ status: 'error', panels: [], code: null, ownerKey }); });
    return () => {
      cancelled = true;
      disposeAttachments();
      releaseSessions();
    };
  }, [active, instanceId, requestId, projectId, ownerKey, retry, controller]);

  const reload = () => setRetry((value) => value + 1);
  return (
    <section
      aria-label="原卡多界面"
      data-region="creator-panel-multi-ui"
      data-carrier-project-id={projectId}
      data-carrier-instance-id={instanceId ?? ''}
      data-multi-ui-status={view.status}
      style={{ minWidth: 0 }}
    >
      <h3>原卡多界面</h3>
      {view.status === 'loading' && <p role="status">正在读取多面板界面</p>}
      {view.status === 'inactive' && <p role="status">当前没有活跃的游玩实例，多面板界面已卸载</p>}
      {view.status === 'unavailable' && (
        <p role="status" data-code={view.code ?? ''}>
          {view.code === 'SOURCE_UNAVAILABLE' ? '该作品的多面板界面尚未接通' : '多面板界面暂不可用'}
          {view.code === null ? '' : `（code=${view.code}）`}
        </p>
      )}
      {view.status === 'error' && <p role="alert">多面板界面读取失败，请重新读取</p>}
      <button
        type="button"
        data-action="carrier-multi-reload"
        disabled={!active}
        onClick={reload}
      >
        重新读取界面
      </button>
      {view.status === 'ready' && active && view.ownerKey === ownerKey && view.panels.map((panel) => (
        panel.status === 'ready' ? (
          <CarrierMultiPanelFrame
            key={`${panel.panelId}:${panel.ready.sessionId}`}
            panel={panel}
            frameController={frameController}
            iframeRpc={iframeRpcRef.current}
            onAttach={onAttach}
            onDetach={onDetach}
          />
        ) : (
          <CarrierMultiPanelUnavailable key={panel.panelId} panel={panel} />
        )
      ))}
    </section>
  );
}

export default CarrierMultiUiSection;
