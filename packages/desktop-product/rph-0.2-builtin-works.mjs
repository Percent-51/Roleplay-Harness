import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadWork } from '../cooperative-rp-runtime/work.mjs';
import { hostError } from './batch1-02-host-support.mjs';

// Only literal trusted entries, never load a path supplied by catalog text.
const catalogUrl = new URL('../cooperative-rp-runtime/works/catalog.json', import.meta.url);
const urls = new Map([
  ['harbor-night', new URL('../cooperative-rp-runtime/works/harbor-night.json', import.meta.url)],
  ['orbital-garden', new URL('../cooperative-rp-runtime/works/orbital-garden.json', import.meta.url)],
  ['lantern-marsh', new URL('../cooperative-rp-runtime/works/lantern-marsh.json', import.meta.url)],
]);
const optionalIds = new Set(['apocalypse-edge', 'yunyang-nurse', 'waterworld']);
export const extendedCatalog = resolve(import.meta.dirname, '../cooperative-rp-runtime/works/extended-catalog.mjs');

export async function loadDesktop02BuiltinLivingEntries() {
  const catalog = JSON.parse(await readFile(catalogUrl, 'utf8'));
  const extended = existsSync(extendedCatalog) ? await import('../cooperative-rp-runtime/works/extended-catalog.mjs') : null;
  const entries = [];
  for (const metadata of catalog) {
    if (!extended && optionalIds.has(metadata.id)) continue;
    let entry;
    if (urls.has(metadata.id)) entry = { work: await loadWork(urls.get(metadata.id)) };
    else if (extended?.loaders.has(metadata.id)) entry = await extended.loaders.get(metadata.id)();
    else throw hostError('BUILTIN_WORK_ENTRY_REQUIRED', '作品目录新增条目须供应准确静态entry');
    if (entry.work.id !== metadata.id || entry.work.title !== metadata.title)
      throw hostError('BUILTIN_WORK_IDENTITY', '原目录与作品身份不一致');
    entries.push({ ...entry, metadata: { ...metadata, canOpen: true, missing: [] } });
  }
  if (extended) entries.push(await extended.additionalEntry());
  return entries;
}
