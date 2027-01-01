export const HELPER_CHARACTER_DIALOG_READER = 'harness.helper.character-dialog-reader.v1';
export const HELPER_CHARACTER_DIALOG_CHANGE = 'harness-helper-character-dialog-change';

/** 一个原Helper执行副本的确认registry；只有reader公开，登记由原P7私闭包调用。 */
export function createHelperCharacterConfirmationRegistry({ window, document, getContext,
  readRuntimeBinding, subscribeRuntimeBinding, approvedWorkIds, uuid = () => window.crypto.randomUUID() }) {
  const fail = message => Object.assign(new Error(message), { code: 'ST_HELPER_CONFIRMATION_STALE' });
  if (!window?.addEventListener || !document || typeof getContext !== 'function' || typeof readRuntimeBinding !== 'function'
    || typeof subscribeRuntimeBinding !== 'function' || !Array.isArray(approvedWorkIds) || !approvedWorkIds.length)
    throw fail('Explicit original Helper document, binding and approved work IDs required');
  const approved = new Set(approvedWorkIds), records = new Set(), roots = new WeakMap();
  const symbol = Symbol.for('harness.helper.character-dialog-reader.v1');
  if (Object.getOwnPropertyDescriptor(window, symbol)) throw fail('Original Helper confirmation reader already installed');
  let retired = false;
  const changed = () => window.dispatchEvent(new window.Event('harness-helper-character-dialog-change'));
  function identity() {
    const context = getContext();
    return { workId: context.characters?.[context.characterId]?.avatar, sessionId: context.chatId };
  }
  function live(record, requireReady = true) {
    if (retired || record.retired) return false;
    const current = identity(), binding = readRuntimeBinding();
    if (current.workId !== record.workId || current.sessionId !== record.sessionId
      || binding && (binding.retired || binding.workId !== record.workId || binding.sessionId !== record.sessionId)
      || !binding && record.managedDocumentId) { retire(record); return false; }
    if (!binding || typeof binding.managedDocumentId !== 'string' || !binding.managedDocumentId) return !requireReady;
    record.managedDocumentId ??= binding.managedDocumentId;
    if (record.managedDocumentId !== binding.managedDocumentId) { retire(record); return false; }
    return true;
  }
  function elementFrom(vnode) {
    const found = new Set();
    const walk = node => {
      if (!node || typeof node !== 'object') return;
      if (node.el?.matches?.('.vfm.TH-popup[role="dialog"]')) found.add(node.el);
      if (node.component?.subTree) walk(node.component.subTree);
      if (Array.isArray(node.children)) node.children.forEach(walk);
    };
    walk(vnode);
    if (found.size !== 1) throw fail('Original Helper Popup vnode root missing or ambiguous');
    return [...found][0];
  }
  function unchanged(record) {
    consumeMutations(record, record.observer?.takeRecords() ?? []);
    if (record.retired) return false;
    const valid = record.root?.ownerDocument === document && record.root?.isConnected
      && record.content?.ownerDocument === document && record.content?.isConnected && record.root.contains(record.content)
      && roots.get(record.root) === record && record.content.innerHTML === record.html
      && [...record.content.querySelectorAll('button')].length === record.buttons.length
      && [...record.content.querySelectorAll('button')].every((button, i) => button === record.buttons[i] && button.ownerDocument === document);
    if (!valid && record.content) retire(record);
    return valid;
  }
  function consumeMutations(record, mutations) {
    if (record.retired) return;
    const changedContent = mutations.some(mutation => record.content && (mutation.target === record.content || record.content.contains(mutation.target))
      || [...mutation.removedNodes].some(node => record.ancestors.has(node) || node.contains?.(record.root)
        || record.content && (node === record.content || node.contains?.(record.content))));
    if (changedContent) retire(record);
  }
  function bind(record, vnode) {
    if (!live(record, false)) throw fail('Original Helper confirmation changed before mounting');
    const root = elementFrom(vnode);
    if (root.ownerDocument !== document || !root.isConnected) throw fail('Original Helper Popup left its document');
    if (record.root && record.root !== root || roots.has(root) && roots.get(root) !== record)
      throw fail('Original Helper confirmation root changed ownership');
    record.root = root; roots.set(root, record);
    record.ancestors = new Set();
    for (let node = root; node; node = node.parentNode) record.ancestors.add(node);
    // 原VFM先挂根，nextTick才挂content；只等这个已认领根，基准只建立一次。
    const capture = () => {
      if (record.retired) return;
      consumeMutations(record, record.observer.takeRecords());
      if (!live(record, false) || record.content) return;
      if (root.ownerDocument !== document || !root.isConnected) { retire(record); return; }
      const contents = root.querySelectorAll('.vfm__content > .popup[role="dialog"][aria-modal="true"]');
      if (!contents.length) return;
      if (contents.length !== 1) { retire(record); throw fail('Original Helper Popup content ambiguous'); }
      record.content = contents[0];
      record.id = 'helper-character-confirm-' + uuid();
      record.content.setAttribute('data-id', record.id);
      record.html = record.content.innerHTML;
      record.buttons = [...record.content.querySelectorAll('button')];
      if (record.buttons.length !== 2) { retire(record); throw fail('Original Helper confirm/cancel buttons changed'); }
      // 保留准确原节点的变更历史；同tick恢复不能抹去撤权事实。
      record.observer.observe(record.content, { childList: true, subtree: true, characterData: true, attributes: true });
      changed();
    };
    record.observer = new window.MutationObserver(mutations => { consumeMutations(record, mutations); capture(); });
    record.observer.observe(root, { childList: true, subtree: true });
    // 从首根认领起观察原祖先移除，包含body自身；只认已有vnode链。
    for (const ancestor of record.ancestors) if (ancestor !== root) record.observer.observe(ancestor, { childList: true });
    capture();
  }
  function retire(record) {
    if (record.retired) return;
    record.retired = true; records.delete(record);
    record.observer?.disconnect(); record.observer = null;
    if (record.root) roots.delete(record.root);
    changed();
  }
  function open(originalUseModal, avatar, options) {
    if (typeof originalUseModal !== 'function') throw fail('Original useModal required');
    if (!approved.has(avatar)) return originalUseModal(options);
    const current = identity();
    if (current.workId !== avatar || typeof current.sessionId !== 'string' || !current.sessionId || retired)
      throw fail('Original Helper confirmation does not belong to this current card/session');
    if (!Array.isArray(options?.attrs?.buttons) || options.attrs.buttons.length !== 2
      || typeof options.attrs.buttons[0].onClick !== 'function' || options.attrs.buttons[1].onClick !== undefined)
      throw fail('Original Helper character confirm/cancel actions changed');
    const record = { ...current, retired: false, root: null, content: null, id: null, html: null };
    const attrs = { ...options.attrs };
    for (const hook of ['onVnodeMounted', 'onVnodeBeforeUnmount', 'onUpdate:modelValue', 'onClosed']) if (attrs[hook] !== undefined) throw fail('Original Helper popup already has a vnode owner');
    const originalConfirm = attrs.buttons[0].onClick;
    attrs.buttons = [{ ...attrs.buttons[0], onClick(close) {
      if (!live(record) || !unchanged(record)) throw fail('Original Helper confirmation changed before accepting');
      retire(record);
      return originalConfirm(close);
    } }, { ...attrs.buttons[1], onClick(close) {
      retire(record); return close();
    } }];
    attrs['onUpdate:modelValue'] = value => { if (value === false) retire(record); };
    attrs.onClosed = () => retire(record);
    attrs.onVnodeMounted = vnode => bind(record, vnode);
    attrs.onVnodeBeforeUnmount = () => retire(record);
    records.add(record);
    try {
      const modal = originalUseModal({ ...options, attrs });
      // 保留原lm对象/close返回值，外部close/destroy在原操作前同步退许可。
      for (const key of ['close', 'destroy']) if (typeof modal?.[key] === 'function') {
        const original = modal[key]; modal[key] = function (...args) { retire(record); return original.apply(this, args); };
      }
      return modal;
    }
    catch (error) { retire(record); throw error; }
  }
  function pickDialog() {
    const available = [...records].filter(record => live(record) && unchanged(record));
    return available.at(-1)?.content ?? null;
  }
  const reader = Object.freeze({ pickDialog });
  Object.defineProperty(window, symbol, { value: reader, configurable: false, enumerable: false, writable: false });
  const unsubscribe = subscribeRuntimeBinding(() => { for (const record of [...records]) live(record, false); changed(); });
  function close() {
    if (retired) return;
    retired = true; unsubscribe();
    for (const record of [...records]) retire(record);
  }
  window.addEventListener('pagehide', close, { once: true });
  return Object.freeze({ open, close });
}
