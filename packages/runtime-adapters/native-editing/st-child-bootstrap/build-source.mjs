import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { ST_NATIVE_EDITING_BINDING_ENV, ST_CHILD_BOOTSTRAP_CONTRACT } from './bootstrap.mjs';

export const ST_CHILD_INITIALIZATION_BLOCK = `\n// Fixed build-time same-child authority initialization; no source rewriting at startup.\nif (Object.hasOwn(process.env, '${ST_NATIVE_EDITING_BINDING_ENV}')) {\n    const { initializeStChildNativeEditing } = await import('./src/native-editing/child-bootstrap.mjs');\n    const { configureStEditingAuthority } = await import('./src/native-editing/authority.mjs');\n    initializeStChildNativeEditing({ configure: configureStEditingAuthority });\n}\n`;
const fail = message => Object.assign(new Error(message), { code: 'ST_EDIT_CHILD_SOURCE' });

/** Build only. Overlay these two fixed execution files alongside the admitted R3 tree. */
export async function buildStChildBootstrapSupply({ sourceRoot, authorityRoot }) {
  if (typeof sourceRoot !== 'string' || !path.isAbsolute(sourceRoot) || typeof authorityRoot !== 'string' || !path.isAbsolute(authorityRoot)) {
    throw fail('准确的原 ST root 与已准 authorityRoot 必需');
  }
  const pkg = JSON.parse(await readFile(path.join(sourceRoot, 'package.json'), 'utf8'));
  if (pkg.name !== 'sillytavern' || pkg.version !== '1.19.0' || pkg.license !== 'AGPL-3.0') throw fail('仅供应已核 SillyTavern 1.19.0 AGPL-3.0');
  const authorityManifest = JSON.parse(await readFile(path.join(authorityRoot, 'manifest.json'), 'utf8'));
  if (authorityManifest.contract !== 'st-native-editing-supply@1' || authorityManifest.version !== pkg.version ||
      !authorityManifest.inventory.some(item => item.file === 'src/native-editing/authority.mjs')) throw fail('必须合用原准入 authority 固定树');
  const original = await readFile(path.join(sourceRoot, 'server.js'), 'utf8');
  const anchor = 'process.chdir(serverDirectory);';
  if (original.split(anchor).length !== 2 || original.includes(ST_NATIVE_EDITING_BINDING_ENV) ||
      original.split("await import('./src/server-main.js');").length !== 2) throw fail('原 server CLI/启动接点缺失或重复');
  const after = original.replace(anchor, () => anchor + '\n' + ST_CHILD_INITIALIZATION_BLOCK);
  const bootstrap = await readFile(new URL('./bootstrap.mjs', import.meta.url), 'utf8');
  const license = await readFile(path.join(sourceRoot, 'LICENSE'), 'utf8');
  const files = new Map([['server.js', after], ['src/native-editing/child-bootstrap.mjs', bootstrap], ['LICENSE', license]]);
  const { parse } = createRequire(path.join(sourceRoot, 'package.json'))('acorn');
  const edges = [];
  const collect = node => {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'ImportDeclaration') edges.push(node.source.value);
    if (node.type === 'ImportExpression' && node.source.type === 'Literal') edges.push(node.source.value);
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) value.forEach(collect);
      else if (value && typeof value === 'object') collect(value);
    }
  };
  const closure = [];
  for (const [name, body] of files) {
    if (name === 'LICENSE') continue;
    edges.length = 0; collect(parse(body, { ecmaVersion: 'latest', sourceType: 'module' }));
    for (const specifier of edges) {
      const resolved = specifier.startsWith('.') ? path.posix.normalize(path.posix.join(path.posix.dirname(name), specifier)) : null;
      if (resolved && !files.has(resolved)) await readFile(path.join(resolved === 'src/native-editing/authority.mjs' ? authorityRoot : sourceRoot, resolved));
      closure.push({ from: name, specifier, resolved, provider: resolved ? files.has(resolved) ? 'bootstrap' : resolved === 'src/native-editing/authority.mjs' ? 'authority-r3' : 'original-st' : 'node' });
    }
  }
  return { contract: ST_CHILD_BOOTSTRAP_CONTRACT, files, serverBefore: original,
    manifest: { contract: ST_CHILD_BOOTSTRAP_CONTRACT, version: pkg.version, license: pkg.license,
      environment: ST_NATIVE_EDITING_BINDING_ENV,
      requires: { authorityRoot: path.relative(path.join(import.meta.dirname, 'generated'), authorityRoot).split(path.sep).join('/'),
        authorityContract: authorityManifest.contract, authorityFiles: authorityManifest.inventory.map(item => item.file) },
      inventory: [...files].map(([file, body]) => ({ file, bytes: Buffer.byteLength(body) })), closure,
      activation: 'explicit-trusted-parent-binding', capabilities: { dtoReadSave: true, stockUiCas: false, presetSelection: false, scopedRegexGrant: false } } };
}
