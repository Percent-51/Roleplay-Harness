import assert from 'node:assert/strict';
import { readFile, writeFile, realpath } from 'node:fs/promises';
import { appendFileSync } from 'node:fs';
import { createRequire, registerHooks } from 'node:module';
import { resolve, join, relative, isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { buildFinalAgentLoopModule } from './build-final-agent-loop.candidate.mjs';

const packageName = '@deepseek-ai/dsh-agent-loop';
const inside = (root, path) => {
  const remainder = relative(root, path);
  return remainder !== '' && !isAbsolute(remainder) && remainder !== '..' && !remainder.startsWith('..\\') && !remainder.startsWith('../');
};

/** Explicit, cold-only configuration. Reviewed inputs are full files, not digests. */
export async function prepareFinalAgentLoopOverride({ instanceRoot, runtimeRoot, reviewedOriginalPath, reviewedProjectionPath }) {
  const root = await realpath(instanceRoot), runtime = await realpath(runtimeRoot);
  const control = await realpath(join(root, 'control'));
  assert.ok(inside(root, control), 'control须在本实例真实路径内');
  const built = await buildFinalAgentLoopModule({ runtimeRoot: runtime, controlRoot: control,
    originalPath: reviewedOriginalPath, projectionPath: reviewedProjectionPath });
  const descriptor = { version: 1, instanceRoot: root, runtimeRoot: runtime,
    canonical: built.canonical, modulePath: built.modulePath,
    reviewedOriginalPath: resolve(reviewedOriginalPath), reviewedProjectionPath: resolve(reviewedProjectionPath),
    auditPath: join(control, `final-resolve-${randomUUID()}.jsonl`) };
  const descriptorPath = join(control, `final-resolve-${randomUUID()}.json`);
  await writeFile(descriptorPath, JSON.stringify(descriptor, null, 2) + '\n', { flag: 'wx' });
  return { descriptorPath, ...built, auditPath: descriptor.auditPath };
}

/** Install before importing the original CLI. All non-target modules use nextResolve unchanged. */
export async function installFinalAgentLoopOverride({ descriptorPath, instanceRoot, runtimeRoot }, { register = registerHooks } = {}) {
  const root = await realpath(instanceRoot), runtime = await realpath(runtimeRoot);
  const control = await realpath(join(root, 'control')), descriptorFile = await realpath(descriptorPath);
  assert.ok(inside(root, control) && inside(control, descriptorFile), 'override描述必须属于本实例control');
  const descriptor = JSON.parse(await readFile(descriptorFile, 'utf8'));
  assert.equal(descriptor.version, 1); assert.equal(descriptor.instanceRoot, root); assert.equal(descriptor.runtimeRoot, runtime);
  const require = createRequire(join(runtime, 'package.json'));
  const canonical = require.resolve(packageName), modulePath = await realpath(descriptor.modulePath);
  assert.equal(descriptor.canonical, canonical, '只替准确官方AgentLoop入口');
  assert.ok(inside(control, modulePath) && inside(control, resolve(descriptor.auditPath)), '模块及audit须属于本实例control');
  const [original, reviewedOriginal, reviewedProjection, currentModule] = await Promise.all([
    readFile(canonical, 'utf8'), readFile(descriptor.reviewedOriginalPath, 'utf8'),
    readFile(descriptor.reviewedProjectionPath, 'utf8'), readFile(modulePath, 'utf8'),
  ]);
  assert.equal(original, reviewedOriginal, '原AgentLoop全文须等已审基线');
  assert.ok(reviewedProjection.includes('memoryHost.finalizeNativeWriter(session,'), '必须是完整已审最终writer投影');
  const expectedModule = reviewedProjection.replace(/from "([^"\n]+)"/g, (all, name) => name.startsWith('node:') ? all :
    'from ' + JSON.stringify(pathToFileURL(require.resolve(name)).href));
  assert.equal(currentModule, expectedModule, 'control模块须全文等已审投影的原依赖URL转换');
  const canonicalUrl = pathToFileURL(canonical).href, moduleUrl = pathToFileURL(modulePath).href;
  appendFileSync(descriptor.auditPath, JSON.stringify({ at: new Date().toISOString(), phase: 'registered', pid: process.pid,
    canonicalUrl, moduleUrl, fullSourceEqual: true }) + '\n');
  let mappings = 0;
  const hooks = register({ resolve(specifier, context, nextResolve) {
    const resolved = nextResolve(specifier, context);
    if (resolved.url !== canonicalUrl) return resolved;
    mappings++;
    appendFileSync(descriptor.auditPath, JSON.stringify({ at: new Date().toISOString(), phase: 'resolved', specifier,
      originalUrl: resolved.url, moduleUrl }) + '\n');
    return { ...resolved, url: moduleUrl };
  } });
  return { deregister: () => hooks.deregister(), get mappings() { return mappings; }, canonicalUrl, moduleUrl,
    auditPath: descriptor.auditPath };
}
