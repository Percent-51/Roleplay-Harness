import { isDeepStrictEqual as same } from 'node:util';
import { check, equalCheckpoint, sha } from '../../../scripts/creator-project-store.mjs';
import { validateCreatorProfile } from '../../../scripts/creator-document-profile.mjs';
import { createDshNativeCardCopy } from './creator-native-card-copy.candidate.mjs';
import { confirmedNativeOpening } from './creator-apply-confirmed-opening.candidate.mjs';
import { createDshOpeningPublication } from './creator-confirmed-opening-publication.candidate.mjs';

const runtimeId = 'dsh-tavern';
const id = value => typeof value === 'string' && value.length > 0;
const freezeAppliedCopy = value => {
  if (value && typeof value === 'object') {
    for (const part of Object.values(value)) freezeAppliedCopy(part);
    Object.freeze(value);
  }
  return value;
};
const identity = bytes => ({ bytes: Buffer.byteLength(bytes), sha256: sha(bytes) });
// Part of the durable Creator source inventory: distinguishes real content
// changes between source and describe even if card revision/counts are equal.
// Pack media retain their native immutable references; do not rehash the packs.
const materialIdentity = material => sha(JSON.stringify({ manifest: material.manifest,
  files: [...material.files].map(([path, bytes]) => [path, Buffer.from(bytes).toString('base64')]),
  packs: material.packs, preset: material.preset, plugins: material.plugins,
  pluginFiles: [...material.pluginFiles].map(([path, bytes]) => [path, Buffer.from(bytes).toString('base64')]) }));

/** Only the host's mounted play state can open this authoring path. */
export function locateDshCurrentWork(request, active) {
  check(active?.runtimeId === runtimeId && request?.runtimeId === runtimeId &&
    id(active.workId) && id(active.sessionId) && request.workId === active.workId && request.sessionId === active.sessionId,
  'DSHT_CREATOR_PLAY_CHANGED', '当前 DSH 游玩已切换，请从实际打开的作品进入工坊');
  return Object.freeze({ runtimeId, workId: active.workId, sessionId: active.sessionId, intent: 'resume' });
}

/** `nativeSource` and UTF-8 text of its original artifact are observed in the same profile. */
export function dshCurrentWorkCreatorSource(nativeSource, originalText, { nativeArtifact } = {}) {
  const document = structuredClone(nativeSource?.raw);
  check(id(nativeSource?.nativeId) && id(nativeSource?.workId) && Number.isSafeInteger(nativeSource?.revision) && nativeSource.revision >= 0 &&
    ['chara_card_v2', 'chara_card_v3'].includes(document?.spec) && id(document.data?.name) &&
    typeof document.data.first_mes === 'string' && (nativeArtifact
      ? nativeArtifact.bytes instanceof Uint8Array && same(nativeArtifact.raw, document) && nativeArtifact.material?.workId === nativeSource.workId
      : typeof originalText === 'string' && same(JSON.parse(originalText), document)),
  'DSHT_CREATOR_SOURCE_CHANGED', 'DSH完整原件与当前版本不一致');
  const compatibility = nativeArtifact
    ? { supported: ['first_mes', 'native-material-preservation'], unsupported: ['material-editing'] }
    : { supported: ['first_mes'], unsupported: ['external-assets', 'plugins', 'stage'] };
  const { profile } = validateCreatorProfile({ contract: 'creator-document-profile@1', profileId: 'dsh-native-opening-v1',
    sourceFormat: document.spec, hostProfile: runtimeId, capabilities: compatibility,
    fields: [{ fieldId: 'first_mes', pointer: '/data/first_mes', type: 'string', operations: ['set-value'],
      consumer: { status: 'verified', evidence: 'DSH Tavern 原开场选择器' }, impact: '只影响本次独立副本的新开场' }],
  });
  const original = identity(nativeArtifact ? nativeArtifact.bytes : originalText), payload = identity(JSON.stringify(document));
  return { profile, source: { contract: 'creator-verified-source@1', sourceId: `dsh-native-${nativeSource.nativeId}`,
    document, original, payload, sourceArchiveDigest: sha(JSON.stringify({ original: original.sha256, payload: payload.sha256 })),
    inventory: nativeArtifact ? { spec: document.spec, originalFormat: nativeArtifact.kind,
      material: { identity: materialIdentity(nativeArtifact.material), files: nativeArtifact.material.files.size, characters: nativeArtifact.material.manifest.characters.length,
        packs: nativeArtifact.material.packs.map(({ record }) => ({ id: record.id, contentHash: record.contentHash })),
        plugins: nativeArtifact.material.manifest.plugins || [], startDefaults: nativeArtifact.material.manifest.startDefaults || null } }
      : { spec: document.spec }, compatibility } };
}

/** Binder for one authenticated project. `authorize` runs synchronously on
 * the trusted principal/workshop/generation at the actual writer boundary. */
export function createDshEditWorkPublication({ project, projectId, origin, nativeSource, originalText,
  services, cards, native, authorize, withProfileReservation, reserveApply, nativeArtifact, onAppliedCopy } = {}) {
  check(typeof project?.getState === 'function' && typeof project?.exportConfirmed === 'function' &&
    [authorize, withProfileReservation, reserveApply].every(port => typeof port === 'function') &&
    typeof native?.exportDshCard === 'function' && ['cardRevision', 'readCardRaw', 'updateCardRaw'].every(name => typeof cards?.[name] === 'function') &&
    (onAppliedCopy === undefined || typeof onAppliedCopy === 'function'),
  'DSHT_CREATOR_CALLER_BINDING', '本次工坊必须持有同代项目、原卡编辑及 profile 保留端口');
  const returnTarget = locateDshCurrentWork(origin, origin);
  const originalRow = structuredClone(nativeSource);
  check(returnTarget.workId === originalRow?.workId, 'DSHT_CREATOR_SOURCE_CHANGED', '游玩作品与绑定的工坊原卡不同');
  const { source, profile } = dshCurrentWorkCreatorSource(originalRow, originalText, { nativeArtifact });
  const binding = { projectId, sourceId: source.sourceId, sourceArchiveDigest: source.sourceArchiveDigest,
    profileSha256: validateCreatorProfile(profile).sha256, original: source.document };
  let copyCheck, publication, appliedCheckpoint, inflight = false;

  function assertCurrent(operation, checkpoint) {
    check(authorize({ operation, checkpoint: structuredClone(checkpoint), origin: returnTarget }) === true,
      'DSHT_CREATOR_FORBIDDEN', '当前作者项目或原生 profile 授权已失效');
    const state = project.getState();
    check(!['closed', 'closing', 'saving', 'commit_unknown', 'model_pending', 'proposal_ready'].includes(state.status) &&
      equalCheckpoint(checkpoint, state.checkpoint), 'CHECKPOINT_STALE', '作者项目已更新，请核对当前确认');
  }
  function capture(checkpoint) {
    const cp = structuredClone(checkpoint);
    equalCheckpoint(cp, cp);
    check(cp.projectId === projectId, 'DSHT_CREATOR_CALLER_BINDING', '确认不是本次工坊项目');
    return cp;
  }
  const copy = createDshNativeCardCopy({ ...services, source: originalRow, withProfileReservation,
    async beforeDispatch() {
      if (nativeArtifact) {
        services.materialCopy.assertRetained(nativeArtifact.material, await services.materialCopy.readSnapshot(originalRow.workId));
        assertCurrent('apply', copyCheck);
      }
      return reserveApply(copyCheck);
    },
    assertCurrent() { assertCurrent(appliedCheckpoint ? 'read' : 'apply', copyCheck); } });

  async function apply(checkpoint) {
    const cp = capture(checkpoint);
    check(!inflight && !copyCheck, 'DSHT_CREATOR_EDIT_DISPATCHED', '已有试作副本申请，先核回执，不重复复制');
    inflight = true;
    try {
      assertCurrent('apply', cp);
      confirmedNativeOpening(await project.exportConfirmed({ expected: cp }), cp, binding);
      assertCurrent('apply', cp);
      copyCheck = cp;
      const pair = await copy.createCopy();
      return await withProfileReservation(async () => {
        assertCurrent('apply', cp);
        publication = createDshOpeningPublication({ project, cards, native,
          readWork: copy.readWork, authorize: input => authorize({ ...input, origin: returnTarget }),
          binding: { ...binding, sourceCard: pair.source.workId, sourceNativeId: pair.source.nativeId, sourceRevision: pair.source.revision,
            draftCard: pair.draft.workId, draftNativeId: pair.draft.nativeId, draftRevision: pair.draft.revision } });
        const result = await publication.apply(cp);
        assertCurrent('apply', cp);
        if (onAppliedCopy) {
          // Trusted constructor hook only, after native write/readback and before
          // this profile reservation releases. Failure never permits re-copy.
          const work = await copy.readWork(result.workId);
          await onAppliedCopy(freezeAppliedCopy({ checkpoint: structuredClone(cp), returnTarget: structuredClone(returnTarget),
            source: structuredClone(pair.source), work, result: structuredClone(result),
            sourceBinding: { sourceId: source.sourceId, sourceArchiveDigest: source.sourceArchiveDigest,
              profileSha256: binding.profileSha256 }, profile: structuredClone(profile),
            materialInventory: structuredClone(source.inventory.material ?? null) }));
          assertCurrent('apply', cp);
        }
        return result;
      }).then(result => { appliedCheckpoint = cp; return result; });
    } finally { inflight = false; }
  }
  async function consume(operation, checkpoint, handoff) {
    const cp = capture(checkpoint);
    check(typeof handoff === 'function', 'DSHT_CREATOR_CALLER_BINDING', '原生下载或导航需要可信接收者');
    check(appliedCheckpoint && equalCheckpoint(cp, appliedCheckpoint), 'DSHT_CREATOR_EDIT_NOT_APPLIED', '此确认没有已应用的同一试作副本');
    return withProfileReservation(async () => {
      assertCurrent(operation, cp);
      const result = await publication[operation](cp);
      assertCurrent(operation, cp);
      return handoff(result);
    });
  }
  return Object.freeze({ returnTarget, apply,
    download: (checkpoint, deliver) => consume('download', checkpoint, deliver),
    preview: (checkpoint, open) => consume('preview', checkpoint, open),
  });
}
