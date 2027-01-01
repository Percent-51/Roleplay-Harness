export function createEditBuffer() {
  const drafts = new Map();
  const clean = (value, saved) => value === saved;
  return {
    set(personId, value) { drafts.set(personId, value); },
    get(personId, savedValue) { return drafts.has(personId) ? drafts.get(personId) : savedValue; },
    has(personId) { return drafts.has(personId); },
    isDirty(personId, savedValue) { return drafts.has(personId) && !clean(drafts.get(personId), savedValue); },
    discard(personId) { drafts.delete(personId); },
    clear(personId) { drafts.delete(personId); },
    clearOnly(personIds) { const keep = new Set(personIds); for (const id of [...drafts.keys()]) if (!keep.has(id)) drafts.delete(id); }
  };
}
