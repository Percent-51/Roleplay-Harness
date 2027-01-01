import path from 'node:path';

const cloneFrozen = value => {
  if (!value || typeof value !== 'object') return value;
  return Object.freeze(Array.isArray(value) ? value.map(cloneFrozen)
    : Object.fromEntries(Object.entries(value).map(([key, child]) => [key, cloneFrozen(child)])));
};

/** Immutable metadata index. File bodies and their integrity checks stay owned by the reader. */
export function createFixedDisplayResourceIndex(inventory, { pathApi = path, observe } = {}) {
  const rows = inventory.resources.map(cloneFrozen);
  const normalDeploymentIdentity = inventory.normalDeploymentIdentity;
  const exact = new Map(), directories = [], normalizedRows = [];
  let secondary;
  // Only directory enumeration follows Windows path.relative case equivalence.
  // Exact file keys and synthetic-prefix eligibility keep their original rule.
  const directoryKey = normalized => pathApi.sep === '\\' ? normalized.toLowerCase() : normalized;
  const virtual = pathApi.resolve('C:/', '__rph_fixed_source__') + pathApi.sep;
  for (const row of rows) {
    const original = pathApi.resolve(row.original);
    // Keep the original creation-time relative-path structure check.
    row.relative.includes('/');
    observe?.('resolve');
    if (!exact.has(original)) exact.set(original, row);
    if (row.directory) directories.push({ original, row });
    normalizedRows.push({ original, row });
  }
  function directoryState() {
    if (secondary) return secondary;
    const children = new Map(), exactAncestors = new Set(), relativeParents = new Set();
    for (const { original, row } of normalizedRows) {
      let relative = row.relative;
      while (relative.includes('/')) {
        relative = relative.slice(0, relative.lastIndexOf('/'));
        relativeParents.add(relative);
      }
      let cursor = original, isDirectory = row.directory === true;
      for (;;) {
        const parent = pathApi.dirname(cursor);
        if (parent === cursor) break;
        const name = pathApi.basename(cursor);
        exactAncestors.add(parent);
        const parentKey = directoryKey(parent);
        let entries = children.get(parentKey);
        if (!entries) children.set(parentKey, entries = new Map());
        if (!entries.has(name) || isDirectory) entries.set(name, isDirectory);
        cursor = parent; isDirectory = true;
      }
    }
    const sortedChildren = new Map([...children].map(([parent, entries]) => [parent,
      Object.freeze([...entries].sort(([a], [b]) => a.localeCompare(b)).map(entry => Object.freeze(entry)))]));
    secondary = { exactAncestors, relativeParents, sortedChildren };
    return secondary;
  }
  function lookup(original) {
    const normalized = pathApi.resolve(original); observe?.('lookup'); observe?.('resolve');
    const first = exact.get(normalized);
    if (first) return first;
    if (!normalDeploymentIdentity) return undefined;
    const { exactAncestors, relativeParents } = directoryState();
    if (normalized.startsWith(virtual) && exactAncestors.has(normalized))
      return Object.freeze({ relative: 'fixed-display-resources', directory: true, inventoryOnly: true });
    const parent = directories.find(({ original: root }) => {
      const rel = pathApi.relative(root, normalized);
      return rel && rel !== '..' && !rel.startsWith('..' + pathApi.sep) && !pathApi.isAbsolute(rel);
    });
    if (!parent) return undefined;
    const child = parent.row.relative + '/' + pathApi.relative(parent.original, normalized).replaceAll('\\', '/');
    return relativeParents.has(child) ? Object.freeze({ relative: child, directory: true }) : undefined;
  }
  function entries(original) {
    const normalized = pathApi.resolve(original); observe?.('entries'); observe?.('resolve');
    return directoryState().sortedChildren.get(directoryKey(normalized)) ?? Object.freeze([]);
  }
  return Object.freeze({ lookup, entries, rows: rows.length });
}
