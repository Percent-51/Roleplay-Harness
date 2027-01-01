import assert from 'node:assert/strict';
import { readFile, writeFile, realpath } from 'node:fs/promises';
import { appendFileSync } from 'node:fs';
import { createRequire, registerHooks } from 'node:module';
import { dirname, join, resolve, relative, isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { addNativeMemoryDispatchBoundary } from './native-llm-dispatch-projection.candidate.mjs';

const inside = (root, file) => { const value = relative(root, file); return value !== '' && !isAbsolute(value) && value !== '..' && !value.startsWith('../') && !value.startsWith('..\\'); };
const packageName = '@deepseek-ai/dsh-llm';
function relocate(source, canonical) {
  const require = createRequire(canonical), url = pathToFileURL(canonical).href;
  const meta = 'createRequire(import.meta.url)("../package.json")';
  assert.equal(source.split(meta).length - 1, 1, '须保原LLM唯一版本读取来源');
  return source.replace(/^(import [^\n]+ from )"([^"\n]+)";$/gm, (all, prefix, name) =>
    prefix + JSON.stringify(name.startsWith('node:') || name.startsWith('file:') ? name : pathToFileURL(require.resolve(name)).href) + ';')
    .replace(meta, `createRequire(${JSON.stringify(url)})("../package.json")`);
}
async function expectedModule(canonical, originalPath, projectionPath) {
  const [actual, original, projection] = await Promise.all([readFile(canonical, 'utf8'), readFile(originalPath, 'utf8'), readFile(projectionPath, 'utf8')]);
  assert.equal(actual, original, '原LLM全文须等本次已核原输入');
  assert.equal(projection, addNativeMemoryDispatchBoundary(original).source, '须是原LLM完整准确派发投影');
  return relocate(projection, canonical);
}

/** Third explicit descriptor for this controlled use only. Never edits the
 * installed LLM/runtime. Its full original license stays beside the module. */
export async function prepareNativeLlmDispatchOverride({ instanceRoot, runtimeRoot, reviewedOriginalPath, reviewedProjectionPath }) {
  const root = await realpath(instanceRoot), runtime = await realpath(runtimeRoot), control = await realpath(join(root, 'control'));
  assert.ok(inside(root, control));
  const require = createRequire(join(runtime, 'package.json')), canonical = require.resolve(packageName);
  const source = await expectedModule(canonical, reviewedOriginalPath, reviewedProjectionPath);
  const modulePath = join(control, `native-llm-dispatch-${randomUUID()}.mjs`);
  await writeFile(modulePath, source, { flag: 'wx' });
  const licensePath = join(control, `native-llm-dispatch-${randomUUID()}-LICENSE.txt`);
  await writeFile(licensePath, await readFile(join(dirname(canonical), '../LICENSE')), { flag: 'wx' });
  const descriptor = { version: 1, instanceRoot: root, runtimeRoot: runtime, canonical, modulePath, licensePath,
    reviewedOriginalPath: resolve(reviewedOriginalPath), reviewedProjectionPath: resolve(reviewedProjectionPath),
    auditPath: join(control, `native-llm-dispatch-${randomUUID()}.jsonl`) };
  const descriptorPath = join(control, `native-llm-dispatch-${randomUUID()}.json`);
  await writeFile(descriptorPath, JSON.stringify(descriptor, null, 2) + '\n', { flag: 'wx' });
  return { ...descriptor, descriptorPath };
}
export async function installNativeLlmDispatchOverride({ descriptorPath, instanceRoot, runtimeRoot }, { register = registerHooks } = {}) {
  const root = await realpath(instanceRoot), runtime = await realpath(runtimeRoot), control = await realpath(join(root, 'control'));
  const file = await realpath(descriptorPath); assert.ok(inside(root, control) && inside(control, file));
  const input = JSON.parse(await readFile(file, 'utf8'));
  assert.equal(input.version, 1); assert.equal(input.instanceRoot, root); assert.equal(input.runtimeRoot, runtime);
  const require = createRequire(join(runtime, 'package.json')), canonical = require.resolve(packageName);
  assert.equal(input.canonical, canonical);
  const modulePath = await realpath(input.modulePath), licensePath = await realpath(input.licensePath);
  assert.ok(inside(control, modulePath) && inside(control, licensePath) && inside(control, resolve(input.auditPath)));
  assert.equal(await readFile(modulePath, 'utf8'), await expectedModule(canonical, input.reviewedOriginalPath, input.reviewedProjectionPath));
  assert.ok((await readFile(licensePath)).equals(await readFile(join(dirname(canonical), '../LICENSE'))), '须保持原LLM完整许可');
  const canonicalUrl = pathToFileURL(canonical).href, moduleUrl = pathToFileURL(modulePath).href;
  appendFileSync(input.auditPath, JSON.stringify({ phase: 'registered', pid: process.pid, canonicalUrl, moduleUrl }) + '\n');
  const hooks = register({ resolve(specifier, context, nextResolve) {
    const result = nextResolve(specifier, context); if (result.url !== canonicalUrl) return result;
    appendFileSync(input.auditPath, JSON.stringify({ phase: 'resolved', specifier, canonicalUrl, moduleUrl }) + '\n');
    return { ...result, url: moduleUrl };
  } });
  return { deregister: () => hooks.deregister(), canonicalUrl, moduleUrl };
}
