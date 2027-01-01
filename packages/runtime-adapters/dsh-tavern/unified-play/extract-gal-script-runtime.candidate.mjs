import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { extractNativeGalRuntime } from './extract-gal-runtime.mjs';
import { extractFrameRuntime } from './extract-frame-runtime.mjs';
import { galHostBindings } from './build-gal.mjs';

export const scriptRoots = ['createTavernScriptExecutionModule', 'tavernScriptRuntimeReady',
  'installFrameStorageBridge', 'createTavernFrameSlashExecutor', 'tavernErrorHub', 'cardStagePrefs', 'cardStageKey'];

/** Union of the fixed native factory, not two factories on one document.
 * Reuse the existing Frame adapter's exact declaration bodies and wrappers;
 * this candidate never writes either approved extractor or native source. */
export async function extractSingleGalScriptRuntime({ sourceRoot, galRoots }) {
  const text = await readFile(join(resolve(sourceRoot), 'tavern-plugin/lib/client.js'), 'utf8');
  const { parse } = createRequire(join(resolve(sourceRoot), 'tavern-plugin/package.json'))('acorn');
  const frame = await extractFrameRuntime({ sourceRoot, requestedRoots: scriptRoots });
  const frameTree = parse(frame.source, { ecmaVersion: 'latest', sourceType: 'module' });
  const frameDeclarations = new Map(), initializers = [], wrappers = [];
  for (const statement of frameTree.body) {
    const node = statement.type === 'ExportNamedDeclaration' ? statement.declaration : statement;
    if (!node) continue;
    if (node.type === 'FunctionDeclaration') {
      if (['configureFrameRuntime', 'flushFrameStorage'].includes(node.id.name)) wrappers.push(frame.source.slice(node.start, node.end));
      else frameDeclarations.set(node.id.name, frame.source.slice(node.start, node.end));
    } else if (node.type === 'VariableDeclaration') for (const declaration of node.declarations) {
      if (declaration.id.type === 'Identifier') frameDeclarations.set(declaration.id.name,
        `${node.kind} ${frame.source.slice(declaration.start, declaration.end)};`);
    } else if (node.type === 'ExpressionStatement' && node.expression.type === 'AssignmentExpression' &&
      node.expression.left.object?.name === 'applyTavernVariableReceipt' &&
      ['indexApi', 'turnFields'].includes(node.expression.left.property?.name)) initializers.push(frame.source.slice(node.start, node.end));
  }
  if (initializers.length !== 2 || wrappers.length !== 2) throw Error('DSHT_SINGLE_FACTORY_SCRIPT_INITIALIZERS');
  const roots = [...new Set([...galRoots, ...scriptRoots, 'createIndexedArrayApi', 'createTurnFieldIndex'])];
  const original = await extractNativeGalRuntime({ sourceRoot, roots, bindings: galHostBindings });
  const originalTree = parse(text, { ecmaVersion: 'latest', sourceType: 'script' });
  let factory;
  function visit(node) {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'Property' && node.key?.name === 'factory' && node.value?.body?.type === 'BlockStatement') factory = node.value;
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) value.forEach(visit);
      else if (value && typeof value === 'object') visit(value);
    }
  }
  visit(originalTree); if (!factory) throw Error('DSHT_SINGLE_FACTORY_SOURCE');
  const originals = new Map();
  for (const node of factory.body.body) {
    if (node.type === 'FunctionDeclaration') originals.set(node.id.name, text.slice(node.start, node.end));
    if (node.type === 'VariableDeclaration') for (const declaration of node.declarations) {
      if (declaration.id.type === 'Identifier') originals.set(declaration.id.name, `${node.kind} ${text.slice(declaration.start, declaration.end)};`);
    }
  }
  let source = original.source; const seams = [];
  for (const [name, after] of frameDeclarations) {
    const before = originals.get(name);
    // Frame's name-based selector may retain unrelated unchanged declarations.
    // The Gal selector resolves actual symbols; project only real adaptations.
    if (before === after) continue;
    if (!original.declarations.includes(name)) throw Error(`DSHT_SINGLE_FACTORY_SCRIPT_DECLARATION:${name}`);
    if (!before || source.split(before).length !== 2) throw Error(`DSHT_SINGLE_FACTORY_DECLARATION_SEAM:${name}`);
    if (before !== after) { source = source.replace(before, after); seams.push({ name, before, after }); }
  }
  const storageBefore = 'return { load, flush, snapshot, capability, register, receive, start, stop, readZoom, writeZoom, zoomLoaded: () => loaded, loaded: () => loaded, seen, markSeen };';
  const storageAfter = storageBefore.replace('seen, markSeen };', 'seen, markSeen, pendingWrites: () => pending.length };');
  if (source.split(storageBefore).length !== 2) throw Error('DSHT_SINGLE_FACTORY_STORAGE_SEAM');
  source = source.replace(storageBefore, storageAfter); seams.push({ name: 'forkFrameStorage.pendingWrites', before: storageBefore, after: storageAfter });
  const returnBefore = `\nreturn {${roots.join(',')}};\n}\n`;
  const returned = [...roots, 'configureFrameRuntime', 'flushFrameStorage'];
  const returnAfter = `\n${initializers.join('\n')}\n${wrappers.join('\n')}\nreturn {${returned.join(',')}};\n}\n`;
  if (source.split(returnBefore).length !== 2) throw Error('DSHT_SINGLE_FACTORY_RETURN');
  source = source.replace(returnBefore, returnAfter); seams.push({ name: 'original script initializers and existing Frame wrappers', before: returnBefore, after: returnAfter });
  let restored = source;
  for (const { before, after } of [...seams].reverse()) {
    if (restored.split(after).length !== 2) throw Error('DSHT_SINGLE_FACTORY_REVERSE_SEAM');
    restored = restored.replace(after, before);
  }
  if (restored !== original.source) throw Error('DSHT_SINGLE_FACTORY_REVERSE');
  return { ...original, source, roots: returned, frameRoots: scriptRoots, frameDeclarations: frame.declarations,
    initializers, adaptedDeclarations: seams.map(row => row.name), reversedOriginalExact: true };
}
