import { isDeepStrictEqual as same } from 'node:util';
import { check, equalCheckpoint, fail, HASH, ID } from '../../../scripts/creator-project-store.mjs';

const validRevision = value => Number.isSafeInteger(value) && value >= 0;
const cardPath = value => typeof value === 'string' && /^cards\/[^/\\:\u0000-\u001f]+\.json$/u.test(value);
const isOpeningCard = raw => ['chara_card_v2', 'chara_card_v3'].includes(raw?.spec)
  && typeof raw.data?.first_mes === 'string'
  && typeof raw.data?.name === 'string' && raw.data.name !== '' && raw.data.name === raw.data.name.trim()
  && (!Object.hasOwn(raw, 'first_mes') || raw.first_mes === raw.data.first_mes);

export function confirmedNativeOpening(snapshot, selection, expected) {
  check(snapshot?.contract === 'creator-project-export@1' && equalCheckpoint(snapshot.checkpoint, selection)
    && selection.projectId === expected.projectId && snapshot.sourceId === expected.sourceId
    && snapshot.sourceArchiveDigest === expected.sourceArchiveDigest && snapshot.profileSha256 === expected.profileSha256
    && snapshot.confirmed?.version === selection.version,
  'DSH_AUTHOR_PROJECT_CHANGED', 'Confirmed snapshot is not from the bound card and profile');
  const changes = snapshot.confirmed.changes;
  const change = changes?.[0];
  check(Array.isArray(changes) && changes.length === 1 && change?.op === 'set-value' && change.fieldId === 'first_mes'
    && typeof change.value === 'string' && change.value !== expected.original.data.first_mes,
  'DSH_AUTHOR_SCOPE_INVALID', 'This application accepts one changed opening only');
  const projected = structuredClone(expected.original);
  projected.data.first_mes = change.value;
  check(same(snapshot.document, projected), 'DSH_AUTHOR_SCOPE_INVALID', 'Confirmed document differs outside its selected opening');
  if (Object.hasOwn(projected, 'first_mes')) projected.first_mes = change.value;
  return projected;
}

/** Trusted host constructor. No card id, raw document, revision, or author proposal comes from apply(). */
export function createDshOpeningApplier({ project, cards, binding, assertAuthorized = () => {} }) {
  check(typeof project?.exportConfirmed === 'function' && typeof project.getState === 'function' && ['cardRevision', 'readCardRaw', 'updateCardRaw']
    .every(key => typeof cards?.[key] === 'function') && typeof assertAuthorized === 'function',
  'DSH_AUTHOR_PORT_REQUIRED', 'Use the existing workbench and trusted DSH card port');
  const expected = structuredClone(binding);
  check(ID.test(expected?.projectId) && typeof expected?.sourceId === 'string' && expected.sourceId.length > 0
    && HASH.test(expected.sourceArchiveDigest) && HASH.test(expected.profileSha256)
    && cardPath(expected.sourceCard) && cardPath(expected.draftCard)
    && expected.sourceCard.toLowerCase() !== expected.draftCard.toLowerCase()
    && validRevision(expected.sourceRevision) && validRevision(expected.draftRevision)
    && isOpeningCard(expected.original), 'DSH_AUTHOR_BINDING_INVALID', 'Bind the exact source and distinct eligible native working copy');
  const mirror = Object.hasOwn(expected.original, 'first_mes');
  let phase = 'ready';

  async function assertUnchanged(card, revision) {
    const before = await cards.cardRevision({ card });
    const raw = await cards.readCardRaw({ card });
    const after = await cards.cardRevision({ card });
    check(before === revision && after === revision && same(raw, expected.original), 'DSH_AUTHOR_CARD_CHANGED',
      'Read the current native card and workbench revision before applying');
  }

  return async function apply(checkpoint) {
    check(phase === 'ready', 'DSH_AUTHOR_ALREADY_DISPATCHED', 'Check the previous application before another native write');
    const selection = structuredClone(checkpoint);
    check(selection?.projectId === expected.projectId, 'DSH_AUTHOR_PROJECT_CHANGED', 'Apply only the bound project');
    // Existing export validates exact checkpoint/current owner/confirmed snapshot, not the panel DTO.
    const projected = confirmedNativeOpening(await project.exportConfirmed({ expected: selection }), selection, expected);

    await assertUnchanged(expected.sourceCard, expected.sourceRevision);
    await assertUnchanged(expected.draftCard, expected.draftRevision);
    const state = project.getState();
    check(!['closed', 'closing', 'saving', 'commit_unknown', 'model_pending'].includes(state.status)
      && equalCheckpoint(selection, state.checkpoint), 'CHECKPOINT_STALE', 'The workbench changed during the native read');
    check(phase === 'ready', 'DSH_AUTHOR_ALREADY_DISPATCHED', 'Check the previous application before another native write');
    assertAuthorized();
    phase = 'dispatched';
    const operations = [{ op: 'set', path: '/data/first_mes', value: projected.data.first_mes }];
    if (mirror) operations.push({ op: 'set', path: '/first_mes', value: projected.first_mes });
    let saved;
    try {
      saved = await cards.updateCardRaw({ card: expected.draftCard, operations, expectedRevision: expected.draftRevision });
      const before = await cards.cardRevision({ card: expected.draftCard });
      const raw = await cards.readCardRaw({ card: expected.draftCard });
      const after = await cards.cardRevision({ card: expected.draftCard });
      check(saved?.changed === true && validRevision(saved.revision) && saved.revision > expected.draftRevision
        && before === saved.revision && after === saved.revision && same(raw, projected), 'DSH_AUTHOR_APP_READBACK_INVALID',
      'Native working copy did not return the exact confirmed opening');
    } catch (cause) {
      if (!saved && ['REVISION_CONFLICT', 'TAVERN_PLUGIN_REVISION_CONFLICT'].includes(cause?.code)) throw cause;
      fail('DSH_AUTHOR_APP_UNVERIFIED', 'The native write was sent but the working copy could not be verified', { cause });
    }
    return { applied: true, runtimeVerified: false, workId: expected.draftCard, revision: saved.revision };
  };
}
