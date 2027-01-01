import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';

/** Cold preparation only: choose reviewed full-source inputs explicitly.
 * Write one loader module into this instance control, never its shared runtime. */
export async function buildFinalAgentLoopModule({ runtimeRoot, controlRoot, originalPath, projectionPath }) {
  const runtime = resolve(runtimeRoot), require = createRequire(join(runtime, 'package.json'));
  const canonical = require.resolve('@deepseek-ai/dsh-agent-loop');
  const [original, current, projection] = await Promise.all([readFile(originalPath, 'utf8'), readFile(canonical, 'utf8'), readFile(projectionPath, 'utf8')]);
  assert.equal(current, original, '固定原AgentLoop源须等已审基线');
  assert.ok(projection.includes('memoryHost.finalizeNativeWriter(session,'), '需要已审完整最终writer投影');
  const moduleSource = projection.replace(/from "([^"\n]+)"/g, (all, name) => name.startsWith('node:') ? all :
    'from ' + JSON.stringify(pathToFileURL(require.resolve(name)).href));
  const modulePath = join(resolve(controlRoot), `dsh-agent-loop-final-${randomUUID()}.mjs`);
  await writeFile(modulePath, moduleSource, { flag: 'wx' });
  return { modulePath, moduleUrl: pathToFileURL(modulePath).href, originalPath: resolve(originalPath), projectionPath: resolve(projectionPath),
    canonical, sourceBytes: Buffer.byteLength(projection), moduleBytes: Buffer.byteLength(moduleSource), fixedRuntimeWritten: false };
}
