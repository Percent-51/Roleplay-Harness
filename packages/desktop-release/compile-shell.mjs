import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import assert from 'node:assert/strict';
import { projectDesktopMainSource, projectDesktopQuitSource, projectDesktopWindowCloseSource, projectDesktopHostProcessSource } from './shell-projection.mjs';
import { FIXED_RUNTIME } from './layout.mjs';
import { projectDesktopProfileRecoverySource } from './profile-recovery-projection.mjs';
import { projectDesktopMandatoryStatusSource } from './mandatory-status-projection.mjs';
import { projectDesktopQuitShortcutSource } from './quit-shortcut-projection.mjs';
import { createNormalLifecycleBuildPlugin, readNormalLifecycleSourceSupply } from './normal-lifecycle-supply.mjs';

/** 构建时TS AST投影原协议接点，沿现成源依赖编译，不改上游checkout。 */
export async function compileDesktopShellMain({ upstreamRoot, typescript, esbuild, normalQuitShortcut = false, normalWindowClose = false }) {
  if (typeof normalQuitShortcut !== 'boolean') throw Object.assign(new TypeError('normalQuitShortcut需要boolean。'), { code: 'DESKTOP_QUIT_SHORTCUT_OPTION' });
  if (typeof normalWindowClose !== 'boolean') throw Object.assign(new TypeError('normalWindowClose需要boolean。'), { code: 'DESKTOP_WINDOW_CLOSE_OPTION' });
  const dir = join(upstreamRoot, 'apps', 'desktop');
  const manifest = JSON.parse(await readFile(join(dir, 'package.json'), 'utf8'));
  if (manifest.name !== '@deepseek-ai/dsh-desktop' || manifest.version !== FIXED_RUNTIME.dsh) throw new Error('固定DSH Desktop版本不匹配。');
  const entry = join(dir, 'src', 'main.ts');
  const protocol = projectDesktopMainSource(await readFile(entry, 'utf8'), { typescript });
  const quitProjection = projectDesktopQuitSource(protocol.source, { typescript });
  const statusProjection = projectDesktopMandatoryStatusSource(quitProjection.source, { typescript });
  const closeProjection = normalWindowClose ? projectDesktopWindowCloseSource(statusProjection.source, { typescript }) : statusProjection;
  const projection = normalQuitShortcut ? projectDesktopQuitShortcutSource(closeProjection.source, { typescript }) : closeProjection;
  const hostEntry = join(dir, 'src', 'host-process.ts');
  const hostProjection = projectDesktopHostProcessSource(await readFile(hostEntry, 'utf8'), { typescript });
  const managerEntry = join(dir, 'src', 'project-manager.ts');
  const managerProjection = projectDesktopProfileRecoverySource(await readFile(managerEntry, 'utf8'), { typescript });
  const result = await esbuild.build({ absWorkingDir: dir, entryPoints: [entry], outfile: 'main.js', bundle: true,
    write: false, platform: 'node', format: 'esm', target: 'es2024', external: ['electron', ...Object.keys(manifest.dependencies)],
    // 原Desktop正式bundle消费已编lib；开发paths会把裸包重定TS，留下跨包const-enum运行import。
    tsconfigRaw: { compilerOptions: { paths: {} } },
    define: { 'process.env.DSH_CLIENT_VERSION': JSON.stringify(FIXED_RUNTIME.dsh) },
    plugins: [{ name: 'roleplay-harness-desktop-source', setup(build) {
      build.onLoad({ filter: /[\\/]src[\\/](main|host-process|project-manager)\.ts$/ }, args => {
        const projected = args.path === entry ? projection : args.path === hostEntry ? hostProjection : args.path === managerEntry ? managerProjection : undefined;
        return projected ? { contents: projected.source, loader: 'ts', resolveDir: join(dir, 'src') } : undefined;
      });
    } }, createNormalLifecycleBuildPlugin({ upstreamRoot })] });
  if (result.outputFiles?.length !== 1) throw new Error('Desktop main构建未得到唯一输出。');
  const require = createRequire(join(dir, 'package.json'));
  const dependencies = {};
  for (const name of Object.keys(manifest.dependencies)) {
    const pkg = JSON.parse(await readFile(require.resolve(`${name}/package.json`), 'utf8'));
    dependencies[name] = pkg.version;
  }
  return { source: result.outputFiles[0].text, dependencies };
}

/** 沿已冻结的完整前台/main/Host输入编译；维护生命周期resolver先于固定loader。 */
export async function compileFixedDesktopShellMain({ input, previousInputs, typescript, esbuild, projectFrontend }) {
  assert(Array.isArray(input?.synthetic) && Array.isArray(previousInputs), '完整固定输入与前驱实际输入必需');
  assert.equal(typeof projectFrontend, 'function');
  const maintained = readNormalLifecycleSourceSupply();
  const synthetic = new Map(input.synthetic.map(row => [resolve(row.path), row]));
  assert.equal(synthetic.size, input.synthetic.length, '重复固定输入');
  const mainPath = resolve(input.upstream, 'apps/desktop/src/main.ts');
  const main = synthetic.get(mainPath);
  assert.equal(main?.source, input.mainExpected);
  const frontend = projectFrontend(main.source, { typescript, normalProductFrontend: true });
  const windowClose = projectDesktopWindowCloseSource(frontend.source, { typescript });
  synthetic.set(mainPath, { ...main, source: windowClose.source, bytes: Buffer.byteLength(windowClose.source) });
  for (const row of previousInputs) {
    if (!synthetic.has(resolve(row.absolute))) assert.equal(await readFile(row.absolute, 'utf8'), row.source, `physical input drift ${row.absolute}`);
  }
  const fixed = { name: 'roleplay-harness-fixed-desktop-inputs', setup(build) {
    build.onResolve({ filter: /^\./ }, args => {
      const path = resolve(dirname(args.importer), args.path);
      return synthetic.has(path) ? { path } : undefined;
    });
    build.onLoad({ filter: /.*/ }, args => {
      const row = synthetic.get(resolve(args.path));
      return row ? { contents: row.source, loader: row.loader, resolveDir: dirname(args.path) } : undefined;
    });
  } };
  let buildCalls = 0, built;
  const result = await compileDesktopShellMain({ upstreamRoot: input.upstream, typescript, normalQuitShortcut: true,
    esbuild: { async build(options) {
      assert.equal(buildCalls++, 0); assert.equal(options.write, false);
      assert.deepEqual(options.tsconfigRaw, { compilerOptions: { paths: {} } });
      built = await esbuild.build({ ...options, plugins: [createNormalLifecycleBuildPlugin({ upstreamRoot: input.upstream }), fixed], metafile: true });
      return built;
    } } });
  const effectiveInputs = [];
  for (const [path, meta] of Object.entries(built.metafile.inputs)) {
    const absolute = resolve(input.plan.absWorkingDir, path), row = synthetic.get(absolute);
    const source = row?.source ?? await readFile(absolute, 'utf8');
    assert.equal(Buffer.byteLength(source), meta.bytes, path);
    effectiveInputs.push({ path, absolute, source, bytes: meta.bytes, synthetic: !!row, imports: meta.imports });
  }
  assert.equal(effectiveInputs.find(row => row.absolute === mainPath)?.source, windowClose.source);
  assert.equal(effectiveInputs.find(row => row.absolute === resolve(input.upstream, 'apps/desktop/src/host-process.ts'))?.source, input.hostExpected);
  for (const row of maintained.modules) {
    const used = effectiveInputs.find(item => item.absolute === resolve(row.sourcePath));
    const previouslyUsed = previousInputs.some(item => item.absolute === resolve(input.upstream, 'apps/desktop/src', row.name));
    if (previouslyUsed || used) assert(used && used.source === row.source, `维护源未采用 ${row.name}`);
  }
  assert.equal(typescript.createSourceFile('main.js', result.source, typescript.ScriptTarget.Latest, true, typescript.ScriptKind.JS).parseDiagnostics.length, 0);
  return { ...result, buildCalls, effectiveInputs, metafile: built.metafile, warnings: built.warnings,
    frontendChanges: frontend.changes, windowCloseChanges: windowClose.changes,
    maintainedModules: maintained.modules.map(({ name, sourcePath, target }) => ({ name, sourcePath, target })) };
}


