import { createHash } from 'node:crypto';
import { compileLwWork } from '../work-package/schema.mjs';
import { castScope, compileRetrieval, compileTheatreSources } from './retrieval.mjs';
import { indexRelations, indexRelays } from './relations.mjs';
import { compilePlaces } from './authored-places.mjs';
import { calendarEntries, compileCalendar } from './calendar.mjs';

function returnedOpening(point, places, names) {
  const { locationId, scene, awakening, time } = point;
  const { present } = places.site(locationId);
  const opening = Object.freeze({ locationId, present, time, summary: awakening, playerOpening: awakening });
  const here = new Set(present);
  const sites = places.snapshot.sites.map(({ present, description, ...site }) => ({
    ...site, ...(description && { description }), ...(site.id !== locationId && { present }),
  }));
  const map = compilePlaces({ start: locationId, sites }, names, present, places.snapshot.publicRoutes, true);
  return Object.freeze({ opening, openingText: awakening, authoredSite: map.site,
    allowsTogether: map.allowsTogether, occupants: map.occupants,
    openingFor(viewer, audience) {
      if (viewer === 'player') return { turnNumber: 0, excerpts: [awakening] };
      if (here.has(viewer) || viewer === 'public' && audience.every(id => here.has(id))) {
        return { turnNumber: 0, excerpts: [scene] };
      }
    } });
}

export function requireLwn(condition, code, location = '') {
  if (!condition) throw Object.assign(new Error([code, location].filter(Boolean).join(': ')), { code });
}

const nonempty = value => typeof value === 'string' && value.trim().length > 0;
const validId = id => nonempty(id) && id === id.trim();
const validActor = id => validId(id) && !Object.hasOwn(Object.prototype, id)
  && !['player', 'scene', 'world', 'public', 'draft'].includes(id);

function relationSnapshot(rows, actors) {
  requireLwn(Array.isArray(rows), 'LWN_RELATION');
  const seen = new Map();
  return Array.from(rows, (row, i) => {
    const { owner, target, names, text } = row ?? {};
    const valid = value => validId(value) && value.isWellFormed();
    requireLwn(actors.has(owner) && !owner.startsWith('guest:') && target !== owner
      && (target === 'player' || (validActor(target) && valid(target) && !target.startsWith('guest:')))
      && !seen.get(owner)?.has(target) && Array.isArray(names) && names.length
      && new Set(names).size === names.length && [...names].every(valid)
      && nonempty(text) && text.isWellFormed()
      && Object.keys(row).every(k => ['owner', 'target', 'names', 'text'].includes(k)),
    'LWN_RELATION', 'relations[' + i + ']');
    if (!seen.has(owner)) seen.set(owner, new Set());
    seen.get(owner).add(target);
    return { owner, target, names: [...names], text };
  });
}

// Match within one uninterrupted phrase; never build a key across deliveries.
export function* phrases(text) {
  for (const [word] of text.matchAll(/[\p{L}\p{N}]+/gu)) {
    const chars = Array.from(word);
    for (let i = 3; i < chars.length; i++) yield chars.slice(i - 3, i + 1).join('');
  }
}

function indexOpportunities(blocks) {
  const personal = new Map();
  for (const { id, audience, kind, text } of blocks) {
    if (kind !== 'material' || !Array.isArray(audience) || audience.length !== 1) continue;
    const actor = audience[0];
    if (!personal.has(actor)) personal.set(actor, new Map());
    const index = personal.get(actor);
    for (const key of phrases(text)) if (!index.has(key)) index.set(key, id);
  }
  return (id, key) => personal.get(id)?.get(key);
}

function revisionOf(address) {
  return 'lwn-' + createHash('blake2s256').update(JSON.stringify(address)).digest('hex');
}

function openingHistory(text, here, grant, address, sceneOpening, contact, personalOpenings) {
  const rows = new Map([['player', [text]]]);
  const ranges = [];
  requireLwn(text.isWellFormed(), 'LWN_OPENING');
  if (grant !== undefined) {
    requireLwn(grant?.sourceRevision === revisionOf([...address, 'p15r1']), 'LWN_REVISION');
    requireLwn(Array.isArray(grant.slices) && Object.keys(grant).every(k => ['sourceRevision', 'slices'].includes(k)), 'LWN_GRANT');
    let last = 0;
    for (const slice of grant.slices) {
      const { start, end, to } = slice ?? {};
      requireLwn(Number.isInteger(start) && Number.isInteger(end) && start >= last && start < end
        && end <= text.length && Object.keys(slice).every(k => ['start', 'end', 'to'].includes(k)), 'LWN_RANGE');
      const excerpt = text.slice(start, end);
      requireLwn(excerpt.isWellFormed() && excerpt.trim(), 'LWN_RANGE');
      const scene = to === 'scene';
      requireLwn(scene || (Array.isArray(to) && to.length && new Set(to).size === to.length
        && [...to].every(id => here.has(id))), 'LWN_AUDIENCE');
      const ids = scene ? ['public', ...here] : [...to].sort();
      ranges.push([start, end, scene ? 'scene' : ids]);
      for (const id of ids) {
        if (!rows.has(id)) rows.set(id, []);
        rows.get(id).push(excerpt);
      }
      last = end;
    }
  }
  for (const block of personalOpenings) {
    for (const id of block.audience) {
      if (!rows.has(id)) rows.set(id, []);
      rows.get(id).push(block.text);
    }
  }
  return { ranges, openingFor(id, audience) {
    if (id === 'public' && !audience.every(actor => here.has(actor))) return;
    if (contact && id === 'public' && here.size && !audience.length) {
      if (sceneOpening !== undefined) return { turnNumber: 0, excerpts: [], sceneOpening };
      return;
    }
    if (id !== 'public' && id !== 'player' && !here.has(id)) {
      if (rows.has(id)) return { turnNumber: 0, excerpts: [...rows.get(id)] };
      return;
    }
    if (rows.has(id) || sceneOpening !== undefined) return {
      turnNumber: 0, excerpts: [...(rows.get(id) ?? [])], ...(sceneOpening !== undefined && { sceneOpening }),
    };
  } };
}

export function contactMode(experiment) {
  return ['b7a', 'b7c', 'b7e', 'b7f', 'b7g'].includes(experiment) || contactResultMode(experiment);
}

export function contactResultMode(experiment) {
  return experiment === 'b7h' || experiment === 'b7i' || contactReturnMode(experiment);
}

export function contactReturnMode(experiment) {
  return experiment === 'b7j' || experiment === 'b7k' || compactEntryMode(experiment);
}

export function personalContextMode(experiment) {
  return experiment === 'b8' || deliveryMode(experiment) === 'prose';
}

export function proseBoundaryMode(experiment) {
  return experiment === 'b10' || playerFocusMode(experiment);
}

function playerFocusMode(experiment) {
  return experiment === 'b11' || witnessTimelineMode(experiment);
}

export function witnessTimelineMode(experiment) {
  return experiment === 'b12' || nativeFormatMode(experiment);
}

export function nativeFormatMode(experiment) {
  return experiment === 'b13' || exchangeMode(experiment);
}

export function exchangeMode(experiment) {
  return experiment === 'b14' || perspectiveMode(experiment);
}

export function perspectiveMode(experiment) {
  return experiment === 'b15' || privateContactMode(experiment);
}

export function privateContactMode(experiment) {
  return experiment === 'b16' || experiment === 'b17' || guestReceiptMode(experiment);
}

export function guestReceiptMode(experiment) {
  return experiment === 'b18' || experiment === 'b19' || guestWitnessMode(experiment);
}

export function guestWitnessMode(experiment) {
  return experiment === 'b20' || experiment === 'b21' || personalRecognitionMode(experiment);
}

function personalRecognitionMode(experiment) {
  return experiment === 'b22' || experiment === 'b23' || arrivalReadMode(experiment);
}

export function theatreReturnMode(experiment) {
  return experiment === 'theatre-return' || experiment === 'theatre-credit' || experiment === 'theatre-landing'
    || experiment === 'theatre-draft' || experiment === 'theatre-continue' || experiment === 'theatre-reunion' || experiment === 'preview';
}

export function theatrePartingMode(experiment) {
  return experiment === 'theatre-parting' || theatreReturnMode(experiment);
}

export function theatreIntervalMode(experiment) {
  return experiment === 'theatre-interval' || theatrePartingMode(experiment);
}

export function theatreRevisitMode(experiment) {
  return experiment === 'theatre-revisit' || theatreIntervalMode(experiment);
}

export function theatreGuestMode(experiment) {
  return experiment === 'theatre-guest' || experiment === 'theatre-stage' || experiment === 'theatre-relay'
    || theatreRevisitMode(experiment);
}

export function playMode(experiment) {
  return experiment === 'play' || experiment === 'play2' || experiment === 'play3'
    || experiment === 'theatre' || experiment === 'theatre-memory' || theatreGuestMode(experiment);
}

export function personalInboxMode(experiment) {
  return ['flow2', 'flow3', 'flow4', 'flow5', 'flow6'].includes(experiment) || playMode(experiment);
}

export function flowMode(experiment) {
  return experiment === 'flow1' || personalInboxMode(experiment);
}

function arrivalReadMode(experiment) {
  return ['b24', 'b25', 'b26', 'b27', 'b28'].includes(experiment) || flowMode(experiment);
}

function deliveryMode(experiment) {
  if (experiment === 'b9' || proseBoundaryMode(experiment)) return 'prose';
  if (experiment === 'b8-inline' || experiment === 'b8') return 'inline';
  if (experiment === 'b8-read') return 'read';
}

function compactEntryMode(experiment) {
  return experiment === 'b7l' || experiment === 'b7m' || !!deliveryMode(experiment);
}

export function lwnMode(experiment) {
  if (experiment === 'preview') return { ...lwnMode('theatre-reunion'), preview: true };
  if (experiment === 'theatre-reunion') return { ...lwnMode('theatre-continue'), theatreReunion: true };
  if (experiment === 'theatre-continue') return { ...lwnMode('theatre-draft'), theatreContinue: true };
  if (experiment === 'theatre-draft') return { ...lwnMode('theatre-landing'), theatreDraft: true };
  if (experiment === 'theatre-landing') return { ...lwnMode('theatre-credit'), theatreLanding: true };
  if (experiment === 'theatre-credit') return { ...lwnMode('theatre-return'), theatreCredit: true };
  if (experiment === 'theatre-return') return { ...lwnMode('theatre-parting'), theatreReturn: true };
  if (experiment === 'theatre-parting') return { ...lwnMode('theatre-interval'), theatreParting: true };
  if (experiment === 'theatre-interval') return { ...lwnMode('theatre-revisit'), theatreInterval: true };
  if (experiment === 'theatre-revisit') return { ...lwnMode('theatre-relay'), theatreRevisit: true };
  if (experiment === 'theatre-relay') return { ...lwnMode('theatre-stage'), theatreRelay: true };
  if (experiment === 'theatre-stage') return { ...lwnMode('theatre-guest'), theatreStage: true };
  if (experiment === 'theatre-guest') return { ...lwnMode('theatre-memory'), theatreGuest: true, guestContact: false };
  if (experiment === 'theatre-memory') return { ...lwnMode('theatre'), playerMemory: true };
  if (experiment === 'theatre') return { ...lwnMode('play'), theatre: true, offstage: false };
  if (experiment === 'play3') return { ...lwnMode('play'), playerActs: true };
  if (experiment === 'play2') return { ...lwnMode('play'), sceneHistory: true };
  if (experiment === 'play') return { ...lwnMode('flow6'), play: true, actorAside: false };
  if (experiment === 'flow6') return { ...lwnMode('flow5'), recallPage: true };
  if (experiment === 'flow5') return { ...lwnMode('flow4'), historyPage: true };
  if (experiment === 'flow4') return { ...lwnMode('flow3'), openDraft: true };
  if (experiment === 'flow3') return { ...lwnMode('flow2'), personalRecall: true };
  if (experiment === 'flow2') return { ...lwnMode('flow1'), personalInbox: true, finalArrival: true,
    offstage: true, guestContact: true, jointDialogue: true };
  if (experiment === 'flow1') return { ...lwnMode('b28'), entryProtocol: 'flow1' };
  const delivery = deliveryMode(experiment);
  const contact = contactMode(experiment);
  const listenerTimeline = experiment === 'b7g' || contactResultMode(experiment);
  const pairedAddress = listenerTimeline || experiment === 'b7f';
  const composition = contact || experiment === 'p2b2r2';
  const sceneReply = composition || experiment === 'p2b2r1';
  const performance = sceneReply || experiment === 'p2b2';
  const windowed = performance || experiment === 'p2b01';
  const batch = windowed || experiment === 'p15r1';
  requireLwn(batch || experiment === 'p1b' || experiment === 'p1c', 'LWN_EXPERIMENT');
  return { composition, sceneReply, performance, windowed, batch, ...(contact && { contact }),
    ...(contact && experiment !== 'b7a' && { localMeetings: true }),
    ...((experiment === 'b7e' || pairedAddress) && { publicAddress: true }),
    ...(pairedAddress && { pairedAddress }), ...(listenerTimeline && { listenerTimeline }),
    ...((experiment === 'b7i' || contactReturnMode(experiment)) && { actorAside: true }),
    ...(contactReturnMode(experiment) && { contactReturn: true }),
    ...((experiment === 'b7k' || compactEntryMode(experiment)) && { outsideAgency: true }),
    ...(compactEntryMode(experiment) && { compactEntry: true }),
    ...(delivery === 'prose' && { journey: true }),
    ...(proseBoundaryMode(experiment) && { proseBoundary: true }),
    ...(playerFocusMode(experiment) && { playerFocus: true }),
    ...(witnessTimelineMode(experiment) && { witnessTimeline: true }),
    ...(nativeFormatMode(experiment) && { nativeFormat: true }),
    ...(exchangeMode(experiment) && { exchange: true }),
    ...(perspectiveMode(experiment) && { perspective: true }),
    ...(privateContactMode(experiment) && { privateContact: true }),
    ...((experiment === 'b17' || guestReceiptMode(experiment)) && { actorProse: true }),
    ...(guestReceiptMode(experiment) && { guestReceipt: true, pairedProse: true, actionResponse: true }),
    ...((experiment === 'b19' || guestWitnessMode(experiment)) && { authoredPlaces: true }),
    ...(guestWitnessMode(experiment) && { guestWitness: true }),
    ...((experiment === 'b21' || personalRecognitionMode(experiment)) && { sharedRoute: true }),
    ...(personalRecognitionMode(experiment) && { personalRecognition: true }),
    ...((experiment === 'b23' || arrivalReadMode(experiment)) && { sharedAddress: true }),
    ...(arrivalReadMode(experiment) && { arrivalRead: true }),
    ...((experiment === 'b25' || experiment === 'b26' || experiment === 'b27' || experiment === 'b28') && { directedExchange: true, placeChoice: true }),
    ...((experiment === 'b26' || experiment === 'b27' || experiment === 'b28') && { encounterClues: true }),
    ...((experiment === 'b27' || experiment === 'b28') && { personalOpening: true }),
    ...(experiment === 'b28' && { quotedDialogue: true, actorFormat: true }),
    ...((experiment === 'b7m' || delivery) && { movementPair: true }), ...(delivery && { delivery }) };
}

export function compileLwnWork(source, { previous, experiment = 'p1b', openingGrant, writingGuide, sceneOpening, publicRoutes } = {}) {
  const { windowed, performance, guestReceipt, authoredPlaces, sharedRoute, personalOpening, theatreStage, theatreRelay } = lwnMode(experiment);
  const personal = personalContextMode(experiment);
  requireLwn(windowed || openingGrant === undefined, 'LWN_GRANT');
  requireLwn(writingGuide === undefined || (performance && nonempty(writingGuide)), 'LWN_WRITING_GUIDE');
  requireLwn(sceneOpening === undefined || (performance && nonempty(sceneOpening)), 'LWN_SCENE_OPENING');
  const single = typeof source === 'string';
  const raw = single ? { id: 'single', blocks: [
    { id: 'opening', kind: 'opening', text: source, audience: 'public' },
  ] } : source;
  requireLwn(validId(raw?.id) && Array.isArray(raw.blocks) && Array.isArray(raw.actors ?? [])
    && Object.keys(raw).every(k => ['id', 'actors', 'present', 'blocks', 'path', 'title'].includes(k)
      || (personal && k === 'relations') || (authoredPlaces && k === 'places')
      || (experiment === 'preview' && (k === 'calendar' || k === 'stocktake'))), 'LWN_WORK');
  const names = new Map();
  if (personalOpening) {
    requireLwn(!raw.actors || [...raw.actors].every(Boolean), 'LWN_ACTOR');
    requireLwn([...raw.blocks].every(Boolean), 'LWN_BLOCK');
  }
  const actors = (raw.actors ?? []).map((actor, i) => {
    const { id, name = '未具名' } = actor ?? {};
    requireLwn(validActor(id) && (!guestReceipt || !id.startsWith('guest:')) && !names.has(id) && nonempty(name)
      && (!personalOpening || (id.isWellFormed() && name.isWellFormed()))
      && Object.keys(actor).every(k => ['id', 'name', 'path', 'title'].includes(k)), 'LWN_ACTOR', 'actors[' + i + ']');
    names.set(id, name);
    return { id, name };
  });
  const { present = [] } = raw;
  requireLwn(Array.isArray(present) && new Set(present).size === present.length
    && (personalOpening ? [...present] : present).every(id => names.has(id)), 'LWN_PRESENT');
  const here = new Set(present);
  const places = authoredPlaces && Object.hasOwn(raw, 'places')
    ? compilePlaces(raw.places, names, present, sharedRoute ? (publicRoutes === undefined ? [] : publicRoutes) : undefined, experiment === 'preview') : null;
  requireLwn(!sharedRoute || publicRoutes === undefined || places, 'LWN_PLACES');
  const locationId = places?.snapshot.start ?? 'scene';
  const siteNames = theatreStage && new Set(places?.snapshot.sites.map(site => site.name));
  const ids = new Set();
  const byViewer = new Map(['public', 'player', ...names.keys()].map(id => [id, []]));
  const blocks = raw.blocks.map((block, i) => {
    const { id, kind, text, audience: target } = block ?? {};
    const where = 'blocks[' + i + ']';
    const audience = personalOpening && Array.isArray(target) ? Array.from({ length: target.length }, (_, index) => {
      requireLwn(Object.hasOwn(target, index), 'LWN_PERMISSION', where);
      return target[index];
    }) : target;
    requireLwn(validId(id) && !ids.has(id) && nonempty(text)
      && Object.keys(block).every(k => ['id', 'kind', 'text', 'audience', 'path', 'title'].includes(k))
      && ['opening', 'material', 'example'].includes(kind), 'LWN_BLOCK', where);
    ids.add(id);
    const group = Array.isArray(audience);
    const cast = audience === 'cast' && experiment === 'preview' && kind !== 'opening';
    requireLwn(group ? audience.length && new Set(audience).size === audience.length
      && audience.every(a => names.has(a)) : cast || ['public', 'player', 'draft', 'world'].includes(audience),
    'LWN_PERMISSION', where);
    if (kind === 'opening') {
      requireLwn(audience === 'public' || (personalOpening && group && id.isWellFormed() && text.isWellFormed()), 'LWN_OPENING', where);
    } else {
      if (cast && !byViewer.has(castScope)) byViewer.set(castScope, []);
      for (const viewer of group ? audience : [cast ? castScope : audience]) byViewer.get(viewer)?.push({ kind, text, order: i });
    }
    return { id, kind, audience, text };
  });
  if (previous?.protectedSource) {
    requireLwn(!single && previous.sourceId === raw.id, 'LWN_PROTECTED');
    for (const id of previous.blockIds) requireLwn(ids.has(id), 'LWN_MISSING_BLOCK', id);
  }
  const openings = blocks.filter(b => b.kind === 'opening' && b.audience === 'public');
  const personalOpenings = blocks.filter(b => b.kind === 'opening' && Array.isArray(b.audience));
  requireLwn(openings.length === 1, 'LWN_OPENING');
  const openingText = openings[0].text;
  // The store checks world.id on reopen, but not the author's version string.
  const retrieval = experiment === 'p1b' ? null : compileRetrieval(blocks, byViewer);
  const address = [raw.id, actors, present, blocks];
  // p15r1 grants bind the original script; only the full revision includes personal openings.
  const grantAddress = personalOpenings.length ? [raw.id, actors, present,
    blocks.filter(b => b.kind !== 'opening' || b.audience === 'public')] : address;
  const opening = windowed && openingHistory(openingText, here, openingGrant, grantAddress, sceneOpening,
    contactMode(experiment), personalOpenings);
  if (retrieval) address.push(experiment);
  if (opening) address.push(opening.ranges);
  if (performance) address.push({ writingGuide, sceneOpening });
  const relations = personal && relationSnapshot(Object.hasOwn(raw, 'relations') ? raw.relations : [], names);
  const relay = theatreRelay ? indexRelays(relations) : undefined;
  if (relations) address.push(relations);
  if (places) address.push(places.snapshot);
  const calendar = Object.hasOwn(raw, 'calendar') ? compileCalendar(raw.calendar, places) : undefined;
  if (calendar) address.push({ calendar });
  const stocktake = Object.hasOwn(raw, 'stocktake') ? raw.stocktake : undefined;
  if (Object.hasOwn(raw, 'stocktake')) {
    requireLwn(nonempty(stocktake) && stocktake.isWellFormed(), 'LWN_WORK', 'stocktake');
    address.push({ stocktake });
  }
  const revision = revisionOf(address);
  const compiled = compileLwWork({
    world: { id: revision, title: raw.id, opening: {
      locationId, present, summary: openingText, playerOpening: openingText,
      ...(calendar && { time: calendar.time, phase: calendar.phase }),
    } },
    ...(calendar && { lore: { entries: calendarEntries(calendar) } }),
    characters: { fixed: actors.map(({ id, name }) => ({ id, name, profile: name,
      core: { initialLocationId: places ? places.position(id) : here.has(id) ? locationId : undefined } })) },
  });
  return Object.freeze({ ...compiled, revision, openingText, sourceId: raw.id, experiment,
    ...(calendar && { calendar }),
    ...(stocktake && { stocktake }),
    ...(calendar?.returnPoint && { afterReturn: returnedOpening(calendar.returnPoint, places, names) }),
    ...(opening && { openingFor: opening.openingFor }),
    protectedSource: !single, blockIds: Object.freeze([...ids]),
    nameOf: id => names.get(id),
    ...(places && { authoredSite: places.site }),
    ...(places && sharedRoute && { allowsTogether: places.allowsTogether, occupants: places.occupants }),
    ...(relations && { relationsFor: indexRelations(relations, relay) }),
    ...(relay && { relay }),
    ...(siteNames && { reservedSite: name => name === locationId || !!places?.site(name) || siteNames.has(name) }),
    ...(theatreGuestMode(experiment) && { guestReader: byViewer.has(castScope) ? castScope : 'public',
      theatreSources: compileTheatreSources(byViewer, experiment === 'preview' ? phrases : undefined) }),
    ...(retrieval ? { retrieve: retrieval.retrieve, sourceScope: retrieval.sourceScope }
      : { opportunityFor: indexOpportunities(blocks), sourceScope: Object.freeze({ partial: false }) }),
    project(viewer) {
      requireLwn(byViewer.has(viewer), 'LWN_VIEWER');
      const selection = retrieval?.projection(viewer);
      const items = selection?.rows ?? (viewer === 'public' ? byViewer.get('public') : [...byViewer.get('public'), ...byViewer.get(viewer)]);
      return {
        ...(writingGuide !== undefined && { writingGuide }),
        ...(selection?.partial && { partialSource: true }),
        ...(!opening && !names.has(viewer) && { opening: openingText }),
        material: items.filter(row => row.kind === 'material').map(row => row.text),
        examples: items.filter(row => row.kind === 'example').map(row => row.text),
      };
    },
  });
}
