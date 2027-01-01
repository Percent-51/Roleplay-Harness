import { isDeepStrictEqual } from 'node:util';
import { clockTimePattern, localTime } from './calendar.mjs';
import { contactResultMode, flowMode, personalInboxMode, perspectiveMode, requireLwn, theatreGuestMode, theatreIntervalMode, theatrePartingMode, theatreRevisitMode } from './work.mjs';

export const kinds = ['speech', 'action', 'attempt'];

function subset(ids, allowed) {
  requireLwn(Array.isArray(ids) && new Set(ids).size === ids.length
    && ids.every(id => allowed.includes(id)), 'LWN_AUDIENCE');
  return [...ids];
}

export function bindInput({ inputText, audience, visible, target }, present, windowed = false) {
  requireLwn(typeof inputText === 'string' && inputText.trim() && (windowed || inputText.length <= 16000), 'LWN_INPUT');
  const receivers = subset(audience === undefined ? present : audience, present);
  requireLwn(visible === undefined || Array.isArray(visible), 'LWN_RANGE');
  let last = 0;
  const sources = (visible ?? []).map(row => {
    const { start, end, kind, to } = row ?? {};
    requireLwn(Number.isInteger(start) && Number.isInteger(end) && start >= last && start < end
      && end <= inputText.length && inputText.slice(start, end).trim() && kinds.includes(kind)
      && Object.keys(row).every(k => ['start', 'end', 'kind', 'to'].includes(k)), 'LWN_RANGE');
    last = end;
    return { origin: 'input', start, end, kind, author: 'player', public: to === undefined,
      receivers: to === undefined ? receivers : subset(to, receivers) };
  });
  if (target !== undefined) requireLwn(sources.some(s => s.receivers.includes(target)), 'LWN_TARGET');
  return { audience: receivers, sources, unmarked: visible === undefined,
    ...(target !== undefined && { target }) };
}

export function extract(input, { excerpt, kind }, receivers) {
  const start = input.indexOf(excerpt);
  requireLwn(typeof excerpt === 'string' && excerpt.trim() && kinds.includes(kind)
    && start >= 0 && input.lastIndexOf(excerpt) === start, 'LWN_EXCERPT');
  return { origin: 'input', start, end: start + excerpt.length, kind, author: 'player', public: true, receivers };
}

function playerSegment(s) {
  return s.origin === 'input' && s.author === 'player' && (s.kind === 'speech' || s.kind === 'action') && !s.destinationId;
}

function publiclyAddressed(s, actorId) {
  if (!playerSegment(s) || s.public !== true) return false;
  if (!Array.isArray(s.address)) return s.address === actorId && s.receivers.includes(actorId);
  return s.kind === 'speech' && s.address.length === 2 && s.address[0] !== s.address[1]
    && s.address.includes(actorId) && s.address.every(id => typeof id === 'string' && id.trim())
    && s.address.every(id => s.receivers.includes(id));
}

export function hasExchange({ sources, story }, actorId) {
  return sources.some(s => {
    if (s.origin === 'story') return s.kind === 'performance' && s.author === actorId
      && !!story.slice(s.start, s.end).trim() && s.receivers.includes(actorId);
    if (s.circle) return playerSegment(s) && s.address.includes(actorId) && s.receivers.includes(actorId);
    if (s.public === false) return playerSegment(s) && s.receivers.length === 1 && s.receivers[0] === actorId;
    return publiclyAddressed(s, actorId);
  });
}

// A confirmed stop precedes this entire input. An explicit movement owns
// its original span, and only the words after it belong to the new place.
export function landedBefore(edge, locationId, start) {
  if (!edge || edge.destinationId !== locationId || edge.locationId === locationId
    || edge.author !== 'player' || edge.kind !== 'action' || edge.public !== false || edge.address || edge.transition) return false;
  if (edge.origin === 'arrival') return Number.isSafeInteger(edge.afterPage) && edge.afterPage > 0
    && !edge.inTransit && isDeepStrictEqual(edge.receivers, edge.withActors ?? []);
  return edge.origin === 'input' && !edge.receivers.length && edge.end <= start;
}

export function ownObservation({ excerpt, visibleCount }) {
  if (visibleCount !== undefined) {
    const now = visibleCount === 0 ? '原先放下的那一份，眼下已经不在这儿。' : '原先放下的那一份，眼下数到 ' + visibleCount + ' 件。';
    excerpt += '：' + now;
  }
  return { author: '现场', relation: 'observed', kind: 'observation', ownSide: true, private: true, excerpt };
}

function checkCount(proof, work) {
  if (proof?.visibleCount === undefined) return;
  requireLwn(work.stocktake && Number.isSafeInteger(proof.visibleCount) && proof.visibleCount >= 0
    && proof.onSite === undefined && proof.posted === undefined && proof.endedAt === undefined
    && proof.crossingRevision === undefined, 'LWN_STALE_SOURCE');
}

function appendViews(rows, source, viewer, input, story, work) {
  const { origin, start, end, kind, author } = source;
  if (origin === 'arrival') {
    requireLwn(work.experiment === 'preview' && !source.public && source.withActors?.includes(viewer)
      && source.destinationId && source.destination?.trim(), 'LWN_STALE_SOURCE');
    const excerpt = source.arrivedFirst?.includes(viewer) ? '我先到了' + source.destination + '，还在这里。'
      : '与同伴到达了' + source.destination + '。';
    rows.push({ author: viewer, relation: 'own', kind: 'action', private: true, excerpt });
    return;
  }
  if (origin === 'apart') {
    requireLwn(work.experiment === 'preview' && viewer === author && !source.public
      && source.receivers.length === 1 && kind === 'offstage', 'LWN_STALE_SOURCE');
    const personal = source.fromMeeting ? 'offstage' : source.transition === 'leave' ? 'afterExit' : 'whileAway';
    rows.push({ author, relation: 'own', kind: personal,
      private: true, excerpt: source.original });
    return;
  }
  if (origin === 'whereabouts') {
    requireLwn(work.experiment === 'preview' && viewer === author && !source.public && source.receivers.length === 1
      && kind === 'offstage' && (work.authoredSite?.(source.locationId)?.name
        ?? (source.locationId === work.opening.locationId ? '开场地点' : undefined)) === source.original, 'LWN_STALE_SOURCE');
    rows.push({ author, relation: 'own', kind, private: true, excerpt: '我到达了' + source.original + '。' });
    return;
  }
  if (origin === 'offstage') {
    rows.push({ author, relation: author === viewer ? 'own' : 'observed', kind, excerpt: source.original,
      ...(source.to && { to: source.to }) });
    return;
  }
  if (source.beforeMeeting !== undefined) {
    requireLwn(work?.experiment === 'preview' && (source.metAgain || source.onOwn && author === viewer)
      && source.receivers.length === 1 && source.receivers[0] === viewer, 'LWN_STALE_SOURCE');
    rows.push({ author: viewer, relation: 'own', kind: 'offstage', private: true, excerpt: source.beforeMeeting });
  }
  if (source.metAgain) {
    requireLwn(work?.experiment === 'preview' && (origin === 'input' || origin === 'story' && author === viewer && kind === 'performance')
      && source.receivers.length === 1
      && source.receivers[0] === viewer && source.metAgain.place?.trim(), 'LWN_STALE_SOURCE');
    const here = source.metAgain.roadside || source.metAgain.ownStep ? '我现在在' : '我后来到了';
    rows.push({ author: viewer, relation: 'own', kind: 'action', private: true, excerpt: here + source.metAgain.place + '。' });
  }
  // The action of making a call may contain a private aside. The far end
  // perceives a signal, not a transcript of what the caller was doing.
  const excerpt = source.remote?.mode === 'signal' ? '对方发来语音联络。'
    : (origin === 'input' ? input : story).slice(start, end);
  const relation = author === viewer ? 'own' : kind === 'speech' ? 'heard' : 'observed';
  const view = { author, relation, kind: source.interrupted ? 'attempt' : kind, excerpt };
  if (source.remote) view.via = source.remote.mode;
  if (source.circle && kind !== 'observation') {
    view.shared = true;
    if (source.address?.includes(viewer)) view.addressedToMe = true;
  } else if (!source.public) {
    if (source.unshared && flowMode(work?.experiment)) view.unshared = true;
    else view.private = true;
  }
  if (perspectiveMode(work?.experiment) && publiclyAddressed(source, viewer) && work.nameOf(viewer)) {
    view.addressedToMe = true;
  }
  if (contactResultMode(work?.experiment) && source.public && origin === 'story' && kind === 'performance' && work.nameOf(author)) {
    const left = source.transition === 'leave' || (source.transition === 'accompany' && viewer !== author);
    view.contactAtEnd = left ? 'left' : 'here';
  }
  // Looking preceded this person's own action. Even if that action is an
  // answer to somebody else, the other person receives only the answer.
  if (source.ownLook && viewer === author) rows.push(ownObservation(source.ownLook));
  rows.push(view);
  if (source.whisper !== undefined) {
    // Hearing someone say it is neither witnessing it nor making a new
    // public statement. Only these two receipts include the words.
    requireLwn(work.experiment === 'preview' && source.inReplyTo && source.circle && !source.public
      && !source.address && source.receivers.length === 2 && source.receivers[0] === author, 'LWN_STALE_SOURCE');
    rows.push({ author, relation: author === viewer ? 'own' : 'heard', kind: 'whisper',
      private: true, excerpt: source.whisper });
  }
  // People can hear the same question and examine different details. A
  // shared turn does not make any one person's closer look public.
  const detail = source.circle ? source.inspections?.find(row => row.viewer === viewer) : source.closeUp;
  if (detail) {
    requireLwn(work.experiment === 'preview' && origin === 'input' && author === 'player' && !source.public
      && !source.remote && (source.circle ? source.address.includes(viewer)
        : source.receivers.length === 1 && source.receivers[0] === viewer), 'LWN_STALE_SOURCE');
    const originator = detail.posted ? { author: '现场字样', ownSide: true }
      : detail.endedAt !== undefined || detail.onSite ? { author: '现场', ownSide: true } : { author };
    const observation = detail.visibleCount !== undefined ? ownObservation(detail)
      : { ...originator, relation: 'observed', kind: 'observation', private: true, excerpt: detail.excerpt };
    if (detail.afterSpeakers === true && source.circle) {
      return { observation, earlier: source.address.slice(0, source.address.indexOf(viewer)) };
    }
    rows.push(observation);
  }
  if (source.siteView) {
    requireLwn(work.experiment === 'preview' && source.remote && !source.remote.departed
      && source.remote.mode !== 'signal' && source.receivers.length === 1 && source.receivers[0] === viewer,
    'LWN_STALE_SOURCE');
    for (const { excerpt } of source.siteView) {
      rows.push(ownObservation({ excerpt }));
    }
  }
  if (origin === 'story' && viewer === author && theatreIntervalMode(work?.experiment)) {
    if (work.experiment === 'preview' && source.selfNote !== undefined) {
      rows.push({ author, relation: 'own', kind: 'selfNote', excerpt: source.selfNote, private: true });
    }
    if (work.experiment === 'preview' && source.nextMove !== undefined) {
      rows.push({ author, relation: 'own', kind: 'nextMove', excerpt: source.nextMove, private: true,
        ...(source.notBefore !== undefined && { notBefore: source.notBefore }) });
    }
    if (source.experience !== undefined) rows.push({ author, relation: 'own', kind: 'offstage', excerpt: source.experience, private: true });
    if (theatrePartingMode(work.experiment) && source.afterParting !== undefined) {
      rows.push({ author, relation: 'own', kind: 'afterPartingPlan', excerpt: source.afterParting, private: true });
    }
    if (work.experiment === 'preview' && source.leftInView !== undefined) {
      rows.push({ author, relation: 'own', kind: 'afterPartingPlan', excerpt: source.leftInView, private: true, inView: true });
    }
  }
  if (source.transition === 'leave' && source.afterExit !== undefined && viewer === author) {
    rows.push({ author, relation: 'own', kind: 'afterExit', excerpt: source.afterExit, private: true });
  }
}

export function responseScope(sources, viewer, audience, aside = false) {
  if (viewer === 'player') return { public: false, receivers: [] };
  if (aside) return { public: false, receivers: [viewer] };
  const restricted = sources.filter(s => !s.public && s.receivers.includes(viewer));
  if (!restricted.length) return { public: true, receivers: audience };
  return { public: false, receivers: audience.filter(id => restricted.every(s => s.receivers.includes(id))) };
}

// The inspection is signed on the question, but happens on the viewer's turn.
// Only earlier replies actually received by this person can precede it.
function receivedViews(received, viewer, input, story, work) {
  const rows = [];
  let pending;
  for (const source of received) {
    if (pending && !(source.origin === 'story' && source.circle && pending.earlier.includes(source.author))) {
      rows.push(pending.observation);
      pending = undefined;
    }
    const inspection = appendViews(rows, source, viewer, input, story, work);
    if (inspection) pending = inspection;
  }
  if (pending) rows.push(pending.observation);
  return rows;
}

export function projectSources(sources, viewer, input, story, work) {
  const received = sources.filter(source => viewer === 'public' ? source.public : source.receivers.includes(viewer));
  return receivedViews(received, viewer, input, story, work);
}

// One row per actual recipient, even if nobody requested an answer from them.
export function witnessRows(sources, input, story, work) {
  const received = new Map();
  for (const source of sources) for (const actorId of source.receivers) {
    if (!received.has(actorId)) received.set(actorId, []);
    received.get(actorId).push(source);
  }
  return Array.from(received, ([actorId, items]) => ({ actorId, perceptionOnly: true,
    perceptions: receivedViews(items, actorId, input, story, work) }));
}

// Old stops recorded at most one independently introduced traveller. New
// stops can carry any number on the same receipt, not another person list.
export function passengersOf(edge) {
  if (edge?.origin !== 'arrival') return [];
  if (!edge.passengers) return edge.passenger ? [edge.passenger] : [];
  requireLwn(!edge.passenger && Array.isArray(edge.passengers) && edge.passengers.length > 1,
    'LWN_STALE_SOURCE');
  return edge.passengers;
}

// A goodbye can precede the journey. One quote must stay on one side of
// that cut: a nearby action is not part of the utterance by association.
export function farewellSpan(edge, { start, end }) {
  return Number.isSafeInteger(edge.start) && Number.isSafeInteger(edge.end) && edge.start >= 0 && edge.end > edge.start
    && Number.isSafeInteger(start) && Number.isSafeInteger(end) && start >= 0 && start < end
    && (end <= edge.start || start >= edge.start && end <= edge.end);
}

// The saved location belongs to the player at the end of the turn. A
// goodbye belongs to the people still standing at the other end of the road.
export function witnessSite(data, viewer, endpoint) {
  const [edge, message] = data.sources;
  const last = data.sources.at(-1);
  // An independent receipt belongs to its author's side, never the seeker's.
  if (last?.origin === 'apart' && last.author === viewer) return last.locationId;
  if (edge?.origin === 'input' && edge.withActors && edge.receivers.includes(viewer)
    && !edge.withActors.includes(viewer)) {
    requireLwn(data.binding.experiment === 'preview' && edge.destinationId === endpoint && edge.locationId
      && edge.locationId !== endpoint && edge.circle && !edge.public && edge.address?.includes(viewer), 'LWN_STALE_SOURCE');
    return edge.locationId;
  }
  const contact = contactSource(data.sources);
  if (contact?.remote && contact.receivers.includes(viewer)) {
    requireLwn(data.binding.experiment === 'preview' && contact.locationId && (contact.locationId !== endpoint || contact.remote.departed === true)
      && contact.receivers.length === 1 && contact.public === false, 'LWN_STALE_SOURCE');
    return contact.locationId;
  }
  if (!message?.atOrigin || !message.receivers.includes(viewer)) return endpoint;
  requireLwn(data.binding?.experiment === 'preview' && message.atOrigin === true && edge.inTransit === true
    && edge.origin === 'input' && edge.author === 'player' && edge.kind === 'action' && edge.public === false
    && edge.destinationId === endpoint && edge.locationId && edge.locationId !== endpoint
    && !edge.receivers.length && !edge.withActor && !edge.withActors && !edge.transition && !edge.circle
    && message.locationId === edge.locationId && message.origin === 'input' && message.author === 'player'
    && (message.kind === 'speech' || message.kind === 'action') && message.circle === true && message.public === false && !message.destinationId
    && farewellSpan(edge, message),
  'LWN_STALE_SOURCE');
  return edge.locationId;
}

// On a solo departure a word for the listeners and a view for the player
// have different sites. The view cannot deliver anything, even to one of
// the people who did hear the goodbye.
export function afterFarewell(data) {
  const [edge, message, scene] = data.sources;
  if (!message?.atOrigin || scene?.author !== 'player') return false;
  requireLwn(data.sources.length === 3 && data.status === 'completed' && isDeepStrictEqual(message.address, [])
    && data.stop?.inTransit && data.stop.locationId === edge.destinationId && data.story.trim() && data.story.isWellFormed()
    && isDeepStrictEqual(scene, { origin: 'story', author: 'player', kind: 'performance', start: 0,
      end: data.story.length, public: false, receivers: [], locationId: edge.destinationId }), 'LWN_STALE_SOURCE');
  return true;
}

// A bystander can see a gesture without hearing the conversation. Keep the
// two originals disjoint by recipient, even when the text ranges overlap.
export function circleSight(sources, index) {
  const input = sources[index];
  const row = sources[index + 1];
  if (row?.origin !== 'input' || !row.circle || row.kind !== 'action') return;
  requireLwn(input?.origin === 'input' && input.kind === 'speech' && input.circle === true
    && input.author === 'player' && !input.public && !input.transition && !input.destinationId
    && input.locationId && input.locationId === row.locationId && input.address?.length
    && isDeepStrictEqual(input.address, input.receivers) && row.author === 'player'
    && row.public === false && !row.transition && !row.destinationId && isDeepStrictEqual(row.address, [])
    && Number.isSafeInteger(row.start) && Number.isSafeInteger(row.end)
    && row.start >= input.start && row.start < row.end && row.end <= input.end
    && Array.isArray(row.receivers) && row.receivers.length && new Set(row.receivers).size === row.receivers.length
    && row.receivers.every(id => !input.receivers.includes(id)), 'LWN_STALE_SOURCE');
  return row;
}

export function performanceGap(text, next) {
  const breaks = '\r\n\u2028\u2029';
  return !text || !next || breaks.includes(text.at(-1)) || breaks.includes(next[0]) ? '' : '\n\n';
}

// The opening may come from a player message or a just-published scene.
// Later speakers can only narrow the original circle by leaving it.
export function checkCircleReplies(story, input, replies, start = 0) {
  const locationId = input.locationId;
  const here = new Set(input.receivers);
  let last = -1, end = start;
  for (const row of replies) {
    const i = input.address.indexOf(row.author);
    const text = story.slice(row.start, row.end);
    requireLwn(row.origin === 'story' && row.kind === 'performance' && row.public === false
      && i > last && here.has(row.author) && row.locationId === locationId
      && isDeepStrictEqual(row.receivers, row.circle ? [...here] : [row.author])
      && Number.isSafeInteger(row.start) && Number.isSafeInteger(row.end) && row.start >= end && row.end <= story.length
      && text.trim() && story.slice(end, row.start) === performanceGap(story.slice(0, end), text)
      && row.experience === undefined && row.afterParting === undefined && !row.relayTo
      && (row.afterExit === undefined || row.transition === 'leave'),
    'LWN_STALE_SOURCE');
    if (row.transition === 'leave') {
      requireLwn(!input.atOrigin && row.destinationId === null, 'LWN_STALE_SOURCE');
      here.delete(row.author);
    } else requireLwn(!row.transition && !row.destinationId, 'LWN_STALE_SOURCE');
    last = i;
    end = row.end;
  }
  requireLwn(end === story.length, 'LWN_STALE_SOURCE');
}

function scenery(s) {
  return s?.origin === 'story' && s.author === 'player' && s.public === false
    && !s.transition && !s.destinationId && !s.unresolvedContact && !s.remote && !s.atOrigin
    && !s.experience && !s.afterParting && !s.afterExit;
}

function sightWithin(page, sight, story) {
  requireLwn(sight?.kind === 'observation' && scenery(sight) && page.locationId === sight.locationId
    && Array.isArray(sight.receivers) && sight.receivers.length && new Set(sight.receivers).size === sight.receivers.length
    && Number.isSafeInteger(sight.start) && Number.isSafeInteger(sight.end)
    && sight.start >= page.start && sight.start < sight.end && sight.end <= page.end, 'LWN_STALE_SOURCE');
  const front = story.slice(page.start, page.end);
  const text = story.slice(sight.start, sight.end);
  requireLwn(text.trim() && text.isWellFormed() && front.indexOf(text) === front.lastIndexOf(text), 'LWN_STALE_SOURCE');
}

// An interruption is a second scene following the travellers' replies.
// It supplies no voice and no receipt at either end of the road.
export function departurePart(data) {
  const { story, sources, stop } = data;
  const [edge] = sources;
  if (!edge?.interrupted) return data;
  const sight = sources.at(-1).kind === 'observation' ? sources.at(-1) : undefined;
  const start = sources.length - (sight ? 2 : 1);
  const page = sources[start];
  const replies = sources.slice(1, start);
  const end = replies.at(-1)?.end;
  requireLwn(data.binding?.experiment === 'preview' && edge.interrupted === true && edge.inTransit && data.passage?.event
    && stop?.inTransit && edge.destinationId === stop.locationId && edge.circle && edge.kind === 'action'
    && edge.origin === 'input' && edge.withActors?.length && !edge.withActor
    && replies.every(p => p.origin === 'story' && p.kind === 'performance' && p.author !== 'player')
    && isDeepStrictEqual(replies.filter(p => p.transition === 'accompany').map(p => p.author), edge.withActors)
    && scenery(page) && page.kind === 'performance' && page.locationId === edge.destinationId
    && !page.receivers.length && !page.address && !page.circle && page.end === story.length
    && Number.isSafeInteger(end) && end > 0 && Number.isSafeInteger(page.start) && page.start >= end
    && story.slice(page.start).trim() && story.slice(end, page.start) === performanceGap(story.slice(0, end), story.slice(page.start)),
  'LWN_STALE_SOURCE');
  if (sight) {
    sightWithin(page, sight, story);
    requireLwn(!sight.address && !sight.circle && sight.receivers.every(id => edge.withActors.includes(id)), 'LWN_STALE_SOURCE');
  }
  return { story: story.slice(0, end), sources: sources.slice(0, start) };
}

// Only after checkSource: the last performance on an interrupted walk is
// the scene on the road. The other performances were back at the door.
export function dangerScene(data, locationId) {
  if (data.return || data.sources.some(s => s.unresolvedContact)) return;
  if (data.sources.some(s => s.remote)) {
    const page = localForeground(data)?.page;
    if (page?.locationId === locationId) return { acts: [page], story: data.story.slice(page.start, page.end) };
    return;
  }
  const acts = data.sources.filter(s => s.origin === 'story' && s.kind === 'performance');
  if (data.sources[0]?.interrupted) {
    const page = acts.at(-1);
    if (page.locationId !== locationId) return;
    return { acts: [page], story: data.story.slice(page.start, page.end) };
  }
  if (!acts.length || acts.some(s => s.locationId !== locationId && s.destinationId !== locationId)) return;
  return { acts, story: data.story };
}

// The quotation after a performed action cannot be used to extend the
// audience or to smuggle in another scene or a second movement.
export function spokenAfter(sight, words) {
  const action = words?.afterAction;
  return !!action && isDeepStrictEqual(words, {
    origin: 'input', kind: 'speech', author: 'player', public: false, circle: true,
    locationId: sight.locationId, address: sight.address, receivers: sight.receivers,
    start: words.start, end: words.end, ...(words.original !== undefined && { original: words.original }),
    afterAction: { start: action.start, end: action.end, original: action.original },
  })
    && Number.isSafeInteger(words.start) && Number.isSafeInteger(words.end) && words.start < words.end
    && Number.isSafeInteger(action.start) && Number.isSafeInteger(action.end)
    && action.start >= 0 && action.start < action.end && action.end <= words.start;
}

// A return to work during an elapsed interval starts with the player's
// own action, not an arrival supplied by a previous page. Nobody receives
// that action. Only the new scene at the verified stop can be witnessed.
function resumedStop({ sources: [step], stop, passage, return: returning }) {
  if (!stop || stop.inTransit || !passage?.event || returning || !step.revisit) return false;
  const { start, end, original, locationId, revisit: { from, via } } = step;
  return Number.isSafeInteger(stop.origin) && stop.origin > 0 && Number.isSafeInteger(stop.arrival)
    && Number.isSafeInteger(from) && from >= stop.origin && from < stop.arrival - 1
    && stop.anchor && stop.name && stop.locationId && locationId && locationId !== stop.locationId
    && Number.isSafeInteger(start) && start >= 0 && typeof original === 'string' && original.trim()
    && original.isWellFormed() && end === start + original.length
    && isDeepStrictEqual(step, { origin: 'input', kind: 'action', author: 'player', public: false,
      receivers: [], start, end, original, locationId, place: '途中', destinationId: stop.locationId,
      destination: stop.name, revisit: { from, origin: stop.origin, ...(via !== undefined && { via: stop.anchor }) } });
}

// A sight points only into the foreground passage, never into a person's
// subsequent reply. With no speakers it is the original witness-only page.
export function checkedSight(data) {
  if (data.binding?.experiment !== 'preview' || data.sources[0]?.interrupted
    || !data.sources.some(s => s.kind === 'observation')) return;
  const first = data.sources[0];
  const edge = (first.origin === 'arrival' || first.origin === 'input' && resumedStop(data)) && first;
  const [page, sight, ...replies] = edge ? data.sources.slice(1) : data.sources;
  const { story } = data;
  requireLwn(!data.guestContact && !data.encounter && !data.appearance && scenery(page)
    && page.kind === 'performance' && page.start === 0 && Number.isSafeInteger(page.end) && page.end <= story.length
    && !page.receivers.length && !page.address && !page.circle && page.locationId
    && (!edge || landedBefore(edge, page.locationId, edge.end)), 'LWN_STALE_SOURCE');
  sightWithin(page, sight, story);
  if (sight.circle) {
    requireLwn(sight.circle === true && Array.isArray(sight.address) && sight.address.length
      && isDeepStrictEqual(sight.receivers.slice(0, sight.address.length), sight.address), 'LWN_STALE_SOURCE');
    if (replies[0]?.origin === 'input') {
      requireLwn(!edge && !data.passage && !data.return && !data.stop?.inTransit && page.start === sight.start && page.end === sight.end
        && spokenAfter(sight, replies[0]), 'LWN_STALE_SOURCE');
      replies.shift();
    }
    checkCircleReplies(story, sight, replies, page.end);
  } else requireLwn(!sight.address && !replies.length && page.end === story.length, 'LWN_STALE_SOURCE');
  return sight;
}

// A person first met on a page must be in its foreground, not in a
// respondent's later anecdote. Public description and signed performances
// can share a page without their words becoming interchangeable.
export function foregroundScene(data) {
  const sight = checkedSight(data);
  const performances = data.sources.filter(s => s.origin === 'story' && s !== sight);
  const [page] = performances;
  if (!page || page.author !== 'player' || page.kind !== 'performance' || page.start !== 0
    || page.public || page.receivers.length || page.unresolvedContact || (data.guestContact && !page.whileWaiting)
    || (data.guestContacts && !sight)) return;
  if (!sight && (performances.length !== 1 || page.end !== data.story.length)) return;
  return { page, sight };
}

// A later contact need not erase the setting. This does not turn a mixed
// page into an introduction or identify a new speaker on it.
export function localForeground(data) {
  if (data.sources[0]?.beforeContact) return afterLocalScene(data) ? { page: data.sources[0] } : undefined;
  return foregroundScene(data);
}

// A direct line, or one person's answer after seeing an action and hearing
// the player. Use the same audience before offering a plan and on readback.
export function inPersonHere(sources, id, locationId) {
  const [line, sight, words] = sources;
  if (sources.length === 3) {
    return scenery(line) && line.kind === 'performance' && !line.receivers.length && line.locationId === locationId
      && scenery(sight) && sight.kind === 'observation' && sight.locationId === locationId && sight.circle === true
      && isDeepStrictEqual(sight.receivers, [id]) && isDeepStrictEqual(sight.address, [id]) && spokenAfter(sight, words);
  }
  // An address can offer a joint walk. Until someone actually sets off,
  // that speech is as local as an action handed directly to them.
  return sources.length === 1 && line.origin === 'input' && line.author === 'player'
    && (line.kind === 'action' || line.circle === true && line.kind === 'speech')
    && line.locationId === locationId && line.public === false && isDeepStrictEqual(line.receivers, [id])
    && (line.circle === true ? isDeepStrictEqual(line.address, [id]) : !line.circle && !line.address)
    && !line.transition && !line.destinationId && !line.atOrigin && !line.withActor && !line.withActors
    && !line.remote && !line.metAgain && !line.reunionFrom && !line.caughtUp;
}

export function directPerformance(data, work) {
  const row = data.sources.at(-1);
  if (data.status !== 'completed' || data.stop?.inTransit || data.return || data.passage?.event
    || !row || row.author === 'player' || row.origin !== 'story' || row.kind !== 'performance'
    || !inPersonHere(data.sources.slice(0, -1), row.author, row.locationId)) return false;
  const shared = data.sources.at(-2).circle;
  const guest = shared ? data.guestContacts?.[0] : data.guestContact;
  return (shared ? !data.guestContact && (!data.guestContacts || data.guestContacts.length === 1)
    : !data.guestContacts && !row.circle)
    && (work.nameOf(row.author) ? !guest : guest?.id === row.author && !guest.reunionFrom && (shared || guest.private))
    && (data.sources.length === 4 ? checkedSight(data) : row.start === 0)
    && row.end === data.story.length && row.public === false && data.story.slice(row.start).trim()
    && !row.transition && !row.address && !row.onOwn && !row.inReplyTo && !row.relayTo
    && !row.metAgain && !row.remote && !row.atOrigin && !row.destinationId && !row.unresolvedContact
    && isDeepStrictEqual(row.receivers, [row.author]);
}

// Walking out in full view needs one complete performance, not a fabricated
// player line. It cannot carry a journey, an arrival or another audience.
export function ownDeparture(data) {
  const row = contactSource(data.sources);
  if (row !== data.sources[0]) return row?.onOwn === true && row.transition === 'leave' && afterLocalScene(data);
  if (!row?.onOwn || row.transition !== 'leave' || data.sources.length !== 1 || data.status !== 'completed'
    || data.stop?.inTransit || data.appearance || data.encounter || data.guestContacts || data.guestContact?.reunionFrom
    || !row.locationId || !data.story.trim()) return false;
  const { author, locationId, afterExit } = row;
  return isDeepStrictEqual(row, { origin: 'story', kind: 'performance', author, locationId,
    start: 0, end: data.story.length, public: false, receivers: [author], onOwn: true,
    transition: 'leave', destinationId: null, ...(afterExit !== undefined && { afterExit }),
    ...(row.ownLook && { ownLook: row.ownLook }) });
}

// A resident can be seen on the same page the player walks back in. Only
// the resident's independent performance belongs to the resident's memory.
export function sightOnReturn(data) {
  const [step, sight] = data.sources;
  if (data.sources.length !== 2 || !sight?.onOwn) return false;
  const { stop, guestContact: resident } = data;
  const explicit = step.origin === 'input' && step.original?.trim() && Number.isSafeInteger(step.start)
    && step.start >= 0 && step.end === step.start + step.original.length;
  const alreadyThere = step.origin === 'arrival' && Number.isSafeInteger(step.afterPage)
    && !step.revisit?.via && !step.passenger && !step.original && !step.receivers.length;
  if (!(explicit || alreadyThere) || step.withActor || step.withActors || step.remote || step.metAgain
    || step.inTransit || step.circle || !landedBefore(step, sight.locationId, step.end)) return false;
  if (resident && (!resident.private || resident.reunionFrom || resident.id !== sight.author)) return false;
  // Authored places have no temporary stop. Either kind of resident may
  // appear there. A return to a generated address still needs its full proof.
  if (!stop) return !step.revisit && !data.guestContacts;
  return !!resident && !!step.revisit && (explicit || step.afterPage === stop.arrival - 1)
    && Number.isSafeInteger(stop.origin) && stop.origin > 0 && step.revisit.origin === stop.origin
    && step.destination === stop.name && stop.locationId === sight.locationId
    && Number.isSafeInteger(step.revisit.from) && step.revisit.from >= stop.origin && step.revisit.from < stop.arrival;
}

// The visitor did not travel with the player. They can sign an appearance
// or receive a new line after this landing, never the journey itself.
export function independentLanding(step) {
  return !!step?.destinationId && !step.withActor && !step.withActors && !step.remote && !step.metAgain && !step.circle
    && !step.inTransit && !step.revisit?.via && !step.passenger && !step.passengers && !step.storyPlace
    && landedBefore(step, step.destinationId, step.end);
}

export function meetingOnArrival(data) {
  const [step, sight, answer] = data.sources;
  const { stop, guestContact } = data;
  const ref = sight?.metAgain;
  if (!ref || !independentLanding(step) || ref.roadside || ref.home || ref.arrivalRevision !== undefined
    || step.destination !== ref.place || sight.locationId !== step.destinationId || !ref.place?.trim()
    || data.guestContacts || sight.public !== false || sight.receivers.length !== 1 || sight.address || sight.circle
    || sight.atOrigin || sight.transition || sight.destinationId || sight.remote || sight.onOwn || sight.reunionFrom) return false;
  if (stop && (stop.arrival !== ref.arrival || stop.inTransit || stop.name !== ref.place
    || stop.locationId !== step.destinationId || stop.origin !== (step.revisit?.origin ?? ref.arrival))) return false;
  if (step.origin === 'input' && (!step.original?.trim() || !Number.isSafeInteger(step.start)
    || step.start < 0 || step.end !== step.start + step.original.length)) return false;
  const [id] = sight.receivers;
  if (guestContact && (!guestContact.private || guestContact.lastMove !== ref.arrival
    || guestContact.id !== id || guestContact.reunionFrom)) return false;
  function performance(row) {
    return data.status === 'completed' && row?.origin === 'story' && row.kind === 'performance' && row.author === id && row.public === false
      && row.start === 0 && row.end === data.story.length && data.story.trim() && row.locationId === step.destinationId
      && isDeepStrictEqual(row.receivers, [id]) && !row.address && !row.circle && !row.unresolvedContact;
  }
  if (sight.origin === 'story') return data.sources.length === 2 && performance(sight) && !sight.experience && !sight.afterParting;
  return playerSegment(sight) && sight.kind === 'action' && sight.original?.trim() && sight.original.isWellFormed()
    && Number.isSafeInteger(sight.start) && sight.start >= 0 && sight.end === sight.start + sight.original.length
    && landedBefore(step, sight.locationId, sight.start)
    && (data.sources.length === 2 ? data.status === 'silent' && !data.story
      : data.sources.length === 3 && performance(answer) && !answer.metAgain && !answer.remote && !answer.atOrigin);
}

// A speaker can start the page or follow a private handoff or a completed
// foreground action. Neither makes the player's part a group address.
export function conversationReply(sources) {
  const [first, next] = sources;
  if (first?.inReplyTo !== undefined) return first;
  if (next?.inReplyTo !== undefined) return next;
}

export function separateWords(words, performance, keep) {
  return typeof words === 'string' && !!words.trim() && words.isWellFormed() && !performance.includes(words.trim())
    && (keep === undefined || typeof keep === 'string' && (!keep.trim() || !words.includes(keep.trim())));
}

export function replyAudience(data, locationId) {
  const [first] = data.sources;
  const reply = conversationReply(data.sources);
  requireLwn(reply && Array.isArray(reply.receivers) && !data.guestContact
    && data.binding.experiment === 'preview' && data.status === 'completed', 'LWN_STALE_SOURCE');
  const [owner, recipient] = reply.receivers;
  const ref = reply.inReplyTo;
  const afterLocal = first.beforeContact === true;
  if (afterLocal) {
    requireLwn(ref?.calledFrom && afterLocalScene(data), 'LWN_STALE_SOURCE');
  } else if (first !== reply) {
    requireLwn(first.origin === 'input' && first.author === 'player' && first.kind === 'action' && !first.public
      && first.locationId === locationId && !first.circle && !first.remote && !first.metAgain && !first.reunionFrom
      && !first.destinationId && !first.transition && isDeepStrictEqual(first.receivers, [owner]), 'LWN_STALE_SOURCE');
  } else requireLwn(!data.passage && !data.stop?.inTransit && !reply.readPages && reply.readEntry === undefined, 'LWN_STALE_SOURCE');
  requireLwn(reply.origin === 'story' && reply.author === owner && reply.kind === 'performance' && reply.circle === true
    && reply.public === false && reply.locationId === locationId && !reply.transition && !reply.destinationId
    && !reply.remote && !reply.atOrigin && !reply.metAgain && !reply.reunionFrom && !reply.onOwn
    && !reply.relayTo && !reply.experience && !reply.afterParting && !reply.afterExit
    && (afterLocal || reply.start === 0) && Number.isSafeInteger(reply.end) && reply.end > reply.start && reply.end <= data.story.length
    && data.story.slice(reply.start, reply.end).trim()
    && owner && recipient && owner !== recipient && reply.receivers.length === 2
    && Number.isSafeInteger(ref?.turnNumber) && ref.turnNumber > 0 && Number.isSafeInteger(ref.revision)
    && Number.isSafeInteger(ref.index) && ref.index >= 0, 'LWN_STALE_SOURCE');
  if (ref.calledFrom !== undefined) {
    requireLwn((first === reply || afterLocal) && reply.address === undefined && reply.whisper === undefined && reply.selfNote === undefined
      && Array.isArray(ref.calledFrom) && ref.calledFrom.length === 2 && ref.calledFrom.every(r =>
        Number.isSafeInteger(r?.turnNumber) && r.turnNumber >= ref.turnNumber && Number.isSafeInteger(r.revision))
      && ref.calledFrom[0].turnNumber > ref.turnNumber, 'LWN_STALE_SOURCE');
  }
  const replies = data.sources.slice(first === reply ? 1 : 2);
  if (reply.address === undefined) {
    requireLwn(!replies.length && reply.end === data.story.length, 'LWN_STALE_SOURCE');
  } else {
    const [answer] = replies;
    requireLwn(isDeepStrictEqual(reply.address, [recipient]) && replies.length <= 1
      && (!answer || answer.inReplyTo === undefined && !answer.address && !answer.remote), 'LWN_STALE_SOURCE');
    checkCircleReplies(data.story, reply, replies, reply.end);
  }
  return reply.receivers;
}

// A result left behind is tied both to the person's decision and to
// the actual departure. It does not have a position in the player's prose.
function afterDeparture(proof, turnNumber) {
  return proof && Number.isSafeInteger(proof.turnNumber) && proof.turnNumber > 0
    && Number.isSafeInteger(proof.revision) && Number.isSafeInteger(proof.endedAt)
    && proof.endedAt > proof.turnNumber && proof.endedAt < turnNumber && Number.isSafeInteger(proof.crossingRevision)
    && typeof proof.excerpt === 'string' && proof.excerpt.trim() && proof.excerpt.isWellFormed();
}

// The notice is for the player, not something the sender said or saw.
export const messageNotice = '收到一条消息：\n';

// A finished local action can precede an independent performance, arrival or notification.
// The foreground is never the speaker, their recipient or a new journey.
export function contactSource(sources) {
  return sources[0]?.beforeContact ? sources[1] : sources[0];
}

export function afterLocalScene(data) {
  const { sources, story, passage, guestContact } = data;
  const [local, reply] = sources;
  const call = reply?.inReplyTo?.calledFrom !== undefined;
  if (sources.length !== 2 || local.beforeContact !== true || !local.locationId || !reply?.author || reply.author === 'player'
    || !Number.isSafeInteger(local.end) || local.end <= 0 || !Number.isSafeInteger(reply.start) || !story.isWellFormed()
    || !story.slice(0, local.end).trim() || !story.slice(reply.start).trim() || reply.start < local.end
    || data.status !== 'completed' || data.return || data.encounter || data.appearance || data.guestContacts && !call
    || data.stop?.inTransit || (!reply.onOwn && !call || passage !== undefined) && (!Number.isSafeInteger(passage?.from)
      || !Number.isSafeInteger(passage.to) || passage.from < 0 || passage.event || passage.from >= passage.to)
    || guestContact && (!guestContact.private || guestContact.reunionFrom || guestContact.id !== reply.author)) return false;
  if (!isDeepStrictEqual(local, { origin: 'story', kind: 'performance', author: 'player', start: 0, end: local.end,
    public: false, receivers: [], locationId: local.locationId, beforeContact: true })) return false;
  const notice = reply.remote ? messageNotice : '';
  const gap = performanceGap(story.slice(0, local.end), notice + story.slice(reply.start));
  if (story.slice(local.end, reply.start) !== gap + notice) return false;
  const common = { origin: 'story', kind: 'performance', author: reply.author, start: reply.start, end: story.length,
    public: false, receivers: [reply.author], locationId: reply.locationId };
  if (call) return !guestContact && reply.locationId === local.locationId && reply.receivers?.length === 2
    && isDeepStrictEqual(reply, { ...common, circle: true, receivers: [reply.author, reply.receivers[1]], inReplyTo: reply.inReplyTo });
  if (reply.onOwn) {
    const { afterExit } = reply;
    return reply.locationId === local.locationId && isDeepStrictEqual(reply, { ...common, onOwn: true,
      ...(reply.transition === 'leave' && { transition: 'leave', destinationId: null,
        ...(afterExit !== undefined && { afterExit }) }) });
  }
  if (reply.remote) return reply.remote.mode === 'text' && reply.remote.home < reply.remote.direct
    && reply.locationId !== local.locationId && isDeepStrictEqual(reply, { ...common, remote: reply.remote });
  const { metAgain, beforeMeeting } = reply;
  return !!metAgain && !metAgain.ownStep && !metAgain.roadside && reply.locationId === local.locationId
    && isDeepStrictEqual(reply, { ...common, metAgain, ...(beforeMeeting !== undefined && { beforeMeeting }) });
}

export function incomingMessage(data, id) {
  const row = contactSource(data.sources);
  if (row !== data.sources[0]) return row?.author === id && !!row.remote && afterLocalScene(data);
  const { remote, locationId } = row;
  return remote?.mode === 'text' && remote.home < remote.direct && data.status === 'completed'
    && data.story.startsWith(messageNotice) && data.story.slice(messageNotice.length).trim() && data.story.isWellFormed()
    && data.sources.length === 1 && !data.stop?.inTransit && !data.appearance && !data.encounter
    && isDeepStrictEqual(row, { origin: 'story', author: id, kind: 'performance', start: messageNotice.length,
      end: data.story.length, receivers: [id], public: false, locationId, remote });
}

export function checkSource(turn, work) {
  const data = turn?.trace?.lwn;
  requireLwn(data?.revision === work.revision && data.story === turn.narrativeText
    && data.sources.every(s => s.origin !== 'input' || turn.inputText.slice(s.start, s.end) === s.original),
  'LWN_STALE_SOURCE');
  if (!personalInboxMode(work.experiment)) return;
  if (work.experiment === 'preview') {
    const [edge, message] = data.sources;
    const afterLocal = edge?.beforeContact === true;
    if (afterLocal) {
      requireLwn(afterLocalScene(data), 'LWN_STALE_SOURCE');
      if (message.inReplyTo) {
        // replyAudience checks both signers, including any guests, below.
        const { passage } = data;
        requireLwn(data.stop?.arrival !== turn.turnNumber && (!passage || work.calendar
          && localTime(work.calendar, passage.from).day === localTime(work.calendar, passage.to).day), 'LWN_STALE_SOURCE');
      } else {
        requireLwn((work.calendar || message.onOwn && !data.passage)
          && (work.nameOf(message.author) ? !data.guestContact
            : data.guestContact?.id === message.author && (!message.metAgain || data.guestContact.lastMove === turn.turnNumber)),
        'LWN_STALE_SOURCE');
      }
    }
    requireLwn(data.sources.every(s => (s.beforeContact === undefined || afterLocal && s === edge)
      && (s.remote === undefined || s === contactSource(data.sources))), 'LWN_STALE_SOURCE');
    if (edge?.whileWaiting !== undefined) {
      requireLwn(edge.whileWaiting === true && data.status === 'completed' && scenery(edge) && edge.kind === 'performance'
        && !edge.receivers.length && !edge.address && !edge.circle && edge.locationId && !data.stop?.inTransit
        && edge.start === 0 && edge.end === data.story.length && !data.guestContacts
        && (data.sources.length === 1 && !data.guestContact || data.sources.length === 2 && message.origin === 'apart'
          && (!data.guestContact || data.guestContact.private && data.guestContact.id === message.author)), 'LWN_STALE_SOURCE');
    }
    if (edge?.interrupted) {
      const passage = data.passage;
      requireLwn(passage && passage.from < passage.to && data.stop?.arrival === turn.turnNumber
        && work.calendar?.events.some(e => e.at === passage.to && e.id === passage.event), 'LWN_STALE_SOURCE');
      departurePart(data);
    }
    for (const row of data.sources) if (row.whisper !== undefined) {
      requireLwn(row === conversationReply(data.sources) && row.address === undefined
        && separateWords(row.whisper, data.story, row.selfNote), 'LWN_STALE_SOURCE');
    }
    if (data.sources.some(s => s.inReplyTo !== undefined)) {
      const audience = replyAudience(data, edge.locationId);
      requireLwn(conversationReply(data.sources).inReplyTo.turnNumber < turn.turnNumber && edge.locationId
        && isDeepStrictEqual(audience.filter(id => !work.nameOf(id)), (data.guestContacts ?? []).map(p => p.id)),
      'LWN_STALE_SOURCE');
    }
    for (const row of data.sources) if (row.origin === 'apart') {
      const front = data.sources.at(-2);
      const leaving = row.transition === 'leave';
      const ref = leaving ? row.fromStay : row.fromExit ?? row.fromMeeting;
      requireLwn(row === data.sources.at(-1) && (data.sources.length === 2 || data.sources.length === 3
        && !edge.inTransit && landedBefore(edge, front.locationId, turn.inputText.length)
        && !edge.receivers.length) && data.status === 'completed'
        && front.origin === 'story' && front.author === 'player' && (front.unresolvedContact || front === edge && front.whileWaiting)
        && !front.receivers.length
        && row.author !== 'player' && row.kind === 'offstage' && row.locationId && !row.public
        && (leaving ? row.destinationId === null && row.fromExit === undefined && row.fromMeeting === undefined && !data.stop?.inTransit
          && front.locationId === row.locationId
          && Number.isSafeInteger(ref?.arrival) && ref.arrival > ref.turnNumber && ref.arrival <= turn.turnNumber
          && (ref.arrival === turn.turnNumber ? ref.arrivalRevision === undefined : Number.isSafeInteger(ref.arrivalRevision))
          && (ref.arrival === turn.turnNumber) === (data.sources.length === 3)
          : !row.transition && !row.destinationId && row.fromStay === undefined
            && (row.fromMeeting === undefined || row.fromExit === undefined && front.locationId !== row.locationId
              && !data.stop?.inTransit && (data.sources.length === 2 || independentLanding(edge))))
        && !data.guestContacts && row.receivers.length === 1 && row.receivers[0] === row.author
        && (work.nameOf(row.author) || data.guestContact?.private && data.guestContact.id === row.author)
        && typeof row.original === 'string' && row.original.trim() && row.original.isWellFormed()
        && Number.isSafeInteger(ref?.turnNumber) && ref.turnNumber > 0 && ref.turnNumber < turn.turnNumber
        && Number.isSafeInteger(ref.revision), 'LWN_STALE_SOURCE');
    }
    for (const row of data.sources) if (row.beforeMeeting !== undefined) {
      const note = row.beforeMeeting;
      const landed = row === message && (afterLocal || meetingOnArrival(data));
      const visit = (row === edge || landed) && row.metAgain && !row.metAgain.roadside && !row.metAgain.ownStep;
      const answer = landed ? data.sources[2] : message;
      requireLwn((visit || row.onOwn === true)
        && !row.remote && !row.atOrigin && !row.reunionFrom && !row.caughtUp && !row.experience
        && !answer?.experience && typeof note === 'string' && note.trim() && note.isWellFormed()
        && (row.origin !== 'story' || !data.story.includes(note.trim())), 'LWN_STALE_SOURCE');
    }
    for (const row of data.sources) if (row.leftInView !== undefined) {
      requireLwn(data.sources.length === 2 && row === message && row.origin === 'story' && row.kind === 'performance'
        && row.author !== 'player' && (work.nameOf(row.author) || data.guestContact?.private && data.guestContact.id === row.author)
        && edge.origin === 'input' && !edge.remote && !edge.metAgain && !edge.destinationId && !data.guestContacts
        && data.sources.every(s => s.public === false && s.locationId === row.locationId && !s.circle && !s.transition
          && !s.atOrigin && isDeepStrictEqual(s.receivers, [row.author]))
        && typeof row.leftInView === 'string' && row.leftInView.trim() && row.leftInView.isWellFormed(), 'LWN_STALE_SOURCE');
    }
    for (const row of data.sources) if (row.siteView !== undefined) {
      requireLwn(row === edge && edge.remote && !edge.remote.departed && edge.remote.mode !== 'signal'
        && Array.isArray(row.siteView) && row.siteView.length && row.siteView.every(part => afterDeparture(part, turn.turnNumber)),
      'LWN_STALE_SOURCE');
    }
    for (const row of data.sources) if (row.readPages !== undefined || row.readEntry !== undefined) {
      requireLwn(row.origin === 'story' && row.kind === 'performance' && row.author !== 'player'
        && !row.public && row.receivers.includes(row.author) && !row.transition && !row.onOwn && !edge.remote,
      'LWN_STALE_SOURCE');
      if (row.readEntry !== undefined) requireLwn(Number.isSafeInteger(row.readEntry) && row.readEntry >= 0
        && row.readEntry < work.blockIds.length, 'LWN_STALE_SOURCE');
      if (row.readPages !== undefined) requireLwn(Array.isArray(row.readPages) && row.readPages.length
        && row.readPages.every((ref, i) =>
          Number.isSafeInteger(ref?.turnNumber) && ref.turnNumber > 0 && Number.isSafeInteger(ref.revision)
          && ref.turnNumber < (i ? row.readPages[i - 1].turnNumber : turn.turnNumber)), 'LWN_STALE_SOURCE');
    }
    for (const row of data.sources) if (row.nextMove !== undefined || row.notBefore !== undefined) {
      requireLwn(row === data.sources.at(-1) && directPerformance(data, work) && typeof row.nextMove === 'string'
        && row.nextMove.trim() && row.nextMove.isWellFormed() && !data.story.includes(row.nextMove.trim())
        && (row.notBefore === undefined || work.calendar && typeof row.notBefore === 'string'
          && (row.notBefore === 'scene_end' ? work.calendar.sceneWindows?.[row.locationId]
            : clockTimePattern.test(row.notBefore))), 'LWN_STALE_SOURCE');
    }
    for (const row of data.sources) if (row.selfNote !== undefined) {
      requireLwn(row.origin === 'story' && row.kind === 'performance' && row.author !== 'player'
        && !row.public && row.receivers.includes(row.author) && !row.transition && !row.onOwn
        && !row.metAgain && !edge.remote && typeof row.selfNote === 'string' && row.selfNote.trim()
        && row.selfNote.isWellFormed() && !data.story.slice(row.start, row.end).includes(row.selfNote.trim()), 'LWN_STALE_SOURCE');
      // A directed answer was checked by replyAudience above. Otherwise
      // only someone actually invited to respond can sign a shared line.
      if (row.circle && !row.inReplyTo) {
        const invitation = conversationReply(data.sources)
          ?? data.sources.find(s => s.author === 'player' && s.circle && s.address?.length);
        requireLwn(invitation?.public === false && !invitation.remote && invitation.locationId === row.locationId
          && (invitation.origin === 'input' || invitation.kind === 'observation' || invitation.inReplyTo)
          && Array.isArray(invitation.address) && invitation.address.includes(row.author)
          && row.receivers.every(id => invitation.receivers.includes(id)), 'LWN_STALE_SOURCE');
      }
    }
    for (const row of data.sources) if (row.ownLook !== undefined) {
      const proof = row.ownLook;
      checkCount(proof, work);
      requireLwn(row === edge && (row.onOwn === true || row.inReplyTo) && row.origin === 'story' && !row.public
        && row.locationId && !row.beforeMeeting && !row.atOrigin && !row.remote && !data.passage?.event
        && !data.stop?.inTransit && data.stop?.arrival !== turn.turnNumber && row.receivers.includes(row.author)
        && Number.isSafeInteger(proof?.turnNumber) && proof.turnNumber > 0 && proof.turnNumber < turn.turnNumber
        && Number.isSafeInteger(proof.revision) && Number.isSafeInteger(proof.start) && proof.start >= 0
        && typeof proof.excerpt === 'string' && proof.excerpt.trim() && proof.excerpt.isWellFormed()
        && (proof.onSite === undefined || proof.onSite === true), 'LWN_STALE_SOURCE');
    }
    for (const row of data.sources) if (row.onOwn !== undefined) {
      const location = row.locationId;
      const home = work.authoredSite?.(location)?.name ?? (location === work.opening.locationId ? '开场地点' : undefined);
      const returned = data.stop ? data.stop.arrival === turn.turnNumber
        : !!home && home === edge.destination
          && (edge.origin !== 'arrival' || edge.afterPage === turn.turnNumber - 1);
      requireLwn(row.onOwn === true && (afterLocal ? row === message && !returned
        : row.start === 0 && (data.sources.length === 1 || row === message && returned && sightOnReturn(data)))
        && row.origin === 'story' && row.kind === 'performance' && row.end === data.story.length && data.story.trim()
        && row.receivers.length === 1 && row.receivers[0] === row.author && row.public === false
        && (work.nameOf(row.author) || data.guestContact?.private && row.author === data.guestContact.id)
        && (!row.transition && !row.destinationId || ownDeparture(data))
        && !row.metAgain && !row.remote && !row.address && !row.circle
        && !row.experience && !row.afterParting && !row.unresolvedContact && !data.stop?.inTransit, 'LWN_STALE_SOURCE');
    }
    for (const row of data.sources) if (row.afterExit !== undefined) {
      requireLwn(row.origin === 'story' && row.kind === 'performance' && row.author !== 'player'
        && !row.public && row.transition === 'leave' && row.destinationId === null && row.receivers.includes(row.author)
        && row.experience === undefined && row.afterParting === undefined && row.destination === undefined
        && typeof row.afterExit === 'string' && row.afterExit.trim() && row.afterExit.isWellFormed()
        && !data.story.slice(row.start, row.end).includes(row.afterExit.trim()), 'LWN_STALE_SOURCE');
    }
    for (const s of data.sources) if (s.closeUp !== undefined || s.inspections !== undefined) {
      const afterArrival = s === message && !edge.inTransit && !edge.withActor && !edge.withActors
        && !edge.receivers.length && landedBefore(edge, s.locationId, s.start)
        && (edge.origin !== 'arrival' || edge.afterPage === turn.turnNumber - 1);
      requireLwn((s === edge || afterArrival) && s.origin === 'input' && s.author === 'player'
        && !s.public && !s.remote && !s.atOrigin, 'LWN_STALE_SOURCE');
      if (s.reunionFrom !== undefined || s.metAgain !== undefined) {
        // A return is not itself a view. The direct delivery still has to
        // take place at the stop. The appointment proof is checked below.
        requireLwn(!s.circle && !s.caughtUp && !s.destinationId && !s.transition && !data.stop?.inTransit
          && s.locationId && s.kind === 'action' && (s.reunionFrom === undefined || !s.metAgain
            && work.nameOf(s.receivers[0]) && Number.isSafeInteger(s.reunionFrom)
            && s.reunionFrom > 0 && s.reunionFrom < turn.turnNumber), 'LWN_STALE_SOURCE');
      }
      if (s.circle) {
        requireLwn(s.closeUp === undefined && Array.isArray(s.inspections) && s.inspections.length
          && Array.isArray(s.address) && s.inspections.every((entry, i, all) => entry?.viewer
            && s.address.includes(entry.viewer) && s.receivers.includes(entry.viewer)
            && all.findIndex(row => row.viewer === entry.viewer) === i), 'LWN_STALE_SOURCE');
      } else requireLwn(s.inspections === undefined && s.receivers.length === 1, 'LWN_STALE_SOURCE');
      for (const proof of s.inspections ?? [s.closeUp]) {
        if (proof?.afterSpeakers !== undefined) requireLwn(proof.afterSpeakers === true && s.circle
          && s.address.indexOf(proof.viewer) > 0, 'LWN_STALE_SOURCE');
        checkCount(proof, work);
        if (proof?.posted !== undefined) requireLwn(proof.posted === true && proof.onSite === undefined
          && proof.endedAt === undefined && proof.crossingRevision === undefined && s.locationId, 'LWN_STALE_SOURCE');
        if (proof?.onSite !== undefined) requireLwn(proof.onSite === true && proof.endedAt === undefined
          && proof.crossingRevision === undefined && s.locationId, 'LWN_STALE_SOURCE');
        if (proof?.endedAt !== undefined || proof?.crossingRevision !== undefined) {
          requireLwn(proof.start === undefined && afterDeparture(proof, turn.turnNumber), 'LWN_STALE_SOURCE');
        } else requireLwn(proof && Number.isSafeInteger(proof.turnNumber) && proof.turnNumber > 0 && proof.turnNumber < turn.turnNumber
          && Number.isSafeInteger(proof.revision) && Number.isSafeInteger(proof.start) && proof.start >= 0
          && typeof proof.excerpt === 'string' && proof.excerpt.trim() && proof.excerpt.isWellFormed(), 'LWN_STALE_SOURCE');
      }
    }
    const contact = contactSource(data.sources);
    if (contact?.remote !== undefined) {
      const ref = contact.remote;
      const [id] = contact.receivers;
      requireLwn(ref && ['signal', 'voice', 'text'].includes(ref.mode)
        && (ref.departed === undefined || ref.departed === true)
        && (ref.exit === undefined || ref.departed && Number.isSafeInteger(ref.exit?.turnNumber)
          && ref.exit.turnNumber > ref.home && ref.exit.turnNumber <= ref.prior && Number.isSafeInteger(ref.exit.revision))
        && Number.isSafeInteger(ref.home) && ref.home > 0 && Number.isSafeInteger(ref.direct) && ref.direct >= ref.home
        && Number.isSafeInteger(ref.prior) && ref.prior >= ref.direct && ref.prior < turn.turnNumber
        && contact.locationId && id && (work.nameOf(id) || data.guestContact?.id === id && data.guestContact.private)
        && !data.guestContacts && data.sources.every(s => s === edge && afterLocal
          || s.public === false && s.locationId === contact.locationId
          && isDeepStrictEqual(s.receivers, [id]) && !s.destinationId && !s.transition && !s.address && !s.circle
          && !s.metAgain && !s.atOrigin && !s.afterParting && !s.experience), 'LWN_STALE_SOURCE');
      if (contact.origin === 'story') requireLwn(incomingMessage(data, id), 'LWN_STALE_SOURCE');
      else requireLwn(contact.origin === 'input' && contact.author === 'player' && contact.kind === (ref.mode === 'signal' ? 'action' : 'speech')
        && contact.original?.trim() && contact.original.isWellFormed() && turn.inputText.indexOf(contact.original) === contact.start
        && turn.inputText.lastIndexOf(contact.original) === contact.start && contact.end === contact.start + contact.original.length
        && (data.sources.length === 1 ? data.status === 'silent' && !data.story && ref.mode !== 'signal'
          : data.sources.length === 2 && data.status === 'completed' && data.story.trim()
            && message.origin === 'story' && message.kind === 'performance' && message.author === id
            && message.start === 0 && message.end === data.story.length && !message.remote), 'LWN_STALE_SOURCE');
    }
    if (message?.metAgain !== undefined && !afterLocal) {
      const ref = message.metAgain;
      const [visitor] = message.receivers;
      requireLwn(meetingOnArrival(data) && (data.guestContact ? !work.nameOf(visitor) : work.nameOf(visitor))
        && (edge.origin !== 'arrival' || edge.afterPage === turn.turnNumber - 1)
        && (data.stop || !edge.revisit && work.authoredSite?.(edge.destinationId)?.name === ref.place)
        && ref.arrival === turn.turnNumber
        && Number.isSafeInteger(ref.direct) && ref.direct > 0 && Number.isSafeInteger(ref.prior)
        && ref.prior >= ref.direct && ref.prior < ref.arrival, 'LWN_STALE_SOURCE');
    }
    if (contact?.metAgain !== undefined) {
      const ref = contact.metAgain;
      if (ref?.roadside !== undefined) requireLwn(ref.roadside === true && contact.origin === 'input'
        && data.guestContact?.id === contact.receivers[0] && ref.home === undefined, 'LWN_STALE_SOURCE');
      const found = contact.origin === 'story' && contact.kind === 'performance' && contact.author === contact.receivers[0]
        && (afterLocal || contact.start === 0 && contact.end === data.story.length && data.story.trim() && data.sources.length === 1);
      requireLwn((found || contact.origin === 'input' && contact.author === 'player') && !contact.public && !contact.destinationId
        && contact.receivers.length === 1 && !contact.address && !contact.transition && !contact.circle
        && Number.isSafeInteger(ref?.direct) && ref.direct > 0 && Number.isSafeInteger(ref.prior)
        && ref.prior >= ref.direct && ref.prior < turn.turnNumber && Number.isSafeInteger(ref.arrival)
        && ref.arrival > (ref.home ?? ref.prior)
        && ref.arrival < turn.turnNumber && (data.stop ? !data.stop.inTransit && ref.arrival === data.stop.arrival
          && ref.place === data.stop.name && contact.locationId === data.stop.locationId
          : ref.place && ref.place === work.authoredSite?.(contact.locationId)?.name), 'LWN_STALE_SOURCE');
    }
    if (edge?.arrivedFirst !== undefined) {
      const early = edge.arrivedFirst;
      requireLwn(edge.origin === 'arrival' && landedBefore(edge, edge.destinationId)
        && Array.isArray(early) && early.length && new Set(early).size === early.length
        && early.every(id => edge.receivers.includes(id)), 'LWN_STALE_SOURCE');
    }
    if (message?.atOrigin) {
      afterFarewell(data);
      requireLwn(edge.end <= turn.inputText.length && edge.original?.trim() && turn.inputText.indexOf(edge.original) === edge.start
        && turn.inputText.lastIndexOf(edge.original) === edge.start
        && message.receivers.length && message.original?.trim() && message.original.isWellFormed()
        && turn.inputText.indexOf(message.original) === turn.inputText.lastIndexOf(message.original)
        && witnessSite(data, message.receivers[0], edge.destinationId) === edge.locationId,
      'LWN_STALE_SOURCE');
    }
    const i = data.sources[0]?.destinationId ? 1 : 0;
    const seen = circleSight(data.sources, i);
    if (seen) {
      const observers = new Set(seen.receivers);
      // The local address was offered only the suffix after entry. Keep the
      // signed absolute spans; a matching gesture outside is not a second sighting.
      const site = i === 1 && work.authoredSite?.(seen.locationId);
      const entered = site?.residents && edge.origin === 'input' && independentLanding(edge)
        && edge.destinationId === seen.locationId && edge.destination === site.name && !edge.interrupted && !data.stop?.inTransit
        && edge.original?.trim() && turn.inputText.indexOf(edge.original) === edge.start
        && turn.inputText.lastIndexOf(edge.original) === edge.start && edge.end === edge.start + edge.original.length
        && Number.isSafeInteger(message.start) && message.start >= edge.end && message.end === message.start + message.original.length;
      requireLwn(seen.original.trim() && seen.original.isWellFormed()
        && turn.inputText.indexOf(seen.original, entered ? edge.end : 0) === seen.start
        && turn.inputText.lastIndexOf(seen.original) === seen.start && seen.end === seen.start + seen.original.length
        && seen.receivers.every(id => work.nameOf(id) || data.guestContacts?.some(g => g.id === id))
        && data.sources.slice(i + 2).every(row => row.origin === 'story' && !row.receivers.some(id => observers.has(id))),
      'LWN_STALE_SOURCE');
    }
  }
  const sight = checkedSight(data);
  for (const row of data.sources) if (row.afterAction !== undefined) {
    requireLwn(sight?.circle && data.sources[1] === sight && data.sources[2] === row
      && row.origin === 'input', 'LWN_STALE_SOURCE');
    for (const { start, end, original } of [row.afterAction, row]) {
      requireLwn(typeof original === 'string' && original.trim() && original.isWellFormed()
        && turn.inputText.indexOf(original) === start && turn.inputText.lastIndexOf(original) === start
        && end === start + original.length, 'LWN_STALE_SOURCE');
    }
    const result = data.story.slice(sight.start, sight.end);
    requireLwn(!turn.inputText.includes(result.trim()) && !result.includes(row.original), 'LWN_STALE_SOURCE');
  }
  if (sight) {
    const [step] = data.sources;
    if (step.origin === 'input') {
      const { from, to, event } = data.passage;
      const next = work.calendar?.events.find(e => e.at > from);
      requireLwn(next && next.at === to && next.id === event && Number.isSafeInteger(from) && from >= 0
        && data.stop.arrival === turn.turnNumber && turn.inputText.indexOf(step.original) === step.start
        && turn.inputText.lastIndexOf(step.original) === step.start, 'LWN_STALE_SOURCE');
    }
    const guests = data.guestContacts?.map(g => g.id) ?? [];
    const unique = new Set(guests);
    requireLwn(work.experiment === 'preview' && unique.size === guests.length && guests.every(id => sight.receivers.includes(id))
      && sight.receivers.every(id => work.nameOf(id) || unique.has(id)), 'LWN_STALE_SOURCE');
  }
  const events = data.sources.filter(s => s.origin === 'offstage');
  const { offstage } = data;
  if (!offstage && !events.length) return;
  requireLwn(offstage && ['silent', 'incomplete', 'own', 'delivered'].includes(offstage.state)
    && events.length === Number(offstage.state === 'own' || offstage.state === 'delivered'), 'LWN_STALE_SOURCE');
  if (!events.length) return;
  const [row] = events;
  const move = data.sources[offstage.moveIndex];
  const directed = offstage.state === 'delivered';
  requireLwn(row.public === false && row.kind === 'offstage' && row.author === offstage.actorId && work.nameOf(row.author)
    && typeof row.original === 'string' && row.original.trim() && row.original.isWellFormed()
    && move?.origin === 'input' && move.destinationId && move.locationId === row.locationId
    && row.receivers.length === (directed ? 2 : 1) && row.receivers[0] === row.author
    && row.receivers.every(id => move.receivers.includes(id))
    && (directed ? work.nameOf(row.to) && row.to !== row.author && row.receivers[1] === row.to : !Object.hasOwn(row, 'to')),
  'LWN_STALE_SOURCE');
}

// Presentation only: two people may have answered separately on the same
// first greeting. The address for delivery remains an actual signed page.
export function exchangeByline(origin) {
  return origin?.grantSlot === undefined ? origin?.grantTurn : origin.grantTurn + '/' + origin.grantSlot;
}

// This number counts published performances, not invited recipients. A
// silent person has no slot; a named character still occupies their place
// in the printed scene. The address is meaningful only on this very page.
export function printedVoices(turn) {
  const { binding, guestContacts, sources } = turn.trace.lwn;
  if (binding?.experiment !== 'preview' || !guestContacts?.length) return [];
  const guests = new Set(guestContacts.map(p => p.id));
  const performances = sources.filter(s => s.origin === 'story' && s.kind === 'performance' && s.author !== 'player');
  return performances.flatMap((s, i) => guests.has(s.author) && s.receivers.includes(s.author)
    && turn.narrativeText.slice(s.start, s.end).trim()
    ? [{ from: turn.turnNumber + '.' + (i + 1), author: s.author, start: s.start, end: s.end }] : []);
}

export function playerHistory(turn) {
  const { turnNumber, inputText, narrativeText: story } = turn;
  const { binding, guestContact, sources, stop } = turn.trace.lwn;
  const place = theatreRevisitMode(binding?.experiment) && stop && !stop.inTransit ? { place: stop.name } : {};
  const printed = printedVoices(turn);
  if (printed.length) {
    place.voices = printed.map(({ from }) => from);
    const origins = new Map(turn.trace.lwn.guestContacts.map(p => [p.id, exchangeByline(p.origin)]));
    place.voiceOrigins = printed.map(({ author }) => origins.get(author));
  }
  const remote = contactSource(sources)?.remote;
  if (binding?.experiment === 'preview' && remote) place.via = remote.mode;
  if (binding?.experiment === 'preview' && sources[0]?.interrupted) place.attemptedMove = sources[0].original;
  // A silent reception is still a guest turn. This cue carries no identity
  // or read permission: a later handoff must resolve its signed source anew.
  if (theatreGuestMode(binding?.experiment) && guestContact?.private
    && sources.some(s => (s.origin === 'input' || s.remote || s.metAgain || s.onOwn) && s.receivers.includes(guestContact.id))) {
    // Only the writer gets this byline, not the actor's memory.
    const first = guestContact.origin?.grantTurn;
    const credit = binding.experiment === 'preview' && Number.isSafeInteger(first)
      && first > guestContact.turnNumber && first <= turnNumber ? { firstExchange: exchangeByline(guestContact.origin) } : {};
    return { turnNumber, input: inputText, story, guestReply: true, ...credit, ...place };
  }
  if (binding?.experiment === 'preview' && sources.some(s => s.origin === 'story' && s.unresolvedContact)) {
    const [step] = sources;
    const arrivedHere = stop?.arrival === turnNumber && !stop.inTransit && step.origin === 'input'
      && !step.withActor && !step.withActors && landedBefore(step, stop.locationId, step.end);
    return { turnNumber, input: inputText, story, unconfirmed: true, ...place, ...(arrivedHere && { arrivedHere }) };
  }
  const attempt = sources.find(s => s.origin === 'input' && s.kind === 'attempt' && s.withActor);
  if (!attempt) return { turnNumber, input: inputText, story, ...place };
  return { turnNumber, input: inputText.slice(0, attempt.start), attemptedMove: attempt.original, story };
}

export function historyFor(store, work, branch, viewer, current, audience) {
  const { branchId, state } = branch;
  const beforeTurn = state.turn + 1;
  const windowStart = Math.max(1, beforeTurn - 8);
  const numbers = [];
  if (viewer !== 'player' && viewer !== 'public' && windowStart > 1) {
    const query = current.map(s => s.excerpt).join(' ').slice(-256);
    const recalled = store.recallWitness({ branchId, actorId: viewer, query, windowStart, beforeTurn });
    for (const hit of recalled) numbers.push(hit.turn);
    numbers.sort((a, b) => a - b);
  }
  for (let n = windowStart; n < beforeTurn; n++) numbers.push(n);
  const history = [];
  for (const turnNumber of numbers) {
    const turn = store.readTurnByNumber({ branchId, turnNumber });
    if (turn?.hiddenFromContext) continue;
    checkSource(turn, work);
    if (viewer === 'player') {
      history.push(playerHistory(turn));
      continue;
    }
    const perceptions = viewer === 'public'
      ? projectSources(turn.trace.lwn.sources.filter(s => audience.every(id => s.receivers.includes(id))),
        viewer, turn.inputText, turn.narrativeText, work)
      : store.readVisibleTurn({ branchId, turnNumber, viewer: { role: 'actor', actorId: viewer }, beforeTurn })?.perceptions;
    if (perceptions?.length) history.push({ turnNumber, perceptions });
  }
  return history;
}
