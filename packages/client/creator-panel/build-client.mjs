/**
 * 作品面板及可选多运行系统客户端的正式浏览器产物构建脚本。
 *
 * 产物契约（依据 R11 LOADER-CONTRACT 与本机真实 bundle 形态）：
 *   window.__ModuleLoader__.load({
 *     id: '@world-runtime/creator-panel',          // 必须 === 宿主图 row id === 包名
 *     factory: (require) => { ...; return module.exports; }   // CJS 体，只执行一次
 *   });
 *
 * 使用本包锁定的 esbuild，只调用公开 build API。构建产物不等于部署或产品验收。
 */
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { copyFile, mkdir, writeFile } from 'node:fs/promises';

// 用 import.meta.url 求本包绝对目录：即使从仓库根或其他 cwd 调用也不会找错入口。
const packageDir = dirname(fileURLToPath(import.meta.url));
const entry = join(packageDir, 'src/client/index.ts');
const output = resolve(process.env.RPH_CREATOR_OUT || join(packageDir, 'lib'));
const outfile = join(output, 'client.js');
const packageId = '@world-runtime/creator-panel';

/**
 * CJS-in-factory 包装：esbuild 产出的 CommonJS 体被放进 factory，
 * 由工厂自己创建 module/exports 并返回 module.exports。
 */
const banner = [
  'window.__ModuleLoader__.load({',
  `  id: ${JSON.stringify(packageId)},`,
  '  factory: (require) => {',
  '    var module = { exports: {} };',
  '    var exports = module.exports;',
  "    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' });"
].join('\n');

const footer = [
  '    return module.exports;',
  '  }',
  '});',
  ''
].join('\n');

// 固定作品封面是正常包资产，独立复制不依赖浏览器 graph 是否已补齐。
await mkdir(join(output, 'assets'), { recursive: true });
await copyFile(join(packageDir, 'assets/work-default-cover.png'), join(output, 'assets/work-default-cover.png'));

// 原隔离作者 document 的静态 ESM；由原 host 提供 URL 和认证，不创建另一宿主。
const authorDocument = await build({
  absWorkingDir: packageDir,
  entryPoints: [join(packageDir, '../runtime-shell/cooperative-work-ui-static.product-0.1-assembly.mjs')],
  outfile: join(output, 'author-assembly-document.js'),
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: ['es2022'],
  loader: { '.css': 'text' },
  legalComments: 'eof',
  metafile: true,
  logLevel: 'info',
});

const client = await build({
  absWorkingDir: packageDir,
  nodePaths: [resolve(process.env.RPH_CREATOR_NODE_MODULES || join(packageDir, '../../../../dsh-product/runtime/node_modules'))],
  entryPoints: [entry],
  outfile,
  bundle: true,
  format: 'cjs',
  platform: 'browser',
  target: ['es2022'],
  jsx: 'automatic',
  // Editor styles are text owned by the mounted React workspace, not a dropped sidecar.
  loader: { '.css': 'text', '.html': 'text', '.woff2': 'dataurl' },
  metafile: true,
  // 宿主静态表（seed）提供 baseline：react 与 react/jsx-runtime 必须排除，不能打包第二份 React。
  external: ['react', 'react/jsx-runtime'],
  // 保留上游许可通知（默认 eof 行为），不做无条件 legalComments: 'none'。
  legalComments: 'eof',
  logLevel: 'info',
  banner: { js: banner },
  footer: { js: footer }
});

await writeFile(join(output, 'client-inputs.json'), JSON.stringify({
  client: client.metafile,
  authorDocument: authorDocument.metafile,
}, null, 2) + '\n');

// esbuild 失败时 build() 直接 reject；不吞错、不重试、不降级，保留原始异常与退出码。
console.log(`build-client: wrote ${outfile}`);
