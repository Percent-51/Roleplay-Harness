// 编译到内存以量取一张原生 Living-World 卡的静态闭包，不启动业务服务。
import { createRequire } from 'node:module';
import { writeFile } from 'node:fs/promises';
import { resolve, relative } from 'node:path';
import { deflateRawSync } from 'node:zlib';

const [rootArg, outputArg] = process.argv.slice(2);
if (!rootArg || !outputArg || process.argv.length !== 4) {
  throw new TypeError('Usage: node measure-core.mjs <repo root> <new report.json>');
}
const root = resolve(rootArg);
const require = createRequire(resolve(root, 'packages/client/creator-panel/package.json'));
const { build, version } = require('esbuild');
const result = await build({
  absWorkingDir: root,
  stdin: {
    contents: `export {createPersistentLivingWorldRuntime,createPersistentSavedRuntime,readPersistentSaveSurface} from './packages/cooperative-rp-runtime/runtime.mjs';
export {importLivingWorldCard,createLivingWorldCard,exportLivingWorldJson} from './packages/cooperative-rp-runtime/card-carrier.mjs';`,
    resolveDir: root, sourcefile: 'single-card-measurement.mjs', loader: 'js',
  },
  bundle: true, write: false, platform: 'node', target: 'node24', format: 'esm',
  metafile: true, minify: false, logLevel: 'silent',
});
const body = result.outputFiles[0].contents;
const imports = [...new Set(Object.values(result.metafile.outputs).flatMap(row =>
  row.imports.filter(item => item.external).map(item => item.path)))].sort();
const report = {
  format: 'single-card-static-size/v1', root, esbuildVersion: version, target: 'node24',
  bundleBytes: body.length, deflate6Bytes: deflateRawSync(body, { level: 6 }).length,
  externalImports: imports, unresolvedNonBuiltinImports: imports.filter(item => !item.startsWith('node:')),
  inputs: Object.entries(result.metafile.inputs).map(([file, row]) => ({
    path: file.startsWith(root) ? relative(root, file).replaceAll('\\', '/') : file,
    bytes: row.bytes,
  })),
  scope: '原生 Living-World JSON 卡导入、持久运行时、原存档冷读的静态代码闭包；不含新壳、HTTP 适配、页面、Node、动态内容或 APK 验收。',
};
await writeFile(resolve(outputArg), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({ ...report, inputs: report.inputs.length }));
