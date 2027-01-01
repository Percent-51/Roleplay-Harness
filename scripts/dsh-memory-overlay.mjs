import { open, readFile, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { dshMemoryNativePatch } from './dsh-memory-config.mjs';

const fail = message => Object.assign(new Error(message), { code: 'MANAGED_INSTANCE_CONFIG' });
const owned = new WeakMap();

/** Append memory to the current approved native patch, not to the immutable instance identity. */
export async function createDshMemoryOverlay({ config, runRoot, permanentPatch, nativeContractVersion,
  overlay = {}, openFile = open } = {}) {
  if (!config?.dshTavern?.memory?.enabled) return undefined;
  if (!overlay || typeof overlay !== 'object' || owned.has(overlay) ||
      Object.hasOwn(overlay, 'cliPatch') || Object.hasOwn(overlay, 'nativeProfilePatch')) {
    throw fail('Third memory overlay already has an owner or patch');
  }
  const memoryText = dshMemoryNativePatch(config.dshTavern, { nativeContractVersion });
  const patch = JSON.parse(await readFile(permanentPatch, 'utf8'));
  const providers = patch.flatMap(row => row.insert || []).filter(row => row.id === 'multi-runtime-instance');
  if (providers.length !== 1 || !providers[0].config?.unifiedPlay?.runtimeIds?.includes('dsh-tavern') ||
      !providers[0].config.dshTavern) throw fail('Third memory requires the explicit unified third provider');
  const third = providers[0].config.dshTavern;
  for (const key of ['sourceRoot', 'runtimeRoot', 'instanceRoot', 'port']) {
    if (third[key] !== config.dshTavern[key]) throw fail(`Third memory provider identity differs: ${key}`);
  }
  const previous = third.nativeProfilePatch ? await readFile(third.nativeProfilePatch, 'utf8') : '';
  const paths = [];
  async function writeOwned(key, path, text) {
    const file = await openFile(path, 'wx');
    paths.unshift({ key, path });
    owned.set(overlay, paths);
    overlay[key] = path;
    try { await file.writeFile(text); }
    catch (error) {
      try { await file.close(); }
      catch (closeError) { throw new AggregateError([error, closeError], 'Third memory overlay write and close failed', { cause: error }); }
      throw error;
    }
    await file.close();
  }
  const nativeProfilePatch = join(runRoot, 'native-profile-dsh-memory.patch.yml');
  await writeOwned('nativeProfilePatch', nativeProfilePatch, `${previous}\n${memoryText}`);
  third.nativeProfilePatch = nativeProfilePatch;
  await writeOwned('cliPatch', join(runRoot, 'entry-dsh-memory.patch.yml'), `${JSON.stringify(patch, null, 2)}\n`);
  return overlay;
}

/** Remove only files opened by this overlay; preserve unremoved paths for a retry. */
export async function removeDshMemoryOverlay(overlay, removeFile = unlink) {
  const paths = overlay && owned.get(overlay);
  if (!paths) return;
  while (paths.length) {
    const { key, path } = paths[0];
    if (overlay[key] !== path) throw fail('Third memory overlay path changed');
    try { await removeFile(path); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    paths.shift();
    delete overlay[key];
  }
  owned.delete(overlay);
}
