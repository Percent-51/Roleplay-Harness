import { isDeepStrictEqual } from 'node:util';
import { fitsContent } from './continuity.mjs';
import { afterFarewell, checkCircleReplies, checkedSight, circleSight, conversationReply, departurePart, landedBefore, passengersOf, replyAudience, witnessSite } from './experience.mjs';
import { requireLwn } from './work.mjs';
import { performanceGap } from './outside.mjs';

// An address in a player packet is a reference to a line the reader saw,
// never the persistent identity held by a participant's private inbox.
export function guestAddress(value) {
  return typeof value === 'string' && value.startsWith('guest:');
}

export function guestReferences(row) {
  return row.guestReply ? [String(row.turnNumber)] : row.voices ?? [];
}

export function introductionPage(row) {
  return row.turnNumber > 0 && !row.guestReply && !row.unconfirmed && !row.via && row.story?.trim();
}

export function guestPage(view, from) {
  return [...view.history, ...(view.recalledHistory ?? [])].find(row => row.turnNumber > 0
    && (String(row.turnNumber) === from || row.voices?.includes(from)));
}

function addresses(rows) {
  return rows.flatMap(guestReferences).map(from => 'guest:' + from);
}

function byline(row, index) {
  return row.guestReply ? row.firstExchange : row.voiceOrigins?.[index];
}

// A signature is a pointer into the reader's copy. Prefer one fresh pointer
// per person, including when their last two appearances had different casts.
export function latestSignatures(rows) {
  const latest = new Map();
  for (const row of rows) {
    for (const [i, from] of guestReferences(row).entries()) {
      const person = byline(row, i) ?? 'page:' + from;
      if (!latest.has(person) || row.turnNumber > latest.get(person).turnNumber) {
        latest.set(person, { turnNumber: row.turnNumber, ref: 'guest:' + from });
      }
    }
  }
  return latest;
}

// These are addresses in the actual foreground, not a lookup against all
// authored identities. Publication still requires a validated receipt.
export function peopleInView({ contacts, apart = [], approaching = [], history = [], recalledHistory = [], leavingFrom }, locate) {
  const pages = [...history, ...recalledHistory];
  const byTurn = new Map(pages.map(row => [row.turnNumber, row]));
  const local = contacts.map(c => c.id);
  const personal = [...local, ...[...apart, ...approaching].map(c => c.id)];
  const observers = [...local];
  for (const { turnNumber, ref } of latestSignatures(pages).values()) {
    personal.push(ref);
    const place = locate(byTurn.get(turnNumber), ref.slice('guest:'.length), leavingFrom);
    if (place) local.push(ref);
    if (place === 'here') observers.push(ref);
  }
  const common = [...local, ...[...apart.filter(c => c.invited), ...approaching].map(c => c.id)];
  return { local, personal, common, observers };
}

export function limitRecipients(packet, tools, budget, locate) {
  const field = (name, key) => tools.find(t => t.name === name && t.parameters.properties[key]);
  const handoff = field('handoff', 'actorId');
  const address = field('address', 'speakers');
  const sight = field('publish_seen', 'observers');
  const landing = field('at_stop', 'companions');
  if (!handoff && !address && !sight && !landing && !field('depart', 'companions') && !field('arrive', 'companions')) return tools;
  const content = packet.messages.at(-1).content;
  const view = JSON.parse(content);
  if (!view.contacts) return tools;
  const { local, personal, common, observers } = peopleInView(view, locate);
  // Only a current companion or the performer of the previous page can
  // confirm an earlier arrival. Keep that narrower proof even at a full table.
  if (landing) {
    const present = new Set(observers);
    const fields = landing.parameters.properties;
    const choices = fields.companions.items.enum.filter(ref => present.has(ref));
    if (choices.length) fields.companions.items.enum = choices;
    else delete fields.companions;
  }
  const allowed = tools.filter(t => (t !== handoff || personal.length) && (t !== address || common.length)
    && (t !== sight || observers.length));
  if (sight && observers.length) sight.parameters.properties.observers.items.enum = observers;
  // Tool builders reuse a string schema for names, quotations and places.
  // Even a structured clone preserves that alias: replace only the address
  // property, never attach an enum to the shared string or its array item.
  const scoped = structuredClone(allowed);
  const list = (field, ids) => ({ ...field, items: { ...field.items, enum: ids } });
  for (const spec of scoped) {
    const fields = spec.parameters.properties;
    if (spec.name === 'handoff' && fields.actorId) fields.actorId = { ...fields.actorId, enum: [...new Set(personal)] };
    if ((spec.name === 'depart' || spec.name === 'arrive') && fields.companions) {
      if (local.length) fields.companions = list(fields.companions, local);
      else delete fields.companions;
    }
    if (spec.name === 'address' && fields.speakers) {
      const ids = [...new Set(common)];
      fields.speakers = list(fields.speakers, ids);
      fields.listeners = list(fields.listeners, ids);
    }
  }
  return fitsContent({ ...packet, tools: scoped }, content, budget) ? scoped : allowed;
}

// A direct handoff may cite an existing performance, but cannot use a
// person's first appearance as if it were already their own signed reply.
export function personalDelivery(part, content, sceneTurn) {
  if (part.name !== 'handoff' || !guestAddress(part.args.actorId)) return part;
  const { actorId, excerpt, toward, from: other } = part.args;
  const from = actorId.slice('guest:'.length);
  const view = JSON.parse(content);
  const page = guestPage(view, from);
  const index = page ? guestReferences(page).indexOf(from) : -1;
  if (index < 0) {
    // An uncredited scene is only a lead. Identifying someone in the
    // original page is still required before anyone can hear a word.
    if (sceneTurn && page?.turnNumber === sceneTurn && !page.voices && !page.via
      && !page.unconfirmed && page.story?.trim() && toward === undefined
      && (other === undefined || other === from)) {
      return { ...part, name: 'guest', args: { from, excerpt }, firstAppearance: true };
    }
    return { unconfirmed: true };
  }
  const delivery = { ...part, name: 'guest', args: { from, excerpt, ...(toward !== undefined && { toward }) } };
  if (other === undefined) return delivery;
  // A reference to a previous stop belongs to the route. A second credit
  // can corroborate the addressee, never select a different person.
  const cited = guestPage(view, other);
  if (toward && cited?.place === toward && String(cited.turnNumber) === other) {
    return { ...delivery, destinationFrom: other };
  }
  if (other === from || other === String(page.turnNumber)) return delivery;
  const prior = cited ? guestReferences(cited).indexOf(other) : -1;
  const origin = byline(page, index);
  return prior >= 0 && origin !== undefined && origin === byline(cited, prior) ? delivery : { unconfirmed: true };
}

// An explicit delivery stands on the current player's words and a known
// address. Never use adjacent prose to create a person or grant perception.
export function directAddress(part, content) {
  if (part.name === 'address') return true;
  if (part.name === 'handoff') return part.args.toward === undefined && part.args.from === undefined;
  if (part.name !== 'guest' || Object.keys(part.args).some(k => k !== 'from' && k !== 'excerpt')) return false;
  const page = guestPage(JSON.parse(content), part.args.from);
  return page && guestReferences(page).includes(part.args.from);
}

export function visiblePeople(content, ids) {
  if (!ids?.length || new Set(ids).size !== ids.length) return false;
  const { contacts, history, recalledHistory = [] } = JSON.parse(content);
  const shown = new Set([...contacts.map(p => p.id), ...addresses([...history, ...recalledHistory])]);
  return ids.every(id => shown.has(id));
}

// A writer may draft several lines for different speakers instead of
// addressing them. These choices never dispatch. A fresh choice must not
// widen any recognised utterance or give a listener somebody else's voice.
export function conversationDraft(choices, packet, unique) {
  const { contacts, inputText, history, recalledHistory = [] } = JSON.parse(packet.messages[0].content);
  const here = new Set(contacts.map(p => p.id));
  const pages = new Set(addresses([...history, ...recalledHistory]));
  const audience = ({ name, args }) => ({
    speakers: name === 'handoff' ? [args.actorId] : name === 'guest' ? ['guest:' + args.from] : args.speakers,
    listeners: args.listeners ?? [], excerpt: args.excerpt,
  });
  const { name, args } = choices[0];
  requireLwn(['handoff', 'guest', 'address'].includes(name) && choices.every(c => c.name === name
    && c.args.toward === args.toward && (name === 'guest' || c.args.from === args.from)), 'LWN_INCOMPLETE');
  // A closed set of delivery proposals is distinct from permission to
  // execute any of them. Only plain, local utterances can be re-addressed.
  const scope = name === 'handoff' ? ['actorId', 'excerpt'] : name === 'guest'
    ? ['from', 'excerpt'] : ['speakers', 'listeners', 'excerpt'];
  if (choices.some(c => Object.keys(c.args).some(field => !scope.includes(field)))) return;
  const drafts = choices.map(audience);
  const ids = new Set();
  for (const { speakers, listeners, excerpt } of drafts) {
    const people = [...speakers, ...listeners];
    requireLwn(new Set(people).size === people.length && excerpt.trim() && excerpt.isWellFormed(), 'LWN_TOOL');
    if (!speakers.length) return;
    for (const id of people) {
      if (guestAddress(id)) {
        if (!pages.has(id)) return;
      } else requireLwn(here.has(id), 'LWN_TARGET');
      ids.add(id);
    }
  }
  const quoted = drafts.filter(d => unique(inputText, d.excerpt));
  if (!quoted.length && name === 'guest') return;
  function allows(reply) {
    const { speakers, listeners, excerpt } = audience(reply);
    const subset = rows => speakers.length && speakers.every(id => rows.some(d => d.speakers.includes(id)))
      && listeners.every(id => rows.some(d => d.listeners.includes(id)));
    if (!quoted.length) return subset(drafts);
    return quoted.some(d => d.excerpt.includes(excerpt) && subset([d]));
  }
  return { ids: [...ids], excerpt: inputText, allows, personalPage: name === 'guest' };
}

// An incorrect quotation cannot reach a listener. If the whole audience
// was already within reach, the writer can point back into the actual input
// without repeating their names or being shown the failed quotation.
export function recheckLine(part, packet, budget, tool, resolve) {
  const { name, args } = part;
  const content = packet.messages[0].content;
  if (!directAddress(part, content) || args.sight !== undefined || part.firstAppearance) return;
  const audience = name === 'address' ? { speakers: args.speakers, listeners: args.listeners ?? [] }
    : { speakers: [name === 'guest' ? 'guest:' + args.from : args.actorId], listeners: [] };
  if (!audience.speakers.length) return;
  const page = JSON.parse(content);
  const here = new Set(page.contacts.map(c => c.id));
  const group = gatherCircle({ args: audience, playerContent: content }, from => {
    const row = guestPage(page, from);
    if (row && !row.via) return resolve(from);
  });
  if (!group || ![...group.speakers, ...group.listeners].every(id => here.has(id) || group.guests.has(id))) return;
  const system = '这一步还没交给任何人。只看 inputText 和已经发表的现场。audience 是可能接话和旁听的人，不是已经发生的事。'
    + '玩家确实正对他们说话或做出动作，才用 address 指出这些人全都能感知的连续原文，逐字照录。不夹私想、旁人的话或你拟的答复。'
    + '若只是玩家自己的事、要先去别处、还没见到人或分不清，直接写手边动作或周围环境，不代人答话、移动或决定。';
  const address = tool('address', '只交给这次 audience 里的人，不改变谁接话、谁旁听。', { excerpt: { type: 'string', minLength: 1 } });
  const body = JSON.stringify({ ...page, audience });
  const review = { ...packet, tools: [address], system, messages: [{ role: 'user', content: body }] };
  if (fitsContent(review, body, budget)) return { review, guests: group.guests };
}

// The first proposal has not been delivered. Let its writer confirm whether
// the original words stand on their own for the people actually here. Never
// turn a bystander into a speaker, or an old address into proof of presence.
export async function recheckAudience(part, signal, budget, perform, tool, locate) {
  const { speakers, listeners = [], excerpt } = part.args;
  const view = JSON.parse(part.playerContent);
  const ids = [...speakers, ...listeners];
  const here = new Set(view.contacts.map(c => c.id));
  if (new Set(ids).size !== ids.length) return;
  const guests = new Map(), located = new Set();
  for (const ref of ids) {
    if (here.has(ref)) continue;
    if (!guestAddress(ref)) return;
    const from = ref.slice('guest:'.length);
    const page = guestPage(view, from);
    if (!page) return;
    if (!guestReferences(page).includes(from)) continue;
    const match = locate(page, from);
    if (!match || located.has(match.person.meeting.id)) return;
    located.add(match.person.meeting.id);
    if (match.here) {
      here.add(ref);
      guests.set(ref, match.person);
    }
  }
  if (ids.every(id => here.has(id))) return;
  const group = { speakers: speakers.filter(id => here.has(id)), listeners: listeners.filter(id => here.has(id)) };
  if (!group.speakers.length) return;
  delete view.draft;
  const content = JSON.stringify({ ...view, proposed: { ...group, excerpt } });
  const packet = { role: 'player', signal, maxTokens: budget.maxTokens, messages: [{ role: 'user', content }],
    system: '刚才还没有人听见。有人没有在这里确认接触，不能凭旧页认定他也到了。若玩家已经把同一句原话说给 proposed 里这些在场的人，'
      + '而且不依赖没找到的人，不是仅对缺席者的私话，才确认按原分工听或答。否则只写眼前环境，不替任何人回答或作决定。',
    tools: [tool('address', '只确认 proposed 里的原话和收件人。', {})] };
  if (!fitsContent(packet, content, budget)) return;
  const result = await perform(packet, true);
  if (result.name === 'address') {
    const person = ref => guests.get(ref)?.meeting.id ?? ref;
    return { group: { speakers: group.speakers.map(person), listeners: group.listeners.map(person),
      guests: new Map([...guests.values()].map(entry => [entry.meeting.id, entry])) } };
  }
  if (result.text) return { text: result.text };
}

export function gatherCircle(part, resolve) {
  const { speakers = [], observers } = part.args;
  let { listeners = [] } = part.args;
  if (observers) {
    // A request to react never grants someone the right to see the scene.
    if (!speakers.every(ref => observers.includes(ref))) return;
    listeners = observers.filter(ref => !speakers.includes(ref));
  }
  const guests = new Map();
  const seen = new Set();
  let visible;
  function identify(values, observing = false) {
    const ids = [];
    for (const ref of values) {
      let id = ref;
      if (guestAddress(ref)) {
        const from = ref.slice('guest:'.length);
        if (!visible) {
          const body = JSON.parse(part.playerContent);
          visible = new Set([...body.history, ...(body.recalledHistory ?? [])].flatMap(guestReferences));
        }
        if (!visible.has(from)) return;
        const guest = resolve(from, observing);
        if (!guest) return;
        id = guest.meeting.id;
        guests.set(id, guest);
      }
      if (seen.has(id)) return;
      seen.add(id);
      ids.push(id);
    }
    return ids;
  }
  const active = identify(speakers);
  const audience = active && identify(listeners, part.args.sight !== undefined);
  if (audience) return { speakers: active, listeners: audience, guests };
}

export function contactFor(lwn, id) {
  const direct = lwn.guestContacts?.find(entry => entry.id === id) ?? (lwn.guestContact?.id === id ? lwn.guestContact : undefined);
  if (direct) return direct;
  const [edge] = lwn.sources;
  return passengersOf(edge).find(person => person.id === id);
}

// Invitations, refusals and actual movement share one receipt. The speaker
// order also gives any later reference its meaning on the printed page.
export function checkCompany(lwn, endpoint) {
  const { guestContacts = [] } = lwn;
  const { story, sources } = departurePart(lwn);
  const [edge, ...replies] = sources;
  const invited = edge.receivers;
  requireLwn(lwn.binding.experiment === 'preview' && !lwn.guestContact && !lwn.encounter && !lwn.appearance
    && edge.origin === 'input' && edge.author === 'player' && (edge.kind === 'action' || edge.kind === 'speech')
    && edge.public === false && edge.circle === true && !edge.withActor && !edge.transition
    && edge.locationId && edge.locationId !== endpoint && edge.destinationId === endpoint
    && isDeepStrictEqual(edge.address, invited) && edge.withActors?.length && new Set(invited).size === invited.length
    && isDeepStrictEqual(invited.filter(guestAddress), guestContacts.map(p => p.id)), 'LWN_STALE_SOURCE');
  const joined = [], waiting = [];
  let index = 0, end = 0;
  for (const id of invited) {
    const reply = replies[index]?.author === id ? replies[index++] : undefined;
    const together = reply?.transition === 'accompany';
    if (reply) {
      const { start, end: next } = reply;
      const heardBeforeLeaving = edge.kind === 'speech' && !joined.length && !together && reply.circle === true;
      requireLwn(reply.origin === 'story' && reply.kind === 'performance' && reply.locationId === edge.locationId
        && !reply.experience && !reply.relayTo && !reply.afterExit && !reply.afterParting
        && reply.public === false && (heardBeforeLeaving ? isDeepStrictEqual(reply.receivers, invited)
          : !reply.circle && isDeepStrictEqual(reply.receivers, [id]))
        && (together ? reply.destinationId === endpoint : !reply.destinationId && !reply.transition)
        && Number.isSafeInteger(start) && Number.isSafeInteger(next) && start >= end && next <= story.length
        && next > start && story.slice(start, next).trim()
        && story.slice(end, start) === performanceGap(story.slice(0, end), story.slice(start, next)), 'LWN_STALE_SOURCE');
      if (together) joined.push(id);
      else waiting.push(id);
      end = next;
    }
  }
  requireLwn(index === replies.length && end === story.length && isDeepStrictEqual(edge.withActors, joined), 'LWN_STALE_SOURCE');
  return { invited, joined, waiting };
}

// The public-to-this-circle statements are the only route between two
// inboxes. Validate the entire ordered audience, including silent listeners.
export function checkCircle(lwn, meeting, locationId) {
  const { guestContacts } = lwn;
  const member = contactFor(lwn, meeting.id);
  requireLwn(member?.turnNumber === meeting.turnNumber && isDeepStrictEqual(member.origin, meeting.origin), 'LWN_STALE_SOURCE');
  if (conversationReply(lwn.sources)) {
    const audience = replyAudience(lwn, locationId);
    requireLwn(audience.includes(meeting.id)
      && isDeepStrictEqual(audience.filter(guestAddress), guestContacts.map(p => p.id)), 'LWN_STALE_SOURCE');
    return;
  }
  const sight = checkedSight(lwn);
  if (sight) {
    requireLwn(sight.locationId === locationId && sight.receivers.includes(meeting.id)
      && isDeepStrictEqual(sight.receivers.filter(guestAddress), guestContacts.map(p => p.id)), 'LWN_STALE_SOURCE');
    return;
  }
  const [edge] = lwn.sources;
  const participants = edge.origin === 'input' && edge.withActors
    ? checkCompany(lwn, locationId).invited : checkConversation(lwn, locationId);
  requireLwn(participants.includes(meeting.id), 'LWN_STALE_SOURCE');
}

export function checkConversation(lwn, endpoint) {
  const { sources, guestContacts = [], story } = lwn;
  const offset = sources[0]?.destinationId ? 1 : 0;
  const input = sources[offset];
  const watching = circleSight(sources, offset);
  const received = watching ? [...input.receivers, ...watching.receivers] : input?.receivers;
  const locationId = input?.atOrigin ? witnessSite(lwn, input.receivers[0], endpoint) : endpoint;
  requireLwn(lwn.binding.experiment === 'preview' && !lwn.guestContact && !lwn.encounter && !lwn.appearance
    && input?.origin === 'input' && (input.kind === 'speech' || input.kind === 'action' && !watching)
    && input.author === 'player'
    && input.public === false && input.circle === true && input.locationId === locationId && !input.destinationId
    && !input.transition && received.length && new Set(received).size === received.length
    && Array.isArray(input.address) && isDeepStrictEqual(input.receivers.slice(0, input.address.length), input.address)
    && isDeepStrictEqual(received.filter(guestAddress), guestContacts.map(p => p.id)), 'LWN_STALE_SOURCE');
  if (input.atOrigin) requireLwn(offset && !watching && locationId !== endpoint, 'LWN_STALE_SOURCE');
  else if (offset) requireLwn(landedBefore(sources[0], locationId, input.start), 'LWN_STALE_SOURCE');
  if (!afterFarewell(lwn)) checkCircleReplies(story, input, sources.slice(offset + (watching ? 2 : 1)));
  return received;
}
