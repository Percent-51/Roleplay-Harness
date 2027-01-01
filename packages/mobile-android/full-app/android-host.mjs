import { mkdir, open, readFile, rename, unlink } from 'node:fs/promises';
import { resolve, join, isAbsolute, dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline';
import { startTrustedRph02Bootstrap } from '../../desktop-product/rph-0.2-trusted-bootstrap.mjs';
import { androidMaintenance, releaseArchive } from './android-maintenance.mjs';
import { createLocalCredentialStore } from './local-credential-store.mjs';

export async function startAndroidHost({ dataRoot: privateRoot, clientBundlePath, readyFile }) {
  if (![privateRoot, clientBundlePath, readyFile].every(value => typeof value === 'string' && isAbsolute(value)))
    throw Object.assign(new Error('请提供绝对数据目录、客户端与就绪文件路径'), { code: 'ANDROID_HOST_ARGUMENT' });
  const dataRoot = join(resolve(privateRoot), 'RoleplayHarness02');
  // 走后端既有安装数据根入口；环境变量仅限当前嵌入式 Node 进程。
  process.env.LOCALAPPDATA = resolve(privateRoot);
  await mkdir(dataRoot, { recursive: true, mode: 0o700 });
  const store = createLocalCredentialStore({ dataRoot });
  let active, closing, published;
  const close = () => closing ??= (async () => {
    let failure;
    // Retire the ticket before releasing the single-writer lock, never on a failed second start.
    try {
      if (published && await readFile(readyFile, 'utf8') === published) await unlink(readyFile);
    } catch (error) { if (error.code !== 'ENOENT') failure = error; }
    try { await active?.close(); } catch (error) { failure ??= error; }
    if (failure) throw failure;
  })();
  try {
    active = await startTrustedRph02Bootstrap({ dataRoot, installedDataRoot: dataRoot,
      clientBundlePath, headlessCheck: true, credentialStore: store, stAdoptionPreview: true,
      lwnPreview: { experiment: 'preview', bundled: true } });
    const ready = { ok: true, url: active.url, origin: active.origin,
      port: Number(new URL(active.origin).port), pid: process.pid };
    await mkdir(dirname(readyFile), { recursive: true, mode: 0o700 });
    const temporary = readyFile + '.' + randomUUID() + '.tmp';
    const handle = await open(temporary, 'wx', 0o600);
    const content = JSON.stringify(ready) + '\n';
    try { await handle.writeFile(content, 'utf8'); await handle.sync(); }
    finally { await handle.close(); }
    await rename(temporary, readyFile);
    published = content;
    return { ready, close, maintenanceTarget: active.maintenanceTarget };
  } catch (error) { await close(); throw error; }
}

const main = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (main && process.argv[2] === '--archive') {
  await androidMaintenance(process.argv.slice(3));
} else if (main) {
  const report = error => console.error('ANDROID_HOST_ERROR', /^[A-Z][A-Z0-9_]+$/.test(error?.code) ? error.code : 'UNKNOWN');
  let active, startup, shutdown, input;
  async function finish(archive) {
    if (shutdown) return shutdown;
    shutdown = (async () => {
      try {
        await startup;
        if (archive) await releaseArchive(archive.root, archive.id, active);
        else await active?.close();
        console.log('ANDROID_HOST_STOPPED');
      }
      catch (error) { report(error); process.exitCode = 1; }
      finally {
        try { await active?.close(); } catch { process.exitCode = 1; }
        input?.close(); process.stdin.pause();
      }
    })();
    return shutdown;
  }
  process.on('SIGTERM', () => { void finish(); });
  process.on('SIGINT', () => { void finish(); });
  try {
    const options = {}, args = process.argv.slice(2);
    for (let index = 0; index < args.length; index++) {
      if (args[index] === '--shutdown-stdin') { options.shutdownStdin = true; continue; }
      const key = { '--data-root': 'dataRoot', '--client-bundle': 'clientBundlePath', '--ready-file': 'readyFile' }[args[index]];
      if (!key || !args[index + 1]) throw Object.assign(new Error('安卓宿主启动参数无效'), { code: 'ANDROID_HOST_ARGUMENT' });
      options[key] = args[++index];
    }
    startup = startAndroidHost(options);
    if (options.shutdownStdin) {
      input = createInterface({ input: process.stdin });
      input.on('line', line => {
        if (line === 'shutdown') void finish();
        else if (line.startsWith('archive:')) void finish({ root: options.dataRoot, id: line.slice(8) });
      });
      input.once('close', () => { void finish(); });
    }
    active = await startup;
    if (!shutdown) console.log('ANDROID_HOST_READY port=' + active.ready.port + ' pid=' + process.pid);
  } catch (error) {
    report(error); process.exitCode = 1;
    input?.removeAllListeners(); input?.close(); process.stdin.pause();
  }
}
