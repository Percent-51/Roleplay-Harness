// Both functions are also embedded verbatim in portable main/runner. Keep their dependencies explicit.
export function createCandidateWorker({ channel, current, interactive }) {
  if (!interactive || !channel.connected) return { options: {}, retire() {} };
  const sessions = new Map();
  const stale = () => Object.assign(Error('WORKSHOP_TRIAL_STALE'), { code: 'WORKSHOP_TRIAL_STALE' });
  const send = (packet, failed) => {
    try {
      if (!channel.connected) return failed?.();
      channel.send(packet, error => { if (error) failed?.(); });
    } catch { failed?.(); }
  };
  const live = row => sessions.get(row.sessionId) === row && current() === row.app && channel.connected;
  function authorizeCandidateTrial(offer, { signal }) {
    const row = sessions.get(offer.sessionId);
    if (!row || !live(row) || !row.running || row.stopping || row.challenged ||
        signal.aborted || row.executionId !== offer.executionId) throw stale();
    row.challenged = true;
    return new Promise(resolve => {
      const finish = accepted => {
        if (row.prompt !== finish) return;
        row.prompt = undefined;
        signal.removeEventListener('abort', abort);
        send({ type: 'desktop02-candidate-revoke', id: row.id });
        // No decision object is accepted from an IPC caller.
        resolve(accepted && live(row) && !row.stopping && !signal.aborted
          ? { action: 'run-unapproved-at-trial', executionId: row.executionId } : null);
      };
      const abort = () => finish(false);
      row.prompt = finish;
      signal.addEventListener('abort', abort, { once: true });
      send({ type: 'desktop02-candidate-offer', id: row.id, offer }, abort);
    });
  }
  function stop(row) {
    if (!row.running) {
      sessions.delete(row.sessionId);
      return { status: 'unapproved', executionId: row.executionId, phase: 'cancelled', registered: false };
    }
    // stop must reach the original abort controller without queuing behind run.
    if (!row.stopping) {
      row.stopping = true;
      row.stop = row.port.stop({ sessionId: row.sessionId, executionId: row.executionId });
      // A real stop aborts the signal; don't turn it into an earlier approval rejection.
      void row.stop.catch(() => row.prompt?.(false));
    }
    return row.stop;
  }
  function retire(epoch) {
    for (const row of sessions.values()) {
      if (epoch !== undefined && row.epoch !== epoch) continue;
      sessions.delete(row.sessionId);
      if (row.running) {
        void stop(row).catch(() => {});
        row.prompt?.(false);
      }
    }
  }
  async function request({ id, epoch, origin, method, input }) {
    const app = current();
    if (!app || app.origin !== origin || !channel.connected) throw stale();
    const port = app.mounted.host.candidateTrials;
    const { sessionId, executionId } = input;
    const previous = sessions.get(sessionId);
    if (method === 'read') return port.read(input);
    if (method === 'preview') {
      if (previous?.running) throw Object.assign(Error('WORKSHOP_TRIAL_CONFLICT'), { code: 'WORKSHOP_TRIAL_CONFLICT' });
      const row = { app, port, epoch, sessionId };
      sessions.set(sessionId, row);
      try {
        const preview = await port.preview(input);
        if (!live(row)) throw stale();
        if (preview.available && preview.executionId) row.executionId = preview.executionId;
        return preview;
      } finally { if (!row.executionId && sessions.get(sessionId) === row) sessions.delete(sessionId); }
    }
    if (!previous || !live(previous) || previous.epoch !== epoch || !executionId || previous.executionId !== executionId) throw stale();
    if (method === 'discard' || method === 'stop') return stop(previous);
    if (method !== 'requestRun' || previous.running) throw stale();
    previous.running = true;
    previous.id = id;
    try { return await port.run({ sessionId, executionId }); }
    finally {
      previous.prompt?.(false);
      if (sessions.get(sessionId) === previous) sessions.delete(sessionId);
    }
  }
  function receive(message) {
    if (message?.type === 'desktop02-candidate-retire') return retire(message.epoch);
    if (message?.type === 'desktop02-candidate-decision') {
      const row = sessions.get(message.sessionId);
      if (row && !row.stopping && row.id === message.id && row.epoch === message.epoch && row.executionId === message.executionId)
        row.prompt?.(message.choice === 'run');
      return;
    }
    if (message?.type !== 'desktop02-candidate-request') return;
    const respond = result => send({ type: 'desktop02-candidate-result', id: message.id, result }, () => {
      // Never retry a call on IPC failure. A smaller error may still reach the original caller.
      const executionId = message.input?.executionId ?? result.value?.executionId;
      send({ type: 'desktop02-candidate-result', id: message.id, result: { ok: false,
        error: { code: 'WORKSHOP_TRIAL_RECORD_UNAVAILABLE', ...(executionId && { executionId }) } } });
    });
    void request(message).then(value => respond({ ok: true, value }), error => {
      const code = /^[A-Z][A-Z0-9_]+$/.test(error?.code ?? '') ? error.code : 'WORKSHOP_TRIAL_RECORD_UNAVAILABLE';
      const executionId = message.input?.executionId;
      respond({ ok: false, error: { code, ...(executionId && { executionId }) } });
    });
  }
  channel.on('message', receive);
  channel.once('disconnect', () => { channel.removeListener('message', receive); retire(); });
  return { options: { authorizeCandidateTrial }, retire };
}

// The primary renderer may request a trial, never decide it. A private file document
// gets only the offer that's currently waiting on the corresponding Node call.
export function attachCandidateMain({ window, child, ipcMain, BrowserWindow, page, current, available, confirmation }) {
  const pending = new Map();
  const primary = window.webContents;
  let sequence = 0, epoch = 0, prompt, used = false, offline = false, navigating = false;
  const failure = (code, executionId) => ({ ok: false, error: { code, ...(executionId && { executionId }) } });
  const lost = row => failure(row.executionId ? 'WORKSHOP_TRIAL_UNRESOLVED' : 'WORKSHOP_TRIAL_STALE', row.executionId);
  const connected = () => child.connected && !offline;
  function ownsDocument(row) {
    try { return !navigating && connected() && row.epoch === epoch && row.page === page() && current(row.page); }
    catch { return false; }
  }
  const live = row => ownsDocument(row) && available();
  function send(packet, failed) {
    try {
      if (!connected()) return failed?.();
      child.send(packet, error => { if (error) failed?.(); });
    } catch { failed?.(); }
  }
  function finish(row, result) {
    if (!pending.delete(row.id)) return;
    if (prompt?.row === row) dismiss(prompt);
    row.resolve(result);
  }
  function deliveryFailed(row) {
    // The pipe can fail while connected still reports true. Revoke the document
    // before dropping receipts; never replay a request or an acceptance.
    if (pending.get(row.id) === row) invalidate();
  }
  function dismiss(dialog) {
    if (prompt !== dialog) return;
    prompt = undefined;
    dialog.unlock(false);
    if (dialog.win && !dialog.win.isDestroyed()) dialog.win.destroy();
  }
  function decide(row, choice) {
    if (choice === 'run') row.signed = true;
    if (prompt?.row === row) dismiss(prompt);
    const { id, epoch, sessionId, executionId } = row;
    send({ type: 'desktop02-candidate-decision', id, epoch, sessionId, executionId, choice }, () => deliveryFailed(row));
  }
  function matches(dialog, event) {
    if (!dialog || dialog !== prompt || !live(dialog.row) || dialog.row.cancelled || dialog.win.isDestroyed()) return false;
    const contents = dialog.win.webContents;
    return event.sender === contents && event.senderFrame === contents.mainFrame && event.senderFrame?.url === dialog.url;
  }
  async function readOffer(event) {
    const dialog = prompt;
    if (!matches(dialog, event) || !await dialog.loaded || !matches(dialog, event) || event.senderFrame !== dialog.frame)
      throw Error('WORKSHOP_TRIAL_STALE');
    dialog.read = true;
    return dialog.offer;
  }
  function clicked(event, choice) {
    const dialog = prompt;
    if (!matches(dialog, event)) return;
    if (choice === 'cancel') return decide(dialog.row, 'cancel');
    if (choice === 'run' && dialog.read && event.senderFrame === dialog.frame && dialog.win.isVisible() && dialog.win.isFocused())
      decide(dialog.row, 'run');
  }
  async function show(row, offer) {
    if (!live(row) || row.cancelled || prompt || row.method !== 'requestRun' ||
        offer?.sessionId !== row.sessionId || offer.executionId !== row.executionId || !offer.available)
      return decide(row, 'cancel');
    const dialog = { row, offer };
    dialog.loaded = new Promise(resolve => { dialog.unlock = resolve; });
    prompt = dialog;
    const cancel = () => { if (prompt === dialog) decide(row, 'cancel'); };
    try {
      const { preload, url, partition } = confirmation();
      dialog.url = url;
      const win = dialog.win = new BrowserWindow({ parent: window, modal: true, show: false,
        webPreferences: { preload, partition, sandbox: true, contextIsolation: true, nodeIntegration: false } });
      const contents = win.webContents;
      contents.setWindowOpenHandler(() => ({ action: 'deny' }));
      contents.session.setPermissionRequestHandler((_web, _permission, done) => done(false));
      contents.session.setPermissionCheckHandler(() => false);
      let opened = false;
      contents.session.webRequest.onBeforeRequest((details, done) => {
        const allow = !opened && details.resourceType === 'mainFrame' && details.url === url;
        if (allow) opened = true;
        done({ cancel: !allow });
      });
      for (const name of ['will-navigate', 'will-redirect', 'will-attach-webview'])
        contents.on(name, event => { event.preventDefault(); cancel(); });
      contents.once('did-navigate', () => contents.on('did-start-navigation', cancel));
      contents.once('render-process-gone', cancel);
      contents.once('destroyed', cancel);
      win.once('closed', cancel);
      await win.loadURL(url);
      if (prompt !== dialog) return;
      if (!live(row) || win.isDestroyed() || contents.mainFrame.url !== url) return cancel();
      dialog.frame = contents.mainFrame;
      dialog.unlock(true);
      win.show();
    } catch { cancel(); }
  }
  function receive(message) {
    const row = pending.get(message?.id);
    if (!row) return;
    if (message.type === 'desktop02-candidate-offer') void show(row, message.offer);
    if (message.type === 'desktop02-candidate-revoke' && prompt?.row === row) dismiss(prompt);
    if (message.type === 'desktop02-candidate-result') finish(row, ownsDocument(row) ? message.result : lost(row));
  }
  function request(event, method, input) {
    const doc = page();
    if (!doc || !live({ page: doc, epoch }) || event.sender !== primary || event.senderFrame !== doc.frame)
      return failure('WORKSHOP_TRIAL_STALE');
    if (!['preview', 'requestRun', 'stop', 'read', 'discard'].includes(method) ||
        typeof input?.sessionId !== 'string' || !input.sessionId || Array.isArray(input)) return failure('WORKSHOP_TRIAL_INPUT');
    const { sessionId, executionId } = input;
    if (method !== 'preview' && method !== 'read' && (typeof executionId !== 'string' || !executionId || Object.keys(input).length !== 2))
      return failure('WORKSHOP_TRIAL_INPUT');
    if (method === 'stop' || method === 'discard') {
      for (const row of pending.values()) if (row.method === 'requestRun' && row.executionId === executionId && row.sessionId === sessionId) {
        row.cancelled = true;
        if (prompt?.row === row) dismiss(prompt);
      }
    }
    used = true;
    return new Promise(resolve => {
      const id = ++sequence, row = { id, epoch, page: doc, sessionId, executionId, method, resolve };
      pending.set(id, row);
      send({ type: 'desktop02-candidate-request', id, epoch, origin: doc.origin, method, input }, () => deliveryFailed(row));
    });
  }
  function cancelConfirmation() {
    // A draft veto keeps this document alive. Reject even offers still in transit.
    for (const row of pending.values()) if (row.method === 'requestRun' && !row.signed) row.cancelled = true;
    if (prompt) decide(prompt.row, 'cancel');
  }
  function invalidate() {
    const previous = epoch++;
    if (used) send({ type: 'desktop02-candidate-retire', epoch: previous });
    used = false;
    if (prompt) dismiss(prompt);
    for (const row of pending.values()) finish(row, lost(row));
  }
  function dispose() {
    if (offline) return;
    invalidate();
    offline = true;
    ipcMain.removeHandler('rph-candidate:request');
    ipcMain.removeHandler('rph-candidate:offer');
    ipcMain.removeListener('rph-candidate:click', clicked);
    child.removeListener('message', receive);
  }
  ipcMain.handle('rph-candidate:request', request);
  ipcMain.handle('rph-candidate:offer', readOffer);
  ipcMain.on('rph-candidate:click', clicked);
  child.on('message', receive);
  child.once('disconnect', dispose);
  child.once('exit', dispose);
  primary.once('destroyed', dispose);
  const suspend = () => { navigating = true; invalidate(); };
  primary.on('render-process-gone', suspend);
  primary.on('did-start-navigation', (_event, details, sameDocument, mainFrame) => {
    if (typeof details === 'object' ? details.isMainFrame && !details.isSameDocument : mainFrame && !sameDocument) suspend();
  });
  primary.on('did-navigate', () => { invalidate(); navigating = false; });
  return { cancelConfirmation, invalidate, dispose };
}
