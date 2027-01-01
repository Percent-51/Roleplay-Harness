// 只供应实际静态依赖闭包，保留原目录与 import.meta.url，不复制整个仓库。
import { createRequire } from 'node:module';
import { mkdir, copyFile, writeFile } from 'node:fs/promises';
import { resolve, dirname, join, relative } from 'node:path';
import { EJS_STATIC_RESOURCES } from '../../compatibility/st-compat/ejs-template-renderer.mjs';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('../../../', import.meta.url)));
const output = resolve(process.argv[2]);
await mkdir(output, { recursive: true });
const require = createRequire(join(root, 'packages/client/creator-panel/package.json'));
const { build, version } = require('esbuild');
const result = await build({ absWorkingDir: root, entryPoints: ['packages/mobile-android/single-card/server.mjs'],
  bundle: true, write: false, platform: 'node', target: 'node24', format: 'esm', metafile: true, logLevel: 'silent' });
const files = new Set(Object.keys(result.metafile.inputs));
files.add('packages/mobile-android/single-card/page.html');
for (const url of EJS_STATIC_RESOURCES) files.add(relative(root, fileURLToPath(url)).replaceAll('\\', '/'));
for (const name of ['yaml.LICENSE', 'showdown.LICENSE', 'acorn.LICENSE', 'display-parsers.LICENSE', 'README.md'])
  files.add('packages/compatibility/st-compat/vendor/' + name);
for (const name of ['NOTICE.md', 'LICENSE.upstream']) files.add('packages/compatibility/st-compat/vendor/cica-injections/' + name);
files.add('packages/compatibility/st-compat/mvu-protocol-NOTICE.md');
files.add('docs/third-party-licenses.md');
files.add('packages/agent-tavern-runtime/vendor/NOTICE.md');
files.add('packages/agent-tavern-runtime/vendor/LICENSE.upstream');
const inventory = [];
for (const name of [...files].sort()) {
  const target = join(output, name);
  await mkdir(dirname(target), { recursive: true });
  await copyFile(join(root, name), target);
  inventory.push(name);
}
await writeFile(join(output, 'package.json'), JSON.stringify({ name: 'rph-android-single-card', private: true, type: 'module' }) + '\n', { flag: 'wx' });
await writeFile(join(output, 'source-inventory.json'), JSON.stringify({ esbuild: version, files: inventory }, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({ staged: output, files: inventory.length }));
