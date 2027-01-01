import assert from 'node:assert/strict';
import { readFile, writeFile, realpath } from 'node:fs/promises';
import { resolve, join, relative, isAbsolute } from 'node:path';

/** A name in a DSH patch is an identity guard. Change only the actual cold
 * leaf entry instead, preserving the fixed original tree and expression nodes. */
export function projectFinalAgentEntries(entries, { originalName, moduleUrl }) {
  assert.ok(Array.isArray(entries)); assert.equal(typeof originalName, 'string');
  assert.ok(typeof moduleUrl === 'string' && moduleUrl.startsWith('file:'));
  const projected = structuredClone(entries), matches = [];
  function walk(rows) {
    for (const row of rows) {
      if (row.id === 'agent-loop') matches.push(row);
      if (row.group && Array.isArray(row.config)) walk(row.config);
    }
  }
  walk(projected); assert.equal(matches.length, 1, '需要准确唯一原AgentLoop，不造第二factory');
  assert.equal(matches[0].name, originalName, '准确原模块身份不同');
  matches[0].name = moduleUrl;
  const inverse = structuredClone(projected), reverse = [];
  function back(rows) {
    for (const row of rows) { if (row.id === 'agent-loop') reverse.push(row); if (row.group && Array.isArray(row.config)) back(row.config); }
  }
  back(inverse); reverse[0].name = originalName; assert.deepEqual(inverse, entries);
  return projected;
}

/** Caller supplies the official composed dump and its original schema/dumper.
 * Write only this owner's prepared, never-started private profile. */
export async function prepareFinalProfile({ instanceRoot, entries, originalName, moduleUrl, dump, ownedRoot }) {
  const root = resolve(instanceRoot), boundary = resolve(ownedRoot);
  const current = await realpath(root), child = relative(boundary, current);
  assert.ok(child && !child.startsWith('..') && !isAbsolute(child), '只写本域私有独立实例');
  const receipt = JSON.parse(await readFile(join(root, 'control/PREPARED.json'), 'utf8'));
  assert.equal(resolve(receipt.instanceRoot), root);
  // This operation belongs before first native launch, not to hot reload.
  try { await readFile(join(root, 'control/managed-instance.json')); throw Error('DSHT_FINAL_PROFILE_ALREADY_STARTED'); }
  catch (failure) { if (failure.code !== 'ENOENT') throw failure; }
  const profile = join(root, 'home/profiles/tavern'), manifestPath = join(profile, 'package.json'), configPath = join(profile, 'cordis.yml');
  const beforeManifest = await readFile(manifestPath, 'utf8'), beforeConfig = await readFile(configPath, 'utf8');
  const manifest = JSON.parse(beforeManifest), originalManifest = structuredClone(manifest);
  assert.ok(Array.isArray(manifest.dsh?.profile?.bundles));
  const projected = projectFinalAgentEntries(entries, { originalName, moduleUrl });
  manifest.dsh.profile.bundles = [];
  const inverseManifest = structuredClone(manifest); inverseManifest.dsh.profile.bundles = originalManifest.dsh.profile.bundles;
  assert.deepEqual(inverseManifest, originalManifest);
  const afterManifest = JSON.stringify(manifest, null, 2) + '\n', afterConfig = dump(projected);
  assert.equal(typeof afterConfig, 'string');
  await writeFile(join(root, 'control/final-profile-manifest.before.json'), beforeManifest, { flag: 'wx' });
  await writeFile(join(root, 'control/final-profile-root.before.yml'), beforeConfig, { flag: 'wx' });
  await writeFile(manifestPath, afterManifest); await writeFile(configPath, afterConfig);
  const result = { instanceRoot: root, beforeManifest, beforeConfig, afterManifest, afterConfig, originalEntries: entries,
    projectedEntries: projected, originalName, moduleUrl, changedEntryNames: 1, secondFactoryInserted: false, canonicalWritten: false };
  await writeFile(join(root, 'control/FINAL-PROFILE-READY.json'), JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
  assert.equal(await readFile(manifestPath, 'utf8'), afterManifest); assert.equal(await readFile(configPath, 'utf8'), afterConfig);
  return result;
}
