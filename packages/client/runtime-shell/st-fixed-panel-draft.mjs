import { matchFixedChild } from '../../compatibility/st-compat/bridge/fixed-child-document.mjs';
import { historyInstaller } from './st-panel-history.mjs';

// These offsets belong to the unmodified projection. Read the encoded page
// before replacing any handlers; its own three offsets refer to decoded HTML.
export function prepareFixedPanelDraft(html, plan, token, history, interaction = false) {
  if (!plan && !history && !interaction) return { html, install: () => 'undefined' };
  const original = html;
  const marker = 'data-rph-action-' + token;
  const encoded = plan?.child && html.slice(...plan.child.range);
  const items = plan?.actions?.items ?? [];
  for (let i = items.length - 1; i >= 0; i--) {
    const { handler: [from, to] } = items[i];
    html = html.slice(0, from) + marker + '="' + i + '"' + html.slice(to);
  }
  return { html, install(parsed, json) {
    const child = plan?.child;
    let launcher;
    if (encoded) {
      const matches = [...parsed.querySelectorAll('[onclick]')].filter(node => node.getAttribute('onclick').includes(encoded));
      if (matches.length === 1) {
        const node = matches[0], start = node.getAttribute('onclick').indexOf(encoded);
        node.setAttribute(marker, 'launch');
        launcher = { start, length: encoded.length, slot: child.slot, draft: child.draft, close: child.close, closeName: child.closeName };
      }
    }
    const args = json({ marker, choices: items.map(item => item.text), launcher, interaction });
    return '(host, token) => (' + installFixedDraft.toString() + ')(host, token,' + args + ',' +
      (launcher ? matchFixedChild.toString() + ',' + installChild.toString() : 'undefined,undefined') + ',' +
      historyInstaller(original, history, parsed, json) + ')';
  } };
}

// Runs before the fixed child's own scripts. It can only offer the result or
// leave its own page, never invoke a parent command or request a state copy.
function installChild() {
  const { port1, port2 } = new MessageChannel();
  const post = port1.postMessage.bind(port1);
  parent.postMessage({ type: 'rph:fixed-child' }, '*', [port2]);
  let click;
  window.addEventListener('click', event => {
    click = event.isTrusted && document.visibilityState === 'visible' ? event : undefined;
  }, true);
  const active = () => click && click.eventPhase && click === window.event;
  Object.defineProperty(window, '__rphLocalResult', { value: Object.freeze({
    draft(text) {
      if (active() && typeof text === 'string' && text.trim()) post({ kind: 'result', text });
    },
    leave() { if (active()) post({ kind: 'leave' }); },
  }) });
  window.addEventListener('pagehide', () => port1.close(), { once: true });
}

// This function is embedded in the local author document before the original
// scripts run. The private port never becomes part of the author facade.
function installFixedDraft(host, token, { marker, choices, launcher, interaction }, matchChild, childScript, installHistory) {
  const { port1, port2 } = new MessageChannel();
  const post = port1.postMessage.bind(port1);
  host.postMessage({ type: 'st.author-panel', token, kind: 'fixed-picker' }, '*', [port2]);
  const controls = new Map(), children = new WeakSet();
  let button, source, launch, current, click;
  for (const node of document.querySelectorAll('[' + marker + ']')) {
    const value = node.getAttribute(marker);
    node.removeAttribute(marker);
    if (value === 'launch' && launcher) {
      button = node;
      source = node.getAttribute('onclick');
    } else if (choices[Number(value)]) controls.set(node, Number(value));
  }
  const visible = node => node.isConnected && document.visibilityState === 'visible' && node.getClientRects().length &&
    !node.closest('[inert],[hidden],[aria-hidden="true"],[aria-disabled="true"],:disabled') &&
    node.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
  window.addEventListener('click', event => {
    const node = event.target;
    if (controls.has(node)) {
      event.stopImmediatePropagation();
      event.preventDefault();
      const index = controls.get(node);
      if (event.isTrusted && visible(node) && !node.childElementCount && node.textContent.trim() === choices[index])
        post({ kind: 'choice', index });
    } else if (button && event.isTrusted && event.composedPath().includes(button) && visible(button) &&
        button.getAttribute('onclick') === source) launch = event;
    else if (interaction && event.isTrusted && visible(node)) click = event;
  }, true);
  window.addEventListener('pagehide', () => {
    click = launch = undefined;
    current?.port?.close();
    current = undefined;
    port1.close();
  }, { once: true });
  installHistory?.(host, token, post, children, visible);
  // The author's cancel button is a detached proxy. Its synthetic child click
  // can consume, but never mint, the trusted outer click while it is dispatching.
  const api = { ownsChild: frame => children.has(frame) };
  if (interaction === 'footer') api.propose = (field, before, value, expectedRevision) => {
    if (!click?.eventPhase || window.event !== click || document.visibilityState !== 'visible') return false;
    click = undefined;
    post({ kind: 'footer-state', field, before, value, expectedRevision });
    return true;
  };
  if (interaction === 'footer' || interaction === 'bound-row') {
    const isBoundRowItem = value => value && typeof value === 'object' && !Array.isArray(value) &&
      Object.keys(value).length === 4 && value.kind === 'interaction' &&
      Object.hasOwn(value, 'boundRow') && Object.hasOwn(value, 'text') && Object.hasOwn(value, 'expectedRevision');
    api.stage = (event, item) => {
      if (!click || event !== click || !click.eventPhase || window.event !== click || !event.isTrusted ||
          document.visibilityState !== 'visible' || !isBoundRowItem(item)) return;
      const captured = event;
      let consumed = false;
      return () => {
        if (consumed || click !== captured || captured.defaultPrevented ||
            document.visibilityState !== 'visible' || !visible(captured.target)) return;
        consumed = true;
        click = undefined;
        post(item);
      };
    };
  }
  if (interaction && interaction !== 'bound-row') api.choose = (text, receipt) => {
    if (!click?.eventPhase || document.visibilityState !== 'visible') return false;
    click = undefined;
    const item = text === undefined ? { kind: 'cancel' } : { kind: 'interaction', text };
    // Footer actions also have a pending result in the original page. Neither
    // the request id nor a revision asserted through postMessage proves a click.
    if (receipt) {
      item.expectedRevision = receipt.expectedRevision;
      if (receipt.requestId !== undefined) item.requestId = receipt.requestId;
    }
    post(item);
    return true;
  };
  if (!button) return api;
  const prototype = HTMLIFrameElement.prototype;
  const original = Object.getOwnPropertyDescriptor(prototype, 'srcdoc');
  const template = new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(
    atob(source.slice(launcher.start, launcher.start + launcher.length)), byte => byte.charCodeAt(0)));
  const policy = '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\'; style-src \'unsafe-inline\'; img-src data: blob:; media-src data: blob:; font-src data:; base-uri \'none\'; form-action \'none\'">';
  const bridge = policy + '<scr' + 'ipt>(' + childScript.toString() + ')();<' + '/script>';
  function prepare(frame, value) {
    if (!launch?.eventPhase || launch !== window.event || frame.isConnected || frame.hasAttribute('src') ||
        frame.hasAttribute('data-rph-local-nested') || !visible(button)) return;
    const data = matchChild(template, value, launcher.slot);
    if (!data) return;
    const exit = Object.getOwnPropertyDescriptor(window, launcher.closeName)?.value;
    if (typeof exit !== 'function') return;
    launch = undefined;
    let html = template;
    const edits = [[launcher.slot, data], [launcher.draft, 'window.__rphLocalResult.draft'], [launcher.close, 'window.__rphLocalResult.leave']];
    for (const [[start, end], text] of edits.sort((a, b) => b[0][0] - a[0][0])) html = html.slice(0, start) + text + html.slice(end);
    html = html.replace(/^\s*<!doctype\s+html\s*>(?:\s*<html\b[^>]*>\s*<head\s*>)?/i, prefix => prefix + bridge);
    frame.setAttribute('sandbox', 'allow-scripts');
    frame.setAttribute('referrerpolicy', 'no-referrer');
    current?.port?.close();
    children.add(frame);
    current = { frame, html, exit };
    return html;
  }
  Object.defineProperty(prototype, 'srcdoc', { ...original, set(value) {
    if (current?.frame === this) { current.port?.close(); current = undefined; }
    original.set.call(this, prepare(this, value) ?? value);
  } });
  window.addEventListener('message', event => {
    const entry = current;
    if (!entry || entry.port || !event.isTrusted || event.origin !== 'null' || event.source !== entry.frame.contentWindow ||
        event.data?.type !== 'rph:fixed-child' || event.ports.length !== 1) return;
    event.stopImmediatePropagation();
    const { frame, html, exit } = entry;
    entry.port = event.ports[0];
    entry.port.onmessage = ({ data }) => {
      if (current !== entry || !visible(frame) || frame.getAttribute('sandbox') !== 'allow-scripts' ||
          frame.getAttribute('srcdoc') !== html || Object.getOwnPropertyDescriptor(window, launcher.closeName)?.value !== exit) return;
      if (data?.kind === 'result' && typeof data.text === 'string' && data.text.trim()) post({ kind: 'result', text: data.text });
      if (data?.kind === 'leave') {
        entry.port.close();
        current = undefined;
        exit();
      }
    };
  }, true);
  return api;
}
