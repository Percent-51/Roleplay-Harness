/**
 * Zero-DOM session controller for Unified Memory Layer 2 (personal memory + .trash + Curator)
 * and Layer 1 archive deduplication / undo. Shared between Desktop v17 and Mobile v27.
 */

export function createMemoryLayer2Session(api) {
  const state = {
    entries: [],
    trash: [],
    curatePreview: null,
    deduplications: [],
    loading: false,
    loaded: false,
  };

  async function refreshPersonal() {
    if (!api?.personalMemory?.list) return state;
    state.loading = true;
    try {
      const [listRes, trashRes] = await Promise.all([
        api.personalMemory.list({}),
        api.personalMemory.listTrash ? api.personalMemory.listTrash() : Promise.resolve({ items: [] }),
      ]);
      state.entries = Array.isArray(listRes?.entries) ? listRes.entries : [];
      state.trash = Array.isArray(trashRes?.items) ? trashRes.items : [];
      state.loaded = true;
    } finally {
      state.loading = false;
    }
    return state;
  }

  async function createPersonal(input) {
    const res = await api.personalMemory.create(input);
    await refreshPersonal();
    return res;
  }

  async function updatePersonal(input) {
    const res = await api.personalMemory.update(input);
    await refreshPersonal();
    return res;
  }

  async function removePersonal(id) {
    const res = await api.personalMemory.remove({ id });
    await refreshPersonal();
    return res;
  }

  async function restoreTrash(trashId) {
    const res = await api.personalMemory.restoreFromTrash({ trashId });
    await refreshPersonal();
    return res;
  }

  async function previewCurate(options = {}) {
    const res = await api.personalMemory.curate({ ...options, apply: false });
    state.curatePreview = res || { proposals: [], conflicts: [] };
    return state.curatePreview;
  }

  async function applyCurate(options = {}) {
    const res = await api.personalMemory.curate({ ...options, apply: true });
    state.curatePreview = null;
    await refreshPersonal();
    return res;
  }

  async function refreshArchiveDeduplications(bindingId) {
    if (!bindingId || !api?.archive?.call) return [];
    const list = await api.archive.call('listDeduplications', [], bindingId);
    state.deduplications = Array.isArray(list) ? list : [];
    return state.deduplications;
  }

  async function runArchiveDeduplicate(bindingId, options = { dedupMode: 'merge' }) {
    if (!bindingId) throw new Error('记忆去重整理需要当前玩家档案绑定');
    const res = await api.archive.call('deduplicateArchive', [options], bindingId);
    await refreshArchiveDeduplications(bindingId).catch(() => {});
    return res;
  }

  async function undoArchiveDeduplication(bindingId, deduplicationId) {
    if (!bindingId) throw new Error('撤销去重整理需要当前玩家档案绑定');
    const res = await api.archive.call('undoDeduplication', [deduplicationId], bindingId);
    await refreshArchiveDeduplications(bindingId).catch(() => {});
    return res;
  }

  return Object.freeze({
    state,
    refreshPersonal,
    createPersonal,
    updatePersonal,
    removePersonal,
    restoreTrash,
    previewCurate,
    applyCurate,
    refreshArchiveDeduplications,
    runArchiveDeduplicate,
    undoArchiveDeduplication,
  });
}
