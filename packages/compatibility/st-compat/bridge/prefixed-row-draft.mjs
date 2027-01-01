// Read the inert document the host is already preparing. No second parse, no
// interpretation of author scripts, and no lookup by the rendered name.
export function collectPrefixedRowDrafts(parsed, displaySource) {
  if (displaySource !== 'main-model-snapshot/v1') return [];
  const sources = [];
  const rows = parsed.body.querySelectorAll('div[data-slash]');
  for (const [position, row] of rows.entries()) {
    const match = /^([^{}]+ )\{\{([\p{L}\p{N}_$.-]+)\}\}$/u.exec(row.getAttribute('data-slash'));
    if (!match || !match[1].trim() || /[/|\\<>\p{Cc}\p{Zl}\p{Zp}]/u.test(match[1])) continue;
    const [, prefix, path] = match;
    const parts = path.split('.');
    if (parts.length < 3 || parts[0] === 'stat_data' || !/^(0|[1-9]\d*)$/.test(parts.at(-2)) ||
        parts.some(key => !key || ['__proto__', 'constructor', 'prototype'].includes(key))) continue;
    const text = parsed.createTreeWalker(row, 4); // SHOW_TEXT
    let names = 0;
    while (text.nextNode()) {
      const node = text.currentNode;
      if (node.textContent === '{{' + path + '}}' && node.parentElement.closest('[data-slash]') === row &&
          !node.parentElement.closest('script,style,[data-original-chat]')) names++;
    }
    if (names === 1) sources.push({ position, prefix, path });
  }
  return sources;
}

// These functions are also serialized into the isolated document. The host
// resolves against its own table, never a path or a verb sent by the frame.
export function resolvePrefixedRowDraft(item, snapshot, sources) {
  const exact = (value, keys) => value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
  if (!exact(item, ['kind', 'boundRow', 'text', 'expectedRevision']) || item.kind !== 'interaction' ||
      !Number.isSafeInteger(item.expectedRevision) || item.expectedRevision < 0 || item.expectedRevision !== snapshot?.revision ||
      !exact(item.boundRow, ['prefixedSlot'])) return;
  const { prefixedSlot } = item.boundRow;
  if (!Number.isSafeInteger(prefixedSlot) || prefixedSlot < 0 || !Array.isArray(sources) || !Object.hasOwn(sources, prefixedSlot)) return;
  const { prefix, path } = sources[prefixedSlot];
  let rows = snapshot.values;
  if (!rows || Object.hasOwn(rows, path)) return;
  const parts = path.split('.'), key = parts.pop(), index = parts.pop();
  for (const field of parts) {
    if (!rows || typeof rows !== 'object' || Array.isArray(rows) || !Object.hasOwn(rows, field)) return;
    rows = rows[field];
  }
  if (!Array.isArray(rows) || !Object.hasOwn(rows, index)) return;
  const row = rows[index];
  if (!row || typeof row !== 'object' || Array.isArray(row) || !Object.hasOwn(row, key)) return;
  const name = row[key];
  if (typeof name !== 'string' || !name.trim() || item.text !== prefix + name || !item.text.isWellFormed() ||
      /[/|\\{}<>\p{Cc}\p{Zl}\p{Zp}]/u.test(item.text)) return;
  return item.text;
}

export function createPrefixedRowDraftHandler({ bindings, sources, readSnapshot, stage, resolve }) {
  if (typeof stage !== 'function' || !Array.isArray(sources) || !sources.length) return;
  const rows = document.body.querySelectorAll('div[data-slash]');
  const controls = new Map();
  for (const [prefixedSlot, source] of sources.entries()) {
    const row = rows[source.position];
    if (row) controls.set(row, { prefixedSlot, prefix: source.prefix, label: '{{' + source.path + '}}' });
  }
  for (const { node, name, source } of bindings) {
    if (name && name !== 'data-slash') continue;
    const row = name ? node : node.parentElement.closest('[data-slash]');
    const entry = controls.get(row);
    if (!entry) continue;
    if (name) entry.action = source === entry.prefix + entry.label;
    else if (source === entry.label) {
      if (entry.name) entry.ambiguous = true;
      entry.name = node;
      // Keep node identities: a replacement with the same id, name and command
      // may be an author-created placeholder with no corresponding state row.
      entry.parents = [];
      for (let part = node; part.parentElement; part = part.parentElement) entry.parents.push([part, part.parentElement]);
    }
  }
  const visible = node => node.isConnected && node.ownerDocument === document && node.getClientRects().length &&
    !node.closest('[inert],[hidden],[aria-hidden="true"],[aria-disabled="true"],:disabled') &&
    node.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
  const otherAction = 'button,a,form,input,select,textarea,label,[onclick],[disabled],[role="button"],[aria-pressed],' +
    '[contenteditable],[data-prompt],[data-display-action],[popovertarget]';
  const hasHandler = target => {
    for (let part = target; part; part = part.parentElement) if (part.onclick) return true;
    return false;
  };
  return (row, event) => {
    const entry = controls.get(row);
    if (!entry?.action || !entry.name || entry.ambiguous) return;
    const { prefix, name, parents, prefixedSlot } = entry;
    const current = readSnapshot();
    if (!current) return;
    const item = { kind: 'interaction', boundRow: { prefixedSlot }, text: row.getAttribute('data-slash'), expectedRevision: current.revision };
    const matches = snapshot => document.visibilityState === 'visible' && row.contains(event.target) &&
      !event.target.closest(otherAction) && !hasHandler(event.target) && !row.parentElement?.closest('[data-slash]') &&
      parents.every(([node, parent]) => node.parentElement === parent) &&
      visible(row) && visible(name.parentElement) && row.getAttribute('data-slash') === item.text &&
      prefix + name.textContent === item.text && resolve(item, snapshot, sources) !== undefined;
    if (!matches(current)) return;
    const publish = stage(event, item);
    if (publish) return () => { if (matches(readSnapshot())) publish(); };
  };
}
