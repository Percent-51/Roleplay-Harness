// These two functions also run in the isolated document. Keep them self-contained:
// only the host supplies the original bindings, the public projection and the port.
export function resolveBoundRowDraft(item, snapshot, fields) {
  const exact = (value, keys) => value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
  if (!exact(item, ['kind', 'boundRow', 'text', 'expectedRevision']) || item.kind !== 'interaction' ||
      !Number.isSafeInteger(item.expectedRevision) || item.expectedRevision < 0 || item.expectedRevision !== snapshot?.revision ||
      !exact(item.boundRow, ['field', 'index', 'actionKey', 'labelKey', 'label'])) return;
  const { field, index, actionKey, labelKey, label } = item.boundRow;
  const key = name => typeof name === 'string' && /^[\p{L}\p{N}_$-]+$/u.test(name) &&
    !['__proto__', 'constructor', 'prototype'].includes(name);
  if (![field, actionKey, labelKey].every(key) || actionKey === labelKey || !Number.isSafeInteger(index) || index < 0 ||
      !Array.isArray(fields) || !fields.includes(field)) return;
  const { values } = snapshot;
  if (!values || !Object.hasOwn(values, field) || !Array.isArray(values[field]) || !Object.hasOwn(values[field], index)) return;
  const row = values[field][index];
  // The renderer prefers complete dotted keys. Such a slot is not a row binding,
  // even when the two strings happen to agree on this turn.
  if (!row || typeof row !== 'object' || Array.isArray(row) || [actionKey, labelKey].some(name =>
    !Object.hasOwn(row, name) || Object.hasOwn(values, [field, index, name].join('.')))) return;
  const text = row[actionKey];
  if (typeof label !== 'string' || !label.trim() || label !== row[labelKey] || text !== item.text ||
      typeof text !== 'string' || !text.trim() || !text.isWellFormed() || /[/|\\{}<>\p{Cc}\p{Zl}\p{Zp}]/u.test(text)) return;
  return text;
}

export function createBoundRowDraftHandler({ bindings, fields, readSnapshot, stage, resolve }) {
  if (typeof stage !== 'function' || !Array.isArray(fields) || !fields.length) return;
  const controls = new Map();
  // Inspect the pre-script binding sources, never a later data-* attribute as
  // evidence of where the action came from. Two live labels are ambiguous.
  for (const { node, source, name } of bindings) {
    const action = name === 'data-slash';
    if (name && !action) continue;
    const button = action ? node : node.parentElement?.closest('button');
    if (button?.localName !== 'button') continue;
    let entry = controls.get(button);
    if (!entry) {
      entry = { parent: button.parentElement };
      controls.set(button, entry);
    }
    const part = action ? 'action' : 'label';
    const match = /^\{\{([\p{L}\p{N}_$-]+)\.(0|[1-9]\d*)\.([\p{L}\p{N}_$-]+)\}\}$/u.exec(source);
    if (!match || entry[part]) entry.ambiguous = true;
    else entry[part] = { field: match[1], index: Number(match[2]), key: match[3], node };
  }
  const visible = node => node?.isConnected && node.getClientRects().length &&
    !node.closest('[inert],[hidden],[aria-hidden="true"],[aria-disabled="true"],:disabled') &&
    node.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
  return (button, event) => {
    const entry = controls.get(button);
    if (!entry || entry.ambiguous || !entry.action || !entry.label) return;
    const { action, label, parent } = entry;
    if (label.field !== action.field || label.index !== action.index) return;
    const snapshot = readSnapshot();
    const item = { kind: 'interaction', expectedRevision: snapshot.revision, text: button.getAttribute('data-slash'),
      boundRow: { field: action.field, index: action.index, actionKey: action.key, labelKey: label.key, label: label.node.textContent } };
    const matches = current => document.visibilityState === 'visible' && button.parentElement === parent &&
      button.contains(label.node) && button.getAttribute('data-slash') === item.text && label.node.textContent === item.boundRow.label &&
      !button.form && !button.onclick && !button.closest('[onclick]') &&
      !button.matches('[form],[aria-pressed],[data-prompt],[data-display-action],[popovertarget]') &&
      visible(button) && visible(label.node.parentElement) && resolve(item, current, fields) !== undefined;
    if (!matches(snapshot)) return;
    const publish = stage(event, item);
    if (publish) return () => { if (matches(readSnapshot())) publish(); };
  };
}

// The host owns this list. The document still contains the resolved loop
// subscripts, before the first render or any panel listener registration.
export function collectBoundRowAppends(parsed, fields) {
  const sources = [];
  if (!Array.isArray(fields) || !fields.length) return sources;
  const path = /^\{\{([\p{L}\p{N}_$-]+)\.(0|[1-9]\d*)\.([\p{L}\p{N}_$-]+)\}\}$/u;
  const other = 'a,button,label,input,select,form,textarea,[onclick],[contenteditable],[data-original-chat],' +
    '[data-slash],[data-prompt],[data-display-action],[aria-pressed],[popovertarget]';
  for (const [position, node] of parsed.body.querySelectorAll('span[data-cmd]').entries()) {
    if (node.childNodes.length !== 1 || node.firstChild.nodeType !== 3 || node.closest(other) ||
        node.parentElement.closest('[role="button"],[data-cmd]') ||
        [...node.attributes].some(attr => /^data-choice(?:-|$)/.test(attr.name))) continue;
    const action = path.exec(node.getAttribute('data-cmd')), label = path.exec(node.firstChild.data);
    if (!action || !label || action[1] !== label[1] || action[2] !== label[2] || action[3] === label[3] ||
        !fields.includes(action[1]) || !Number.isSafeInteger(Number(action[2])) ||
        [action[1], action[3], label[3]].some(key => ['__proto__', 'constructor', 'prototype'].includes(key))) continue;
    sources.push({ position, field: action[1], index: Number(action[2]), actionKey: action[3], labelKey: label[3] });
  }
  return sources;
}

// Serialized separately into the isolated document. No command is dispatched.
export function resolveBoundRowAppend(item, snapshot, sources) {
  if (!item || typeof item !== 'object' || Array.isArray(item) || Object.keys(item).length !== 4 ||
      !['kind', 'boundRow', 'expectedRevision', 'text'].every(key => Object.hasOwn(item, key)) ||
      item.kind !== 'interaction' || !Number.isSafeInteger(item.expectedRevision) || item.expectedRevision < 0 ||
      item.expectedRevision !== snapshot?.revision || !item.boundRow || typeof item.boundRow !== 'object' ||
      Array.isArray(item.boundRow) || Object.keys(item.boundRow).length !== 1 || !Object.hasOwn(item.boundRow, 'appendSlot')) return;
  const { appendSlot } = item.boundRow;
  if (!Number.isSafeInteger(appendSlot) || appendSlot < 0 || !Array.isArray(sources) || !Object.hasOwn(sources, appendSlot)) return;
  const { field, index, actionKey, labelKey } = sources[appendSlot];
  const { values } = snapshot;
  if (!values || !Object.hasOwn(values, field) || !Array.isArray(values[field]) || !Object.hasOwn(values[field], index)) return;
  const row = values[field][index];
  if (!row || typeof row !== 'object' || Array.isArray(row) || [actionKey, labelKey].some(key =>
    !Object.hasOwn(row, key) || Object.hasOwn(values, [field, index, key].join('.')))) return;
  const action = row[actionKey], text = item.text;
  if (typeof row[labelKey] !== 'string' || !row[labelKey].trim() || typeof text !== 'string' || !text.trim() ||
      !text.isWellFormed() || /[/|\\{}<>\p{Cc}\p{Zl}\p{Zp}]/u.test(text)) return;
  if (action === '/send ' + text ||
      (text.startsWith('前往') && text.slice(2).trim() && action === '/前往 ' + text.slice(2))) return text;
}

// The private picker owns the real click. A detached field is available only
// while the original ancestor's delegated click listener is on the stack.
export function createBoundRowAppendHandler({ bindings, sources, stage, resolve, readSnapshot, readActivity }) {
  if (!Array.isArray(sources) || !sources.length || typeof stage !== 'function' || typeof readActivity !== 'function') return;
  const spans = document.body.querySelectorAll('span[data-cmd]');
  const original = new Map(bindings.filter(binding => !binding.name || binding.name === 'data-cmd')
    .map(binding => [binding.node, binding.source]));
  const controls = new Map(), ancestors = new Set();
  for (const [appendSlot, source] of sources.entries()) {
    const node = spans[source.position], label = node?.firstChild;
    const prefix = '{{' + source.field + '.' + source.index + '.';
    if (!label || node.childNodes.length !== 1 || label.nodeType !== 3 ||
        original.get(node) !== prefix + source.actionKey + '}}' || original.get(label) !== prefix + source.labelKey + '}}') continue;
    const parents = [];
    for (let parent = node.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
      parents.push(parent);
      ancestors.add(parent);
    }
    if (parents.length) controls.set(node, { appendSlot, label, parents });
  }
  if (!controls.size) return;
  const readValue = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').get;
  const create = document.createElement.bind(document), defer = setTimeout;
  const clicks = new WeakMap();
  let active, retired = false;
  window.addEventListener('pagehide', () => { retired = true; active = undefined; }, { once: true });
  document.addEventListener('click', event => {
    const node = event.target, entry = controls.get(node);
    if (retired || !entry || event.defaultPrevented) return;
    const snapshot = readSnapshot();
    if (!snapshot) return;
    const { appendSlot, label, parents } = entry, source = sources[appendSlot];
    const action = node.getAttribute('data-cmd'), title = label.data;
    const text = action?.startsWith('/send ') ? action.slice(6) : action?.startsWith('/前往 ') ? '前往' + action.slice(4) : undefined;
    const item = { kind: 'interaction', boundRow: { appendSlot }, text, expectedRevision: snapshot.revision };
    const before = readActivity();
    const matches = current => !retired && !event.defaultPrevented && before === readActivity() &&
      document.visibilityState === 'visible' && node.isConnected && node.ownerDocument === document &&
      node.childNodes.length === 1 && node.firstChild === label && label.data === title && node.getAttribute('data-cmd') === action &&
      parents.every((parent, i) => (i ? parents[i - 1] : node).parentElement === parent && !parent.onclick) &&
      parents.at(-1).parentElement === document.body && !node.onclick && node.getAttribute('role') === 'button' &&
      !node.closest('button,a,label,form,[inert],[hidden],[aria-hidden="true"],[aria-disabled="true"],[aria-pressed],' +
        '[disabled],[onclick],[data-prompt],[data-display-action],[data-slash],[contenteditable],[popovertarget]') &&
      !node.parentElement.closest('[data-cmd],[role="button"]') && node.getClientRects().length &&
      node.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) && resolve(item, current, sources) !== undefined &&
      current.values[source.field][source.index][source.labelKey] === title &&
      current.values[source.field][source.index][source.actionKey] === action;
    if (matches(snapshot)) clicks.set(event, { event, item, matches, parents });
  }, true);

  // A promise may run between two listeners while eventPhase is still 3.
  // Preserve native option handling, order, identity and exception reporting;
  // do not change the document, any prototype, or the click itself.
  for (const parent of ancestors) {
    if (!Object.isExtensible(parent) || Object.hasOwn(parent, 'addEventListener') || Object.hasOwn(parent, 'removeEventListener')) continue;
    const add = parent.addEventListener, remove = parent.removeEventListener, wrappers = new WeakMap();
    function wrap(listener) {
      return function(event) {
        const click = clicks.get(event);
        if (!click || event.eventPhase !== 3 || !click.parents.includes(this)) return Reflect.apply(listener, this, [event]);
        const prior = active;
        active = { click, parent: this, stopped: event.cancelBubble };
        try { return Reflect.apply(listener, this, [event]); }
        catch (error) { click.cancelled = true; throw error; }
        finally { active = prior; }
      };
    }
    Object.defineProperties(parent, {
      addEventListener: { configurable: true, writable: true, value(type, listener, ...options) {
        if (this !== parent || type !== 'click' || typeof listener !== 'function') return add.apply(this, arguments);
        if (!wrappers.has(listener)) wrappers.set(listener, wrap(listener));
        return add.call(this, type, wrappers.get(listener), ...options);
      } },
      removeEventListener: { configurable: true, writable: true, value(type, listener, ...options) {
        if (this !== parent || type !== 'click' || !wrappers.has(listener)) return remove.apply(this, arguments);
        return remove.call(this, type, wrappers.get(listener), ...options);
      } },
    });
  }
  return () => {
    if (!active || retired) return;
    const run = active, { click } = run, { event, item, matches } = click;
    if (click.queried) { click.cancelled = true; return; }
    if (run.stopped || !event.cancelBubble || event.currentTarget !== run.parent || window.event !== event || !matches(readSnapshot())) return;
    click.queried = true;
    const publish = stage(event, item);
    if (typeof publish !== 'function') return;
    // A nonempty local witness distinguishes append from replacement. Neither
    // the current composer nor any part of the witness travels over the port.
    const box = create('textarea'), before = '… ', expected = before + '\n' + item.text;
    box.value = before;
    let inputs = 0;
    box.addEventListener('input', input => {
      if (++inputs !== 1 || active !== run || !input.bubbles || input.target !== box || box.isConnected ||
          readValue.call(box) !== expected) click.cancelled = true;
    });
    defer(() => {
      if (!click.cancelled && inputs === 1 && !event.eventPhase && !box.isConnected &&
          readValue.call(box) === expected && matches(readSnapshot())) publish();
      clicks.delete(event);
    }, 0);
    return box;
  };
}
