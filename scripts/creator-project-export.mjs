import { randomUUID } from 'node:crypto';
import { check, checkpoint, copy, createProjectStoreCore, CreatorSessionError, equalCheckpoint, ID } from './creator-project-store.mjs';
import { createDocumentDomain } from './creator-document-profile.mjs';

export function exportConfirmedStoreSnapshot({ store, expected }) {
  check(expected !== undefined && expected !== null, 'CHECKPOINT_REQUIRED', 'export requires an explicit checkpoint');
  equalCheckpoint(expected, expected);
  const selected = copy(expected);
  store.assertCurrent();
  const state = store.state();
  check(equalCheckpoint(selected, checkpoint(state)), 'CHECKPOINT_STALE', 'export checkpoint differs from selected project head');
  const confirmed = state.confirmed.findLast(item => item.version === state.version &&
    item.candidate.dir === state.candidate.dir && item.candidate.bytes === state.candidate.bytes &&
    item.candidate.sha256 === state.candidate.sha256);
  check(state.version >= 1 && confirmed !== undefined, 'PROJECT_UNCONFIRMED', 'export requires a confirmed current candidate');
  const snapshot = copy({
    contract: 'creator-project-export@1', checkpoint: checkpoint(state),
    sourceId: state.sourceId, sourceArchiveDigest: state.sourceArchiveDigest,
    sourceManifestDigest: state.sourceManifestDigest, profileSha256: state.profileSha256,
    candidate: { bytes: state.candidate.bytes, sha256: state.candidate.sha256 },
    document: state.document, compatibility: state.compatibility,
    confirmed: { binding: confirmed.binding, version: confirmed.version, changes: confirmed.changes, authorInput: confirmed.authorInput },
    approved: false, runnable: false
  });
  store.assertCurrent();
  check(equalCheckpoint(selected, checkpoint(store.state())), 'CHECKPOINT_STALE', 'export checkpoint differs from selected project head');
  return snapshot;
}

export function exportConfirmedCreatorProject({ dataRoot, expected, profile, io, idFactory = randomUUID }) {
  check(expected !== undefined && expected !== null, 'CHECKPOINT_REQUIRED', 'export requires an explicit checkpoint');
  equalCheckpoint(expected, expected);
  const selected = copy(expected);
  check(typeof idFactory === 'function', 'DEPENDENCY_INVALID', 'invalid export dependency');
  const sessionId = idFactory();
  check(typeof sessionId === 'string' && ID.test(sessionId), 'SESSION_INVALID', 'idFactory must produce a UUID sessionId');
  const domain = createDocumentDomain({ profile, idFactory });
  const store = createProjectStoreCore({ dataRoot, mode: 'open', expected: selected, sessionId, io, domain });
  let failed = false;
  let primaryError;
  let snapshot;
  try {
    snapshot = exportConfirmedStoreSnapshot({ store, expected: selected });
  } catch (error) {
    failed = true;
    primaryError = error;
  }
  try { store.release(); }
  catch (cleanupError) {
    if (failed) throw new CreatorSessionError('PROJECT_EXPORT_CLEANUP_FAILED',
      'project export failed and owner cleanup did not complete',
      { cause: primaryError, primaryError, cleanupError, ownerReleaseStatus: 'unknown' });
    throw new CreatorSessionError('PROJECT_EXPORT_RELEASE_FAILED',
      'project export owner release did not complete',
      { cause: cleanupError, cleanupError, ownerReleaseStatus: 'unknown' });
  }
  if (failed) throw primaryError;
  return snapshot;
}
