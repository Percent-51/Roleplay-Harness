import { captureUtf8Output } from './utf8-output.mjs';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { homedir } from 'node:os';
import { spawn } from 'node:child_process';
import { SOURCE_VERSION, isolatedEnvironment, assertFreePort } from './managed-service.mjs';

const distribution = fileURLToPath(new URL('../../../analysis/multi-runtime-20261115/dsh-tavern/distribution/', import.meta.url));
const sourceRoot = join(distribution, 'source/dsh-tavern-c8f31d62689092646517cb05955101e0bad2fb69');
const runtimeRoot = join(distribution, 'instance', 'home', 'runtime');
const pnpm = resolve(process.env.RPH_PNPM_ENTRY || join(homedir(),
  '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/pnpm/bin/pnpm.mjs'));

async function command(args, { cwd, env, log }) {
  const child = spawn(process.execPath, args, { cwd, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  captureUtf8Output(child.stdout, text => { output += text; }); captureUtf8Output(child.stderr, text => { output += text; });
  const exit = await new Promise((yes, no) => { child.once('error', no); child.once('close', (code, signal) => yes({ code, signal })); });
  await writeFile(log, output, { flag: 'wx' });
  if (exit.code !== 0) throw Object.assign(new Error(`Consumer profile command failed: exit ${exit.code}, signal ${exit.signal}; ${log}`), { code: 'DSHT_PROFILE_PREPARE' });
}

export async function prepareBatchDshTavernInstance({ instanceRoot, port, run = command } = {}) {
  if (!instanceRoot) throw new TypeError('Explicit empty consumer instanceRoot is required');
  const root = resolve(instanceRoot);
  await assertFreePort(port);
  await mkdir(root, { recursive: true });
  if ((await readdir(root)).length) throw Object.assign(new Error('Consumer instanceRoot must be empty; partial or existing instances are retained for explicit recovery'), { code: 'DSHT_INSTANCE_NOT_EMPTY' });
  const profile = join(root, 'home', 'profiles', 'tavern'), control = join(root, 'control');
  for (const folder of [profile, control, join(root, 'home', 'profile-data', 'tavern', 'data'), join(root, 'agents-home'), join(root, 'os-home'), join(root, 'workspace'), join(root, 'temp')]) await mkdir(folder, { recursive: true });
  const result = { sourceRoot, runtimeRoot, instanceRoot: root, port };
  await writeFile(join(control, 'PREPARING.json'), JSON.stringify(result, null, 2), { flag: 'wx' });
  const source = JSON.parse(await readFile(join(sourceRoot, 'package.json'), 'utf8'));
  const runtime = JSON.parse(await readFile(join(runtimeRoot, 'node_modules', '@deepseek-ai', 'dsh', 'package.json'), 'utf8'));
  if (source.version !== SOURCE_VERSION || runtime.version !== '0.2.1-rc.2') throw Object.assign(new Error('Installed batch source/runtime version differs'), { code: 'DSHT_VERSION' });
  const official = await import(pathToFileURL(join(sourceRoot, 'bin', 'profile-configuration.mjs')).href);
  const manifest = official.mergeProfileManifest({ source, current: {}, pluginPath: join(sourceRoot, 'tavern-plugin'), dataRoot: join(root, 'home', 'profile-data', 'tavern', 'data'), host: 'cli', dshVersion: runtime.version });
  const workspaceText = official.prepareProfileWorkspace(await readFile(join(sourceRoot, 'pnpm-workspace.yaml'), 'utf8'), manifest);
  await writeFile(join(profile, 'package.json'), JSON.stringify(manifest, null, 2), { flag: 'wx' });
  await writeFile(join(profile, 'pnpm-workspace.yaml'), workspaceText, { flag: 'wx' });
  await writeFile(join(profile, 'cordis.yml'), '[]\n', { flag: 'wx' });
  await writeFile(join(profile, 'cordis.patch.yml'), await readFile(join(sourceRoot, 'cordis.patch.yml'), 'utf8'), { flag: 'wx' });
  official.syncProfileDependencyPatches({ sourceRoot, profileDir: profile, workspaceText });
  const env = isolatedEnvironment({ instanceRoot: root, port });
  Object.assign(env, { PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD: '1', npm_config_userconfig: join(control, 'empty.npmrc'), npm_config_globalconfig: join(control, 'empty-global.npmrc'),
    pnpm_config_store_dir: join(distribution, 'cache', 'pnpm-store'), pnpm_config_cache_dir: join(root, 'cache', 'pnpm'), pnpm_config_state_dir: join(root, 'cache', 'pnpm-state'),
    DSH_TAVERN_HOST_DEPENDENCY_ANCHOR: join(runtimeRoot, 'node_modules', '@deepseek-ai', 'dsh', 'package.json') });
  await writeFile(env.npm_config_userconfig, '', { flag: 'wx' }); await writeFile(env.npm_config_globalconfig, '', { flag: 'wx' });
  await run([pnpm, 'install', '--no-frozen-lockfile', '--registry', 'https://registry.npmjs.org'], { cwd: profile, env, log: join(control, 'profile-install.log') });
  await run([join(runtimeRoot, 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js'), '--profile', 'tavern', '--dump-config'], { cwd: join(root, 'workspace'), env, log: join(control, 'profile-validate.log') });
  await writeFile(join(control, 'PREPARED.json'), JSON.stringify({ ...result, sourceVersion: source.version, runtimeVersion: runtime.version, preparedAt: new Date().toISOString(), existingProfileCopied: false, existingDataCopied: false }, null, 2), { flag: 'wx' });
  return result;
}
