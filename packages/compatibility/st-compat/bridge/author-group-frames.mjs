// Inspect one literal injector, not a card or the chat history. Repeated turns
// normally have identical injector bytes, regardless of their sibling text.
let recent;
function* syntaxNodes(program) {
  const stack = [program];
  while (stack.length) {
    const node = stack.pop(); yield node;
    for (const value of Object.values(node)) for (const item of Array.isArray(value) ? value : [value])
      if (item && typeof item.type === 'string') stack.push(item);
  }
}

// A name may carry a literal into a decoder in a nested function. Accept a
// single declaration and this one reference, both inside its lexical extent.
// Another binding, assignment or use of the name makes that proof ambiguous.
function literalBindings(tree) {
  const counts = new Map(), bindings = new Map();
  for (const node of syntaxNodes(tree)) {
    if (node.type === 'WithStatement' || node.type === 'CallExpression' && node.callee.name === 'eval') return new Map();
    if (node.type === 'Identifier') counts.set(node.name, (counts.get(node.name) ?? 0) + 1);
    if (node.type !== 'Program' && node.type !== 'BlockStatement') continue;
    for (const statement of node.body) {
      if (statement.type !== 'VariableDeclaration') continue;
      for (const { id, init } of statement.declarations) {
        if (id.type === 'Identifier' && init?.type === 'Literal' && typeof init.value === 'string')
          bindings.set(id.name, { literal: init, end: node.end });
      }
    }
  }
  for (const name of bindings.keys()) if (counts.get(name) !== 2) bindings.delete(name);
  return bindings;
}

function nestedPlan(doc, source, parse) {
  let plan;
  const template = doc.createElement('template'); template.innerHTML = source;
  const program = code => parse(code, { ecmaVersion: 'latest', sourceType: 'script' });
  for (const script of template.content.querySelectorAll('script:not([src])')) {
    const code = script.textContent, start = source.indexOf(code);
    if (start < 0 || !code.includes('atob')) continue;
    let tree, bindings;
    try { tree = program(code); } catch { continue; }
    for (const node of syntaxNodes(tree)) {
      if (node.type !== 'CallExpression' || node.callee.type !== 'Identifier' || node.callee.name !== 'atob' ||
          node.arguments.length !== 1) continue;
      let [arg] = node.arguments;
      if (arg.type === 'Identifier') {
        bindings ??= literalBindings(tree);
        const binding = bindings.get(arg.name);
        if (!binding || binding.literal.end > arg.start || binding.end < arg.end || source.lastIndexOf(code) !== start) continue;
        arg = binding.literal;
      }
      if (arg.type !== 'Literal' || typeof arg.value !== 'string' || arg.raw.slice(1, -1) !== arg.value) continue;
      let html;
      try { html = new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(atob(arg.value), ch => ch.charCodeAt(0))); }
      catch { continue; }
      if (!/^\s*<!doctype\s+html\s*>/i.test(html)) continue;
      if (plan) return; // No guessing between multiple embedded pages.
      const page = doc.createElement('template'); page.innerHTML = html;
      const scripts = [...page.content.querySelectorAll('script')];
      if (!scripts.length || scripts.some(item => item.attributes.length)) continue;
      const slots = [];
      for (const item of scripts) {
        const text = item.textContent, kinds = [], holes = [...text.matchAll(/%%\w+%%/g)];
        // Keep offsets stable. Acorn, not a quotation heuristic, establishes
        // whether each token spans an entire JS literal.
        let ast;
        try { ast = program(text.replace(/%%\w+%%/g, token => '1'.repeat(token.length))); }
        catch { return; }
        const literals = new Map();
        for (const part of syntaxNodes(ast)) if (part.type === 'Literal') literals.set(part.start, part);
        for (const hole of holes) {
          const pos = hole.index, end = pos + hole[0].length;
          const number = literals.get(pos), string = literals.get(pos - 1);
          if (number?.end === end && typeof number.value === 'number') kinds.push('number');
          else if (string?.end === end + 1 && typeof string.value === 'string') kinds.push('string');
          else return;
        }
        slots.push(kinds);
      }
      plan = { start: start + arg.start + 1, end: start + arg.end - 1, slots };
    }
  }
  return plan;
}

export function authorGroupBootstrap(doc, parse, { sandboxMode } = {}) {
  const group = doc.querySelector('template[data-original-panel-group]').content;
  const plans = [...group.querySelectorAll('iframe[srcdoc]')].map(frame => {
    const flags = (frame.getAttribute('sandbox') ?? '').toLowerCase().split(/\s+/);
    if (!flags.includes('allow-scripts') || !flags.includes('allow-same-origin')) return;
    const source = frame.srcdoc;
    if (!source.includes('atob')) return;
    if (recent?.source !== source) recent = { source, plan: nestedPlan(doc, source, parse) };
    return recent.plan;
  });
  const policy = sandboxMode === undefined ? '' : `sandboxMode: "${sandboxMode === 'compatible' ? 'compatible' : 'strict'}",`;
  return `options => (${installAuthorGroupFrames.toString()})({ ...options, ${policy} plans: ${JSON.stringify(plans)} })`;
}

/** Runs inside the isolated author document, while its issued group is still inert.
 * Behaviour reference: CicaTavern web/compat.js frameShim and web/render.js
 * listenForFrameHeights (AGPL-3.0-only). No third-party source copied. */
export function installAuthorGroupFrames({ group, container, owner, readMessages, triggerSlash, installWorldbook, onBlocked, installNotices, onNotice,
  plans = [], sandboxMode = 'compatible', groupStorage }) {
  const compatible = sandboxMode === 'compatible';
  const frames = [...group.querySelectorAll('iframe[srcdoc]')];
  const issued = new Map(), nested = new Map();
  const key = () => crypto.getRandomValues(new Uint32Array(4)).join('-');
  const sandbox = localForms => localForms ? 'allow-scripts allow-forms' : 'allow-scripts';
  for (const [index, frame] of frames.entries()) {
    const flags = (frame.getAttribute('sandbox') ?? '').toLowerCase().split(/\s+/);
    const readOnly = frame.hasAttribute('data-rph-selector-copy');
    if (!flags.includes('allow-scripts') || !flags.includes('allow-same-origin') && !readOnly) continue;
    const plan = plans[index];
    // The issuer has already applied the author's sandbox declaration. Keep
    // only local submit events, never the original origin or navigation flags.
    const localForms = compatible && flags.includes('allow-forms');
    frame.setAttribute('sandbox', sandbox(localForms));
    frame.referrerPolicy = 'no-referrer';
    const controller = compatible && !readOnly && !plan && frames.length === 1 && group.querySelectorAll('iframe').length === 1;
    issued.set(key(), { frame, index, readOnly, plan, controller, localForms, literal: plan && frame.srcdoc.slice(plan.start, plan.end) });
  }
  if (!issued.size) return;

  // No HTML round trip for captures. In particular, neither a sibling's source
  // nor a resource or event attribute belongs in a child's selector copy.
  const buttons = new Map(), outlets = [];
  const localDisplay = frames.length === 1 && issued.size === 1 && plans[0] && !frames[0].hasAttribute('data-rph-selector-copy');
  const excluded = '[hidden],[aria-hidden="true" i],[inert],[contenteditable],form,svg,math';
  // A fixed controller has one sibling control area. Resolve it once, before
  // the fragment moves into the live row. A second possible owner is ambiguous.
  const carrier = compatible && localDisplay && group.querySelectorAll('iframe').length === 1 ? frames[0].parentElement : null;
  const areas = carrier ? [...carrier.parentNode.children].filter(node => node !== carrier && !node.closest(excluded) &&
    /^(?:article|section|main|aside|header|footer|nav|div)$/.test(node.localName) && node.querySelector('button')) : [];
  const area = areas.length === 1 ? areas[0] : null;
  const areaParent = carrier?.parentElement ?? container;
  let retired = false;
  const liveArea = () => area && !retired && area.parentNode === areaParent && carrier.parentNode === areaParent &&
    frames[0].parentNode === carrier && container.contains(area);
  const copy = node => {
    if (node.nodeType === 3) return node.data;
    if (node.nodeType !== 1 || /^(script|style|template|link|meta|base)$/.test(node.localName)) return null;
    if (node.localName === 'button') buttons.set(node, buttons.size);
    const attrs = [];
    for (const attr of node.attributes) if (/^(?:data-.+|id|class|hidden|title|name|value|type|disabled|role)$/.test(attr.name))
      attrs.push([attr.name, attr.value]);
    const item = [node.localName, attrs, node.localName === 'iframe' ? [] : [...node.childNodes].map(copy)];
    // Original empty outlets retain their typography channel. A nonempty
    // binding and a button receive narrower, non-interchangeable slots.
    const text = /^(?:div|span|p|h[1-6]|small|b|i|em|strong|output)$/.test(node.localName);
    if (localDisplay && text && !node.hasChildNodes() && !node.closest(excluded)) {
      item.push(outlets.push({ node, rendered: [] }) - 1);
    } else if (area?.contains(node) && !node.closest(excluded)) {
      if (text && node.getAttribute('data-bind')?.trim() && node.childNodes.length === 1 && node.firstChild.nodeType === 3)
        item.push(outlets.push({ node, parent: node.parentNode, leaf: node.firstChild }) - 1);
      else if (node.localName === 'button' && !node.matches(':disabled') && !node.hasAttribute('form'))
        item.push(outlets.push({ node, parent: node.parentNode }) - 1);
    }
    if (node === area) item[4] = true;
    return item;
  };
  const sameRecords = (a, b) => a.length === b.length && a.every((record, j) =>
    record.className === b[j].className && record.text === b[j].text);
  const project = () => {
    const rows = [];
    let source;
    for (const [index, row] of readMessages().entries()) {
      const id = row.id ?? row.messageId ?? index;
      if (row.role !== 'assistant' || id !== owner && !row.records?.length) continue;
      const records = row.records ?? [];
      rows.push({ id, index, records });
      // Keep the narrative here. Never serialize it into the selector tree.
      if (area && id === owner) source = { text: row.content ?? row.text ?? row.message ?? '', records };
    }
    return { rows, source };
  };

  // The bootstrap is serialized into each permitted srcdoc. Its parent is a
  // detached selector document and a single RPC, never a host WindowProxy.
  function connect(ticket, index, owner, tree, initial, viewport, bookName, installBook, layer, dynamic, installNotices, installStorage, rows, installText, protocol) {
    document.currentScript.remove();
    const guest = window.parent, channel = new MessageChannel(), port = channel.port1;
    installNotices?.(notice => port.postMessage({ notice }));
    installStorage?.(rows, storageEdit => port.postMessage({ storageEdit }), protocol?.().settings());
    if (installText) installText(protocol, new Promise(resolve => {
      port.onmessage = event => {
        if (event.data?.application && event.ports.length === 1) resolve(event.ports[0]);
      };
    }));
    const doc = document.implementation.createHTMLDocument('');
    const outlets = new Map();
    const append = (parent, item) => {
      if (item === null) return;
      if (typeof item === 'string') { parent.append(item); return; }
      const [tag, attrs, children, outlet, controlArea] = item, node = doc.createElement(tag);
      if (layer === 'injector' && Number.isSafeInteger(outlet)) outlets.set(node, { outlet, filled: children.length > 0 });
      if (layer === 'injector' && controlArea) {
        // Detached copies have no layout. Only this original control area can
        // see its own measured size, never outer coordinates or another row.
        Object.defineProperty(node, 'getClientRects', { value() {
          if (!viewport.control || !node.isConnected || !current.contains(node) || node.hidden || node.style.display === 'none') return [];
          return [DOMRectReadOnly.fromRect(viewport.control)];
        } });
      }
      for (const [name, value] of attrs) node.setAttribute(name, value);
      for (const child of children) append(node, child);
      parent.append(node);
    };
    const current = doc.createElement('div'); current.className = 'mes_text message-content msg-bubble-glass';
    for (const item of tree) append(current, item);
    const inner = Array.isArray(layer);
    const frame = inner ? doc.createElement('iframe') : current.querySelectorAll('iframe')[index];
    if (inner) {
      for (const [name, value] of layer) frame.setAttribute(name, value);
      doc.body.append(frame);
    }
    const controls = [...current.querySelectorAll('button')];
    const chat = doc.createElement('div'); chat.id = 'chat'; doc.body.append(chat);
    // A launcher may build a form in its detached parent during the forwarded
    // click. Keep original nodes (including text and prior rows) out of the live
    // document, even if the author re-parents part of the selector copy.
    const reserved = layer === 'controller' ? new WeakSet() : null;
    const rememberCopy = () => {
      if (!reserved) return;
      const walker = doc.createTreeWalker(chat);
      do { reserved.add(walker.currentNode); } while (walker.nextNode());
    };
    let formView;
    if (reserved) for (const method of ['getElementById', 'querySelector', 'querySelectorAll']) {
      const lookup = doc[method].bind(doc);
      doc[method] = selector => {
        const found = lookup(selector);
        if (!formView || (method === 'querySelectorAll' ? found.length : found)) return found;
        return formView[method](selector);
      };
    }
    const showLocalForm = () => {
      if (!reserved || formView || !document.body || doc.forms.length !== 1) return;
      const form = doc.forms[0];
      // A named form control can shadow methods on its form.
      const box = [...doc.body.children].find(node => Node.prototype.contains.call(node, form));
      if (!box || reserved.has(box)) return;
      const walker = doc.createTreeWalker(box);
      do {
        const node = walker.currentNode;
        if (reserved.has(node)) return;
        if (node.nodeType !== 1) continue;
        if (node.namespaceURI !== 'http://www.w3.org/1999/xhtml' || node.shadowRoot ||
            !/^(?:form|fieldset|legend|label|input|textarea|button|select|optgroup|option|datalist|output|progress|meter|style|section|article|main|header|footer|div|span|h[1-6]|p|br|hr|strong|em|b|i|small|ul|ol|li|details|summary)$/.test(node.localName)) return;
        if (node.localName === 'input' && /^(?:file|image)$/.test(node.type)) return;
        const names = Element.prototype.getAttributeNames.call(node);
        if (names.some(name => /^(?:on|is$|src$|href$|action$|formaction$|target$|formtarget$|nonce$)/i.test(name))) return;
        const css = node.localName === 'style' ? node.textContent : Element.prototype.getAttribute.call(node, 'style');
        if (css && /@import|(?:url|image-set|src)\s*\(|\\/i.test(css)) return;
      } while (walker.nextNode());
      // Adopt, don't serialize: listeners, live input values and the author's
      // own close action stay on the exact nodes in this same opaque child.
      const host = document.createElement('div');
      const view = host.attachShadow({ mode: 'open' });
      formView = view;
      view.addEventListener('keydown', event => {
        if (event.key === 'Escape' && event.isTrusted && !event.defaultPrevented &&
            !doc.dispatchEvent(new KeyboardEvent('keydown', event))) event.preventDefault();
      });
      view.addEventListener('click', event => {
        const submitter = event.target.closest('button,input');
        if (!event.isTrusted || event.defaultPrevented || submitter?.form !== form || submitter.type !== 'submit' ||
            submitter.matches(':disabled') || !view.contains(form)) return;
        // Without allow-forms the browser suppresses even the submit event.
        // Run local validation and listeners only, never native submission.
        event.preventDefault();
        if (Element.prototype.hasAttribute.call(form, 'novalidate') || submitter.formNoValidate ||
            HTMLFormElement.prototype.reportValidity.call(form))
          EventTarget.prototype.dispatchEvent.call(form, new SubmitEvent('submit', { submitter, bubbles: true, cancelable: true }));
      });
      view.append(box); document.body.append(host);
      const closed = new MutationObserver(() => {
        if (view.contains(box) && Node.prototype.contains.call(box, form)) return;
        closed.disconnect(); host.remove(); formView = undefined;
        port.postMessage({ formVisible: false });
      });
      closed.observe(view, { childList: true, subtree: true });
      port.postMessage({ formVisible: true });
    };
    const slots = [];
    const refresh = rows => {
      chat.replaceChildren();
      for (const pre of slots) pre.remove();
      slots.length = 0;
      for (const { id, index, records } of rows) {
        const row = doc.createElement('div'); row.className = 'mes message';
        row.dataset.chatIndex = index; row.dataset.messageId = id; row.dataset.role = 'assistant';
        row.setAttribute('mesid', index);
        const content = id === owner ? current : doc.createElement('div');
        content.className = current.className; row.append(content);
        for (const record of records) {
          const pre = doc.createElement('pre'); pre.hidden = true;
          pre.className = record.className; pre.textContent = record.text; content.append(pre);
          if (id === owner) slots.push(pre);
        }
        chat.append(row);
      }
      rememberCopy();
    };
    refresh(initial);
    const urls = new Set();
    // The selector tree remains detached. Load only local scripts into this
    // opaque child, never into its issuing frame or the host document.
    if (dynamic) {
      const offerLocal = () => {
        const controls = 'button,input,select,textarea,[role=button],[role=tab],canvas';
        if (document.body?.querySelector(controls) || [...(document.body?.children ?? [])].some(el => el.shadowRoot?.querySelector(controls)))
          port.postMessage({ localUi: true });
      };
      const observer = new MutationObserver(changes => {
        for (const change of changes) for (const node of change.addedNodes) {
          if (node.localName !== 'script' || node.ownerDocument !== doc || !node.isConnected) continue;
          const local = document.createElement('script');
          local.type = node.type;
          if (node.hasAttribute('src') && urls.has(node.src)) local.src = node.src;
          else if (!node.hasAttribute('src') && layer === 'selector') local.textContent = node.textContent;
          else { node.dispatchEvent(new Event('error')); continue; }
          for (const name of ['load', 'error']) local.addEventListener(name, () => {
            local.remove(); node.dispatchEvent(new Event(name));
            if (name === 'load') offerLocal();
          }, { once: true });
          document.head.append(local);
          if (!local.src && local.type !== 'module') { local.remove(); offerLocal(); }
        }
      });
      observer.observe(doc, { childList: true, subtree: true });
      addEventListener('pagehide', () => {
        observer.disconnect();
        for (const url of urls) URL.revokeObjectURL(url);
        urls.clear();
      }, { once: true });
    }
    addEventListener('securitypolicyviolation', event => {
      if (event.blockedURI === 'eval' || event.blockedURI.startsWith('blob:')) port.postMessage({ blocked: 'eval' });
    });
    if (layer === 'selector') {
      // A launcher gets a detached selector tree, not a live DOM, RPC or sibling window.
      for (const field of current.querySelectorAll('textarea')) {
        field.readOnly = true;
        Object.defineProperty(field, 'value', { value: field.value });
      }
      const local = { document: doc };
      Object.defineProperty(window, 'parent', { value: local });
      addEventListener('pagehide', () => port.close(), { once: true });
      guest.postMessage({ type: 'st.author-group.connect', ticket }, '*', [channel.port2]);
      return;
    }
    const pending = new Map(); let sequence = 0, drafts;
    const updateBook = installBook?.({ name: bookName }, name => new Promise((resolve, reject) => {
      const id = ++sequence; pending.set(id, { resolve, reject });
      port.postMessage({ id, book: name });
    }));
    const bookReads = installBook ? { getWorldbookNames: window.getWorldbookNames,
      getCharWorldbookNames: window.getCharWorldbookNames, getWorldbook: window.getWorldbook } : {};
    const triggerSlash = command => {
      const receipt = new Promise((resolve, reject) => {
        if (typeof command !== 'string') throw new TypeError('面板命令须为文字');
        const id = ++sequence; pending.set(id, { resolve, reject });
        port.postMessage({ id, command });
      });
      if (drafts && typeof command === 'string' && !command.trim().startsWith('/')) drafts.push(receipt);
      return receipt;
    };
    const draftLocks = new WeakMap();
    let reveal;
    const hiddenBy = () => {
      for (let node = candidate; node; node = node.parentElement) {
        if (node.hidden) return { node, hidden: node.getAttribute('hidden') };
        const name = node.style.display === 'none' ? 'display' : node.style.visibility === 'hidden' ? 'visibility' : null;
        if (name) return { node, name, value: node.style[name], priority: node.style.getPropertyPriority(name) };
      }
    };
    const shown = () => candidate?.isConnected && !hiddenBy();
    // A host return removes the mounted page, not the controller's detached
    // copy. Undo only the visibility change that opened this same copy.
    const restoreCover = () => {
      const cover = reveal; reveal = undefined;
      if (!cover || !shown()) return;
      const { node, name } = cover;
      if (node.ownerDocument !== doc || !node.contains(candidate) || node.contains(chat)) return;
      if (!name) node.setAttribute('hidden', cover.hidden);
      else if (node.style[name] === cover.openValue && node.style.getPropertyPriority(name) === cover.openPriority)
        node.style.setProperty(name, cover.value, cover.priority);
    };
    const activate = index => {
      const button = controls[index];
      if (!button || !current.contains(button) || !button.isConnected || button.disabled) return;
      const enabled = controls.filter(node => !node.disabled), busy = button.getAttribute('aria-busy');
      const sent = drafts = [];
      const original = candidate, version = generation, cover = hiddenBy();
      const wasShown = original?.isConnected && !cover;
      let click;
      const observe = event => { click = event; };
      if (layer === 'injector') button.addEventListener('click', observe, true);
      // Only a new direct child can be a form host. Don't rescan history per click.
      if (reserved) for (const node of doc.body.children) reserved.add(node);
      try { button.click(); } finally {
        button.removeEventListener('click', observe, true);
        drafts = undefined;
      }
      showLocalForm();
      // A controller can reveal the page, or keep it open from startup and
      // handle its sole launcher explicitly. Don't redirect choice buttons.
      if (click && !sent.length && (!wasShown || controls.length === 1 && click.defaultPrevented)) queueMicrotask(() => {
        if (!shown()) return;
        if (cover && original === candidate && version === generation) {
          const { node, name } = cover;
          if (name) {
            cover.openValue = node.style[name];
            cover.openPriority = node.style.getPropertyPriority(name);
          }
          reveal = cover;
        }
        port.postMessage({ showNested: generation });
      });
      // A draft is not a turn. The author may lock the whole choice set in
      // anticipation of a new turn, even when the player's draft was occupied.
      if (!sent.length || busy === 'true' || button.getAttribute('aria-busy') !== 'true' || !button.disabled) return;
      const locked = enabled.filter(node => node.disabled);
      // Authors can re-enable choices and start another draft before this
      // receipt arrives. Each click's receipt list owns only its own locks.
      for (const node of locked) draftLocks.set(node, sent);
      Promise.allSettled(sent).then(() => {
        if (draftLocks.get(button) !== sent || button.getAttribute('aria-busy') !== 'true') return;
        if (busy === null) button.removeAttribute('aria-busy'); else button.setAttribute('aria-busy', busy);
        for (const node of locked) if (draftLocks.get(node) === sent) {
          draftLocks.delete(node);
          node.disabled = false;
        }
      });
    };
    // A hidden injector's own viewport might be just 1px. Layout queries
    // refer to its containing author panel, never to the primary window.
    const timers = new Set();
    const postMessage = inner ? data => port.postMessage({ localMessage: data }) : guest.postMessage.bind(guest);
    class PanelURL extends URL {
      static get createObjectURL() {
        if (dynamic) return blob => {
          const url = URL.createObjectURL(blob);
          urls.add(url); return url;
        };
        port.postMessage({ blocked: 'blob-url' });
        throw new DOMException('ST_PANEL_BLOB_URL_UNSUPPORTED', 'NotSupportedError');
      }
      static revokeObjectURL(url) {
        if (!dynamic) throw new DOMException('ST_PANEL_BLOB_URL_UNSUPPORTED', 'NotSupportedError');
        if (urls.delete(url)) URL.revokeObjectURL(url);
      }
    }
    const facade = new EventTarget();
    // A module may publish its API on globalThis[Symbol.for(...)]. Only
    // consult the child's symbol registry, never a real parent's properties.
    const parent = dynamic ? new Proxy(facade, { get(target, key) {
      if (typeof key === 'symbol' && !Reflect.has(target, key)) return window[key];
      const value = Reflect.get(target, key);
      return Object.hasOwn(EventTarget.prototype, key) && typeof value === 'function' ? value.bind(target) : value;
    } }) : facade;
    Object.assign(parent, { document: doc, triggerSlash, postMessage, URL: PanelURL, ...(dynamic && { Blob }),
      ...bookReads, TavernHelper: Object.freeze({ triggerSlash, ...bookReads }), NodeFilter, MutationObserver,
      requestAnimationFrame: window.requestAnimationFrame.bind(window),
      matchMedia(media) {
        const query = /^\s*\(\s*(?:(min|max)-)?(width|height)\s*:\s*(\d+(?:\.\d+)?)px\s*\)\s*$/i.exec(media);
        if (!query) throw new DOMException('同组面板只支持单项像素宽高查询', 'NotSupportedError');
        const bound = query[1]?.toLowerCase(), axis = query[2].toLowerCase(), size = Number(query[3]);
        return { media, get matches() {
          return bound === 'max' ? viewport[axis] <= size : bound === 'min' ? viewport[axis] >= size : viewport[axis] === size;
        } };
      },
      setTimeout(callback, delay, ...args) {
        if (typeof callback !== 'function') throw new TypeError('面板计时器只接受函数');
        const id = window.setTimeout(() => { timers.delete(id); callback.apply(parent, args); }, delay);
        timers.add(id); return id;
      },
      clearTimeout(id) { if (timers.delete(id)) window.clearTimeout(id); },
      setInterval(callback, delay, ...args) {
        if (typeof callback !== 'function') throw new TypeError('面板计时器只接受函数');
        const id = window.setInterval(() => callback.apply(parent, args), delay);
        timers.add(id); return id;
      },
      clearInterval(id) { if (timers.delete(id)) window.clearInterval(id); },
    });
    Object.defineProperties(parent, {
      innerWidth: { get: () => viewport.width }, innerHeight: { get: () => viewport.height },
    });
    parent.parent = parent.window = parent.self = parent;
    Object.defineProperty(doc, 'defaultView', { value: parent });
    Object.defineProperties(window, {
      parent: { value: parent, configurable: true }, frameElement: { value: frame, configurable: true },
    });
    const resize = new MutationObserver(() => port.postMessage({ height: frame.style.height,
      priority: frame.style.getPropertyPriority('height') }));
    if (!inner) resize.observe(frame, { attributes: true, attributeFilter: ['style'] });
    // A detached document cannot load an iframe. Advertise only its title;
    // send the full page once, on an explicit request from the live group.
    let candidate, observer, peer, generation = 0;
    const disconnect = () => {
      if (peer && candidate?.contentWindow === peer.view) delete candidate.contentWindow;
      peer = undefined;
    };
    // Both sides see only a local postMessage endpoint. MessageEvent's native
    // source type does not accept a facade; never supply a live Window instead.
    const deliver = (target, source, data) => {
      const event = new MessageEvent('message', { data, origin: 'null' });
      Object.defineProperty(event, 'source', { value: source });
      target.dispatchEvent(event);
    };
    if (layer === 'injector') {
      if (outlets.size) {
        const describe = node => {
          if (node.nodeType === 3) return node.data;
          if (node.nodeType !== 1) return null;
          return [node.localName, node.getAttribute('class'), node.hidden, [...node.childNodes].map(describe)];
        };
        const display = new MutationObserver(changes => {
          const dirty = new Set();
          for (const change of changes) for (let node = change.target; node; node = node.parentNode) {
            if (outlets.has(node)) { dirty.add(node); break; }
          }
          for (const node of dirty) if (current.contains(node)) {
            const { outlet, filled } = outlets.get(node);
            if (node.localName === 'button') {
              if (typeof node.hidden === 'boolean') port.postMessage({ outlet, content: node.hidden });
            } else if (!filled) port.postMessage({ outlet, content: [...node.childNodes].map(describe) });
            else if ([...node.childNodes].every(child => child.nodeType === 3))
              port.postMessage({ outlet, content: node.textContent });
          }
        });
        for (const node of outlets.keys()) display.observe(node, node.localName === 'button'
          ? { attributes: true, attributeFilter: ['hidden'] } : { childList: true, subtree: true, characterData: true });
        addEventListener('pagehide', () => display.disconnect(), { once: true });
      }
      const originals = new Set(current.querySelectorAll('iframe'));
      const discover = mutations => {
        const frames = [...doc.body.querySelectorAll('iframe[srcdoc]')].filter(node => !originals.has(node));
        const next = frames.length === 1 ? frames[0] : null;
        const eligible = next && !next.hasAttribute('src') && next.sandbox.contains('allow-scripts') &&
          next.sandbox.contains('allow-same-origin') ? next : null;
        if (candidate === eligible && !mutations.some(change => change.type === 'attributes' && change.target === candidate)) return;
        disconnect(); reveal = undefined; candidate = eligible;
        port.postMessage({ nestedTitle: candidate ? candidate.title || '作者页面' : null, generation: ++generation });
      };
      observer = new MutationObserver(discover);
      observer.observe(doc.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['src', 'srcdoc', 'sandbox'] });
    }
    port.onmessage = ({ data }) => {
      if (candidate && data.openNested === generation) {
        const attrs = [...candidate.attributes].filter(attr => /^(?:id|title|data-.+)$/.test(attr.name)).map(attr => [attr.name, attr.value]);
        port.postMessage({ nestedSource: candidate.srcdoc, attrs, generation, localForms: candidate.sandbox.contains('allow-forms') });
        return;
      }
      if (candidate && data.connected && data.generation === generation) {
        disconnect();
        const id = data.connected;
        const view = Object.freeze({ postMessage(message, origin) {
          if (peer?.view !== view || !candidate.isConnected || (origin?.targetOrigin ?? origin) !== '*') return;
          port.postMessage({ localMessage: message, peer: id });
        } });
        Object.defineProperty(candidate, 'contentWindow', { configurable: true, value: view });
        peer = { id, view }; return;
      }
      if (data.disconnected && data.generation === generation && (!peer || data.disconnected === peer.id)) {
        disconnect(); restoreCover(); return;
      }
      if (Object.hasOwn(data, 'localMessage')) {
        if (inner) deliver(window, parent, data.localMessage);
        else if (peer && data.peer === peer.id && candidate.isConnected) {
          const wasShown = shown();
          deliver(parent, peer.view, data.localMessage);
          if (wasShown && !shown()) port.postMessage({ closeNested: peer.id });
        }
        return;
      }
      if (data.viewport) {
        viewport = data.viewport;
        if (data.event) parent.dispatchEvent(new Event(data.event));
        return;
      }
      if (Number.isSafeInteger(data.click)) { activate(data.click); return; }
      if (Object.hasOwn(data, 'bookName')) { updateBook?.({ name: data.bookName }); return; }
      if (data.rows) { refresh(data.rows); return; }
      const request = pending.get(data.id); if (!request) return;
      pending.delete(data.id);
      if (data.error) request.reject(Object.assign(new Error(data.error.message), data.error));
      else request.resolve(data.result);
    };
    window.addEventListener('pagehide', () => {
      for (const id of timers) window.clearTimeout(id);
      timers.clear(); resize.disconnect(); observer?.disconnect(); disconnect(); port.close(); pending.clear();
    }, { once: true });
    guest.postMessage({ type: 'st.author-group.connect', ticket }, '*', [channel.port2]);
  }

  const encoded = value => JSON.stringify(value).replaceAll('<', '\\u003c').replaceAll('>', '\\u003e');
  const { rows: initialRows, source } = project();
  let latest = initialRows, updated = false;
  const viewport = entry => {
    const size = { width: window.innerWidth, height: window.innerHeight };
    if (entry?.plan && liveArea()) {
      const rect = area.getClientRects()[0];
      size.control = rect ? { width: rect.width, height: rect.height } : null;
    }
    return size;
  };
  const initialViewport = viewport();
  const bookApi = installWorldbook && window.TavernHelper;
  const primary = () => bookApi?.getCharWorldbookNames().primary ?? '';
  const initialBook = primary();
  let bookName = initialBook;
  const tree = [...group.childNodes].map(copy);
  const state = [owner, tree, latest, initialViewport, initialBook].map(encoded).join(',');
  const row = container.closest('[data-message-id]');
  const live = entry => entry.frame.isConnected && container.contains(entry.frame) && row.contains(container) &&
    row.dataset.role === 'assistant' && row.dataset.messageId === String(owner) && (!entry.injector || live(entry.injector));
  // An ambiguous group must not broadcast one user action to several authors.
  // Only the original, otherwise unclaimed buttons can cross this channel.
  const activate = button => {
    if (issued.size !== 1 || !buttons.has(button) || !container.contains(button)) return;
    const [entry] = issued.values();
    if (live(entry)) entry.port?.postMessage({ click: buttons.get(button) });
  };
  // The parent issues one namespace per original frame and layer. Only its own
  // entries and the standalone installer enter a child, never a storage handle.
  const notices = installNotices?.toString() ?? 'undefined';
  function storageArgs(entry) {
    if (!compatible || !groupStorage) return '';
    const index = (entry.injector ?? entry).index, layer = entry.injector ? 'nested' : 'frame';
    const rows = groupStorage.read(index, layer);
    if (rows === undefined) return '';
    entry.writeStorage = edit => groupStorage.write(index, layer, edit);
    const application = entry.readOnly && frames.length === 1 && groupStorage.application;
    if (application) entry.textPort = application.port;
    return `,${groupStorage.install.toString()},${encoded(rows)}` +
      (application ? `,${application.install.toString()},${application.protocol.toString()}` : '');
  }
  for (const [ticket, entry] of issued) {
    const { frame, index, plan, readOnly, controller, localForms } = entry;
    const layer = readOnly ? 'selector' : plan ? 'injector' : controller ? 'controller' : null;
    const view = readOnly ? [owner, tree, [{ id: owner, index: 0, records: [] }], initialViewport, ''].map(encoded).join(',') : state;
    const policy = localForms ? `<meta http-equiv="Content-Security-Policy" content="form-action 'none'">`
      : compatible ? '' : `<meta http-equiv="Content-Security-Policy" content="script-src 'unsafe-inline'">`;
    const bootstrap = `${policy}<script>(${connect.toString()})(${encoded(ticket)},${index},${view},${readOnly ? 'undefined' : installWorldbook?.toString() ?? 'undefined'},${encoded(layer)},${compatible},${notices}${storageArgs(entry)})<\/script>`;
    // Keep standards mode and the author's original parser order, including
    // scripts in the head. Do not parse or evaluate the author's program here.
    frame.srcdoc = frame.srcdoc.replace(/^(?:\s*<!doctype\s+html\s*>)?/i, start => start + bootstrap);
  }
  function conforms(template, value, kinds) {
    const parts = template.split(/%%\w+%%/g);
    if (!value.startsWith(parts[0]) || (kinds && parts.length !== kinds.length + 1)) return false;
    let offset = parts[0].length;
    for (let i = 1; i < parts.length; i++) {
      if (!parts[i]) return false;
      const end = value.indexOf(parts[i], offset);
      if (end < 0) return false;
      const text = value.slice(offset, end);
      if (!kinds) {
        // The only markup accepted in substituted prose is a line or
        // paragraph break. Attributes and executable tags cannot enter here.
        if (/[<>"']/.test(text.replace(/<br\s*\/?>|<\/p><p>/gi, ''))) return false;
      } else if (kinds[i - 1] === 'number') {
        if (!/^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(text)) return false;
      } else if (/["'\\<>\r\n\u2028\u2029]/.test(text)) return false;
      offset = end + parts[i].length;
    }
    return offset === value.length;
  }
  function checkedPage(entry, source, nonce) {
    const literal = new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(atob(entry.literal), ch => ch.charCodeAt(0)));
    if (!conforms(literal, source)) return;
    const original = document.createElement('template'); original.innerHTML = literal;
    const scripts = original.content.querySelectorAll('script');
    const doc = document.implementation.createHTMLDocument(''); doc.documentElement.innerHTML = source;
    if (doc.querySelector('iframe,frame,object,embed,meta[http-equiv],link,base,template,script[src]') ||
        scripts.length !== doc.scripts.length || scripts.length !== entry.plan.slots.length) return;
    for (const element of doc.querySelectorAll('*')) for (const attr of element.attributes) {
      if (/^(?:on|nonce$|srcset$|action$|formaction$)/i.test(attr.name)) return;
      if (/^poster$/i.test(attr.name)) {
        if (!(element instanceof HTMLVideoElement) || !/^data:image\/[\w!#$&^.+-]+(?:;[^,]*)?,/i.test(attr.value)) return;
        continue;
      }
      if (/^src$/i.test(attr.name) && (element instanceof HTMLMediaElement ||
          element instanceof HTMLSourceElement && element.parentElement instanceof HTMLMediaElement) &&
          /^data:(?:audio|video)\/[\w!#$&^.+-]+(?:;[^,]*)?,/i.test(attr.value)) continue;
      if (/^(?:src|href|xlink:href)$/i.test(attr.name) && !/^(?:#|data:image\/)/i.test(attr.value)) return;
    }
    for (const [index, script] of [...doc.scripts].entries()) {
      if (script.attributes.length || !conforms(scripts[index].textContent, script.textContent, entry.plan.slots[index])) return;
      script.setAttribute('nonce', nonce);
    }
    return doc;
  }
  const close = entry => {
    const child = nested.get(entry.ticket);
    if (child) {
      nested.delete(entry.ticket); child.port?.close(); child.frame.remove();
      entry.port.postMessage({ disconnected: entry.ticket, generation: entry.generation });
      entry.ticket = undefined;
    }
    entry.opening = false;
    if (entry.button) {
      entry.button.textContent = `打开${entry.title}`;
      entry.button.setAttribute('aria-expanded', 'false');
    }
  };
  function requestOpen(entry) {
    if (!entry.button?.isConnected || entry.button.disabled || entry.opening || nested.has(entry.ticket)) return;
    entry.opening = true; entry.port.postMessage({ openNested: entry.generation });
  }
  function offer(entry, title, generation) {
    close(entry); entry.button?.remove();
    entry.generation = generation;
    if (!title) return;
    const button = entry.button = document.createElement('button');
    entry.title = title;
    button.dataset.authorNestedToggle = ''; button.type = 'button';
    button.style.cssText = 'display:block;margin:10px auto;padding:8px 16px;font:inherit;color:inherit;background:transparent;border:1px solid currentColor;border-radius:6px;cursor:pointer';
    button.textContent = `打开${title}`; button.setAttribute('aria-expanded', 'false');
    button.addEventListener('click', event => {
      if (!event.isTrusted || !live(entry) || entry.opening) return;
      if (nested.has(entry.ticket)) { close(entry); return; }
      requestOpen(entry);
    });
    container.prepend(button);
  }
  function open(entry, data) {
    entry.opening = false;
    const nonce = key(), doc = checkedPage(entry, data.nestedSource, nonce);
    if (!doc) {
      entry.button.textContent = `${entry.title}：不支持此页的内容或脚本`;
      entry.button.disabled = true; return;
    }
    const ticket = entry.ticket = key(), frame = document.createElement('iframe');
    const csp = doc.createElement('meta'); csp.httpEquiv = 'Content-Security-Policy';
    const dynamic = compatible ? " blob: 'unsafe-eval'" : '';
    csp.content = `default-src 'none'; script-src 'nonce-${nonce}'${dynamic}; style-src 'unsafe-inline'; img-src data:; media-src data:; font-src data:; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'`;
    const bootstrap = doc.createElement('script'); bootstrap.setAttribute('nonce', nonce);
    const child = { frame, injector: entry };
    bootstrap.textContent = `(${connect.toString()})(${encoded(ticket)},0,${encoded(owner)},${encoded(tree)},${encoded(latest)},${encoded(viewport())},null,null,${encoded(data.attrs)},${compatible},${notices}${storageArgs(child)})`;
    doc.head.prepend(csp, bootstrap);
    frame.title = entry.title; frame.dataset.authorNestedPage = '';
    // A reopened page may narrow its controller's grant, not create one.
    frame.setAttribute('sandbox', sandbox(entry.localForms && data.localForms === true));
    frame.referrerPolicy = 'no-referrer';
    frame.style.cssText = 'display:block;width:100%;height:var(--rph-group-height,720px);border:0';
    frame.srcdoc = '<!doctype html>' + doc.documentElement.outerHTML;
    nested.set(ticket, child);
    entry.button.setAttribute('aria-expanded', 'true'); entry.button.textContent = '返回正文';
    entry.button.after(frame);
  }
  function* entries() { yield* issued.values(); yield* nested.values(); }
  function offerLocal(entry) {
    const frame = entry.frame;
    if (entry.localToggle || getComputedStyle(frame).display !== 'none') return;
    const button = entry.localToggle = document.createElement('button');
    button.type = 'button'; button.dataset.authorLocalToggle = '';
    button.style.cssText = 'display:block;box-sizing:border-box;min-height:44px;max-width:100%;margin:8px auto;padding:10px 24px;font:600 16px/1.4 system-ui;color:ButtonFace;background:ButtonText;border:1px solid ButtonText;border-radius:24px;cursor:pointer';
    const title = frame.title || '卡内应用';
    const label = open => {
      button.textContent = (open ? '收起' : '打开') + title;
      button.setAttribute('aria-expanded', String(open));
    };
    label(false);
    const style = frame.style.cssText, hidden = frame.hidden;
    button.addEventListener('click', event => {
      if (!event.isTrusted || !live(entry)) return;
      const open = button.getAttribute('aria-expanded') !== 'true';
      frame.hidden = open ? false : hidden;
      frame.style.cssText = open ? 'display:block!important;width:100%!important;height:var(--rph-group-height,720px)!important;border:0' : style;
      label(open);
      // Keep the running child and its port intact. Re-inserting an iframe reloads it.
      if (open && button.nextSibling !== frame) {
        if (container.moveBefore) container.moveBefore(frame, button.nextSibling);
        else frame.scrollIntoView({ block: 'center', inline: 'nearest' });
      }
    });
    container.prepend(button);
  }
  // A different live owner wins even if it later restores the old value.
  // Observe the issued area, not the chat. Paint drains only its own changes.
  const claimed = new WeakSet(), displaced = new WeakSet();
  const guard = area && new MutationObserver(changes => {
    for (const change of changes) {
      if (change.target === frames[0] || [...change.removedNodes].some(node => node === frames[0] || node === carrier || node === area)) {
        retire(); return;
      }
      if (!area.contains(change.target)) continue;
      for (let node = change.target; node !== area; node = node.parentNode) claimed.add(node);
      for (const node of change.removedNodes) displaced.add(node);
    }
  });
  if (area) {
    guard.observe(area, { childList: true, attributes: true, characterData: true, subtree: true });
    guard.observe(areaParent, { childList: true });
    guard.observe(carrier, { childList: true });
    guard.observe(frames[0], { attributes: true, attributeFilter: ['src', 'srcdoc', 'sandbox'] });
  }
  // Rebuild only inert typography. Dynamic HTML, attributes that dispatch
  // commands, controls and resource references never enter the live group.
  function paint(outlet, content) {
    if (!outlet || retired) return;
    const { node, rendered, parent, leaf } = outlet;
    if (parent) {
      if (!liveArea() || !area.contains(node) || node.parentNode !== parent || claimed.has(node)) return;
      // A section can move and return with the original leaf and parent intact.
      for (let part = node; part !== area; part = part.parentNode) if (displaced.has(part)) return;
      if (leaf) {
        if (node.childNodes.length !== 1 || node.firstChild !== leaf || typeof content !== 'string') return;
        leaf.data = content;
      } else if (typeof content === 'boolean') node.hidden = content;
      return;
    }
    if (!Array.isArray(content)) return;
    if (!container.contains(node) || node.childNodes.length !== rendered.length ||
        rendered.some((child, i) => child !== node.childNodes[i])) return;
    const append = (target, item) => {
      if (typeof item === 'string') { target.append(item); return; }
      if (!Array.isArray(item)) return;
      const [tag, classes, hidden, children] = item;
      if (typeof tag !== 'string' || !/^(?:p|div|br|span|b|strong|em|i|s|u|small|sub|sup|mark|ruby|rt|rp)$/.test(tag) ||
          !Array.isArray(children)) return;
      const part = document.createElement(tag);
      if (typeof classes === 'string') part.className = classes;
      if (hidden) part.hidden = true;
      for (const child of children) append(part, child);
      target.append(part);
    };
    const text = document.createDocumentFragment();
    for (const child of content) append(text, child);
    node.replaceChildren(text); outlet.rendered = [...node.childNodes];
  }
  const receive = event => {
    if (!event.isTrusted || event.origin !== 'null' || event.data?.type !== 'st.author-group.connect') return;
    const entry = issued.get(event.data.ticket) ?? nested.get(event.data.ticket), port = event.ports[0];
    if (!entry || entry.port || !port || !live(entry) || event.source !== entry.frame.contentWindow) return;
    entry.port = port;
    if (entry.textPort) port.postMessage({ application: true }, [entry.textPort]);
    port.onmessage = async ({ data }) => {
      if (!live(entry) || entry.port !== port) return;
      if (data?.notice) { onNotice?.(data.notice); return; }
      if (data?.blocked === 'blob-url' || data?.blocked === 'eval') {
        onBlocked?.('ST_PANEL_DYNAMIC_CODE'); return;
      }
      if (compatible && !entry.injector && data?.localUi === true) { offerLocal(entry); return; }
      if (data?.storageEdit) {
        // Selector copies remain read-only. A local edit cannot name a target
        // or borrow another panel's command or resource channel.
        const { op, key, value } = data.storageEdit;
        if (op === 'clear') entry.writeStorage?.({ op });
        else if (op === 'remove' && typeof key === 'string') entry.writeStorage?.({ op, key });
        else if (op === 'set' && typeof key === 'string' && typeof value === 'string') entry.writeStorage?.({ op, key, value });
        return;
      }
      if (entry.readOnly) return;
      if (entry.controller && typeof data?.formVisible === 'boolean') {
        const frame = entry.frame;
        if (data.formVisible && !entry.restore) {
          const initial = ['style', 'hidden', 'aria-hidden'].map(name => [name, frame.getAttribute(name)]);
          entry.restore = () => {
            for (const [name, value] of initial) {
              if (value === null) frame.removeAttribute(name); else frame.setAttribute(name, value);
            }
            entry.restore = undefined;
          };
          frame.hidden = false; frame.removeAttribute('aria-hidden');
          frame.style.cssText = 'display:block!important;position:fixed!important;inset:0!important;width:100%!important;height:100%!important;border:0;opacity:1!important;visibility:visible!important;pointer-events:auto!important;z-index:2147483647';
        } else if (!data.formVisible) entry.restore?.();
        return;
      }
      if (entry.plan && Number.isSafeInteger(data.outlet)) {
        paint(outlets[data.outlet], data.content);
        guard?.takeRecords();
        return;
      }
      if (entry.plan && Object.hasOwn(data, 'nestedTitle')) { offer(entry, data.nestedTitle, data.generation); return; }
      if (entry.plan && data.showNested && data.showNested === entry.generation) { requestOpen(entry); return; }
      if (entry.plan && data.closeNested && data.closeNested === entry.ticket) { close(entry); return; }
      if (entry.plan && entry.opening && data.generation === entry.generation && typeof data.nestedSource === 'string') {
        open(entry, data); return;
      }
      if (Object.hasOwn(data, 'localMessage')) {
        const injector = entry.injector;
        if (injector && nested.get(injector.ticket) === entry)
          injector.port.postMessage({ localMessage: data.localMessage, peer: injector.ticket });
        else if (entry.plan && data.peer === entry.ticket) {
          const child = nested.get(entry.ticket);
          if (child && live(child)) child.port?.postMessage({ localMessage: data.localMessage });
        }
        return;
      }
      if (typeof data?.height === 'string') {
        entry.frame.style.setProperty('height', data.height, data.priority === 'important' ? 'important' : '');
        return;
      }
      if (!Number.isSafeInteger(data?.id)) return;
      if (bookApi && typeof data.book === 'string') {
        try {
          const result = await bookApi.getWorldbook(data.book);
          if (live(entry) && entry.port === port) port.postMessage({ id: data.id, result });
        } catch (error) {
          if (live(entry) && entry.port === port) port.postMessage({ id: data.id, error: { code: error.code, message: error.message } });
        }
        return;
      }
      if (typeof data.command !== 'string') return;
      try { port.postMessage({ id: data.id, result: await triggerSlash(data.command) }); }
      catch (error) { port.postMessage({ id: data.id, error: { code: error.code, message: error.message } }); }
    };
    if (entry.readOnly) return;
    if (entry.injector) entry.injector.port.postMessage({ connected: entry.injector.ticket, generation: entry.injector.generation });
    if (bookName !== initialBook) port.postMessage({ bookName });
    if (updated) port.postMessage({ rows: latest });
    const size = viewport(entry);
    if (size.width !== initialViewport.width || size.height !== initialViewport.height)
      port.postMessage({ viewport: size, event: 'resize' });
    else if (size.control !== undefined) port.postMessage({ viewport: size });
  };
  const layout = area && new ResizeObserver(() => {
    const [entry] = issued.values();
    if (entry?.port && live(entry)) entry.port.postMessage({ viewport: viewport(entry) });
  });
  if (area) layout.observe(area);
  function retire() {
    if (retired) return;
    retired = true;
    guard.disconnect(); layout.disconnect();
    const [entry] = issued.values();
    if (entry?.port && live(entry)) entry.port.postMessage({ viewport: viewport(entry) });
  }
  const publishSize = event => {
    for (const entry of entries()) if (!entry.readOnly && live(entry))
      entry.port?.postMessage({ viewport: viewport(entry), event: event.type });
  };
  window.addEventListener('message', receive);
  window.addEventListener('resize', publishSize);
  window.addEventListener('orientationchange', publishSize);
  window.addEventListener('pagehide', () => {
    window.removeEventListener('message', receive);
    window.removeEventListener('resize', publishSize);
    window.removeEventListener('orientationchange', publishSize);
    guard?.disconnect(); layout?.disconnect();
    for (const entry of entries()) { entry.port?.close(); entry.port = null; }
    issued.clear(); nested.clear();
  }, { once: true });
  const refresh = () => {
    const currentBook = primary();
    if (currentBook !== bookName) {
      bookName = currentBook;
      for (const entry of issued.values()) if (!entry.readOnly && live(entry)) entry.port?.postMessage({ bookName });
    }
    const { rows, source: current } = project();
    if (area && (!source || !current || source.text !== current.text || !sameRecords(source.records, current.records))) retire();
    // A state-only publication (including a completed command) must not
    // rebuild selector copies or clone ledger text across every frame.
    if (rows.length === latest.length && rows.every(({ id, index, records }, i) => {
      const old = latest[i];
      return id === old.id && index === old.index && sameRecords(records, old.records);
    })) return;
    latest = rows; updated = true;
    for (const entry of entries()) if (!entry.readOnly && live(entry)) entry.port?.postMessage({ rows });
  };
  return { activate, refresh };
}
