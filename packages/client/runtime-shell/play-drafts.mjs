// SPDX-License-Identifier: AGPL-3.0
// One in-flight message and the current composer have different owners.
const validId = value => typeof value === 'string' && value.trim().length > 0;

function draftKey(instanceId, snapshot) {
  const scope = snapshot?.memoryScope;
  if (!validId(instanceId) || !validId(scope?.workspaceId) || !validId(scope.branchId)) return null;
  const { runtimeId, workId, sessionId, branchId, opening } = snapshot;
  if (![workId, sessionId].every(validId) || scope.runtimeId !== runtimeId ||
      scope.workId !== workId || scope.sessionId !== sessionId) return null;
  const lwn = runtimeId === 'cooperative-rp-runtime' && snapshot.protocol === 'lwn/v1';
  if (!lwn && runtimeId !== 'agent-tavern' && runtimeId !== 'sillytavern') return null;
  if ((lwn || branchId !== undefined) && branchId !== scope.branchId) return null;
  const openingId = opening?.id ?? snapshot.openingId;
  if (openingId !== undefined && !validId(openingId)) return null;
  return 'rph.playDraft.v1:' + JSON.stringify([
    instanceId, scope.workspaceId, runtimeId, workId, sessionId, scope.branchId, openingId ?? null,
  ]);
}

function decode(raw) {
  // null marks an untouched composer after sending. An explicit empty edit is a string.
  if (raw === null) return { text: '', pending: null, returned: [] };
  return normalizePlayDraft(JSON.parse(raw));
}

/** Shared local-storage boundary. Never store an attachment or an arbitrary snapshot. */
export function normalizePlayDraft(data) {
  if (!data || typeof data !== 'object' || Object.keys(data).length !== 3) throw new TypeError('草稿记录无效');
  const { text, pending, returned } = data;
  const item = value => {
    if (!validId(value?.requestId) || typeof value.text !== 'string' || Object.keys(value).length !== 2)
      throw new TypeError('草稿记录无效');
    return { requestId: value.requestId, text: value.text };
  };
  if ((typeof text !== 'string' && !(text === null && pending)) || !Array.isArray(returned))
    throw new TypeError('草稿记录无效');
  const state = { text, pending: pending === null ? null : item(pending), returned: returned.map(item) };
  const ids = state.returned.map(row => row.requestId);
  if (state.pending) ids.push(state.pending.requestId);
  if (new Set(ids).size !== ids.length) throw new TypeError('草稿请求号重复');
  return state;
}

export function createPlayDrafts({ instanceId, storage, onUnavailable, persistence, confirmExitWithUnsavedDrafts } = {}) {
  const slots = new Map();
  const submissions = new Map();
  let notified = false;
  function unavailable() {
    if (notified) return;
    notified = true;
    onUnavailable?.();
  }

  function entry(snapshot) {
    const key = draftKey(instanceId, snapshot);
    if (!key) return null;
    if (slots.has(key)) return slots.get(key);
    let state = decode(null), store, fromTab = false;
    let owner, dirty = false, write, loading;
    try {
      store = storage === undefined ? globalThis.sessionStorage : storage;
      const raw = store.getItem(key);
      state = decode(raw);
      fromTab = raw !== null;
    } catch {
      // Do not replace an unreadable record with an apparently empty draft.
      store = null;
      unavailable();
    }

    function saveTab() {
      if (!store) return;
      try {
        if (!state.text && !state.pending && !state.returned.length && !dirty) store.removeItem(key);
        else store.setItem(key, JSON.stringify(state));
      } catch {
        // A full tab store must not silently resurrect an older message on reload.
        try { store.removeItem(key); } catch { store = null; }
        unavailable();
      }
    }

    // At most one replacement per slot is in flight. Typing during it only
    // changes the next snapshot; a new edit never waits for the filesystem.
    async function drain(lease) {
      try {
        while (dirty && owner === lease) {
          dirty = false;
          const reply = await persistence.write({ ...lease.target, expectedRevision: lease.revision,
            draft: structuredClone(state) });
          if (reply?.revision !== lease.revision + 1) throw new Error('PLAY_DRAFT_STALE');
          lease.revision = reply.revision;
        }
        if (!dirty) saveTab();
      } catch {
        dirty = true;
        lease.failed = true;
        unavailable();
      } finally { write = null; }
    }

    function save() {
      if (owner) dirty = true;
      saveTab();
      // An edit made during the initial read must not guess a revision.
      if (owner && owner.revision !== null && !owner.failed && !write) {
        const lease = owner;
        write = Promise.resolve().then(() => drain(lease));
      }
    }

    async function load(lease) {
      try {
        const saved = await persistence.read(lease.target);
        if (owner !== lease) return;
        if (!Number.isSafeInteger(saved?.revision) || saved.revision < 0 || (saved.revision === 0) !== (saved.draft === null))
          throw new TypeError('草稿版本无效');
        const next = saved.draft === null ? decode(null) : normalizePlayDraft(saved.draft);
        lease.revision = saved.revision;
        if (dirty || fromTab) {
          // Never replace an unacknowledged edit with the returning copy.
          if (JSON.stringify(next) !== JSON.stringify(state)) {
            if (saved.revision) throw new Error('PLAY_DRAFT_STALE');
            fromTab = false;
            save();
            return;
          }
        }
        state = next;
        fromTab = dirty = false;
        saveTab();
      } catch {
        if (owner === lease) { lease.failed = true; unavailable(); }
      } finally { lease.reading = false; }
    }

    function attach(target) {
      if (owner?.target.bindingId === target.bindingId) return loading;
      owner = { target, revision: null, failed: false, reading: true };
      loading = load(owner);
      return loading;
    }

    function takeBack(requestId, restore) {
      const index = state.returned.findIndex(row => row.requestId === requestId);
      if (index < 0 || (restore && state.text)) return false;
      const [original] = state.returned.splice(index, 1);
      if (restore) state.text = original.text;
      save();
      return true;
    }

    const slot = Object.freeze({
      key,
      read() { return structuredClone({ ...state, text: state.text ?? '' }); },
      edit(text) {
        if (typeof text !== 'string') throw new TypeError('草稿只能是文字');
        if (state.text === text) return;
        state.text = text;
        save();
      },
      begin(requestId, text) {
        if (!validId(requestId) || typeof text !== 'string' || !text.trim() || state.pending || state.text !== text ||
            state.returned.some(row => row.requestId === requestId)) return false;
        state.pending = { requestId, text };
        if (owner) submissions.set(requestId, { record, lease: owner });
        state.text = null;
        save();
        return true;
      },
      finish(requestId, result) {
        if (!state.pending || state.pending.requestId !== requestId ||
            !['committed', 'not-committed'].includes(result)) return false;
        if (result === 'not-committed') {
          if (state.text === null) state.text = state.pending.text;
          else state.returned.push(state.pending);
        }
        submissions.delete(requestId);
        state.pending = null;
        state.text ??= '';
        save();
        return true;
      },
      restore(requestId) { return takeBack(requestId, true); },
      discard(requestId) { return takeBack(requestId, false); },
    });
    const record = {
      slot, attach,
      inFlight: () => owner?.reading ? loading : write,
      unsaved: () => Boolean(owner && (dirty || fromTab && owner.failed)),
      owns: lease => lease === owner,
    };
    slots.set(key, record);
    return record;
  }

  function prepare(snapshot) {
    if (!persistence || !snapshot?.memoryScope) return;
    const binding = snapshot.protocol === 'lwn/v1' ? snapshot.historyBinding : snapshot.archiveBinding;
    if (!validId(binding?.bindingId)) return;
    return entry(snapshot)?.attach({ bindingId: binding.bindingId, openingId: snapshot.opening?.id ?? snapshot.openingId ?? null });
  }

  async function settle(records) {
    // A returning read can start a write. An earlier slot can also be edited
    // again while a later one is still waiting for its receipt.
    for (;;) {
      const jobs = [...records.values()].map(row => row.inFlight()).filter(Boolean);
      if (!jobs.length) return;
      await Promise.all(jobs);
    }
  }

  async function flush() {
    await settle(slots);
    if ([...slots.values()].some(row => row.unsaved())) {
      throw Object.assign(new Error('本机尚有未保存的输入，请保留本页并复制文字。'), { code: 'PLAY_DRAFT_STORAGE' });
    }
  }

  function beforeSubmit(requestId) {
    const pending = submissions.get(requestId);
    if (!pending) return;
    // Stopping the send must not depend on a slow (or lost) disk receipt.
    // The slot keeps its write queue; finish() adds the returned text to it.
    const stopped = new Promise(resolve => { pending.wake = resolve; });
    if (pending.cancelled) pending.wake();
    return Promise.race([settle([pending.record]), stopped]).then(() => {
      if (submissions.get(requestId) !== pending || !pending.record.owns(pending.lease) || pending.lease.failed || pending.cancelled) {
        throw Object.assign(new Error('本次未发出。请保留输入，重新打开原档核对。'), {
          code: 'PLAY_DRAFT_NOT_SENT', saveState: 'not-committed', modelInvoked: false,
        });
      }
      submissions.delete(requestId);
    });
  }
  function cancel(requestId) {
    const pending = submissions.get(requestId);
    if (pending) {
      pending.cancelled = true;
      pending.wake?.();
    }
  }
  async function prepareExit() {
    try {
      await flush();
      // The page owns the return of the original text. Do not acknowledge
      // closing between a local stop and its matching finish().
      return ![...submissions.values()].some(item => item.cancelled);
    } catch (error) {
      if (error?.code !== 'PLAY_DRAFT_STORAGE') return false;
      try { return confirmExitWithUnsavedDrafts?.() === true; }
      catch { return false; }
    }
  }
  const main = persistence && typeof window !== 'undefined' && window === window.top ? window : null;
  if (main) main.rphPreparePlayDraftExit = prepareExit;
  function dispose() {
    if (main?.rphPreparePlayDraftExit === prepareExit) delete main.rphPreparePlayDraftExit;
  }
  return { bind: snapshot => entry(snapshot)?.slot ?? null, prepare, flush, beforeSubmit, cancel, prepareExit, dispose };
}
