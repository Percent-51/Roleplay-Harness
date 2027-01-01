import { resolveLockedViewportHeightPx } from './custom-ui/sandboxed-surface.mjs';
import { literalPanelSend } from '../../compatibility/st-compat/panel-slash-commands.mjs';
import { openingActionDraft } from '../../compatibility/st-compat/bridge/opening-action-draft.mjs';
import { openingNarrativeDraft } from '../../compatibility/st-compat/bridge/opening-narrative-draft.mjs';

const isOpeningOfferLine = packet => {
  if (packet.method !== 'triggerSlash' || !Array.isArray(packet.args) || packet.args.length !== 1 || typeof packet.args[0] !== 'string') return false;
  const command = packet.args[0];
  if (!/^\s*\//.test(command)) return false;
  if (literalPanelSend(command)) return false;
  return openingActionDraft(command) !== undefined || openingNarrativeDraft(command) !== undefined;
};

/** 移动原卡租约：只传副本，不向不透明源暴露宿主对象。 */
const ALLOWED_GUEST_TYPES = new Set(['st.author-panel', 'st.panel-size', 'original-ui:draft',
  'original-ui:command', 'original-ui:error', 'original-ui:storage', 'original-ui:resource']);
const SNAPSHOTS = new Set(['st.author-panel-state', 'original-ui:state', 'original-ui:messages', 'rph:theme-mode']);
const error = (code, message) => Object.assign(new Error(message), { code });

// Runs inside the opaque document. Never forward clipboard requests to the
// parent, and leave both Permissions-Policy directives disabled.
export function installPanelTextCopy() {
  let click;
  window.addEventListener('click', event => { if (event.isTrusted) click = event; }, true);
  const writeText = async text => {
    if (!click || click !== window.event || !click.eventPhase || !navigator.userActivation?.isActive)
      throw new DOMException('请点击面板中的复制按钮', 'NotAllowedError');
    click = undefined;
    if (typeof text !== 'string' || text.length > 1024 * 1024) throw new TypeError('仅支持复制不超过 1 Mi 字符的纯文本');
    const active = document.activeElement, selection = getSelection();
    const ranges = Array.from({ length: selection.rangeCount }, (_, i) => selection.getRangeAt(i).cloneRange());
    const field = active?.selectionStart != null ? [active.selectionStart, active.selectionEnd, active.selectionDirection] : null;
    const box = document.createElement('textarea');
    box.readOnly = true; box.value = text;
    box.style.cssText = 'position:fixed!important;inset:0 auto auto 0!important;display:block!important;opacity:0;pointer-events:none';
    document.body.append(box);
    try {
      box.focus({ preventScroll: true }); box.select();
      if (!document.execCommand('copy')) throw new DOMException('浏览器未允许复制，请手动选择文本', 'NotAllowedError');
    } finally {
      box.remove(); active?.focus({ preventScroll: true });
      selection.removeAllRanges();
      for (const range of ranges) selection.addRange(range);
      if (field) active.setSelectionRange(...field);
    }
  };
  Object.defineProperty(navigator, 'clipboard', { value: Object.freeze({ writeText }) });
}

// Only prepare inert srcdocs. The group bridge consumes the original
// same-origin marker before the frame is attached to a live document.
export function prepareAuthorGroupFrame(frame, compatible) {
  const sandbox = frame.getAttribute('sandbox');
  if (sandbox === null && [...frame.ownerDocument.querySelectorAll('textarea')].some(el => el.hidden || el.style.display === 'none'))
    frame.setAttribute('data-rph-selector-copy', '');
  const flags = (sandbox ?? 'allow-scripts').toLowerCase().split(/\s+/);
  const allowed = flags.filter(flag => flag === 'allow-scripts' || flag === 'allow-same-origin');
  if (compatible && (sandbox === null || flags.includes('allow-forms'))) allowed.push('allow-forms');
  frame.setAttribute('sandbox', allowed.join(' '));
  frame.removeAttribute('src');
  frame.setAttribute('referrerpolicy', 'no-referrer');
  for (const attr of [...frame.attributes]) if (/^on/i.test(attr.name)) frame.removeAttribute(attr.name);
}

export function enforceOpaqueAuthorIframe(iframe, localForms = false) {
  iframe.setAttribute('sandbox', localForms ? 'allow-scripts allow-forms' : 'allow-scripts');
  iframe.setAttribute('referrerpolicy', 'no-referrer');
  iframe.setAttribute('allow', "camera 'none'; microphone 'none'; geolocation 'none'; clipboard-read 'none'; clipboard-write 'none'; payment 'none'; usb 'none'; serial 'none'; bluetooth 'none'; display-capture 'none'; fullscreen 'none'; accelerometer 'none'; gyroscope 'none'; magnetometer 'none'; midi 'none'; encrypted-media 'none'; autoplay 'none'; idle-detection 'none'; publickey-credentials-get 'none'; screen-wake-lock 'none'; xr-spatial-tracking 'none'");
  iframe.removeAttribute('src');
  return iframe;
}

export function createMobileIframeAuthorLease({ iframe, token, html, localForms = false, stageMount = null, openingPicker = false, onFixedDraft, onMessage, onDiagnostic = () => {} }) {
  const win = iframe.ownerDocument.defaultView;
  let pickerPort, draftPort, focusTransfer, openingFocusTransfer, cancelOpeningFocus;
  let retired = false, ready = false, loads = 0, stageDispose = null;
  const snapshots = new Map(), results = [];
  const post = data => iframe.contentWindow?.postMessage({ ...data, token }, '*');
  const release = () => {
    if (retired) return;
    post({ type: 'rph:panel-pagehide' });
    retired = true; snapshots.clear(); results.length = 0;
    pickerPort?.close();
    draftPort?.close();
    focusTransfer?.abort();
    openingFocusTransfer?.abort();
    openingFocusTransfer = null;
    cancelOpeningFocus = null;
    win.removeEventListener('message', receive); iframe.removeEventListener('load', loaded);
    if (typeof stageDispose === 'function') {
      const disposeFn = stageDispose;
      stageDispose = null;
      try { disposeFn(); } catch { /* ignore */ }
    } else {
      iframe.srcdoc = '';
    }
  };
  const deliver = data => {
    if (retired) return;
    if (ready) { post(data); return; }
    if (SNAPSHOTS.has(data.type)) snapshots.set(data.type, data);
    else {
      if (results.length === 64) throw error('ST_AUTHOR_PANEL_QUEUE_LIMIT', '面板就绪前结果队列已满');
      results.push(data);
    }
  };
  const maxLoads = stageMount ? 2 : 1;
  const receive = event => {
    const data = event.data;
    if (!(!retired && event.origin === 'null' && event.source === iframe.contentWindow &&
      loads <= maxLoads && data?.token === token && ALLOWED_GUEST_TYPES.has(data.type))) return;
    if (data.type === 'st.author-panel' && data.kind === 'fixed-picker') {
      if (!onFixedDraft || ready || draftPort || !event.isTrusted || event.ports.length !== 1) return;
      draftPort = event.ports[0];
      draftPort.onmessage = ({ data: item }) => {
        focusTransfer?.abort();
        if (!ready || retired || !win.navigator.userActivation?.isActive) return;
        if (iframe.ownerDocument.activeElement === iframe) return onFixedDraft(item);
        // A click inside an out-of-process frame can reach the port just before
        // the owning window receives blur. Accept only that focus transfer.
        if (!['interaction', 'cancel', 'footer-state'].includes(item?.kind)) return;
        const transfer = new win.AbortController();
        focusTransfer = transfer;
        const stop = () => transfer.abort();
        const options = { capture: true, signal: transfer.signal };
        for (const type of ['pointerdown', 'keydown', 'input', 'focusin', 'visibilitychange'])
          iframe.ownerDocument.addEventListener(type, stop, options);
        win.addEventListener('blur', blur => {
          stop();
          if (blur.isTrusted && !retired && iframe.isConnected && iframe.ownerDocument.activeElement === iframe &&
              iframe.ownerDocument.visibilityState === 'visible' && win.navigator.userActivation?.isActive) onFixedDraft(item);
        }, { signal: transfer.signal, once: true });
        // The first frame may already be queued when the port fires. Allow
        // one full rendering interval; a timer never grants focus or drafts.
        win.requestAnimationFrame(() => win.requestAnimationFrame(stop));
      };
      return;
    }
    if (data.type === 'st.author-panel' && data.kind === 'opening-picker') {
      if (!openingPicker || ready || pickerPort || event.ports.length !== 1) return;
      pickerPort = event.ports[0];
      pickerPort.onmessage = ({ data: packet }) => {
        if (retired || !ready || packet?.token !== token || packet.type !== 'st.author-panel' ||
            packet.kind !== 'api' || !(['setChatMessages', 'triggerSlash'].includes(packet.method) ||
              packet.method === 'replaceVariables' && packet.args?.[1]?.type === 'chat')) return;
        cancelOpeningFocus?.();
        if (!isOpeningOfferLine(packet)) {
          onMessage(packet, iframe.ownerDocument.activeElement === iframe && win.navigator.userActivation?.isActive === true);
          return;
        }
        const isActive = win.navigator.userActivation?.isActive === true;
        const canAcceptNow = iframe.ownerDocument.activeElement === iframe
          && iframe.isConnected
          && iframe.ownerDocument.visibilityState === 'visible'
          && isActive;
        if (canAcceptNow) {
          onMessage(packet, true);
          return;
        }
        if (!isActive || !iframe.isConnected || iframe.ownerDocument.visibilityState !== 'visible') {
          onMessage(packet, false);
          return;
        }
        const transfer = new win.AbortController();
        let settled = false;
        const settle = click => {
          if (retired || settled) return;
          settled = true;
          if (openingFocusTransfer === transfer) {
            openingFocusTransfer = null;
            cancelOpeningFocus = null;
          }
          transfer.abort();
          onMessage(packet, click);
        };
        openingFocusTransfer = transfer;
        cancelOpeningFocus = () => settle(false);
        const options = { capture: true, signal: transfer.signal };
        for (const type of ['pointerdown', 'keydown', 'input', 'focusin', 'visibilitychange'])
          iframe.ownerDocument.addEventListener(type, () => settle(false), options);
        win.addEventListener('blur', blur => {
          const ok = Boolean(
            blur.isTrusted
            && !retired
            && ready
            && iframe.isConnected
            && iframe.ownerDocument.activeElement === iframe
            && iframe.ownerDocument.visibilityState === 'visible'
            && win.navigator.userActivation?.isActive === true
          );
          settle(ok);
        }, { signal: transfer.signal, once: true });
        win.requestAnimationFrame(() => win.requestAnimationFrame(() => settle(false)));
      };
      return;
    }
    if (data.type === 'st.author-panel' && data.kind === 'ready' && !ready) {
      ready = true;
      if (stageMount && loads < maxLoads) loads = maxLoads;
      for (const item of snapshots.values()) post(item);
      for (const item of results) post(item);
      snapshots.clear(); results.length = 0;
    }
    onMessage(data);
  };
  const loaded = () => {
    if (retired || ++loads <= maxLoads) return;
    release(); iframe.remove();
    onDiagnostic(error('ST_AUTHOR_PANEL_NAVIGATION_DENIED', '作者面板自导航已吊销'));
  };
  enforceOpaqueAuthorIframe(iframe, localForms);
  win.addEventListener('message', receive);
  if (stageMount) {
    // Never set srcdoc on an HTTP stage-mounted iframe; caller invokes startStageMount() after iframe is connected.
    // Carrier <script> sends st.stage/ready before carrier onload, so up to 2 loads (carrier + document.write) can fire
    // after mount resolves; once the written document signals ready, any subsequent load is revoked as self-navigation.
    const startStageMount = async () => {
      if (retired) return;
      const dispose = await stageMount(iframe, html);
      if (retired) {
        try { dispose?.(); } catch { /* ignore */ }
        return;
      }
      stageDispose = typeof dispose === 'function' ? dispose : null;
      loads = 0;
      iframe.addEventListener('load', loaded);
    };
    return Object.freeze({ deliver, release, startStageMount });
  }
  iframe.addEventListener('load', loaded);
  iframe.srcdoc = html;
  return Object.freeze({ deliver, release });
}

/** 每个游玩会话共享一个 store；虚拟化销毁不清除该会话的 UI 数据。 */
export function createScopedMobileFrameStorageStore() {
  const values = new Map();
  const prefix = scope => JSON.stringify(scope) + '\n';
  return Object.freeze({
    read(scope) { const p = prefix(scope); return Object.fromEntries([...values].filter(([key]) => key.startsWith(p)).map(([key, value]) => [key.slice(p.length), value])); },
    write(scope, { op, key, value }) {
      const p = prefix(scope), next = new Map(values);
      if (op === 'clear') { for (const name of next.keys()) if (name.startsWith(p)) next.delete(name); }
      else if (op === 'remove') next.delete(p + String(key));
      else if (op === 'set') next.set(p + String(key), String(value));
      else throw error('ORIGINAL_UI_STORAGE_OPERATION', '原面板存储操作无效');
      const bytes = new TextEncoder().encode(JSON.stringify([...next])).byteLength;
      if (next.size > 64 || bytes > 256 * 1024) throw error('ORIGINAL_UI_STORAGE_LIMIT', '会话面板存储超过 64 键或 256 KB');
      values.clear(); for (const row of next) values.set(...row);
    },
    clear() { values.clear(); },
  });
}

// 与 originalFrameStorage 相同的 Web Storage 语义，移动沙箱在写入前检查配额。
export function mobileFrameStorageBootstrap(token, initialEntries = {}, trackInitialRead = false) {
  if (token != null) window.__originalUiStorage = initialEntries;
  const create = (seed, persistent) => {
    let values = Object.assign(Object.create(null), seed);
    // The author may finish initializing after load. Pair only a synchronous
    // read and fill in this exact store, before interaction with the frame.
    let lastRead;
    const untouched = () => navigator.userActivation?.hasBeenActive === false;
    const read = key => {
      key = String(key);
      if (trackInitialRead && persistent && untouched()) {
        lastRead = key;
        queueMicrotask(() => { lastRead = undefined; });
      }
      return values[key] ?? null;
    };
    const change = (op, key, value) => {
      const readFill = trackInitialRead && persistent && op === 'set' && key === lastRead && untouched() &&
        (!Object.hasOwn(values, key) || values[key] === value);
      lastRead = undefined;
      const next = Object.assign(Object.create(null), op === 'clear' ? {} : values);
      if (op === 'set') next[key] = value;
      if (op === 'remove') delete next[key];
      if (Object.keys(next).length > 64 || new TextEncoder().encode(JSON.stringify(next)).byteLength > 256 * 1024)
        throw new DOMException('会话面板存储超过配额', 'QuotaExceededError');
      values = next;
      if (persistent) parent.postMessage({ type: 'original-ui:storage', token, op, key, value, ...(readFill && { readFill: true }) }, '*');
    };
    const storage = { getItem: read,
      setItem(key, value) { change('set', String(key), String(value)); },
      removeItem(key) { change('remove', String(key)); }, clear() { change('clear'); },
      key(index) { return Object.keys(values)[Number(index)] ?? null; } };
    Object.defineProperty(storage, 'length', { get: () => Object.keys(values).length }); return storage;
  };
  Object.defineProperty(window, 'localStorage', { configurable: true, value: create(initialEntries, token != null) });
  Object.defineProperty(window, 'sessionStorage', { configurable: true, value: create({}, false) });
}

// At 80%, a 16px author label still renders at 12.8px. Pan the scaled
// canvas rather than squeezing a desktop layout down to the phone width.
export const MIN_PANEL_SCALE = 0.8;
// In fullscreen adaptive mode on narrow screens, allow a slightly lower floor
// so mid-width (~494px) author panels fit whole without right-edge clipping,
// while still protecting ultra-wide desktop cards (900px) from unreadably tiny scale.
export const FULLSCREEN_MIN_PANEL_SCALE = 0.65;

export function attachMobilePanelViewportShell({ iframe, wrapper, groupLease, frameSize, onFullscreenChange }) {
  const doc = iframe.ownerDocument, win = doc.defaultView;
  // The canvas clips its contents, so it must include the frame's own CSS minimum.
  const minimum = iframe.style.minHeight.endsWith('px') ? Math.max(80, parseFloat(iframe.style.minHeight)) : 80;
  const boundedPanelHeight = height => Math.max(minimum, Math.min(24000, Math.ceil(height)));
  const shell = doc.createElement('section'), toolbar = doc.createElement('header'), viewport = doc.createElement('div');
  shell.className = 'rph-author-panel-shell'; shell.dataset.fullscreen = 'false';
  shell.style.cssText = 'position:relative;min-width:0;width:100%';
  toolbar.className = 'rph-panel-tools';
  toolbar.style.cssText = 'display:flex;align-items:center;justify-content:flex-end;gap:4px;opacity:1!important;height:auto!important;box-sizing:border-box;flex-wrap:wrap;color:var(--text-primary,CanvasText);z-index:2';
  viewport.className = 'rph-panel-viewport';
  viewport.style.cssText = 'position:relative;display:block;overflow:auto;width:100%;overscroll-behavior-x:contain';
  // A transform alone leaves the unscaled scroll extent in Chromium.
  const canvas = doc.createElement('div'), hint = doc.createElement('span');
  // Reserve space even while a virtual floor is still detached. Otherwise a
  // batch of mounts can collapse the scroll range before the first resize.
  canvas.style.cssText = `position:relative;overflow:clip;height:${iframe.style.height || '224px'}`;
  if (frameSize) canvas.style.marginInline = 'auto';
  hint.style.cssText = 'margin-right:auto;font:13px/1.4 system-ui;color:var(--text-secondary,inherit);background:var(--bg-elevated,Canvas);border-radius:6px;padding:3px 6px;pointer-events:none';
  hint.textContent = '左右滑动'; hint.hidden = true; toolbar.append(hint);
  iframe.style.setProperty('max-width', 'none', 'important');
  iframe.style.position = 'absolute'; iframe.style.left = '0'; iframe.style.top = '0';
  // 只在 iframe 第一次插入文档前包装，之后全屏与旋转都不移动节点。
  canvas.append(iframe); viewport.append(canvas); shell.append(toolbar, viewport); wrapper.append(shell);
  let width = 0, height = parseFloat(iframe.style.height) || 224, adaptive = true, landscape = false, nativeLandscape = false, placeholder, inlineScroll;
  const button = (mode, label, callback) => {
    const node = doc.createElement('button'); node.type = 'button'; node.textContent = label;
    node.dataset.mode = mode;
    node.style.cssText = 'min-height:44px!important;min-width:44px;padding:6px 9px!important;font:14px/1.25 system-ui!important;color:inherit;background:transparent;border:0;border-radius:9px';
    node.addEventListener('click', callback); toolbar.append(node); return node;
  };
  let lastGroupHeight, story;
  const layout = () => {
    const full = shell.dataset.fullscreen === 'true', soft = landscape && !nativeLandscape;
    const availableHeight = Math.max(1, win.innerHeight - (toolbar.offsetHeight || 44));
    // The docked composer can leave much less room than the window suggests.
    // Use the reader's scrollport, not this message or its current scroll offset.
    const groupApp = groupLease && iframe.hasAttribute('data-rph-group-app');
    if (groupApp || frameSize) {
      const reader = shell.closest('#story-stream-scroll, #m-story-scroll');
      if (reader !== story) {
        if (story) observer?.unobserve(story);
        story = reader;
        if (story) observer?.observe(story);
      }
    }
    const room = full ? (soft ? viewport.clientWidth : availableHeight) : story?.clientHeight;
    if (groupApp) {
      const groupHeight = Math.min(720, room || resolveLockedViewportHeightPx(doc));
      if (groupHeight !== lastGroupHeight) {
        lastGroupHeight = groupHeight;
        groupLease.deliver({ type: 'st.panel-measure', groupHeight });
      }
    }
    const availW = soft ? availableHeight : viewport.clientWidth;
    if (!availW) return;
    // A fluid page reports the full viewport width, not a minimum width to
    // keep scaling down after the player returns to the narrower story floor.
    // Never wipe a measured width while temporarily in fullscreen or soft landscape.
    if (!full && !soft && width <= availW + 4) width = 0;
    // An authored application viewport drives its own internal layout. Measuring
    // that layout back into its parent would lock a cold start to the boot height.
    const wide = width > availW + 4;
    const minScale = full && !soft && !frameSize ? FULLSCREEN_MIN_PANEL_SCALE : MIN_PANEL_SCALE;
    let contentWidth = wide ? Math.min(width, 960) : availW;
    let scale = adaptive && wide ? Math.min(1, Math.max(minScale, availW / contentWidth)) : 1;
    if (frameSize) {
      // On a short screen the reader can scroll a whole floor. Do not also
      // clip controls inside an overflow-hidden application to the screen edge.
      const ratio = frameSize.width / frameSize.height;
      const targetWidth = full ? Math.max(frameSize.width, Math.round(room * ratio)) : frameSize.width;
      contentWidth = Math.min(targetWidth, availW);
      height = boundedPanelHeight(contentWidth / ratio);
      if (full) height = Math.max(room, height);
      const fit = !full && story?.id === 'm-story-scroll' ? Math.min(room, resolveLockedViewportHeightPx(doc)) : room;
      if (fit && adaptive) scale = Math.min(1, Math.max(MIN_PANEL_SCALE, fit / height));
    }
    const pan = contentWidth * scale > availW + 1;
    const viewportManaged = full && (Boolean(frameSize) || scale < 1 || pan || soft);
    hint.hidden = !pan || soft || (!full && viewport.scrollLeft > 0);
    if (!full) fullscreenButton.title = pan ? '全屏 · 可左右滑动' : '全屏';
    shell.dataset.pan = String(pan);
    shell.dataset.viewportManaged = String(viewportManaged);
    iframe.style.setProperty('width', `${contentWidth}px`, 'important');
    iframe.style.height = `${height}px`; iframe.style.transformOrigin = '0 0';
    iframe.style.transform = soft ? `translateX(${height * scale}px) rotate(90deg) scale(${scale})` : `scale(${scale})`;
    const renderedWidth = Math.ceil((soft ? height : contentWidth) * scale);
    canvas.style.width = `${!soft && !pan && adaptive && wide ? Math.min(availW, renderedWidth) : renderedWidth}px`;
    canvas.style.height = `${Math.ceil((soft ? contentWidth : height) * scale)}px`;
    viewport.style.height = full ? `${availableHeight}px` : 'auto';
    shell.dataset.scale = String(scale); shell.dataset.landscape = String(landscape);
  };
  const adapt = button('adapt', '自适应', () => { adaptive = !adaptive; adapt.textContent = adaptive ? '自适应' : '1:1'; layout(); });
  const setFullscreen = value => {
    if (value === (shell.dataset.fullscreen === 'true')) return;
    if (value) {
      inlineScroll = { left: viewport.scrollLeft, top: viewport.scrollTop, width, landscape };
      placeholder = doc.createElement('div'); placeholder.style.height = `${shell.getBoundingClientRect().height}px`;
      shell.before(placeholder); shell.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;z-index:2147483000;background:var(--bg-canvas,var(--bg-elevated,Canvas))';
    } else {
      placeholder?.remove(); shell.style.cssText = 'position:relative;min-width:0;width:100%';
      // A wide fullscreen viewport can temporarily make a fixed-width card
      // look fluid. Restore its inline extent before applying the old offset.
      width = inlineScroll.width;
      if (!inlineScroll.landscape && landscape) {
        if (nativeLandscape) win.screen.orientation.unlock();
        landscape = nativeLandscape = false; rotate.textContent = '横屏';
      }
    }
    shell.dataset.fullscreen = String(value);
    showTools(value); layout();
    if (!value && inlineScroll) { viewport.scrollLeft = inlineScroll.left; viewport.scrollTop = inlineScroll.top; }
    onFullscreenChange?.(value);
  };
  const fullscreenButton = button('fullscreen', '全屏', () => setFullscreen(shell.dataset.fullscreen !== 'true'));
  fullscreenButton.style.background = 'var(--bg-elevated,Canvas)'; fullscreenButton.style.color = 'var(--text-secondary,CanvasText)';
  const rotate = button('landscape', '横屏', async () => {
    landscape = !landscape;
    if (landscape) {
      try {
        await win.screen.orientation.lock('landscape');
        if (!landscape || !shell.isConnected) { win.screen.orientation.unlock(); return; }
        nativeLandscape = true;
      }
      catch { nativeLandscape = false; }
    } else { if (nativeLandscape) win.screen.orientation.unlock(); nativeLandscape = false; }
    rotate.textContent = landscape ? '竖屏' : '横屏';
    layout();
  });
  // The author canvas owns the entire inline height. Move the floating control
  // away from the right edge once the reader pans to that side of a wide card.
  let preferLeft = false;
  const positionTools = () => {
    if (shell.dataset.fullscreen === 'true') return;
    const left = viewport.scrollLeft > 0 || preferLeft && shell.dataset.pan !== 'true';
    hint.hidden = shell.dataset.pan !== 'true' || left;
    toolbar.style.inset = left ? '0 auto auto 0' : '0 0 auto auto';
  };
  const showTools = expanded => {
    toolbar.style.position = expanded ? 'relative' : 'absolute';
    toolbar.style.inset = 'auto';
    toolbar.style.pointerEvents = expanded ? 'auto' : 'none';
    viewport.style.overflowY = expanded ? 'auto' : 'hidden';
    viewport.style.scrollbarWidth = expanded ? 'auto' : 'none';
    adapt.style.display = rotate.style.display = expanded ? '' : 'none';
    fullscreenButton.style.pointerEvents = 'auto';
    fullscreenButton.style.width = expanded ? 'auto' : '44px';
    fullscreenButton.style.boxSizing = 'border-box';
    fullscreenButton.title = expanded ? '退出全屏' : '全屏';
    fullscreenButton.setAttribute('aria-label', fullscreenButton.title);
    if (expanded) fullscreenButton.textContent = '退出全屏';
    else {
      fullscreenButton.innerHTML = '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M3 7V3h4m6 0h4v4m0 6v4h-4m-6 0H3v-4"/></svg>';
      positionTools();
    }
  };
  showTools(false);
  viewport.addEventListener('scroll', positionTools);
  shell.exitFullscreen = () => setFullscreen(false);
  const observer = win.ResizeObserver && new win.ResizeObserver(layout);
  observer?.observe(viewport); observer?.observe(toolbar);
  win.addEventListener('resize', layout); layout();
  return Object.freeze({ element: shell, setFullscreen, collapse(value) {
    if (value) setFullscreen(false);
    toolbar.style.display = value ? 'none' : 'flex';
    canvas.style.maxHeight = iframe.style.maxHeight = value ? '0px' : '';
  }, update(data) { if (Number.isFinite(data.width) && data.width > 0) width = data.width;
    if (groupLease) iframe.toggleAttribute('data-rph-group-app', data.groupApp === true);
    preferLeft = data.preferLeft === true;
    if (Number.isFinite(data.height) && data.height > 0) height = boundedPanelHeight(data.height);
    layout(); positionTools(); },
    release() { observer?.disconnect(); viewport.removeEventListener('scroll', positionTools); win.removeEventListener('resize', layout); placeholder?.remove(); if (nativeLandscape) win.screen.orientation.unlock(); shell.remove(); } });
}
