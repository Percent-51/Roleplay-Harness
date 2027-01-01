import { hideProtocolBlocksOnly } from '../compatibility/play-display-regex.mjs';

// A public description can itself be identical to the roster's fallback.
// Check the source slot as well as the stored text; never expose its profile.
function hasPublicDetails(character) {
  return Object.keys(character.publicProfile ?? {}).length > 0 || character.aliases?.length ||
    character.stageLabel || character.role || character.publicRole || character.appearance ||
    character.publicImpression || character.summary ||
    (Array.isArray(character.dossier) && character.dossier.some(part => part?.layer === 'public' && part.text));
}

function projectCatalog(row, pack, imported) {
  const source = `pack:${pack.version}:character:${row.entityId}`;
  if (row.id !== `catalog:${row.cycle}:character:${row.entityId}` || row.revision !== 0 ||
      row.sourceId !== source || row.sourceMessageId !== source) return row;
  const character = pack.characters.find(slot => slot.id === row.entityId);
  if (!character || character.name !== row.title) return row;
  const workProfile = imported && character.id === 'lead' && character.name === pack.title;
  const projected = workProfile ? { ...row, displayRole: 'work-profile' } : row;
  if ((!imported && character.name === pack.title) || row.contextRole !== 'actor' || row.status !== 'normal' ||
      row.aiRevision !== 0 || row.aiText !== row.originalText || hasPublicDetails(character)) return projected;
  const name = character.name.trim();
  return row.text === `${name}（已在本局见过）` ? { ...projected, displayText: name } : projected;
}

// Project only rows already authorized and paged by the archive. Never split on
// the visible “正文：” separator: the player's input can itself contain it.
export function projectAtArchivePage(page, store) {
  if (page.view !== 'player') return page;
  const { pack } = store;
  const imported = ['legacy-st', 'legacy-workshop'].includes(pack.cardOrigin?.family);
  let snapshot;
  const items = page.items.map(row => {
    if (row.origin !== 'source' || row.contentSource !== 'ai' || row.text !== row.originalText) return row;
    if (row.kind === 'entity_registry') return projectCatalog(row, pack, imported);
    if (row.kind !== 'story_diary' || row.id !== `turn:${row.sourceId}` || row.sourceMessageId !== row.sourceId) return row;
    snapshot ??= store.readSnapshot(page.scope.sessionId);
    const turn = snapshot.session.turns[snapshot.positionOf(row.sourceId)];
    if (!turn || turn.id !== row.sourceId || turn.revision !== row.revision) return row;
    const prefix = `玩家：${turn.input}\n正文：`;
    if (row.text !== prefix + turn.text) return row;
    const displayText = prefix + hideProtocolBlocksOnly(turn.text);
    return displayText === row.text ? row : { ...row, displayText };
  });
  return { ...page, items };
}
