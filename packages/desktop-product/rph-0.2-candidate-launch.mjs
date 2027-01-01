import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { mountRph02DesktopProduct } from './rph-0.2-desktop-entry.mjs';

export const BOOTSTRAP_SYMBOL_02 = Symbol.for('rph.0.2.trusted-bootstrap');
/** The original desktop owner supplies its real Cordis, authentication, model and runtime ports. */
export async function startRph02Candidate({ createBootstrap, clientBundlePath } = {}) {
  if (typeof createBootstrap !== 'function') throw Object.assign(new Error('须通过原桌面可信bootstrap供应实例端口'), { code: 'CANDIDATE_02_BOOTSTRAP' });
  const input = await createBootstrap();
  if (!input?.ctx || !input?.adapters || !input.instanceRoot) throw Object.assign(new Error('可信bootstrap缺少原实例与运行端口'), { code: 'CANDIDATE_02_BOOTSTRAP' });
  const mounted = await mountRph02DesktopProduct({ ...input,
    adapters: { ...input.adapters, helpDirectories: input.adapters.helpDirectories ?? [{ id: 'user-guide-02',
      directory: resolve(dirname(fileURLToPath(import.meta.url)), '../../docs/user-guide-0.2') }] }, clientBundlePath: clientBundlePath
    ?? resolve(dirname(fileURLToPath(import.meta.url)), '../../assets/rph-0.2/client.js') });
  return mounted;
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try { await startRph02Candidate({ createBootstrap: globalThis[BOOTSTRAP_SYMBOL_02] }); }
  catch (error) { console.error(error?.code ?? 'CANDIDATE_02_START_FAILED'); process.exitCode = 1; }
}
