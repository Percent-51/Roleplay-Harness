import { isDeepStrictEqual } from 'node:util';
import { signedProjection } from './encounter.mjs';
import { contactSource, checkSource, checkedSight, conversationReply, landedBefore } from './experience.mjs';
import { checkGuestReceipt } from './guest-witness.mjs';
import { relayWitness } from './outside.mjs';
import { playerReceipt } from './player-memory.mjs';
import { checkConversation } from './theatre-acquaintances.mjs';
import { verifyConversationReply } from './theatre-relay.mjs';
import { requireLwn } from './work.mjs';

function signedHere({ store, work }, turn, then, signed, id, spoke = true) {
  const data = turn.trace.lwn;
  const guest = data.guestContact ?? data.guestContacts?.find(g => g.id === id);
  if (guest) {
    if (guest.id !== id || (data.guestContact && !guest.private)) return false;
    checkGuestReceipt(data, guest, then.locationId);
  } else {
    const person = then.actors[id];
    requireLwn(work.nameOf(id) && (!spoke || person?.lwnLastExchange === turn.turnNumber)
      && person?.lwnLastWitness === turn.turnNumber, 'LWN_STALE_SOURCE');
  }
  const perceptions = signedProjection(store, turn, work, id);
  requireLwn(isDeepStrictEqual(signed.filter(s => s.actorId === id), [{ actorId: id, perceptionOnly: true, perceptions }]),
    'LWN_STALE_SOURCE');
  return true;
}

// checkedSight confines the observation to one published foreground. Its
// bounds govern what people saw then, not all that may still be here now.
function partlySeen(scene, sight) {
  return scene.author === 'player' && sight && (sight.start > scene.start || sight.end < scene.end);
}

// A person can respond to a witnessed scene or to another speaker. Their
// authority to act is not a receipt of the player's private input.
function answeredHere(ports, turn, then, signed, scene, sight) {
  const { story, sources } = turn.trace.lwn;
  const id = scene.author;
  // checkedSight has already checked the order, boundaries and addressees.
  if (sight?.circle) return sight.address.includes(id);
  if (scene !== sources.at(-1)) return false;
  const question = sources.at(-2);
  if (!question) return false;
  if (question === conversationReply(sources)) {
    // checkSource checked this page. Also verify the original shared line.
    verifyConversationReply(ports.store, ports.work, turn, id);
  } else if (sources.length === 3 && question.relayTo !== undefined) {
    relayWitness(ports.work, sources.slice(0, 2), id, then.locationId, story.slice(0, scene.start), 'LWN_STALE_SOURCE');
    requireLwn(scene.end === story.length && isDeepStrictEqual(scene.receivers, question.receivers), 'LWN_STALE_SOURCE');
  } else return false;
  return signedHere(ports, turn, then, signed, question.author);
}

// A signature only establishes the speaker; the blind reader still has to
// find the actual transfer to the player in that person's own words.
export function performedDetail(ports, turn, then, signed, scene, excerpt, here, sight) {
  const data = turn.trace.lwn;
  const setting = here ? { surroundings: data.story.slice(scene.start, scene.end) } : undefined;
  if (scene.author === 'player') return partlySeen(scene, sight) ? setting : undefined;
  const { sources } = data;
  const [first] = sources;
  const input = first.destinationId ? sources[1] : first;
  const id = scene.author;
  if (!scene.receivers.includes(id) || scene.remote || first.remote || input.atOrigin || input.remote || scene.atOrigin) return;
  if (scene.inReplyTo) verifyConversationReply(ports.store, ports.work, turn, id);
  const direct = input.origin === 'input' && input.author === 'player' && ['speech', 'action'].includes(input.kind)
    && input.locationId === then.locationId && !input.public && !input.transition && !input.destinationId
    && !input.withActors && !input.withActor
    && (input.circle ? input.address?.includes(id) : input.receivers.length === 1 && input.receivers[0] === id)
    && (input === first || landedBefore(first, then.locationId, input.start));
  const transfer = (!excerpt || !turn.inputText.includes(excerpt))
    && (direct || answeredHere(ports, turn, then, signed, scene, sight));
  if (!transfer && !here) return;
  const guest = data.guestContact ?? data.guestContacts?.find(g => g.id === id);
  if (input.origin === 'input' && input.circle) {
    if (!guest) checkConversation(data, then.locationId);
  } else if (!transfer && !scene.onOwn && !scene.metAgain && !scene.inReplyTo && !sight?.circle) {
    if (input === first || input.origin !== 'input' || input.author !== 'player' || input.locationId !== then.locationId
      || !input.receivers.includes(id) || input.destinationId || !landedBefore(first, then.locationId, input.start)) return;
  }
  if (!signedHere(ports, turn, then, signed, id)) return;
  return { performer: id, transfer, ...setting };
}

function atSite({ store, work }, turn, locationId) {
  const { branchId, turnNumber } = turn;
  const state = store.readTurnState({ branchId, turnNumber });
  requireLwn(turn.tier === 'lwn' && turn.trace?.lwn?.binding?.experiment === 'preview'
    && state?.workId === work.revision && state.turn === turnNumber && state.locationId === locationId
    && !state.lwnStop?.inTransit, 'LWN_STALE_SOURCE');
  checkSource(turn, work);
  const receipt = playerReceipt(turn.inputText, turn.narrativeText);
  const signed = store.trustedStatements(turn);
  requireLwn(isDeepStrictEqual(signed.filter(r => r.actorId === receipt.actorId), [receipt]), 'LWN_STALE_SOURCE');
  return { state, signed };
}

// A person may have left at the end of their performance. Their actual
// farewell still took place here; an exit note is not part of that text.
export function performedHere(scene, locationId) {
  return scene.origin === 'story' && scene.kind === 'performance' && scene.locationId === locationId
    && !scene.public && !scene.unresolvedContact && !scene.atOrigin && !scene.remote && !scene.destinationId
    && (!scene.transition || (scene.author !== 'player' && scene.transition === 'leave' && scene.destinationId === null));
}

// No one needs to have asked for a closer look. The writer can revisit
// what the player saw here, not a call or somebody's private notes. Full
// foregrounds are already in the writer's view and need no second reading.
export function localPerformances(turn, locationId) {
  const data = turn.trace?.lwn;
  if (!data || data.return || data.stop?.inTransit || contactSource(data.sources)?.remote) return [];
  const sight = checkedSight(data);
  return data.sources.filter(s => performedHere(s, locationId) && (s.author !== 'player' || partlySeen(s, sight)));
}

export function signedPerformances(ports, turn, locationId, scenes) {
  const { state, signed } = atSite(ports, turn, locationId);
  const sight = checkedSight(turn.trace.lwn);
  const performances = [];
  for (const scene of scenes) {
    const detail = performedDetail(ports, turn, state, signed, scene, undefined, true, sight);
    if (detail) performances.push({ author: scene.author, start: scene.start, text: detail.surroundings,
      ...(scene.author === 'player' && { shared: turn.narrativeText.slice(sight.start, sight.end) }) });
  }
  return performances;
}

// A shared action can change how someone survives without becoming part of
// the scenery. Use only the printed performances, never the accompanying
// question, private aside or someone's notes. Do not skip a later speaker.
export function sharedResponse(ports, turn, locationId) {
  const data = turn.trace?.lwn;
  if (!data || data.return || data.stop?.inTransit || contactSource(data.sources)?.remote) return;
  const printed = data.sources.filter(s => s.origin === 'story' && s.kind === 'performance');
  const front = printed[0]?.author === 'player' ? printed[0] : undefined;
  const acts = front ? printed.slice(1) : printed;
  if (!acts.length || acts.some(s => !performedHere(s, locationId) || !s.circle || s.receivers.length < 2)) return;
  const { state, signed } = atSite(ports, turn, locationId);
  if (front) {
    const sight = checkedSight(data);
    if (!sight?.circle || partlySeen(front, sight)) return;
  } else if (conversationReply(data.sources)) {
    verifyConversationReply(ports.store, ports.work, turn, acts[0].author);
  } else checkConversation(data, locationId);
  const speakers = new Set(acts.map(s => s.author));
  for (const id of new Set(acts.flatMap(s => s.receivers))) {
    requireLwn(signedHere(ports, turn, state, signed, id, speakers.has(id)), 'LWN_STALE_SOURCE');
  }
  return { scene: front ? data.story.slice(0, front.end) : undefined, story: data.story.slice(acts[0].start), acts };
}

// A private performance is not itself a public feature of a location.
// Recover just the stationary result independently verified and actually seen
// here. Keep its original position even if two people used the same words.
export function inspectedSetting(ports, turn, locationId) {
  const data = turn.trace?.lwn;
  const input = data?.sources.find(s => s.ownLook?.onSite || s.closeUp?.onSite || s.inspections?.some(p => p.onSite));
  if (!input) return;
  const { state, signed } = atSite(ports, turn, locationId);
  requireLwn(input.locationId === locationId, 'LWN_STALE_SOURCE');
  const origins = [], seenHere = new Map();
  for (const point of input.inspections ?? [input.ownLook ?? input.closeUp]) {
    if (!point.onSite) continue;
    const { turnNumber, revision, start, excerpt } = point;
    const viewer = input.ownLook ? input.author : input.circle ? point.viewer : input.receivers[0];
    requireLwn(signedHere(ports, turn, state, signed, viewer), 'LWN_STALE_SOURCE');
    const original = ports.store.readTurnByNumber({ branchId: turn.branchId, turnNumber });
    if (original?.hiddenFromContext) return { gap: true };
    requireLwn(original?.branchId === turn.branchId && original.turnNumber === turnNumber && original.turnId
      && original.revision === revision && original.narrativeText.slice(start, start + excerpt.length) === excerpt
      && !original.inputText.includes(excerpt), 'LWN_STALE_SOURCE');
    const first = atSite(ports, original, locationId);
    const earlier = original.trace.lwn;
    const scene = localPerformances(original, locationId).find(s => s.start <= start && s.end >= start + excerpt.length);
    requireLwn(scene, 'LWN_STALE_SOURCE');
    const detail = performedDetail(ports, original, first.state, first.signed, scene, excerpt, true, checkedSight(earlier));
    requireLwn(detail && detail.surroundings.trim() !== excerpt.trim()
      && detail.surroundings.indexOf(excerpt) === detail.surroundings.lastIndexOf(excerpt), 'LWN_STALE_SOURCE');
    origins.push({ id: original.turnId, revision, start, author: scene.author, viewer });
    seenHere.set([turnNumber, start, excerpt.length].join(':'), { from: turnNumber, excerpt });
  }
  return { origins, seenHere: [...seenHere.values()] };
}
