import assert from 'node:assert/strict';
import { readFile, writeFile, realpath } from 'node:fs/promises';
import { appendFileSync } from 'node:fs';
import { createRequire, registerHooks } from 'node:module';
import { resolve, join, relative, isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';

const modulePaths = ['tavern-plugin/lib/index.js', 'tavern-plugin/lib/domain/body-editor.js', 'tavern-plugin/lib/hooks/turn-lifecycle.js'];
const legacyModulePath = 'tavern-plugin/lib/domain/native-conversation-storage.js';
const expectedModules = count => {assert.equal(count,5,'Explicit synchronization graph requires all five fixed modules');return [...modulePaths,legacyModulePath,'tavern-plugin/lib/rpc/play.js']};
const inside = (root, path) => { const value = relative(root, path); return value !== '' && !isAbsolute(value) && value !== '..' && !value.startsWith('../') && !value.startsWith('..\\'); };

/** Relocate code tokens only; embedded scripts and strings retain their original bytes. */
export function relocateNativeMutationModule(text, originalPath, parse) {
  const require = createRequire(originalPath), originalUrl = pathToFileURL(originalPath).href;
  const changes = [];
  const replace = (node, value, kind) => changes.push({ start: node.start, end: node.end, before: text.slice(node.start,node.end), after: JSON.stringify(value), kind });
  const sourceUrl = value => value.startsWith('.') ? new URL(value, originalUrl).href : value.startsWith('node:') ? value : pathToFileURL(require.resolve(value)).href;
  const walk = node => {
    if (!node || typeof node !== 'object') return;
    if (['ImportDeclaration','ExportNamedDeclaration','ExportAllDeclaration'].includes(node.type) && typeof node.source?.value === 'string')
      replace(node.source, sourceUrl(node.source.value), 'static-source');
    if (node.type === 'ImportExpression' && typeof node.source?.value === 'string') replace(node.source, sourceUrl(node.source.value), 'dynamic-source');
    if (node.type === 'MemberExpression' && node.object?.type === 'MetaProperty' && node.object.meta?.name === 'import' && node.object.property?.name === 'meta'
      && ((!node.computed && node.property?.name === 'url') || (node.computed && node.property?.value === 'url'))) replace(node, originalUrl, 'original-meta-url');
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) { for (const child of value) if (child?.type) walk(child); }
      else if (value?.type) walk(value);
    }
  };
  walk(parse(text, { ecmaVersion: 'latest', sourceType: 'module' }));
  changes.sort((a,b) => a.start - b.start);
  let source = '', cursor = 0;
  for (const change of changes) {
    assert.ok(change.start >= cursor, 'AST重定位不得有重叠token');
    source += text.slice(cursor,change.start); change.relocatedStart = source.length;
    source += change.after; change.relocatedEnd = source.length; cursor = change.end;
  }
  source += text.slice(cursor);
  let reversed = source;
  for (const change of [...changes].reverse()) reversed = reversed.slice(0,change.relocatedStart) + change.before + reversed.slice(change.relocatedEnd);
  assert.equal(reversed, text, 'AST重定位完整逆转须等原投影');
  parse(source, { ecmaVersion: 'latest', sourceType: 'module' });
  return { source, changes, originalUrl };
}

export async function prepareNativeMutationGraph({ instanceRoot, sourceRoot, inputs }) {
  const root = await realpath(instanceRoot), source = await realpath(sourceRoot), control = await realpath(join(root,'control'));
  assert.ok(inside(root,control)); const selectedPaths=expectedModules(inputs.length);
  assert.deepEqual([...inputs.map(item => item.relativePath)].sort(), [...selectedPaths].sort(), '只接受三个固定原native模块及显式旧历史第四模块');
  const require = createRequire(join(source,'tavern-plugin/package.json')), { parse } = require('acorn');
  const modules = [];
  for (const input of inputs) {
    const canonical = await realpath(join(source,input.relativePath)); assert.ok(inside(source,canonical));
    const [original, baseline, projection] = await Promise.all([readFile(canonical,'utf8'),readFile(input.baselinePath,'utf8'),readFile(input.projectionPath,'utf8')]);
    assert.equal(original,baseline,'固定native全文须等已核原基线');
    const projected = relocateNativeMutationModule(projection,canonical,parse);
    const modulePath = join(control, `native-mutation-${randomUUID()}.mjs`);
    await writeFile(modulePath,projected.source,{flag:'wx'});
    modules.push({ ...input, baselinePath:resolve(input.baselinePath), projectionPath:resolve(input.projectionPath), canonical,
      modulePath, canonicalUrl:pathToFileURL(canonical).href, moduleUrl:pathToFileURL(modulePath).href, changes:projected.changes });
  }
  const licensePath = join(control,`native-mutation-${randomUUID()}-AGPL-3.0.txt`);
  await writeFile(licensePath,await readFile(join(source,'LICENSE')),{flag:'wx'});
  const descriptor = { version:3,moduleCount:selectedPaths.length,instanceRoot:root,sourceRoot:source,modules,licensePath,auditPath:join(control,`native-mutation-${randomUUID()}.jsonl`) };
  const descriptorPath = join(control,`native-mutation-${randomUUID()}.json`);
  await writeFile(descriptorPath,JSON.stringify(descriptor,null,2)+'\n',{flag:'wx'});
  return { descriptorPath,modules,auditPath:descriptor.auditPath };
}

export async function installNativeMutationGraph({ descriptorPath,instanceRoot,sourceRoot }, { register = registerHooks } = {}) {
  const root = await realpath(instanceRoot), source = await realpath(sourceRoot), control = await realpath(join(root,'control'));
  const descriptorFile = await realpath(descriptorPath); assert.ok(inside(root,control) && inside(control,descriptorFile));
  const descriptor = JSON.parse(await readFile(descriptorFile,'utf8'));
  assert.equal(descriptor.version,3);const selectedPaths=expectedModules(descriptor.moduleCount); assert.equal(descriptor.modules.length,descriptor.moduleCount,'Explicit graph module count must not lose the fourth history module'); assert.equal(descriptor.instanceRoot,root); assert.equal(descriptor.sourceRoot,source);
  const licensePath = await realpath(descriptor.licensePath);
  assert.ok(inside(control, licensePath), 'Original license copy must belong to this control directory');
  assert.equal(await readFile(licensePath, 'utf8'), await readFile(join(source, 'LICENSE'), 'utf8'),
    'Installation requires the complete original license text');
  assert.deepEqual(descriptor.modules.map(item=>item.relativePath).sort(),[...selectedPaths].sort());
  const require = createRequire(join(source,'tavern-plugin/package.json')), { parse } = require('acorn'), mapping = new Map();
  for (const item of descriptor.modules) {
    const canonical = await realpath(join(source,item.relativePath)), modulePath = await realpath(item.modulePath);
    assert.ok(inside(source,canonical) && inside(control,modulePath)); assert.equal(item.canonical,canonical);
    const [current,baseline,projection,compiled] = await Promise.all([readFile(canonical,'utf8'),readFile(item.baselinePath,'utf8'),readFile(item.projectionPath,'utf8'),readFile(modulePath,'utf8')]);
    assert.equal(current,baseline,'原native基线变化时不能安装');
    assert.equal(compiled,relocateNativeMutationModule(projection,canonical,parse).source,'control模块须全文等对应完整投影的AST重定位');
    mapping.set(pathToFileURL(canonical).href,pathToFileURL(modulePath).href);
  }
  assert.equal(mapping.size,selectedPaths.length); assert.ok(inside(control,resolve(descriptor.auditPath)));
  appendFileSync(descriptor.auditPath,JSON.stringify({at:new Date().toISOString(),phase:'registered',pid:process.pid,moduleCount:selectedPaths.length})+'\n');
  const hooks = register({resolve(specifier,context,nextResolve) {
    const result = nextResolve(specifier,context), url = mapping.get(result.url);
    if (!url) return result;
    appendFileSync(descriptor.auditPath,JSON.stringify({at:new Date().toISOString(),phase:'resolved',specifier,originalUrl:result.url,moduleUrl:url})+'\n');
    return {...result,url};
  }});
  return {deregister:()=>hooks.deregister(),auditPath:descriptor.auditPath,mapping};
}
