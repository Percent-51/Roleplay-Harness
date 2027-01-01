import { ST_PLAY_MESSAGE_ID } from './unified-play.mjs';

const PARTS = Object.freeze(['mes_reasoning', 'mes_text', 'mes_media_wrapper', 'mes_file_wrapper', 'mes_bias']);
const ACTION = 'native-message-event';
const PREFIX = '/__managed/unified-execution/';
const ROW_ATTRIBUTES = Object.freeze(['mesid', 'swipeid', 'ch_name', 'is_user', 'is_system', 'bookmark_link', 'force_avatar', 'timestamp', 'type', 'data-reasoning-state']);
const REASONING_ATTRIBUTES = Object.freeze(['data-state', 'data-type', 'data-duration', 'data-has-content']);
const WORK_CLICK = '.mes_img,.mes_file_open,.mes_file_delete,.mes_media_enlarge,.mes_media_delete,.mes_media_list,.mes_media_gallery,.mes_img_swipe_left,.mes_img_swipe_right';
const WORK_BUTTONS = WORK_CLICK.split(',').filter(selector => selector !== '.mes_img').join(',') + ',.mes_img_caption';
const fail = (code, message) => Object.assign(new Error(message), { code, retryable: false });
const same = (a, b) => a && b && a.workId === b.workId && a.sessionId === b.sessionId;
const checkable = node => node?.tagName === 'INPUT' && ['checkbox', 'radio'].includes(node.type);
function controlsIn(element, part, path = [], result = []) {
  if (!element) return result;
  if (['INPUT', 'SELECT', 'TEXTAREA'].includes(element.tagName)) {
    if (element.type === 'file') throw fail('ST_PLAY_RENDER_PORTAL_REQUIRED', 'Native file selection requires a portal; FileList cannot be copied as an input value');
    result.push({ part, path, value: String(element.value ?? ''),
      ...(checkable(element) && { checked: !!element.checked }),
      ...(element.tagName === 'SELECT' && element.multiple && {
        selectedIndices: Array.from(element.options).flatMap((option, index) => option.selected ? [index] : []),
      }) });
  }
  Array.from(element.children ?? []).forEach((child, index) => controlsIn(child, part, [...path, index], result));
  return result;
}
function passiveContent(element) {
  const serializedScript = element && [element, ...Array.from(element.querySelectorAll?.('*') ?? [])].some(node =>
    Array.from(node.attributes ?? []).some(attribute => /^on/i.test(attribute.name) ||
      (['href','src','action'].includes(attribute.name) && /^\s*javascript:/i.test(attribute.value))));
  if (element?.matches?.('iframe,script') || element?.querySelector('iframe,script') || serializedScript) {
    throw fail('ST_PLAY_RENDER_PORTAL_REQUIRED', 'This ST content contains an active extension iframe/script; a native portal adapter is required before unified rendering');
  }
}
function contentHTML(element) {
  if (!element) return '';
  if (!element.querySelectorAll?.('style').length) return element.innerHTML;
  // CSS text may contain a literal </style>. Serializing it directly and then
  // reparsing innerHTML would turn CSS strings into markup. Keep element paths
  // on a serialization-only clone; carry CSS separately through textContent.
  const copy = element.cloneNode(true);
  for (const style of copy.querySelectorAll('style')) style.textContent = '';
  return copy.innerHTML;
}
function stylePackets(styles) {
  return Array.from(styles).map(style => ({
    css: style.textContent, media: style.getAttribute('media') ?? '', disabled: !!style.sheet?.disabled,
  }));
}
function nativeEvent(window, root, payload, dispatchNativeEvent, reasoningActionsEnabled = false) {
  if (!payload || !['click', 'input', 'change', 'pointerup'].includes(payload.type) ||
      !Array.isArray(payload.path) || payload.path.length > 16 || !payload.path.every(value => Number.isInteger(value) && value >= 0 && value < 256)) {
    throw fail('ST_PLAY_RENDER_ACTION', 'Unsupported native ST work event');
  }
  let target = root;
  for (const index of payload.path) target = target?.children[index];
  if (!target) throw fail('ST_PLAY_RENDER_ACTION_STALE', 'Original ST event target is no longer present');
  if (target.closest?.('.mes_img_caption')) {
    throw fail('ST_PLAY_CAPTION_UNSUPPORTED', 'Native caption generation is not adapted; no caption request was executed');
  }
  if (!reasoningActionsEnabled && target.closest?.('.mes_reasoning_actions,.reasoning_edit_textarea')) {
    throw fail('ST_PLAY_REASONING_ACTION_UNSUPPORTED', 'Native reasoning management requires its original edit/copy/delete completion adapter; no operation was executed');
  }
  if (payload.type === 'pointerup') {
    if (!target.matches?.(reasoningActionsEnabled ? '.code-copy,.mes_reasoning_copy' : '.code-copy')) throw fail('ST_PLAY_RENDER_ACTION', 'Only an adapted original copy control accepts pointerup');
  } else if (payload.type !== 'click') {
    if (!['INPUT','SELECT','TEXTAREA'].includes(target.tagName) || typeof payload.value !== 'string') {
      throw fail('ST_PLAY_RENDER_ACTION', 'Native input event requires an original form control and text value');
    }
    if (target.tagName === 'SELECT' && target.multiple && (!Array.isArray(payload.selectedIndices) ||
        !payload.selectedIndices.every(index => Number.isInteger(index) && index >= 0 && index < target.options.length))) {
      throw fail('ST_PLAY_RENDER_ACTION', 'Native multiple-select event requires its selected option indices');
    }
    target.value = payload.value;
    if (checkable(target)) target.checked = !!payload.checked;
    if (target.tagName === 'SELECT' && target.multiple) {
      Array.from(target.options).forEach((option, index) => { option.selected = payload.selectedIndices.includes(index); });
    }
  } else if (checkable(target)) {
    if (typeof payload.checked !== 'boolean') throw fail('ST_PLAY_RENDER_ACTION', 'Native checkbox/radio click requires its observed checked state');
    // Native legacy-pre-activation runs before click listeners; do not toggle twice.
    if (target.type === 'checkbox') target.checked = !payload.checked;
  }
  const EventType = payload.type === 'click' ? window.MouseEvent : payload.type === 'pointerup' ? window.PointerEvent : window.Event;
  if (!EventType) throw fail('ST_PLAY_RENDER_ACTION', 'Original native pointer event API is unavailable');
  const event = new EventType(payload.type, { bubbles: true, cancelable: true });
  return dispatchNativeEvent ? dispatchNativeEvent(target, event) : target.dispatchEvent(event);
}

/** Before initialization: expose only the original topmost Popup, never settings or the stock client. */
export function installStNativeDialogSurface({ window, document, token, dispatchNativeEvent, uuid = () => globalThis.crypto.randomUUID() }) {
  if (typeof token !== 'string' || !token || !window?.addEventListener || !document?.querySelectorAll) {
    throw fail('ST_PLAY_RENDER_TICKET', 'Native dialog surface requires its dedicated document ticket');
  }
  const origin = window.location.origin, url = new URL(`${PREFIX}work.html`, origin);
  url.hash = new URLSearchParams({ workSurface: token }).toString();
  let source = null, dialog = null, html = null, revision = uuid();
  const requests = new Map();
  function render() {
    const next = Array.from(document.querySelectorAll('dialog.popup[open]')).at(-1) ?? window[Symbol.for('harness.helper.character-dialog-reader.v1')]?.pickDialog() ?? null;
    // Inspect control identity before reading HTML, attributes or current values.
    if (next?.querySelector('input[type="password"],input[autocomplete="current-password"],input[autocomplete="new-password"]') ||
        Array.from(next?.querySelectorAll('input,select,textarea') ?? []).some(control =>
          /api.?key|secret|password|token/i.test(`${control.id || ''} ${control.name || ''}`))) {
      throw fail('ST_PLAY_DIALOG_SENSITIVE', 'This native dialog requires a private input and cannot be mirrored to the player surface');
    }
    if (next?.querySelector('.cropper-container,canvas')) {
      throw fail('ST_PLAY_RENDER_PORTAL_REQUIRED', 'Native crop/canvas dialog interaction requires its original visual portal');
    }
    passiveContent(next);
    const controls = controlsIn(next, 'mes_text');
    const nextHTML = contentHTML(next);
    if (dialog !== next || html !== nextHTML) { dialog = next; html = nextHTML; revision = uuid(); }
    return { type: 'st-work-render', token, revision, dialog: true, dialogId: next?.getAttribute('data-id') ?? null,
      parts: Object.fromEntries(PARTS.map(part => [part, part === 'mes_text' ? html : ''])), controls,
      styles: stylePackets(next?.querySelectorAll('style') ?? []) };
  }
  function publish() {
    if (!source) return;
    try { source.postMessage(render(), origin); }
    catch (error) { source.postMessage({ type: 'st-work-error', token,
      error: { code: error.code || 'ST_PLAY_RENDER_ERROR', message: error.message } }, origin); }
  }
  function onMessage(event) {
    if (event.origin !== origin || event.data?.token !== token) return;
    let href; try { href = event.source?.location.href; } catch { return; }
    if (href !== url.href || (source && source !== event.source)) return;
    if (event.data.type === 'st-work-register') { source = event.source; publish(); return; }
    if (source !== event.source || event.data.type !== 'st-work-action') return;
    const { requestId, event: payload } = event.data;
    if (typeof requestId !== 'string' || !requestId) return;
    try {
      const fingerprint = JSON.stringify(payload), previous = requests.get(requestId);
      if (previous && previous.fingerprint !== fingerprint) throw fail('ST_PLAY_REQUEST_CONFLICT', 'Native dialog requestId was already used for another operation');
      if (previous?.error) throw previous.error;
      if (!requests.has(requestId)) {
        render();
        if (!dialog || payload?.part !== 'mes_text' || payload.revision !== revision) {
          throw fail('ST_PLAY_RENDER_ACTION_STALE', 'The original native dialog changed before this operation');
        }
        const record = { fingerprint }; requests.set(requestId, record);
        try {
          const result = nativeEvent(window, dialog, payload, dispatchNativeEvent);
          if (result?.then) {
            record.pending = Promise.resolve(result).then(() => {
              record.pending = null;
              source.postMessage({ type: 'st-work-action-ack', token, requestId, ok: true }, origin);
            }, error => {
              record.pending = null; record.error = error;
              source.postMessage({ type: 'st-work-action-ack', token, requestId, ok: false,
                error: { code: error.code || 'ST_PLAY_RENDER_ACTION', message: error.message } }, origin);
            }).finally(publish);
            return;
          }
        }
        catch (error) { record.error = error; throw error; }
      }
      if (previous?.pending) return; // No second dispatch/early ACK while original work is pending.
      source.postMessage({ type: 'st-work-action-ack', token, requestId, ok: true }, origin);
    } catch (error) { source.postMessage({ type: 'st-work-action-ack', token, requestId, ok: false,
      error: { code: error.code || 'ST_PLAY_RENDER_ACTION', message: error.message } }, origin); }
    publish();
  }
  window.addEventListener('message', onMessage);
  // Either sibling may initialize first. This is a registration handshake, not
  // an action retry, and contains only this dialog-surface ticket.
  for (let index = 0; index < (window.parent?.frames?.length ?? 0); index++) {
    window.parent.frames[index].postMessage({ type: 'st-work-execution-ready', token }, origin);
  }
  const observer = window.MutationObserver ? new window.MutationObserver(publish) : null;
  observer?.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true });
  window.addEventListener('harness-helper-character-dialog-change', publish);
  return () => { observer?.disconnect(); window.removeEventListener('message', onMessage); window.removeEventListener('harness-helper-character-dialog-change', publish); };
}

/** Execution realm: retain original formatter outputs/listeners, no second engine. */
export function createStNativeWorkRenderer({ window, document, getContext, loadHistory,
  dispatchNativeEvent, reasoningActionsEnabled = false,
  uuid = () => globalThis.crypto.randomUUID() }) {
  if (!window?.addEventListener || !document?.querySelector || typeof getContext !== 'function') {
    throw fail('ST_PLAY_RENDERER_REQUIRED', 'Original ST execution window, DOM and context are required');
  }
  if (reasoningActionsEnabled && typeof dispatchNativeEvent !== 'function') throw fail('ST_PLAY_RENDERER_REQUIRED', 'Native reasoning controls require their original Event completion observer');
  const origin = window.location.origin;
  let active = null, attached = false, observer = null, actionHandler = null, pendingActions = 0, matchesContext = null;
  let actionTail = Promise.resolve();
  const messages = new Map(), tokens = new Map();
  function current() {
    const context = getContext();
    if (!active || (matchesContext ? !matchesContext(context) :
      context.characters[context.characterId]?.avatar !== active.workId || context.chatId !== active.sessionId)) {
      throw fail('ST_PLAY_NATIVE_IDENTITY', 'ST work renderer no longer matches the original native session');
    }
    return context;
  }
  function nativeParts(messageId) {
    const context = current();
    const index = context.chat.findIndex(message => message.extra?.[ST_PLAY_MESSAGE_ID] === messageId);
    if (index < 0) throw fail('ST_PLAY_RENDER_MESSAGE', 'Original ST message is no longer in this session');
    const native = document.querySelector(`#chat .mes[mesid="${index}"]`);
    if (!native) throw fail('ST_PLAY_RENDER_NATIVE_DOM_PENDING', 'ST has not rendered this historical message; native loading is required');
    const parts = { nativeRow: native };
    for (const name of PARTS) {
      const element = name === 'mes_reasoning'
        ? native.querySelector('.mes_reasoning_details') ?? native.querySelector('.mes_reasoning')
        : native.querySelector(`.${name}`);
      passiveContent(element);
      parts[name] = { element, html: contentHTML(element) };
    }
    return parts;
  }
  function render(entry) {
    const parts = nativeParts(entry.messageId);
    const html = Object.fromEntries(PARTS.map(name => [name, parts[name].html]));
    const version = JSON.stringify([html, parts.mes_reasoning.element?.tagName === 'DETAILS']);
    if (version !== entry.version) { entry.version = version; entry.revision = uuid(); entry.html = html; }
    const row = parts.nativeRow;
    return { type: 'st-work-render', token: entry.token, messageId: entry.messageId,
      revision: entry.revision, parts: entry.html,
      reasoningActionsEnabled,
      chat: { showHiddenReasoning: document.querySelector('#chat')?.getAttribute?.('data-show-hidden-reasoning') ?? null },
      row: { classes: row.className || 'mes', blockClasses: row.querySelector('.mes_block')?.className || 'mes_block',
        attributes: Object.fromEntries(ROW_ATTRIBUTES.map(name => [name, row.getAttribute?.(name) ?? null])) },
      partStates: Object.fromEntries(PARTS.map(name => [name, {
        classes: parts[name].element?.className || name,
        style: parts[name].element?.getAttribute?.('style') ?? null,
        hidden: !!parts[name].element?.hidden,
        ...(name === 'mes_reasoning' && { tag: parts[name].element?.tagName === 'DETAILS' ? 'DETAILS' : 'DIV',
          open: !!parts[name].element?.open,
          attributes: Object.fromEntries(REASONING_ATTRIBUTES.map(attribute => [attribute, parts[name].element?.getAttribute?.(attribute) ?? null])) }),
      }])),
      styles: stylePackets(document.querySelectorAll?.('#chat style') ?? []),
      controls: PARTS.flatMap(name => controlsIn(parts[name].element, name)) };
  }
  function publish(entry) {
    if (!entry.source) return;
    try { entry.source.postMessage(render(entry), origin); }
    catch (error) {
      if (entry.nativeBusy && error.code === 'ST_PLAY_RENDER_NATIVE_DOM_PENDING') {
        entry.source.postMessage({ type: 'st-work-pending', token: entry.token }, origin);
      } else entry.source.postMessage({ type: 'st-work-error', token: entry.token,
        error: { code: error.code || 'ST_PLAY_RENDER_ERROR', message: error.message } }, origin);
    }
  }
  function onMessage(event) {
    const data = event.data;
    if (!attached || event.origin !== origin || !data || !tokens.has(data.token)) return;
    const entry = tokens.get(data.token);
    if (data.type === 'st-work-register') {
      let href;
      try { href = event.source?.location.href; } catch { return; }
      if (href !== entry.url || (entry.source && entry.source !== event.source)) return;
      entry.source = event.source; publish(entry); return;
    }
    if (data.type !== 'st-work-action' || entry.source !== event.source || !actionHandler) return;
    if (typeof data.requestId !== 'string' || !data.requestId) return;
    const request = { ...active, requestId: data.requestId, actionId: ACTION,
      payload: { ...data.event, messageId: entry.messageId } };
    pendingActions++;
    actionTail = actionTail.then(async () => {
      try {
        await actionHandler(request);
        entry.source.postMessage({ type: 'st-work-action-ack', token: entry.token, requestId: data.requestId, ok: true }, origin);
      } catch (error) {
        entry.source.postMessage({ type: 'st-work-action-ack', token: entry.token, requestId: data.requestId, ok: false,
          error: { code: error?.code || 'ST_PLAY_RENDER_ACTION', message: error?.message || String(error) } }, origin);
      } finally { pendingActions--; }
      publish(entry);
    });
    // Source navigation can throw while replying; clear the chain without
    // repeating an already executed native event or creating an unhandled task.
    actionTail = actionTail.catch(() => {});
  }
  return {
    async attach(identity, matchNativeContext = null) {
      if (!same(active, identity)) { messages.clear(); tokens.clear(); }
      active = { workId: identity.workId, sessionId: identity.sessionId };
      matchesContext = matchNativeContext;
      const missingDOM = context => context.chat.some((message, index) => !document.querySelector(`#chat .mes[mesid="${index}"]`));
      const context = current();
      if (missingDOM(context)) {
        if (typeof loadHistory === 'function') await loadHistory(context.chat.length);
        if (missingDOM(current())) throw fail('ST_PLAY_RENDER_NATIVE_DOM_PENDING', 'Original ST history loading did not provide all native message nodes');
      }
      if (attached) return;
      attached = true; window.addEventListener('message', onMessage);
      const chat = document.querySelector('#chat');
      if (window.MutationObserver && chat) {
        observer = new window.MutationObserver(() => { for (const entry of messages.values()) publish(entry); });
        observer.observe(chat, { childList: true, subtree: true, characterData: true, attributes: true });
      }
    },
    surface: () => null,
    actions: () => [], // No fake empty-argument button in the public toolbar.
    supportsAction: input => input.actionId === ACTION,
    setActionHandler(handler) { actionHandler = handler; },
    messageSurface(message, { nativeBusy = false } = {}) {
      current();
      const messageId = message.extra?.[ST_PLAY_MESSAGE_ID];
      if (typeof messageId !== 'string' || !messageId) throw fail('ST_PLAY_RENDER_MESSAGE', 'Native stable message ID is required');
      let entry = messages.get(messageId);
      if (!entry) {
        const token = uuid(), url = new URL(`${PREFIX}work.html`, origin);
        url.hash = new URLSearchParams({ workSurface: token }).toString();
        entry = { messageId, token, url: url.href, source: null, version: null, revision: null };
        messages.set(messageId, entry); tokens.set(token, entry);
      }
      entry.nativeBusy = nativeBusy;
      // Native Send saves an appended message before addOneMessage creates its
      // DOM. Keep that live gap distinct from unavailable idle/history content.
      try { render(entry); }
      catch (error) { if (!nativeBusy || error.code !== 'ST_PLAY_RENDER_NATIVE_DOM_PENDING') throw error; }
      if (entry.source) publish(entry);
      return { kind: 'frame', url: entry.url, title: 'ST作品内容' };
    },
    async action({ payload }) {
      if (!payload || !['click', 'input', 'change', 'pointerup'].includes(payload.type) || !PARTS.includes(payload.part) ||
          !Array.isArray(payload.path) || payload.path.length > 16 || !payload.path.every(value => Number.isInteger(value) && value >= 0 && value < 256)) {
        throw fail('ST_PLAY_RENDER_ACTION', 'Unsupported native ST work event');
      }
      const entry = messages.get(payload.messageId);
      if (!entry || render(entry).revision !== payload.revision) throw fail('ST_PLAY_RENDER_ACTION_STALE', 'ST message changed before this event; read its current surface');
      await nativeEvent(window, nativeParts(payload.messageId)[payload.part].element, payload, dispatchNativeEvent, reasoningActionsEnabled);
    },
    async detach() {
      if (pendingActions) throw fail('ST_PLAY_BUSY', 'ST work has an accepted surface event awaiting its native result');
      attached = false; observer?.disconnect(); observer = null;
      window.removeEventListener('message', onMessage);
      // Retain stable URLs/windows for same-session reattach after native refusal.
      return { status: 'closed' };
    },
  };
}

/** Work-only realm: no native settings, transcript store or model API. */
export function installStWorkSurface({ window, document }) {
  const token = new URLSearchParams(window.location.hash.slice(1)).get('workSurface');
  if (!token) throw fail('ST_PLAY_RENDER_TICKET', 'ST work surface ticket is missing');
  const origin = window.location.origin;
  let execution = null, revision = null, errorKind = null, empty = true, dialogMode = false, dialogId = null, reasoningActionsEnabled = false;
  const pendingActions = new Map();
  let actionOrder = 0, settledActionOrder = 0;
  const parentOrigin = window.location.ancestorOrigins?.[0];
  const error = (value, kind) => {
    const element = document.getElementById('st-work-error');
    errorKind = kind;
    element.textContent = `${value.code || 'ST_PLAY_RENDER_ERROR'}：${value.message}`; element.hidden = false;
  };
  const resize = () => {
    if (parentOrigin && parentOrigin !== 'null') window.parent.postMessage({ type: 'runtime-surface-resize',
      height: empty && document.getElementById('st-work-error').hidden ? 0 : Math.ceil(document.body.scrollHeight) }, parentOrigin);
  };
  function onMessage(event) {
    const data = event.data;
    if (event.origin !== origin || data?.token !== token) return;
    if (execution && execution !== event.source) return;
    // Only the dedicated original execution document can supply the content.
    let location;
    try { location = new URL(event.source.location.href); } catch { return; }
    if (location.origin !== origin || !['/', '/index.html'].includes(location.pathname) || location.searchParams.get('unifiedExecution') !== '1') return;
    execution ??= event.source;
    if (data.type === 'st-work-execution-ready') {
      execution.postMessage({ type: 'st-work-register', token }, origin);
    } else if (data.type === 'st-work-pending') {
      const pending = document.getElementById('st-work-pending');
      if (pending) { pending.hidden = false; pending.textContent = 'ST原生消息正在渲染…'; }
      revision = null; empty = false; resize();
    } else if (data.type === 'st-work-render') {
      if (!data.parts || !PARTS.every(name => typeof data.parts[name] === 'string') || typeof data.revision !== 'string') return;
      if (data.styles !== undefined && (!Array.isArray(data.styles) || !data.styles.every(style =>
          typeof style.css === 'string' && typeof style.media === 'string' && typeof style.disabled === 'boolean'))) return;
      // Native /buttons changes a class on its existing choice. Our HTML mirror
      // replaces that node, so preserve only its exact native Popup/choice pair.
      const focusedChoice = dialogMode && document.activeElement?.matches?.('.menu_button.toggleable[data-toggle-value]')
        ? document.activeElement : null;
      const focus = focusedChoice && typeof dialogId === 'string' && data.dialog === true && data.dialogId === dialogId
        ? { node: focusedChoice, value: focusedChoice.dataset.toggleValue } : null;
      revision = data.revision;
      const pending = document.getElementById('st-work-pending');
      if (pending) pending.hidden = true;
      dialogMode = data.dialog === true;
      dialogId = dialogMode && typeof data.dialogId === 'string' ? data.dialogId : null;
      reasoningActionsEnabled = data.reasoningActionsEnabled === true;
      empty = !PARTS.some(name => data.parts[name].trim());
      const chatRoot = document.getElementById('chat');
      if (chatRoot) {
        if (typeof data.chat?.showHiddenReasoning === 'string') chatRoot.setAttribute('data-show-hidden-reasoning', data.chat.showHiddenReasoning);
        else chatRoot.removeAttribute('data-show-hidden-reasoning');
      }
      for (const name of PARTS) {
        let element = document.getElementById(`st-work-${name}`);
        const state = data.partStates?.[name];
        if (name === 'mes_reasoning' && ((state?.tag === 'DETAILS' && element.tagName !== 'DETAILS') ||
            (state?.tag === 'DIV' && element.tagName === 'DETAILS'))) {
          const replacement = document.createElement(state.tag.toLowerCase());
          replacement.id = element.id; replacement.dataset.stWorkPart = name;
          element.replaceWith(replacement); element = replacement;
        }
        if (element.dataset.nativeHTML !== data.parts[name]) {
          element.innerHTML = data.parts[name]; element.dataset.nativeHTML = data.parts[name];
        }
        element.className = typeof state?.classes === 'string' ? state.classes : name;
        if (typeof state?.style === 'string') element.setAttribute('style', state.style);
        else element.removeAttribute?.('style');
        if (typeof state?.hidden === 'boolean') element.hidden = state.hidden;
        if (name === 'mes_reasoning' && state?.tag === 'DETAILS') {
          element.open = state.open === true;
          for (const attribute of REASONING_ATTRIBUTES) {
            if (typeof state.attributes?.[attribute] === 'string') element.setAttribute(attribute, state.attributes[attribute]);
            else element.removeAttribute(attribute);
          }
        }
      }
      const row = document.getElementById('st-work-message'), block = document.getElementById('st-work-message-block');
      if (row && block) {
        row.className = typeof data.row?.classes === 'string' ? data.row.classes : 'mes';
        block.className = typeof data.row?.blockClasses === 'string' ? data.row.blockClasses : 'mes_block';
        for (const name of ROW_ATTRIBUTES) {
          const value = data.row?.attributes?.[name];
          if (typeof value === 'string') row.setAttribute(name, value); else row.removeAttribute(name);
        }
      }
      const styleContext = document.getElementById('st-work-style-context');
      const styles = data.styles ?? [], styleVersion = JSON.stringify(styles);
      if (styleContext && styleContext.dataset.nativeStyles !== styleVersion) {
        styleContext.replaceChildren(...styles.map(style => {
          const element = document.createElement('style'); element.textContent = style.css; element.media = style.media; return element;
        }));
        styles.forEach((style, index) => { if (styleContext.children[index].sheet) styleContext.children[index].sheet.disabled = style.disabled; });
        styleContext.dataset.nativeStyles = styleVersion;
      }
      for (const control of data.controls ?? []) {
        if (!PARTS.includes(control.part) || !Array.isArray(control.path)) continue;
        let target = document.getElementById(`st-work-${control.part}`);
        for (const index of control.path) target = target?.children?.[index];
        if (!target || !['INPUT', 'SELECT', 'TEXTAREA'].includes(target.tagName)) continue;
        if (target.value !== control.value) target.value = control.value;
        if (checkable(target)) target.checked = control.checked;
        if (target.tagName === 'SELECT' && target.multiple && Array.isArray(control.selectedIndices)) {
          Array.from(target.options).forEach((option, index) => { option.selected = control.selectedIndices.includes(index); });
        }
      }
      for (const control of document.querySelectorAll?.('[data-result]:not(input):not(textarea):not(select)') ?? []) {
        control.setAttribute('role', 'button'); control.tabIndex = 0;
        if (!control.textContent.trim() && control.title) control.textContent = control.title;
      }
      for (const control of document.querySelectorAll?.(`${WORK_BUTTONS},.code-copy`) ?? []) {
        control.setAttribute('role', 'button'); control.tabIndex = 0;
        if (control.title) {
          control.setAttribute('aria-label', control.title);
          if (!control.textContent.trim()) control.textContent = control.title;
        }
      }
      if (dialogMode) for (const control of document.querySelectorAll?.('.menu_button') ?? []) {
        control.setAttribute('role', 'button'); control.tabIndex = 0;
        if (control.title) control.setAttribute('aria-label', control.title);
        if (control.classList.contains('toggleable')) control.setAttribute('aria-pressed', String(control.classList.contains('toggled')));
      }
      if (focus && !focus.node.isConnected) {
        const choices = Array.from(document.querySelectorAll('.menu_button.toggleable[data-toggle-value]'))
          .filter(control => control.dataset.toggleValue === focus.value);
        if (choices.length === 1) choices[0].focus({ preventScroll: true });
      }
      for (const control of document.querySelectorAll?.('.mes_reasoning_header,.mes_reasoning_actions > div') ?? []) {
        control.setAttribute('role', 'button'); control.tabIndex = 0;
        if (control.title) {
          control.setAttribute('aria-label', control.title);
          if (!control.textContent.trim()) control.textContent = control.title;
        }
      }
      if (errorKind === 'render') {
        document.getElementById('st-work-error').hidden = true; errorKind = null;
      }
      resize();
    } else if (data.type === 'st-work-error') error(data.error, 'render');
    else if (data.type === 'st-work-action-ack') {
      const order = pendingActions.get(data.requestId);
      if (order === undefined) return;
      pendingActions.delete(data.requestId);
      // Completion order is not player intent order. An older result cannot
      // replace a newer settled failure or success, nor claim its recovery.
      if (order < settledActionOrder) return;
      settledActionOrder = order;
      if (!data.ok) error(data.error, 'action');
      else if (errorKind === 'action') { document.getElementById('st-work-error').hidden = true; errorKind = null; }
      resize();
    }
  }
  function onEvent(event) {
    if (!execution || !revision || event.isTrusted !== true) return;
    if (event.target.closest?.('.mes_img_caption')) {
      event.preventDefault?.();
      error(fail('ST_PLAY_CAPTION_UNSUPPORTED', 'Native caption generation is not adapted; no caption request was executed'), 'action');
      resize(); return;
    }
    if (!reasoningActionsEnabled && event.target.closest?.('.mes_reasoning_actions,.reasoning_edit_textarea')) {
      event.preventDefault?.();
      error(fail('ST_PLAY_REASONING_ACTION_UNSUPPORTED', 'Native reasoning edit/copy/delete controls are not yet adapted; no operation was executed'), 'action');
      resize(); return;
    }
    const reasoningHeader = event.target.closest?.('.mes_reasoning_header');
    if (event.type === 'click' && event.target.closest?.('.mes_reasoning_summary')) event.preventDefault?.();
    // Ordinary author details stay local. The ST reasoning header instead needs
    // its original no-content guard and the original details default action.
    if (event.type === 'click' && event.target.closest?.('summary') && !reasoningHeader &&
        !(reasoningActionsEnabled && event.target.closest?.('.mes_reasoning_actions'))) return;
    // Native click dispatch produces these two events in the execution realm.
    // Forwarding this surface's own default-activation events duplicates them.
    if (checkable(event.target) && event.type !== 'click') return;
    const copyControl = event.target.closest?.(reasoningActionsEnabled ? '.code-copy,.mes_reasoning_copy' : '.code-copy');
    if (copyControl && event.type === 'click') return; // Original copy is pointerup, not two actions.
    if (event.type === 'pointerup' && !copyControl) return;
    const root = event.target.closest?.('[data-st-work-part]');
    if (!root) return;
    const path = []; let node = event.target;
    while (node && node !== root) {
      path.unshift(Array.from(node.parentElement.children).indexOf(node)); node = node.parentElement;
    }
    if (!node || path.length > 16) return;
    if (event.type === 'click' && !(reasoningHeader || event.target.closest?.(`button,input,select,textarea,[role="button"],[data-result],${WORK_CLICK}`) ||
        (dialogMode && event.target.closest?.('.menu_button')))) return;
    const requestId = window.crypto.randomUUID();
    pendingActions.set(requestId, ++actionOrder);
    execution.postMessage({ type: 'st-work-action', token, requestId, event: {
      type: event.type, part: root.dataset.stWorkPart, path, revision,
      ...(event.type === 'click' && checkable(event.target) && { checked: !!event.target.checked }),
      ...(['input', 'change'].includes(event.type) && { value: String(event.target.value ?? ''), checked: !!event.target.checked }),
      ...(event.target.tagName === 'SELECT' && event.target.multiple && {
        selectedIndices: Array.from(event.target.options).flatMap((option, index) => option.selected ? [index] : []),
      }),
    } }, origin);
  }
  window.addEventListener('message', onMessage);
  for (const type of ['click','input','change','pointerup']) document.addEventListener(type, onEvent);
  function onKey(event) {
    if (!['Enter', ' '].includes(event.key) || ['INPUT', 'SELECT', 'TEXTAREA'].includes(event.target.tagName) ||
        !(event.target.closest?.('[data-result]') || event.target.closest?.(`${WORK_BUTTONS},.code-copy,.mes_reasoning_header,.mes_reasoning_actions`) ||
          (dialogMode && event.target.closest?.('.menu_button')))) return;
    event.preventDefault();
    onEvent({ type: event.target.closest?.(reasoningActionsEnabled ? '.code-copy,.mes_reasoning_copy' : '.code-copy') ? 'pointerup' : 'click', isTrusted: event.isTrusted, target: event.target });
  }
  document.addEventListener('keydown', onKey);
  // Window references are available through cross-origin parent.frames; no
  // access to the public parent's DOM or state is attempted. Target is exact ST
  // origin. Only the execution sibling recognizes this per-message ticket.
  for (let i = 0; i < window.parent.frames.length; i++) {
    window.parent.frames[i].postMessage({ type: 'st-work-register', token }, origin);
  }
  const observer = window.ResizeObserver ? new window.ResizeObserver(resize) : null;
  observer?.observe(document.body); resize();
  return () => {
    observer?.disconnect(); window.removeEventListener('message', onMessage);
    for (const type of ['click','input','change','pointerup']) document.removeEventListener(type, onEvent);
    document.removeEventListener('keydown', onKey);
  };
}

export function buildStWorkSurfaceDocument() {
  return `<!doctype html><html><head><meta charset="utf-8"><base href="/">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>ST作品内容</title>
<style>html,body{margin:0;width:100%;height:auto;background:transparent;color:inherit;font:inherit;overflow-wrap:anywhere}
body{font:16px/1.65 system-ui,sans-serif;color:#dedbd4}.mes_text{white-space:normal}img,video{max-width:100%;height:auto}audio{max-width:100%}
pre{white-space:pre-wrap}button,input,select,textarea{font:inherit}#st-work-error{padding:.7rem;color:#ffb6a9;border-left:3px solid currentColor}
.popup-body{padding:1rem}.popup-controls{display:flex;flex-wrap:wrap;gap:.6rem;margin-top:1rem}
.popup-controls .menu_button,.popup-button-close{cursor:pointer;padding:.5rem .8rem;border:1px solid currentColor;border-radius:.3rem}
.popup-input{box-sizing:border-box;width:100%;color:inherit;background:transparent}.popup [hidden]{display:none}
.menu_button.toggleable[aria-pressed]{cursor:pointer;padding:.5rem .8rem;border:1px solid #8e8c86;border-radius:.3rem;margin:.35rem 0}
.menu_button.toggleable[aria-pressed]::before{display:inline-block;width:1.4em;content:'○';font-family:system-ui,sans-serif}
.menu_button.toggleable[aria-pressed="true"]{border-color:#a7d8ad;background:rgba(167,216,173,.12)}
.menu_button.toggleable[aria-pressed="true"]::before{content:'✓';color:#a7d8ad}
.menu_button.toggleable[aria-pressed]:focus-visible{outline:2px solid currentColor;outline-offset:3px}
/* Fixed ST style.css reasoning visibility selectors; keep the native details state. */
.mes:not(.reasoning) .mes_reasoning_details,
.mes_reasoning_details:not([open]) .mes_reasoning_actions,
.mes_reasoning_details:has(.reasoning_edit_textarea) .mes_reasoning,
.mes_reasoning_details:has(.reasoning_edit_textarea) .mes_reasoning_header,
.mes_reasoning_details:has(.reasoning_edit_textarea) .mes_reasoning_actions .mes_button:not(.edit_button),
.mes_reasoning_details:not(:has(.reasoning_edit_textarea)) .mes_reasoning_actions .edit_button,
.mes_reasoning_details:not([data-has-content="true"]) .mes_reasoning_arrow,
.mes_reasoning_details:not([data-has-content="true"]) .mes_reasoning,
.mes_reasoning_details:not([data-has-content="true"]) .mes_reasoning_copy{display:none}
#chat:not([data-show-hidden-reasoning="true"]) .mes_reasoning_details:not([data-has-content="true"]):not(:has(.reasoning_edit_textarea)){display:none}
.mes_reasoning_header{cursor:pointer}
[data-result]:focus-visible{outline:2px solid currentColor;outline-offset:3px}</style>
</head><body><div id="st-work-error" role="alert" hidden></div><div id="st-work-pending" role="status" hidden></div>
<div id="chat"><div id="st-work-message" class="mes"><div id="st-work-message-block" class="mes_block">
${PARTS.map(name => `<div id="st-work-${name}" class="${name}" data-st-work-part="${name}"></div>`).join('\n')}
</div></div></div><div id="st-work-style-context" hidden></div>
<script type="module">import { installStWorkSurface } from '${PREFIX}unified-work-renderer.mjs';installStWorkSurface({window,document});</script>
</body></html>`;
}
