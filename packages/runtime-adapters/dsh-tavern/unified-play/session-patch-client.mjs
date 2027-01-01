/** Select the official event-local reader from the server's own patched client.
 * No Session implementation, event vocabulary or patch is recreated here. */
export function sliceSessionWireReader(source, parse) {
  const tree = parse(source, { ecmaVersion: 'latest', sourceType: 'script' });
  function walk(node, visit, parent, key) {
    if (!node || typeof node !== 'object') return;
    if (typeof node.type === 'string') visit(node, parent, key);
    for (const [name, value] of Object.entries(node)) {
      if (Array.isArray(value)) for (const item of value) walk(item, visit, node, name);
      else if (value && typeof value === 'object') walk(value, visit, node, name);
    }
  }
  let factory;
  walk(tree, node => {
    if (node.type === 'Property' && node.key?.name === 'factory' && node.value?.body?.type === 'BlockStatement') {
      if (factory) throw new Error('DSHT_SESSION_PATCH_FACTORY');
      factory = node.value;
    }
  });
  if (!factory) throw new Error('DSHT_SESSION_PATCH_FACTORY');
  const declarations = new Map();
  for (const statement of factory.body.body) {
    if (statement.type === 'FunctionDeclaration') declarations.set(statement.id.name, { node: statement, text: source.slice(statement.start, statement.end) });
    else if (statement.type === 'VariableDeclaration') for (const node of statement.declarations) {
      if (node.id.type === 'Identifier') declarations.set(node.id.name, { node, text: `${statement.kind} ${source.slice(node.start, node.end)};` });
    }
  }
  const selected = new Set();
  function select(name) {
    if (selected.has(name)) return;
    const entry = declarations.get(name);
    if (!entry) throw new Error(`DSHT_SESSION_PATCH_READER:${name}`);
    selected.add(name);
    walk(entry.node, (node, parent, key) => {
      if (node.type !== 'Identifier' || !declarations.has(node.name)) return;
      if (parent?.type === 'MemberExpression' && key === 'property' && !parent.computed) return;
      if (parent?.type === 'Property' && key === 'key' && !parent.computed) return;
      select(node.name);
    });
  }
  select('assertSessionWireEvent');
  const body = [...declarations].filter(([name]) => selected.has(name)).map(([, entry]) => entry.text).join('\n');
  // A drifting dependency on the application/Gateway must be handled as an
  // explicit build change, not evaluated as an entire client factory.
  if (/\brequire\s*\(|__ModuleLoader__|\bexports\b/.test(body)) throw new Error('DSHT_SESSION_PATCH_READER_DEPENDENCY');
  return `${body}\nexport { assertSessionWireEvent };`;
}

export async function importSessionWireReader(source, host) {
  const url = host.URL.createObjectURL(new host.Blob([source], { type: 'text/javascript' }));
  try { return await import(url); } finally { host.URL.revokeObjectURL(url); }
}

/** Work documents consume raw records via readNative rather than the complete
 * DSH UI's SessionEventStream. Install the very same official local validator
 * on that path, prove its replacement/append distinction, then confirm it. */
export function createSessionPatchReader({ window: host, parse, load = source => importSessionWireReader(source, host) }) {
  let installed;
  return async function install({ rpc, readNative }) {
    if (installed) return installed;
    installed = (async () => {
      const { patch } = await rpc('getSessionPatchStatus');
      if (patch?.protocol !== 1 || patch.serverReady !== true) throw new Error(patch?.reason || 'DSHT_SESSION_PATCH_UNAVAILABLE');
      try {
        const client = await rpc('getSessionPatchClient');
        if (!client.source) throw new Error(client.reason || 'DSHT_SESSION_PATCH_SOURCE');
        const { assertSessionWireEvent } = await load(sliceSessionWireReader(client.source, parse));
        const probe = { type: 'assistant/message', seq: 2, time: 0, data: { message: { role: 'assistant', content: [] } },
          surfaceOp: { op: 'replace', startSeq: 1, endSeq: 1 }, sourceEventSeqs: [1] };
        assertSessionWireEvent(probe);
        let rejected = false;
        try { assertSessionWireEvent({ ...probe, surfaceOp: 'append' }); } catch { rejected = true; }
        if (!rejected) throw new Error('DSHT_SESSION_PATCH_APPEND_GUARD');
        const validate = snapshot => {
          if (!Array.isArray(snapshot?.opening?.records)) throw new Error('DSHT_NATIVE_REPLY');
          for (const record of snapshot.opening.records) if (record.type === 'event') assertSessionWireEvent(record.event);
          return snapshot;
        };
        validate(await readNative());
        const result = await rpc('confirmSessionPatch', { protocol: 1, installed: true });
        if (result.patch?.clientReady !== true) throw new Error(result.patch?.reason || 'DSHT_SESSION_PATCH_CONFIRM');
        return validate;
      } catch (error) {
        try { await rpc('confirmSessionPatch', { protocol: 1, installed: false, reason: error.message }); } catch {}
        throw error;
      }
    })();
    return installed;
  };
}
