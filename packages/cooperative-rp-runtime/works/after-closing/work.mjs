import { prepareAuthorWork } from '../../author-cards.mjs';
import { createAfterClosingPrograms } from './programs.mjs';

export function createAfterClosingWork({ source }) {
  const { work } = prepareAuthorWork({ mode: 'full', source,
    workId: 'after-closing', version: '1.0.0' });
  if (work.characters.length !== 1) throw new Error('此作品只声明一位保管员。');
  const actorId = work.characters[0].id;
  const workPrograms = createAfterClosingPrograms({ workId: work.id, actorId,
    playerId: work.play.playerEntityId });
  workPrograms.validateWork(work);
  return { work, workPrograms };
}
