// LW Next-Gen Stage v2 client controller & managed 4-track audio player.
// Strictly implements packages/desktop-product/docs/rph-0.2-api.md and
// packages/cooperative-rp-runtime/work-package/lw-nextgen-contract.md
// for both desktop (v17) and mobile (v27) outer frames.

export const BASE_STAGE_DEVICE_CAPABILITIES = Object.freeze({
  input: true,
  audio: true,
  presentation: true,
  narrative: true,
  ack: true
});

export const FLAGSHIP_STAGE_DEVICE_CAPABILITIES = Object.freeze({
  ...BASE_STAGE_DEVICE_CAPABILITIES,
  panel: true,
  panelWrite: true,
  collections: true,
  images: true,
  rebirth: true,
  opening: true,
  immediateAction: true,
  turn: true,
  ledger: true,
  llmAssist: true
});

export function isLwStageV2Work(work) {
  return Number(work?.sdkVersion) === 2;
}

export function isLwStageV2Snapshot(snapshot) {
  return Boolean(
    snapshot &&
    snapshot.protocol === 'lw-work/v1' &&
    Number(snapshot.stage?.version) === 2
  );
}

export function resolveStagePlacement(snapshot) {
  if (!isLwStageV2Snapshot(snapshot)) return 'none';
  const raw = String(snapshot.stage?.placement || snapshot.lwUi?.placement || 'stage').toLowerCase();
  if (raw === 'floating' || raw === 'side') return raw;
  return 'stage';
}

export function normalizeHostComposer(value) {
  const mode = String(value || 'docked').toLowerCase();
  if (mode === 'overlay' || mode === 'none') return mode;
  return 'docked';
}

export function isRphPackageFileName(fileName) {
  return /\.rphpack$/i.test(String(fileName || '').trim());
}

export function formatBytesCompact(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n < 0) return '0 B';
  if (n < 1024) return `${Math.round(n)} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatPackageInspectSummary(inspect) {
  if (!inspect || typeof inspect !== 'object') return '待体检作品包';
  const format = String(inspect.format || 'rphpack').toUpperCase();
  const rev = String(inspect.packageRevision || '').slice(0, 12);
  const files = Array.isArray(inspect.entries)
    ? inspect.entries.length
    : Number(inspect.entries ?? inspect.entryCount ?? 0);
  const size = formatBytesCompact(inspect.bytes ?? inspect.archiveBytes ?? 0);
  const parts = [`格式 ${format}`, `体积 ${size}`];
  if (files > 0) parts.push(`${files} 项文件`);
  if (rev) parts.push(`修订 ${rev}`);
  return parts.join(' · ');
}

export function buildStageScopeFromSnapshot(snapshot) {
  if (!isLwStageV2Snapshot(snapshot)) return null;
  const workId = snapshot.workId || '';
  const sessionId = snapshot.sessionId || '';
  const branchId = snapshot.branchId || 'main';
  const openingId = snapshot.opening?.id || '';
  const packageRevision = snapshot.stage?.packageRevision || '';
  const cycle = Number.isFinite(Number(snapshot.stage?.cycle)) ? Number(snapshot.stage.cycle) : 0;
  if (!workId || !sessionId || !packageRevision) return null;
  return { workId, sessionId, branchId, openingId, packageRevision, cycle };
}

export function computeViewportCssVars(win = globalThis.window, doc = globalThis.document, { overlayBottomPx = 0 } = {}) {
  const rootStyle = win && doc?.documentElement && typeof win.getComputedStyle === 'function'
    ? win.getComputedStyle(doc.documentElement)
    : null;
  const readPx = (name, fallback = 0) => {
    const raw = rootStyle?.getPropertyValue?.(name)?.trim() || '';
    const match = /^(\d+(?:\.\d+)?)px$/.exec(raw);
    return match ? Number(match[1]) : fallback;
  };
  const vv = win?.visualViewport;
  let imePx = 0;
  if (vv && typeof win.innerHeight === 'number') {
    const delta = Math.round(win.innerHeight - vv.height - (vv.offsetTop || 0));
    if (delta > 60) imePx = delta;
  }
  const topPx = readPx('--rph-safe-top', 0);
  const rightPx = readPx('--rph-safe-right', 0);
  const bottomPx = readPx('--rph-safe-bottom', 0) + Math.max(0, Math.round(Number(overlayBottomPx) || 0));
  const leftPx = readPx('--rph-safe-left', 0);
  return {
    '--rph-safe-top': `${topPx}px`,
    '--rph-safe-right': `${rightPx}px`,
    '--rph-safe-bottom': `${bottomPx}px`,
    '--rph-safe-left': `${leftPx}px`,
    '--rph-ime-offset': `${imePx}px`
  };
}

export function createManagedStageAudio({ resolveMediaUrl, AudioCtor = globalThis.Audio } = {}) {
  const channels = new Map();
  let muted = false;

  const ensureChannel = name => {
    if (!channels.has(name)) {
      channels.set(name, { assetId: null, volume: 1, status: 'stopped', audio: null });
    }
    return channels.get(name);
  };

  const stopChannel = ch => {
    if (!ch) return;
    if (ch.audio) {
      try { ch.audio.pause?.(); } catch {}
      try { ch.audio.src = ''; } catch {}
      ch.audio = null;
    }
    ch.assetId = null;
    ch.status = 'stopped';
  };

  async function applyState(nextState) {
    if (!nextState || typeof nextState !== 'object') return false;
    let allSucceeded = true;
    if (typeof nextState.muted === 'boolean') {
      muted = nextState.muted;
      for (const ch of channels.values()) {
        if (ch.audio) ch.audio.muted = muted;
      }
    }
    const tracks = nextState.channels && typeof nextState.channels === 'object'
      ? nextState.channels
      : (nextState.channel ? { [nextState.channel]: nextState } : {});

    for (const [trackName, spec] of Object.entries(tracks)) {
      if (!['bgm', 'ambient', 'voice', 'sfx'].includes(trackName)) continue;
      const ch = ensureChannel(trackName);
      // Official SDK v2 uses spec.status ('playing' | 'paused' | 'stopped').
      const status = spec?.status ?? spec?.state ?? (
        spec?.op === 'stop' ? 'stopped'
          : spec?.op === 'pause' ? 'paused'
            : (spec?.op === 'play' || spec?.op === 'resume') ? 'playing'
              : 'stopped'
      );
      if (!spec || status === 'stopped') {
        stopChannel(ch);
        continue;
      }
      if (typeof spec.volume === 'number' && Number.isFinite(spec.volume)) {
        ch.volume = Math.max(0, Math.min(1, spec.volume));
        if (ch.audio) ch.audio.volume = ch.volume;
      }
      if (status === 'paused') {
        ch.status = 'paused';
        try { ch.audio?.pause?.(); } catch { allSucceeded = false; }
        continue;
      }
      if (status === 'playing') {
        if (!spec.assetId) {
          allSucceeded = false;
          continue;
        }
        if (spec.assetId !== ch.assetId || !ch.audio) {
          stopChannel(ch);
          const url = typeof resolveMediaUrl === 'function' ? await resolveMediaUrl(spec.assetId).catch(() => null) : null;
          if (!url || typeof AudioCtor !== 'function') {
            allSucceeded = false;
            continue;
          }
          const audio = new AudioCtor(url);
          audio.loop = trackName === 'bgm' || trackName === 'ambient';
          audio.volume = ch.volume;
          audio.muted = muted;
          try {
            await audio.play?.();
            ch.audio = audio;
            ch.assetId = spec.assetId;
            ch.status = 'playing';
          } catch {
            stopChannel(ch);
            allSucceeded = false;
          }
        } else {
          ch.audio.muted = muted;
          ch.audio.volume = ch.volume;
          try {
            await ch.audio.play?.();
            ch.status = 'playing';
          } catch {
            allSucceeded = false;
          }
        }
      }
    }
    return allSucceeded;
  }

  function stopAll() {
    for (const ch of channels.values()) stopChannel(ch);
    channels.clear();
  }

  return { applyState, stopAll };
}

export function formatAnchorClock(minuteOfDay) {
  if (minuteOfDay == null || minuteOfDay === '') return '';
  const m = Number(minuteOfDay);
  if (!Number.isFinite(m) || m < 0) return '';
  const total = Math.floor(m) % 1440;
  const hh = String(Math.floor(total / 60)).padStart(2, '0');
  const mm = String(total % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function formatConfirmPanelActionPrompt(spec) {
  const name = String(spec?.name || '').trim();
  const openingId = String(spec?.openingId || '').trim();
  const actionId = String(spec?.actionId || '').trim();
  if (name === 'opening' || openingId) {
    return `确认切换开局${openingId ? `（${openingId}）` : ''}？当前舞台将重新挂载。`;
  }
  if (name === 'rebirth') {
    return '确认执行轮回重开？当前循环将归档并开启新轮回。';
  }
  if (name === 'turn') {
    return '确认提交本回合行动到世界引擎？';
  }
  if (name === 'llmAssist') {
    return '确认调用模型辅助处理作品请求？';
  }
  return `确认执行高影响作品动作「${name || actionId || '未知动作'}」？`;
}

export function promptStageConfirmModal({ doc, win, spec, mobile = false } = {}) {
  const host = (typeof doc?.querySelector === 'function' ? doc.querySelector('.app-shell, #phone-shell') : null) || doc?.body;
  if (!host || typeof doc?.createElement !== 'function') {
    if (typeof win?.confirm === 'function') {
      return Promise.resolve(win.confirm(formatConfirmPanelActionPrompt(spec)) === true);
    }
    return Promise.resolve(false);
  }
  return new Promise(resolve => {
    let settled = false;
    const overlay = doc.createElement('div');
    overlay.className = mobile ? 'rph-stage-confirm-backdrop is-mobile' : 'rph-stage-confirm-backdrop';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', '高影响作品动作确认');
    overlay.dataset.stageConfirmDialog = '1';

    const card = doc.createElement('div');
    card.className = 'rph-stage-confirm-card';
    const title = doc.createElement('div');
    title.className = 'rph-stage-confirm-title';
    title.textContent = '需要你确认此作品动作';
    const msg = doc.createElement('p');
    msg.className = 'rph-stage-confirm-msg';
    msg.textContent = formatConfirmPanelActionPrompt(spec);
    const actions = doc.createElement('div');
    actions.className = 'rph-stage-confirm-actions';
    const cancelBtn = doc.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'rph-stage-confirm-btn is-cancel';
    cancelBtn.dataset.stageConfirm = 'cancel';
    cancelBtn.textContent = '取消';
    const okBtn = doc.createElement('button');
    okBtn.type = 'button';
    okBtn.className = 'rph-stage-confirm-btn is-ok';
    okBtn.dataset.stageConfirm = 'ok';
    okBtn.textContent = '确认执行';

    actions.append(cancelBtn, okBtn);
    card.append(title, msg, actions);
    overlay.append(card);

    const onKeyDown = evt => {
      if (evt?.key === 'Escape') done(false);
    };
    const done = accepted => {
      if (settled) return;
      settled = true;
      if (win && typeof win.removeEventListener === 'function') {
        win.removeEventListener('keydown', onKeyDown);
      }
      try { overlay.remove(); } catch {}
      resolve(Boolean(accepted));
    };

    cancelBtn.addEventListener('click', () => done(false));
    okBtn.addEventListener('click', () => done(true));
    overlay.addEventListener('click', evt => {
      if (evt.target === overlay) done(false);
    });
    if (win && typeof win.addEventListener === 'function') {
      win.addEventListener('keydown', onKeyDown);
    }
    host.appendChild(overlay);
    try { okBtn.focus?.(); } catch {}
  });
}

export function decodeBase64ToUint8Array(base64) {
  const clean = String(base64 || '').replace(/\s+/g, '');
  if (!clean) return new Uint8Array(0);
  if (typeof globalThis.atob === 'function') {
    const binary = globalThis.atob(clean);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  }
  if (typeof globalThis.Buffer === 'function') {
    return new Uint8Array(globalThis.Buffer.from(clean, 'base64'));
  }
  throw new Error('BASE64_UNSUPPORTED');
}

export function normalizeStageReplyForPort(packet, reply) {
  if (!reply || typeof reply !== 'object') return reply;
  const val = reply.value;
  if (!val || typeof val !== 'object' || !Object.hasOwn(val, 'bytesBase64')) {
    return reply;
  }
  const { bytesBase64, ...rest } = val;
  if (packet?.method !== 'image.read' && !val.available) {
    return { ...reply, value: rest };
  }
  if (typeof bytesBase64 !== 'string') {
    return { ...reply, ok: false, error: { code: 'STAGE_IMAGE_DECODE', message: '图片字节数据缺失或格式错误' } };
  }
  try {
    const bytes = decodeBase64ToUint8Array(bytesBase64);
    return { ...reply, value: { ...rest, bytes } };
  } catch {
    return { ...reply, ok: false, error: { code: 'STAGE_IMAGE_DECODE', message: '图片字节解码失败' } };
  }
}

export function createLwStageV2Controller({
  api,
  mobile = false,
  getThemeMode = () => 'light',
  onOpenInput = () => true,
  onConfirmPanelAction = null,
  onHostComposerChange = () => {},
  onStatusChange = () => {},
  onRemountRequested = () => {},
  allowAnyOriginForTest = false,
  AudioCtor = globalThis.Audio,
  win = globalThis.window,
  doc = globalThis.document
} = {}) {
  let activeKey = '';
  let activeMount = null;
  let activePort = null;
  let activeIframe = null;
  let activeContainer = null;
  let handshakeDone = false;
  let lastSeq = 0;
  let serialChain = Promise.resolve();
  let mountSeq = 0;
  let viewportCleanup = null;
  let overlayBottomPx = 0;
  let pollInFlight = false;

  const audio = createManagedStageAudio({
    AudioCtor,
    resolveMediaUrl: async assetId => {
      const mountId = activeMount?.frame?.binding?.mountId;
      if (!mountId || !api?.lwStage?.resolveMedia) return null;
      const res = await api.lwStage.resolveMedia({ mountId, assetId }).catch(() => null);
      return res?.url || null;
    }
  });

  function applyViewportVars() {
    const vars = computeViewportCssVars(win, doc, { overlayBottomPx });
    if (activeContainer) {
      for (const [k, v] of Object.entries(vars)) activeContainer.style.setProperty(k, v);
    }
    if (activeIframe?.contentWindow) {
      try { activeIframe.contentWindow.postMessage({ type: 'rph:viewport', vars }, '*'); } catch {}
    }
  }

  function setOverlayInsetPx(px) {
    const next = Math.max(0, Math.round(Number(px) || 0));
    if (next === overlayBottomPx) return;
    overlayBottomPx = next;
    applyViewportVars();
  }

  function pushTheme(mode = getThemeMode()) {
    const themeMode = mode === 'dark' ? 'dark' : 'light';
    if (activeIframe) {
      activeIframe.style.colorScheme = themeMode;
      try { activeIframe.contentWindow?.postMessage({ type: 'rph:theme-mode', themeMode }, '*'); } catch {}
    }
  }

  function forwardServerEvent(evt) {
    if (!evt || typeof evt !== 'object' || !handshakeDone || !activePort) return false;
    const binding = activeMount?.frame?.binding;
    if (binding && evt.binding && evt.binding.mountId !== binding.mountId) return false;
    if (typeof evt.seq === 'number') {
      if (evt.seq <= lastSeq) return true;
      if (evt.seq !== lastSeq + 1) return false;
      lastSeq = evt.seq;
    }
    // Deliver raw SDK event with original binding and seq intact.
    try { activePort.postMessage(evt); return true; } catch { return false; }
  }

  async function executeHostAction(hostAction) {
    if (!hostAction || typeof hostAction !== 'object') return { success: false, hasConfirm: false, confirmed: false };
    let ok = true;
    let hasConfirm = false;
    let confirmed = false;
    if (hostAction.stopAudio) {
      audio.stopAll();
    }
    if (hostAction.confirmPanelAction && typeof hostAction.confirmPanelAction === 'object') {
      hasConfirm = true;
      try {
        if (typeof onConfirmPanelAction === 'function') {
          confirmed = (await onConfirmPanelAction(hostAction.confirmPanelAction)) === true;
        } else {
          confirmed = (await promptStageConfirmModal({ doc, win, spec: hostAction.confirmPanelAction, mobile })) === true;
        }
      } catch {
        confirmed = false;
      }
      if (!confirmed) ok = false;
    }
    if (ok && hostAction.openInput) {
      try {
        const res = await onOpenInput(hostAction.openInput);
        if (res === false) ok = false;
      } catch {
        ok = false;
      }
    }
    if (ok && hostAction.setAudio) {
      const played = await audio.applyState(hostAction.setAudio).catch(() => false);
      if (!played) ok = false;
    }
    return { success: ok, hasConfirm, confirmed };
  }

  async function pollEvents() {
    const mountId = activeMount?.frame?.binding?.mountId;
    if (!mountId || !handshakeDone || !activePort || !api?.lwStage?.request || pollInFlight) return;
    pollInFlight = true;
    try {
      const res = await api.lwStage.request({ mountId, afterSeq: lastSeq });
      if (activeMount?.frame?.binding?.mountId !== mountId) return;
      const list = Array.isArray(res?.events) ? res.events : [];
      for (const evt of list) {
        if (!forwardServerEvent(evt)) {
          await unmount({ notifyServer: true });
          onRemountRequested({ reason: 'seq_gap' });
          return;
        }
      }
    } catch (err) {
      if (err?.code === 'LW_STAGE_STALE' || err?.code === 'STAGE_BINDING') {
        await unmount({ notifyServer: false });
        onRemountRequested({ reason: err.code });
      }
    } finally {
      pollInFlight = false;
    }
  }

  function handlePortMessage(event) {
    const msg = event?.data;
    if (!msg || typeof msg !== 'object') return;
    const packet = msg.type === 'lw:request' && msg.packet ? msg.packet : msg;
    const mountId = activeMount?.frame?.binding?.mountId;
    const port = activePort;
    if (!mountId || !port) return;

    serialChain = serialChain.then(async () => {
      if (activePort !== port || activeMount?.frame?.binding?.mountId !== mountId) return;
      try {
        if (!api?.lwStage?.request) return;
        let res = await api.lwStage.request({ mountId, packet });
        let hops = 0;
        // Official two-step hostAction confirmation loop: execute first, then ack {mountId, commandId, success, confirmed?}.
        while (res && res.commandId && res.hostAction && hops < 8) {
          hops += 1;
          if (activePort !== port || activeMount?.frame?.binding?.mountId !== mountId) return;
          const outcome = await executeHostAction(res.hostAction);
          if (activePort !== port || activeMount?.frame?.binding?.mountId !== mountId) return;
          const ackPayload = outcome.hasConfirm
            ? { mountId, commandId: res.commandId, success: Boolean(outcome.success && outcome.confirmed), confirmed: Boolean(outcome.confirmed) }
            : { mountId, commandId: res.commandId, success: Boolean(outcome.success) };
          res = await api.lwStage.request(ackPayload);
        }
        if (activePort !== port || activeMount?.frame?.binding?.mountId !== mountId) return;
        if (res?.reply && typeof res.reply === 'object') {
          const outReply = normalizeStageReplyForPort(packet, res.reply);
          port.postMessage(outReply);
          if (outReply.value?.remount) {
            const remountPayload = outReply.value;
            await unmount({ notifyServer: true });
            onRemountRequested(remountPayload);
          }
        }
      } catch (err) {
        if (err?.code === 'LW_STAGE_STALE' || err?.code === 'STAGE_BINDING') {
          await unmount({ notifyServer: false });
          onRemountRequested({ reason: err.code });
        }
      }
    });
  }

  function onWindowMessage(event) {
    if (!activeIframe || !activeMount || handshakeDone) return;
    if (event.source !== activeIframe.contentWindow) return;
    if (!allowAnyOriginForTest && event.origin !== undefined && event.origin !== 'null') return;
    const data = event.data;
    if (!data || typeof data !== 'object' || data.type !== 'lw:ready') return;
    const ver = Number(data.version ?? data.sdkVersion ?? 2);
    if (ver !== 2) return;
    if (typeof globalThis.MessageChannel !== 'function') return;

    handshakeDone = true;
    const channel = new globalThis.MessageChannel();
    activePort = channel.port1;
    activePort.onmessage = handlePortMessage;
    activePort.start?.();

    const frame = activeMount.frame;
    try {
      // Deliver raw v2 frame directly (accepted by both createStageClient and connectPanel).
      activeIframe.contentWindow.postMessage(frame, '*', [channel.port2]);
    } catch {
      handshakeDone = false;
      activePort = null;
      return;
    }
    pushTheme(getThemeMode());
    applyViewportVars();
    if (activeMount.initialEvent) {
      forwardServerEvent(activeMount.initialEvent);
    }
    onStatusChange({ status: 'ready', mountId: frame?.binding?.mountId || '' });
  }

  async function unmount({ notifyServer = true, bumpSeq = true } = {}) {
    if (bumpSeq) mountSeq += 1;
    const prevMountId = activeMount?.frame?.binding?.mountId;
    activeKey = '';
    activeMount = null;
    handshakeDone = false;
    lastSeq = 0;
    audio.stopAll();
    if (viewportCleanup) {
      try { viewportCleanup(); } catch {}
      viewportCleanup = null;
    }
    if (win && typeof win.removeEventListener === 'function') win.removeEventListener('message', onWindowMessage);
    if (activePort) {
      try { activePort.onmessage = null; activePort.close?.(); } catch {}
      activePort = null;
    }
    if (activeIframe) {
      try { activeIframe.src = 'about:blank'; } catch {}
      activeIframe.remove();
      activeIframe = null;
    }
    if (activeContainer) {
      activeContainer.hidden = true;
      activeContainer.dataset.stageMounted = '0';
      activeContainer = null;
    }
    onHostComposerChange('docked');
    if (notifyServer && prevMountId && api?.lwStage?.unmount) {
      await api.lwStage.unmount({ mountId: prevMountId }).catch(() => {});
    }
  }

  async function mountWithCapabilities(scope) {
    const formFactor = mobile ? 'mobile' : 'desktop';
    try {
      return await api.lwStage.mount({
        ...scope,
        device: { ...FLAGSHIP_STAGE_DEVICE_CAPABILITIES, formFactor }
      });
    } catch (err) {
      if (err?.code === 'LW_STAGE_INPUT' || /字段|device|allowed/i.test(String(err?.message || ''))) {
        return await api.lwStage.mount({
          ...scope,
          device: { ...BASE_STAGE_DEVICE_CAPABILITIES, formFactor }
        });
      }
      throw err;
    }
  }

  async function sync({ snapshot, container }) {
    const scope = buildStageScopeFromSnapshot(snapshot);
    if (!scope || !container) {
      if (activeMount || activeKey) await unmount();
      return { mounted: false, hostComposer: 'docked', placement: 'none' };
    }
    const hostComposer = normalizeHostComposer(snapshot.stage?.hostComposer);
    const placement = resolveStagePlacement(snapshot);
    const nextKey = [scope.workId, scope.sessionId, scope.branchId, scope.openingId, scope.packageRevision, scope.cycle].join('::');

    // Keep the exact same iframe & MessagePort alive across layout moves (floating <-> stage / side <-> stage) and theme updates.
    if (nextKey === activeKey && activeMount && activeIframe) {
      if (activeContainer !== container || !activeIframe.isConnected) {
        if (activeContainer && activeContainer !== container) {
          activeContainer.hidden = true;
          activeContainer.dataset.stageMounted = '0';
        }
        const slot = container.querySelector('[data-stage-iframe-slot]') || container;
        if (activeIframe.parentElement !== slot) {
          slot.innerHTML = '';
          slot.appendChild(activeIframe);
        }
        activeContainer = container;
      }
      container.hidden = false;
      container.dataset.stageMounted = '1';
      pushTheme(getThemeMode());
      applyViewportVars();
      onHostComposerChange(hostComposer);
      void pollEvents();
      return { mounted: true, hostComposer, placement, mountId: activeMount.frame?.binding?.mountId || '' };
    }

    const seq = ++mountSeq;
    await unmount({ bumpSeq: false });
    if (seq !== mountSeq) return { mounted: false, hostComposer, placement };
    activeKey = nextKey;
    activeContainer = container;
    onHostComposerChange(hostComposer);
    onStatusChange({ status: 'mounting', hostComposer, placement });

    if (!api?.lwStage?.mount) {
      container.hidden = false;
      container.dataset.stageMounted = '0';
      onStatusChange({ status: 'unavailable', message: '当前暂不支持该作品的独立舞台画面，已切换为普通阅读模式。' });
      return { mounted: false, hostComposer, placement, unavailable: true };
    }

    let mounted;
    try {
      mounted = await mountWithCapabilities(scope);
    } catch (err) {
      if (seq !== mountSeq) return { mounted: false, hostComposer, placement };
      activeKey = '';
      onStatusChange({ status: 'error', message: err?.message || '舞台画面暂时无法加载，已切换为普通阅读模式。' });
      return { mounted: false, hostComposer, placement, error: err };
    }

    if (seq !== mountSeq) {
      if (mounted?.frame?.binding?.mountId && api?.lwStage?.unmount) {
        void api.lwStage.unmount({ mountId: mounted.frame.binding.mountId }).catch(() => {});
      }
      return { mounted: false, hostComposer, placement };
    }

    activeMount = mounted;
    handshakeDone = false;
    lastSeq = 0;

    const iframe = doc.createElement('iframe');
    iframe.className = mobile ? 'm-lw-stage-iframe' : 'lw-stage-v2-iframe';
    iframe.setAttribute('sandbox', 'allow-scripts');
    iframe.setAttribute('title', snapshot.title || 'Living-World 作品舞台');
    const mode = getThemeMode() === 'dark' ? 'dark' : 'light';
    iframe.style.colorScheme = mode;
    const entryUrl = String(mounted.entryUrl || '');
    const slot = container.querySelector('[data-stage-iframe-slot]') || container;
    slot.innerHTML = '';
    slot.appendChild(iframe);
    container.hidden = false;
    container.dataset.stageMounted = '1';
    activeIframe = iframe;

    if (win && typeof win.addEventListener === 'function') {
      win.addEventListener('message', onWindowMessage);
      const onResize = () => applyViewportVars();
      win.addEventListener('resize', onResize, { passive: true });
      win.visualViewport?.addEventListener?.('resize', onResize, { passive: true });
      win.visualViewport?.addEventListener?.('scroll', onResize, { passive: true });
      viewportCleanup = () => {
        win.removeEventListener('resize', onResize);
        win.visualViewport?.removeEventListener?.('resize', onResize);
        win.visualViewport?.removeEventListener?.('scroll', onResize);
      };
    }

    applyViewportVars();
    iframe.src = entryUrl ? `${entryUrl}${entryUrl.includes('?') ? '&' : '?'}themeMode=${mode}` : 'about:blank';
    return { mounted: true, hostComposer, placement, mountId: mounted.frame?.binding?.mountId || '' };
  }

  return {
    sync,
    unmount,
    pollEvents,
    pushTheme,
    applyViewportVars,
    setOverlayInsetPx,
    getState: () => ({
      mounted: Boolean(activeMount),
      ready: handshakeDone,
      mountId: activeMount?.frame?.binding?.mountId || '',
      key: activeKey,
      lastSeq
    })
  };
}
