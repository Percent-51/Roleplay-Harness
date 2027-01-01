import * as fs from 'node:fs/promises';
import { join, resolve, relative, isAbsolute, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { checkedPath, leaf, readBoundFile } from '../packages/desktop-product/rph-0.2-real-host-files.mjs';
import { createAtomicJsonFile } from '../packages/desktop-product/batch1-02-host-support.mjs';

/** Copy proven installer fixtures before removing their catalog visibility; never delete data. */
export async function isolateInstalledTestWorks02({ dataRoot, evidenceRoot }) {
  dataRoot = await checkedPath(dataRoot); evidenceRoot = await checkedPath(evidenceRoot);
  if (!/^E:[\\/]/i.test(evidenceRoot)) throw Error('隔离证据须保留在 E 盘');
  const importRoot = join(dataRoot, 'rph-0.2', 'card-imports'), copies = [], works = [];
  const copyFile = async source => {
    await checkedPath(source);
    const rel = relative(dataRoot, source);
    if (!rel || isAbsolute(rel) || rel === '..' || rel.startsWith('..' + sep)) throw Error('隔离来源超出指定数据根');
    const destination = await checkedPath(join(evidenceRoot, 'test-data', rel));
    const bytes = await fs.readFile(source);
    await fs.mkdir(join(destination, '..'), { recursive: true });
    await fs.writeFile(destination, bytes, { flag: 'wx' });
    if (!(await fs.readFile(destination)).equals(bytes)) throw Error('隔离副本回读不一致');
    copies.push({ source, destination, bytes: bytes.length });
  };
  const copyTree = async directory => {
    await checkedPath(directory);
    for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) throw Error('隔离不跟随链接');
      if (entry.isDirectory()) await copyTree(join(directory, entry.name));
      else if (entry.isFile()) await copyFile(join(directory, entry.name));
    }
  };
  for (const id of await fs.readdir(importRoot)) {
    const row = JSON.parse(await readBoundFile(join(importRoot, leaf(id)), 'draft.json'));
    const card = row.card?.data;
    if (card?.creator !== 'installer-test' || !/^安装验收旅人(?:\s|$)/.test(card.name ?? '')) continue;
    await copyTree(join(importRoot, leaf(id)));
    if (row.runtimeId === 'sillytavern') await copyFile(join(dataRoot, 'native', 'sillytavern', 'characters', leaf(row.workId)));
    else throw Error('安装验收夹具出现未核对的运行系统');
    works.push({ runtimeId: row.runtimeId, workId: row.workId, title: card.name,
      evidenceDirectory: join(evidenceRoot, 'test-data', 'rph-0.2', 'card-imports', id) });
  }
  const identities = new Set(works.map(row => JSON.stringify([row.runtimeId, row.workId])));
  for (const directory of ['native/st-shell-sessions', 'preview-sessions']) {
    const root = join(dataRoot, directory); let names;
    try { names = await fs.readdir(root); } catch (error) { if (error.code === 'ENOENT') continue; throw error; }
    for (const name of names) {
      if (!name.endsWith('.json')) continue;
      const row = JSON.parse(await readBoundFile(root, name));
      if (identities.has(JSON.stringify([row.runtimeId ?? row.scope?.runtimeId, row.workId ?? row.scope?.workId]))) await copyFile(join(root, name));
    }
  }
  const report = { schema: 'rph-test-work-isolation@1', dataRoot, works, copies, originalsRetained: true };
  await fs.writeFile(join(evidenceRoot, 'ISOLATION.json'), JSON.stringify(report, null, 2), { flag: 'wx' });
  const file = join(dataRoot, 'rph-0.2', 'test-work-isolation.json');
  try { await fs.copyFile(file, join(evidenceRoot, 'PREVIOUS-ISOLATION.json')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  await createAtomicJsonFile({ file }).change(previous => ({ value: { schema: report.schema,
    works: [...(previous?.works ?? []).filter(row => !identities.has(JSON.stringify([row.runtimeId, row.workId]))), ...works] }, result: true }));
  return report;
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [dataRoot, evidenceRoot] = process.argv.slice(2);
  const report = await isolateInstalledTestWorks02({ dataRoot, evidenceRoot });
  console.log(JSON.stringify({ works: report.works.length, retainedFiles: report.copies.length, evidenceRoot }));
}
