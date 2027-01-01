import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

export const NORMAL_VM_SOURCE_PATHS = Object.freeze([
  'harness-v1/code-snapshot.mjs', 'harness-v1/loader.mjs',
  'packages/work-carrier/loader.mjs', 'harness-v1/code-snapshot-vm.mjs',
]);
const fail = message => { throw Object.assign(new Error(message), { code: 'C01_FIXED_DISPLAY_ROUTER_BUILD' }); };

/** Copy exact build-source bodies; this input does not approve user code or execution roles. */
export async function selectNormalVmSourceInputs(inputs, { root, typescript: ts, readSource = readFile }) {
  if (!Array.isArray(inputs) || inputs.length !== NORMAL_VM_SOURCE_PATHS.length) fail('normal VM须完整四份原始构建source。');
  const byPath = new Map();
  for (const input of inputs) {
    if (!input || !NORMAL_VM_SOURCE_PATHS.includes(input.path) || byPath.has(input.path)
      || typeof input.source !== 'string' || !Number.isSafeInteger(input.bytes) || input.bytes <= 0
      || Buffer.byteLength(input.source) !== input.bytes) fail('normal VM构建source路径、正文或字节库存不符。');
    const row = Object.freeze({ path: input.path, source: input.source, bytes: input.bytes });
    const ast = ts.createSourceFile(row.path, row.source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
    if (ast.parseDiagnostics.length) fail('normal VM构建source存在语法诊断：' + row.path);
    byPath.set(row.path, row);
  }
  const rows = Object.freeze(NORMAL_VM_SOURCE_PATHS.map(path => byPath.get(path)));
  for (const row of rows) {
    if (!Buffer.from(await readSource(resolve(root, row.path))).equals(Buffer.from(row.source))) fail('normal VM构建source漂移：' + row.path);
  }
  const sources = new Map(rows.map(row => [resolve(root, row.path), row.source]));
  return Object.freeze({ rows, sourceFor: file => sources.get(resolve(file)) });
}
