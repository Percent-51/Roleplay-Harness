// Each reader has a separate vocabulary. A shared name is still a match boundary,
// but cannot select an edge (including a shorter name inside it).
function register(root, name, edge) {
  let node = root;
  for (const char of name) {
    if (!node.has(char)) node.set(char, new Map());
    node = node.get(char);
  }
  node.edge = node.edge === undefined ? edge : null;
}

function* mentions(root, excerpt) {
  const chars = Array.from(excerpt);
  for (let start = 0; start < chars.length;) {
    let node = root, edge, end = start + 1;
    for (let i = start; i < chars.length; i++) {
      node = node.get(chars[i]);
      if (!node) break;
      if (node.edge !== undefined) {
        edge = node.edge;
        end = i + 1;
      }
    }
    if (edge) yield edge;
    start = end;
  }
}

// Resolve ambiguity before intersecting with the room. A missing person,
// an off-site target and the player can all shadow an otherwise valid name.
export function indexRelays(rows) {
  const owners = new Map();
  for (const { owner, target, names } of rows) {
    if (!owners.has(owner)) owners.set(owner, { names: new Map(), labels: new Map() });
    const reader = owners.get(owner);
    for (const name of names) reader.names.set(name, reader.names.has(name) ? null : target);
  }
  for (const { names, labels } of owners.values()) {
    for (const [name, target] of names) if (target && !labels.has(target)) labels.set(target, name);
  }
  return Object.freeze({
    label: (owner, target) => owners.get(owner)?.labels.get(target),
    resolve: (owner, name) => owners.get(owner)?.names.get(name),
  });
}

export function indexRelations(rows, relay) {
  const readers = new Map();
  for (const { owner, target, names, text } of rows) {
    if (!readers.has(owner)) readers.set(owner, { targets: new Map(), root: new Map() });
    const { targets, root } = readers.get(owner);
    const edge = Object.freeze({ name: relay?.label(owner, target) ?? names[0], text });
    targets.set(target, edge);
    for (const name of names) register(root, name, edge);
  }
  return function relationsFor(owner, current, present) {
    const reader = readers.get(owner);
    if (!reader) return { mentioned: [], nearby: [] };
    const found = new Set();
    for (const { excerpt } of current) {
      for (const edge of mentions(reader.root, excerpt)) found.add(edge);
    }
    const nearby = [];
    for (const id of [...present, 'player']) {
      const edge = reader.targets.get(id);
      if (edge && !found.has(edge)) nearby.push(edge);
    }
    return { mentioned: [...found], nearby };
  };
}
