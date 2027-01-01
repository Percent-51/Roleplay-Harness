// Only the current library row describes a new single-player save. Existing
// messages, workshop drafts and imported previews can refer to other versions.
export function publishedOpenings(runtimeId, row) {
  if (runtimeId !== 'sillytavern' && runtimeId !== 'agent-tavern') return undefined;
  const { openings, openingCount } = row;
  if (!Array.isArray(openings) || openings.length !== openingCount ||
      !openings.every(item => typeof item?.label === 'string' && item.label.trim())) return null;
  return openings.map(item => item.label);
}

export function newSaveLabels(card) {
  return card.newSaveOpenings === undefined ? card.greetings ?? [] : card.newSaveOpenings ?? [];
}

export function newSaveOpening(card, index) {
  if (index === undefined) return {};
  if (card.newSaveOpenings !== undefined) {
    const count = card.newSaveOpenings?.length ?? 0;
    if (count <= 1 && index === 0) return {};
    if (!Number.isSafeInteger(index) || index < 0 || index >= count)
      throw new Error('作品的开场白已变化，请重新选择。');
  }
  return { openingIndex: index };
}
