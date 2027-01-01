import { randomBytes, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { checkSource, projectSources } from './experience.mjs';
import { contactMode, guestReceiptMode, guestWitnessMode, lwnMode, requireLwn } from './work.mjs';
import { matchesExperience, matchesReorderedClues } from './retrieval.mjs';

export function localStimuli(sources, locationId) {
  const lastMove = sources.findLastIndex(s => s.origin === 'input' && s.destinationId !== undefined);
  if (lastMove >= 0) requireLwn(sources[lastMove].destinationId === locationId, 'LWN_ENCOUNTER');
  return sources.slice(lastMove + 1).filter(s => s.origin === 'input' && s.public
    && s.locationId === locationId && s.author === 'player');
}

// Only the scene projection gets the transient refs. Keep the signed rows themselves untouched.
export function indexStimuli(local, current) {
  requireLwn(local.length === current.length, 'LWN_ENCOUNTER');
  const prefix = randomBytes(6).toString('base64url');
  const refs = new Map();
  for (const [i, source] of local.entries()) {
    const ref = prefix + '.' + (i + 1);
    current[i].ref = ref;
    refs.set(ref, source);
  }
  return refs;
}

function signedStimuli(sources, locationId, refs, stimulus) {
  const keys = Array.isArray(stimulus) ? stimulus : [stimulus];
  requireLwn(keys.length && keys.every(key => typeof key === 'string' && key.trim() && key.isWellFormed()), 'LWN_TOOL');
  const local = localStimuli(sources, locationId);
  const indexed = [...refs.values()];
  requireLwn(indexed.length === local.length && local.every((row, i) => row === indexed[i]), 'LWN_STALE_SOURCE');
  const start = local.indexOf(refs.get(keys[0]));
  if (start < 0 || start + keys.length > local.length) return new Set();
  const first = local[start];
  for (const [i, key] of keys.entries()) {
    const row = local[start + i];
    if (refs.get(key) !== row || (i && row.start !== local[start + i - 1].end)
      || row.receivers.length !== first.receivers.length
      || !row.receivers.every((id, n) => id === first.receivers[n])) return new Set();
  }
  return new Set(local.slice(start, start + keys.length));
}

// Match whole signed segments. A gap may contain a private thought or a different audience.
function heardByGuest(work, sources, input, stimulus, locationId) {
  const local = locationId !== undefined;
  const visible = local ? localStimuli(sources, locationId) : sources.filter(s => s.origin === 'input' && s.public);
  if (stimulus === undefined) return new Set(visible.length === 1 ? visible : []);
  let match;
  for (const [i, first] of visible.entries()) {
    const end = first.start + stimulus.length;
    if (first.end > end || !input.startsWith(stimulus, first.start)) continue;
    let last = i;
    if (local || work.experiment === 'p2b2r2') {
      while (visible[last].end < end) {
        const next = visible[last + 1];
        if (!next || next.start !== visible[last].end || next.receivers.length !== first.receivers.length
          || !next.receivers.every((id, n) => id === first.receivers[n])) break;
        last++;
      }
    }
    if (visible[last].end !== end) continue;
    requireLwn(!match, 'LWN_ENCOUNTER');
    match = new Set(visible.slice(i, last + 1));
  }
  requireLwn(match, 'LWN_ENCOUNTER');
  return match;
}

export function firstMeeting(work, branch, sources, input, text, { excerpt, stimulus }, audience, refs, joint = false) {
  const scene = sources.at(-1);
  requireLwn(scene?.origin === 'story' && scene.author === 'public' && excerpt.trim(), 'LWN_ENCOUNTER');
  const part = text.slice(scene.start, scene.end);
  const offset = part.indexOf(excerpt);
  requireLwn(offset >= 0 && offset === part.lastIndexOf(excerpt), 'LWN_ENCOUNTER');
  const start = scene.start + offset;
  const end = start + excerpt.length;
  const id = 'guest:' + randomUUID();
  requireLwn(!work.nameOf(id), 'LWN_ENCOUNTER');
  if (scene.locationId !== undefined || contactMode(work.experiment)) {
    requireLwn(scene.locationId && scene.public && scene.receivers.length === audience.length
      && audience.every(id => scene.receivers.includes(id)), 'LWN_ENCOUNTER');
  }
  let matches, guestReceipt;
  if (guestReceiptMode(work.experiment)) {
    matches = stimulus === undefined ? new Set() : signedStimuli(sources, scene.locationId, refs, stimulus);
    guestReceipt = stimulus === undefined ? 'omitted' : matches.size ? 'granted' : 'invalid';
    requireLwn(!joint || guestReceipt !== 'invalid', 'LWN_ENCOUNTER');
  } else matches = heardByGuest(work, sources, input, stimulus, scene.locationId);
  const delivered = sources.slice(0, -1).map(s => matches.has(s)
    ? { ...s, receivers: [...s.receivers, id] } : s);
  if (start > scene.start) delivered.push({ ...scene, end: start });
  delivered.push({ ...scene, start, end, author: id, kind: 'performance', receivers: [...audience, id] });
  if (end < scene.end) delivered.push({ ...scene, start: end });
  return { sources: delivered, encounter: { id, turnNumber: branch.state.turn + 1 }, ...(guestReceipt && { guestReceipt }) };
}

export function resolveMeeting(store, work, branch, reference) {
  const { id, turnNumber } = reference ?? {};
  requireLwn(typeof id === 'string' && Number.isSafeInteger(turnNumber) && turnNumber > 0
    && turnNumber <= branch.state.turn && Object.keys(reference).length === 2, 'LWN_ENCOUNTER');
  const turn = store.readTurnByNumber({ branchId: branch.branchId, turnNumber });
  requireLwn(turn && !turn.hiddenFromContext && turn.trace?.lwn?.encounter?.id === id, 'LWN_ENCOUNTER');
  checkSource(turn, work);
  const perceptions = projectSources(turn.trace.lwn.sources, id, turn.inputText, turn.narrativeText, work);
  requireLwn(perceptions.some(p => p.relation === 'own'), 'LWN_ENCOUNTER');
  return { id, turnNumber, perceptions };
}

// A leading space is outside validActor's trimmed ID domain. This viewer is never a cast member.
export function meetingIndex(locationId) {
  return ' lwn:meeting:' + locationId;
}

const sessions = new WeakMap();

function tailClues(current) {
  const clues = [];
  let room = 256;
  for (let i = current.length - 1; i >= 0 && room > 0; i--) {
    const { excerpt } = current[i];
    let start = Math.max(0, excerpt.length - room);
    if (start && excerpt.codePointAt(start - 1) > 0xffff) start++;
    clues.unshift({ excerpt: excerpt.slice(start) });
    room -= excerpt.length - start + 1;
  }
  return clues;
}

function preview(clues, text, matches) {
  let first;
  // Each matching pair of anchors fits in 16 UTF-16 units, including astral characters.
  for (let start = 0; start < text.length; start += 480) {
    if (start && text.codePointAt(start - 1) > 0xffff) start++;
    let end = Math.min(start + 512, text.length);
    if (text.codePointAt(end - 1) > 0xffff) end--;
    const excerpt = text.slice(start, end);
    first ??= excerpt;
    if (matches(clues, excerpt)) return { excerpt, matched: true };
    if (end === text.length) break;
  }
  return { excerpt: first, matched: false };
}

export function performancesAt(turn, id, locationId) {
  return turn.trace.lwn.sources.filter(s => s.author === id && s.origin === 'story' && s.kind === 'performance'
    && s.public && s.locationId === locationId && s.receivers.includes(id));
}

export function signedProjection(store, turn, work, actorId) {
  const { branchId, turnNumber } = turn;
  const expected = projectSources(turn.trace.lwn.sources, actorId, turn.inputText, turn.narrativeText, work);
  const seen = store.readVisibleTurn({ branchId, turnNumber, viewer: { role: 'actor', actorId } });
  requireLwn(expected.length && seen?.turnNumber === turnNumber && isDeepStrictEqual(seen.perceptions, expected), 'LWN_STALE_SOURCE');
  return expected;
}

function candidate(session, n) {
  const { store, work, branch, locationId, audience } = session;
  const { branchId } = branch;
  if (n < 1 || n > branch.state.turn) return;
  const turn = store.readTurnByNumber({ branchId, turnNumber: n });
  if (!turn || turn.hiddenFromContext) return;
  const { encounter, appearance } = turn.trace?.lwn ?? {};
  const reference = encounter ?? appearance;
  if (!reference || reference.turnNumber > n || !!encounter !== (reference.turnNumber === n)) return;
  const { id, turnNumber } = reference;
  const rows = performancesAt(turn, id, locationId).filter(row => {
    const shared = audience.length ? audience.every(actor => row.receivers.includes(actor)) : row.receivers.every(actor => actor === id);
    return session.personal ? !shared : shared;
  });
  if (!rows.length) return;
  const first = encounter ? turn : store.readTurnByNumber({ branchId, turnNumber });
  if (!first || first.hiddenFromContext || first.trace?.lwn?.encounter?.id !== id
    || first.trace.lwn.encounter.turnNumber !== turnNumber || !performancesAt(first, id, locationId).length) return;
  checkSource(turn, work);
  if (first !== turn) checkSource(first, work);
  let proof;
  if (guestWitnessMode(work.experiment)) {
    requireLwn(turn.branchId === branchId && turn.turnNumber === n && first.branchId === branchId
      && first.turnNumber === turnNumber, 'LWN_STALE_SOURCE');
    if (session.personal || session.selected?.id === id) {
      const expected = signedProjection(store, first, work, id);
      if (session.selected?.id === id) requireLwn(isDeepStrictEqual(session.selected.perceptions, expected), 'LWN_STALE_SOURCE');
      if (session.personal) {
        const index = projectSources(performancesAt(turn, id, locationId), 'public', turn.inputText, turn.narrativeText, work);
        const signed = store.readVisibleTurn({ branchId, turnNumber: n, viewer: { role: 'actor', actorId: meetingIndex(locationId) } });
        requireLwn(signed?.turnNumber === n && isDeepStrictEqual(signed.perceptions, index), 'LWN_STALE_SOURCE');
        proof = { first: expected, index, ...(first !== turn && { performance: signedProjection(store, turn, work, id) }) };
      }
    }
  }
  // Reuse the bounded set of verified rows for a second pass, never another index query.
  return matches => {
    let display;
    for (const row of rows) {
      const piece = preview(session.clues, turn.narrativeText.slice(row.start, row.end), matches);
      if (!display || piece.matched) display = piece;
      if (piece.matched) break;
    }
    return { reference, n, ...display, turnId: turn.turnId, firstId: first.turnId, proof };
  };
}

function selectEntries(session, numbers) {
  const matches = [], recent = [], retry = [];
  const allowReordered = lwnMode(session.work.experiment).encounterClues;
  session.matcher = matchesExperience;
  function collect(entry) {
    if (matches.some(row => row.reference.id === entry.reference.id)) return;
    if (entry.matched) matches.push(entry);
    else if (!session.personal && entry.n > session.branch.state.turn - 8
      && !recent.some(row => row.reference.id === entry.reference.id)) recent.push(entry);
  }
  for (const n of numbers) {
    const read = candidate(session, n);
    if (!read) continue;
    collect(read(session.matcher));
    if (matches.length === 2) break;
    if (allowReordered && !matches.length) retry.push(read);
  }
  // Offers fit as a group. Mixing in a weaker hit could evict an existing match.
  if (!matches.length && retry.length) {
    session.matcher = matchesReorderedClues;
    for (const read of retry) {
      collect(read(session.matcher));
      if (matches.length === 2) break;
    }
  }
  const others = recent.filter(row => !matches.some(hit => hit.reference.id === row.reference.id));
  session.entries = [...matches, ...others].slice(0, 2).map(row => ({ ...row, ref: randomUUID() }));
}

// The player can recall a local performance that the current audience cannot replay together.
export function personalChoices(store, work, branch, inputText) {
  const { state, branchId } = branch;
  if (!state.lwnMeetings?.length) return;
  const clues = tailClues([{ excerpt: inputText }]);
  const session = { store, work, branch, locationId: state.locationId, audience: state.present, clues, personal: true };
  const hits = store.recallWitness({ branchId, actorId: meetingIndex(state.locationId), query: clues[0].excerpt,
    windowStart: state.turn + 1, beforeTurn: state.turn + 1 });
  selectEntries(session, hits.slice(0, 2).map(hit => hit.turn));
  if (!session.entries.length) return;
  const choices = Object.freeze(session.entries.map(({ ref, excerpt }) => Object.freeze({ ref, excerpt })));
  sessions.set(choices, session);
  return choices;
}

export function indicatedChoice(choices, { row, choice }, inputText, refs) {
  const session = sessions.get(choices);
  const entry = session?.entries.find(item => item.ref === choice.ref);
  const visible = [...refs];
  const indicatedBy = visible.find(([, source]) => source === row)?.[0];
  requireLwn(session?.personal && !session.indicated && entry && indicatedBy && row.locationId === session.locationId, 'LWN_ENCOUNTER');
  const supported = matches => visible.some(([, source]) => matches([entry], inputText.slice(source.start, source.end)));
  requireLwn(supported(matchesExperience) || (lwnMode(session.work.experiment).encounterClues && supported(matchesReorderedClues)),
    'LWN_ENCOUNTER');
  const ref = randomUUID();
  const scene = Object.freeze([Object.freeze({ ref, indicatedBy })]);
  sessions.set(scene, { ...session, entries: [{ ...entry, ref }], indicated: row });
  // The scene now revalidates this source through commit. Keep the other player hints as dependencies.
  session.entries = session.entries.filter(item => item !== entry);
  return scene;
}

function localChoices(store, work, branch, audience, current, { locationId, requireMatch }) {
  requireLwn(locationId && audience.every(id => work.nameOf(id)), 'LWN_ENCOUNTER');
  const session = { store, work, branch, audience: [...audience], locationId, clues: tailClues(current) };
  const head = branch.state.turn;
  const refs = branch.state.lwnMeetings ?? [];
  const numbers = new Set(refs.map(row => row.turnNumber).reverse());
  const query = session.clues.map(row => row.excerpt).join(' ');
  if (query && refs.length === 32 && refs[0].turnNumber > 1) {
    const hits = store.recallWitness({ branchId: branch.branchId, actorId: meetingIndex(locationId),
      query, windowStart: refs[0].turnNumber, beforeTurn: head + 1 });
    for (const hit of hits) numbers.add(hit.turn);
  }
  selectEntries(session, numbers);
  if (requireMatch && !session.entries.some(entry => entry.matched)) return;
  const choices = Object.freeze(session.entries.map(({ ref, excerpt }) => Object.freeze({ ref, excerpt })));
  sessions.set(choices, session);
  return choices;
}

export function verifyMeetingChoices(choices, commit) {
  const session = sessions.get(choices);
  requireLwn(session, 'LWN_ENCOUNTER');
  if (commit) {
    const { store, branch, locationId, appearance } = commit;
    requireLwn(store === session.store && branch === session.branch && locationId === session.locationId, 'LWN_ENCOUNTER');
    if (appearance) requireLwn(session.selected?.id === appearance.id
      && session.selected.turnNumber === appearance.turnNumber, 'LWN_ENCOUNTER');
  }
  for (const entry of session.entries) {
    const now = candidate(session, entry.n)?.(session.matcher);
    requireLwn(now && now.turnId === entry.turnId && now.firstId === entry.firstId
      && now.reference.id === entry.reference.id && now.excerpt === entry.excerpt
      && (!session.personal || (now.matched && now.reference.turnNumber === entry.reference.turnNumber
        && isDeepStrictEqual(now.proof, entry.proof))), 'LWN_STALE_SOURCE');
  }
  return session.selected;
}

export function meetingChoices(store, work, branch, audience, current, scope) {
  if (scope !== undefined) return localChoices(store, work, branch, audience, current, scope);
  requireLwn(!contactMode(work.experiment), 'LWN_ENCOUNTER');
  const matches = [];
  const recent = [];
  const refs = branch.state.lwnMeetings ?? [];
  for (let i = refs.length - 1; i >= 0; i--) {
    const { reference, turnNumber } = refs[i];
    const { id } = reference;
    if (matches.some(row => row.reference.id === id)) continue;
    const turn = store.readTurnByNumber({ branchId: branch.branchId, turnNumber });
    if (!turn || turn.hiddenFromContext) continue;
    checkSource(turn, work);
    const original = turn.trace.lwn.sources.find(s => s.author === id && s.public);
    if (!original || !audience.every(actor => original.receivers.includes(actor))) continue;
    const first = reference.turnNumber === turnNumber ? turn
      : store.readTurnByNumber({ branchId: branch.branchId, turnNumber: reference.turnNumber });
    if (first?.hiddenFromContext || first?.trace?.lwn?.encounter?.id !== id) continue;
    checkSource(first, work);
    const excerpt = turn.narrativeText.slice(original.start, original.end).slice(0, 512);
    const choice = { reference, excerpt };
    if (matchesExperience(current, excerpt)) matches.push(choice);
    else if (turnNumber > branch.state.turn - 8 && !recent.some(row => row.reference.id === id)) recent.push(choice);
    if (matches.length === 2) break;
  }
  const others = recent.filter(row => !matches.some(hit => hit.reference.id === row.reference.id));
  return [...matches, ...others].slice(0, 2).map(row => ({ ...row, ref: randomUUID() }));
}

export function resumeMeeting(store, work, branch, choices, args, sources, inputText, refs) {
  const session = sessions.get(choices);
  const local = contactMode(work.experiment) || sources.some(s => s.locationId !== undefined);
  if (local || session) {
    requireLwn(session && (!session.personal || session.indicated) && !session.selected && session.store === store && session.work === work
      && session.branch === branch, 'LWN_ENCOUNTER');
    verifyMeetingChoices(choices);
  }
  const choice = (session?.entries ?? choices).find(row => row.ref === args.ref);
  const signed = guestReceiptMode(work.experiment);
  requireLwn(choice && (signed || typeof args.stimulus === 'string'), 'LWN_ENCOUNTER');
  const stimuli = signed ? signedStimuli(sources, session.locationId, refs, args.stimulus)
    : heardByGuest(work, sources, inputText, args.stimulus, session?.locationId);
  requireLwn(stimuli.size && (!session?.indicated || stimuli.has(session.indicated)), 'LWN_ENCOUNTER');
  const meeting = resolveMeeting(store, work, branch, choice.reference);
  if (session) session.selected = guestWitnessMode(work.experiment) ? meeting : choice.reference;
  return { meeting, sources: sources.map(s => stimuli.has(s) ? { ...s, receivers: [...s.receivers, meeting.id] } : s) };
}
