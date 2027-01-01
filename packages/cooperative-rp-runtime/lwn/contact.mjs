import { randomBytes, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { checkSource, playerHistory, projectSources, responseScope } from './experience.mjs';
import { circleSpeaker, deliveredPrivately, departureView, performanceGap, privateInput, relayWitness } from './outside.mjs';
import { rememberedPlaces } from './places.mjs';
import { travel } from './flow.mjs';
import { recentGuest } from './guest-contact.mjs';
import { lwnMode, requireLwn } from './work.mjs';

export const contactInstruction = 'contacts 是这次能指认的人，here 在眼前，departed 是刚见其离开，previous 是上次离开原处时见过。'
  + '玩家明确执行了换场才在 action 上标注移动，下一段才到新处。邀请、打算、走到门边或没跟上都留在原处。私下说的话务必填 to；无法确认对象就不交出该段。';

export const addressInstruction = '当众点名、道谢或问路仍是公开的。明确在对谁说时，可只在最后对他说的那句 speech 填 address，不必逐段填。to 只用于旁人听不到的私话。';

export { performanceGap };

function validPlace(name, preview = false) {
  return typeof name === 'string' && name.trim() && name === name.trim() && (preview || name.length <= 80) && name.isWellFormed();
}

function freshLocation(work) {
  const id = randomUUID();
  requireLwn(!work.authoredSite?.(id), 'LWN_MOVEMENT');
  return id;
}

export function proposedPlace(work, name, excerpt) {
  if (!validPlace(name, work.experiment === 'preview') || !excerpt.includes(name)) return;
  return { destinationId: freshLocation(work), destination: name };
}

// Only a confirmed description of a newly published scene, not an address
// that can resolve or open an existing place.
export function improvisedStop(work, name) {
  if (work.experiment !== 'preview' || !validPlace(name, true) || work.reservedSite(name)
    || name.includes('\0') || name === '途中') return;
  return { destinationId: freshLocation(work), destination: name };
}

export function describedPlace(work, name) {
  const stop = improvisedStop(work, name);
  if (stop) return { ...stop, storyPlace: true, described: true };
}

function newPlace(work, name, excerpt) {
  const place = proposedPlace(work, name, excerpt);
  requireLwn(place, 'LWN_MOVEMENT');
  return place;
}

function sameConversation(selected, locationId, audience, allowAction) {
  return selected.every((row, i) => {
    const action = allowAction && row.kind === 'action' && !Object.hasOwn(row, 'destinationId');
    return row.public && (row.kind === 'speech' || action) && row.locationId === locationId
      && row.receivers.length === audience.length && row.receivers.every((id, n) => id === audience[n])
      && (!i || selected[i - 1].end === row.start);
  });
}

export function continuousAddress(selected, locationId, audience, allowAction) {
  if (!sameConversation(selected, locationId, audience, allowAction)) return;
  let target;
  for (const row of selected) {
    if (!row.address) continue;
    if (Array.isArray(row.address) || (target && target !== row.address)) return;
    target = row.address;
  }
  return target;
}

// A whisper to someone else does not take away the addressee's public reply.
export function addressAfterWhisper(selected, locationId, audience) {
  const lastPrivate = selected.findLastIndex(row => !row.public);
  if (lastPrivate < 0 || selected.some((row, i) => row.locationId !== locationId || row.destinationId
    || row.kind === 'attempt' || (i && selected[i - 1].end !== row.start))) return;
  const target = continuousAddress(selected.slice(lastPrivate + 1), locationId, audience, true);
  if (target && audience.includes(target) && responseScope(selected, target, audience).public) return target;
}

// Only a player conversation can start a relay. Prior hints and arrivals still resolve one person.
export function continuousPair(selected, locationId, audience, directedExchange = false, jointDialogue = false) {
  if (!sameConversation(selected, locationId, audience, true)) return;
  let pair;
  const groups = [];
  for (const { kind, address } of selected) {
    if (!address) continue;
    if (!directedExchange && kind !== 'speech') return;
    if (Array.isArray(address)) {
      // The first joint question supersedes earlier individual turns to its own members only.
      if (jointDialogue && !pair && groups.length && groups.every(id => address.includes(id))
        && selected.every(row => !row.address || row.kind === 'speech')) groups.length = 0;
      if (groups.length || (pair && !isDeepStrictEqual(pair, address))) return;
      pair = address;
    } else {
      if (pair && (!directedExchange || !pair.includes(address))) return;
      if (address !== groups.at(-1)) groups.push(address);
      if (groups.length > 2 && (!jointDialogue || pair)) return;
    }
  }
  // A joint greeting can narrow to one member, but cannot start a second relay.
  if (pair) return groups.length === 0 ? pair : groups.length === 1 ? groups[0] : undefined;
  if (groups.length === 2) return groups;
}

// A destination is a witnessed edge, never a lookup by a person's name or current whereabouts.
export function createContact(store, work, branch, inputText) {
  const { publicAddress, pairedAddress, contactReturn, compactEntry, journey, playerFocus, exchange, perspective,
    privateContact, sharedRoute, placeChoice, entryProtocol, guestContact, personalInbox, play, theatreStage, theatreReunion } = lwnMode(work.experiment);
  const prefix = compactEntry && randomBytes(6).toString('base64url');
  const { state, branchId } = branch;
  const nextState = { ...state, actors: { ...state.actors } };
  const contacts = [];
  const refs = new Map();
  const evidence = new Set();
  const departures = new Map();
  const sites = journey && !theatreStage ? rememberedPlaces(store, work, branch, inputText, prefix) : undefined;
  let crossing, indication, recognition, pursuit;
  function readTurn(turnNumber, optional = false) {
    const turn = store.readTurnByNumber({ branchId, turnNumber });
    if (optional && !journey && (!turn || turn.hiddenFromContext)) return;
    requireLwn(turn && (optional || !turn.hiddenFromContext) && (!contactReturn || (turn.branchId === branchId && turn.turnNumber === turnNumber)),
      'LWN_STALE_SOURCE');
    if (turn.hiddenFromContext) return;
    checkSource(turn, work);
    if (!optional) evidence.add(turnNumber);
    return turn;
  }
  function read(turnNumber, optional) {
    return readTurn(turnNumber, optional)?.trace.lwn.sources;
  }
  function add(id, scope, departure) {
    const ref = compactEntry ? prefix + '.p' + (contacts.length + 1) : randomUUID();
    refs.set(ref, { id, scope, departure });
    contacts.push({ ref, name: work.nameOf(id), scope, ...(departure?.leading && { leading: true }) });
  }
  for (const id of state.present) add(id, 'here');
  const recent = guestContact && state.turn ? recentGuest(store, work, branch, readTurn) : undefined;
  let privateMeeting;
  if (recent) {
    const ref = prefix + '.recent';
    refs.set(ref, { id: recent.meeting.id, scope: 'recent' });
    contacts.push({ ref, scope: 'recent', excerpt: recent.excerpt });
  }
  function observe(ref) {
    const person = refs.get(ref);
    requireLwn(person?.scope === 'here' && nextState.present.includes(person.id) && work.nameOf(person.id), 'LWN_TARGET');
    return person.id;
  }
  function waitFor(ref) {
    const person = refs.get(ref);
    requireLwn(person?.scope === 'departed' && person.departure.locationId === state.locationId
      && departures.has(person.id), 'LWN_TARGET');
    return person.id;
  }
  function privateRef(sources = []) {
    const speech = sources.find(s => s.origin === 'input' && s.author === 'player' && s.kind === 'speech');
    const id = speech?.receivers[0];
    if (!id || !work.nameOf(id) || !sources.every(s => s.public === false && s.locationId === state.locationId
      && s.receivers.length === 1 && s.receivers[0] === id && !s.transition && !Object.hasOwn(s, 'destinationId')
      && ((s.origin === 'input' && s.author === 'player') || (s.origin === 'story' && s.author === id)))) return;
    return contacts.find(c => c.scope === 'here' && refs.get(c.ref).id === id)?.ref;
  }
  function priorContact(turn) {
    const selected = turn.trace.lwn.sources.filter(s => s.origin === 'input');
    if (!selected.length || selected.some(s => s.author !== 'player' || s.transition || Object.hasOwn(s, 'destinationId'))) return;
    const audience = selected[0].receivers;
    const id = continuousAddress(selected, state.locationId, audience, true);
    if (!id || !audience.includes(id) || state.actors[id]?.locationId !== state.locationId || !work.nameOf(id)) return;
    const ref = contacts.find(c => c.scope === 'here' && refs.get(c.ref).id === id)?.ref;
    if (!ref) return;
    const active = store.getActiveBranchId();
    const { turnNumber, turnId } = turn;
    return { ref, turnNumber, include(history, loaded) {
      requireLwn(loaded.branchId === branchId && loaded.turnId === turnId
        && isDeepStrictEqual(selected, loaded.trace.lwn.sources.filter(s => s.origin === 'input')), 'LWN_STALE_SOURCE');
      verifyPrior = () => verify(history);
    } };
    function verify(history) {
      requireLwn(store.getActiveBranchId() === active, 'LWN_CHANGED');
      const current = readTurn(turnNumber, true);
      requireLwn(current && current.turnId === turnId && isDeepStrictEqual(history, playerHistory(current))
        && isDeepStrictEqual(selected, current.trace.lwn.sources.filter(s => s.origin === 'input')), 'LWN_STALE_SOURCE');
      const expected = projectSources(current.trace.lwn.sources, id, current.inputText, current.narrativeText, work);
      const seen = store.readVisibleTurn({ branchId, turnNumber, viewer: { role: 'actor', actorId: id }, beforeTurn: state.turn + 1 });
      requireLwn(expected.some(row => row.addressedToMe) && seen?.turnNumber === turnNumber
        && isDeepStrictEqual(seen.perceptions, expected), 'LWN_STALE_SOURCE');
    }
  }
  let previousPrivateTo, prior, verifyPrior;
  if (contactReturn && state.turn > (work.lifeStart ?? 0) && state.present.length) {
    const turn = readTurn(state.turn, true);
    previousPrivateTo = privateRef(turn?.trace.lwn.sources);
    if (previousPrivateTo) evidence.add(state.turn);
    else if (perspective && turn) prior = priorContact(turn);
  }
  function verifyWitness(actorId) {
    const { turnNumber, sourceIndex } = state.actors[actorId].lwnDeparture;
    departureView({ store, work, branch, actorId });
    const current = readTurn(turnNumber, true);
    const prior = departures.get(actorId);
    requireLwn(current && (!privateContact || current.turnId === prior.turnId)
      && isDeepStrictEqual(current.trace.lwn.sources[sourceIndex], prior.row), 'LWN_STALE_SOURCE');
    const route = state.actors[actorId].lwnDeparture.route;
    if (entryProtocol === 'flow1' && route) {
      const action = current.trace.lwn.sources[route.sourceIndex];
      requireLwn(prior.row.leading && isDeepStrictEqual(route, prior.row.route)
        && action?.origin === 'input' && action.author === 'player' && action.kind === 'attempt'
        && action.withActor === actorId && action.public && action.receivers.includes(actorId)
        && action.locationId === prior.row.locationId && action.toward === route.destinationId
        && route.sourceIndex < sourceIndex && isDeepStrictEqual(action, prior.action), 'LWN_STALE_SOURCE');
    }
  }
  if (journey && work.experiment !== 'preview') {
    // Queue order can change after a declined return. Select by the signed turn, before reading any archive rows.
    const local = (state.lwnAway ?? []).filter(id => state.actors[id]?.lwnDeparture?.locationId === state.locationId);
    const latest = local.reduce((n, id) => Math.max(n, state.actors[id].lwnDeparture.turnNumber), 0);
    for (const id of local) {
      const ref = state.actors[id].lwnDeparture;
      if (ref.turnNumber !== latest && !inputText.includes(work.nameOf(id))) continue;
      const turn = readTurn(ref.turnNumber, true);
      if (!turn) continue;
      const row = turn.trace.lwn.sources[ref.sourceIndex];
      requireLwn(row && row.leading === ref.leading, 'LWN_DEPARTURE');
      const action = ref.route && turn.trace.lwn.sources[ref.route.sourceIndex];
      departures.set(id, { row, turnId: turn.turnId, action });
      add(id, 'departed', { author: id, locationId: row.locationId, leading: row.leading === true && ref.turnNumber === state.turn });
    }
  } else if (!journey && state.lwnExitTurn === state.turn) {
    for (const source of read(state.turn)) {
      if (source.transition === 'leave' && source.locationId === state.locationId && source.destinationId
        && source.public && source.receivers.includes(source.author)) add(source.author, 'departed', source);
    }
  }
  let previous, previousProof;
  function leftBehind(edge) {
    return journey ? edge.receivers.filter(id => nextState.actors[id].locationId === edge.locationId) : edge.receivers;
  }
  // A private crossing has no public list of people left behind. Stage
  // checks the two personal receipts and its own return route instead.
  if (state.lwnPrevious && !theatreStage) {
    const { turnNumber, sourceIndex } = state.lwnPrevious;
    const turn = readTurn(turnNumber, journey);
    const sources = turn?.trace.lwn.sources;
    if (sources) {
      previous = sources[sourceIndex];
      requireLwn(previous?.author === 'player' && previous.destinationId === state.locationId, 'LWN_STALE_SOURCE');
      if (sharedRoute) previousProof = { turnId: turn.turnId, edge: previous };
      evidence.add(turnNumber);
      for (const id of leftBehind(previous)) add(id, 'previous');
    }
  }

  function clearDeparture(id) {
    const actor = { ...nextState.actors[id] };
    requireLwn(actor.lwnDeparture && nextState.lwnAway?.includes(id), 'LWN_DEPARTURE');
    delete actor.lwnDeparture;
    nextState.actors[id] = actor;
    nextState.lwnAway = nextState.lwnAway.filter(other => other !== id);
    if (!nextState.lwnAway.length) delete nextState.lwnAway;
    return actor;
  }

  // A private reunion must not use resolveReturn: that path broadcasts a performance.
  function rejoin(id, destination = nextState.locationId) {
    requireLwn(!nextState.present.includes(id) && nextState.actors[id]?.locationId === null, 'LWN_DEPARTURE');
    clearDeparture(id).locationId = destination;
    if (destination === nextState.locationId) nextState.present = [...nextState.present, id];
  }

  function arrive(row, sourceIndex, arrived) {
    requireLwn(arrived.every(id => nextState.actors[id].locationId === row.destinationId), 'LWN_MOVEMENT');
    row.place = work.authoredSite?.(nextState.locationId)?.name ?? nextState.lwnPlace ?? '开场地点';
    previous = row;
    nextState.lwnPrevious = { turnNumber: state.turn + 1, sourceIndex };
    nextState.locationId = row.destinationId;
    nextState.lwnPlace = row.destination;
    nextState.present = arrived;
    return row;
  }

  function verifyBackRoute(sources) {
    const { turnNumber, sourceIndex } = state.lwnPrevious;
    const prior = turnNumber === 1 ? branch.cycleOriginState : store.readTurnState({ branchId, turnNumber: turnNumber - 1 });
    requireLwn(prior?.workId === work.revision && prior.turn === turnNumber - 1, 'LWN_STALE_SOURCE');
    let location = prior.locationId, last;
    for (const [index, row] of sources.entries()) {
      if (row.origin !== 'input' || !row.destinationId) continue;
      requireLwn(row.locationId === location && row.author === 'player' && row.kind === 'action', 'LWN_STALE_SOURCE');
      location = row.destinationId;
      last = index;
    }
    requireLwn(last === sourceIndex && location === state.locationId, 'LWN_STALE_SOURCE');
  }

  function knownDestination(back, from, together) {
    const site = back === true && previous ? { destinationId: previous.locationId, excerpt: previous.place }
      : typeof back === 'string' && sites?.resolve(back, from);
    requireLwn(site && site.destinationId !== from, 'LWN_MOVEMENT');
    const { destinationId, excerpt: destination } = site;
    if (together) requireLwn(work.allowsTogether?.(from, destinationId), 'LWN_MOVEMENT');
    if (together && back === true) previousProof.checkRoute = true;
    let arrived;
    if (sharedRoute && work.authoredSite?.(destinationId)) arrived = work.occupants(nextState, destinationId);
    else if (back === true) arrived = leftBehind(previous);
    else {
      const residents = site.residents ?? (site.withActor ? [site.withActor] : []);
      arrived = residents.filter(id => nextState.actors[id]?.locationId === destinationId);
    }
    return { edge: { destinationId, destination }, arrived };
  }

  function canAccompany(companion, present) {
    return companion?.scope === 'here' && present.includes(companion.id) && work.nameOf(companion.id);
  }

  function placeChoiceRef(item, selected) {
    const { moveTo } = item;
    if (!sites || crossing || indication || item.kind !== 'action' || typeof moveTo !== 'string' || inputText.includes(moveTo)
      || !Object.keys(item).every(key => ['ref', 'kind', 'moveTo', 'with'].includes(key))
      || !selected.every(s => s.public && !s.destinationId && s.locationId === state.locationId
        && (s.kind === 'speech' || s.kind === 'action'))) return;
    const matches = sites.places.filter(site => site.name === moveTo);
    if (matches.length !== 1 || !sites.resolve(matches[0].ref, state.locationId)) return;
    if (Object.hasOwn(item, 'with') && (!matches[0].together || !canAccompany(refs.get(item.with), state.present))) return;
    return matches[0].ref;
  }

  function deliver(source, item, sourceIndex) {
    // Validate the tail against the proposed audience without moving or delivering it yet.
    const { locationId, present } = crossing ?? nextState;
    const row = { ...source, locationId, receivers: present };
    if (entryProtocol === 'flow1' && Object.hasOwn(item, 'go')) {
      item = travel(item, refs.get(item.go)?.scope === 'departed');
      if (pursuit && sourceIndex === 1 && source.start === pursuit.end && typeof item.back === 'string' && !item.with) {
        const { from, actorId, route } = pursuit;
        const site = sites?.resolve(item.back, from);
        requireLwn(site?.destinationId === route.destinationId && work.allowsTogether(from, route.destinationId)
          && nextState.actors[actorId].locationId === locationId && present.includes(actorId), 'LWN_MOVEMENT');
        const resident = work.occupants(nextState, route.destinationId);
        nextState.actors[actorId].locationId = route.destinationId;
        Object.assign(row, { destinationId: route.destinationId, destination: site.excerpt, withActor: actorId });
        pursuit.completed = true;
        return arrive(row, sourceIndex, [actorId, ...resident]);
      }
    }
    const fields = ['to', 'address', 'moveTo', 'back', 'follow'].filter(key => Object.hasOwn(item, key));
    if (Object.hasOwn(item, 'with')) {
      const companion = refs.get(item.with);
      const known = sharedRoute && fields[0] === 'back';
      requireLwn(journey && !crossing && fields.length === 1 && (known || fields[0] === 'moveTo') && row.kind === 'action'
        && canAccompany(companion, present)
        && nextState.lwnPrevious?.turnNumber !== state.turn + 1, 'LWN_MOVEMENT');
      const { edge, arrived } = known ? knownDestination(item.back, locationId, true)
        : { edge: newPlace(work, item.moveTo, inputText.slice(row.start, row.end)), arrived: [] };
      crossing = { actorId: companion.id, present: [companion.id, ...arrived], sourceIndex, locationId: edge.destinationId, edge, known };
      return { ...row, kind: 'attempt', withActor: companion.id,
        ...(entryProtocol === 'flow1' && known && { toward: edge.destinationId }) };
    }
    if (!fields.length) return row;
    requireLwn(fields.length === 1, 'LWN_ENTRY_PART');
    if (fields[0] === 'address' && recognition) {
      const choice = recognition.find(c => c.ref === item.address);
      if (choice) {
        requireLwn(!indication && !crossing && locationId === state.locationId && present === state.present
          && (row.kind === 'speech' || row.kind === 'action'), 'LWN_ENCOUNTER');
        indication = { row, choice };
        return row;
      }
    }
    if (pairedAddress && Array.isArray(item.address)) {
      requireLwn(row.kind === 'speech', 'LWN_ENTRY_PART');
      requireLwn(item.address.length === 2, 'LWN_TARGET');
      const address = Array.from(item.address, ref => refs.get(ref)?.id);
      requireLwn(address[0] !== address[1] && address.every(id => present.includes(id)), 'LWN_TARGET');
      return { ...row, address };
    }
    if (fields[0] === 'to' || fields[0] === 'address') {
      const person = refs.get(item[fields[0]]);
      const id = person?.id;
      if (person?.scope === 'recent') {
        requireLwn(fields[0] === 'to' && !crossing && locationId === state.locationId && row.kind !== 'attempt', 'LWN_TARGET');
        privateMeeting = recent.meeting;
        return { ...row, public: false, receivers: [id] };
      }
      requireLwn(id && present.includes(id), 'LWN_TARGET');
      if (fields[0] === 'address') {
        requireLwn(publicAddress && (row.kind === 'speech' || (exchange && row.kind === 'action')), 'LWN_ENTRY_PART');
        if (row.kind === 'action') requireLwn(person.scope === 'here' || (crossing?.known && person.scope === 'previous')
          || (pursuit?.completed && pursuit.actorId === id && locationId === pursuit.route.destinationId), 'LWN_TARGET');
        return { ...row, address: id };
      }
      return { ...row, public: false, receivers: [id] };
    }
    requireLwn(!crossing && row.kind === 'action', 'LWN_MOVEMENT');
    let arrived;
    if (fields[0] === 'follow') {
      const edge = refs.get(item.follow)?.departure;
      requireLwn(edge && edge.locationId === locationId, 'LWN_MOVEMENT');
      if (journey) {
        verifyWitness(edge.author);
        if (personalInbox) row.pursuit = true;
        row.destinationId = freshLocation(work);
        row.destination = '追出原处的路上';
        const together = edge.leading && sourceIndex === 0;
        if (together) {
          const route = state.actors[edge.author].lwnDeparture.route;
          if (entryProtocol === 'flow1' && route) {
            requireLwn(work.allowsTogether?.(locationId, route.destinationId), 'LWN_MOVEMENT');
            pursuit = { from: locationId, actorId: edge.author, route, end: row.end };
          }
          clearDeparture(edge.author).locationId = row.destinationId;
        }
        return arrive(row, sourceIndex, together ? [edge.author] : []);
      }
      row.destinationId = edge.destinationId;
      row.destination = edge.destination;
      arrived = [edge.author];
      if (contactReturn) {
        const ref = nextState.actors[edge.author].lwnDeparture;
        requireLwn(ref?.turnNumber === state.turn && ref.locationId === locationId
          && read(ref.turnNumber)[ref.sourceIndex]?.destinationId === edge.destinationId, 'LWN_DEPARTURE');
        clearDeparture(edge.author);
      }
    } else if (fields[0] === 'back') {
      const known = knownDestination(item.back, locationId, false);
      Object.assign(row, known.edge);
      arrived = known.arrived;
    } else if (journey && item.moveTo === true) {
      row.destinationId = freshLocation(work);
      row.destination = '未具名地点';
      arrived = [];
    } else {
      Object.assign(row, newPlace(work, item.moveTo, inputText.slice(row.start, row.end)));
      if (journey) row.createdPlace = true;
      arrived = [];
    }
    return arrive(row, sourceIndex, arrived);
  }

  function accompany({ sources, actorId }, performance) {
    requireLwn(crossing?.actorId === actorId && nextState.present.includes(actorId), 'LWN_MOVEMENT');
    const { sourceIndex, edge } = crossing;
    const action = sources[sourceIndex];
    const row = { origin: 'story', start: 0, end: performance.length, author: actorId, kind: 'performance', public: true,
      receivers: nextState.present, transition: 'accompany', locationId: nextState.locationId, destinationId: edge.destinationId };
    nextState.actors[actorId] = { ...nextState.actors[actorId], locationId: edge.destinationId };
    delete action.toward;
    Object.assign(action, edge, { kind: 'action', ...(!crossing.known && { createdPlace: true }) });
    arrive(action, sourceIndex, crossing.present);
    return { text: performance, sources: [...sources, row], along: true };
  }

  function leave({ text, sources, actorId, relayFrom, circle, meeting }, performance, { destination, afterExit, contact }, privateExit = false) {
    const { present, locationId } = nextState;
    const visitor = meeting && work.experiment === 'preview' && privateExit && !relayFrom
      && meeting.id === actorId && meeting.origin && !work.nameOf(actorId);
    requireLwn(visitor || present.includes(actorId), 'LWN_MOVEMENT');
    const audience = circle && work.experiment === 'preview' && circleSpeaker(sources, actorId, locationId);
    if (privateExit) {
      const authorized = circle ? audience && !relayFrom && (circle === 'aloud' || circle === 'private')
        : relayFrom ? present.includes(relayFrom) && relayWitness(work, sources, actorId, locationId, text) === relayFrom
        : play ? privateInput(sources, actorId, locationId)
        : !text && deliveredPrivately(sources.at(-1), actorId, locationId);
      requireLwn(privateContact && authorized
        && destination === undefined && (afterExit === undefined || work.experiment === 'preview') && contact === undefined,
      'LWN_MOVEMENT');
    }
    if (journey && destination !== undefined) requireLwn(validPlace(destination), 'LWN_MOVEMENT');
    const leading = journey && contact === 'leading';
    requireLwn(contact === undefined || (leading && afterExit === undefined), 'LWN_MOVEMENT');
    const route = entryProtocol === 'flow1' && leading && crossing?.known && crossing.actorId === actorId
      && sources[crossing.sourceIndex]?.kind === 'attempt'
      ? { sourceIndex: crossing.sourceIndex, destinationId: crossing.edge.destinationId } : undefined;
    const edge = journey || destination === undefined ? { destinationId: null } : newPlace(work, destination, performance);
    if (pairedAddress) text += performanceGap(text, performance);
    const receivers = !privateExit ? present : circle === 'aloud' ? audience : relayFrom ? [relayFrom, actorId] : [actorId];
    const row = { origin: 'story', start: text.length, end: text.length + performance.length,
      author: actorId, kind: 'performance', public: !privateExit, receivers, ...(circle === 'aloud' && { circle: true }),
      transition: 'leave', locationId, ...edge,
      ...(leading && { leading }), ...(route && { route }) };
    if (afterExit !== undefined) {
      requireLwn(typeof afterExit === 'string' && afterExit.trim() && afterExit.isWellFormed()
        && afterExit.trim() !== performance.trim(), 'LWN_MOVEMENT');
      row.afterExit = afterExit;
    }
    // An improvised person's position follows their signed inbox. Do not
    // create a second, permanent cast entry when they choose to go away.
    if (visitor) return { text: text + performance, sources: [...sources, row], nextState };
    markDeparture(row, sources.length);
    return { text: text + performance, sources: [...sources, row], nextState };
  }

  // The prior audience need not see a person leave. The next audience is
  // determined by the same departure reference in either case.
  function markDeparture({ author: actorId, locationId, destinationId, leading, route, origin }, sourceIndex) {
    requireLwn(nextState.present.includes(actorId) && nextState.locationId === locationId, 'LWN_MOVEMENT');
    nextState.actors[actorId] = { ...nextState.actors[actorId], locationId: destinationId };
    if (contactReturn) {
      requireLwn(!nextState.actors[actorId].lwnDeparture && !nextState.lwnAway?.includes(actorId), 'LWN_DEPARTURE');
      nextState.actors[actorId].lwnDeparture = { turnNumber: state.turn + 1, sourceIndex,
        ...(origin === 'apart' && { unseen: true }),
        ...(work.experiment === 'preview' && nextState.lwnStop?.inTransit && { road: nextState.lwnStop.anchor }),
        locationId, localPoint: nextState.localPoint ?? null, ...(leading && { leading }), ...(route && { route }) };
      nextState.lwnAway = [...(nextState.lwnAway ?? []), actorId];
    }
    nextState.present = nextState.present.filter(id => id !== actorId);
    if (destinationId) nextState.lwnExitTurn = state.turn + 1;
  }
  function resolveReturn({ text, sources, actorId }, performance) {
    const { locationId, present } = nextState;
    requireLwn(contactReturn && !present.includes(actorId)
      && nextState.actors[actorId]?.lwnDeparture?.locationId === locationId, 'LWN_DEPARTURE');
    if (performance === null) {
      nextState.lwnAway = [...nextState.lwnAway.filter(id => id !== actorId), actorId];
      return { text, sources, nextState, transition: null };
    }
    clearDeparture(actorId).locationId = locationId;
    nextState.present = [...present, actorId];
    text += performanceGap(text, performance);
    const row = { origin: 'story', start: text.length, end: text.length + performance.length, author: actorId,
      kind: 'performance', public: true, receivers: nextState.present, transition: 'return', locationId };
    return { text: text + performance, sources: [...sources, row], nextState, transition: 'return' };
  }
  return { contacts, nextState, publicAddress, deliver, leave, ...(contactReturn && { resolveReturn, groupedPrivate: true }),
    ...(theatreReunion && { rejoin }), ...(work.experiment === 'preview' && { markDeparture }),
    ...(playerFocus && { observe }),
    ...(privateContact && { waitFor }),
    journey, get crossing() { return crossing; }, accompany,
    ...(entryProtocol && { entryProtocol }),
    get pursued() { return pursuit?.completed && nextState.locationId === pursuit.route.destinationId ? pursuit.actorId : undefined; },
    get indication() { return indication; },
    get privateMeeting() { return privateMeeting; },
    offerRecognition(choices) { recognition = choices; },
    ...(sites && { places: sites.places }),
    ...(placeChoice && { placeChoiceRef }),
    ...(journey && !theatreStage && state.lwnPrevious && !previous && { hiddenPrevious: true }),
    ...(compactEntry && { compactEntry }), ...(previousPrivateTo && { previousPrivateTo }),
    ...(prior && { prior }),
    verify() {
      verifyPrior?.();
      recent?.verify();
      if (pursuit) requireLwn(work.allowsTogether?.(pursuit.from, pursuit.route.destinationId), 'LWN_MOVEMENT');
      sites?.verify();
      for (const id of departures.keys()) verifyWitness(id);
      for (const n of evidence) {
        const turn = readTurn(n);
        const sources = turn.trace.lwn.sources;
        if (previousProof && n === state.lwnPrevious.turnNumber) {
          requireLwn(turn.turnId === previousProof.turnId
            && isDeepStrictEqual(sources[state.lwnPrevious.sourceIndex], previousProof.edge), 'LWN_STALE_SOURCE');
          if (previousProof.checkRoute) verifyBackRoute(sources);
        }
        if (previousPrivateTo && n === state.turn) requireLwn(privateRef(sources) === previousPrivateTo, 'LWN_STALE_SOURCE');
      }
    } };
}
