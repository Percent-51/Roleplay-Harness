import fs from 'node:fs';
import path from 'node:path';

export const ST_MEMORY_V2_CONTROL_KEY = '__rph_st_memory_v2_controls@1';

/** Same settings reader/writer as the native editing router, under its original authority. */
export function createStNativeSettingsPort({ authority, request, settingsFile, writeAtomic }) {
  const scope = Object.freeze({ instanceId: authority.instanceId, runtimeId: 'sillytavern', kind: 'settings', workId: null, sessionId: null });
  const file = () => path.join(authority.accountRoot(request), settingsFile);
  const read = async () => JSON.parse(await fs.promises.readFile(file(), 'utf8'));
  return Object.freeze({
    read: () => authority.readNative(request, scope, read),
    commit: (expectedRevision, native) => authority.commitNative(request, { scope, expectedRevision, native }, value => {
      authority.assertWriteCurrent(request, 'settings');
      writeAtomic(file(), JSON.stringify(value, null, 4), 'utf8');
      authority.recordCommitted(request, 'settings');
      return true;
    }, read),
  });
}

/** Legacy full-settings DTOs do not own this private control record. Reset/restore stay original. */
export function preserveStMemoryV2Controls(request, native, settingsFile = 'settings.json') {
  const file = path.join(request.user.directories.root, settingsFile);
  let current;
  try { current = JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; current = {}; }
  const next = { ...native };
  delete next[ST_MEMORY_V2_CONTROL_KEY];
  if (Object.hasOwn(current, ST_MEMORY_V2_CONTROL_KEY)) next[ST_MEMORY_V2_CONTROL_KEY] = current[ST_MEMORY_V2_CONTROL_KEY];
  return next;
}
