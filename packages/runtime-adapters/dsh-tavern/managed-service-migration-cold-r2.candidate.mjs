import { captureUtf8Output } from './utf8-output.mjs';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { createColdMigrationStartupPatch, coldMigrationBootstrapUrl } from './native-plugin/cold-migration-startup-r2.candidate.mjs';
import { mkdir, readFile, writeFile, appendFile, unlink } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { resolve, join, delimiter } from 'node:path';
import net from 'node:net';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const SOURCE_COMMIT = 'c8f31d62689092646517cb05955101e0bad2fb69';
export const SOURCE_VERSION = '3.3.0';

export async function assertFreePort(port) {
  if (!Number.isInteger(port) || port < 1024 || port > 65535 || [3080, 3181, 3280].includes(port)) {
    throw Object.assign(new Error('dsh-tavern requires an independent loopback port'), { code: 'DSHT_PORT' });
  }
  const probe = net.createServer();
  await new Promise((yes, no) => { probe.once('error', no); probe.listen(port, '127.0.0.1', yes); });
  await new Promise(yes => probe.close(yes));
}

export function isolatedEnvironment({ instanceRoot, port, toolsPath = [] }) {
  const root = resolve(instanceRoot);
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    ['path', 'systemroot', 'windir', 'comspec', 'pathext'].includes(key.toLowerCase())));
  const pathKey = Object.keys(env).find(key => key.toLowerCase() === 'path') || 'PATH';
  env[pathKey] = [...toolsPath, env[pathKey] || ''].join(delimiter);
  return Object.assign(env, {
    HOME: join(root, 'os-home'), USERPROFILE: join(root, 'os-home'),
    DSH_HOME: join(root, 'home'), DSH_TAVERN_CLI_HOME: join(root, 'home'),
    DSH_TAVERN_LEGACY_DSH_HOME: join(root, 'home'), LEGACY_DSH_HOME: join(root, 'home'), AGENTS_HOME: join(root, 'agents-home'), DSH_AGENTS_HOME: join(root, 'agents-home'),
    APPDATA: join(root, 'os-home', 'AppData', 'Roaming'), LOCALAPPDATA: join(root, 'os-home', 'AppData', 'Local'),
    XDG_CONFIG_HOME: join(root, 'os-home', '.config'), XDG_CACHE_HOME: join(root, 'os-home', '.cache'),
    XDG_DATA_HOME: join(root, 'os-home', '.local', 'share'),
    DSH_TAVERN_BIN_DIR: join(root, 'bin'), DSH_TAVERN_HOST: 'cli', DSH_TAVERN_RUNTIME_HOST: 'cli',
    DSH_TAVERN_PORT: String(port), DSH_TAVERN_BIND: '127.0.0.1', DSH_TAVERN_NO_OPEN: '1',
    DSH_TELEMETRY_DISABLED: '1', TEMP: join(root, 'temp'), TMP: join(root, 'temp'),
    npm_config_cache: join(root, 'cache', 'npm'), PNPM_HOME: join(root, 'tools'),
    DSH_TAVERN_NPM_REGISTRY: 'https://registry.npmjs.org',
  });
}

// A direct owned child invokes official runCli. Shutdown uses its SIGTERM cleanup, never taskkill.
export function createManagedDshTavernService({ sourceRoot, instanceRoot, runtimeRoot, port, toolsPath, nativeProfilePatch, nativeBridgeModule, nativeColdMigrationConfig, nativeFinalAgentLoopOverride, nativeMutationGraphOverride, runCommand, request = fetch } = {}) {
  if (!sourceRoot || !instanceRoot) throw new TypeError('Explicit sourceRoot and instanceRoot are required');
  const source = resolve(sourceRoot), root = resolve(instanceRoot);
  const runtime = runtimeRoot ? resolve(runtimeRoot) : join(root, 'home', 'runtime');
  if (!nativeColdMigrationConfig || !nativeFinalAgentLoopOverride || !nativeMutationGraphOverride ||
      nativeColdMigrationConfig.workspaceRoot !== join(root, 'workspace') ||
      (nativeBridgeModule !== undefined && nativeBridgeModule !== coldMigrationBootstrapUrl))
    throw Object.assign(new Error('Explicit cold migration config, exact workspace, bootstrap and both original descriptors required'), { code: 'DSHT_COLD_MIGRATION_CONFIG' });
  const env = isolatedEnvironment({ instanceRoot: root, port, toolsPath });
  env.DSH_TAVERN_COLD_MIGRATION_REQUIRED = '1';
  const control = join(root, 'control');
  if (nativeMutationGraphOverride && !nativeFinalAgentLoopOverride) throw new TypeError('Native mutation graph requires explicit final AgentLoop descriptor');
  if (nativeMutationGraphOverride) env.DSH_TAVERN_NATIVE_MUTATION_SOURCE_ROOT = source;
  const runner = fileURLToPath(new URL('./native-cli-migration-cold.candidate.mjs', import.meta.url));
  const patch = join(control, `native-bridge-${randomUUID()}.patch.yml`);
  const nativeModule = coldMigrationBootstrapUrl;
  env.DSH_TAVERN_HOST_DEPENDENCY_ANCHOR = join(runtime, 'node_modules', '@deepseek-ai', 'dsh', 'package.json');
  let state = 'stopped', webUrl = null, busy = false, nativeChild = null, nativeExit = null;
  let lease = null;
  const leasePath = join(control, 'native-owner.lock');
  const scrub = value => String(value).replace(/([?&](?:token|auth|key|password)=)[^\s&#]+/gi, '$1[redacted]');
  const invoke = runCommand || (async action => {
    if (action === 'stop') {
      if (!nativeChild) return;
      if (nativeChild.exitCode === null && nativeChild.signalCode === null) nativeChild.send('shutdown-managed-dsh-tavern');
      let timer;
      const result = await Promise.race([nativeExit, new Promise((_, reject) => { timer = setTimeout(() => reject(Object.assign(new Error('Owned native CLI did not finish normal shutdown'), { code: 'DSHT_STOP_TIMEOUT' })), 30000); })]).finally(() => clearTimeout(timer));
      await writeFile(join(control, `shutdown-${Date.now()}.json`), JSON.stringify(result), { flag: 'wx' });
      nativeChild = null; nativeExit = null;
      if (result.code !== 0) throw Object.assign(new Error(`Native CLI exit ${result.code}, signal ${result.signal}`), { code: 'DSHT_SHUTDOWN' });
      return;
    }
    if (nativeChild) throw Object.assign(new Error('Existing owned child must be stopped before restart'), { code: 'DSHT_CHILD_ACTIVE' });
    const cli = join(runtime, 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js');
    const args = [runner, ...(nativeMutationGraphOverride ? [resolve(nativeMutationGraphOverride)] : []), ...(nativeFinalAgentLoopOverride ? [resolve(nativeFinalAgentLoopOverride)] : []), cli,
      '--profile', 'tavern', '--patch', patch, '--host', '127.0.0.1', '--port', String(port), '--no-open'];
    const child = nativeChild = spawn(process.execPath, args, {
      env, cwd: join(root, 'workspace'), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    });
    let output = '', exited = false;
    let spawnError = null;
    child.once('error', error => { spawnError = error; });
    nativeExit = new Promise(resolve => child.once('exit', (code, signal) => {
      exited = true;
      if (state === 'ready') state = 'error';
      resolve({ code, signal, pid: child.pid });
    }));
    const capture = text => { output = (output + text).slice(-1024 * 1024); };
    captureUtf8Output(child.stdout, capture); captureUtf8Output(child.stderr, capture);
    await writeFile(join(control, `command-${Date.now()}-start.json`), JSON.stringify({
      pid: child.pid, action, executable: process.execPath, args, instanceRoot: root, port, startedAt: new Date().toISOString(),
    }, null, 2), { flag: 'wx' });
    const end = Date.now() + 90000;
    while (Date.now() < end && !exited && !spawnError) {
      const line = output.split(/\r?\n/).find(value => value.startsWith(`dsh web: http://127.0.0.1:${port}/`));
      if (line) {
        await appendFile(join(control, 'commands.log'), `start\n${scrub(output)}\n`);
        return { webUrl: line.slice('dsh web: '.length).trim(), port, record: { pid: child.pid } };
      }
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    await appendFile(join(control, 'commands.log'), `start failed\n${scrub(output)}\n`);
    if (spawnError) throw spawnError;
    throw Object.assign(new Error(exited ? `Official CLI exited before ready: ${scrub(output).trim()}` : 'Official CLI startup timed out; explicit stop required'), { code: 'DSHT_START' });
  });
  async function initialize() {
    for (const folder of ['home', 'os-home', 'agents-home', 'workspace', 'control', 'temp']) await mkdir(join(root, folder), { recursive: true });
    const marker = join(control, 'managed-instance.json');
    const identity = { sourceRoot: source, instanceRoot: root, port, ...(runtimeRoot ? { runtimeRoot: runtime } : {}) };
    try {
      const existing = JSON.parse(await readFile(marker, 'utf8'));
      if (JSON.stringify(existing) !== JSON.stringify(identity)) throw Object.assign(new Error('Managed instance identity differs'), { code: 'DSHT_OWNERSHIP' });
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      await writeFile(marker, JSON.stringify(identity), { flag: 'wx' });
    }
    const pkg = JSON.parse(await readFile(join(source, 'package.json'), 'utf8'));
    if (pkg.version !== SOURCE_VERSION) throw Object.assign(new Error(`Unexpected dsh-tavern version: ${pkg.version}`), { code: 'DSHT_VERSION' });
    const additionalPatch = nativeProfilePatch ? await readFile(nativeProfilePatch, 'utf8') : '';
    const basePatchText = `- insert:\n    - id: roleplay-harness-native-bridge\n      name: ${JSON.stringify(nativeModule)}\n      config:\n        workspaceRoot: ${JSON.stringify(join(root, 'workspace'))}\n        resourceWorkspaceRoot: ${JSON.stringify(join(root, 'home', 'profile-data', 'tavern', 'data', 'resources'))}\n- id: ui-settings-models\n  config:\n    credentialOnboarding: false\n${additionalPatch}`;
    const require = createRequire(join(runtime, 'package.json'));
    const appBootPath = require.resolve('@deepseek-ai/dsh-app-boot');
    const { loadOverlayPatches, loadOptionalPatches, loadProfileDirectory, composeEntries } = await import(pathToFileURL(appBootPath).href);
    // Parse only our generated YAML and the caller's original overlay; no env or credentials are loaded.
    const profile = loadProfileDirectory('dsh-cold-migration', join(root, 'home/profiles/tavern'),
      join(runtime, 'node_modules/@deepseek-ai/dsh/package.json'), { userLayer: false });
    const layers = profile.layers.map(layer => layer.patches);
    const basePatch = patch + '.base.yml';
    try { await writeFile(basePatch, basePatchText, { flag: 'wx' }); }
    catch (error) { if (error.code !== 'EEXIST' || await readFile(basePatch, 'utf8') !== basePatchText) throw error; }
    const ownPatches = loadOverlayPatches('dsh-cold-migration', basePatch);
    const profilePatches = loadOverlayPatches('dsh-cold-migration', join(root, 'home/profiles/tavern/cordis.patch.yml'));
    const homePatches = loadOptionalPatches('dsh-cold-migration', join(root, 'home/cordis.patch.yml')) || [];
    const entries = composeEntries([...layers, profilePatches, homePatches, ownPatches]);
    const selected = createColdMigrationStartupPatch({ entries, config: nativeColdMigrationConfig });
    // YAML accepts a JSON array as a whole document, not concatenated sequence syntax.
    const finalPatchText = JSON.stringify([...ownPatches, ...selected.patches], null, 2) + '\n';
    try { await writeFile(patch, finalPatchText, { flag: 'wx' }); }
    catch (error) { if (error.code !== 'EEXIST' || await readFile(patch, 'utf8') !== finalPatchText) throw error; }
  }
  return {
    async start() {
      if (busy) throw Object.assign(new Error('Lifecycle operation in progress'), { code: 'DSHT_BUSY' });
      if (state === 'ready') return;
      busy = true;
      try {
        await initialize();
        if (lease) throw Object.assign(new Error('Previous managed lifecycle must be stopped explicitly'), { code: 'DSHT_LEASE_ACTIVE' });
        const record = { leaseId: randomUUID(), ownerPid: process.pid, sourceRoot: source, instanceRoot: root, port, createdAt: new Date().toISOString() };
        try { await writeFile(leasePath, JSON.stringify(record), { flag: 'wx' }); }
        catch (error) {
          if (error.code === 'EEXIST') throw Object.assign(new Error('Native data root has an active or unrecovered owner lease'), { code: 'DSHT_DATA_LOCKED' });
          throw error;
        }
        lease = record;
        await writeFile(join(control, `lease-${record.leaseId}.json`), JSON.stringify(record), { flag: 'wx' });
        await assertFreePort(port); state = 'starting';
        const result = await invoke('start');
        webUrl = result?.webUrl;
        if (!webUrl || new URL(webUrl).origin !== `http://127.0.0.1:${port}` || result.port !== port) throw Object.assign(new Error('Official CLI returned no authenticated URL at the configured origin'), { code: 'DSHT_START_URL' });
        await writeFile(join(control, `native-${Date.now()}.json`), JSON.stringify({
          pid: result.record?.pid, port: result.port, sourceRoot: source, instanceRoot: root,
          runtimeGeneration: result.runtimeGeneration, startedAt: new Date().toISOString(),
        }, null, 2), { flag: 'wx' });
        const response = await request(webUrl, { redirect: 'manual', signal: AbortSignal.timeout(5000) });
        await response.body?.cancel();
        if (response.status < 200 || response.status >= 400) throw Object.assign(new Error(`Native health HTTP ${response.status}`), { code: 'DSHT_HEALTH' });
        state = 'ready';
      } catch (error) { state = 'error'; throw error; }
      finally { busy = false; }
    },
    async stop() {
      if (busy) throw Object.assign(new Error('Lifecycle operation in progress'), { code: 'DSHT_BUSY' });
      if (state === 'stopped') return;
      busy = true;
      try {
        if (!lease) throw Object.assign(new Error('This object does not own the native instance lease'), { code: 'DSHT_NOT_OWNER' });
        await invoke('stop'); await assertFreePort(port);
        const currentLease = JSON.parse(await readFile(leasePath, 'utf8'));
        if (currentLease.leaseId !== lease.leaseId) throw Object.assign(new Error('Native owner lease changed'), { code: 'DSHT_NOT_OWNER' });
        await unlink(leasePath); lease = null;
        state = 'stopped'; webUrl = null;
      }
      catch (error) { state = 'error'; throw error; }
      finally { busy = false; }
    },
    async getStatus() {
      if (state === 'ready') {
        try {
          const response = await request(webUrl, { redirect: 'manual', signal: AbortSignal.timeout(1500) });
          await response.body?.cancel();
          if (response.status < 200 || response.status >= 400) state = 'error';
        } catch { state = 'error'; }
      }
      return { state, version: SOURCE_VERSION };
    },
    get webUrl() { return webUrl; },
    get environment() { return { ...env }; },
    instanceRoot: root, sourceRoot: source, port,
  };
}
