import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { openingTransaction } from '../compatibility/opening-transaction.mjs';
import { hostError } from './batch1-02-host-support.mjs';

const stale = () => hostError('PLAY_ACTION_STALE', '开局、表单或授权已变化，请重新核对建档结果');

export function canReviewStOpening(snapshot, compiled) {
  const first = snapshot.messages[0];
  return snapshot.messages.length === 1 && first.id === 'opening' && first.role === 'assistant' &&
    !first.revisions?.length && (first.swipe_id ?? 0) === 0 && !compiled.authorState &&
    isDeepStrictEqual(snapshot.state, compiled.initialState) && isDeepStrictEqual(snapshot.state, first.data?.stat_data);
}

// The host owns one in-memory offer per open save. Only its ID crosses back on adoption.
export async function handleStOpening({ row, snapshot, input, cardIdentityFor, openingGrantVersion }) {
  const preview = input.actionId === 'st-preview-opening';
  const { session, cardIdentity, openingOffer } = row;
  const payload = input.payload ?? {};
  const opening = snapshot.messages[0];
  if (preview) row.openingOffer = undefined;
  if (payload.expectedRevision !== snapshot.revision || !canReviewStOpening(snapshot, session.compiled) ||
      !cardIdentity || !session.compiled.authorScripts?.enabled || !session.compiled.cardUi.iframe) throw stale();
  if (!preview && (!openingOffer || payload.proposalId !== openingOffer.id || snapshot.revision !== openingOffer.revision ||
      Object.keys(payload).some(key => !['proposalId', 'expectedRevision'].includes(key)))) throw stale();

  const source = preview ? payload : openingOffer;
  const { displayRevision } = session.readDefinitionApplication();
  if (source.cardRevision !== cardIdentity.cardRevision || source.displayRevision !== displayRevision ||
      !isDeepStrictEqual(cardIdentity, await cardIdentityFor({ workId: row.scope.workId }))) throw stale();
  const { authorPanel } = await session.displayMessageAsync(opening);
  if (!authorPanel?.workshopOpening || authorPanel.sourceEntryId !== source.sourceEntryId ||
      session.readPublicSnapshot().revision !== snapshot.revision) throw stale();
  const grantVersion = openingGrantVersion?.(cardIdentity);
  if (preview) {
    if (typeof payload.draft !== 'string') throw stale();
    if (grantVersion === undefined) return {};
    const proposal = openingTransaction(snapshot.state, payload.draft, root => Object.hasOwn(snapshot.state, root));
    if (!proposal) return {};
    const id = randomUUID();
    row.openingOffer = { id, grantVersion, revision: snapshot.revision, displayRevision, cardRevision: cardIdentity.cardRevision,
      sourceEntryId: authorPanel.sourceEntryId, candidate: proposal.candidate };
    return { openingProposal: { id, ...proposal.preview } };
  }
  if (grantVersion !== openingOffer.grantVersion) throw stale();
  row.openingOffer = undefined;
  await session.writeCardVariables({ ...opening.data, stat_data: openingOffer.candidate }, { type: 'message', message_id: 0 }, 'replace');
  return { adoptedOpening: openingOffer.id };
}
