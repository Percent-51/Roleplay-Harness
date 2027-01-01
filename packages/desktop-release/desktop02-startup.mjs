// Embedded in the portable main and imported by the installed main.
export function watchDesktop02Startup(dialog, unattended, stop, beforePrompt) {
  let prompt;
  const timer = setTimeout(async () => {
    if (unattended) return stop('timeout');
    beforePrompt?.();
    prompt = new AbortController();
    try {
      await dialog.showMessageBox({ type: 'info', title: 'Roleplay Harness', signal: prompt.signal,
        message: '正在启动本机服务', detail: '准备好后会自动进入。也可以取消，等程序退出后再打开。',
        buttons: ['取消启动'], defaultId: 0, cancelId: 0 });
      if (!prompt.signal.aborted) stop('cancel');
    } catch {
      if (!prompt.signal.aborted) stop('timeout');
    }
  }, 30000);
  return () => {
    clearTimeout(timer);
    prompt?.abort();
  };
}

// Shared by the two mains (the portable build embeds this function verbatim).
// The film has its own renderer. Neither its URL nor its playback controls
// touch the play document, launch ticket, or the author-panel session.
export function startDesktopOpening({ electron, window, page, log }) {
  if (!window || window.isDestroyed()) return;
  const { ipcMain, WebContentsView } = electron;
  const main = window.webContents;
  const content = window.contentView;
  let view, player, attached = false, closed = false, ready = false, ended = false;
  let origin, frame, loaded = false;
  let resumeThrottling = false;
  const prevent = event => event.preventDefault();
  function blockPlayInput(event, input) {
    if (!(input.alt && input.key === 'F4')) event.preventDefault();
  }
  function resize() {
    const [width, height] = window.getContentSize();
    view.setBounds({ x: 0, y: 0, width, height });
  }
  function focusPlayer() {
    if (player && !player.isDestroyed()) player.focus();
  }
  function restoreThrottling() {
    if (!resumeThrottling) return;
    resumeThrottling = false;
    if (!main.isDestroyed()) main.setBackgroundThrottling(true);
  }
  function dismiss(reason) {
    if (closed) return;
    closed = true;
    ipcMain.off('rph:startup-state', report);
    content.off('bounds-changed', resize);
    window.off('focus', focusPlayer);
    window.off('closed', failed);
    main.off('before-input-event', blockPlayInput);
    main.off('did-start-navigation', navigating);
    main.off('did-navigate', committed);
    main.off('did-fail-load', failedLoad);
    main.off('render-process-gone', failed);
    main.off('unresponsive', failed);
    if (attached && !window.isDestroyed()) content.removeChildView(view);
    if (player && !player.isDestroyed()) player.close();
    restoreThrottling();
    view = player = frame = undefined;
    if (!window.isDestroyed() && !main.isDestroyed() && window.isFocused()) main.focus();
    log('opening-closed', { reason });
  }
  function failed() { dismiss('failed'); }
  function failedLoad(_event, _code, _text, _url, isMainFrame) {
    if (isMainFrame) failed();
  }
  // Only the initial connection page and its single hop to the library
  // belong to this launch. A reload or maintenance handoff retires the view.
  function navigating(_event, details, inPlace, isMainFrame) {
    let url = details;
    if (typeof details === 'object') ({ url, isSameDocument: inPlace, isMainFrame } = details);
    if (!isMainFrame || inPlace || !origin) return;
    const next = URL.parse(url);
    if (!next) return dismiss('navigation');
    if (next.origin !== origin || (frame ? frame.path !== '/desktop02-connect' || next.pathname !== '/rph-0.2'
      : !['/desktop02-connect', '/rph-0.2'].includes(next.pathname))) return dismiss('navigation');
    if (frame) frame = null;
  }
  function committed(_event, url, status) {
    if (!origin) return;
    const target = new URL(url);
    if (target.origin !== origin || status !== 200 || !['/desktop02-connect', '/rph-0.2'].includes(target.pathname)) return failed();
    frame = { source: main.mainFrame, path: target.pathname };
    // An opaque film can suspend the library's animation frames. The film
    // itself waits for the library to finish painting before it can leave.
    if (frame.path === '/rph-0.2' && main.getBackgroundThrottling()) {
      main.setBackgroundThrottling(false);
      resumeThrottling = true;
    }
  }
  function unlock() {
    if (!loaded || !ready || closed) return;
    if (ended) return dismiss('ended');
    void player.executeJavaScript(
      "{const skip=document.getElementById('opening-skip');skip.disabled=false;skip.hidden=false;}"
    ).catch(failed);
  }
  function report(event, state) {
    if (!frame || event.sender !== main || !event.senderFrame || event.senderFrame !== frame.source ||
        main.mainFrame !== frame.source || frame.source.detached) return;
    const source = new URL(frame.source.url);
    if (source.origin !== origin || source.pathname !== frame.path) return;
    if (state === 'failed') return failed();
    if (state !== 'ready' || frame.path !== '/rph-0.2' || ready) return;
    ready = true;
    restoreThrottling();
    log('opening-library-ready');
    unlock();
  }
  function playFilm() {
    const film = document.getElementById('opening-film');
    const skip = document.getElementById('opening-skip');
    return new Promise(resolve => {
      for (const event of ['error', 'abort', 'stalled']) film.addEventListener(event, () => resolve('failed'), { once: true });
      film.addEventListener('ended', () => resolve('ended'), { once: true });
      skip.addEventListener('click', event => {
        if (!event.isTrusted || skip.disabled || skip.hidden) return;
        event.preventDefault();
        event.stopPropagation();
        resolve('skip');
      });
      film.src = './film.mp4';
      film.playbackRate = 1;
      film.play().catch(() => resolve('rejected'));
    });
  }
  try {
    view = new WebContentsView({ webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false,
      partition: 'rph-opening', webviewTag: false, devTools: false } });
    player = view.webContents;
    const film = new URL('./film.mp4', page).href;
    player.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    player.session.setPermissionCheckHandler(() => false);
    player.session.webRequest.onBeforeRequest((request, callback) => callback({ cancel: !(
      (request.resourceType === 'mainFrame' && request.url === page) ||
      (request.resourceType === 'media' && request.url === film)) }));
    player.setWindowOpenHandler(() => ({ action: 'deny' }));
    player.on('will-navigate', prevent);
    player.on('will-frame-navigate', prevent);
    player.once('render-process-gone', failed);
    player.once('destroyed', failed);
    player.once('unresponsive', failed);
    main.on('before-input-event', blockPlayInput);
    main.on('did-start-navigation', navigating);
    main.on('did-navigate', committed);
    main.on('did-fail-load', failedLoad);
    main.on('render-process-gone', failed);
    main.on('unresponsive', failed);
    window.on('closed', failed);
    // The Windows menu can resize the content without resizing the window.
    content.on('bounds-changed', resize);
    window.on('focus', focusPlayer);
    ipcMain.on('rph:startup-state', report);
    resize();
    content.addChildView(view);
    attached = true;
    focusPlayer();
    log('opening-attached');
    void player.loadURL(page).then(() => {
      if (closed) return;
      loaded = true;
      const completion = player.executeJavaScript('(' + playFilm.toString() + ')()');
      unlock();
      return completion.then(result => {
        if (closed) return;
        if (result !== 'ended' || ready) return dismiss(result);
        ended = true;
        log('opening-waiting-for-library');
        return player.executeJavaScript(
          "{const wait=document.getElementById('opening-wait');if(wait)wait.hidden=false;}"
        );
      });
    }).catch(failed);
    return { bind: value => { origin = value; }, dismiss };
  } catch { failed(); }
}
