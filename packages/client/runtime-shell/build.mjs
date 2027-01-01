import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
// 复用现有 creator-panel 已锁定/安装的 esbuild，不安装第二套工具链。
const require = createRequire(new URL('../creator-panel/package.json', import.meta.url));
const { build } = require('esbuild');
const root = dirname(fileURLToPath(import.meta.url));
await build({
  absWorkingDir: root, entryPoints: ['RuntimeShell.tsx'], outfile: join(root, 'lib/runtime-shell.js'),
  bundle: true, format: 'esm', platform: 'browser', target: ['es2022'], jsx: 'automatic',
  loader: { '.css': 'text' }, external: ['react', 'react/jsx-runtime'], legalComments: 'eof', logLevel: 'info',
});
