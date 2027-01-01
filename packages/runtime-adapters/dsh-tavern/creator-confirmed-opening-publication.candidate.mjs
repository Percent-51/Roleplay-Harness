import { isDeepStrictEqual as same } from 'node:util';
import { check, equalCheckpoint } from '../../../scripts/creator-project-store.mjs';
import { createDshConfirmedCardExport } from './creator-confirmed-card-export.candidate.mjs';
import { confirmedNativeOpening, createDshOpeningApplier } from './creator-apply-confirmed-opening.candidate.mjs';

/** One host-owned working copy. The caller keeps its native reservation and
 * account/profile authority live during every operation, including handoff. */
export function createDshOpeningPublication({ project, cards, native, readWork, binding, authorize } = {}) {
  const fixed = structuredClone(binding);
  check(typeof readWork === 'function' && typeof authorize === 'function' && typeof native?.exportDshCard === 'function'
    && typeof fixed?.sourceNativeId === 'string' && fixed.sourceNativeId !== ''
    && typeof fixed?.draftNativeId === 'string' && fixed.draftNativeId !== '' && fixed.sourceNativeId !== fixed.draftNativeId,
  'DSH_AUTHOR_PUBLICATION_BINDING', 'Expected the same trusted native profile and distinct source and copy identities');

  let phase = 'ready';
  let selection, publication;

  function assertCurrent(operation, expected) {
    const state = project.getState();
    check(!['closed', 'closing', 'saving', 'commit_unknown', 'model_pending'].includes(state.status)
      && equalCheckpoint(state.checkpoint, expected), 'CHECKPOINT_STALE', 'The confirmed workbench has changed');
    check(authorize({ operation, checkpoint: structuredClone(expected) }) === true,
      'DSH_AUTHOR_PUBLICATION_FORBIDDEN', 'The project or native instance no longer authorizes this action');
  }

  function assertNativeRow(row, { workId, nativeId, revision }) {
    check(row?.workId === workId && row.nativeId === nativeId && row.revision === revision && same(row.raw, fixed.original),
      'DSH_AUTHOR_PUBLICATION_CARD_CHANGED', 'The bound card or its original revision has changed');
  }

  const applyOpening = createDshOpeningApplier({ project, cards, binding: fixed, assertAuthorized() {
    assertCurrent('apply', selection);
    phase = 'dispatched';
  } });

  async function apply(checkpoint) {
    const selected = structuredClone(checkpoint);
    equalCheckpoint(selected, selected);
    check(selected.projectId === fixed.projectId, 'DSH_AUTHOR_PROJECT_CHANGED', 'Apply only the bound project');
    check(phase === 'ready', 'DSH_AUTHOR_ALREADY_DISPATCHED', 'Check the prior native application before issuing another');
    phase = 'checking';
    selection = selected;
    try {
      assertCurrent('apply', selected);
      const snapshot = await project.exportConfirmed({ expected: selected });
      const raw = confirmedNativeOpening(snapshot, selected, fixed);
      const source = { workId: fixed.sourceCard, nativeId: fixed.sourceNativeId, revision: fixed.sourceRevision };
      const draft = { workId: fixed.draftCard, nativeId: fixed.draftNativeId, revision: fixed.draftRevision };
      for (const row of [source, draft]) assertNativeRow(await readWork(row.workId), row);

      const result = await applyOpening(selected);
      publication = { source, draft: { ...draft, raw, revision: result.revision } };
      phase = 'applied';
      assertCurrent('apply', selected);
      return result;
    } catch (error) {
      if (phase === 'checking') { phase = 'ready'; selection = undefined; }
      throw error;
    }
  }

  function prepare(operation, checkpoint) {
    const selected = structuredClone(checkpoint);
    equalCheckpoint(selected, selected);
    check(phase === 'applied' && equalCheckpoint(selected, selection), 'DSH_AUTHOR_PUBLICATION_NOT_APPLIED',
      'Apply this exact confirmed checkpoint before exporting or opening its copy');
    assertCurrent(operation, selected);
    return createDshConfirmedCardExport({ binding: publication, native, readWork,
      assertCurrent: () => assertCurrent(operation, selected) });
  }

  return Object.freeze({ apply,
    download: async checkpoint => prepare('download', checkpoint).exportConfirmedCopy(),
    preview: async checkpoint => prepare('preview', checkpoint).resolvePreview() });
}
