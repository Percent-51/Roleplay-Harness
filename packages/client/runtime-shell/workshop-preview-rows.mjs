import { readAuthorPath } from '../../compatibility/st-compat/author-state-map.mjs';

function distinctAttribute(elements, items, prefix) {
  for (const { name, value } of elements[0].attributes) {
    if (!name.startsWith('data-') || !value.startsWith(prefix + '0.') || !value.endsWith('}}')) continue;
    const field = value.slice(prefix.length + 2, -2), path = field.split('.');
    const seen = new Set();
    const unique = elements.every((element, i) => {
      if (element.getAttribute(name) !== prefix + i + '.' + field + '}}') return false;
      const item = readAuthorPath(items[i], path);
      if (!['number', 'string', 'boolean'].includes(typeof item) || seen.has(String(item))) return false;
      seen.add(String(item));
      return true;
    });
    if (unique) return true;
  }
  return false;
}

// One tracker per mounted document. Keep a listener's original element only
// when the entire row and its bound identity survive in their original order.
export function trackPreviewRows(bindings, identity) {
  let repeated = 0, candidate, previous;
  bindings.repeat = (root, items, rows, source) => {
    if (++repeated !== 1 || root.includes('.') || !Array.isArray(items) || items.length < 2 ||
        source.includes('{{#') || /{{\s*@/.test(source) || source.includes(root + '.')) return;
    const index = new Map(items.map((item, i) => [JSON.stringify(item), i]));
    if (index.size !== items.length) return;
    candidate = { root, items, rows: rows.map(row => row.trim()), index };
  };
  bindings.prepareRows = parsed => {
    if (repeated !== 1 || !candidate || parsed.querySelector('[data-rph-trial-row]')) return;
    const { root, items, rows } = candidate;
    const prefix = '{{' + root + '.';
    // Do not detach a nested control, or change an unrelated fixed subscript
    // elsewhere in the template. Keep positional and multi-node rows on boot.
    const count = text => text.split(prefix).length - 1;
    const html = parsed.documentElement.outerHTML;
    if (html.includes('{{' + root + '}}') || count(html) !== count(rows.join(''))) return;
    const elements = [];
    let parent;
    for (const element of parsed.body.querySelectorAll('*')) {
      const row = elements.length;
      if (![...element.attributes].some(attr => attr.value.startsWith(prefix + row + '.') && attr.value.endsWith('}}'))) continue;
      if (element.outerHTML !== rows[row] || parent && element.parentElement !== parent) return;
      parent = element.parentElement;
      elements.push(element);
    }
    if (elements.length === rows.length && distinctAttribute(elements, items, prefix)) {
      // Removed by the guest before author scripts run. DOM positions can
      // change when the bootstrap adds scripts and the local chat facade.
      for (const element of elements) element.setAttribute('data-rph-trial-row', '');
      identity.previewRows = root;
      previous = rows.map((_, i) => i);
    }
  };
  return snapshot => {
    if (!previous) return bindings.changed(snapshot) ? null : {};
    const { root, items, index } = candidate;
    const next = snapshot.values[root];
    if (!Array.isArray(next) || !next.length || next.length > previous.length) return null;
    const remaining = next.map(item => index.get(JSON.stringify(item)));
    let cursor = 0;
    for (const old of previous) if (remaining[cursor] === old) cursor++;
    if (cursor !== remaining.length || bindings.changed({ values: { ...snapshot.values, [root]: items } })) return null;
    previous = remaining;
    return { previewRows: remaining };
  };
}
