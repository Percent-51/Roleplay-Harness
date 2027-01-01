import * as fs from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import {
  projectWelcomeEntry, projectWelcomeKeyboardFirstUse, projectNormalWelcomeMount, normalCss,
} from './welcome-projection.mjs';

export const WELCOME_TOOLS = Object.freeze({ desktop: '0.2.2-rc.2', typescript: '6.0.3',
  vite: '6.4.3', react: '18.3.1', 'react-dom': '18.3.1', scheduler: '0.23.2' });
const BASE = 'apps/desktop';
const PAGE = `${BASE}/src/client/WelcomePage.tsx`;
const MOUNT = `${BASE}/src/client/welcome.tsx`;
const CSS = `${BASE}/renderer/welcome.css`;
const ASSET_ROOT = 'packages/client/ui-theme/src/styles';
const ASSETS = Object.freeze(['design-platform.css', 'brand-font.css', 'montserrat-regular.woff2',
  'montserrat-light.woff2', 'montserrat-medium.woff2', 'Montserrat-OFL.txt']);
const GUARDED = Object.freeze([`${BASE}/package.json`, PAGE, MOUNT, CSS, `${BASE}/src/welcome-api.ts`,
  `${BASE}/src/preload-welcome.ts`, `${BASE}/src/welcome-window.ts`, `${BASE}/renderer/welcome.html`,
  `${BASE}/tsdown.config.ts`, 'LICENSE', ...ASSETS.map(name => `${ASSET_ROOT}/${name}`)]);
const fail = (code, message) => Object.assign(new Error(message), { code });
function locator(value) {
  if (typeof value !== 'string' || !value || isAbsolute(value) || value.includes('\\')
    || /[\x00-\x1f:?]/u.test(value) || value.split('/').some(part => !part || part === '.' || part === '..')) {
    throw fail('DESKTOP_WELCOME_INPUT', '欢迎页输入必须是原根内规范相对路径。');
  }
  return value;
}
function body(row) {
  if (typeof row?.source === 'string' && row.sourceBase64 === undefined) return Buffer.from(row.source);
  if (typeof row?.sourceBase64 === 'string' && row.source === undefined
    && /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/u.test(row.sourceBase64)) {
    return Buffer.from(row.sourceBase64, 'base64');
  }
  throw fail('DESKTOP_WELCOME_INPUT', '固定输入须提供唯一完整UTF-8或base64正文。');
}
function resource(target, bytes) {
  return { target, bytes: bytes.length,
    ...(target.endsWith('.woff2') ? { sourceBase64: bytes.toString('base64') } : { source: bytes.toString('utf8') }) };
}

/** 原源/工具资格在构建前确认，实际load只读取此同版冻结正文。 */
export async function createDesktopWelcomeCompilePlan({ upstreamRoot, typescript,
  fixedInputs, dependencyPackages, noKeyEntry = false, normalKeyboardEntry = false } = {}, { fileSystem = fs } = {}) {
  if (typeof upstreamRoot !== 'string' || !isAbsolute(upstreamRoot)
    || typeof noKeyEntry !== 'boolean' || typeof normalKeyboardEntry !== 'boolean'
    || (normalKeyboardEntry && !noKeyEntry) || !Array.isArray(fixedInputs) || !fixedInputs.length) {
    throw fail('DESKTOP_WELCOME_INPUT', '需要原绝对根、完整固定输入和明确兼容选项；键盘模式须同时选择无Key入口。');
  }
  if (typescript?.version !== WELCOME_TOOLS.typescript || typeof typescript.createSourceFile !== 'function') {
    throw fail('DESKTOP_WELCOME_TOOL_VERSION', '欢迎页需要固定TypeScript 6.0.3。');
  }
  const root = resolve(upstreamRoot), inputs = new Map();
  for (const row of fixedInputs) {
    const name = locator(row.path);
    if (inputs.has(name)) throw fail('DESKTOP_WELCOME_INPUT', '欢迎页固定输入重复。');
    const content = body(row), actual = await fileSystem.readFile(join(root, ...name.split('/')));
    if (!Buffer.from(actual).equals(content)) throw fail('DESKTOP_WELCOME_SOURCE_CHANGED', `固定输入正文已变：${name}`);
    inputs.set(name, content);
  }
  const required = name => {
    const bytes = inputs.get(name);
    if (!bytes) throw fail('DESKTOP_WELCOME_INPUT', `缺原完整输入：${name}`);
    return bytes;
  };
  for (const name of GUARDED) required(name);
  const manifest = JSON.parse(required(`${BASE}/package.json`).toString('utf8'));
  if (manifest.name !== '@deepseek-ai/dsh-desktop' || manifest.version !== WELCOME_TOOLS.desktop) {
    throw fail('DESKTOP_WELCOME_TOOL_VERSION', '原Desktop manifest身份或固定版本不匹配。');
  }
  if (!Array.isArray(dependencyPackages) || dependencyPackages.length !== 3) {
    throw fail('DESKTOP_WELCOME_INPUT', '需要原React、ReactDOM和Scheduler manifest／LICENSE准确路径。');
  }
  const names = new Set(), licenseInputs = [{ name: '@deepseek-ai/dsh-desktop', version: manifest.version,
    license: manifest.license, path: 'LICENSE', source: required('LICENSE').toString('utf8') }];
  for (const item of dependencyPackages) {
    if (!['react', 'react-dom', 'scheduler'].includes(item?.name) || names.has(item.name)) {
      throw fail('DESKTOP_WELCOME_INPUT', 'renderer依赖身份重复或不属于原固定三项。');
    }
    names.add(item.name);
    const packagePath = locator(item.packagePath), licensePath = locator(item.licensePath);
    const pkg = JSON.parse(required(packagePath).toString('utf8'));
    if (pkg.name !== item.name || pkg.version !== WELCOME_TOOLS[item.name]) {
      throw fail('DESKTOP_WELCOME_TOOL_VERSION', `原renderer依赖版本不匹配：${item.name}`);
    }
    licenseInputs.push({ name: pkg.name, version: pkg.version, license: pkg.license,
      packagePath, path: licensePath, source: required(licensePath).toString('utf8') });
  }
  let page = required(PAGE).toString('utf8');
  const entryProjection = noKeyEntry ? projectWelcomeEntry(page, { typescript }) : { source: page, changes: [] };
  const keyboardProjection = projectWelcomeKeyboardFirstUse(entryProjection.source, { typescript, normalKeyboardEntry });
  const sourceProjections = [
    { path: PAGE, before: page, source: keyboardProjection.source },
    { path: MOUNT, before: required(MOUNT).toString('utf8'),
      source: projectNormalWelcomeMount(required(MOUNT).toString('utf8'), { normalKeyboardEntry }) },
    { path: CSS, before: required(CSS).toString('utf8'), source: required(CSS).toString('utf8') + (normalKeyboardEntry ? normalCss : '') },
  ];
  const projected = new Map(sourceProjections.map(row => [row.path, Buffer.from(row.source)]));
  const sourceBytes = name => projected.get(name) ?? required(name);
  const inputFiles = [...inputs].map(([path, bytes]) => ({ path, bytes: bytes.length,
    compiledBytes: sourceBytes(path).length, projected: projected.has(path) && !bytes.equals(sourceBytes(path)) }));
  return { root, desktopRoot: join(root, 'apps', 'desktop'), noKeyEntry, normalKeyboardEntry,
    tools: WELCOME_TOOLS, sourceProjections, inputFiles, licenseInputs,
    changes: { entry: entryProjection.changes, keyboard: keyboardProjection.changes },
    // These closures contain the selected exact source inventory, never a second checkout.
    sourceBytes, sourceNames: [...inputs.keys()], assetNames: ASSETS };
}

/** 原Vite内存构建；输出由现有发行assembler物化，不清理/覆盖任何目录。 */
export async function compileDesktopWelcome(options = {}, dependencies = {}) {
  const { vite, typescript } = options;
  if (vite?.version !== WELCOME_TOOLS.vite || typeof vite.build !== 'function') {
    throw fail('DESKTOP_WELCOME_TOOL_VERSION', '欢迎页需要固定Vite 6.4.3。');
  }
  const plan = await createDesktopWelcomeCompilePlan(options, dependencies);
  const loads = new Map(), actualModuleIds = [], virtualSources = new Map();
  const modulePath = id => {
    if (!isAbsolute(id)) throw fail('DESKTOP_WELCOME_CLOSURE', '原Vite出现未登记的物理模块。');
    const value = relative(plan.root, resolve(id));
    if (isAbsolute(value) || value === '..' || value.startsWith(`..${sep}`)) {
      throw fail('DESKTOP_WELCOME_CLOSURE', '原Vite模块越过固定来源根。');
    }
    return locator(value.split(sep).join('/'));
  };
  const virtualSource = id => {
    if (id === '\0commonjsHelpers.js') return null;
    const wrapper = /^\0([^\0?]+\.js)\?(commonjs-es-import|commonjs-module|commonjs-exports)$/u.exec(id);
    if (!wrapper) throw fail('DESKTOP_WELCOME_CLOSURE', '原Vite出现未知虚拟helper或包装种类。');
    const name = modulePath(wrapper[1]);
    if (!plan.sourceNames.includes(name)) throw fail('DESKTOP_WELCOME_CLOSURE', `虚拟包装缺原固定来源：${name}`);
    virtualSources.set(id, name);
    return name;
  };
  const config = { configFile: false, root: plan.desktopRoot,
    plugins: [
      { name: 'roleplay-harness-welcome-fixed-source', enforce: 'pre', load(id) {
        if (id.startsWith('\0')) { virtualSource(id); return undefined; }
        const name = modulePath(id);
        if (!plan.sourceNames.includes(name)) throw fail('DESKTOP_WELCOME_CLOSURE', `未供完整模块正文：${name}`);
        loads.set(name, (loads.get(name) ?? 0) + 1);
        return plan.sourceBytes(name).toString('utf8');
      } },
      { name: 'desktop-shell-assets', generateBundle() {
        for (const name of ASSETS) this.emitFile({ type: 'asset', fileName: name,
          source: plan.sourceBytes(`${ASSET_ROOT}/${name}`) });
        for (const id of this.getModuleIds()) actualModuleIds.push(id);
      } },
    ],
    esbuild: { jsx: 'automatic' }, define: { 'process.env.NODE_ENV': JSON.stringify('production') },
    build: { write: false, emptyOutDir: false, lib: { entry: 'src/client/welcome.tsx',
      formats: ['iife'], name: 'DesktopWelcome', fileName: () => 'welcome.js', cssFileName: 'welcome' } },
  };
  const result = await vite.build(config);
  const outputs = Array.isArray(result) ? result : [result];
  if (outputs.length !== 1 || !Array.isArray(outputs[0]?.output)) {
    throw fail('DESKTOP_WELCOME_OUTPUT', '原Vite未返回唯一内存IIFE产物。');
  }
  const expected = [...ASSETS, 'welcome.css', 'welcome.js'].sort();
  const output = outputs[0].output;
  if (JSON.stringify(output.map(row => row.fileName).sort()) !== JSON.stringify(expected)) {
    throw fail('DESKTOP_WELCOME_OUTPUT', '原欢迎页八个输出不完整或含重复／额外目标。');
  }
  for (const name of [PAGE, MOUNT]) if (loads.get(name) !== 1) {
    throw fail('DESKTOP_WELCOME_CLOSURE', `未消费唯一准确源：${name}`);
  }
  const files = output.map(row => {
    if (row.type === 'chunk') {
      if (row.fileName !== 'welcome.js' || row.imports?.length || row.dynamicImports?.length || typeof row.code !== 'string') {
        throw fail('DESKTOP_WELCOME_OUTPUT', '欢迎页必须保原无运行import的唯一IIFE。');
      }
      const ast = typescript.createSourceFile('welcome.js', row.code, typescript.ScriptTarget.Latest, true, typescript.ScriptKind.JS);
      if (ast.parseDiagnostics.length) throw fail('DESKTOP_WELCOME_OUTPUT', '欢迎页IIFE存在语法错误。');
      let runtimeImports = 0;
      const visit = node => {
        if (typescript.isImportDeclaration(node)
          || (typescript.isCallExpression(node) && node.expression.kind === typescript.SyntaxKind.ImportKeyword)) runtimeImports++;
        typescript.forEachChild(node, visit);
      };
      visit(ast);
      if (runtimeImports) throw fail('DESKTOP_WELCOME_OUTPUT', '欢迎页IIFE不得留下运行import。');
      return resource(`app/lib/welcome/${row.fileName}`, Buffer.from(row.code));
    }
    if (row.type !== 'asset' || !(typeof row.source === 'string' || row.source instanceof Uint8Array)) {
      throw fail('DESKTOP_WELCOME_OUTPUT', '原Vite资源正文缺失。');
    }
    const bytes = Buffer.from(row.source);
    if (ASSETS.includes(row.fileName) && !bytes.equals(plan.sourceBytes(`${ASSET_ROOT}/${row.fileName}`))) {
      throw fail('DESKTOP_WELCOME_OUTPUT', `原壳资源正文漂移：${row.fileName}`);
    }
    return resource(`app/lib/welcome/${row.fileName}`, bytes);
  });
  files.push(resource('app/renderer/welcome.html', plan.sourceBytes(`${BASE}/renderer/welcome.html`)),
    resource('app/renderer/welcome.css', plan.sourceBytes(CSS)));
  const compilerInputs = [...new Set(actualModuleIds)].map(id => {
    if (id.startsWith('\0')) { virtualSource(id); return { id, virtual: true }; }
    const name = modulePath(id);
    if (!loads.has(name)) throw fail('DESKTOP_WELCOME_CLOSURE', `原物理模块未通过冻结load：${name}`);
    return { path: name, bytes: plan.sourceBytes(name).length };
  });
  for (const name of virtualSources.values()) if (!loads.has(name)) {
    throw fail('DESKTOP_WELCOME_CLOSURE', `虚拟包装原来源未通过本次冻结load：${name}`);
  }
  return { format: 'roleplay-harness-welcome-build@1', complete: true, activeWrites: 0,
    built: true, write: false, noKeyEntry: plan.noKeyEntry, normalKeyboardEntry: plan.normalKeyboardEntry,
    tools: plan.tools, files, resourceRows: files.map(row => ({ ...row, path: row.target })),
    licenseFiles: ['app/lib/welcome/Montserrat-OFL.txt'], licenseInputs: plan.licenseInputs,
    inputFiles: plan.inputFiles, compilerInputs, sourceProjections: plan.sourceProjections,
    mainChanged: false, preloadChanged: false };
}
