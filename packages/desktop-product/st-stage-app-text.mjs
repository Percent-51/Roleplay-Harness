import { authorAssetSpans, inlinePanelGroup } from '../compatibility/html-author-panels.mjs';
import { parseDisplayAttributes } from '../compatibility/play-display-regex.mjs';

// Match the detached selector document, not the other child frames which also
// receive local storage. Inspect the rule before it has any story captures.
export function isSelectorApplication(compiled, sourceEntryId) {
  const rules = compiled.rules.filter(rule => rule.id === sourceEntryId &&
    !rule.disabled && rule.enabled !== false && !rule.promptOnly);
  const [rule] = rules;
  if (rules.length !== 1 || typeof rule.replaceString !== 'string') return false;
  const group = inlinePanelGroup(rule.replaceString);
  if (group?.frames.length !== 1) return false;
  const tag = /^<iframe\b((?:[^<>"']|"[^"]*"|'[^']*')*)>/i.exec(group.frames[0].html);
  const attrs = tag && parseDisplayAttributes(tag[1]);
  if (!attrs || attrs.some(([name]) => name === 'sandbox') ||
      attrs.filter(([name]) => name === 'srcdoc').length !== 1) return false;
  return authorAssetSpans(group.shell).some(({ start, end }) => {
    const field = /^<textarea\b((?:[^<>"']|"[^"]*"|'[^']*')*)>/i.exec(group.shell.slice(start, end));
    return field && parseDisplayAttributes(field[1])?.some(([name, value]) => name === 'hidden' ||
      name === 'style' && /(?:^|;)\s*display\s*:\s*none\s*(?:!important\s*)?(?:;|$)/i.test(value));
  });
}

// Serialized into an issued, opaque application before its own scripts run.
// A port carries one application's typed requests. It is never a network proxy.
export function installApplicationText(protocol, endpoint) {
  const { settings, complete, installImages, parseImage } = protocol();
  const { apiUrl, imageReadOnly } = settings();
  const target = apiUrl + '/chat/completions';
  const other = window.fetch.bind(window);
  const failed = () => new TypeError('应用文本未送达，请在宿主中核对操作和用量');
  let nextId = 0, active, gesture = false, pictureGesture = false, illustratedReply = false, closed = false;
  const lookups = new Map();
  const disconnect = () => {
    closed = true;
    active?.reject(failed());
    for (const item of lookups.values()) item.reject(failed());
  };
  const ready = Promise.resolve(endpoint).then(port => {
    const post = port.postMessage.bind(port);
    port.onmessage = ({ data }) => {
      const lookup = lookups.get(data?.id);
      if (lookup) {
        if (typeof data.image === 'string' && /^data:image\/(?:png|jpeg|webp|gif);base64,/.test(data.image)) lookup.resolve(data.image);
        else lookup.reject(new TypeError('未取得这张图片，请检查配图设置和本次操作。'));
        return;
      }
      if (!active || data?.id !== active.id) return;
      try { active.resolve(complete(data.text, data.stream)); }
      catch { active.reject(failed()); }
    };
    port.addEventListener('close', disconnect, { once: true });
    return post;
  }).catch(disconnect);
  const arm = event => {
    if (!event.isTrusted || document.visibilityState !== 'visible' ||
        event.type === 'keydown' && (event.key !== 'Enter' || event.repeat || event.isComposing)) return;
    if (active) {
      active.interrupted = true;
      return;
    }
    gesture = pictureGesture = true;
    illustratedReply = false;
  };
  const leave = () => {
    gesture = pictureGesture = illustratedReply = false;
    active?.cancel();
    for (const item of lookups.values()) item.cancel();
  };
  const listen = window.addEventListener.bind(window);
  function bind() {
    listen('click', arm, true);
    listen('keydown', arm, true);
    listen('pagehide', leave);
  }
  bind();
  // Some applications inflate their document locally. document.open() removes
  // listeners from the Window as well, but does not change its JS realm.
  let root = document.documentElement;
  new MutationObserver(() => {
    if (root === document.documentElement) return;
    root = document.documentElement;
    leave();
    bind();
  }).observe(document, { childList: true });

  window.fetch = async (input, init) => {
    if (input !== target) return other(input, init);
    if (!gesture || active || closed || !navigator.userActivation?.isActive) throw failed();
    // Consume before any parsing, permission checks or await. In particular,
    // an application's own stream -> non-stream fallback is not a new action.
    gesture = pictureGesture = illustratedReply = false;
    if (init?.method !== 'POST' || typeof init.body !== 'string') throw failed();
    const { body, signal } = init;
    signal?.throwIfAborted();
    const id = ++nextId;
    let send;
    const reply = new Promise((resolve, reject) => {
      active = { id, resolve, reject, cancel() {
        send?.({ id, cancel: true });
        reject(new DOMException('已取消', 'AbortError'));
      } };
    });
    const cancel = active.cancel;
    try {
      signal?.addEventListener('abort', cancel, { once: true });
      ready.then(post => {
        if (closed || active?.id !== id) return;
        send = post;
        send({ id, body });
      }).catch(disconnect);
      const result = await reply;
      // A model reply may arrive after transient activation expires. Its
      // illustration still requires an independent image approval in the host.
      illustratedReply = !active.interrupted;
      return new Response(result.body, { headers: { 'content-type': result.contentType } });
    } finally {
      signal?.removeEventListener('abort', cancel);
      active = undefined;
    }
  };
  const loading = new Map();
  async function requestImage(image, readOnly, signal, inline) {
    if (closed) throw failed();
    signal?.throwIfAborted();
    const id = ++nextId;
    let send;
    const reply = new Promise((resolve, reject) => {
      lookups.set(id, { resolve, reject, cancel() {
        send?.({ id, cancel: true });
        reject(new DOMException('已取消', 'AbortError'));
      } });
    });
    const { cancel } = lookups.get(id);
    try {
      signal?.addEventListener('abort', cancel, { once: true });
      ready.then(post => {
        if (closed || !lookups.has(id)) return;
        send = post;
        post({ id, image, readOnly, inline });
      }).catch(disconnect);
      return await reply;
    } finally {
      signal?.removeEventListener('abort', cancel);
      lookups.delete(id);
    }
  }
  installImages?.(parseImage, (image, readOnly, signal, inserted) => {
    if (!signal && loading.has(image)) return loading.get(image);
    const mayAsk = !imageReadOnly && !readOnly && document.visibilityState === 'visible' &&
      (illustratedReply || pictureGesture && navigator.userActivation?.isActive);
    if (mayAsk) pictureGesture = illustratedReply = false;
    const inline = !imageReadOnly && inserted === true && illustratedReply && document.visibilityState === 'visible';
    const result = requestImage(image, !mayAsk, signal, inline);
    if (signal) return result;
    const shared = result.finally(() => loading.delete(image));
    loading.set(image, shared);
    return shared;
  });
}
