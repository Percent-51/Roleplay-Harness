import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';

/** Select fixed native transport functions only; never execute client apply. */
export async function extractGalHttp({ sourceRoot }) {
  const plugin = join(resolve(sourceRoot), 'tavern-plugin');
  const require = createRequire(join(plugin, 'package.json'));
  const { parse } = require('acorn');
  const selections = [
    ['src/client/main.js', ['readTavernJsonResponse']],
    ['src/client/rpc-transport.cjs', ['rpcFetchPriority', 'createPresentationQueue']],
  ];
  const originals = [];
  for (const [path, names] of selections) {
    const text = await readFile(join(plugin, path), 'utf8');
    const tree = parse(text, { ecmaVersion: 'latest', sourceType: 'script' });
    const found = new Map();
    function walk(node) {
      if (!node || typeof node !== 'object') return;
      if (node.type === 'FunctionDeclaration' && names.includes(node.id?.name)) {
        if (found.has(node.id.name)) throw new Error(`DSHT_GAL_HTTP_SEAM:${node.id.name}`);
        found.set(node.id.name, node);
      }
      for (const value of Object.values(node)) {
        if (Array.isArray(value)) value.forEach(walk);
        else if (value && typeof value === 'object') walk(value);
      }
    }
    walk(tree);
    for (const name of names) {
      const node = found.get(name);
      if (!node) throw new Error(`DSHT_GAL_HTTP_SEAM:${name}`);
      originals.push({ path, name, text: text.slice(node.start, node.end) });
    }
  }
  return { originals, source: '// AGPL-3.0; fixed native HTTP helpers, unchanged function bodies.\n' +
    originals.map(item => item.text).join('\n') +
    '\nexport { readTavernJsonResponse, rpcFetchPriority, createPresentationQueue };\n' };
}
