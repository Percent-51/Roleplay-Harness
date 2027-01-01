import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { extractPermanentStoryRuntime } from './extract-permanent-story-runtime.candidate.mjs';

/** Four unchanged native declarations, in the existing single Story factory.
 * Never execute createPlayControlsFeatureModule or boot the native app. */
export async function extractStoryBodyEditorRuntime(input) {
  const plugin = join(resolve(input.sourceRoot), 'tavern-plugin');
  const text = await readFile(join(plugin, 'lib/client.js'), 'utf8');
  const { parse } = createRequire(join(plugin, 'package.json'))('acorn');
  const names = ['bodyEditPanel', 'setBodyEditPanel', 'useBodyEditPanel', 'BodyEditPanel'];
  const found = new Map();
  function take(name, source) {
    if (found.has(name)) throw new Error(`DSHT_BODY_EDITOR_DUPLICATE:${name}`);
    found.set(name, source);
  }
  function walk(node) {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'FunctionDeclaration' && names.includes(node.id?.name))
      take(node.id.name, text.slice(node.start, node.end));
    if (node.type === 'VariableDeclaration') for (const part of node.declarations)
      if (names.includes(part.id?.name)) take(part.id.name, `${node.kind} ${text.slice(part.start, part.end)};`);
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) value.forEach(walk);
      else if (value && typeof value === 'object') walk(value);
    }
  }
  walk(parse(text, { ecmaVersion: 'latest', sourceType: 'script' }));
  for (const name of names) if (!found.has(name)) throw new Error(`DSHT_BODY_EDITOR_SOURCE:${name}`);
  const base = await extractPermanentStoryRuntime({ ...input,
    galRoots: [...new Set([...input.galRoots, 'notifyTavernDataChanged', 'tavernPlayEvents'])] });
  const before = `\nreturn {${base.roots.join(',')}};\n}\n`;
  const roots = [...base.roots, 'BodyEditPanel', 'openNativeBodyEdit', 'inspectNativeBodyEdit'];
  const after = `\n${names.map(name => found.get(name)).join('\n')}\n` +
    `function openNativeBodyEdit(detail) { window.dispatchEvent(new CustomEvent('dsh-tavern-open-body-edit', {detail})); }\n` +
    `function inspectNativeBodyEdit() { return bodyEditPanel.value; }\n` +
    `return {${roots.join(',')}};\n}\n`;
  if (base.source.split(before).length !== 2) throw new Error('DSHT_BODY_EDITOR_FACTORY_SEAM');
  const source = base.source.replace(before, after);
  if (source.replace(after, before) !== base.source) throw new Error('DSHT_BODY_EDITOR_REVERSE');
  parse(source, { ecmaVersion: 'latest', sourceType: 'module' });
  return { ...base, source, roots, bodyEditor: {
    declarations: names.map(name => ({ name, source: found.get(name) })),
    seam: { before, after }, reversedToPermanentStoryExact: true, newRuntimeFactories: 0,
  } };
}
