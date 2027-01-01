import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve, join, dirname } from 'node:path';
import { pathToFileURL } from 'node:url';

/** Build-only exact one-target successor; original distribution and grants remain untouched. */
export async function freezeStChatRoleRepair({ beforeRoot, outputRoot } = {}) {
  const before = resolve(beforeRoot), output = resolve(outputRoot);
  const input = JSON.parse(await readFile(join(before, 'SOURCE-FROZEN.json'), 'utf8'));
  const target = 'packages/runtime-adapters/native-editing/st-authority/chat-resource-owner.mjs';
  const item = input.targets.find(item => item.target === target);
  const source = await readFile(new URL('./chat-resource-owner.mjs', import.meta.url), 'utf8');
  const old = 'return row&&!row.is_user&&row.mes===entry.text';
  const updated = 'return row&&!row.is_user&&!row.is_system&&row.mes===entry.text';
  if (!item || item.body.split(old).length !== 2 || item.body.replace(old, updated) !== source)
    throw new Error('必须是准确中央资格门唯一差额');
  await mkdir(output, { recursive: false });
  const inventory = [];
  for (const row of input.distribution.inventory) {
    const prior = await readFile(join(before, row.file), 'utf8');
    if (Buffer.byteLength(prior) !== row.bytes) throw new Error('冻结发行前像不匹配: ' + row.file);
    const body = row.file === 'src/native-editing/chat-resource-owner.mjs' ? source : prior;
    if (row.file === 'src/native-editing/chat-resource-owner.mjs' && prior !== item.body) throw new Error('原执行镜像不匹配');
    const file = join(output, row.file);
    await mkdir(dirname(file), { recursive: true }); await writeFile(file, body, { flag: 'wx' });
    inventory.push({ file: row.file, bytes: Buffer.byteLength(body) });
  }
  const license = 'licenses/SillyTavern-AGPL-3.0.txt';
  await mkdir(join(output, 'licenses')); await writeFile(join(output, license), await readFile(join(before, license)), { flag: 'wx' });
  const final = { ...input, root: output, beforeRoot: before,
    targets: input.targets.map(row => row.target === target ? { ...row, body: source } : row),
    distribution: { ...input.distribution, root: output, inventory },
    repair: { target, before: old, after: updated, compatibility: 'assistant-system角色撤资格，不从旧journal复活' } };
  await writeFile(join(output, 'SOURCE-FROZEN.json'), JSON.stringify(final, null, 2) + '\n', { flag: 'wx' });
  const manifest = JSON.parse(await readFile(join(before, 'manifest.json'), 'utf8'));
  await writeFile(join(output, 'manifest.json'), JSON.stringify({ ...manifest, inventory }, null, 2) + '\n', { flag: 'wx' });
  return { root: output, targets: final.targets.length, files: inventory.length, capabilities: final.capabilities };
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url)
  console.log(JSON.stringify(await freezeStChatRoleRepair({ beforeRoot: process.argv[2], outputRoot: process.argv[3] })));
