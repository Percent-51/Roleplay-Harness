import { readFile, open, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { validateStMemory } from './st-memory-config.mjs';

const fail = message => Object.assign(new Error(message), { code: 'MANAGED_INSTANCE_CONFIG' });
export async function createStMemoryOverlay({ config, runRoot, permanentPatch, overlay = {}, openFile = open }) {
  if (!config.sillytavern.memory?.enabled) return undefined;
  validateStMemory(config.sillytavern.memory);
  const base = JSON.parse(await readFile(permanentPatch, 'utf8'));
  const provider = base.flatMap(item => item.insert || []).find(item => item.id === 'multi-runtime-instance');
  if (!provider?.config?.sillytavern) throw fail('Permanent launcher patch lacks SillyTavern provider');
  provider.config.sillytavern.memory = structuredClone(config.sillytavern.memory);
  const cliPatch = join(runRoot, 'entry-st-memory.patch.yml');
  const file = await openFile(cliPatch, 'wx');
  overlay.cliPatch = cliPatch;
  try { await file.writeFile(`${JSON.stringify(base, null, 2)}\n`); }
  catch (error) {
    try { await file.close(); }
    catch (closeError) { throw new AggregateError([error, closeError], 'ST memory overlay write and close failed', { cause: error }); }
    throw error;
  }
  await file.close();
  return overlay;
}
export async function removeStMemoryOverlay(overlay, removeFile = unlink) {
  if (!overlay?.cliPatch) return;
  try { await removeFile(overlay.cliPatch); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
}
