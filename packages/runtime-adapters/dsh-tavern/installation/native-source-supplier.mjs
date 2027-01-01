import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { isAbsolute, join, posix, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { transformCreatorOwnerIndex, transformCreatorResourceGraph } from '../creator-owner-source.candidate.mjs';
import { NATIVE_STAGE_SFX_SOURCE_FILES, transformNativeStageSfxRpc, transformNativeStageSfxPresentation } from '../native-plugin/native-stage-sfx-source.mjs';
import { transformNativeFileUploadResolverSource } from '../native-plugin/native-file-upload-resolver-source.candidate.mjs';

export const NATIVE_SOURCE_SUPPLY = 'roleplay-harness-native-source-supply@1';
export const CUMULATIVE_NATIVE_AFTER_FILES = Object.freeze([
  'tavern-plugin/lib/index.js', 'tavern-plugin/lib/client.js', 'tavern-plugin/lib/domain/host-session-patch.js',
  'tavern-plugin/lib/domain/conversation-initialization.js', 'tavern-plugin/lib/rpc/opening.js',
  'tavern-plugin/src/client/main.js', 'tavern-plugin/src/client/features/sidebar.js',
  'tavern-plugin/src/client/modules/managed-opening.js', 'tavern-plugin/src/client/modules/managed-workbench.js',
]);
const repository = fileURLToPath(new URL('../../../../', import.meta.url));
const gateFile = 'packages/runtime-adapters/dsh-tavern/creator-owner-gate.candidate.mjs';
const registryFile = 'packages/runtime-adapters/dsh-tavern/creator-owner-registry.candidate.mjs';
const pluginFile = 'packages/runtime-adapters/dsh-tavern/creator-owner-plugin.candidate.mjs';
const runnerFile = 'packages/runtime-adapters/dsh-tavern/creator-owner-cli.candidate.mjs';
const uploadFile = 'packages/runtime-adapters/dsh-tavern/native-plugin/native-file-upload-resolver.candidate.mjs';
const fail = (message, details) => Object.assign(new Error(message), { code: 'DSHT_NATIVE_INSTALL_SOURCE', ...(details && { details }) });
function targetPath(value) {
  if (typeof value !== 'string' || !value || value.includes('\\') || value.split('/').some(part => !part || part === '.' || part === '..') ||
    isAbsolute(value) || /^[A-Za-z]:/u.test(value)) throw fail('需要唯一规范的安装相对目标', { value });
  return value;
}
const specifierBetween = (from, to) => {
  const result = posix.relative(posix.dirname(from), to);
  return result.startsWith('.') ? result : './' + result;
};
function once(source, before, after, file) {
  if (source.split(before).length !== 2) throw fail('固定源码接头不唯一', { file, before });
  return source.replace(before, after);
}
function relativeInjected(source, originalUrl, from, target, file) {
  return once(source, JSON.stringify(originalUrl), JSON.stringify(specifierBetween(from, target)), file);
}
function visit(node, fn) {
  if (!node || typeof node !== 'object') return;
  if (typeof node.type === 'string') fn(node);
  for (const value of Object.values(node)) if (Array.isArray(value)) value.forEach(row => visit(row, fn));
  else if (value && typeof value === 'object') visit(value, fn);
}

/** Read-only build artifact. No source mutation, runtime hook registration, CLI, model or credentials. */
export async function supplyNativeInstallationSource({ sourceRoot, nativeRuntimeRoot, productModulesTargetRoot,
  admittedAfter, sourceTargetRoot = 'product/runtime/dsh-tavern/source', runtimeTargetRoot = 'runtime/dsh-tavern-runtime',
  fileUploadResolverColdSource = false } = {}) {
  if (![sourceRoot, nativeRuntimeRoot].every(value => typeof value === 'string' && isAbsolute(value)) ||
    typeof fileUploadResolverColdSource !== 'boolean' || !(admittedAfter instanceof Map) ||
    admittedAfter.size !== CUMULATIVE_NATIVE_AFTER_FILES.length) throw fail('需要冻结九源after、准确native根和显式选项');
  for (const target of [productModulesTargetRoot, sourceTargetRoot, runtimeTargetRoot]) targetPath(target);
  const moduleTarget = file => posix.join(productModulesTargetRoot, file);
  const sourceTarget = file => posix.join(sourceTargetRoot, file);
  const runtimeTarget = file => posix.join(runtimeTargetRoot, file);
  const sourcePackage = JSON.parse(await readFile(join(sourceRoot, 'package.json'), 'utf8'));
  const nativePackage = JSON.parse(await readFile(join(nativeRuntimeRoot, 'node_modules/@deepseek-ai/dsh/package.json'), 'utf8'));
  if (sourcePackage.version !== '3.3.0' || nativePackage.version !== '0.2.1-rc.2') throw fail('固定Tavern/native版本不匹配');
  const afterInventory = [];
  for (const file of CUMULATIVE_NATIVE_AFTER_FILES) {
    const actual = await readFile(join(sourceRoot, file)), expected = admittedAfter.get(file);
    if (!(expected instanceof Uint8Array) || !actual.equals(Buffer.from(expected))) throw fail('当前源不等第110冻结after', { file });
    afterInventory.push({ file, bytes: actual.length, admittedAfterEqual: true });
  }
  const descriptorBytes = await readFile(join(sourceRoot, 'dsh-tavern-runtime.json'));
  const descriptor = JSON.parse(descriptorBytes);
  if (descriptor.revision !== 'a940759d70b07816689574862bc19fe5501c46ba' || descriptor.releaseSequence !== 1687)
    throw fail('原descriptor baseline身份不匹配');
  const parse = createRequire(join(sourceRoot, 'tavern-plugin/package.json'))('acorn').parse;
  const nativeRequire = createRequire(join(nativeRuntimeRoot, 'package.json'));
  const sdkTarget = name => {
    const absolute = nativeRequire.resolve(name), local = relative(nativeRuntimeRoot, absolute).replaceAll('\\', '/');
    if (local.startsWith('../') || isAbsolute(local)) throw fail('SDK不在固定native安装根', { name });
    return runtimeTarget(local);
  };
  const runtimeImports = { llm: sdkTarget('@deepseek-ai/dsh-llm'), tools: sdkTarget('@deepseek-ai/dsh-tools') };
  const files = [];
  function add(target, body, kind, metadata = {}) {
    targetPath(target);
    if (files.some(row => row.target.toLowerCase() === target.toLowerCase())) throw fail('重复安装目标', { target });
    files.push({ target, bytes: Buffer.from(body), kind, ...metadata });
  }
  const originalIndex = await readFile(join(sourceRoot, 'tavern-plugin/lib/index.js'), 'utf8');
  let index = transformCreatorOwnerIndex(originalIndex);
  index = relativeInjected(index, new URL('../creator-owner-gate.candidate.mjs', import.meta.url).href,
    sourceTarget('tavern-plugin/lib/index.js'), moduleTarget(gateFile), 'creator-owner:index:gate');
  index = relativeInjected(index, new URL('../creator-owner-registry.candidate.mjs', import.meta.url).href,
    sourceTarget('tavern-plugin/lib/index.js'), moduleTarget(registryFile), 'creator-owner:index:registry');
  add(sourceTarget('tavern-plugin/lib/index.js'), index, 'replace-source', { sourceFile: 'tavern-plugin/lib/index.js', transform: 'creator-owner' });
  add(sourceTarget('tavern-plugin/lib/domain/resource-graph.js'), transformCreatorResourceGraph(
    await readFile(join(sourceRoot, 'tavern-plugin/lib/domain/resource-graph.js'), 'utf8')), 'replace-source',
    { sourceFile: 'tavern-plugin/lib/domain/resource-graph.js', transform: 'creator-owner' });
  for (const [i, file] of NATIVE_STAGE_SFX_SOURCE_FILES.entries()) add(sourceTarget(file),
    [transformNativeStageSfxRpc, transformNativeStageSfxPresentation][i](await readFile(join(sourceRoot, file), 'utf8')),
    'replace-source', { sourceFile: file, transform: 'stage-sfx' });

  if (fileUploadResolverColdSource) {
    const uploadPackage = JSON.parse(await readFile(join(nativeRuntimeRoot,
      'node_modules/@deepseek-ai/dsh-client-file-upload/package.json'), 'utf8'));
    if (uploadPackage.name !== '@deepseek-ai/dsh-client-file-upload' || uploadPackage.version !== nativePackage.version)
      throw fail('原FileUploads准确native版本不匹配');
    for (const suffix of ['index.js', 'types/index.js']) {
      const file = 'node_modules/@deepseek-ai/dsh-client-file-upload/lib/' + suffix;
      let source = transformNativeFileUploadResolverSource(await readFile(join(nativeRuntimeRoot, file), 'utf8'));
      source = relativeInjected(source, new URL('../native-plugin/native-file-upload-resolver.candidate.mjs', import.meta.url).href,
        runtimeTarget(file), moduleTarget(uploadFile), 'upload-resolver');
      add(runtimeTarget(file), source, 'replace-runtime', { sourceFile: file, transform: 'file-upload-resolver' });
    }
  }

  const queue = [gateFile, registryFile, pluginFile, ...(fileUploadResolverColdSource ? [uploadFile] : [])], seen = new Set();
  for (const file of queue) {
    if (seen.has(file)) continue; seen.add(file);
    const absolute = resolve(repository, file);
    if (!absolute.startsWith(resolve(repository) + '\\') && !absolute.startsWith(resolve(repository) + '/')) throw fail('模块越界', { file });
    let source = await readFile(absolute, 'utf8');
    if (file === registryFile) for (const [packageName, target] of [['@deepseek-ai/dsh-llm', runtimeImports.llm], ['@deepseek-ai/dsh-tools', runtimeImports.tools]])
      source = once(source, `import(pathToFileURL(load.resolve('${packageName}')).href)`,
        `import(${JSON.stringify(specifierBetween(moduleTarget(file), target))})`, file);
    if (file === pluginFile) source = once(source,
      "import(pathToFileURL(join(config.sourceRoot, 'tavern-plugin/lib/domain/card-openings.js')).href)",
      `import(${JSON.stringify(specifierBetween(moduleTarget(file), sourceTarget('tavern-plugin/lib/domain/card-openings.js')))})`, file);
    const ast = parse(source, { ecmaVersion: 'latest', sourceType: 'module' });
    for (const node of ast.body) if (node.source) {
      const specifier = node.source.value;
      if (specifier.startsWith('.')) queue.push(posix.normalize(posix.join(posix.dirname(file), specifier)));
      else if (!specifier.startsWith('node:')) throw fail('模块静态依赖未供', { file, specifier });
    }
    visit(ast, node => {
      if (node.type === 'ImportExpression' && (node.source.type !== 'Literal' || typeof node.source.value !== 'string'))
        throw fail('模块仍含未定动态import', { file });
      if (node.type === 'Identifier' && node.name === 'registerHooks') throw fail('正常模块不可注册hook', { file });
    });
    add(moduleTarget(file), source, 'product-module', { sourceFile: file });
  }
  const cliTarget = runtimeTarget('node_modules/@deepseek-ai/dsh/lib/bin.js');
  const runnerTarget = moduleTarget(runnerFile);
  const cliSpecifier = specifierBetween(runnerTarget, cliTarget);
  const runner = `import {readFile} from 'node:fs/promises';\nimport {fileURLToPath} from 'node:url';\nimport {resolve} from 'node:path';\n` +
    `const control=process.env.DSH_CREATOR_OWNER_CONTROL;\nif(!control||!process.send)throw Error('原生作者runner只能由准确管理父进程启动');\n` +
    `const config=JSON.parse(await readFile(control,'utf8'));\nif(config.contract!=='dsh-creator-owner-control@1')throw Error('原生作者启动描述不匹配');\n` +
    `if(config.fileUploadResolverColdSource!==undefined&&typeof config.fileUploadResolverColdSource!=='boolean'||(config.fileUploadResolverColdSource===true)!==${fileUploadResolverColdSource})throw TypeError('预物化upload resolver选项不匹配');\n` +
    `process.on('message',message=>{if(message==='shutdown-managed-dsh-tavern')process.emit('SIGTERM');});\n` +
    `const cli=process.argv.splice(2,1)[0];\nif(!cli||resolve(cli)!==fileURLToPath(new URL(${JSON.stringify(cliSpecifier)},import.meta.url)))throw Error('Explicit fixed official CLI entry required');\n` +
    `const {runCli}=await import(${JSON.stringify(cliSpecifier)});\nawait runCli();\n`;
  add(runnerTarget, runner, 'normal-runner', { sourceFile: runnerFile, devRunnerUnchanged: true });
  return { contract: NATIVE_SOURCE_SUPPLY, sourceVersion: sourcePackage.version, nativeVersion: nativePackage.version,
    hookOrder: ['creator-owner', ...(fileUploadResolverColdSource ? ['file-upload-resolver'] : []), 'stage-sfx'],
    sourceTargetRoot, runtimeTargetRoot, productModulesTargetRoot, fileUploadResolverColdSource, runtimeImports,
    baseline: { revision: descriptor.revision, releaseSequence: descriptor.releaseSequence, descriptorBytes,
      scope: 'original archive baseline only; patched after inventory separate' },
    admittedAfter: afterInventory, files, patchedSources: files.filter(row => row.kind.startsWith('replace-')),
    moduleFiles: files.filter(row => row.kind === 'product-module' || row.kind === 'normal-runner'),
    normalRunnerTarget: runnerTarget, writeMode: 'return-only; consumer merges exact replacement targets at build',
    runtimeHooks: 0, modelRequests: 0 };
}
