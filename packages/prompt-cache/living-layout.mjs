import { promptCacheConfig, stableStringify } from './prefix.mjs';
import { promptJsonMessage } from './prompt-json.mjs';

/** Keep slimmed payload values and history; reorder fixed keys and split mutable base material. */
export function livingPrefixLayout(request, { work, rule, base, promptCache } = {}) {
  if (!promptCacheConfig(work.promptCache, promptCache)) return request;
  const fixed = structuredClone(base), dossier = fixed.actor?.dossier;
  if (dossier !== undefined) delete fixed.actor.dossier;
  const { message: last, value: envelope, index } = promptJsonMessage(request.messages, 'user', row => row.payload !== undefined);
  const { world, principles, presentation, actor, ...tail } = envelope.payload;
  const staticFirst = {
    ...(world === undefined ? {} : { world }), ...(principles === undefined ? {} : { principles }),
    ...(presentation === undefined ? {} : { presentation }), ...(actor === undefined ? {} : { actor }), ...tail,
  };
  return { ...request, definition: rule + '\n静态世界基座：' + stableStringify(fixed), messages: [
    ...request.messages.slice(0, index),
    ...(dossier === undefined ? [] : [{ role: 'user', content: JSON.stringify({ currentActorDossier: {
      actorId: fixed.actor.id, dossier } }) }]),
    { ...last, content: JSON.stringify({ ...envelope, payload: staticFirst }) },
    ...request.messages.slice(index + 1),
  ] };
}
