import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';

/** Keep a single published service factory intact. ModuleLoader is build-time
 * registration syntax, not a runtime dependency in a work-only document. */
async function factory({ path, id, ts }) {
  const text = await readFile(path, 'utf8'), file = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  if (file.statements.length !== 1 || !ts.isExpressionStatement(file.statements[0])) throw new Error(`DSHT_REMOTE_REGISTRATION:${id}`);
  const call = file.statements[0].expression;
  if (!ts.isCallExpression(call) || call.expression.getText(file) !== 'window.__ModuleLoader__.load' || call.arguments.length !== 1 ||
      !ts.isObjectLiteralExpression(call.arguments[0])) throw new Error(`DSHT_REMOTE_REGISTRATION:${id}`);
  const properties = new Map(call.arguments[0].properties.map(property => [property.name?.getText(file), property.initializer]));
  if (!ts.isStringLiteral(properties.get('id')) || properties.get('id').text !== id ||
      !ts.isArrowFunction(properties.get('factory'))) throw new Error(`DSHT_REMOTE_FACTORY:${id}`);
  const body = properties.get('factory'), dependencies = new Set();
  function visit(node) {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'require') {
      if (node.arguments.length !== 1 || !ts.isStringLiteral(node.arguments[0])) throw new Error(`DSHT_REMOTE_DYNAMIC_REQUIRE:${id}`);
      dependencies.add(node.arguments[0].text);
    }
    ts.forEachChild(node, visit);
  }
  visit(body);
  return { source: `// Fixed original native service ${id}; factory body unchanged.\n` +
    `export function createNativeModule({modules={}}={}){\nconst factory=${body.getText(file)};\n` +
    `return factory(name=>{if(!Object.hasOwn(modules,name))throw new Error('DSHT_REMOTE_DEPENDENCY:'+name);return modules[name];});\n}\n`,
    id, path, dependencies: [...dependencies].sort() };
}

export async function collectNativeRemoteAssets({ sourceRoot, dependencyAnchor }) {
  const local = createRequire(join(resolve(sourceRoot), 'tavern-plugin/package.json')), installed = createRequire(dependencyAnchor),
    ts = local('typescript'), esbuild = local('esbuild'), assets = new Map(), metadata = [];
  const descriptors = [];
  for (const name of ['dsh-client-connection', 'dsh-typert-registry', 'dsh-api-gateway']) {
    const path = installed.resolve(`@deepseek-ai/${name}/package.json`), pkg = JSON.parse(await readFile(path, 'utf8'));
    if (pkg.version !== '0.2.1-rc.2') throw new Error(`DSHT_REMOTE_VERSION:${name}:${pkg.version}`);
    const browser = pkg.exports['./client'].browser;
    if (typeof browser !== 'string') throw new Error(`DSHT_REMOTE_BROWSER_ENTRY:${name}`);
    const entry = await factory({ path: join(dirname(path), browser), id: pkg.name, ts });
    assets.set(`${name}.mjs`, entry.source); assets.set(`licenses/${name}.txt`, await readFile(join(dirname(path), 'LICENSE')));
    descriptors.push(entry); metadata.push({ name: pkg.name, version: pkg.version, license: pkg.license, path });
  }
  const nativeRoot = join(resolve(sourceRoot), 'tavern-plugin/packages/dsh-tavern-remote'),
    nativePackage = JSON.parse(await readFile(join(nativeRoot, 'package.json'), 'utf8'));
  if (nativePackage.version !== '1.0.0') throw new Error(`DSHT_REMOTE_TAVERN_VERSION:${nativePackage.version}`);
  const remote = await factory({ path: join(nativeRoot, 'lib/client.js'), id: 'dsh-tavern-remote', ts });
  assets.set('dsh-tavern-remote.mjs', remote.source); descriptors.push(remote);
  metadata.push({ name: nativePackage.name, version: nativePackage.version, license: 'AGPL-3.0', path: join(nativeRoot, 'package.json') });
  // Registry's own resolved dependency is pinned 4.4.3; the Tavern root has a
  // different Zod. Do not change either package or bind the root copy by guess.
  const registryRequire = createRequire(installed.resolve('@deepseek-ai/dsh-typert-registry/package.json')),
    zodPath = registryRequire.resolve('zod/package.json'), zod = JSON.parse(await readFile(zodPath, 'utf8'));
  if (zod.version !== '4.4.3') throw new Error(`DSHT_REMOTE_ZOD_VERSION:${zod.version}`);
  const bundled = await esbuild.build({ entryPoints: [join(dirname(zodPath), zod.exports['.'].import)], bundle: true, platform: 'browser', format: 'esm',
    write: false, logLevel: 'silent', legalComments: 'inline' });
  if (bundled.outputFiles.length !== 1) throw new Error('DSHT_REMOTE_ZOD_OUTPUT');
  assets.set('zod.mjs', bundled.outputFiles[0].text); assets.set('licenses/zod.txt', await readFile(join(dirname(zodPath), 'LICENSE')));
  metadata.push({ name: zod.name, version: zod.version, license: zod.license, path: zodPath });
  const cordisPath = installed.resolve('@deepseek-ai/cordis/package.json'), cordis = JSON.parse(await readFile(cordisPath, 'utf8')),
    cordisRequire = createRequire(cordisPath), cosmokitPath = cordisRequire.resolve('@deepseek-ai/cosmokit/package.json'),
    cosmokit = JSON.parse(await readFile(cosmokitPath, 'utf8'));
  if (cordis.version !== '4.0.5' || cosmokit.version !== '1.8.6') throw new Error('DSHT_REMOTE_CORDIS_VERSION');
  // Keep original namespace IIFEs as well as declarations. The older isolated
  // Conversation slice does not exercise Cordis.plugin and omits Inject.resolve.
  const contextBundle = await esbuild.build({ entryPoints: [installed.resolve('@deepseek-ai/cordis')], bundle: true,
    platform: 'browser', format: 'esm', write: false, logLevel: 'silent', legalComments: 'inline' });
  if (contextBundle.outputFiles.length !== 1) throw new Error('DSHT_REMOTE_CORDIS_OUTPUT');
  assets.set('cordis.mjs', contextBundle.outputFiles[0].text);
  for (const [pkg, path] of [[cordis, cordisPath], [cosmokit, cosmokitPath]]) {
    assets.set(`licenses/${pkg.name.slice('@deepseek-ai/'.length)}.txt`, await readFile(join(dirname(path), 'LICENSE')));
    metadata.push({ name: pkg.name, version: pkg.version, license: pkg.license, path });
  }
  return { assets, descriptors, metadata };
}
