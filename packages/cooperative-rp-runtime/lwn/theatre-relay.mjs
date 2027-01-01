import { isDeepStrictEqual } from 'node:util';
import { verifyAppointmentClock } from './calendar.mjs';
import { fitsContent } from './continuity.mjs';
import { signedProjection } from './encounter.mjs';
import { checkSource, conversationReply, printedVoices, projectSources, separateWords } from './experience.mjs';
import { checkGuestReceipt, guestPointer } from './guest-witness.mjs';
import { historyExcerpt } from './history-page.mjs';
import { signedPlayerPage } from './player-memory.mjs';
import { contactFor } from './theatre-acquaintances.mjs';
import { findHeardSpeaker, resolveHeardVoice } from './theatre-guest.mjs';
import { requireLwn } from './work.mjs';

const string = { type: 'string', minLength: 1 };
const answer = '你是 self。current 是对面的人此刻给你看的言行，不证明所说属实。只按自己的亲历和意愿当面接戏，可拒绝，不代答，不写私想。'
  + '直接写自己的完整表演，完全没有可见回应才用 silence，确已离开才用 leave_scene。正文和工具二选一。';

function here(state, id) {
  return state.present.includes(id) && state.actors[id]?.locationId === state.locationId;
}

export function relayTool(work, state, owner, tool) {
  if (!state.present.some(id => work.relay.label(owner, id) && state.actors[id].locationId === state.locationId)) return;
  return tool('relay', '确需在场另一人现在自己回应时才用。to 填你认识的唯一称呼，不用编号。performance 写你当面给对方和玩家看的完整言行，不写私想、玩家密语或对方的决定。',
    { to: string, performance: string });
}

// A pause on the player's side does not advance anyone else's conversation.
// Read only the two inbox tips on this stay, never the intervening pages.
function stillHere(store, work, state, turn, id) {
  if (turn.turnNumber < state.lwnPrevious?.turnNumber || state.lwnStop?.inTransit) return false;
  if (work.nameOf(id)) return here(state, id) && state.actors[id].lwnLastWitness === turn.turnNumber;
  const member = contactFor(turn.trace.lwn, id);
  return !!member && guestPointer(store, turn.branchId, member, state.turn).prior === turn.turnNumber;
}

function sharedPerformance(source, owner, locationId) {
  return source?.origin === 'story' && source.author !== owner && source.author !== 'player'
    && source.kind === 'performance' && source.circle && !source.public && !source.transition
    && source.locationId === locationId && source.receivers.includes(owner) && source.receivers.includes(source.author);
}

function verifyReceipts(store, work, original, ids) {
  const signed = store.trustedStatements(original);
  for (const id of ids) {
    const perceptions = signedProjection(store, original, work, id);
    requireLwn(isDeepStrictEqual(signed.filter(r => r.actorId === id),
      [{ actorId: id, perceptionOnly: true, perceptions }]), 'LWN_STALE_SOURCE');
  }
}

// A new call is not an answer on the old address. The caller has lived
// through another scene. Find both last receipts at the time of this call;
// neither today's roster nor the caller's memory establishes the audience.
function lastHere(store, work, state, original, id) {
  const { branchId } = original;
  const guest = !work.nameOf(id) && contactFor(original.trace.lwn, id);
  if (!guest && (!work.nameOf(id) || !here(state, id))) return;
  const turnNumber = guest ? guestPointer(store, branchId, guest, state.turn).prior : state.actors[id].lwnLastWitness;
  if (!(turnNumber >= original.turnNumber && turnNumber <= state.turn)) return;
  const key = { branchId, turnNumber };
  const turn = turnNumber === original.turnNumber ? original : store.readTurnByNumber(key);
  const snapshot = store.readTurnState(key);
  requireLwn(turn?.branchId === branchId && turn.turnNumber === turnNumber && !turn.hiddenFromContext
    && Number.isSafeInteger(turn.revision) && snapshot?.workId === work.revision && snapshot.turn === turnNumber, 'LWN_STALE_SOURCE');
  if (turn !== original) checkSource(turn, work);
  const data = turn.trace.lwn;
  if (snapshot.locationId !== state.locationId || snapshot.lwnStop?.inTransit
    || data.sources.some(s => s.receivers.includes(id) && (s.remote || s.atOrigin || s.origin === 'apart'
      || s.author === id && s.transition === 'leave'))) return;
  if (guest) checkGuestReceipt(data, guest, snapshot.locationId);
  if (turn !== original) verifyReceipts(store, work, turn, [id]);
  return { turnNumber, revision: turn.revision };
}

function presentPair(store, work, state, original, owner, recipient) {
  if (state.lwnStop?.inTransit || original.turnNumber < state.lwnPrevious?.turnNumber) return;
  const caller = lastHere(store, work, state, original, owner);
  if (!caller || caller.turnNumber <= original.turnNumber) return;
  const listener = lastHere(store, work, state, original, recipient);
  if (listener) return [caller, listener];
}

// Both people can later move, whether they answered immediately or not.
// Recheck the receipts at the time of the answer, not at today's head.
export function verifyConversationReply(store, work, turn, viewer) {
  const { branchId, turnNumber } = turn;
  const reply = conversationReply(turn.trace.lwn.sources);
  const ref = reply?.inReplyTo;
  if (!ref || !reply.receivers.includes(viewer)) return;
  const original = store.readTurnByNumber({ branchId, turnNumber: ref.turnNumber });
  const before = store.readTurnState({ branchId, turnNumber: turnNumber - 1 });
  requireLwn(original?.branchId === branchId && original.turnNumber === ref.turnNumber && !original.hiddenFromContext
    && original.revision === ref.revision && before?.workId === work.revision && before.turn === turnNumber - 1
    && before.locationId === reply.locationId, 'LWN_STALE_SOURCE');
  checkSource(original, work);
  const [owner, recipient] = reply.receivers;
  const line = original.trace.lwn.sources[ref.index];
  requireLwn(sharedPerformance(line, owner, before.locationId) && line.author === recipient, 'LWN_STALE_SOURCE');
  verifyReceipts(store, work, original, reply.receivers);
  if (ref.calledFrom !== undefined) {
    const pair = presentPair(store, work, before, original, owner, recipient);
    requireLwn(pair && isDeepStrictEqual(ref.calledFrom, pair), 'LWN_STALE_SOURCE');
    verifyReceipts(store, work, turn, reply.receivers);
    return original;
  }
  requireLwn(reply.receivers.every(id => stillHere(store, work, before, original, id)), 'LWN_STALE_SOURCE');
  if (reply.whisper !== undefined) {
    verifyReceipts(store, work, turn, reply.receivers);
    if (work.calendar) {
      const snapshot = store.readTurnState({ branchId, turnNumber });
      requireLwn(snapshot?.turn === turnNumber && snapshot.workId === work.revision, 'LWN_STALE_SOURCE');
      verifyAppointmentClock({ turn, snapshot }, before);
    }
  }
}

// Only the addressee of a fresh, delivered call gets this opening. A
// matching sentence in the foreground is neither a receipt nor a name.
export function justCalled(ports, branch, { content, exchangeTurn }) {
  const { store, work } = ports;
  const { branchId, state } = branch;
  if (!exchangeTurn || exchangeTurn !== state.turn) return;
  const page = JSON.parse(content).history.at(-1);
  if (page?.turnNumber !== exchangeTurn || !page.story || page.via || page.unconfirmed) return;
  const key = { branchId, turnNumber: exchangeTurn };
  const turn = store.readTurnByNumber(key);
  const call = conversationReply(turn?.trace?.lwn?.sources ?? []);
  if (!call?.inReplyTo?.calledFrom || turn.hiddenFromContext || call.locationId !== state.locationId) return;
  const id = call.receivers[1];
  function check() {
    const { row } = signedPlayerPage(store, work, turn);
    requireLwn(turn.branchId === branchId && turn.turnNumber === exchangeTurn && turn.turnId && turn.tier === 'lwn'
      && Number.isSafeInteger(turn.revision) && row.story === page.story && row.input === page.input, 'LWN_STALE_SOURCE');
    return verifyConversationReply(store, work, turn, id);
  }
  const original = check();
  if (!stillHere(store, work, state, turn, id)) return;
  let person;
  if (!work.nameOf(id)) {
    // The listener did not speak on this page. Use their own earlier
    // performance, not the caller's printed slot, to recover the guest.
    const line = original.trace.lwn.sources[call.inReplyTo.index];
    const voice = printedVoices(original).find(v => v.start === line.start);
    person = voice && findHeardSpeaker(ports, branch, original, voice.from, true);
    if (person?.meeting.id !== id || person.prior !== exchangeTurn) return;
  }
  function verify() {
    requireLwn(isDeepStrictEqual(turn, store.readTurnByNumber(key)) && isDeepStrictEqual(original, check())
      && stillHere(store, work, state, turn, id), 'LWN_STALE_SOURCE');
  }
  return { id, person, verify, reason: 'call' };
}

// Offer the same choice whether or not the old speaker can still hear.
// A call can be real without being received; only its author then signs it.
export function offerCall(ports, branch, packet, prior, tool) {
  const { budget, store, work } = ports;
  const { branchId, state } = branch;
  const owner = packet.actorId;
  const content = packet.messages[0].content;
  const { history, recalledHistory = [], reading } = JSON.parse(content);
  const heard = [...history, ...recalledHistory, ...(reading?.history ?? [])].flatMap(({ turnNumber, perceptions }) => {
    // A visible opening has excerpts, not a signed exchange with a speaker.
    if (turnNumber === 0 || turnNumber >= prior || turnNumber < state.lwnPrevious?.turnNumber) return [];
    return perceptions.filter(p => p.shared).map(p => historyExcerpt(p, 'observed', 'performance'))
      .filter(Boolean).map(words => ({ turnNumber, words }));
  });
  if (!heard.length) return;
  const call = tool('call_out', '重新招呼过去当面听见的人。at 填本人经历中的楼号，quote 从那人给你看的言行中摘出能认出他的原段，不用耳语。'
    + 'performance 只写这次你确实做给玩家看的言行，不代答。喊了不保证他还在或能听见。', { at: string, quote: string, performance: string });
  const view = { ...packet, tools: [...packet.tools, call] };
  if (!fitsContent(view, content, budget)) return;
  function address({ at, quote, performance }) {
    requireLwn(performance.trim() && performance.isWellFormed() && quote.trim() && quote.isWellFormed(), 'LWN_TOOL');
    const matches = heard.filter(row => String(row.turnNumber) === at && row.words.includes(quote));
    if (matches.length !== 1) return;
    const [{ turnNumber, words }] = matches;
    const key = { branchId, turnNumber };
    const original = store.readTurnByNumber(key);
    requireLwn(original?.branchId === branchId && original.turnNumber === turnNumber && !original.hiddenFromContext
      && Number.isSafeInteger(original.revision), 'LWN_STALE_SOURCE');
    checkSource(original, work);
    const lines = original.trace.lwn.sources;
    const candidates = lines.filter(s => sharedPerformance(s, owner, state.locationId)
      && original.narrativeText.slice(s.start, s.end) === words);
    if (candidates.length !== 1) return;
    const [line] = candidates;
    const id = line.author;
    const receivers = [owner, id];
    verifyReceipts(store, work, original, receivers);
    const calledFrom = presentPair(store, work, state, original, owner, id);
    if (!calledFrom) return;
    const voice = printedVoices(original).find(v => v.start === line.start);
    const person = voice && findHeardSpeaker(ports, branch, original, voice.from);
    if (!work.nameOf(id) && person?.meeting.id !== id) return;
    function verify() {
      requireLwn(isDeepStrictEqual(original, store.readTurnByNumber(key))
        && isDeepStrictEqual(calledFrom, presentPair(store, work, state, original, owner, id)), 'LWN_STALE_SOURCE');
      verifyReceipts(store, work, original, receivers);
    }
    const inReplyTo = { turnNumber, revision: original.revision, index: lines.indexOf(line), calledFrom };
    return { person, verify, notes: { circle: true, receivers, inReplyTo } };
  }
  return { view, address };
}

// Compare new drafts only. The actual text and verification of earlier
// receipts retain their original spelling and line breaks.
function whisperLine(text) {
  return text.split(/[\r\n\u2028\u2029]/u).map(line => line.trim()).join('');
}

const quotationPairs = ['“”', '‘’', '「」', '『』', '""', "''"];
function repeatsPrivateLine(text, original) {
  if (text.includes(original)) return true;
  // A sentence end can sit outside the closing quote. Never match an
  // unquoted fragment or discard punctuation inside the sentence.
  const quoted = value => quotationPairs.some(([open, close]) => value.startsWith(open) && value.endsWith(close));
  const includesQuote = value => quotationPairs.some(([open, close]) => text.includes(open + value + close));
  const pair = quoted(original);
  const line = pair ? original.slice(1, -1) : original;
  if (pair && line && includesQuote(line)) return true;
  let end = line.length;
  while (end && '。！？.!?…'.includes(line[end - 1])) end--;
  if (!end || end === line.length) return false;
  const phrase = line.slice(0, end);
  if (includesQuote(phrase)) return true;
  // The private original itself can have its punctuation outside the
  // quotes. Move that exact suffix inside only the outermost pair.
  if (pair || phrase.length <= 2 || !quoted(phrase)) return false;
  const inner = phrase.slice(1, -1);
  const suffix = line.slice(end);
  return includesQuote(inner) || includesQuote(inner + suffix);
}

function separateDraft(words, performance, keep) {
  if (!separateWords(words, performance, keep)) return false;
  const visible = whisperLine(performance);
  const spoken = whisperLine(words);
  if (repeatsPrivateLine(visible, spoken)) return false;
  if (!keep?.trim()) return true;
  const note = whisperLine(keep);
  return !repeatsPrivateLine(spoken, note) && !repeatsPrivateLine(visible, note);
}

// Only a fresh performance can travel back, never the player's line or
// the rest of the old audience. Nobody has to address the player first.
export function offerReply(ports, branch, packet, content, tool) {
  const { store, work, budget } = ports;
  const { actorId: owner } = packet;
  const { state, branchId } = branch;
  const { locationId } = state;
  const page = JSON.parse(content).history.at(-1);
  const turnNumber = page?.turnNumber;
  if (!turnNumber || turnNumber > state.turn || turnNumber < state.lwnPrevious?.turnNumber) return;
  const heard = page.perceptions.filter(p => p.shared)
    .map(p => historyExcerpt(p, 'observed', 'performance')).filter(words => words !== undefined);
  if (!heard.length) return;
  const key = { branchId, turnNumber };
  const last = store.readTurnByNumber(key);
  if (!last || last.hiddenFromContext) return;
  requireLwn(last.branchId === branchId && last.turnNumber === turnNumber && Number.isSafeInteger(last.revision), 'LWN_STALE_SOURCE');
  checkSource(last, work);
  const paused = turnNumber !== state.turn;
  if (paused && !stillHere(store, work, state, last, owner)) return;
  const { sources } = last.trace.lwn;
  const voices = new Map(printedVoices(last).map(v => [v.start, v]));
  const heardWords = new Set(heard);
  const choices = [];
  for (const [index, source] of sources.entries()) {
    const id = source.author;
    if (!sharedPerformance(source, owner, locationId) || paused && !stillHere(store, work, state, last, id)) continue;
    const words = last.narrativeText.slice(source.start, source.end);
    if (!heardWords.has(words)) continue;
    const voice = voices.get(source.start);
    if (voice ? voice.author !== id : !work.nameOf(id) || !here(state, id)) continue;
    choices.push({ id, index, words, from: voice?.from });
  }
  if (!choices.length) return;
  const distinct = heard.length > 1;
  const observing = packet.tools.some(t => t.name === 'show_up');
  const speech = tool('say_aloud', observing
    ? '回应上次亲耳听见的人。只写给他和玩家看的动作或话，不带私话，不代答。独自露面用 show_up。'
    : '如果你在当面回应上次亲耳听到的人，用这个把你自己的动作或话给那个人和玩家看。只写这段公开表演，不带玩家私话，不写对方反应。只对玩家回应仍直接写正文。',
    { performance: string, ...(distinct && { quote: { ...string, description: '从上次亲耳听到的那个人的话或动作中原样摘出能认出他的一段。' } }) });
  const tools = [...packet.tools, speech];
  if (!fitsContent({ ...packet, tools }, content, budget)) return;
  packet.tools = tools;
  let addressee;
  function verify() {
    const original = store.readTurnByNumber(key);
    requireLwn(original?.branchId === branchId && original.turnNumber === turnNumber && !original.hiddenFromContext
      && isDeepStrictEqual(original, last), 'LWN_STALE_SOURCE');
    const ids = addressee ? [owner, addressee] : [owner];
    if (paused) requireLwn(ids.every(id => stillHere(store, work, state, original, id)), 'LWN_STALE_SOURCE');
    verifyReceipts(store, work, original, ids);
  }
  // Extend the existing relay only when the speaker can still see the page.
  // Don't displace a reading, a voice label or the established name route.
  function invite(view, delivered) {
    if (!isDeepStrictEqual(JSON.parse(delivered).history.at(-1), page)) return view;
    const named = view.tools.find(t => t.name === 'relay');
    const { keep } = view.tools.find(t => t.name === 'say_aloud').parameters.properties;
    const describe = '确需对方当场自己回应才用。quote 摘出上次亲耳听见、能唯一认出说话人的原话或动作。'
      + (named ? '也可改用 to 填你认识的唯一称呼。两者只填一个。' : '')
      + 'performance 只写你给对方和玩家看的言行，不转发私话，不代答。';
    const relay = tool('relay', describe, { ...(named && { to: string }), quote: string, performance: string, ...(keep && { keep }) },
      named ? ['performance'] : ['quote', 'performance']);
    const tools = named ? view.tools.map(t => t === named ? relay : t) : [...view.tools, relay];
    const offer = { ...view, tools };
    return fitsContent(offer, view.messages[0].content, budget) ? offer : view;
  }
  // Use only room left after the reader's existing actions. In particular,
  // answering under one's breath never displaces a look or a choice to leave.
  function offerWhisper(view) {
    const content = view.messages[0].content;
    const latest = JSON.parse(content).history.at(-1);
    if (latest?.turnNumber !== turnNumber) return view;
    const shown = latest.perceptions.filter(p => p.shared)
      .map(p => historyExcerpt(p, 'observed', 'performance')).filter(words => words !== undefined);
    if (!isDeepStrictEqual(shown, heard)) return view;
    const { properties, required } = view.tools.find(t => t.name === 'say_aloud').parameters;
    const whisper = tool('whisper', '只让上次听见的那个人听到。performance 写玩家也能看见的举动，words 另写你悄声说的原话，不写心思或对方反应。',
      { ...properties, words: string }, [...required, 'words']);
    const offer = { ...view, tools: [...view.tools, whisper] };
    return fitsContent(offer, content, budget) ? offer : view;
  }
  function address({ performance, quote, words, keep }, delivered, ask) {
    if (!performance.trim() || !performance.isWellFormed()) return;
    if (words !== undefined && (ask || !separateDraft(words, performance, keep))) return;
    const latest = JSON.parse(delivered).history.at(-1);
    if (!isDeepStrictEqual(latest, page)) return;
    if ((distinct || ask) && (!quote?.trim() || !quote.isWellFormed() || heard.filter(words => words.includes(quote)).length !== 1)) return;
    const matches = choices.filter(p => !quote || p.words.includes(quote));
    if (matches.length !== 1) return;
    const { id, from, index } = matches[0];
    const person = from && resolveHeardVoice(ports, branch, last, from, ask);
    if (from && person?.meeting.id !== id) return;
    addressee = id;
    verify();
    return { person, notes: { circle: true, receivers: [owner, id], ...(ask && { address: [id] }),
      ...(words !== undefined && { whisper: words }), inReplyTo: { turnNumber, revision: last.revision, index } } };
  }
  return { verify, address, invite, offerWhisper };
}

export async function performRelay({ work }, request, sources, owner, { to, performance }, write, tool, notes) {
  requireLwn(performance.trim() && performance.isWellFormed(), 'LWN_EMPTY');
  const { contact } = request;
  const state = contact.nextState;
  const { locationId } = state;
  const first = { origin: 'story', author: owner, start: 0, end: performance.length, kind: 'performance',
    public: false, receivers: [owner], locationId, ...notes };
  sources.push(first);
  const initial = { text: performance, sources, status: 'completed' };
  const id = work.relay.resolve(owner, to);
  if (!id || !work.nameOf(id) || !here(state, id)) return initial;
  const name = work.nameOf(id);
  const previous = request.verifyContact;
  let left = false;
  request.verifyContact = () => {
    previous();
    requireLwn(work.relay.resolve(owner, to) === id && work.nameOf(id) === name && state.locationId === locationId
      && here(state, owner) && (left ? !state.present.includes(id) && state.actors[id].locationId === null : here(state, id)),
    'LWN_STALE_SOURCE');
  };
  first.receivers.push(id);
  first.relayTo = to;
  const current = projectSources([first], id, '', performance, work);
  if (work.experiment !== 'preview') current[0].author = work.relay.label(id, owner) ?? '对面的人';
  const reply = await write(id, answer, [tool('silence', '完全没有可见回应。', {}),
    tool('leave_scene', '确已离开，写完整的当面表演。', { performance: string })], { self: { id, name }, current });
  if (reply.name === 'silence') return initial;
  const text = performance + '\n\n';
  if (reply.name === 'leave_scene') {
    const exit = reply.args.performance;
    requireLwn(exit.trim() && exit.isWellFormed(), 'LWN_EMPTY');
    const result = contact.leave({ text, sources, actorId: id, relayFrom: owner }, exit, reply.args, true);
    left = true;
    return { ...result, status: 'completed' };
  }
  sources.push({ origin: 'story', author: id, kind: 'performance', start: text.length, end: text.length + reply.text.length,
    public: false, receivers: [owner, id], locationId, ...reply.notes });
  return { text: text + reply.text, sources, status: 'completed' };
}
