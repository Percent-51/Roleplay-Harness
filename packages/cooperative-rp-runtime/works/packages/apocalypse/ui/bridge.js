// 单一宿主存档：不在页面内建立第二份业务存储。
export function createBridge({ onFrame, onStatus }) {
  if (location.pathname.includes('/stage/')) return stageBridge(onFrame, onStatus);
  let frame = null;
  let capabilities = {};
  let sequence = 0;
  let queue = Promise.resolve();
  let pendingSave = null;
  let pendingAssist = null;
  let pendingRebirth = null;
  const requestId = () => `apocalypse-${Date.now()}-${++sequence}`;
  const post = (type, payload = {}) => parent.postMessage({ type, payload }, '*');
  const revision = () => frame?.uiRevision ?? frame?.binding?.uiRevision;
  const samePatch = patch => Object.entries(patch).every(([key, value]) => JSON.stringify(frame?.uiState?.[key]) === JSON.stringify(value));

  function settleSave(ok, error) {
    const request = pendingSave;
    if (!request) return;
    pendingSave = null;
    clearTimeout(request.timer);
    if (ok) { onStatus('已保存到当前存档'); request.resolve(frame); }
    else { onStatus(error.message, true); request.reject(error); }
  }

  function acceptFrame(next, caps) {
    if (!next) return;
    const previous = frame;
    frame = next;
    capabilities = caps ?? next.hostCapabilities ?? capabilities;
    const bindingChanged = previous && ['workId', 'sessionId', 'openingId', 'branchId', 'mountId'].some(key => previous.binding?.[key] !== next.binding?.[key]);
    if (pendingSave && bindingChanged) settleSave(false, new Error('存档绑定已改变，请在当前存档重新保存'));
    onFrame(next, capabilities, bindingChanged);
    if (pendingSave && Number(revision()) > Number(pendingSave.expectedRevision) && samePatch(pendingSave.patch)) settleSave(true);
    if (pendingRebirth && next.cycle > pendingRebirth.cycle) {
      clearTimeout(pendingRebirth.timer);
      pendingRebirth.resolve(next);
      pendingRebirth = null;
    }
  }

  window.addEventListener('message', event => {
    if (event.source !== parent || !event.data) return;
    const message = event.data;
    const result = message.payload ?? message;
    if (message.type === 'rph:theme-mode' && (message.themeMode === 'dark' || message.themeMode === 'light')) {
      document.documentElement.dataset.hostTheme = message.themeMode;
      document.documentElement.dataset.rphThemeMode = message.themeMode;
      if (frame) onFrame(frame, capabilities, false);
      return;
    }
    if (message.type === 'lw:frame') {
      if (message.hostTheme === 'dark' || message.hostTheme === 'light') {
        document.documentElement.dataset.hostTheme = message.hostTheme;
        document.documentElement.dataset.rphThemeMode = message.hostTheme;
      }
      acceptFrame(message.frame ?? result.frame, message.hostCapabilities);
    }
    if (message.type === 'lw:saveUiStateResult' && result.requestId === pendingSave?.id) {
      if (result.ok === false || result.error) settleSave(false, Object.assign(new Error(result.error?.message || '保存未成功，请保留输入后重新保存'), { code: result.error?.code }));
      else {
        const next = result.frame ?? result.uiFrame;
        if (next) { acceptFrame(next); settleSave(true); }
        else if (result.uiRevision != null) {
          acceptFrame({ ...frame, uiRevision:result.uiRevision, uiState:{ ...frame.uiState,...pendingSave.patch }, binding:{ ...frame.binding,uiRevision:result.uiRevision } });
        }
      }
    }
    if (message.type === 'lw:llmAssistResult' && result.requestId === pendingAssist?.id) {
      const request = pendingAssist;
      pendingAssist = null;
      clearTimeout(request.timer);
      if (result.ok === false || result.error) request.reject(Object.assign(new Error(result.error?.message || '辅助模型未返回复盘，请直接手写'), { code: result.error?.code }));
      else request.resolve(result.text ?? result.result?.text ?? '');
    }
    if (message.type === 'lw:rebirthResult') {
      if ((result.ok === false || result.error) && pendingRebirth) {
        clearTimeout(pendingRebirth.timer);
        pendingRebirth.reject(new Error(result.error?.message || '未能重开，请在桌面端重开'));
        pendingRebirth = null;
      }
      else acceptFrame(result.frame ?? result.uiFrame);
    }
  });

  function save(makePatch, makeReport) {
    const run = async () => {
      if (!frame || revision() == null) throw new Error('当前宿主尚未提供存档版本，请等待连接后保存');
      const patch = typeof makePatch === 'function' ? makePatch(frame.uiState, frame) : makePatch;
      const pendingReport = typeof makeReport === 'function' ? makeReport({ ...frame.uiState, ...patch }, frame) : makeReport;
      const id = requestId();
      onStatus('正在保存…');
      return new Promise((resolve, reject) => {
        // 旧宿主可能不回执；只报未确认，不重试、不声称落盘。
        const timer = setTimeout(() => settleSave(false, new Error('宿主尚未确认保存；输入已保留，请确认存档连接后重新保存')), 12000);
        pendingSave = { id, patch, expectedRevision: revision(), resolve, reject, timer };
        post('lw:saveUiState', { requestId: id, expectedUiRevision: revision(), patch, ...(pendingReport !== undefined ? { pendingReport } : {}) });
      });
    };
    const result = queue.then(run);
    queue = result.catch(() => {});
    return result;
  }

  function assist(messages) {
    if (pendingAssist) return Promise.reject(new Error('已有复盘正在草拟，请先取消或等待完成'));
    const id = requestId();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (pendingAssist?.id !== id) return;
        pendingAssist = null;
        post('lw:llmCancel', { requestId: id });
        reject(new Error('辅助模型尚未返回，可直接手写复盘'));
      }, 65000);
      pendingAssist = { id, resolve, reject, timer };
      post('lw:llmAssist', { requestId: id, messages, maxTokens: 600, temperature: 0.4 });
    });
  }

  function cancelAssist() {
    if (!pendingAssist) return;
    const request = pendingAssist;
    pendingAssist = null;
    clearTimeout(request.timer);
    post('lw:llmCancel', { requestId: request.id });
    request.reject(new Error('已取消草拟，可直接手写复盘'));
  }

  post('lw:ready');
  function rebirth() {
    return new Promise((resolve, reject) => {
      const id = requestId();
      const timer = setTimeout(() => {
        pendingRebirth = null;
        reject(new Error('本世档案已保存；当前宿主未确认轮回，请在桌面端重开'));
      }, 12000);
      pendingRebirth = { id, cycle:frame.cycle, resolve, reject, timer };
      post('lw:rebirth', { requestId:id });
    });
  }
  return { save, assist, cancelAssist, rebirth, capabilities: () => capabilities };
}

// The arrays below are a view cache for this mount only. The world database
// keeps preferences, not a serialized copy of that cache.
function stageBridge(onFrame, onStatus) {
  let stage, frame, caps = {}, ready = false, sequence = Promise.resolve();
  const tables = ['notes', 'links', 'pins', 'loopArchive'];
  const key = row => String(row.id ?? row.cycle);
  const values = {};
  const error = e => onStatus(e.message, true);
  function present(view) {
    const carriedClueIds = values.notes.filter(n => n.starred && n.carried).map(n => n.id);
    frame = { ...view, uiState: { ...view.uiState, ...values, carriedClueIds } };
    onFrame(frame, caps, false);
  }
  function changesFor(table, next) {
    const old = new Map(values[table].map(row => [key(row), row]));
    const changes = [];
    for (const value of next) {
      const id = key(value);
      if (JSON.stringify(old.get(id)) !== JSON.stringify(value)) changes.push({ collection: table, id, op: 'put', value });
      old.delete(id);
    }
    for (const id of old.keys()) changes.push({ collection: table, id, op: 'delete' });
    return changes;
  }
  async function receive(view, grants) {
    caps = grants;
    if (!ready) {
      await Promise.all(tables.map(async table => { values[table] = (await stage.rows(table)).map(r => r.value); }));
      values.loopArchive.sort((a,b) => a.cycle - b.cycle);
      const legacy = view.uiState;
      const changes = [];
      const clear = {};
      for (const table of tables) {
        if (!legacy[table]?.length) continue;
        const existing = new Set(values[table].map(key));
        for (const row of legacy[table]) {
          if (existing.has(key(row))) continue;
          const value = table === 'notes' ? { ...row, carried: legacy.carriedClueIds.includes(row.id) } : row;
          changes.push({ collection: table, id: key(row), op: 'put', value });
          values[table].push(value);
        }
        clear[table] = [];
      }
      if (legacy.carriedClueIds.length) clear.carriedClueIds = [];
      for (let i = 0; i < changes.length; i += 64) {
        const result = await stage.commit(changes.slice(i, i + 64));
        view.uiRevision = result.uiRevision;
      }
      if (Object.keys(clear).length) view = (await stage.action('saveUiState', { expectedUiRevision: view.uiRevision, patch: clear })).frame;
      ready = true;
    }
    present(view);
  }
  import('./.host/sdk-v2.mjs').then(({ connectPanel }) => {
    stage = connectPanel({ receive, onError: error });
  }).catch(error);
  function save(makePatch) {
    const run = async () => {
      if (!ready) throw new Error('档案尚未连接');
      const patch = typeof makePatch === 'function' ? makePatch(frame.uiState, frame) : { ...makePatch };
      const next = {};
      const changes = [];
      if (patch.notes) {
        const selected = patch.carriedClueIds ?? frame.uiState.carriedClueIds;
        patch.notes = patch.notes.map(n => ({ ...n, carried: n.starred && selected.includes(n.id) }));
      }
      delete patch.carriedClueIds;
      for (const table of tables) {
        if (!patch[table]) continue;
        changes.push(...changesFor(table, patch[table]));
        next[table] = patch[table];
        delete patch[table];
      }
      onStatus('正在归档…');
      if (changes.length) {
        const result = await stage.commit(changes);
        Object.assign(values, next);
        present({ ...frame, uiRevision: result.uiRevision });
      }
      if (Object.keys(patch).length) present((await stage.action('saveUiState', { expectedUiRevision: frame.uiRevision, patch })).frame);
      onStatus('已保存到当前存档');
      return frame;
    };
    const result = sequence.then(run);
    sequence = result.catch(() => {});
    return result;
  }
  let assistId;
  return { save, capabilities: () => caps, image: id => stage.image(id),
    async assist(messages) {
      const requestId = assistId = crypto.randomUUID();
      const result = await stage.action('llmAssist', { requestId, messages, maxTokens: 600 });
      if (assistId !== requestId) throw new Error('已取消草拟');
      assistId = null;
      return result.text;
    },
    cancelAssist() {
      if (assistId) stage.action('llmCancel', { requestId: assistId }).catch(error);
      assistId = null;
    },
    rebirth: () => stage.action('rebirth', {}).then(result => ({ cycle:result.cycle })),
  };
}
