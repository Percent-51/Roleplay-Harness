import { lstat, stat, readFile, realpath } from 'node:fs/promises';
import { isAbsolute, resolve, relative, dirname, basename, join, sep } from 'node:path';

const identity = { name: 'sillytavern', version: '1.19.0', license: 'AGPL-3.0' };
export const ST_INSTALLED_REQUIRED_FILES = Object.freeze([
  'package.json', 'package-lock.json', 'LICENSE', 'server.js', 'plugins.js', 'webpack.config.js',
  'src/command-line.js', 'src/server-directory.js', 'src/server-main.js', 'src/server-startup.js',
  'src/users.js', 'src/endpoints/content-manager.js', 'src/middleware/webpack-serve.js',
  'public/index.html', 'public/script.js', 'public/style.css', 'public/lib.js',
  'public/scripts/chats.js', 'public/scripts/reasoning.js', 'public/scripts/slash-commands.js',
  'public/scripts/st-context.js', 'public/img/ai4.png',
  'default/config.yaml', 'default/content/index.json', 'default/content/settings.json',
]);
const requiredDirectories = ['src', 'public', 'public/scripts', 'public/lib', 'public/css',
  'public/img', 'public/locales', 'public/sounds', 'public/webfonts', 'default', 'default/content'];
const fail = (code, message, cause) => Object.assign(new Error(message, cause ? { cause } : undefined), { code });
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
function fields(value, keys, label) {
  if (!object(value) || Object.keys(value).length !== keys.length || keys.some(key => !Object.hasOwn(value, key))) {
    throw fail('ST_INSTALLED_SCHEMA', `${label} requires exactly: ${keys.join(', ')}`);
  }
}
function absolute(value, label) {
  if (typeof value !== 'string' || !value.trim() || value.includes('\0') || !isAbsolute(value) ||
      (process.platform === 'win32' && !/^[A-Za-z]:[\\/]/.test(value))) {
    throw fail('ST_INSTALLED_PATH', `${label} must be an absolute local path`);
  }
  return resolve(value);
}
const inside = (root, file) => {
  const part = relative(root, file);
  return part !== '' && part !== '..' && !part.startsWith(`..${sep}`) && !isAbsolute(part);
};
const overlaps = (a, b) => relative(a, b) === '' || inside(a, b) || inside(b, a);
async function canonicalPending(file) {
  const tail = [];
  for (;;) {
    try { return join(absolute(await realpath(file), 'resolved instanceRoot'), ...tail.reverse()); }
    catch (error) {
      if (error.code !== 'ENOENT' || dirname(file) === file) throw error;
      tail.push(basename(file)); file = dirname(file);
    }
  }
}
async function json(file, code) {
  try { return JSON.parse(await readFile(file, 'utf8')); }
  catch (error) { throw fail(code, `Cannot read JSON: ${file}: ${error.message}`, error); }
}
async function contained(root, name, directory = false) {
  const file = join(root, name);
  try {
    const actual = absolute(await realpath(file), `resolved ${name}`), info = await stat(actual);
    if (!inside(root, actual) || !(directory ? info.isDirectory() : info.isFile())) {
      throw fail('ST_INSTALLED_TREE', `Required ${directory ? 'directory' : 'file'} is not inside distributionRoot: ${name}`);
    }
    return actual;
  } catch (error) {
    if (error.code === 'ST_INSTALLED_TREE' || error.code === 'ST_INSTALLED_PATH') throw error;
    throw fail('ST_INSTALLED_TREE', `Required distribution path unavailable: ${name}: ${error.message}`, error);
  }
}
function matchesIdentity(value, label) {
  if (!object(value) || Object.entries(identity).some(([key, expected]) => value[key] !== expected)) {
    throw fail('ST_INSTALLED_IDENTITY', `${label} requires sillytavern 1.19.0 AGPL-3.0`);
  }
}
function dependenciesEqual(a, b) {
  return object(a) && object(b) && Object.keys(a).length > 0 &&
    Object.keys(a).length === Object.keys(b).length && Object.keys(a).every(key => a[key] === b[key]);
}

/** Trusted local manifest only. Reads the selected tree; never installs, scans, starts or falls back. */
export async function resolveStInstalledLaunch(selector, instanceRoot) {
  fields(selector, ['manifestFile'], 'sillytavern.installedDistribution');
  const selectedFile = absolute(selector.manifestFile, 'manifestFile');
  const root = await canonicalPending(absolute(instanceRoot, 'instanceRoot'));
  let manifestFile;
  try {
    if (!(await lstat(selectedFile)).isFile()) throw fail('ST_INSTALLED_MANIFEST', 'manifestFile must be a regular, non-symlink file');
    manifestFile = absolute(await realpath(selectedFile), 'resolved manifestFile');
  } catch (error) {
    if (error.code === 'ST_INSTALLED_MANIFEST' || error.code === 'ST_INSTALLED_PATH') throw error;
    throw fail('ST_INSTALLED_MANIFEST', `Cannot read selected manifest: ${selectedFile}: ${error.message}`, error);
  }
  if (overlaps(root, manifestFile)) throw fail('ST_INSTALLED_OVERLAP', 'manifestFile must be separate from instanceRoot');
  const manifest = await json(manifestFile, 'ST_INSTALLED_MANIFEST');
  fields(manifest, ['format', 'runtimeId', 'version', 'license', 'distributionRoot'], 'ST installed manifest');
  if (manifest.format !== 'st-installed-distribution@1' || manifest.runtimeId !== 'sillytavern' ||
      manifest.version !== identity.version || manifest.license !== identity.license) {
    throw fail('ST_INSTALLED_IDENTITY', 'Manifest requires st-installed-distribution@1 / sillytavern / 1.19.0 / AGPL-3.0');
  }
  const selectedRoot = absolute(manifest.distributionRoot, 'distributionRoot');
  let distributionRoot;
  try {
    distributionRoot = absolute(await realpath(selectedRoot), 'resolved distributionRoot');
    if (!(await stat(distributionRoot)).isDirectory()) throw fail('ST_INSTALLED_TREE', 'distributionRoot must be a directory');
  } catch (error) {
    if (error.code === 'ST_INSTALLED_TREE' || error.code === 'ST_INSTALLED_PATH') throw error;
    throw fail('ST_INSTALLED_TREE', `Cannot read distributionRoot: ${selectedRoot}: ${error.message}`, error);
  }
  if (overlaps(root, distributionRoot)) throw fail('ST_INSTALLED_OVERLAP', 'distributionRoot must be separate from instanceRoot');
  for (const name of requiredDirectories) await contained(distributionRoot, name, true);
  for (const name of ST_INSTALLED_REQUIRED_FILES) await contained(distributionRoot, name);
  const pkg = await json(join(distributionRoot, 'package.json'), 'ST_INSTALLED_PACKAGE');
  matchesIdentity(pkg, 'package.json');
  if (pkg.type !== 'module' || pkg.scripts?.start !== 'node server.js' || pkg.engines?.node !== '>= 20' ||
      Number(process.versions.node.split('.')[0]) < 20) {
    throw fail('ST_INSTALLED_RUNTIME', 'Expected original module / node server.js / Node >= 20 runtime contract');
  }
  if (!(await readFile(join(distributionRoot, 'LICENSE'), 'utf8')).includes('GNU AFFERO GENERAL PUBLIC LICENSE')) {
    throw fail('ST_INSTALLED_LICENSE', 'LICENSE lacks the original AGPL title');
  }
  const lock = await json(join(distributionRoot, 'package-lock.json'), 'ST_INSTALLED_LOCK');
  if (!object(lock) || lock.lockfileVersion !== 3 || lock.name !== identity.name || lock.version !== identity.version || !object(lock.packages)) {
    throw fail('ST_INSTALLED_LOCK', 'Expected original sillytavern 1.19.0 lockfileVersion 3');
  }
  matchesIdentity(lock.packages[''], 'lock root');
  if (!dependenciesEqual(pkg.dependencies, lock.packages[''].dependencies)) {
    throw fail('ST_INSTALLED_LOCK', 'Production dependency declarations differ between package and lock');
  }
  // Reject every malformed lock row before any installed dependency lookup.
  for (const [name, row] of Object.entries(lock.packages)) {
    if (name === '') continue;
    if (!/^node_modules\/(?:@[^/]+\/)?[^/]+(?:\/node_modules\/(?:@[^/]+\/)?[^/]+)*$/.test(name) ||
        name.split('/').some(part => part === '.' || part === '..' || part.includes('\\') || part.includes(':')) || !object(row)) {
      throw fail('ST_INSTALLED_LOCK', `Invalid package-lock path/entry: ${name}`);
    }
  }
  // This retained original reference is shipped with the candidate, never supplied by the selected tree.
  const reference = await json(new URL('./st119-installed-production-lock.candidate.json', import.meta.url), 'ST_INSTALLED_REFERENCE');
  if (!dependenciesEqual(pkg.dependencies, reference.dependencies)) {
    throw fail('ST_INSTALLED_LOCK', 'Production declarations differ from retained SillyTavern 1.19.0 reference');
  }
  const production = Object.entries(lock.packages).filter(([name, row]) => name !== '' && !row?.dev);
  for (const [name, expectedName, version, optional] of reference.packages) {
    const row = lock.packages[name];
    const lockedName = row?.name || name.slice(name.lastIndexOf('node_modules/') + 'node_modules/'.length);
    if (!object(row) || row.dev || row.version !== version || !!row.optional !== optional || lockedName !== expectedName) {
      throw fail('ST_INSTALLED_LOCK', `Production lock differs from retained 1.19.0 reference: ${name}`);
    }
  }
  if (production.length !== reference.packages.length) {
    throw fail('ST_INSTALLED_LOCK', 'Production package set differs from retained 1.19.0 reference');
  }
  let required = 0, installedOptional = 0;
  for (const [name, row] of Object.entries(lock.packages)) {
    if (name === '') continue;
    if (row.dev) continue;
    if (row.optional) {
      try { await lstat(join(distributionRoot, name)); }
      catch (error) { if (error.code === 'ENOENT') continue; throw error; }
    }
    let actual;
    try { actual = await json(await contained(distributionRoot, `${name}/package.json`), 'ST_INSTALLED_DEPENDENCY'); }
    catch (error) { throw fail('ST_INSTALLED_DEPENDENCY', `Production dependency unavailable: ${name}: ${error.message}`, error); }
    const expectedName = row.name || name.slice(name.lastIndexOf('node_modules/') + 'node_modules/'.length);
    if (!object(actual) || typeof row.version !== 'string' || actual.version !== row.version || actual.name !== expectedName) {
      throw fail('ST_INSTALLED_DEPENDENCY', `Production dependency drift: ${name}; expected ${expectedName}@${row.version}, got ${actual?.name}@${actual?.version}`);
    }
    if (row.optional) installedOptional++; else required++;
  }
  return { distributionRoot, evidence: { format: 'st-installed-preflight@1', manifestFile,
    distributionRoot, runtimeId: 'sillytavern', version: identity.version, license: identity.license,
    requiredFiles: ST_INSTALLED_REQUIRED_FILES.length, requiredProductionDependencies: required,
    installedOptionalDependencies: installedOptional, productionReference: reference.format,
    nodeVersion: process.version,
    platform: process.platform, architecture: process.arch, started: false } };
}

/** Convert only the new selector. Existing explicit distributionRoot callers are untouched. */
export async function resolveStLaunchInput(input) {
  const st = input?.sillytavern;
  if (!object(st)) throw fail('ST_INSTALLED_SELECTOR', 'sillytavern must be an object');
  const explicit = Object.hasOwn(st, 'distributionRoot'), installed = Object.hasOwn(st, 'installedDistribution');
  if (explicit === installed) throw fail('ST_INSTALLED_SELECTOR', 'Choose exactly one of distributionRoot and installedDistribution');
  if (explicit) return { input, distributionEvidence: null };
  const { distributionRoot, evidence } = await resolveStInstalledLaunch(st.installedDistribution, input.instanceRoot);
  const next = structuredClone(input);
  delete next.sillytavern.installedDistribution;
  next.sillytavern.distributionRoot = distributionRoot;
  return { input: next, distributionEvidence: evidence };
}

/** Candidate wrapper: caller supplies the original launcher validator, not another launcher. */
export async function validateStLaunchCandidate(input, configFile, validateConfig) {
  const resolved = await resolveStLaunchInput(input);
  return { ...await validateConfig(resolved.input, configFile), distributionEvidence: resolved.distributionEvidence };
}
