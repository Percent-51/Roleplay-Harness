import { fixedChildTemplateSource } from '../../compatibility/st-compat/author-state-map.mjs';
import { decodeHTMLAttribute } from '../../compatibility/st-compat/vendor/entities.mjs';

// Match the final DOM against the original offsets, before any author scripts
// run. In particular, a copy of the launcher in captured prose is ambiguous.
export function historyInstaller(html, plan, parsed, json) {
  if (!plan) return 'undefined';
  const literal = span => decodeHTMLAttribute(html.slice(...span).replace(/\r\n?/g, '\n'));
  const source = literal(plan.boot), handler = literal(plan.controls[0]);
  const slots = parsed.querySelectorAll('[data-boot]');
  const controls = [...parsed.querySelectorAll('[onclick]')].filter(node => node.getAttribute('onclick') === handler);
  if (slots.length !== 1 || slots[0].getAttribute('data-boot') !== source || controls.length !== plan.controls.length)
    return 'undefined';
  const settings = json({ handler, template: plan.template, reads: plan.reads });
  return '(host, token, post, children, visible) => (' + installHistory.toString() + ')(host, token, post, children, visible,' +
    settings + ',' + startHistory.toString() + ',' + json(fixedChildTemplateSource()) + ')';
}

// Embedded in the signed outer document. Its private port can ask only for
// the history already bound to this mount, never a caller-selected floor.
function installHistory(host, token, post, children, visible, { handler, template, reads }, start, renderer) {
  const slot = document.querySelector('[data-boot]');
  const boot = slot.getAttribute('data-boot');
  const controls = [...document.querySelectorAll('[onclick]')].filter(node => node.getAttribute('onclick') === handler);
  const prototype = HTMLIFrameElement.prototype;
  const descriptor = Object.getOwnPropertyDescriptor(prototype, 'srcdoc');
  const policy = (frames) => '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\'; style-src \'unsafe-inline\'; img-src data: blob:; media-src data: blob:; font-src data:; base-uri \'none\'; form-action \'none\'; frame-src ' + frames + '">';
  const encoded = boot.slice(...template);
  const edits = [...reads, [template[0] - 1, template[1] + 1, 'encoded']];
  let documentSource = boot;
  for (const [from, to, key] of edits.sort((a, b) => b[0] - a[0]))
    documentSource = documentSource.slice(0, from) + 'window.__rphHistory.' + key + documentSource.slice(to);
  let click, current, serial = 0, closed = false;
  const close = () => {
    closed = true;
    current?.frame.remove();
    current = undefined;
  };
  window.addEventListener('pagehide', close, { once: true });
  window.addEventListener('click', event => {
    const button = controls.find(node => event.composedPath().includes(node));
    click = !closed && event.isTrusted && button && visible(button) && button.getAttribute('onclick') === handler ? event : undefined;
  }, true);
  Object.defineProperty(prototype, 'srcdoc', { ...descriptor, set(value) {
    if (current?.frame === this) current = undefined;
    if (value !== boot) return descriptor.set.call(this, value);
    // This child is a reader, not a generic nested frame or an action source.
    this.setAttribute('sandbox', 'allow-scripts');
    this.setAttribute('referrerpolicy', 'no-referrer');
    children.add(this);
    if (!click?.eventPhase || click !== window.event || !slot.isConnected || slot.getAttribute('data-boot') !== boot ||
        this.parentElement !== slot || this.hasAttribute('src') || this.hasAttribute('data-rph-local-nested')) return;
    click = undefined;
    current = { frame: this, id: ++serial };
    post({ kind: 'history', id: serial });
  } });
  window.addEventListener('message', event => {
    const { source, data } = event;
    if (source !== host || data?.type !== 'st.author-panel-result' || data.token !== token || !data.historyRequest) return;
    event.stopImmediatePropagation();
    if (data.historyRequest === 'end') { close(); return; }
    if (!current || current.id !== data.historyRequest || current.delivered) return;
    current.delivered = true;
    const { frame } = current;
    if (!data.result || !visible(frame) || frame.parentElement !== slot || frame.hasAttribute('src') ||
        frame.hasAttribute('srcdoc') || frame.getAttribute('sandbox') !== 'allow-scripts' || slot.getAttribute('data-boot') !== boot) return;
    const ancestry = [];
    for (let node = slot; node && node !== document.body; node = node.parentElement) ancestry.push(node.className);
    const payload = JSON.stringify({ ...data.result, ancestry, encoded, innerPolicy: policy("'none'") }).replaceAll('<', '\\u003c');
    const bridge = '<scr' + 'ipt>(' + start.toString() + ')(' + payload + ',' + renderer + ');<' + '/script>';
    descriptor.set.call(frame, '<!doctype html><head>' + policy('about:') + '</head><body>' + bridge + documentSource);
  }, true);
  window.addEventListener('message', ({ source, origin, data }) => {
    if (current?.delivered && origin === 'null' && source === current.frame.contentWindow && data?.type === 'rph:history-height' &&
        Number.isFinite(data.height) && data.height > 0 && data.height <= 24000) current.frame.style.height = data.height + 'px';
  });
}

// This runs in a second opaque document. Its detached tree reproduces only the
// local position and class state; neither ancestor is a real host DOM node.
function startHistory({ chatIndex, panelIndex, chatHistory, ancestry, encoded, innerPolicy }, render) {
  const local = document.implementation.createHTMLDocument('');
  const app = local.createElement('div');
  app.id = 'app';
  const proxy = Object.freeze({ chatHistory: Object.freeze(chatHistory.map(Object.freeze)) });
  app._vnode = Object.freeze({ component: Object.freeze({ proxy }) });
  local.body.append(app);
  let row = local.createElement('div');
  row.dataset.chatIndex = String(chatIndex);
  row.dataset.panelIndex = String(panelIndex);
  app.append(row);
  for (const classes of ancestry.reverse()) {
    const parent = row;
    row = local.createElement('div');
    row.className = classes;
    parent.append(row);
  }
  const frame = local.createElement('div');
  row.append(frame);
  new MutationObserver(() => {
    if (/^\d+(?:\.\d+)?px$/.test(frame.style.height))
      parent.postMessage({ type: 'rph:history-height', height: parseFloat(frame.style.height) }, '*');
  }).observe(frame, { attributes: true, attributeFilter: ['style'] });
  const template = new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(atob(encoded), c => c.charCodeAt(0)));
  let rendered;
  const tools = Object.freeze({
    renderUiTemplateString(source, values) {
      if (source !== template) throw new TypeError('模板与本页声明不符');
      rendered = render(template, values);
      return rendered;
    },
    buildExecutableHtmlDocument(html) {
      if (typeof html !== 'string' || html !== rendered) throw new TypeError('请从当前模板重新打开');
      rendered = undefined;
      return '<!doctype html><head>' + innerPolicy + '<meta charset="utf-8"></head><body style="margin:0">' + html;
    },
  });
  const host = { document: local, MutationObserver };
  Object.defineProperty(window, '__rphHistory', { value: Object.freeze({ parent: host, frameElement: frame, encoded, tools }) });
  const prototype = HTMLIFrameElement.prototype;
  const descriptor = Object.getOwnPropertyDescriptor(prototype, 'srcdoc');
  Object.defineProperty(prototype, 'srcdoc', { ...descriptor, set(value) {
    this.setAttribute('sandbox', 'allow-scripts');
    this.setAttribute('referrerpolicy', 'no-referrer');
    descriptor.set.call(this, value);
  } });
}
