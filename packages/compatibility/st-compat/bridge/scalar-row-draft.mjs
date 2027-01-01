// Capture the source before the panel runs. A later data-slash is an action
// to verify, not an instruction to look up a matching string in the card.
export function collectScalarRowDrafts(parsed, fields) {
  if (!Array.isArray(fields) || !fields.length) return [];
  const declared = new Set(fields), seen = new Set(), repeated = new Set(), sources = [];
  const other = 'a,button,label,form,input,select,textarea,[role="button"],[aria-pressed],[onclick],' +
    '[data-original-chat],[data-slash],[data-cmd],[data-prompt],[data-display-action],[contenteditable],[popovertarget]';
  const insideChoice = row => {
    for (let parent = row.parentElement; parent; parent = parent.parentElement)
      if ([...parent.attributes].some(attr => /^data-choice(?:-|$)/.test(attr.name))) return true;
    return false;
  };
  const rows = parsed.body.querySelectorAll('div[data-act]');
  for (const [position, row] of rows.entries()) {
    const match = /^\{\{([\p{L}\p{N}_$-]+)\}\}$/u.exec(row.getAttribute('data-act'));
    if (!match || !declared.has(match[1]) || ['__proto__', 'constructor', 'prototype'].includes(match[1])) continue;
    const field = match[1];
    if (seen.has(field)) repeated.add(field);
    seen.add(field);
    const [title, body] = row.children;
    if (row.childElementCount !== 2 || title.localName !== 'b' || body.localName !== 'p' ||
        title.hasChildNodes() || body.hasChildNodes() || row.closest(other) || insideChoice(row) || row.parentElement.closest('[data-act]') ||
        [...row.childNodes].some(node => node !== title && node !== body && (node.nodeType !== 3 || node.data.trim()))) continue;
    if ([row, title, body].some(node => node.matches(other) || /\bchoice\b/i.test(node.className) ||
        [...node.attributes].some(attr => /^(?:on|data-choice(?:-|$))/.test(attr.name) ||
          (node !== row || attr.name !== 'data-act') && (attr.name === 'data-act' || attr.value.includes('{{'))))) continue;
    sources.push({ position, field });
  }
  return sources.filter(source => !repeated.has(source.field));
}

// Serialized into the isolated document and called again with the host's own
// table. The same sentence under a different heading is not the same choice.
export function resolveScalarRowDraft(item, snapshot, sources) {
  const exact = (value, keys) => value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
  if (!exact(item, ['kind', 'boundRow', 'text', 'expectedRevision']) || item.kind !== 'interaction' ||
      !Number.isSafeInteger(item.expectedRevision) || item.expectedRevision < 0 || item.expectedRevision !== snapshot?.revision ||
      !exact(item.boundRow, ['scalarSlot', 'raw'])) return;
  const { scalarSlot, raw } = item.boundRow;
  if (!Number.isSafeInteger(scalarSlot) || scalarSlot < 0 || !Array.isArray(sources) || !Object.hasOwn(sources, scalarSlot)) return;
  const { field } = sources[scalarSlot], { values } = snapshot;
  if (!values || typeof values !== 'object' || Array.isArray(values) || !Object.hasOwn(values, field) ||
      typeof raw !== 'string' || values[field] !== raw || !raw.isWellFormed() || /[/|\\{}<>\p{Cc}\p{Zl}\p{Zp}]/u.test(raw)) return;
  const parts = raw.split('｜');
  if (parts.length !== 2 || !parts[0].trim() || !parts[1].trim() || parts[1].trim() !== item.text) return;
  return item.text;
}

// The existing delegated click handler owns dispatch, cancellation and the
// one-shot private picker. Do not add another listener or send a command here.
export function createScalarRowDraftHandler({ bindings, sources, readSnapshot, stage, resolve }) {
  if (typeof stage !== 'function' || !Array.isArray(sources) || !sources.length) return;
  const rows = document.body.querySelectorAll('div[data-act]'), bound = new Map(), controls = new Map();
  for (const { node, name, source } of bindings) {
    if (name === 'data-act') bound.set(node, bound.has(node) ? null : source);
  }
  for (const [scalarSlot, { position, field }] of sources.entries()) {
    const row = rows[position];
    if (!row || bound.get(row) !== '{{' + field + '}}') continue;
    const [title, body] = row.children;
    if (row.childElementCount !== 2 || title.localName !== 'b' || body.localName !== 'p' ||
        title.hasChildNodes() || body.hasChildNodes() || row.hasAttribute('data-slash')) continue;
    const parents = [];
    for (let node = row; node.parentElement; node = node.parentElement) parents.push([node, node.parentElement]);
    controls.set(row, { scalarSlot, position, title, body, parents });
  }
  if (!controls.size) return;
  const visible = node => node.ownerDocument === document && node.isConnected && node.getClientRects().length &&
    !node.closest('[inert],[hidden],[disabled],[aria-hidden="true"],[aria-disabled="true"],:disabled') &&
    node.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
  const other = 'a,button,label,form,input,select,textarea,[role="button"],[aria-pressed],[onclick],' +
    '[data-original-chat],[data-cmd],[data-prompt],[data-display-action],[contenteditable],[popovertarget]';
  const passive = node => !node.onclick && !node.matches(other) && !/\bchoice\b/i.test(node.className) &&
    ![...node.attributes].some(attr => /^(?:on|data-choice(?:-|$))/.test(attr.name));
  return (row, event) => {
    const entry = controls.get(row);
    if (!entry || !event.isTrusted || event.defaultPrevented) return;
    const { scalarSlot, position, title, body, parents } = entry;
    if (event.target !== row && event.target !== title && event.target !== body) return;
    const snapshot = readSnapshot(), raw = row.getAttribute('data-act');
    if (!snapshot || !raw) return;
    const item = { kind: 'interaction', boundRow: { scalarSlot, raw }, text: row.getAttribute('data-slash'), expectedRevision: snapshot.revision };
    const label = raw.split('｜', 1)[0].trim();
    const matches = current => !event.defaultPrevented && document.visibilityState === 'visible' &&
      parents.every(([node, parent]) => node.parentElement === parent && !parent.onclick &&
        ![...parent.attributes].some(attr => /^data-choice(?:-|$)/.test(attr.name))) &&
      document.body.querySelectorAll('div[data-act]')[position] === row &&
      !row.parentElement.closest(other + ',[data-act],[data-slash]') &&
      row.childElementCount === 2 && row.firstElementChild === title && row.lastElementChild === body &&
      [...row.childNodes].every(node => node === title || node === body || node.nodeType === 3 && !node.data.trim()) &&
      [row, title, body].every(node => passive(node) && visible(node)) &&
      [title, body].every(node => !node.matches('[data-act],[data-slash]') && node.childNodes.length === 1 && node.firstChild.nodeType === 3) &&
      title.textContent === label && body.textContent === item.text && row.getAttribute('data-act') === raw &&
      row.getAttribute('data-slash') === item.text && resolve(item, current, sources) !== undefined;
    if (!matches(snapshot)) return;
    const publish = stage(event, item);
    if (publish) return () => { if (matches(readSnapshot())) publish(); };
  };
}
