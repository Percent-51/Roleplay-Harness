import { readZipEntryBytes } from '../runtime-shell/lw-package-preview.mjs';

// Same archive limit and manifest locations as safe-zip-reader and local-plugins/market.
export async function importArchiveKind(file) {
  if (file.size > 64 * 1024 * 1024) return 'oversize';
  const names = [];
  // Visit the central directory only. Never extract or run plugin content here.
  await readZipEntryBytes(new Uint8Array(await file.arrayBuffer()), (name) => {
    if (!name.endsWith('/')) names.push(name);
    return false;
  });
  if (names.includes('plugin.json')) return 'plugin';
  if (names.includes('manifest.json')) return 'backup-candidate';
  const root = names[0]?.split('/')[0];
  if (root && names.includes(root + '/plugin.json') && names.every(name => name.startsWith(root + '/'))) {
    return 'plugin';
  }
  return 'unknown';
}
