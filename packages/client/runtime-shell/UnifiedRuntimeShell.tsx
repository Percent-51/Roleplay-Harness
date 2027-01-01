import { runtimeLabel } from './runtime-registry.mjs';
import { uncertainOpenForWork } from './uncertain-open-work.mjs';
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { CSSProperties } from 'react';
import { RuntimeShell } from './RuntimeShell';
import { RuntimeExtensions } from './RuntimeExtensions.tsx';
import { createLocalRuntimeInstallActions } from './runtime-install-actions.mjs';
import { CooperativeReasoningSettings } from './CooperativeReasoningSettings';
import { WorkLayers } from './WorkLayers';
import { createRuntimeHttpService } from './transport.mjs';
import { createUnifiedPlayHttpService } from './play-transport.mjs';
import { createUnifiedPlayController } from './play-controller.mjs';
import { createNarrationAudioPlayer } from './narration-audio-player.mjs';
import { createConfiguredNarrationAudioService } from './narration-audio-transport.mjs';
import { useUnifiedPlayView } from './useUnifiedPlayView';
import { RUNTIME_LABELS, workKey } from './controller.mjs';
import { nativeViewUrl } from './view-policy.mjs';
import baseStyles from './runtime-shell.css';
import playStyles from './unified-play.css';
import galleryStyles from './works-stage.css';

const GENERATION = { idle: '等待你的下一步', running: '正在生成…', cancelling: '正在取消…', cancelled: '生成已取消', error: '生成失败' };
const OPERATION = { playOpen: '正在打开指定会话…', resumeCurrent: '正在重新连接这份存档…', playClose: '正在等待原生保存并关闭…', playSubmit: '正在提交输入…', playCancel: '正在请求取消…', playAction: '正在提交作品操作…' };
const ERROR_OPERATION = { playStatus: '读取运行能力失败', playOpen: '打开会话失败', resumeCurrent: '重新连接失败', playRead: '读取状态失败', playSubmit: '提交输入失败',
  playCancel: '取消生成失败', playAction: '执行作品操作失败', playClose: '保存并关闭失败',
  openManager: '打开原生管理失败', generation: '生成失败', surface: '加载作品界面失败' };
const NO_NARRATION = Object.freeze({ status: 'idle', binding: null, error: null });
const idleNarration = () => NO_NARRATION;
const subscribeIdle = () => () => {};
const surfaceDocumentUrl = (url: string) => url.split('#', 1)[0];
const recentWorksKey = 'multi-runtime:unified-recent-works@1';
const recentStore = (storage: any) => storage ?? globalThis.localStorage;
const appearanceKey = 'multi-runtime:reading-appearance@1';
const storySizes = [15, 17, 19] as const;
type Appearance = { theme?: 'dark' | 'light'; size: (typeof storySizes)[number] };
function readAppearance(storage: any): Appearance {
  try {
    const prefs = JSON.parse(recentStore(storage)?.getItem(appearanceKey) ?? 'null');
    return { size: storySizes.includes(prefs?.size) ? prefs.size : 17,
      theme: prefs?.theme === 'light' || prefs?.theme === 'dark' ? prefs.theme : undefined };
  } catch { return { size: 17 }; }
}
function ReadingAppearance({ prefs, currentTheme, setAppearance, notSaved, heading, feedback }: any) {
  return <section className="multi-runtime-shell od-appearance" aria-label="阅读与外观">
    <header className="workshop-section-header"><div><p>设置</p><h1 ref={heading} tabIndex={-1}>阅读与外观</h1></div></header>
    {feedback}
    <div className="clean-panel">
      <div>
        <h2>界面风格与主题</h2>
        <div className="theme-swatch-grid" role="group" aria-label="界面色彩主题选择">
          {([['dark', '墨石'], ['light', '纸白']] as const).map(([theme, label]) =>
            <button key={theme} type="button" className="theme-swatch-card" data-theme-option={theme}
              aria-pressed={currentTheme === theme} onClick={() => setAppearance({ ...prefs, theme })}>
              <span className="theme-swatch-preview" aria-hidden="true"><span className="theme-swatch-bar" /><span className="theme-swatch-dot" /></span>
              <span className="theme-swatch-name">{label}</span>
            </button>)}
        </div>
      </div>
      <div className="od-appearance-size">
        <div><h2>故事流阅读字号</h2><p>只调整游玩页正文，保留作者原卡排版。</p></div>
        <div className="seg-group" role="group" aria-label="故事流阅读字号">
          {storySizes.map(size => <button key={size} type="button" className="seg-btn" aria-pressed={prefs.size === size}
            onClick={() => setAppearance({ ...prefs, size })}>{size}px</button>)}
        </div>
      </div>
      {notSaved && <p role="status">更改已在本页生效，但浏览器未能保存，重新打开后可能恢复原设置。</p>}
    </div>
  </section>;
}
type ExecutionFocus = { readingKey: string | null; url: string; actionId?: string };
function ReadCurrentButton({ pending, read, disabled, children }: any) {
  return <button type="button" disabled={disabled} aria-disabled={pending || undefined}
    onKeyDown={event => { if (event.repeat && (event.key === 'Enter' || event.key === ' ')) event.preventDefault(); }}
    onClick={event => { if (!pending) void read(event.currentTarget); }}>{pending ? '正在读取…' : children}</button>;
}
function PlayError({ error, retry, reading, resume, resuming, regionRef, runtimeId = error?.runtimeId, operation = error?.operation }: any) {
  if (!error) return null;
  const context = [runtimeLabel(runtimeId), ERROR_OPERATION[operation]].filter(Boolean).join(' · ');
  return <div className="mrs-error" role="alert" ref={regionRef} tabIndex={regionRef ? -1 : undefined}>{context && <strong>{context}</strong>}<p>{error.message}</p><code>{error.code}</code>
    {retry && <ReadCurrentButton pending={reading} read={retry}>读取当前状态</ReadCurrentButton>}
    {(resume || resuming) && <button type="button" aria-disabled={resuming || undefined}
      onClick={event => { if (!resuming) void resume(event.currentTarget); }}>重新连接这份存档</button>}</div>;
}
export function WorkFrame({ surface, execution = false, content = false, takeover = false, onError, layerPlacement, frameRef, onLoad }: any) {
  const localElement = useRef<HTMLIFrameElement>(null);
  const element = frameRef ?? localElement;
  const documentUrl = surfaceDocumentUrl(surface.url);
  const [height, setHeight] = useState<number | undefined>();
  useEffect(() => {
    setHeight(undefined);
    if (execution || (layerPlacement && layerPlacement !== 'hud')) return;
    let origin;
    try { origin = new URL(documentUrl).origin; } catch { return; }
    const resize = (event: MessageEvent) => {
      if (event.source !== element.current?.contentWindow || event.origin !== origin
        || event.data?.type !== 'runtime-surface-resize' || !Number.isFinite(event.data.height) || event.data.height < 0) return;
      setHeight(Math.ceil(event.data.height));
    };
    window.addEventListener('message', resize);
    return () => window.removeEventListener('message', resize);
  }, [documentUrl, execution, layerPlacement]);
  let url;
  try { url = nativeViewUrl(surface.url, typeof location === 'undefined' ? null : location.origin); }
  catch { return <PlayError error={{ code: 'NATIVE_ORIGIN_REJECTED', message: '作品界面地址未通过来源校验。' }} />; }
  // Iframe error events, when exposed by the browser, need capture; they do not bubble.
  return <iframe ref={element} style={!execution && height !== undefined ? { height, minHeight: 0 } : undefined} className={execution ? `mrp-execution${content ? ' is-content' : ''}${takeover ? ' is-takeover' : ''}` : layerPlacement ? 'mrp-layer-frame' : 'mrp-work-frame'} src={url} title={surface.title}
    aria-hidden={execution && !content || layerPlacement === 'backdrop' || undefined} tabIndex={execution && !content || layerPlacement === 'backdrop' ? -1 : undefined}
    referrerPolicy="no-referrer" allow={execution ? 'clipboard-write' : 'clipboard-write; fullscreen'} onErrorCapture={onError} onLoad={onLoad} />;
}

/** 独立冷采用入口。库与高级编辑沿已采用组件；普通游玩只挂自己的消息、输入及作品文档。 */
export function UnifiedRuntimeShell({ libraryService, playService, cooperativeReasoningService, localRuntimeCatalogService, controller: supplied, storage, runtimeIds, playRuntimeIds, runtimeProfile, onDiagnostic, legacyEditor, visible = true }: any) {
  const [controller] = useState(() => supplied ?? createUnifiedPlayController({
    libraryService: libraryService ?? createRuntimeHttpService(), playService: playService ?? createUnifiedPlayHttpService(),
    storage: storage ?? { getItem: key => globalThis.localStorage?.getItem(key), setItem: (key, value) => globalThis.localStorage?.setItem(key, value) }, runtimeIds, playRuntimeIds, runtimeProfile, onDiagnostic,
  }));
  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
  const play = state.play;
  const [page, setPage] = useState<'play' | 'gallery' | 'workshop' | 'appearance' | 'extensions'>('play');
  const [nav, setNav] = useState<'recent' | 'workshop' | 'settings' | 'extensions' | null>(null);
  const navOpen = nav === 'recent', workshopOpen = nav === 'workshop', settingsOpen = nav === 'settings';
  const extensionsOpen = nav === 'extensions';
  const [installation, setInstallation] = useState<any>({ operation: null, catalog: null, error: null });
  const [installer] = useState(() => createLocalRuntimeInstallActions(localRuntimeCatalogService, setInstallation));
  const [appearance, setAppearance] = useState(() => readAppearance(storage));
  const [appearanceNotSaved, setAppearanceNotSaved] = useState(false);
  const updateAppearance = (next: Appearance) => {
    setAppearance(next);
    try { recentStore(storage).setItem(appearanceKey, JSON.stringify(next)); setAppearanceNotSaved(false); }
    catch { setAppearanceNotSaved(true); }
  };
  const [workshopRuntime, setWorkshopRuntime] = useState<string>();
  const [railCollapsed, setRailCollapsed] = useState(false);
  const [gallerySeed, setGallerySeed] = useState<{ work: any; key: number }>();
  const gallerySequence = useRef(0);
  const [recentKeys, setRecentKeys] = useState<string[]>(() => {
    try {
      const keys = JSON.parse(recentStore(storage)?.getItem(recentWorksKey) ?? '[]');
      return Array.isArray(keys) ? [...new Set<string>(keys.filter(key => typeof key === 'string'))].slice(0, 10) : [];
    } catch { return []; }
  });
  const lastWorkKey = state.last ? workKey(state.last) : '';
  const recentOrder = useMemo(() => lastWorkKey ? [lastWorkKey, ...recentKeys.filter(key => key !== lastWorkKey)].slice(0, 10) : recentKeys, [lastWorkKey, recentKeys]);
  useEffect(() => {
    if (!lastWorkKey || recentOrder[0] === recentKeys[0]) return;
    setRecentKeys(recentOrder);
    try { recentStore(storage)?.setItem(recentWorksKey, JSON.stringify(recentOrder)); } catch { /* recent is only a view preference */ }
  }, [lastWorkKey, recentOrder, recentKeys, storage]);
  const gallery = page === 'gallery';
  const workshop = page === 'workshop';
  const settings = page === 'appearance';
  const extensions = page === 'extensions';
  const playVisible = visible && page === 'play';
  const resumeRecovery = state.resumeRecovery;
  const operationError = state.capabilityErrors && state.playError?.operation === 'playStatus' ? null : state.playError;
  const { readingKey, messagesElement, inputElement, stageElement, executionElement, onMessagesScroll,
    presentation, takeover, executionTakeover, presentationVisible } = useUnifiedPlayView({ controller, state, visible: playVisible });
  const inputComposing = useRef(false);
  const drawerId = useId();
  const drawerToggle = useRef<HTMLButtonElement>(null);
  const drawerElement = useRef<HTMLDivElement>(null);
  const playNav = useRef<HTMLButtonElement>(null);
  const recentNav = useRef<HTMLButtonElement>(null);
  const workshopNav = useRef<HTMLButtonElement>(null);
  const settingsNav = useRef<HTMLButtonElement>(null);
  const extensionsNav = useRef<HTMLButtonElement>(null);
  const extensionsHeading = useRef<HTMLHeadingElement>(null);
  const settingsHeading = useRef<HTMLHeadingElement>(null);
  const shell = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { if (settings && visible) settingsHeading.current?.focus({ preventScroll: true }); }, [settings, visible]);
  useLayoutEffect(() => { if (extensions && visible) extensionsHeading.current?.focus({ preventScroll: true }); }, [extensions, visible]);
  const returnFocusOnSave = useRef(false);
  const cancelFocus = useRef<{ readingKey: string; button: HTMLButtonElement }>();
  const [cancelAwaiting, setCancelAwaiting] = useState<string>();
  const playerRegion = useRef<HTMLElement>(null);
  const errorRegion = useRef<HTMLDivElement>(null);
  const [recoveryReturn, setRecoveryReturn] = useState<{ key: string; button: HTMLButtonElement; failed?: boolean }>();
  const [pendingRead, setPendingRead] = useState<{ key: string }>();
  const composerElement = useRef<HTMLDivElement>(null);
  const executionExit = useRef<HTMLButtonElement>(null);
  const executionTrigger = useRef<ExecutionFocus>();
  const [executionFocus, setExecutionFocus] = useState<ExecutionFocus & { target: 'exit' | 'trigger' }>();
  const [layerReturn, setLayerReturn] = useState<string>();
  const [libraryVisible, setLibraryVisible] = useState(true);
  const [frameError, setFrameError] = useState<any>(null);
  const [narrationService] = useState(() => createConfiguredNarrationAudioService());
  const [narration, setNarration] = useState<ReturnType<typeof createNarrationAudioPlayer>>();
  useEffect(() => {
    if (!narrationService) return;
    const player = createNarrationAudioPlayer({ controller, service: narrationService });
    setNarration(player);
    return () => player.dispose();
  }, [controller, narrationService]);
  const media = useSyncExternalStore(narration?.subscribe ?? subscribeIdle, narration?.getSnapshot ?? idleNarration, idleNarration);
  // 原库不拥有统一会话，只将明确新开／继续交给新状态机；高级管理仍复用旧保存门。
  const libraryController = useMemo(() => {
    let previous, projection;
    return { ...controller.library,
      getSnapshot() {
        const current = controller.getSnapshot();
        if (current !== previous) {
          previous = current;
          // 只投影库控件的忙态，不改旧controller或统一会话真相。
          projection = current.playOperation && !current.operation
            ? { ...current, operation: { name: current.playOperation === 'playClose' ? 'close' : 'open' } } : current;
        }
        return projection;
      },
      subscribe: controller.subscribe,
      refresh: controller.refresh, select: controller.select, openManager: controller.openManager,
      async open(intent, sessionId) {
        const { play, selected, playOperation, operation, manager, active } = controller.getSnapshot();
        if (intent !== 'resume' || !play || !selected || sessionId !== play.sessionId
          || selected.runtimeId !== play.runtimeId || selected.workId !== play.workId) {
          const origin = document.activeElement;
          const opened = await controller.open(intent, sessionId);
          if (opened) {
            if (drawerElement.current?.classList.contains('od-gallery-render') && (document.activeElement === origin || document.activeElement === document.body)) {
              playNav.current?.focus({ preventScroll: true });
            }
            setPage('play'); setNav(null);
            if (intent === 'edit') setLibraryVisible(true);
          }
          return opened;
        }
        if (playOperation || operation || manager || active) return false;
        // 从抽屉回到已挂载的同一档，不走真实换档的原保存与打开。
        if (drawerElement.current?.contains(document.activeElement)) {
          (drawerElement.current.classList.contains('od-gallery-render') ? playNav : drawerToggle).current?.focus({ preventScroll: true });
        }
        setPage('play'); setNav(null);
        setLibraryVisible(false);
        return true;
      },
    };
  }, [controller]);
  useLayoutEffect(() => {
    if ((state.active || state.manager) && gallery) { setPage('play'); setLibraryVisible(true); }
  }, [state.active, state.manager, gallery]);
  useEffect(() => {
    // 继续后读区与输入岛常驻；只收抽屉。键盘焦点不能落在已隐藏的续玩控件上。
    if (play && drawerElement.current?.contains(document.activeElement)) {
      (drawerElement.current.classList.contains('od-gallery-render') ? playNav : drawerToggle).current?.focus();
    }
    setLibraryVisible(!play);
    setFrameError(null);
    inputComposing.current = false;
    executionTrigger.current = undefined;
    setPendingRead(current => current?.key === readingKey ? current : undefined);
  }, [readingKey]);
  const operating = Boolean(state.playOperation);
  const saving = state.playOperation === 'playClose';
  useLayoutEffect(() => {
    if (readingKey || !returnFocusOnSave.current) return;
    returnFocusOnSave.current = false;
    if (playVisible && document.activeElement === document.body) drawerToggle.current?.focus({ preventScroll: true });
  }, [readingKey, playVisible]);
  useLayoutEffect(() => {
    if (!layerReturn || operating) return;
    setLayerReturn(undefined);
    if (playVisible && layerReturn === readingKey && !takeover && document.activeElement === document.body) {
      inputElement.current?.focus({ preventScroll: true });
    }
  }, [layerReturn, operating, playVisible, readingKey, takeover, inputElement]);
  const exitLayer = async (actionId: string, button: HTMLButtonElement) => {
    const focused = document.activeElement === button;
    if (await controller.action(actionId) && focused && readingKey) setLayerReturn(readingKey);
  };
  const executionUrl = play?.execution?.url;
  useLayoutEffect(() => {
    if (!executionFocus || operating) return;
    setExecutionFocus(undefined);
    if (!playVisible || executionFocus.readingKey !== readingKey || executionFocus.url !== executionUrl
      || document.activeElement !== document.body) return;
    if (executionFocus.target === 'exit') {
      if (presentationVisible) executionExit.current?.focus({ preventScroll: true });
      return;
    }
    if (presentation || takeover) return;
    const trigger = Array.from(composerElement.current?.querySelectorAll<HTMLButtonElement>('button[data-play-action]') ?? [])
      .find(node => node.dataset.playAction === executionFocus.actionId && !node.disabled);
    trigger?.focus({ preventScroll: true });
    if (!trigger || document.activeElement !== trigger) inputElement.current?.focus({ preventScroll: true });
  }, [executionFocus, operating, playVisible, presentation, presentationVisible, takeover, readingKey, executionUrl]);
  const exitExecution = async (button: HTMLButtonElement) => {
    const trigger = executionTrigger.current;
    const focused = document.activeElement === button;
    const accepted = await controller.action(presentation.exitActionId);
    if (!accepted || controller.getSnapshot().play?.executionPresentation) return;
    executionTrigger.current = undefined;
    if (focused && executionUrl) setExecutionFocus({ target: 'trigger', readingKey, url: executionUrl,
      actionId: trigger?.readingKey === readingKey && trigger?.url === executionUrl ? trigger.actionId : undefined });
  };
  const accepting = Boolean(play?.pendingAcceptance);
  const generating = play && !accepting && ['running', 'cancelling'].includes(play.generation.state);
  useLayoutEffect(() => {
    if (!recoveryReturn || operating) return;
    setRecoveryReturn(undefined);
    if (!playVisible || recoveryReturn.key !== readingKey
      || recoveryReturn.button.isConnected || document.activeElement !== document.body) return;
    const target = recoveryReturn.failed ? errorRegion.current
      : state.stale ? null : takeover ? playerRegion.current : inputElement.current;
    target?.focus({ preventScroll: true });
  }, [recoveryReturn, playVisible, state.stale, operating, readingKey, takeover, inputElement]);
  const readingCurrent = Boolean(pendingRead && pendingRead.key === readingKey);
  const readCurrent = async (button: HTMLButtonElement) => {
    if (!readingKey || readingCurrent) return;
    const focused = document.activeElement === button;
    const ticket = { key: readingKey };
    setPendingRead(ticket);
    try {
      if (await controller.read() && focused) setRecoveryReturn({ key: readingKey, button });
    } finally {
      setPendingRead(current => current === ticket ? undefined : current);
    }
  };
  const resumeCurrent = async (button: HTMLButtonElement) => {
    const focused = document.activeElement === button;
    const accepted = await controller.resumeCurrent(resumeRecovery);
    const failed = controller.getSnapshot().playError?.operation === 'resumeCurrent';
    if ((accepted || failed) && focused && readingKey) setRecoveryReturn({ key: readingKey, button, failed: !accepted });
  };
  // 旧按钮按下后快照可换轮；让发送与每个可取消的轮次有不同的原生控件身份。
  const cancelKey = JSON.stringify([readingKey, 'cancel', play?.generation.runId]);
  const cancelling = state.playOperation === 'playCancel' || play?.generation.state === 'cancelling' || cancelAwaiting === cancelKey;
  useLayoutEffect(() => {
    if (cancelAwaiting && (!generating || cancelAwaiting !== cancelKey)) setCancelAwaiting(undefined);
  }, [cancelAwaiting, cancelKey, generating]);
  useLayoutEffect(() => {
    const focus = cancelFocus.current;
    if (!focus) return;
    if (!playVisible || focus.readingKey !== readingKey) { cancelFocus.current = undefined; return; }
    if (operating || focus.button.isConnected) return;
    cancelFocus.current = undefined;
    if (document.activeElement === document.body) {
      (takeover ? playerRegion.current : inputElement.current)?.focus({ preventScroll: true });
    }
  }, [readingKey, operating, cancelling, cancelKey, generating, takeover, playVisible]);
  const cancelButton = (inComposer: boolean) => <button key={cancelKey} type="button"
    className={inComposer ? 'send-btn is-streaming' : undefined}
    disabled={operating && !cancelling} aria-disabled={cancelling || undefined}
    onBlur={event => {
      if (cancelFocus.current?.button === event.currentTarget && event.currentTarget.isConnected) cancelFocus.current = undefined;
    }}
    onKeyDown={event => { if (event.repeat && (event.key === 'Enter' || event.key === ' ')) event.preventDefault(); }}
    onClick={async event => {
      const current = controller.getSnapshot();
      const active = current.play;
      if (cancelling || !readingKey || !active || current.playOperation || active.generation.state !== 'running'
        || active.generation.runId !== play.generation.runId
        || JSON.stringify([active.runtimeId, active.workId, active.sessionId]) !== readingKey) return;
      if (document.activeElement === event.currentTarget) cancelFocus.current = { readingKey, button: event.currentTarget };
      // 接纳取消后的原快照可能仍为 running；等待原读回，不重复取消同一轮。
      setCancelAwaiting(cancelKey);
      if (!await controller.cancel()) setCancelAwaiting(key => key === cancelKey ? undefined : key);
    }}>{cancelling ? '正在取消…' : '取消生成'}</button>;
  const actionsBlocked = accepting || operating || state.stale || generating || play?.analysis?.state === 'running';
  const blocked = actionsBlocked || play?.readiness === 'mounting';
  const workActions = [], messageEdits = [];
  for (const action of play?.actions ?? []) {
    if (presentationVisible && action.actionId === presentation.exitActionId) continue;
    (play.runtimeId === 'dsh-tavern' && action.actionId.startsWith('native-body-edit:') ? messageEdits : workActions).push(action);
  }
  const actionButton = action => <button type="button" key={action.actionId} disabled={actionsBlocked} data-play-action={action.actionId}
    onClick={async event => {
      const focused = document.activeElement === event.currentTarget;
      if (!await controller.action(action.actionId) || presentation) return;
      const current = controller.getSnapshot().play;
      if (current?.executionPresentation && current.execution?.url) {
        executionTrigger.current = { readingKey, url: current.execution.url, actionId: action.actionId };
        if (focused) setExecutionFocus({ ...executionTrigger.current, target: 'exit' });
      }
    }}>{action.label}</button>;
  const canShowGenerationStatus = play && (play.readiness !== 'mounting' || play.generation.state !== 'idle' || play.analysis?.state === 'running');
  const canSubmit = !blocked && Boolean(state.draft.trim() || play?.pendingAction?.text);
  const onInputKeyDown = (event: any) => {
    if (event.key !== 'Enter' || event.shiftKey || inputComposing.current
      || event.nativeEvent.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    if (!event.repeat && canSubmit) void controller.submit();
  };
  const canShowNarration = narration && play && narrationService?.runtimeIds.includes(play.runtimeId);
  const activeNarration = media.binding && play && ['runtimeId', 'workId', 'sessionId'].every(key => media.binding[key] === play[key])
    ? media.binding.messageId : null;
  const selectedTitle = state.catalog[play?.runtimeId]?.works.find(work => work.workId === play?.workId)?.title ?? '当前作品';
  const recentWorks = recentOrder.flatMap(key => {
    const work = state.runtimeIds.flatMap(id => state.catalog[id].works).find(work => workKey(work) === key);
    return work ? [work] : [];
  });
  const canBrowse = !state.active && !state.manager;
  const workshopBusy = workshop && Boolean(state.playOperation || state.operation);
  const canNavigate = !workshop || (canBrowse && !workshopBusy);
  const editableRuntimes = state.runtimeIds.filter(id => {
    const row = state.catalog[id];
    return row.runtime?.managerOpenRequired === true || Boolean(row.runtime?.nativeHomeUrl) || row.works.some(work => work.canEdit === true);
  });
  const openGallery = (work?: any) => { if (!canBrowse || workshopBusy) return; setGallerySeed(work ? { work, key: ++gallerySequence.current } : undefined); setPage('gallery'); setNav(null); };
  const openNav = (next: NonNullable<typeof nav>) => { setNav(current => current === next ? null : next); setRailCollapsed(false); };
  return <div ref={shell} className={`mrp-root od-player-slice od-gallery-shell${railCollapsed ? ' is-rail-collapsed' : ''}${play ? ' od-has-play' : ''}`} data-work-page={page}
    data-reading-theme={appearance.theme} style={{ '--od-story-font-size': `${appearance.size}px` } as CSSProperties} aria-busy={operating}>
    <style>{baseStyles}{playStyles}{galleryStyles}</style>
    <nav className="od-primary" aria-label="客户端导航" onKeyDown={event => {
      if (event.key !== 'Escape') return;
      if (nav) { setNav(null); (navOpen ? recentNav : workshopOpen ? workshopNav : extensionsOpen ? extensionsNav : settingsNav).current?.focus(); }
    }}>
      <button className="od-nav-collapse" type="button" aria-label={railCollapsed ? '展开侧栏' : '收起侧栏'} aria-expanded={!railCollapsed} onClick={() => { setRailCollapsed(value => !value); setNav(null); }}>☰</button>
      <button type="button" ref={playNav} className="nav-btn" aria-label="游玩" aria-current={page === 'play' ? 'page' : undefined} disabled={!canNavigate} onClick={() => { setPage('play'); setNav(null); }}>
        <svg className="od-nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" aria-hidden="true"><path d="M6 4.5 20 12 6 19.5Z" strokeLinejoin="round" /></svg><span className="od-nav-label">游玩</span>
      </button>
      <button type="button" className="nav-btn" aria-label="全部作品库" aria-current={gallery ? 'page' : undefined} disabled={!canBrowse || !canNavigate} onClick={() => openGallery()}>
        <svg className="od-nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" aria-hidden="true"><path d="M5 5h4v14H5zM10 5h4v14h-4zM15 6l4-1 4 13-4 1Z" strokeLinejoin="round" /></svg><span className="od-nav-label">作品</span>
      </button>
      <button type="button" className="nav-btn nav-btn--accordion" ref={recentNav} aria-label="最近游玩的作品" aria-expanded={navOpen} aria-controls={`${drawerId}-recent`} disabled={!canBrowse || !canNavigate} onClick={() => { openNav('recent'); setLibraryVisible(false); }}>
        <svg className="od-nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" aria-hidden="true"><circle cx="12" cy="12" r="8" /><path d="M12 7v5l3 2" /></svg><span className="od-nav-label">最近</span>
      </button>
      <div className="od-nav-drawer" id={`${drawerId}-recent`} hidden={!navOpen}>
        <button type="button" onClick={() => openGallery()}>查看全部作品</button>
        {recentWorks.map(work => <button type="button" key={workKey(work)} title={`${work.title} · ${runtimeLabel(work.runtimeId)}`} onClick={() => openGallery(work)}>{work.title}</button>)}
      </div>
      {(editableRuntimes.length > 0 || workshop) && <>
        <button type="button" className="nav-btn nav-btn--accordion" ref={workshopNav} aria-label="工坊" aria-current={workshop ? 'page' : undefined} aria-expanded={workshopOpen} aria-controls={`${drawerId}-workshop`}
          disabled={!canNavigate || !canBrowse} onClick={() => openNav('workshop')}>
          <svg className="od-nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" aria-hidden="true"><path d="M4 20l4.5-1 11-11-3.5-3.5-11 11L4 20zM14.5 6l3.5 3.5" strokeLinejoin="round" /></svg><span className="od-nav-label">工坊</span>
        </button>
        <div className="od-nav-drawer" id={`${drawerId}-workshop`} hidden={!workshopOpen}>
          {editableRuntimes.map(id => <button type="button" key={id} aria-current={workshop && workshopRuntime === id ? 'page' : undefined} onClick={() => {
            setWorkshopRuntime(id); setPage('workshop'); setNav(null); workshopNav.current?.focus({ preventScroll: true });
          }}>{runtimeLabel(id)}</button>)}
        </div>
      </>}
      <button type="button" className="nav-btn nav-btn--accordion" ref={extensionsNav} aria-label="扩展" aria-current={extensions ? 'page' : undefined}
        aria-expanded={extensionsOpen} aria-controls={`${drawerId}-extensions`} disabled={!canNavigate || !canBrowse} onClick={() => openNav('extensions')}>
        <svg className="od-nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" aria-hidden="true"><path d="M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3Zm0 9 8-4.5M12 12v9M4 7.5l8 4.5" strokeLinejoin="round" /></svg><span className="od-nav-label">扩展</span>
      </button>
      <div className="od-nav-drawer" id={`${drawerId}-extensions`} hidden={!extensionsOpen}>
        <button type="button" aria-current={extensions ? 'page' : undefined} onClick={() => {
          if (extensions) extensionsHeading.current?.focus({ preventScroll: true });
          setPage('extensions'); setNav(null);
        }}>运行系统</button>
      </div>
      <button type="button" className="nav-btn nav-btn--accordion" ref={settingsNav} aria-label="设置" aria-current={settings ? 'page' : undefined}
        aria-expanded={settingsOpen} aria-controls={`${drawerId}-settings`} disabled={!canNavigate || !canBrowse} onClick={() => openNav('settings')}>
        <svg className="od-nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" aria-hidden="true"><path d="M4 7h16M4 17h16M8 4v6m8 4v6" strokeLinecap="round" /></svg><span className="od-nav-label">设置</span>
      </button>
      <div className="od-nav-drawer" id={`${drawerId}-settings`} hidden={!settingsOpen}>
        <button type="button" aria-current={settings ? 'page' : undefined} onClick={() => {
          if (settings) settingsHeading.current?.focus({ preventScroll: true });
          setPage('appearance'); setNav(null);
        }}>阅读与外观</button>
      </div>
    </nav>
    <nav className="multi-runtime-shell mrp-navigation" hidden={page !== 'play'} aria-label="游玩导航"><button ref={drawerToggle} className="nav-btn nav-btn--accordion" type="button"
      onKeyDown={event => { if (event.repeat && (event.key === 'Enter' || event.key === ' ')) event.preventDefault(); }}
      aria-expanded={libraryVisible} aria-controls={drawerId} onClick={() => { setLibraryVisible(value => !value); setNav(null); }}>
      <svg className="od-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 5.5A2.5 2.5 0 0 1 8.8 3.4l10.4 6.5a2.5 2.5 0 0 1 0 4.2L8.8 20.6A2.5 2.5 0 0 1 5 18.5v-13Z"/></svg>
      游玩 · 作品抽屉
      <svg className="nav-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg>
    </button></nav>
    <div ref={drawerElement} id={drawerId} className={gallery ? 'od-gallery-render' : workshop ? 'od-workshop-render' : 'nav-drawer'} hidden={extensions || settings || page === 'play' && !libraryVisible} onKeyDown={event => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (page !== 'play') return;
      setLibraryVisible(false);
      drawerToggle.current?.focus();
    }}>
      {page === 'play' && !play && cooperativeReasoningService && <section className="multi-runtime-shell" style={{ minHeight: 0 }} aria-label="Living-World 实例设置"><CooperativeReasoningSettings service={cooperativeReasoningService} onDiagnostic={onDiagnostic} /></section>}
      <RuntimeShell key="runtime-library" controller={libraryController} legacyEditor={legacyEditor} showEmptyStage={false} drawerMode gallery={gallery} recentKeys={recentOrder} visible={visible} openRecoveryForWork={uncertainOpenForWork}
        gallerySeed={gallery ? gallerySeed : undefined} workshopRuntime={workshop ? workshopRuntime : undefined} openWorkshopEditor={controller.open}
        workshopFeedback={workshop && operationError && <PlayError error={operationError} />} />
      {Object.entries(state.capabilityErrors ?? {}).map(([id, error]) => <div key={id} className="multi-runtime-shell" style={{ minHeight: 0 }}>
        <PlayError error={error} />
      </div>)}
    </div>
    {settings && <ReadingAppearance prefs={appearance} currentTheme={appearance.theme ?? (shell.current?.closest('[data-theme="light"], [data-theme-mode="light"]') ? 'light' : 'dark')}
      setAppearance={updateAppearance} notSaved={appearanceNotSaved} heading={settingsHeading} feedback={!play && operationError && <PlayError error={operationError} />} />}
    {extensions && <RuntimeExtensions view={state} service={localRuntimeCatalogService} installer={installer} installation={installation}
      heading={extensionsHeading} refresh={controller.refresh} feedback={!play && operationError && <PlayError error={operationError} />} />}
    {state.viewStateNotice && <div className="multi-runtime-shell mrs-notice" style={{ minHeight: 0 }} role="status">{state.viewStateNotice}</div>}
    {state.openRecoveryNotice && <div className="multi-runtime-shell mrs-notice" style={{ minHeight: 0 }} role="status">{state.openRecoveryNotice}</div>}
    {operating && <div className="multi-runtime-shell mrs-pending-state" style={{ minHeight: 0 }} role="status">{OPERATION[state.playOperation]}</div>}
    {!workshop && !settings && !extensions && (!play || gallery) && operationError && <div className="multi-runtime-shell od-library-help"><PlayError error={operationError} /></div>}
    {!play && state.uncertainOpen && <div className="multi-runtime-shell mrs-notice" role="status">
      {runtimeLabel(state.uncertainOpen.runtimeId)} · {state.uncertainOpen.workId} 的打开回执未确认，只限制该作品重复新建；其他作品仍可新开。请刷新目录与会话，从该作品已有会话继续；原生会话保留。
    </div>}
    {page === 'play' && !play && !libraryVisible && !operating && !operationError && <p className="od-idle-hint">打开作品抽屉，选择一份会话继续。</p>}
    {play && <section ref={playerRegion} hidden={page !== 'play'} tabIndex={-1} className={`multi-runtime-shell mrp-player play-stage${executionTakeover ? ' has-execution-takeover' : ''}`} aria-label="统一游玩区"
      onFocus={event => {
        // 键盘从覆盖抽屉进入故事时，保留新焦点，只收起它面前的覆盖层。
        if (libraryVisible && drawerElement.current?.contains(event.relatedTarget)) setLibraryVisible(false);
      }}>
      <header className="mrs-activebar play-topbar"><div className="story-capsule"><strong className="story-capsule-title">{selectedTitle}</strong><span>{runtimeLabel(play.runtimeId)}</span></div>
        <div className="mrp-player-controls">{takeover && generating && cancelButton(false)}
          <button type="button" disabled={accepting || (operating && !saving)} aria-disabled={saving || undefined}
            onBlur={() => { returnFocusOnSave.current = false; }} onClick={async event => {
              if (controller.getSnapshot().playOperation) return;
              returnFocusOnSave.current = document.activeElement === event.currentTarget;
              if (!await controller.close()) returnFocusOnSave.current = false;
            }}>{saving ? '正在保存…' : play.runtimeId === 'cooperative-rp-runtime' ? '保存并退出' : '保存并关闭'}</button></div></header>
      {play.runtimeId === 'cooperative-rp-runtime' && <p className="mrs-load-state">退出会等待当前轮结束并离开游玩视图；宿主仍保留此实例，可从原会话继续。</p>}
      {accepting && <p className="mrs-load-state" role="status">正在保存本次操作的接纳回执…</p>}
      <PlayError error={operationError} retry={readCurrent} reading={readingCurrent} regionRef={errorRegion}
        resuming={state.playOperation === 'resumeCurrent'} resume={!operating && resumeRecovery ? resumeCurrent : undefined} />
      <PlayError error={frameError} runtimeId={play.runtimeId} operation="surface" />
      {Boolean(play.unresolvedRequests?.length) && <section className="mrs-notice" aria-label="历史未决操作" style={{ overflowWrap: 'anywhere' }}>
        <p role="status"><strong>此前操作结果待确认（{play.unresolvedRequests.length}）</strong></p>
        <details><summary>查看操作与原始错误</summary><ul>{play.unresolvedRequests.map((request, index) =>
          <li key={JSON.stringify([request.requestId, request.runId, index])}><p>请求：<code>{request.requestId}</code> · 轮次：<code>{request.runId}</code></p>
            <p><code>{request.error.code}</code> · {request.error.message}</p></li>)}</ul></details>
        {!operationError && !play.generation.error && <ReadCurrentButton read={readCurrent} pending={readingCurrent} disabled={operating}>读取当前会话</ReadCurrentButton>}
      </section>}
      {takeover && <>{canShowGenerationStatus && <p className="mrp-generation" role="status">{state.stale ? '上次读取：' : ''}{GENERATION[play.generation.state]}{play.analysis?.state === 'running' ? ' · 正在更新作品状态…' : ''}</p>}
        <PlayError error={play.generation.error} runtimeId={play.runtimeId} operation="generation" retry={operationError ? undefined : readCurrent} reading={readingCurrent} /></>}
      {state.stale && <p className="mrs-notice" role="status">当前显示上次读取的消息和状态。读取恢复前不会发送新内容。</p>}
      {play.readiness === 'mounting' && <p role="status">{play.actions.length ? '请先完成下方的作品准备操作。' : '正在连接作品运行内核…'}</p>}
      {presentationVisible && <div className="mrp-content-heading"><strong>{executionTakeover ? '原卡画面' : '原卡界面'}</strong>
        <button ref={executionExit} key={JSON.stringify([readingKey, play.execution?.url, presentation.kind, presentation.messageId, presentation.exitActionId])} type="button" disabled={actionsBlocked} onClick={event => void exitExecution(event.currentTarget)}>返回消息</button></div>}
      {play.execution && <WorkFrame key={play.execution.url} surface={play.execution} execution content={presentationVisible} takeover={executionTakeover} frameRef={executionElement} onError={() => setFrameError({ code: 'EXECUTION_LOAD_FAILED', message: '运行内核文档加载失败，原会话仍保留。' })} />}
      <div ref={stageElement} className={`mrp-stage-zone${play.layers?.length ? ' has-layers' : ''}${executionTakeover ? ' is-execution-takeover' : ''}`}>
      <div className="mrp-textual" aria-hidden={takeover || undefined} {...{ inert: takeover ? '' : undefined }} style={takeover ? { visibility: 'hidden' } : undefined}>
      {play.surface && <WorkFrame key={play.surface.url} surface={play.surface} onError={() => setFrameError({ code: 'WORK_SURFACE_LOAD_FAILED', message: '作品界面加载失败，原会话仍保留。' })} />}
      <div ref={messagesElement} className="mrp-messages story-stream-scroll" role="log" aria-label="会话消息" aria-live="polite" aria-relevant="additions text" tabIndex={takeover ? -1 : 0} hidden={presentationVisible && !executionTakeover}
        onScroll={onMessagesScroll}>
        <div className="mrp-reading-column story-stream-inner">
        {!play.messages.length && play.readiness !== 'mounting' && <p className="mrs-empty">会话已打开，写下你的第一步。</p>}
        {play.messages.map(message => {
          const isSelected = activeNarration === message.messageId;
          const canStop = isSelected && (media.status === 'loading' || media.status === 'playing');
          return <article className={`mrp-message msg-block is-${message.role}`} key={message.messageId} data-message-id={message.messageId}>
          <span className="mrp-role">{message.role === 'user' ? '你' : message.role === 'assistant' ? '故事' : '系统'}
            {canShowNarration && message.role === 'assistant' && <> · <button className="mrs-quiet" type="button"
              disabled={!canStop && (blocked || play.generation.state !== 'idle')}
              onClick={() => canStop ? narration.stop() : void narration.play(message.messageId)}>{canStop ? '停止朗读' : '朗读'}</button>
              {canStop && <span role="status">{media.status === 'loading' ? ' 正在准备朗读…' : ' 正在朗读'}</span>}</>}
          </span>
          {isSelected && media.error && <PlayError error={media.error} runtimeId={play.runtimeId} />}
          {message.surface ? <WorkFrame key={surfaceDocumentUrl(message.surface.url)} surface={message.surface} onError={() => setFrameError({ code: 'MESSAGE_SURFACE_LOAD_FAILED', message: '消息的作品显示加载失败，原消息仍保留。' })} />
            : <p className="mrp-text msg-prose">{message.displayText ?? message.text}</p>}
        </article>;
        })}
        </div>
      </div>
      <div className="mrp-composer play-island-wrap"><div className="input-island" ref={composerElement}>
        {canShowGenerationStatus && <p className="mrp-generation" role="status">{state.stale ? '上次读取：' : ''}{GENERATION[play.generation.state]}{play.analysis?.state === 'running' ? ' · 正在更新作品状态…' : ''}</p>}
        <PlayError error={play.generation.error} runtimeId={play.runtimeId} operation="generation" retry={operationError ? undefined : readCurrent} reading={readingCurrent} />
        {play.pendingAction?.text && <p className="mrs-notice">待提交行动：{play.pendingAction.text}。发送下一条输入时提交。</p>}
        {workActions.length > 0 && <div className="mrp-actions" aria-label="作品操作">{workActions.map(actionButton)}</div>}
        {messageEdits.length > 0 && <details key={readingKey} className="mrp-message-edits"><summary>编辑会话消息</summary>
          <div className="mrp-actions">{messageEdits.map(actionButton)}</div>
        </details>}
        <form onSubmit={event => { event.preventDefault(); void controller.submit(); }}>
          <label htmlFor="mrp-input">行动与对白输入</label>
          <textarea ref={inputElement} id="mrp-input" className="island-textarea" value={state.draft} rows={2} placeholder="推进你的行动或回应角色话语…" onChange={event => controller.setDraft(event.target.value)}
            onCompositionStart={() => { inputComposing.current = true; }} onCompositionEnd={() => { inputComposing.current = false; }} onKeyDown={onInputKeyDown} />
          <div className="mrp-compose-actions island-Controls"><span>Enter 发送 · Shift+Enter 换行</span>
            {generating ? cancelButton(true)
              : <button key={readingKey} type="submit" className="mrs-primary send-btn" disabled={!canSubmit} onClick={event => {
                // 键盘激活后按钮即将禁用；把焦点交回输入，不让它落到取消键或页面根。
                if (event.detail === 0 && document.activeElement === event.currentTarget) inputElement.current?.focus({ preventScroll: true });
              }}>发送</button>}</div>
        </form>
      </div></div>
      </div>
      <WorkLayers layers={play.layers} Frame={WorkFrame} stageRef={stageElement} messagesRef={messagesElement} visible={playVisible} occluded={executionTakeover}
        blocked={actionsBlocked} action={exitLayer} onError={() => setFrameError({ code: 'LAYER_SURFACE_LOAD_FAILED', message: '作品层加载失败，原会话仍保留。' })} />
      </div>
      <details className="mrs-diagnostics"><summary>当前会话信息</summary><dl className="mrs-identity"><dt>作品</dt><dd>{play.workId}</dd><dt>会话</dt><dd>{play.sessionId}</dd></dl></details>
    </section>}
  </div>;
}
