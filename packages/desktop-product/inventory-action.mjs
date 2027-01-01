import { randomUUID } from 'node:crypto';
import { previewInventoryTransaction } from '../compatibility/inventory-transaction.mjs';
import { mergeStVariables } from '../compatibility/st-shell-semantics.mjs';
import { hostError } from './batch1-02-host-support.mjs';

const stale = () => hostError('PLAY_ACTION_STALE', '物品、授权或存档已变化，请重新打开物品核对');
export const inventoryActions = ['original-ui:preview-inventory', 'original-ui:apply-inventory', 'original-ui:cancel-inventory'];

// The owner lives only as long as the opened ST row or the AT session controls.
export function inventoryAction({ owner, input, template, grantVersion, card, session, latest, branchId, writable }) {
  const { actionId, payload } = input, preview = actionId === 'original-ui:preview-inventory';
  const offer = owner.inventoryOffer;
  if (!preview && (!offer || payload.proposalId !== offer.id ||
      Object.keys(payload).some(key => !['proposalId', 'expectedRevision'].includes(key)))) throw stale();
  delete owner.inventoryOffer;
  if (actionId === 'original-ui:cancel-inventory') return { inventoryCancelled: offer.id };
  const source = preview ? payload : offer;
  if (!template || template.placement !== 'bottom' || template.id !== source.templateId || !card ||
      source.cardRevision !== card.cardRevision || payload.expectedRevision !== session.revision ||
      source.expectedRevision !== session.revision || grantVersion === undefined ||
      !preview && (source.grantVersion !== grantVersion || source.branchId !== branchId)) throw stale();
  if (!latest || latest.role !== 'assistant' || latest.messageId === 'opening') {
    if (preview) return {};
    throw stale();
  }
  if (latest.messageId !== source.messageId) throw stale();
  const parsed = previewInventoryTransaction(source.draft, session.state);
  if (!parsed || !Object.keys(parsed.patch).every(writable)) {
    if (preview) return {};
    throw stale();
  }
  if (!preview) return { stat_data: mergeStVariables(session.state, parsed.patch) };
  const { title, changes } = parsed, id = randomUUID();
  owner.inventoryOffer = { id, grantVersion, branchId, expectedRevision: session.revision, messageId: latest.messageId,
    templateId: template.id, cardRevision: card.cardRevision, draft: payload.draft };
  return { inventoryProposal: { id, title, changes } };
}
