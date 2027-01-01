// SPDX-License-Identifier: AGPL-3.0
import { cp, mkdtempDisposable, readFile, writeFile, lstat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { apocalypseAnchors } from '../team-engine/apocalypse-anchors.mjs';
import { materializeAnchor, restoreAnchor } from '../team-engine/multi-anchor.mjs';
import { compileLwWork, loadLwWorkPackage } from './schema.mjs';
import { dossierStage } from './apocalypse-anchor-stage.mjs';
export { materializeWorkAnchor } from './anchor-declaration.mjs';
import { materializeWorkAnchor, requireAnchorDeclaration as check } from './anchor-declaration.mjs';
import { describeStage } from './stage-session.mjs';
import { mediaCatalog } from './media-lease-range.mjs';
import { packRphPackage } from './rph-package-container.mjs';

function readPackage(directory, profile) {
  const workJsonPath = join(directory, 'work.json');
  const { raw } = loadLwWorkPackage(workJsonPath);
  const { manifest, ui } = compileLwWork(workJsonPath);
  if (!raw.anchorPlan) return null;
  const stage = describeStage(workJsonPath, ui, profile);
  const media = mediaCatalog(stage?.assets ?? []);
  for (const key of raw.anchorPlan.imageIds ?? []) {
    const asset = media.get(key);
    check(asset?.visibility === 'public' && asset.type.startsWith('image/'), `imageIds.${key}`);
  }
  const pkg = { workJsonPath, uiRootDir: join(directory, 'ui'), workId: manifest.id, version: manifest.version, stage };
  return { raw, pkg };
}

export function validateAnchorPackage(directory) {
  readPackage(directory);
}

// The source is fixed by the distribution, never a path from the imported work.
export async function exportDossierAnchors({ output, cover }) {
  const original = fileURLToPath(new URL('../works/packages/apocalypse/', import.meta.url));
  await using tmp = await mkdtempDisposable(join(tmpdir(), 'lw-dossier-'));
  const sourceDir = join(tmp.path, 'work');
  await cp(original, sourceDir, { recursive: true });
  const file = join(sourceDir, 'work.json');
  const raw = JSON.parse(await readFile(file, 'utf8'));
  check(raw.manifest.id === apocalypseAnchors.workId && raw.manifest.version === apocalypseAnchors.version &&
    raw.anchorPlan === undefined, '内置底本版本');
  raw.anchorPlan = { format: 'lw-anchors/v1', anchors: apocalypseAnchors.anchors, imageIds: dossierStage.imageIds };
  await writeFile(file, JSON.stringify(raw, null, 2) + '\n');
  readPackage(sourceDir, dossierStage);
  const info = await packRphPackage({ sourceDir, output, cover });
  return { ...info, approval: { packageRevision: info.packageRevision, profile: 'dossier-4', imageIds: [...dossierStage.imageIds] } };
}

export async function bindInstalledAnchors({ directory, packageRevision, approval }) {
  check((await lstat(directory)).isDirectory() && typeof packageRevision === 'string' && /^[a-f0-9]{64}$/.test(packageRevision), '安装目录或修订');
  const entry = join(directory, 'work.json');
  check((await lstat(entry)).isFile(), '作品入口');
  if (loadLwWorkPackage(entry).raw.anchorPlan === undefined) {
    check(!approval, '发行声明缺失');
    return null;
  }
  // Rebuild the canonical payload once on binding. Directory names and package metadata are not proof of approval.
  if (approval) {
    check(approval.packageRevision === packageRevision && Array.isArray(approval.imageIds) &&
      (approval.profile === undefined || approval.profile === 'dossier-4'), '宿主授权修订');
  }
  await using tmp = await mkdtempDisposable(join(tmpdir(), 'lw-approval-'));
  const verified = await packRphPackage({ sourceDir: directory, output: join(tmp.path, 'check.rphpack') });
  check(verified.packageRevision === packageRevision, '安装内容与修订不符');
  const dossier = approval?.profile === 'dossier-4';
  const loaded = readPackage(directory, dossier ? dossierStage : undefined);
  check(loaded, '发行声明缺失');
  const { raw, pkg } = loaded;
  const { anchors, imageIds = [] } = raw.anchorPlan;
  delete raw.anchorPlan;
  const plan = { workId: pkg.workId, version: pkg.version, anchors };
  if (dossier) {
    check(isDeepStrictEqual(plan, apocalypseAnchors), '发行选择表');
    pkg.legacyCollectionRevision = `local:${pkg.version}`;
  }
  pkg.packageRevision = packageRevision;
  function materialize({ anchorId, actorId = null }) {
    const work = materializeWorkAnchor(raw, plan, { anchorId, actorId });
    // The store compares the serialized base, including this host-only provenance. Neither raw nor anchor changes.
    const value = JSON.stringify({ ...JSON.parse(work.anchorBase), packageRevision });
    return Object.freeze(Object.defineProperty({ ...work }, 'anchorBase', { value }));
  }
  function matches(work) {
    const { anchorId, player } = work.anchor;
    const actorId = player.id === 'player' ? null : player.id;
    const saved = JSON.parse(work.anchorBase);
    if (saved.packageRevision === undefined && dossier)
      return materializeAnchor(raw, plan, { anchorId, actorId }).anchorBase === work.anchorBase;
    return materialize({ anchorId, actorId }).anchorBase === work.anchorBase;
  }
  const profile = pkg.stage?.anchorStage;
  if (profile) {
    profile.imageIds = imageIds.filter(key => approval?.imageIds.includes(key) && (!dossier || dossierStage.imageIds.includes(key)));
    profile.matchesBase = matches;
  }
  const names = new Map(raw.characters.fixed.map(actor => [actor.id, actor.name]));
  return Object.freeze({ pkg, materialize,
    listAnchors: () => anchors.map(({ id, historyId, label, openingId, openingMinuteOfDay, external, seats = [] }) => ({
      anchorId: id, historyId, label, openingId, openingMinuteOfDay,
      roles: [{ actorId: null, name: external.name }, ...seats.map(({ id }) => ({ actorId: id, name: names.get(id) }))],
    })),
    restore(filename) {
      const work = restoreAnchor(filename);
      check(matches(work), '存档底本与发行修订不符');
      return work;
    },
  });
}
