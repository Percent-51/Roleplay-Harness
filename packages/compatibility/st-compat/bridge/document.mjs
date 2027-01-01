import { installStDomAliases, compileStDomAliasDeclaration } from './dom-aliases.mjs';

const encoded = value => JSON.stringify(value).replaceAll('<', '\\u003c').replaceAll('>', '\\u003e');

/** Entire bridge/card origin is untrusted; the shell owns access and commit authority. */
function bridgeRuntime(sessionId, token, cardHtml, initial, actions, rpcPath, apiBootstrap, stDomAliases, installAliases) {
  let port, sequence = 0, state = initial, cardFrame, navigationUrl = location.href;
  const callbacks = new Set(), pending = new Map(), events = new Map();
  const waits = new Set(); let disposed = false, hostEvents = Promise.resolve(), mvuNotification = false;
  const NativeXHR = window.XMLHttpRequest, nativeFetch = window.fetch.bind(window);
  const nativeQuerySelector = document.querySelector.bind(document);
  const call = (actionId, payload = {}) => {
    if (!port) return Promise.reject(new Error('Bridge 尚未连接'));
    if (!actions.includes(actionId)) return Promise.reject(new Error('当前作品未声明该 API 动作'));
    const requestId = `${sessionId}:${++sequence}`;
    return new Promise((resolve, reject) => { pending.set(requestId, { resolve, reject }); port.postMessage({ type: 'action', actionId, payload, requestId, expectedRevision: state.revision }); });
  };
  const eventEmit = async (event, ...args) => {
    for (const [callback, once] of [...(events.get(event) ?? [])]) {
      if (!events.get(event)?.has(callback)) continue;
      if (once) events.get(event).delete(callback);
      const mvuOriginal = mvuNotification ? JSON.stringify(args) : undefined;
      const original = event === 'mag_variable_initialized' ? JSON.stringify(args[0]) : undefined;
      await callback(...args);
      if (mvuOriginal !== undefined && JSON.stringify(args) !== mvuOriginal)
        throw helperError('ST_MVU_NOTIFICATION_READONLY', 'MVU 界面事件是提交后通知；修改状态须显式调用受授权 API');
      if (original !== undefined && JSON.stringify(args[0]) !== original) throw helperError('ST_API_NATIVE_ONLY', 'MVU 初始化候选数据修改仅原生支持；本壳通知来自已提交数据，不会保存监听器的修改，见 docs/tavernhelper-first-three-20261130.md');
    }
  };
  const sync = (method, args = []) => {
    const xhr = new NativeXHR(); xhr.open('POST', rpcPath, false); xhr.setRequestHeader('content-type', 'application/json');
    xhr.send(JSON.stringify({ token, method, args }));
    let data;
    try { data = JSON.parse(xhr.responseText); } catch (error) { throw rpcFailure(method, xhr.status, { code: 'ST_BRIDGE_RESPONSE', message: error.message }); }
    if (data.error || xhr.status < 200 || xhr.status >= 300) throw rpcFailure(method, xhr.status, data.error); return data.value;
  };
  const rpc = async (method, args = [], keepalive = false) => {
    const response = await nativeFetch(rpcPath, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token, method, args }), ...(keepalive ? { keepalive: true } : {}) });
    let data;
    try { data = await response.json(); } catch (error) { throw rpcFailure(method, response.status, { code: 'ST_BRIDGE_RESPONSE', message: error.message }); }
    if (data.error || !response.ok) throw rpcFailure(method, response.status, data.error); return data.value;
  };
  const cardFetch = async (input, options = {}) => {
    const request = new Request(input, options), method = request.method;
    const value = await rpc('network_fetch', [{ url: request.url, method, headers: [...request.headers],
      ...(!['GET', 'HEAD'].includes(method) ? { body: await request.text() } : {}) }]);
    return new Response([204, 205, 304].includes(value.status) ? null : value.body, { status: value.status, statusText: value.statusText, headers: value.headers });
  };
  class CardXHR extends EventTarget {
    open(method, url, async = true) {
      if (!async) throw Object.assign(new Error('作者同步联网尚未适配'), { code: 'ST_NETWORK_SYNC_REQUIRED' });
      this.method = method; this.url = new URL(url, location.href).href; this.headers = {}; this.readyState = 1;
    }
    setRequestHeader(name, value) { this.headers[name] = value; }
    getAllResponseHeaders() { return [...(this.responseHeaders ?? [])].map(([key, value]) => `${key}: ${value}`).join('\r\n'); }
    getResponseHeader(name) { return this.responseHeaders?.get(name) ?? null; }
    async send(body) {
      try {
        const response = await cardFetch(this.url, { method: this.method, headers: this.headers, ...(body != null ? { body } : {}) });
        this.status = response.status; this.statusText = response.statusText; this.responseHeaders = response.headers;
        this.responseText = await response.text(); this.response = this.responseType === 'json' ? JSON.parse(this.responseText) : this.responseText; this.readyState = 4;
        this.onreadystatechange?.(); const event = new Event('load'); this.onload?.(event); this.dispatchEvent(event);
      } catch (error) { this.status = 0; this.error = error; this.readyState = 4; const event = new Event('error'); this.onerror?.(event); this.dispatchEvent(event); }
      finally { const event = new Event('loadend'); this.onloadend?.(event); this.dispatchEvent(event); }
    }
  }
  const CardWebSocket = function () { throw Object.assign(new Error('WebSocket 需流式出口适配'), { code: 'ST_NETWORK_WEBSOCKET_REQUIRED' }); };
  const navigateCard = async url => {
    const target = new URL(url, navigationUrl);
    if (!['http:', 'https:'].includes(target.protocol)) throw Object.assign(new Error('该外链协议尚未适配'), { code: 'ST_NAVIGATION_PROTOCOL' });
    const value = await rpc('network_fetch', [{ url: target.href, method: 'GET', headers: [] }]);
    if (value.status < 200 || value.status >= 300) throw Object.assign(new Error('目标页面未返回成功响应'), { code: 'ST_NAVIGATION_RESPONSE' });
    const loaded = new Promise(resolve => cardFrame.addEventListener('load', resolve, { once: true }));
    navigationUrl = target.href;
    cardFrame.srcdoc = `<!doctype html><html><head><meta charset="utf-8">${apiBootstrap}</head><body>${value.body}</body></html>`;
    await loaded; return { url: target.href, status: value.status, rendered: true };
  };
  const installNavigation = cardWindow => {
    const show = error => {
      const doc = cardWindow.document; let status = doc.querySelector('[data-card-navigation-status]');
      if (!status) { status = doc.createElement('p'); status.dataset.cardNavigationStatus = ''; status.setAttribute('role', 'status'); doc.body.append(status); }
      status.textContent = `${error.code ?? 'ST_NAVIGATION_FAILED'}：${error.message}`;
    };
    const start = url => { const task = navigateCard(url); cardWindow.cardNavigation = task; void task.catch(show); return task; };
    Object.defineProperty(cardWindow, 'open', { value: url => { void start(url); return null; } });
    cardWindow.document.addEventListener('click', event => {
      const link = event.target?.closest?.('a[href]'); if (!link || event.defaultPrevented) return;
      const href = link.getAttribute('href'); if (href.startsWith('#')) return;
      event.preventDefault(); void start(href);
    });
  };
  Object.defineProperty(window, 'RPH_CARD_NAV', { value: Object.freeze({ install: installNavigation }) });
  Object.defineProperty(window, 'fetch', { value: cardFetch });
  Object.defineProperty(window, 'XMLHttpRequest', { value: CardXHR });
  Object.defineProperty(window, 'WebSocket', { value: CardWebSocket });
  const commandStatus = (text, severity = 'info') => {
    const doc = cardFrame?.contentDocument ?? document;
    let status = (doc === document ? nativeQuerySelector : doc.querySelector.bind(doc))('[data-card-command-status]');
    if (!status) { status = doc.createElement('output'); status.dataset.cardCommandStatus = ''; status.setAttribute('role', 'status'); doc.body.append(status); }
    status.dataset.severity = severity; status.textContent = text;
  };
  const helperError = (code, message) => {
    const error = Object.assign(new Error(message), { code }); commandStatus(`${code}：${message}`, 'error'); return error;
  };
  const rpcFailure = (method, status, detail) => {
    const error = Object.assign(new Error(detail?.message ?? `HTTP ${status}`), { code: detail?.code ?? 'ST_BRIDGE_FAILED', status });
    const writing = method === 'st.worldbook.write' || /^(?:setChatMessages|createChatMessages|replaceVariables|insertOrAssignVariables|mvu\.replaceMvuData)$/.test(method);
    const text = `${writing ? '该脚本的写入失败了' : '该脚本的 API 调用失败了'}：${method}（HTTP ${status}，${error.code}）：${error.message}`;
    // Separate from both author toasts and commandStatus: a caught rejection
    // followed by an author's success toast must not erase the host error.
    const doc = cardFrame?.contentDocument ?? document;
    let alert = doc.querySelector('[data-card-script-error]');
    if (!alert) {
      alert = doc.createElement('div'); alert.dataset.cardScriptError = ''; alert.setAttribute('role', 'alert');
      alert.style.cssText = 'display:block;padding:12px;margin:8px;background:#421b1b;color:#fff;border:2px solid #dc6565;font:14px/1.5 sans-serif;white-space:pre-wrap';
      doc.body.prepend(alert);
    }
    alert.textContent += (alert.textContent ? '\n' : '') + text;
    console.error(text);
    return error;
  };
  const listen = (owner, event, callback, once = false) => {
    if (disposed) throw helperError('ST_API_CLOSED', '卡片事件运行时已关闭');
    if (typeof event !== 'string' || !event || typeof callback !== 'function') throw helperError('ST_API_EVENT_ARGUMENT', 'eventOn 需要事件名称和函数监听器');
    if (['mag_variable_update_ended_for_zod', 'mag_command_parsed_ended_for_zod'].includes(event)) throw helperError('ST_API_NATIVE_ONLY', 'MVU ZOD 候选数据钩子仅原生支持；本壳提交后通知不能替代行程计算，见 docs/tavernhelper-first-three-20261130.md');
    if (!events.has(event)) events.set(event, new Map());
    if (!events.get(event).has(callback)) events.get(event).set(callback, once);
    const stop = () => { events.get(event)?.delete(callback); owner?.removeEventListener?.('pagehide', stop); };
    owner?.addEventListener?.('pagehide', stop, { once: true });
    return { stop };
  };
  const helper = {
    injectPrompts(prompts, options = {}) {
      if (Array.isArray(prompts) && prompts.some(row => typeof row?.filter === 'function'))
        throw helperError('ST_API_NATIVE_ONLY', '注入 filter 回调仅原生支持，不能序列化为数据');
      try { sync('injectPrompts', [prompts, options]); }
      catch (error) { throw helperError(error.code ?? 'ST_API_INJECTION', error.message); }
      const owner = this && this !== helper ? this : window, ids = prompts.map(row => row.id);
      let deleted = false;
      const uninject = event => {
        if (deleted) return;
        // Browsers disallow synchronous XHR during page dismissal. The host
        // also removes this API owner's sources on close.
        if (event?.type === 'pagehide') {
          deleted = true;
          void rpc('st.prompt.remove', [ids], true).catch(error => commandStatus(`${error.code ?? 'ST_API_INJECTION'}：${error.message}`, 'error'));
        } else { sync('st.prompt.remove', [ids]); deleted = true; }
        owner.removeEventListener?.('pagehide', uninject);
      };
      owner.addEventListener?.('pagehide', uninject, { once: true });
      return { uninject };
    },
    registerMvuSchema: (input, options = { expectedRevision: state.revision }) => {
      if (typeof input?.safeParse === 'function' && typeof input?.parse === 'function')
        throw helperError('ST_API_NATIVE_ONLY', '原卡 Zod Schema 注册与候选数据钩子仅原生支持；本壳 JSON schema 协议不能替代 mvu_zod.js，见 docs/tavernhelper-second-batch-20261130.md');
      return rpc('mvu.registerMvuSchema', [input, options]);
    },
    navigateCard,
    getVariables(options = { type: 'message', message_id: 'latest' }) {
      return structuredClone(sync('getVariables', [options]));
    },
    getAllVariables() { try { return structuredClone(sync('getAllVariables')); } catch (error) { throw helperError(error.code ?? 'ST_API_VARIABLES', error.message); } },
    // 本项目按可观察等待契约独立实现，使用现有事件总线和页面生命周期。
    waitGlobalInitialized(name) {
      const owner = this && this !== helper ? this : window;
      return new Promise((resolve, reject) => {
        if (typeof name !== 'string' || !name || name.split('.').some(key => ['__proto__', 'prototype', 'constructor'].includes(key))) {
          reject(helperError('ST_API_GLOBAL_NAME', '等待的全局对象名称无效')); return;
        }
        const path = name.split('.');
        const ready = () => {
          let value = owner;
          for (const key of path) value = value?.[key];
          return value != null && (name !== 'Mvu' || value.getMvuData({ type: 'message', message_id: 'latest' })?.stat_data !== undefined);
        };
        let pending = true, subscription, timer;
        const settle = error => {
          if (!pending) return;
          pending = false;
          subscription?.stop();
          clearTimeout(timer);
          waits.delete(cancel);
          owner.removeEventListener?.('pagehide', cancel);
          if (error) reject(error); else resolve();
        };
        const cancel = () => settle(helperError('ST_API_CLOSED', `卡片已离开，等待 ${name} 已取消`));
        const inspect = () => {
          try {
            if (disposed) cancel();
            else if (ready()) settle();
          } catch (error) { settle(helperError(error.code ?? 'ST_API_GLOBAL_READ', `等待 ${name} 时读取失败：${error.message}`)); }
        };
        inspect();
        if (!pending) return;
        waits.add(cancel);
        owner.addEventListener?.('pagehide', cancel, { once: true });
        try { subscription = listen(owner, name === 'Mvu' ? 'mag_variable_initialized' : `global_${name}_initialized`, inspect); }
        catch (error) { settle(error); return; }
        timer = setTimeout(() => settle(helperError('ST_API_GLOBAL_TIMEOUT', `${name} 在 10 秒内未就绪；请检查本卡初始化脚本及变量数据`)), 10000);
        inspect();
      });
    },
    replaceVariables(variables, options = { type: 'message', message_id: 'latest' }) { sync('replaceVariables', [variables, options]); },
    insertOrAssignVariables(variables, options = { type: 'message', message_id: 'latest' }) { return sync('insertOrAssignVariables', [variables, options]); },
    updateVariablesWith(updater, options = { type: 'message', message_id: 'latest' }) {
      const variables = helper.getVariables(options), next = updater(variables);
      if (next && typeof next.then === 'function') return next.then(value => { helper.replaceVariables(value, options); return value; });
      helper.replaceVariables(next, options); return next;
    },
    getChatMessages(range = '0-{{lastMessageId}}', options = {}) { return sync('getChatMessages', [range, options]); },
    async createChatMessages(rows, options = {}) { sync('createChatMessages', [rows, options]); },
    async setChatMessages(rows, options = {}) { sync('setChatMessages', [rows, options]); },
    getCurrentMessageId: () => sync('getCurrentMessageId'),
    getLastMessageId: () => sync('getLastMessageId'),
    eventOn(event, callback) { return listen(this && this !== helper ? this : window, event, callback); },
    eventOnce(event, callback) { if (!events.has(event)) events.set(event, new Map()); if (!events.get(event).has(callback)) events.get(event).set(callback, true); return { stop: () => helper.eventRemoveListener(event, callback) }; },
    eventRemoveListener(event, callback) { events.get(event)?.delete(callback); },
    eventEmit,
    getButtonEvent: name => `card:${sessionId}:button:${name}`,
    getIframeName: () => sessionId,
    setIframeHeight: height => port?.postMessage({ type: 'resize', height: Math.ceil(height) }),
    getWorldbook(name) { return rpc('getWorldbook', [name]); },
    getWorldbookNames() { return sync('getWorldbookNames'); },
    getCharWorldbookNames(selector = 'current') { return sync('getCharWorldbookNames', [selector]); },
    async createWorldbookEntries(name, entries) {
      const { revision } = await rpc('st.worldbook.read', [{ name }]);
      return rpc('st.worldbook.write', [{ name, command: 'createWorldbookEntries', entries, expectedRevision: revision }]);
    },
    async replaceWorldbook(name, entries) {
      const { revision } = await rpc('st.worldbook.read', [{ name }]);
      await rpc('st.worldbook.write', [{ name, command: 'replaceWorldbook', entries, expectedRevision: revision }]);
    },
    async updateWorldbookWith(name, updater) {
      const { revision, entries } = await rpc('st.worldbook.read', [{ name }]);
      const next = await updater(entries);
      const result = await rpc('st.worldbook.write', [{ name, command: 'updateWorldbookWith', entries: next ?? entries, expectedRevision: revision }]);
      return result.worldbook;
    },
    async deleteWorldbookEntries(name, predicate) {
      const { revision, entries } = await rpc('st.worldbook.read', [{ name }]);
      const uids = [];
      for (const entry of entries) if (await predicate(entry)) uids.push(entry.uid);
      return rpc('st.worldbook.write', [{ name, command: 'deleteWorldbookEntries', uids, expectedRevision: revision }]);
    },
    generate(config = {}) { return rpc('invoke_model', [{ config }]); },
    generateRaw(config = {}) { return rpc('invoke_model', [{ config, raw: true }]); },
    triggerSlash(command) { return rpc('st.command', [{ command, expectedRevision: state.revision }]).then(receipt => {
      if (receipt.notification) commandStatus(receipt.notification.text, receipt.notification.severity);
      return receipt.pipe;
    }, error => { commandStatus(`${error.code ?? 'ST_COMMAND_FAILED'}：${error.message}`, 'error'); throw error; }); },
  };
  const ui = { getState: () => structuredClone(state), subscribe(callback) { callbacks.add(callback); callback(structuredClone(state)); return () => callbacks.delete(callback); }, invoke: call };
  Object.defineProperty(window, 'RPH_UI', { value: Object.freeze(ui) });
  Object.defineProperty(window, 'TavernHelper', { value: Object.freeze(helper) });
  for (const [name, method] of Object.entries(helper)) Object.defineProperty(window, name, { value: method });
  Object.defineProperty(window, 'tavern_events', { value: Object.freeze({ MESSAGE_SENT: 'message_sent', MESSAGE_RECEIVED: 'message_received', MESSAGE_UPDATED: 'message_updated', CHAT_CHANGED: 'chat_id_changed',
    GENERATION_STARTED: 'generation_started', GENERATION_ENDED: 'generation_ended' }) });
  const registerMvuSchema = helper.registerMvuSchema;
  Object.defineProperty(window, 'Mvu', { value: Object.freeze({ getMvuData: helper.getVariables,
    // Original MVU global/index.ts (MagicalAstrogy & StageDog, MIT) delegates
    // to variable storage. Await this shell's durable RPC instead of sync XHR
    // returning before the original card's success notification.
    replaceMvuData: (data, options = { type: 'message', message_id: 'latest' }) => sync('mvu.enabled')
      ? rpc('mvu.replaceMvuData', [data, { expectedRevision: state.revision }, options])
      : rpc('replaceVariables', [data, options]),
    registerMvuSchema, parseMessage: (text, oldData) => rpc('mvu.parseMessage', [text, oldData]),
    subscribe: (event, callback) => listen(cardFrame?.contentWindow ?? window, event, callback),
    events: Object.freeze({ VARIABLE_INITIALIZED: 'mag_variable_initialized', VARIABLE_UPDATE_ENDED: 'mag_variable_update_ended',
      VARIABLE_UPDATE_STARTED: 'mag_variable_update_started', COMMAND_PARSED: 'mag_command_parsed', BEFORE_MESSAGE_UPDATE: 'mag_before_message_update' }) }) });
  const render = snapshot => {
    state = snapshot; for (const callback of callbacks) callback(structuredClone(state));
  };
  const composer = document.createElement('div'); composer.hidden = true;
  composer.innerHTML = '<textarea id="chat-input" placeholder="输入行动"></textarea><button id="send-button" title="发送">发送</button><output id="card-send-status"></output>';
  document.body.append(composer);
  composer.querySelector('button').addEventListener('click', () => {
    const text = composer.querySelector('textarea').value;
    window.cardSubmission = rpc('auto_send_message', [{ text }]);
    void window.cardSubmission.then(() => { composer.querySelector('output').textContent = '已提交'; }, error => { composer.querySelector('output').textContent = `${error.code}: ${error.message}`; });
  });
  if (stDomAliases.length) {
    const input = composer.querySelector('textarea'), button = composer.querySelector('button'), status = composer.querySelector('output');
    const aliases = installAliases({ selectors: stDomAliases, document, input, button,
      readMessages: selector => sync('st.dom.readMessages', [selector]),
      send: () => { const text = input.value; button.disabled = true; window.cardSubmission = rpc('st.dom.send', [{ text }]);
        void window.cardSubmission.then(() => { if (input.value === text) input.value = ''; status.textContent = '已提交'; button.disabled = false; },
          () => { button.disabled = false; }); return window.cardSubmission; },
      report: error => { status.textContent = `${error.code}: ${error.message}`; commandStatus(status.textContent, 'error'); } });
    Object.defineProperty(window, 'RPH_ST_DOM', { value: aliases });
    Object.defineProperty(window, '$', { value: aliases.query });
    Object.defineProperty(window, 'jQuery', { value: aliases.query });
  }
  const connect = () => {
    const channel = new MessageChannel(); port = channel.port1;
    port.onmessage = ({ data }) => {
      if (data?.type === 'state') render(data.snapshot);
      else if (data?.type === 'host-event') {
        hostEvents = hostEvents.then(async () => {
          if (disposed) return;
          mvuNotification = data.protocol === 'mvu/v1';
          try { await eventEmit(data.event, ...data.args); } finally { mvuNotification = false; }
        }).catch(error => {
          helperError(error.code ?? 'ST_API_EVENT_CALLBACK', `事件 ${data.event} 的卡片脚本执行失败：${error.message}`);
        });
      }
      else if (data?.type === 'state-update') {
        if (state.revision !== data.update.baseRevision) { port.postMessage({ type: 'state-request' }); return; }
        const values = { ...state.values, ...data.update.set }; for (const key of data.update.remove) delete values[key]; render({ ...state, revision: data.update.revision, values });
      } else if (data?.type === 'action-result') {
        const request = pending.get(data.requestId); if (!request) return; pending.delete(data.requestId);
        data.ok ? request.resolve(data.result) : request.reject(Object.assign(new Error(data.error.message), data.error));
      }
    };
    port.start(); parent.postMessage({ type: 'rph.custom-ui.connect', sessionId, token }, '*', [channel.port2]); port.postMessage({ type: 'ready' });
    // Same origin is confined to this independent bridge, never the main shell origin.
    const card = document.createElement('iframe'); card.title = '卡内作品界面'; card.setAttribute('sandbox', 'allow-scripts allow-same-origin');
    card.setAttribute('referrerpolicy', 'no-referrer'); card.style.cssText = 'display:block;width:100%;height:100%;border:0';
    let releaseSizeObservers;
    card.addEventListener('load', () => {
      releaseSizeObservers?.();
      const document = card.contentDocument;
      const resize = () => {
        const height = Math.ceil(Math.max(document.documentElement.scrollHeight, document.body.scrollHeight));
        if (height > 0) { card.style.height = `${height}px`; port?.postMessage({ type: 'resize', height }); }
      };
      const observer = new ResizeObserver(resize); observer.observe(document.body);
      const mutations = new MutationObserver(resize); mutations.observe(document.body, { childList: true, subtree: true, attributes: true });
      releaseSizeObservers = () => { observer.disconnect(); mutations.disconnect(); };
      resize();
    });
    window.addEventListener('pagehide', () => releaseSizeObservers?.(), { once: true });
    cardFrame = card; card.srcdoc = cardHtml; document.body.append(card);
  };
  window.addEventListener('load', connect, { once: true });
  window.addEventListener('pagehide', () => { disposed = true; for (const cancel of [...waits]) cancel(); port?.close(); port = null; for (const request of pending.values()) request.reject(new Error('卡片 bridge 已离开')); pending.clear(); events.clear(); callbacks.clear(); }, { once: true });
}

/** The caller provides trusted card bytes, not model-generated markup promoted to scripts. */
export function buildCardBridgeDocument({ sessionId, token, html, css = '', script = '', snapshot, actions = [], nonce, rpcPath, stDomAliases = [] }) {
  const aliases = compileStDomAliasDeclaration({ selectors: stDomAliases });
  const apiBootstrap = `<script>for(const key of ['RPH_UI','Mvu','tavern_events','fetch','XMLHttpRequest','WebSocket'])Object.defineProperty(window,key,{value:parent[key]});const helper={};for(const [name,fn]of Object.entries(parent.TavernHelper)){const method=['waitGlobalInitialized','eventOn','injectPrompts'].includes(name)?fn.bind(window):fn;helper[name]=method;Object.defineProperty(window,name,{value:method});}Object.defineProperty(window,'TavernHelper',{value:Object.freeze(helper)});parent.RPH_CARD_NAV.install(window);${aliases.length ? 'parent.RPH_ST_DOM.installCard(document);' : ''}<\/script>`;
  // The bridge is the card's parent API. Preserve raw card HTML/CSS and author parsing order.
  const card = `<!doctype html><html><head><meta charset="utf-8"><style>${css.replaceAll(/<\/style/gi, '<\\/style')}</style>${apiBootstrap}</head><body>${html}<script>${script.replaceAll(/<\/script/gi, '<\\/script')}<\/script></body></html>`;
  const runtime = `(${bridgeRuntime.toString()})(${encoded(sessionId)},${encoded(token)},${encoded(card)},${encoded(snapshot)},${encoded(actions)},${encoded(rpcPath)},${encoded(apiBootstrap)},${encoded(aliases)},${installStDomAliases.toString()});`;
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; frame-src 'self' about:; img-src data: blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'"><style>html,body{width:100%;height:100%;margin:0;overflow:hidden}</style></head><body><script nonce="${nonce}">${runtime}</script></body></html>`;
}
