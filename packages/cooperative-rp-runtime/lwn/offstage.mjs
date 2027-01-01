import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { assertCurrent } from './commit.mjs';
import { checkSource, hasExchange, projectSources } from './experience.mjs';
import { needsActorFormat, optionalPerformance, readPerformance } from './performance.mjs';
import { requireLwn } from './work.mjs';

export const offstageHint = 'offstage 是不在玩家面前的亲历，to 是当时的收件人，听见或看见不等于认可。';

const instructions = '玩家已经离开。只演你在原处自己的言行，不续写玩家那边，不代别人决定。可以原生调用 silence 不行动。'
  + '直接写下的经历只留给自己。确实要让一位在场者听见或看见，才用 speak 交出当面表达。不要自动转述此前的私话。';

function toolsForRoom() {
  return [{ name: 'silence', description: '不行动，正文留空。',
    parameters: { type: 'object', additionalProperties: false, required: [], properties: {} } },
  { name: 'speak', description: '只交一份本人当面表达。正文配参数，或正文留空、填写 performance。',
    parameters: { type: 'object', additionalProperties: false, required: [], properties: {
      to: { type: 'string', description: '选 contacts 中一个人的 ref。只有一人时可省略。' },
      performance: { type: 'string', minLength: 1 },
    } } }];
}

// The last movement is the start of this visit. Only the people who actually
// witnessed the player leave are considered, never the whole cast.
function separation(state, next, sources, work) {
  const moves = sources.filter(s => s.origin === 'input' && s.destinationId);
  if (moves.length !== 1) return;
  const [move] = moves;
  const { locationId } = state;
  if (move.locationId !== locationId || move.destinationId !== next.locationId || next.locationId === locationId
    || move.withActor || move.pursuit || !move.public || move.kind !== 'action') return;
  const present = new Set(state.present);
  const arrived = new Set(next.present);
  const room = move.receivers.filter(id => work.nameOf(id) && present.has(id) && !arrived.has(id)
    && state.actors[id]?.locationId === locationId && next.actors[id]?.locationId === locationId);
  if (room.length < 2) return;
  let actorId, exchangeTurn = state.lwnPrevious?.turnNumber ?? 0;
  for (const id of room) {
    const n = state.actors[id].lwnLastExchange;
    if (n > exchangeTurn) {
      actorId = id;
      exchangeTurn = n;
    } else if (n === exchangeTurn) actorId = undefined;
  }
  if (actorId) return { actorId, exchangeTurn, room, locationId, moveIndex: sources.indexOf(move) };
}

function exchangeProof(store, work, branch, { actorId, exchangeTurn, locationId }) {
  const { branchId, state } = branch;
  requireLwn(Number.isSafeInteger(exchangeTurn) && exchangeTurn > 0 && exchangeTurn <= state.turn, 'LWN_STALE_SOURCE');
  const key = { branchId, turnNumber: exchangeTurn };
  const turn = store.readTurnByNumber(key);
  if (turn?.hiddenFromContext) return;
  requireLwn(turn?.branchId === branchId && turn.turnNumber === exchangeTurn, 'LWN_STALE_SOURCE');
  checkSource(turn, work);
  const snapshot = store.readTurnState(key);
  const lwn = turn.trace.lwn;
  const local = lwn.sources.filter(s => s.locationId === locationId);
  requireLwn(snapshot?.workId === work.revision && snapshot.turn === exchangeTurn && snapshot.locationId === locationId
    && snapshot.actors[actorId]?.lwnLastExchange === exchangeTurn && snapshot.actors[actorId].locationId === locationId
    && hasExchange({ sources: local, story: lwn.story }, actorId), 'LWN_STALE_SOURCE');
  const expected = projectSources(lwn.sources, actorId, turn.inputText, turn.narrativeText, work);
  const receipt = store.readVisibleTurn({ ...key, viewer: { role: 'actor', actorId }, beforeTurn: state.turn + 1 });
  requireLwn(expected.length && receipt?.turnNumber === exchangeTurn && isDeepStrictEqual(expected, receipt.perceptions), 'LWN_STALE_SOURCE');
  return { turnId: turn.turnId, perceptions: expected };
}

function decide(result, packet, tools, recipients, play, complete) {
  if (!play && needsActorFormat(result, tools)) return { state: 'incomplete' };
  const reply = play && complete ? optionalPerformance(result, packet) : readPerformance(result, packet, true, true);
  if (!reply) return { state: 'incomplete' };
  if (!reply.toolCalls.length) {
    requireLwn(reply.text.trim(), 'LWN_EMPTY');
    return { state: 'own', original: reply.text };
  }
  const [call] = reply.toolCalls;
  const args = call?.arguments;
  requireLwn(reply.toolCalls.length === 1 && args && typeof args === 'object' && !Array.isArray(args), 'LWN_TOOL');
  if (call.name === 'silence') {
    requireLwn(!reply.text && !Object.keys(args).length, 'LWN_TOOL');
    return { state: 'silent' };
  }
  requireLwn(call.name === 'speak' && Object.keys(args).every(k => k === 'to' || k === 'performance')
    && Object.hasOwn(args, 'performance') === (reply.text === ''), 'LWN_TOOL');
  const to = recipients.size === 1 && !Object.hasOwn(args, 'to') ? recipients.values().next().value : recipients.get(args.to);
  requireLwn(to, 'LWN_TARGET');
  const original = reply.text || args.performance;
  requireLwn(typeof original === 'string' && original.trim() && original.isWellFormed(), 'LWN_TOOL');
  return { state: 'delivered', original, to };
}

// The source text is independent of the foreground narrative. Reconstruct the
// room from this branch's snapshots and check both ends of a delivered line.
export function verifyOffstageReceipt(store, work, turn, viewer) {
  const { branchId, turnNumber, inputText, narrativeText } = turn;
  const { offstage, sources } = turn.trace.lwn;
  const row = sources.find(s => s.origin === 'offstage');
  if (!row || !row.receivers.includes(viewer)) return;
  const before = store.readTurnState({ branchId, turnNumber: turnNumber - 1 });
  const after = store.readTurnState({ branchId, turnNumber });
  requireLwn(before?.workId === work.revision && after?.workId === work.revision && before.turn === turnNumber - 1
    && after.turn === turnNumber && after.lwnPrevious?.turnNumber === turnNumber
    && after.lwnPrevious.sourceIndex === offstage.moveIndex, 'LWN_STALE_SOURCE');
  const prior = separation(before, after, sources, work);
  requireLwn(prior && prior.actorId === row.author && prior.exchangeTurn === offstage.exchangeTurn
    && prior.locationId === row.locationId && prior.moveIndex === offstage.moveIndex
    && row.receivers.every(id => prior.room.includes(id)), 'LWN_STALE_SOURCE');
  for (const actorId of row.receivers) {
    if (actorId === viewer) continue;
    const receipt = store.readVisibleTurn({ branchId, turnNumber, viewer: { role: 'actor', actorId } });
    const expected = projectSources(sources, actorId, inputText, narrativeText, work);
    requireLwn(receipt?.turnNumber === turnNumber && isDeepStrictEqual(receipt.perceptions, expected), 'LWN_STALE_SOURCE');
  }
}

export async function playOffstage(ports, branch, request, result, supplementActor) {
  const { work, store, continuity, backend, budget, verify } = ports;
  const { signal, inputText, contact } = request;
  const { play } = ports.mode;
  if ((!play && !backend.remaining) || result.decision || request.incompleteOpportunity) return;
  const opportunity = separation(branch.state, contact.nextState, result.sources, work);
  if (!opportunity) return;
  const { actorId, room, exchangeTurn, locationId, moveIndex } = opportunity;
  const proof = exchangeProof(store, work, branch, opportunity);
  if (!proof) return;
  const current = projectSources(result.sources.slice(0, moveIndex + 1), actorId, inputText, result.text, work);
  const site = work.authoredSite?.(locationId);
  const recipients = new Map(room.filter(id => id !== actorId).map(id => [randomUUID(), id]));
  const contacts = Array.from(recipients, ([ref, id]) => ({ ref, name: work.nameOf(id) }));
  const context = { ...work.project(actorId), self: { id: actorId, name: work.nameOf(actorId) },
    place: site?.name ?? branch.state.lwnPlace ?? '开场地点', ...(site?.description && { placeDescription: site.description }),
    history: [], contacts, current };
  const tools = toolsForRoom();
  const system = instructions + (play ? '' : 'unshared 不代表旁人听见或你有意保密。') + offstageHint;
  const packet = { role: 'actor', actorId, system, signal, maxTokens: budget.maxTokens,
    callContext: { scene: 'lwn', privateOpportunity: true }, tools: structuredClone(tools) };
  const material = work.retrieve(actorId, current).map(hit => hit.excerpt).filter(s => !context.material.some(row => row.includes(s)));
  const relations = work.relationsFor(actorId, current, room);
  const supplement = base => supplementActor(packet, base, material, relations, exchangeTurn, budget);
  const content = continuity.fit(packet, context, actorId, room, new Set(), locationId, supplement, undefined, undefined, exchangeTurn);
  if (!content) return;
  packet.messages = [{ role: 'user', content }];
  request.verifyOffstage = () => {
    requireLwn(isDeepStrictEqual(opportunity, separation(branch.state, contact.nextState, result.sources, work))
      && isDeepStrictEqual(proof, exchangeProof(store, work, branch, opportunity)), 'LWN_STALE_SOURCE');
  };
  signal.throwIfAborted();
  verify();
  assertCurrent(store, branch);
  let response;
  try { response = await backend.call(packet); }
  finally { signal.throwIfAborted(); }
  const complete = result.status === 'completed' && !!result.text.trim();
  const { state, original, to } = decide(response, packet, tools, recipients, play, complete);
  request.offstage = { state, actorId, exchangeTurn, moveIndex };
  if (original) result.sources.push({ origin: 'offstage', kind: 'offstage', author: actorId, locationId,
    public: false, original, receivers: to ? [actorId, to] : [actorId], ...(to && { to }) });
}
