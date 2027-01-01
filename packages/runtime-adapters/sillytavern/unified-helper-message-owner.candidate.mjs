/** One original ST parent realm. The private source supplier alone installs it. */
export function createHelperMessageOwnerCandidate({ window, document, getContext, readRuntimeBinding,
  subscribeRuntimeBinding, ensureMessageIdentity, uuid, rawWorldbooks, authorSend = null }) {
  const fail = (code, message) => Object.assign(new Error(message), { code });
  if (window?.document !== document || typeof getContext !== 'function' || typeof readRuntimeBinding !== 'function'
    || typeof subscribeRuntimeBinding !== 'function' || typeof ensureMessageIdentity !== 'function' || typeof uuid !== 'function'
    || ['getCharWorldbookNames', 'getWorldbook', 'replaceWorldbook'].some(key => typeof rawWorldbooks?.[key] !== 'function')) {
    throw fail('ST_HELPER_OWNER_REQUIRED', 'Original parent realm, row identity, installed runtime and raw worldbook methods are required');
  }
  const messageKey = 'world_runtime_message_id';
  if (authorSend !== null && typeof authorSend?.bindDocument !== 'function') throw fail('ST_HELPER_OWNER_REQUIRED', 'Optional author send requires an explicit local document binder');
  const mounts = new Map(), writes = new Set(), drains = new Set(), writeBarriers = new Set();
  let retired = false;
  const identity = () => {
    const current = getContext();
    const workId = current.groupId ? null : current.characters?.[current.characterId]?.avatar;
    if (!workId || typeof current.chatId !== 'string' || !current.chatId) throw fail('ST_HELPER_MESSAGE_NOT_READY', 'Original single-character work/session is not located');
    return { current, workId, sessionId: current.chatId };
  };
  const rowAt = (index, current) => {
    const message = current.chat?.[index];
    if (!message || typeof message !== 'object') throw fail('ST_HELPER_MESSAGE_NOT_READY', 'Original message row is not available');
    const witness = ensureMessageIdentity(message, uuid);
    if (typeof witness !== 'string' || !witness || message.extra?.[messageKey] !== witness
      || current.chat.filter(row => row?.extra?.[messageKey] === witness).length !== 1) {
      throw fail('ST_PLAY_ROW_IDENTITY_UNBOUND', 'Original row has no unambiguous stable identity witness');
    }
    return { message, messageId: witness };
  };
  const parentCurrent = owner => {
    if (retired || owner.retired || mounts.get(owner.iframeId) !== owner) throw fail('ST_HELPER_MESSAGE_STALE', 'Original Helper mount has retired');
    const current = identity();
    if (current.workId !== owner.workId || current.sessionId !== owner.sessionId) throw fail('ST_HELPER_MESSAGE_STALE', 'Original Helper work/session changed');
    const row = rowAt(owner.index, current.current);
    if (row.message !== owner.message || row.messageId !== owner.messageId) throw fail('ST_HELPER_MESSAGE_STALE', 'Original Helper message row changed');
    return current.current;
  };
  const assertBinding = binding => {
    const owner = binding.owner;
    parentCurrent(owner);
    if (owner.documentLease !== binding.lease || binding.lease.retired) throw fail('ST_HELPER_MESSAGE_STALE', 'Original Helper child document generation changed');
    const runtime = readRuntimeBinding();
    if (!runtime || runtime.retired || runtime.workId !== owner.workId || runtime.sessionId !== owner.sessionId
      || runtime.managedDocumentId !== binding.managedDocumentId) throw fail('ST_HELPER_MESSAGE_STALE', 'Installed ST execution binding changed or retired');
    const frame = owner.frame;
    if (!frame || !frame.isConnected || frame.ownerDocument !== document || frame.id !== owner.iframeId
      || frame.contentWindow !== binding.child || binding.child.document !== binding.childDocument
      || binding.child.frameElement !== frame || frame.closest('.mes') !== binding.rowElement
      || binding.rowElement?.ownerDocument !== document || !binding.rowElement.isConnected
      || binding.rowElement.getAttribute('mesid') !== String(owner.index)
      || document.querySelectorAll('#chat .mes[mesid="' + owner.index + '"]').length !== 1) {
      throw fail('ST_HELPER_MESSAGE_STALE', 'Original Helper frame or message DOM no longer matches its captured document');
    }
  };
  function mount({ messageIndex, iframeId }) {
    if (retired || !Number.isSafeInteger(messageIndex) || messageIndex < 0
      || typeof iframeId !== 'string' || !iframeId.startsWith('TH-message--' + messageIndex + '--')) {
      throw fail('ST_HELPER_OWNER_REQUIRED', 'Original component must register its exact message index and iframe ID');
    }
    if (mounts.has(iframeId)) throw fail('ST_HELPER_OWNER_REQUIRED', 'Original Helper iframe mount is already registered');
    const current = identity(), row = rowAt(messageIndex, current.current);
    const owner = { index: messageIndex, iframeId, workId: current.workId, sessionId: current.sessionId,
      message: row.message, messageId: row.messageId, frame: null, documentLease: null, retired: false, unsubscribe: null };
    mounts.set(iframeId, owner);
    return Object.freeze({
      isReady() {
        parentCurrent(owner);
        const runtime = readRuntimeBinding();
        return Boolean(runtime && !runtime.retired && runtime.workId === owner.workId && runtime.sessionId === owner.sessionId);
      },
      onReady(callback) {
        if (owner.unsubscribe || typeof callback !== 'function') throw fail('ST_HELPER_OWNER_REQUIRED', 'Original mount readiness subscriber must be installed once');
        owner.unsubscribe = subscribeRuntimeBinding(() => { if (!owner.retired) callback(); });
      },
      createDocument() {
        parentCurrent(owner);
        if (owner.documentLease) owner.documentLease.retired = true;
        const lease = { id: uuid(), retired: false };
        if (typeof lease.id !== 'string' || !lease.id) throw fail('ST_HELPER_OWNER_REQUIRED', 'Original document generation UUID is absent');
        owner.documentLease = lease;
        return lease.id;
      },
      bindElement(frame) {
        parentCurrent(owner);
        if (!frame || frame.ownerDocument !== document || frame.id !== iframeId || frame.tagName !== 'IFRAME'
          || (owner.frame && owner.frame !== frame)) throw fail('ST_HELPER_OWNER_REQUIRED', 'Only the original component iframe element can bind this mount');
        owner.frame = frame;
      },
      retire() {
        if (owner.retired) return;
        owner.retired = true;
        owner.unsubscribe?.();
        if (owner.documentLease) owner.documentLease.retired = true;
        if (mounts.get(iframeId) === owner) mounts.delete(iframeId);
      },
    });
  }
  function captureDocumentBinding(child, documentId) {
    const frame = child?.frameElement, owner = mounts.get(frame?.id);
    if (!owner || owner.frame !== frame || owner.documentLease?.id !== documentId) throw fail('ST_HELPER_MESSAGE_STALE', 'Child document does not belong to the original registered Helper mount');
    const runtime = readRuntimeBinding();
    const binding = { owner, lease: owner.documentLease, child, childDocument: child.document,
      managedDocumentId: runtime?.managedDocumentId, rowElement: frame.closest('.mes') };
    assertBinding(binding);
    return binding;
  }
  function bindWorldbooks(child, documentId) {
    const binding = captureDocumentBinding(child, documentId);
    return Object.freeze({
      getCharWorldbookNames(...args) { assertBinding(binding); return rawWorldbooks.getCharWorldbookNames(...args); },
      async getWorldbook(...args) { assertBinding(binding); const value = await rawWorldbooks.getWorldbook(...args); assertBinding(binding); return value; },
      updateWorldbookWith(name, updater, options) {
        if (writeBarriers.size) return Promise.reject(fail('ST_HELPER_MESSAGE_BUSY', 'Original Helper message writes are settling for save or close'));
        // The original error/Promise chain survives. Retirement only fences work
        // before replace; operations already admitted to replace are not undone.
        const operation = (async () => {
          assertBinding(binding);
          const entries = await rawWorldbooks.getWorldbook(name);
          const next = await updater(entries);
          assertBinding(binding);
          await rawWorldbooks.replaceWorldbook(name, next, options);
          return rawWorldbooks.getWorldbook(name);
        })();
        writes.add(operation);
        for (const drain of drains) drain.pending.add(operation);
        operation.then(() => writes.delete(operation), () => writes.delete(operation));
        return operation;
      },
    });
  }
  function bindAuthorSend(child, documentId, matchReviewedClick, allowReviewedControlRefresh = null) {
    if (!authorSend) throw fail('ST_HELPER_AUTHOR_BINDING', 'Author send has not been supplied for this original document');
    const binding = captureDocumentBinding(child, documentId);
    return authorSend.bindDocument({ document: binding.childDocument,
      identity: { workId: binding.owner.workId, sessionId: binding.owner.sessionId, messageId: binding.owner.messageId, documentId },
      assertCurrent: () => assertBinding(binding), matchReviewedClick, allowReviewedControlRefresh });
  }
  return Object.freeze({ mount, bindWorldbooks, bindAuthorSend,
    pauseWrites() {
      const handle = {};
      writeBarriers.add(handle);
      return () => { writeBarriers.delete(handle); };
    },
    async settleWrites() {
      const drain = { pending: new Set(writes) };
      drains.add(drain);
      let failed = false, originalError;
      try {
        while (drain.pending.size) {
          const batch = [...drain.pending], results = await Promise.allSettled(batch);
          batch.forEach(operation => drain.pending.delete(operation));
          for (const result of results) if (result.status === 'rejected' && !failed) {
            failed = true; originalError = result.reason;
          }
        }
      } finally {
        drains.delete(drain);
      }
      if (failed) throw originalError;
    },
    retireAll() {
      retired = true;
      for (const owner of mounts.values()) { owner.retired = true; owner.unsubscribe?.(); if (owner.documentLease) owner.documentLease.retired = true; }
      mounts.clear();
    },
  });
}
