import assert from 'node:assert/strict';
import { readFile, writeFile, realpath } from 'node:fs/promises';
import { appendFileSync } from 'node:fs';
import { createRequire, registerHooks } from 'node:module';
import { dirname, join, resolve, relative, isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { addNativePiAiMemoryFetchBoundary } from './native-pi-ai-fetch-projection.candidate.mjs';

const inside = (root, file) => { const rel = relative(root, file); return rel !== '' && !isAbsolute(rel) && rel !== '..' && !rel.startsWith('../') && !rel.startsWith('..\\'); };
const packageName = '@deepseek-ai/dsh-llm-pi-ai';
async function owningLicense(canonical) {
  // This connection loads a workspace package, whose repository field names
  // its owning root. Do not invent a per-package LICENSE or another license.
  const packageRoot = dirname(dirname(canonical));
  const manifest = JSON.parse(await readFile(join(packageRoot, 'package.json'), 'utf8'));
  assert.equal(manifest.name, packageName);
  const sourceRoot = resolve(packageRoot, '../../..');
  assert.equal(relative(sourceRoot, packageRoot).replaceAll('\\', '/'), manifest.repository?.directory);
  const owner = JSON.parse(await readFile(join(sourceRoot, 'package.json'), 'utf8'));
  assert.equal(owner.name, '@deepseek-ai/dsh-root'); assert.equal(owner.license, manifest.license);
  return join(sourceRoot, 'LICENSE');
}
async function expected(canonical, originalPath, projectionPath) {
  const [actual, original, projection] = await Promise.all([readFile(canonical, 'utf8'), readFile(originalPath, 'utf8'), readFile(projectionPath, 'utf8')]);
  assert.equal(actual, original, '须使用准确同连接的原PiAi全文');
  assert.equal(projection, addNativePiAiMemoryFetchBoundary(original).source, '须使用原PiAi准确完整fetch投影');
  return { original, projection };
}
/** Cold preparation only; never edits the installed adapter or imports it. */
export async function prepareNativePiAiFetchOverride({ instanceRoot, runtimeRoot, reviewedOriginalPath, reviewedProjectionPath }) {
  const root = await realpath(instanceRoot), runtime = await realpath(runtimeRoot), control = await realpath(join(root, 'control'));
  assert.ok(inside(root, control));
  const canonical = createRequire(join(runtime, 'package.json')).resolve(packageName);
  const { projection } = await expected(canonical, reviewedOriginalPath, reviewedProjectionPath);
  const originalLicensePath = await owningLicense(canonical);
  const modulePath = join(control, `native-pi-ai-fetch-${randomUUID()}.mjs`), licensePath = join(control, `native-pi-ai-fetch-${randomUUID()}-LICENSE.txt`);
  await writeFile(modulePath, projection, { flag: 'wx' });
  await writeFile(licensePath, await readFile(originalLicensePath), { flag: 'wx' });
  const descriptor = { version: 1, instanceRoot: root, runtimeRoot: runtime, canonical, modulePath, licensePath, originalLicensePath,
    reviewedOriginalPath: resolve(reviewedOriginalPath), reviewedProjectionPath: resolve(reviewedProjectionPath),
    auditPath: join(control, `native-pi-ai-fetch-${randomUUID()}.jsonl`) };
  const descriptorPath = join(control, `native-pi-ai-fetch-${randomUUID()}.json`);
  await writeFile(descriptorPath, JSON.stringify(descriptor, null, 2) + '\n', { flag: 'wx' });
  return { ...descriptor, descriptorPath };
}
/** Install BEFORE the exact connection imports PiAi. A load hook preserves
 * original import.meta.url, relative imports, dependency resolution and license. */
export async function installNativePiAiFetchOverride({ descriptorPath, instanceRoot, runtimeRoot }, { register = registerHooks } = {}) {
  const root = await realpath(instanceRoot), runtime = await realpath(runtimeRoot), control = await realpath(join(root, 'control'));
  const file = await realpath(descriptorPath); assert.ok(inside(root, control) && inside(control, file));
  const descriptor = JSON.parse(await readFile(file, 'utf8'));
  assert.equal(descriptor.version, 1); assert.equal(descriptor.instanceRoot, root); assert.equal(descriptor.runtimeRoot, runtime);
  const canonical = createRequire(join(runtime, 'package.json')).resolve(packageName); assert.equal(descriptor.canonical, canonical);
  const module = await realpath(descriptor.modulePath), license = await realpath(descriptor.licensePath);
  assert.ok(inside(control, module) && inside(control, license) && inside(control, resolve(descriptor.auditPath)));
  const input = await expected(canonical, descriptor.reviewedOriginalPath, descriptor.reviewedProjectionPath);
  assert.equal(await readFile(module, 'utf8'), input.projection);
  assert.equal(descriptor.originalLicensePath, await owningLicense(canonical));
  assert.ok((await readFile(license)).equals(await readFile(descriptor.originalLicensePath)));
  const canonicalUrl = pathToFileURL(canonical).href;
  appendFileSync(descriptor.auditPath, JSON.stringify({ phase: 'registered', canonicalUrl, pid: process.pid }) + '\n');
  const hook = register({ load(url, context, nextLoad) {
    const result = nextLoad(url, context);
    if (url !== canonicalUrl) return result;
    assert.equal(Buffer.isBuffer(result.source) || ArrayBuffer.isView(result.source) ? Buffer.from(result.source).toString('utf8') : result.source, input.original, '原PiAi在load前已漂移');
    appendFileSync(descriptor.auditPath, JSON.stringify({ phase: 'loaded', canonicalUrl, pid: process.pid }) + '\n');
    return { ...result, source: input.projection };
  } });
  return { deregister: () => hook.deregister(), canonicalUrl, descriptor };
}
