import { createPublicationGuard } from '../publication-guard/index.mjs';
import { carriedLedgerRules, carriedLedgerValues, livingPublicationConflicts } from './carried-publication-ledger.mjs';

const ledgerValues = state => ({ ...(state?.workProgram?.state?.inventory ?? {}),
  balanceCents: state?.resources?.balanceCents,
  wallet: state?.workProgram?.state?.wallet, ...(state?.deterministic?.gauges ?? {}) });

/** Node宿主注入实际记录/账本；不改变任何contextSlimming包或记忆去重。 */
export function guardLivingText({ work, state, before = state, input, text, actorId, surfaceId = 'narrative' }) {
  const resourceRules = work.publicationGuard?.checks?.includes('consistency') ? [] : carriedLedgerRules(work, state);
  if (!work.publicationGuard && !resourceRules.length) return { text, audit: [] };
  try {
    const reader = actorId ?? work.play.playerEntityId;
    const visible = row => actorId ? row.knownBy?.includes(reader) || state.acquisitions?.some(item => item.actorId === reader && item.sourceId === row.id)
      : row.readerVisible === true;
    const records = state.records ?? [];
    const receipts = state.resources?.receipts ?? state.workProgram?.state?.receipts;
    const valueSources = {}, currentValueSources = {};
    const previousIds = new Set((before.records ?? []).map(row => row.id));
    const currentIds = new Set(records.filter(row => visible(row) && !previousIds.has(row.id)).map(row => row.id));
    if (Array.isArray(receipts)) for (const receipt of receipts) {
      const offer = work.resourcePurchases?.offers?.find(row => row.id === receipt.offerId);
      if (offer && receipt.sourceId) (valueSources[`carried:${offer.itemId}`] ??= []).push(receipt.sourceId);
      if (receipt.sourceId && currentIds.has(receipt.sourceId)) {
        (currentValueSources.balanceCents ??= []).push(receipt.sourceId);
        if (offer) (currentValueSources[`carried:${offer.itemId}`] ??= []).push(receipt.sourceId);
      }
    }
    for (const acquisition of state.resources?.acquisitions ?? []) {
      if (!acquisition.itemId || !acquisition.sourceId) continue;
      const key = `carried:${acquisition.itemId}`;
      (valueSources[key] ??= []).push(acquisition.sourceId);
      if (currentIds.has(acquisition.sourceId)) (currentValueSources[key] ??= []).push(acquisition.sourceId);
    }
    const declaration = work.publicationGuard ?? { version: 1, checks: [], rules: [] };
    const pack = resourceRules.length ? { ...work, publicationGuard: { ...declaration,
      checks: [...new Set([...(declaration.checks ?? []), 'ledger'])],
      rules: [...(declaration.rules ?? []), ...resourceRules] } } : work;
    const guard = createPublicationGuard({ pack, runtimeId: 'living-world', detectors: livingPublicationConflicts });
    const checked = guard.run({ draft: { surfaces: [{ id: surfaceId, actorId: reader, text }] }, authority: {
      actorId: reader, playerId: work.play.playerEntityId, input: input?.text ?? '',
      visibleMessages: records.filter(visible), hiddenMessages: records.filter(row => !visible(row)),
      visibleMemories: records.filter(row => visible(row) && row.kind === 'told'),
      consistencySources: (before.records ?? []).filter(visible),
      ledger: { before: { ...ledgerValues(before), ...carriedLedgerValues(work, before) },
        after: { ...ledgerValues(state), ...carriedLedgerValues(work, state) },
        ...(work.resourcePurchases ? { opening: { balanceCents: work.resourcePurchases.openingBalanceCents } } : {}),
        valueSources, currentValueSources, receipts,
        receipt: state.workProgram?.state?.receipts ?? state.resources?.acquisitions ?? state.resources?.receipts ?? null },
    } });
    return { text: checked.draft.surfaces[0].text, audit: checked.audit };
  } catch (error) {
    return { text, audit: [{ type: 'publication_guard.failed_open', stage: 'living_projection', message: error.message }] };
  }
}

export function guardLivingNarrative({ work, state, before, input, text }) {
  // 原稿空与压制结果空分层：全压回原稿只属于共享guard。
  if (typeof text === 'string' && !text.trim()) return {
    text: '系统：本轮未生成正文。',
    audit: [{ type: 'publication_guard.empty_draft_placeholder', surfaceId: 'narrative',
      originalText: text, finalText: '系统：本轮未生成正文。' }],
  };
  return guardLivingText({ work, state, before, input, text });
}
