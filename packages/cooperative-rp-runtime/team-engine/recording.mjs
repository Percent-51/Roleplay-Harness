// Select from committed foreground evidence, not player keywords or the number of turns since a recap.
export function chooseRecordingMode(trace, arbiter, actors) {
  const need = trace.hostResult?.recordingNeed;
  const world = need === 'world' || arbiter?.recordingNeed === 'world'
    || actors.some(a => a.recordingNeed === 'world' || a.proposedEvents?.length);
  if (trace.hostResult?.triggerOffscreen || trace.autoEvents?.length || trace.scheduleGoals?.length || trace.offscreenSlots
      || world || trace.deliveredSigns?.length || arbiter?.worldEvents?.length || arbiter?.worldNotices?.length
      || arbiter?.roamingIntroductions?.length || arbiter?.conflictActorIds?.length
      || trace.revealedToNarrator?.some(r => r.via) || actors.some(a => a.sharedEntryIds?.length)) return 'full';
  if (trace.hostResult?.newEncounter || arbiter?.newEncounter || arbiter?.playerCorrection || arbiter?.revealEntryIds?.length || arbiter?.recordingNeed === 'change'
      || actors.some(a => a.recordingNeed === 'change' || a.independentReply?.stance === 'agree')) return 'light';
  // 主持在行动前预判，不能覆盖人物和裁决确认的新事实；已知硬效果无需再总结一次。
  const ordinary = need === 'none' || (need === undefined && arbiter?.recordingNeed === 'none'
    && actors.every(a => a.recordingNeed === 'none'));
  if (ordinary && !actors.some(a => a.recordingNeed !== 'none' && (a.stance === 'agree'
      || a.perceptions?.some(p => p.needsCooperation)))) return 'local';
  if (trace.tier === 'fast' && !actors.length && !arbiter && need === undefined && !trace.hostResult?.searchQueries?.length
      && !trace.revealedToNarrator?.length && !trace.hostResult?.selectedSettingIds?.length) return 'local';
  return trace.tier === 'deep' || trace.advanceMinutes >= 30 || trace.explorationCandidateIds?.length ? 'full' : 'light';
}

// No actor monologues or new lore search. Keep only the latest player note for corrections, the complete delivered text,
// original observations, obligations and current values of fields the chronicler is allowed to change.
export function lightRecordingPacket(packet) {
  const { turnNumber, time, sceneSummary, playerInput, deliveredNarrative, arbiterResult, ledgerReceipt,
    activeCommitments, commitmentSources, cooperationEvidence, disclosures, referencedEntries, pendingRumors,
    fixedActorGrowthRules, presentActorAttitudes, presentRoamingActors, clocks, aiStateCurrent, deltaRules } = packet;
  const actorResponses = packet.actorResponses.map(({ innerThought, proposedEvents, ...visible }) => visible);
  const receiptKeys = new Set([...(ledgerReceipt?.changes ?? []), ...(ledgerReceipt?.rejected ?? [])].map(c => c.key));
  const fields = Object.fromEntries(Object.entries(ledgerReceipt?.fields ?? {}).filter(([key]) => receiptKeys.has(key)));
  return { turnNumber, time, sceneSummary, locationId: packet.locationId, present: packet.present,
    playerInput, deliveredNarrative, arbiterResult, actorResponses,
    previousPlayerNote: packet.previousPlayerNote,
    ledgerReceipt: ledgerReceipt && { fields, changes: ledgerReceipt.changes, rejected: ledgerReceipt.rejected,
      pendingOffers: ledgerReceipt.pendingOffers, arbiterTransfers: ledgerReceipt.arbiterTransfers,
      counterpartyAbsent: ledgerReceipt.counterpartyAbsent },
    activeCommitments, commitmentSources, cooperationEvidence, disclosures, referencedEntries, pendingRumors,
    fixedActorGrowthRules, presentActorAttitudes, presentRoamingActors, clocks, aiStateCurrent, deltaRules };
}

// A light request can correct the supplied player note, not retire lore or invent a new plot line.
export function lightRecordingResult({ note, supersedeNoteIds, knowledgeAcquisitions, commitmentEvents, growthRecords, clockDeltas,
  aiStateUpdates, dossierExpands, roamingCreates, dynamicEntryUpserts }) {
  return { note, supersedeNoteIds, knowledgeAcquisitions, commitmentEvents, growthRecords, clockDeltas, aiStateUpdates, dossierExpands,
    roamingCreates, dynamicEntryUpserts };
}

const quoted = (source, text) => typeof text === 'string' && text.trim().length > 0 && source?.includes(text);

export function acceptedPlayerCorrection(parsed, correctionIds, input) {
  const item = parsed.playerCorrection;
  if (!correctionIds.has(item?.noteId) || typeof parsed.ruling !== 'string'
      || !quoted(input, item.playerQuote) || !quoted(parsed.ruling, item.rulingQuote)) return {};
  return { playerCorrection: { noteId: item.noteId, playerQuote: item.playerQuote, rulingQuote: item.rulingQuote } };
}

export function playerMemoryUpdate({ parsed, arbiter, narrative, historical, ledgerReceipt, statements = [], sceneHandoff = false }) {
  const note = typeof parsed.note === 'string' ? parsed.note.trim() : '';
  // An absent party cannot acknowledge a rejected payment. Do not amplify a prose-only claim into a diary fact.
  const pending = sceneHandoff && (ledgerReceipt?.unexecuted || ledgerReceipt?.pendingOffers?.length);
  const disputed = pending || (ledgerReceipt?.counterpartyAbsent && ledgerReceipt.rejected?.some(r => r.code === 'TRADE_UNCONFIRMED'));
  const exact = quoted(narrative, note) && (!disputed || quoted(arbiter?.ruling, note)
    || statements.some(a => quoted(a.spoken, note) || quoted(a.counterOffer, note)));
  const reply = pending && !exact && note ? statements.flatMap(a => [a.spoken, a.counterOffer])
    .find(text => quoted(narrative, text) && text.length <= 120) : undefined;
  const summary = exact ? note : reply ?? (note && !disputed ? Array.from(narrative).slice(0, 120).join('').trim() : '');
  const superseded = new Set();
  if (!historical && exact && Array.isArray(parsed.supersedeNoteIds)) {
    for (const id of parsed.supersedeNoteIds) superseded.add(id);
  }
  // Adjudication invalidates a disproved source independently. It never supplies the replacement diary text.
  if (!historical && arbiter?.playerCorrection) superseded.add(arbiter.playerCorrection.noteId);
  return { summary, source: exact || reply ? 'excerpt' : summary ? 'opening' : 'none', supersededNoteIds: [...superseded] };
}

// Keep public state and the evidence for this turn's executed actions. The writer is not a private inventory reader.
export function narrativeReceipt(work, receipt, actors = []) {
  if (!receipt) return receipt;
  const changed = new Set(receipt.changes?.map(row => row.key));
  const reported = new Set(receipt.rejected?.map(row => row.key));
  const visible = key => work?.ledger?.fields?.[key]?.visibility === 'public' || changed.has(key);
  const { paidTrade, ...visibleReceipt } = receipt;
  const { resourceDelta, ...payment } = paidTrade ?? {};
  // 多段请求不能共用一次授权；主笔仍需看清哪些请求没有生效。仅展开本人的直话，不改原凭据。
  if (receipt.pendingOffers) visibleReceipt.pendingOffers = receipt.pendingOffers.flatMap(offer => {
    if (offer.quote != null) return [offer];
    const own = actors.filter(a => a.actorId === offer.actorId);
    if (own.length !== 1) return [offer];
    const requests = (own[0].perceptions ?? []).filter(p => p.kind === 'addressed' && p.tradeOffer);
    return requests.length > 1 ? requests.map(p => ({ ...offer, quote: p.excerpt })) : [offer];
  });
  return { ...visibleReceipt, ...(paidTrade && { paidTrade: payment }),
    current: Object.fromEntries(Object.entries(receipt.current ?? {}).filter(([key]) => visible(key))),
    fields: Object.fromEntries(Object.entries(receipt.fields ?? {}).filter(([key]) => visible(key) || reported.has(key))),
  };
}
