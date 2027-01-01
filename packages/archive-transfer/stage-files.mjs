import { existsSync, lstatSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { stFileIdentity } from '../desktop-product/rph-0.2-card-working-copy.mjs';
import { checkStageFiles, fileHash, json, pathAt, requireThat, write } from './bundle.mjs';

const shelf = 'native/sillytavern/characters';

// Older imports published the PNG by hard link and retained its staging name. This
// read-only exception requires BOTH names inside their exact roots and no third link.
function aliasStat(png, dir) {
  const card = lstatSync(png, { bigint: true, throwIfNoEntry: false });
  const alias = lstatSync(join(dir, 'original.png'), { bigint: true });
  requireThat(card?.isFile() && alias.isFile() && card.nlink === 2n && alias.nlink === 2n &&
    card.ino !== 0n && alias.dev === card.dev && alias.ino === card.ino, 'PATH');
  return card;
}

// Adding the second name can change ctime after the first save. Accept only
// that difference, with the original PNG receipt and both local names proven.
export function legacyStageSource(root, workId, sessions, digest) {
  const stage = /^stage-([a-f0-9-]{36})\.png$/.exec(workId);
  if (!stage || !sessions.length) return;
  const { workspaceId } = sessions[0].scope;
  requireThat(typeof workspaceId === 'string' && workspaceId.trim(), 'WORK');
  const workspace = Buffer.from(workspaceId).toString('hex');
  const dir = pathAt(root, 'rph-0.2/stage-packs/' + workspace + '/' + stage[1]);
  if (!existsSync(join(dir, 'original.png'))) return;
  const png = join(pathAt(root, shelf), workId);
  const card = aliasStat(png, dir);
  const published = pathAt(root, 'rph-0.2/workshop/cards/' + workId + '/working-copy.json');
  const stored = lstatSync(published, { bigint: true, throwIfNoEntry: false });
  const native = stFileIdentity(card);
  const current = JSON.stringify({ native, retained: null, published: stored ? stFileIdentity(stored) : null });
  const origins = sessions.map(s => s.nativeSave.records[0].chat_metadata.rph_st_card_sync).filter(b => b?.origin);
  const origin = origins[0]?.origin ?? current;
  if (origin !== current) {
    const prior = JSON.parse(origin), stem = native.slice(0, native.lastIndexOf(':') + 1);
    requireThat(!stored && typeof prior?.native === 'string' && prior.native.startsWith(stem) &&
      /^\d+$/.test(prior.native.slice(stem.length)) && origin === JSON.stringify({ native: prior.native, retained: null, published: null }), 'WORK');
    const source = 'png-' + (digest ?? fileHash(png));
    requireThat(origins.every(b => b.origin === origin && b.bookSource === source), 'WORK');
  }
  return { current, origin };
}

export function readStageInstallation(root, prefix, workId) {
  requireThat(/^stage-[a-f0-9-]{36}\.png$/.test(workId) && prefix.endsWith('/' + workId.slice(6, -4)), 'WORK');
  const manifestPath = pathAt(root, prefix + '/stage.json');
  requireThat(existsSync(manifestPath), 'WORK');
  const manifest = json(manifestPath);
  const dir = pathAt(root, prefix);
  const names = readdirSync(dir), files = new Map();
  const legacy = names.includes('original.png');
  let png;
  if (legacy) {
    png = join(pathAt(root, shelf), workId);
    aliasStat(png, dir);
  } else png = pathAt(root, shelf + '/' + workId);
  for (const name of names) {
    if (name === 'stage.json' || name === 'original.png') continue;
    const path = pathAt(root, prefix + '/' + name), stat = lstatSync(path);
    requireThat(/^[0-9]+$/.test(name) && stat.isFile(), 'WORK');
    files.set(name, { bytes: stat.size, sha256: fileHash(path) });
  }
  if (legacy && Array.isArray(manifest.files)) {
    for (const [i, row] of manifest.files.entries()) row.sha256 ??= files.get(String(i))?.sha256;
  }
  checkStageFiles(manifest, workId, files);
  return { manifest, png };
}

// Only the backup copy is normalized. Never unlink a user's card or edit a live index.
export function legacyStageParts(root, dir, names) {
  const overrides = new Map();
  for (const name of names) {
    const match = /^(rph-0\.2\/stage-packs\/[a-f0-9]+\/([a-f0-9-]{36}))\/original\.png$/.exec(name);
    if (!match) continue;
    const [, prefix, id] = match, workId = 'stage-' + id + '.png';
    const { png, manifest } = readStageInstallation(root, prefix, workId);
    const copy = join(dir, 'stage-' + id + '.json');
    write(copy, manifest);
    overrides.set(name, null);
    overrides.set(prefix + '/stage.json', copy);
    overrides.set(shelf + '/' + workId, png);
  }
  return overrides;
}
