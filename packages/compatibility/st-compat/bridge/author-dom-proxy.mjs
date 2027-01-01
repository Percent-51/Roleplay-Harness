/**
 * 作者父页 DOM 契约：只映射 guest 内的消息副本、草稿和局部挂件。
 * #send_but 只填草稿；生成仍由已授权命令/API 决定。真实父窗句柄不进入代理。
 * 参考行为：CicaTavern web/compat.js 的 frame chat stub（AGPL-3.0-only）、
 * Liyuan web/src/tavernShim.ts 的 mesid/mes_text 查询（PolyForm-NC）；未复制源码。
 */
export function installAuthorDomProxy({ document: doc, readMessages, fillDraft, postMessage, group, groupMessageId, installGroupFrames, localViewport = false, readCurrentCharacter, cancelInteraction, localSlots = false, queryBoundRowAppend }) {
  const win = doc.defaultView;
  // The guest library receives a document, not an XMLHttpRequest. A rejected
  // load without an HTTP response has jQuery status 0. Keep the host loader
  // (including its grant checks and diagnostics) as the only transport.
  const librariesReady = win.__stAuthorLibrariesReady;
  if (typeof librariesReady === 'function') win.__stAuthorLibrariesReady = () => {
    librariesReady();
    const fn = win.jQuery?.fn;
    if (!fn) return;
    const load = fn.load;
    fn.load = function(url, callback) {
      if (typeof callback !== 'function') return load.apply(this, arguments);
      return load.call(this, url, function(text, status, response) {
        if (response == null && status === 'error') {
          response = Object.freeze({ status: 0, statusText: status, responseText: text, readyState: 0 });
        }
        return callback.call(this, text, status, response);
      });
    };
  };
  const denied = name => { throw Object.assign(new Error(`仅原生：父窗 ${String(name)} 不开放`), { code: 'ST_AUTHOR_DOM_DENIED' }); };
  // A local footer can also keep its queues and listeners here. These values
  // never leave this guest, and hiding the page retires its slot registry.
  const widgets = new Map();
  const widgetKey = key => typeof key === 'string' && /^__[A-Za-z][A-Za-z0-9_]{0,125}$/.test(key) && !key.endsWith('__');
  let retired = false;
  win.addEventListener('pagehide', () => {
    retired = localSlots === true;
    widgets.clear();
  }, { once: true });
  const root = doc.createElement('div'); root.dataset.stAuthorDom = '';
  const chat = doc.getElementById('chat') ?? doc.createElement('div');
  chat.id = 'chat'; chat.hidden = false;
  const input = doc.createElement('textarea'); input.id = 'send_textarea'; input.hidden = true;
  const button = doc.createElement('button'); button.id = 'send_but'; button.type = 'button'; button.hidden = true;
  root.append(chat, input, button); doc.body.append(root);
  const draft = () => fillDraft(input.value);
  input.addEventListener('input', draft); input.addEventListener('change', draft);
  button.addEventListener('click', draft);
  const nodes = new Map(), grouped = Boolean(group);
  let groupFrames;
  const refresh = () => {
    const rows = readMessages(), active = new Set(rows.map((row, index) => row.id ?? row.messageId ?? index));
    // Remove withdrawn rows first. A surviving iframe must not be moved just
    // because the visible history window lost its first row.
    for (const [key, node] of nodes) if (!active.has(key)) { node.message.remove(); nodes.delete(key); }
    for (const [index, row] of rows.entries()) {
      const key = row.id ?? row.messageId ?? index;
      let node = nodes.get(key);
      if (!node) {
        const message = doc.createElement('div'), block = doc.createElement('div'), text = doc.createElement('div'), raw = doc.createElement('span');
        message.className = 'mes message'; block.className = 'mes_block'; text.className = 'mes_text message-content msg-bubble-glass';
        // Keep raw narrative available to readers without showing a duplicate.
        // Author widgets appended to mes_text remain visible and survive refresh.
        raw.hidden = true; raw.dataset.stMessageCopy = ''; text.append(raw);
        block.append(text); message.append(block); node = { message, text, raw, records: [] }; nodes.set(key, node);
        // Native innerText excludes hidden narrative. These guest copies expose
        // the same readable text as textContent without showing duplicate story.
        // Local assignment edits only the copy, preserving widgets and structure;
        // the next state publication restores the committed narrative.
        for (const element of [message, block, text]) Object.defineProperty(element, 'innerText', {
          configurable: true,
          get() { return this.textContent; },
          set(value) { raw.textContent = String(value ?? ''); },
        });
      }
      node.message.setAttribute('mesid', String(index));
      node.message.setAttribute('is_user', String(row.role === 'user'));
      node.message.dataset.chatIndex = String(index);
      node.message.dataset.messageId = String(row.id ?? row.messageId ?? index);
      node.message.dataset.role = row.role;
      node.message.classList.toggle('last_mes', index === rows.length - 1);
      node.raw.textContent = row.content ?? row.text ?? row.message ?? '';
      for (const record of node.records) record.remove();
      node.records = [];
      if (group && key === groupMessageId && row.role === 'assistant') {
        // The current panel already contains its own static snapshot. The
        // publication below owns that slot too, so edits and withdrawals win.
        const pending = [...(row.records ?? [])];
        for (const pre of group.content.querySelectorAll('pre[hidden][class]')) {
          if ([...pre.childNodes].some(child => child.nodeType !== 3)) continue;
          // Parsing <pre> normalizes line endings and consumes one leading LF.
          const at = pending.findIndex(record => record.className === pre.className &&
            record.text.replace(/\r\n?/g, '\n').replace(/^\n/, '') === pre.textContent);
          if (at >= 0) { pending.splice(at, 1); pre.remove(); }
        }
        groupFrames = installGroupFrames?.({ group: group.content, container: node.text, owner: key, readMessages, triggerSlash: win.triggerSlash });
        node.text.append(group.content); group.remove(); group = null;
      }
      if (grouped && row.role === 'assistant') for (const record of row.records ?? []) {
        const pre = doc.createElement('pre'); pre.hidden = true; pre.className = record.className;
        pre.textContent = record.text; node.records.push(pre); node.text.append(pre);
      }
      // Re-appending a live iframe tears down its browsing context on every publish.
      if (chat.children[index] !== node.message) chat.insertBefore(node.message, chat.children[index] ?? null);
    }
    groupFrames?.refresh();
  };
  // Existing message copies were replaced by the single shared guest projection.
  chat.replaceChildren(); refresh();
  if (group) { doc.body.append(group.content); group.remove(); group = null; }
  // Keep this lookup out of the document tree: the author may have a real
  // #app in their own page. This node contains no host DOM or framework state.
  let characterRoot;
  if (readCurrentCharacter) {
    characterRoot = doc.createElement('div');
    characterRoot.id = 'app';
    const proxy = Object.freeze({ get currentCharacter() { return readCurrentCharacter(); } });
    const component = Object.freeze({ proxy });
    Object.defineProperty(characterRoot, '_vnode', { value: Object.freeze({ component }) });
  }
  // 取消的是作者最后一组选择，不等同于把聊天框写成空串。
  // 脱离文档的控件只传达意图；是否仍有本页可撤的内容由宿主核实。
  let cancelButton;
  if (typeof cancelInteraction === 'function') {
    cancelButton = doc.createElement('button');
    cancelButton.type = 'button';
    cancelButton.setAttribute('aria-label', '取消卡片交互');
    const cancel = () => cancelInteraction();
    cancelButton.addEventListener('click', cancel);
    win.addEventListener('pagehide', () => cancelButton.removeEventListener('click', cancel), { once: true });
  }
  let parent;
  const canQueryAppend = localSlots === true && !grouped && typeof queryBoundRowAppend === 'function';
  const localDocument = new Proxy(Object.create(null), {
    get(_target, key) {
      if (key === 'nodeType') return 9;
      if (key === 'jquery') return undefined;
      if (key === 'ownerDocument') return null;
      if (key === 'defaultView' || key === 'parentWindow') return parent;
      if (key === 'body' || key === 'head') return root;
      if (key === 'documentElement') return doc.documentElement;
      if (key === 'readyState') return doc.readyState;
      if (key === 'querySelector' && (characterRoot || cancelButton || canQueryAppend)) return selector => {
        if (characterRoot && selector === '#app') return characterRoot;
        if (cancelButton && selector === '[aria-label="取消卡片交互"]') return cancelButton;
        const found = root.querySelector(selector);
        if (found || !canQueryAppend || retired || selector !== 'textarea.chat-input-scrollbar' || doc.querySelector(selector)) return found;
        return queryBoundRowAppend() ?? null;
      };
      if (key === 'querySelector' || key === 'querySelectorAll') return root[key].bind(root);
      if (key === 'getElementsByTagName' || key === 'getElementsByClassName') return root[key].bind(root);
      if (key === 'getElementById') return id => root.querySelector(`[id="${win.CSS?.escape ? win.CSS.escape(String(id)) : String(id).replace(/["\\]/g, '\\$&')}"]`);
      if (['createElement', 'createElementNS', 'createTextNode', 'createDocumentFragment', 'importNode', 'addEventListener', 'removeEventListener'].includes(key)) return doc[key].bind(doc);
      if (key === Symbol.toStringTag) return 'Document';
      if (['cookie', 'location', 'domain', 'URL', 'documentURI', 'referrer'].includes(key)) return denied(key);
      // DOM libraries inspect ordinary document metadata (nodeName,
      // namespaceURI, contentType) and retain per-document expando caches.
      // These properties belong to the guest document, not a host document.
      const value = doc[key]; return typeof value === 'function' ? value.bind(doc) : value;
    },
    set(_target, key, value) {
      if (['cookie', 'location', 'domain', 'URL', 'documentURI', 'referrer', 'defaultView', 'parentWindow'].includes(key)) return denied(key);
      doc[key] = value; return true;
    },
  });
  const viewportEvents = new win.EventTarget();
  const resizeListener = (target, key) => (type, listener, options) => {
    if (type !== 'resize') return denied(type);
    target[key](type, listener, options);
  };
  // Never return a Window or a native VisualViewport (both carry host context).
  const visualEvents = localViewport ? new win.EventTarget() : null;
  const visualViewport = visualEvents && Object.freeze({
    get width() { return win.innerWidth; },
    get height() { return win.innerHeight; },
    addEventListener: resizeListener(visualEvents, 'addEventListener'),
    removeEventListener: resizeListener(visualEvents, 'removeEventListener'),
  });
  const forwardResize = () => {
    viewportEvents.dispatchEvent(new win.Event('resize'));
    visualEvents?.dispatchEvent(new win.Event('resize'));
  };
  win.addEventListener('resize', forwardResize);
  win.addEventListener('pagehide', () => win.removeEventListener('resize', forwardResize), { once: true });
  parent = new Proxy(Object.create(null), {
    get(_target, key) {
      if (key === 'document') return localDocument;
      if (key === 'window' || key === 'self' || key === 'parent' || key === 'top') return parent;
      if (key === 'postMessage') return postMessage;
      if (key === 'URL' || key === 'webkitURL') return win.URL;
      if (key === 'Blob') return win.Blob;
      // Optional host probes must take the author's ordinary, non-host branch.
      if (key === 'MyRPBridge' || key === 'MyRPFontPrefs') return undefined;
      // An optional extension's private slot is absent in this guest. Never
      // consult the client window or expose a writable process-wide registry.
      if (typeof key === 'string' && /^__[A-Za-z][A-Za-z0-9_]*$/.test(key) && !key.endsWith('__')) return widgets.get(key);
      if (key === 'MutationObserver') return win.MutationObserver;
      if (key === 'visualViewport' && visualViewport) return visualViewport;
      if (key === 'addEventListener' || key === 'removeEventListener') return resizeListener(viewportEvents, key);
      if (['setTimeout','setInterval','clearTimeout','clearInterval'].includes(key)) return win[key].bind(win);
      if (key === 'triggerSlash' && typeof win.triggerSlash === 'function') return win.triggerSlash;
      if (key === '$' || key === 'jQuery') return win[key];
      if (key === 'SillyTavern' || key === 'TavernHelper' || key === 'tavern_events' || key === 'Mvu') return win[key];
      if (key === 'getContext') return () => win.SillyTavern.getContext();
      if (Object.hasOwn(win.TavernHelper ?? {}, key)) return win.TavernHelper[key];
      if (key === Symbol.toStringTag) return 'Window';
      if (typeof key === 'symbol') return undefined;
      return denied(key);
    },
    set(_target, key, value) {
      if (retired || !widgetKey(key)) return denied(key);
      if (value == null && widgets.delete(key)) return true;
      if (value == null || (!widgets.has(key) && widgets.size >= 32)) return denied(key);
      if (localSlots !== true && (typeof value !== 'object' || !Object.hasOwn(value, 'dispose') ||
          !(value.dispose === null || typeof value.dispose === 'function'))) return denied(key);
      widgets.set(key, value);
      return true;
    },
  });
  // parent is replaceable; top is not. The browser's original cross-origin top
  // restriction remains intact rather than granting a real top-level window.
  Object.defineProperty(win, 'parent', { configurable: true, value: parent });
  return Object.freeze({ refresh, activateSibling: button => groupFrames?.activate(button) });
}
