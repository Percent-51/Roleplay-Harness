import { fitsContent } from './continuity.mjs';
import { describedPlace } from './contact.mjs';
import { searchClue } from './memory.mjs';
import { fitScene } from './scene-continuity.mjs';
import { guestPage, guestReferences, peopleInView, visiblePeople } from './theatre-acquaintances.mjs';
import { checkOldSign } from './theatre-revisit.mjs';
import { requireLwn } from './work.mjs';

// Paragraph breaks are layout, not a requirement to reproduce the old
// typesetting. Map back to one unbroken span of the signed original.
export function originalPassage(story, quote) {
  if (!quote?.trim() || !quote.isWellFormed() || story.includes(quote)) return quote;
  const breaks = /[\r\n\u2028\u2029]/gu;
  const wanted = quote.replace(breaks, '');
  const plain = story.replace(breaks, '');
  const start = plain.indexOf(wanted);
  if (start < 0 || start !== plain.lastIndexOf(wanted)) return;
  let offset = 0, first;
  for (let i = 0; i < story.length; i++) {
    if ('\r\n\u2028\u2029'.includes(story[i])) continue;
    if (offset === start) first = i;
    if (++offset === start + wanted.length) return story.slice(first, i + 1);
  }
}

// Refuse an imitation of the transport envelope, never parse it as a
// performance or a private note. Quoting a tag inside prose is harmless.
export function printedEnvelope(text) {
  if (typeof text !== 'string') return false;
  // Providers may use the action name as wrapper and switch dialects at
  // the first field. Only scan connected, line-initial runs of tags.
  const frames = /^[^\S\r\n]*<[^\s/<>][^<>]*>((?:\s*<(?:name>[^<>]*<\/name|[^\s/<>][^<>]*)>)+)/gimu;
  const namedField = /<(?:[｜|]DSML[｜|]\s*)?(?:parameter|tool_result)\s+name\s*=/iu;
  for (const [, inner] of text.matchAll(frames)) if (namedField.test(inner)) return true;
  return false;
}

// Recognise only a machine boundary for an operation actually offered on
// this call. Never infer arguments, a recipient, or an act from printed text.
export function printedChoice(text, tools) {
  if (typeof text !== 'string' || !text.includes('<')) return false;
  let fence;
  for (const raw of text.split(/[\r\n\u2028\u2029]/u)) {
    const line = raw.trim();
    const marker = /^(?:~{3,}|\x60{3,})/u.exec(line)?.[0];
    if (fence) {
      if (line === fence) fence = undefined;
    } else if (marker) fence = marker;
    else {
      const name = /^<([^\s"'<>/]+)[^<>]*>$/u.exec(line)?.[1];
      if (name && (/^tool_calls?$/iu.test(name) || tools.some(t => t.name.toLowerCase() === name.toLowerCase()))) return true;
    }
  }
  return false;
}

const field = { type: 'string', minLength: 1 };

// The writer may offer both halves of a visit at once. Neither proposal
// runs. Reconsider the one actual meeting, not a guessed address from a
// name, a misquoted itinerary or a home inferred from the speaker's ID.
export async function proposedVisit(ports, stage, packet, choices, unique, selectOnly, tool) {
  if (choices.length !== 2) return;
  const walk = choices.find(p => p.name === 'arrive')?.args;
  const voice = choices.find(p => p.name === 'guest' || p.name === 'handoff');
  if (!walk || walk.companions !== undefined || !voice) return;
  const call = voice.args;
  const simple = voice.name === 'guest' ? ['from', 'portrayal', 'excerpt'] : ['actorId', 'excerpt'];
  if (Object.keys(call).some(k => !simple.includes(k))) return;
  const unconfirmed = { unconfirmed: true };
  const playerContent = packet.messages[0].content;
  const view = JSON.parse(playerContent);
  const { inputText } = view;
  const { excerpt, locationId } = walk;
  if (!locationId.trim() || !unique(inputText, excerpt) || !unique(inputText, call.excerpt)
    || inputText.indexOf(excerpt) + excerpt.length > inputText.indexOf(call.excerpt)
    || view.departure && (stage.arrival?.companion || stage.arrival?.companions?.length)) return unconfirmed;
  const cited = voice.name === 'guest' && guestPage(view, call.from);
  if (cited?.via) return unconfirmed;
  if (ports.work.reservedSite(locationId)) {
    // A passer-by in the departure scene is not a resident's address. Retry
    // only the player's step through the usual clock and doorway checks.
    if (choices[0].name !== 'arrive' || walk.from !== undefined || choices.some(p => p.text.trim())) return unconfirmed;
    const alone = stage.road && stage.road === view.departure && !stage.waiting.length && !view.contacts.length;
    if (!alone || !view.arrivalOptions.some(o => o.locationId === locationId && o.alone)
      || !ports.work.authoredSite(locationId)?.residents) return unconfirmed;
    if (!cited || cited !== view.history.at(-1) || cited.turnNumber !== stage.arrival.turnNumber
      || cited.unconfirmed || cited.attemptedMove || guestReferences(cited).length || !cited.story
      || !call.portrayal?.trim() || !originalPassage(cited.story, call.portrayal)) return unconfirmed;
    return { name: 'arrive', text: '', args: { locationId, excerpt } };
  }
  if (!cited || !guestReferences(cited).includes(call.from) || !cited.place || call.portrayal !== undefined
    || choices.some(p => p.text.trim())) {
    // Only the player can take this step. Neither the prose nor the proposed
    // audience leaves this function; an actual conversation must start anew.
    if (!stage.road || stage.waiting.length || walk.from !== undefined || view.contacts.length) return unconfirmed;
    delete view.draft;
    const earlierView = cited && cited.turnNumber < stage.arrival.turnNumber && !cited.unconfirmed
      && !cited.guestReply && !cited.voices && call.portrayal?.trim()
      && originalPassage(cited.story, call.portrayal) ? cited : undefined;
    return { unconfirmed: true, crossing: { args: walk, playerContent: JSON.stringify(view), frontView: packet, earlierView } };
  }
  const from = String(cited.turnNumber);
  const stop = stage.select(cited.place, excerpt, false, from, playerContent);
  if (!stop?.revisit) return unconfirmed;
  delete view.draft;
  const previousMeeting = { turnNumber: cited.turnNumber, place: cited.place };
  const content = JSON.stringify({ ...view, previousMeeting, movement: excerpt, greeting: call.excerpt });
  const check = { ...packet, messages: [{ role: 'user', content }],
    system: 'movement 和 greeting 是 inputText 中先后的两句原话。只核这一次是不是到旧地找旧人。'
      + '玩家确实独自回到 previousMeeting 的同一处、随后正向当时接话的本人当面说 greeting，才用 arrive。'
      + '店名和旧址的叫法可以不同。不要假定人在。另一个人、来路、含私想、同名的另一处、只是想去或拿不准，答未确认，不写正文。',
    tools: [tool('arrive', '确认这一步确为回访那一处，后话只留给那位本人，不携带别人。', {})] };
  if (!fitsContent(check, content, ports.budget) || !(await selectOnly(check))) return unconfirmed;
  return { name: 'arrive', text: '', args: { locationId: cited.place, excerpt, from },
    selectedStop: stop, greeting: call, playerContent };
}

// A name taken from the start of a trip is a destination, not proof that
// it is a *new* destination. Resolve the address before publishing a draft
// or inviting anyone there. Direct visits with an explicit page bypass this.
function formerAddress(stage, view, name) {
  const here = row => row.place === name && !row.unconfirmed && !row.via;
  const visible = [...view.history, ...(view.recalledHistory ?? [])].filter(here);
  const before = view.history.find(row => row.turnNumber > 0)?.turnNumber;
  const leads = before > 1 ? [...stage.earlierStops(name, before, { soloArrival: true, visible })] : [];
  if (visible.length || leads.length) return { name, view, here, leads, visible };
}

async function stopOnRoute({ budget }, stage, part, address, excerpt, selectOnly, tool) {
  const { name, view, here, leads, visible } = address;
  if (!part.frontView || name === view.place || excerpt === undefined) return;
  delete view.draft;
  const check = { ...part.frontView,
    system: 'movement 是玩家这次选择的行动，departure 若有是来路。结合已发表的经历辨认 proposedName。'
      + '确实独自走到原来那一处，才选当时的楼。明确到了同名的另一处选新址。只提到、还在门外或拿不准，答未确认。不写正文，不判断谁在。',
    tools: [tool('arrive', 'from 填所见原址停留过的楼号。', { from: field }),
      tool('new_place', '确已到同名的另一处，不带原来的经历。', {})] };
  const recalled = [...view.recalledHistory ?? []];
  let content, kept = [];
  function fit() {
    return fitScene(view, stage.arrival?.turnNumber, history => {
      if (!kept.every(row => history.includes(row))) return;
      if (![...history, ...recalled].some(here)) return;
      const body = JSON.stringify({ ...view, history, recalledHistory: recalled, movement: excerpt, proposedName: name });
      if (fitsContent(check, body, budget)) return { body, history };
    });
  }
  if (visible.length) {
    const current = fit();
    content = current?.body;
    kept = current?.history.filter(here) ?? [];
  }
  for (const lead of leads) {
    recalled.push(lead.row);
    const next = fit();
    if (!next) { recalled.pop(); continue; }
    content = next.body;
    lead.bind();
  }
  if (!content) return;
  const choice = await selectOnly({ ...check, messages: [{ role: 'user', content }] });
  if (choice?.name === 'new_place') return choice;
  if (choice?.name !== 'arrive') return;
  const { from } = choice.args;
  const delivered = JSON.parse(content);
  if ([...delivered.history, ...delivered.recalledHistory].some(row => here(row) && String(row.turnNumber) === from)) {
    return { name: 'arrive', stop: stage.select(name, excerpt, false, from, content) };
  }
}

// A destination the player named may be a familiar word for a stop on
// the author's route. Only the player perspective can tell. Never resolve
// this from a substring match or the attempted landing's prose.
async function namedRoute(ports, stage, part, view, name, excerpt, selectOnly, tool) {
  if (!part.frontView || !excerpt?.includes(name) || !view.arrivalOptions?.some(o => o.minutes)) return;
  const mapped = view.arrivalOptions.filter(o => o.minutes);
  const content = JSON.stringify({ origin: view.leavingFrom ?? view.journeyOrigin ?? view.place,
    movement: excerpt, proposedName: name, routes: mapped, clock: view.clock });
  const check = { ...part.frontView, messages: [{ role: 'user', content }],
    system: 'movement 是玩家自己选的行动。只辨认这一次落脚处，不写稿，不替玩家另选去处。'
      + 'proposedName 可能是路线里的俗称，也可能确实是另一处。已经走完了这段路且进到了 routes 中的原址才指认。'
      + '确实去了别的地方才选新址。仅仅提到、未出发、门外停步、仍在途中或拿不准就直接答未确认。',
    tools: [tool('arrive', '确认已到了这里。', { locationId: { ...field, enum: mapped.map(o => o.locationId) } }),
      tool('new_place', '已在另外的地方落脚，和已给的路线不是一处。', {})] };
  if (!fitsContent(check, content, ports.budget)) return { unresolved: true };
  const choice = await selectOnly(check);
  if (choice?.name === 'new_place') return;
  if (choice?.name !== 'arrive' || !mapped.some(o => o.locationId === choice.args.locationId)) return { unresolved: true };
  return { stop: stage.select(choice.args.locationId, excerpt, false) };
}

// The same shop can have been described under a street's name. Reuse
// retrieval as a lead, not a verdict: the front can recognise a previously
// visited place only by its visible page. A new place is still possible.
export async function recogniseStop(ports, stage, part, target, actions) {
  const { selectOnly, tool } = actions;
  const { work, budget } = ports;
  const { locationId: name, excerpt, from } = part.args;
  if (!part.frontView || !target || from !== undefined || target.revisit || !name || work.reservedSite(name)) return target;
  const view = JSON.parse(part.playerContent);
  if (view.departure && (stage.arrival?.companion || stage.arrival?.companions?.length)) return target;
  const address = stage.road && formerAddress(stage, view, name);
  if (address) {
    const choice = await stopOnRoute(ports, stage, part, address, excerpt, selectOnly, tool);
    return choice?.name === 'new_place' ? target : choice?.stop;
  }
  if (target.roadFrom) return checkProposedStop(ports, stage, part, target, view, actions);
  if (!excerpt?.includes(name)) return target;
  const mapped = await namedRoute(ports, stage, part, view, name, excerpt, selectOnly, tool);
  if (mapped) return mapped.stop;
  const clue = searchClue(name, true, true);
  if (!clue) return target;
  // The address label alone is not independent evidence of a prior visit.
  const leads = [...view.history, ...(view.recalledHistory ?? [])].filter(p => p.place && !p.unconfirmed && !p.via
    && p.place !== view.place && clue.matches(p.story));
  if (!leads.length) return checkProposedStop(ports, stage, part, target, view, actions);
  delete view.draft;
  const content = JSON.stringify({ ...view, movement: excerpt, destination: name });
  const check = { ...part.frontView, messages: [{ role: 'user', content }],
    system: '玩家已选择 movement。只辨认 destination 是不是当初确实去过、停留过的那一处。'
      + '店铺和原先记下的街道称呼可能不同。确是同一处，指回当时的楼。仅仅提及、同一路上另一个地点、相似名字或无法确认，都不把两处合并。不要写正文。',
    tools: [tool('arrive', '从旧现场指出确实是同一处的楼号。', { from: { ...field, enum: leads.map(p => String(p.turnNumber)) } })] };
  if (!fitsContent(check, content, budget)) return target;
  const selected = await selectOnly(check);
  if (!selected) return target;
  const prior = leads.find(p => String(p.turnNumber) === selected.args.from);
  if (prior) return stage.select(prior.place, excerpt, false, selected.args.from, part.playerContent);
}

async function checkProposedStop(ports, stage, part, target, view, actions) {
  if (!target || part.greeting || part.looking || part.discardedDraft || ports.work.experiment !== 'preview') return target;
  const decision = await checkOldSign(ports, stage, part, view, actions, target);
  if (!decision?.unconfirmed) return decision ?? target;
}

const samePeople = (actual = [], proposed = []) => actual.length === proposed.length
  && actual.every((id, i) => id === proposed[i]);

// Re-read a player's decision, never the prose that was mistaken for it.
// An already identified destination is fixed, not permission to pick another.
export async function reconsiderJourney(packet, stage, part, tool, perform, unique, budget) {
  const { actorId, companions, from, locationId } = part.args;
  if (actorId !== undefined) return;
  const content = packet.messages[0].content;
  const leaving = part.name === 'depart';
  if (companions !== undefined) {
    if (leaving && visiblePeople(content, companions)) return reconsiderCompany(packet, companions, tool, perform, unique, budget);
    return;
  }
  const view = JSON.parse(content);
  let stop;
  if (from !== undefined) {
    const row = guestPage(view, from);
    if (part.name !== 'arrive' || !row || row.via || row.unconfirmed && !row.arrivedHere
      || String(row.turnNumber) !== from || row.place !== locationId) return;
    stop = stage.select(locationId, '', false, from, content);
    if (!stop?.revisit) return;
    view.previousVisit = { turnNumber: row.turnNumber, place: row.place };
  }
  const move = leaving ? tool('depart', '玩家自己确实独自出发。', { excerpt: field })
    : stop ? tool('arrive', '已独自回到 previousVisit 同一处，不能把另一个同名地方算进去。', { excerpt: field })
      : tool('arrive', '确已独自走到一处新地方。locationId 用摘录中的原名或 arrivalOptions 编号。',
        { locationId: field, excerpt: field });
  const original = stop ? JSON.stringify(view) : content;
  const take = { ...packet, tools: [move], messages: [{ role: 'user', content: original }],
    system: '只看已发表的现场与 inputText。若这一步确实发生，只从 inputText 一字不改地摘出这一次行动。'
      + '不要摘后面的事、复述、续写或替玩家决定。打算、等人、邀请、指路、不能确定时，只在原地写可见的过渡，不代人回应。' };
  if (!fitsContent(take, original, budget)) return;
  const reply = await perform(take, { references: [] });
  if (!reply.name) return reply.text?.trim() ? reply : undefined;
  if (reply.name !== move.name || !unique(view.inputText, reply.args.excerpt)) return;
  if (stop) return { ...reply, selectedStop: stop, args: { from, locationId, excerpt: reply.args.excerpt } };
  if (part.text?.trim()) {
    // Never turn a descriptive address into permission to switch routes,
    // enlarge the original movement, or make a different decision instead.
    if (!part.args.excerpt.includes(reply.args.excerpt)) return;
    if (!leaving) {
      const authorised = view.arrivalOptions.some(p => p.locationId === locationId);
      if (authorised ? reply.args.locationId !== locationId : !reply.args.excerpt.includes(reply.args.locationId)) return;
    }
  }
  return { ...reply, playerContent: content, frontView: packet };
}

// The writer chose real people, but the passage was not in the player's
// words. Keep the recipients fixed; only the writer can locate the original.
async function reconsiderCompany(packet, ids, tool, perform, unique, budget) {
  const view = JSON.parse(packet.messages[0].content);
  const contacts = ids.map(id => view.contacts.find(p => p.id === id) ?? { id });
  const content = JSON.stringify({ ...view, contacts });
  const take = { ...packet, messages: [{ role: 'user', content }],
    system: '只看 inputText 和已发表的现场。contacts 是刚才选中的同伴，谁也还没有收到话。'
      + '若玩家现在已和他们动身，用 depart。只是当面说话、邀请或商量，用 address。两者都只逐字摘他们共同能感知的唯一连续原文，不夹私想或旁人的话。'
      + '不确定就写当下的动作或环境，留在原处，不替人答应或作决定。',
    tools: [tool('depart', '已与这些人动身，仍由各人决定跟不跟。', { excerpt: field }),
      tool('address', '仅把此句交给刚才选中的人。', { excerpt: field })] };
  if (!fitsContent(take, content, budget)) return;
  const choice = await perform(take, { references: [] });
  if (!choice.name) return choice.text?.trim() ? choice : undefined;
  const { excerpt } = choice.args;
  if (!unique(view.inputText, excerpt)) return;
  if (choice.name === 'depart') return { name: 'depart', args: { companions: ids, excerpt }, playerContent: content };
  if (choice.name === 'address') return { name: 'address', args: { speakers: ids, excerpt }, playerContent: content };
}

// Allow a single player view after the goodbye without displacing a
// source, a speaker, or a choice of destinations. Re-selection uses the
// original packet: it can only identify the existing farewell.
export function offerPartingView(packet, budget) {
  const tools = packet.tools.map(t => t.name !== 'address' ? t : {
    ...t, parameters: { ...t.parameters, properties: { ...t.parameters.properties,
      performance: { ...field, description: '只告知（speakers 为空）时，可接写独自离开后只有玩家感到的沿途变化。不要重复告别、写人的反应或写成已经抵达。' },
    } },
  });
  const next = { ...packet, tools };
  return fitsContent(next, packet.messages[0].content, budget) ? next : packet;
}

// Once the player has started a solo trip, several complete proposals are
// still only drafts. Never choose an order, execute a prefix, or retain any
// of their prose. A farewell cannot gain recipients or quote a wider span.
export async function reconsiderRoad(part, packet, perform, unique, budget) {
  const content = packet.messages[0].content;
  const view = JSON.parse(content);
  const oldStops = [...view.history, ...(view.recalledHistory ?? [])].filter(h => h.place && h.turnNumber > 0);
  const badReference = reply => reply.name === 'arrive' && reply.args.from !== undefined
    && !oldStops.some(h => String(h.turnNumber) === reply.args.from && h.place === reply.args.locationId);
  const before = view.inputText.slice(0, view.inputText.indexOf(view.departure));
  const mixedFarewell = part.name === 'address' && unique(view.inputText, part.args.excerpt)
    && !view.departure.includes(part.args.excerpt) && !before.includes(part.args.excerpt);
  if (!part.proposals && (!(badReference(part) || mixedFarewell) || part.text.trim())) return part;
  const choices = part.proposals ?? [part];
  const declined = { unconfirmed: true };
  if (choices.some(p => p.text.trim() || !['address', 'arrive'].includes(p.name))) return declined;
  const farewells = choices.filter(p => p.name === 'address' && unique(view.inputText, p.args.excerpt));
  const tools = packet.tools.filter(t => t.name === 'address' && farewells.length
    || t.name === 'arrive' && choices.some(p => p.name === 'arrive'));
  if (!tools.length) return declined;
  const take = { ...packet, tools };
  if (mixedFarewell) {
    // The audience was already chosen. Show the two sides of the cut
    // separately instead of asking for a second copy of the same long line.
    const { speakers, listeners = [] } = part.args;
    const body = JSON.stringify({ ...view, inputText: before, audience: { speakers, listeners } });
    take.messages = [{ role: 'user', content: body }];
    take.system = '玩家已经动身。原地的 audience 还没收到这次告别。inputText 是动身前的原文，departure 是动身那一段。'
      + '若他们确实听到或看见了什么，只从其中一段用 address 摘原文，不拼接，不夹心思、去向或路程。'
      + '没有就只写沿途所见，不替人接话，不写到站。';
    const [address] = tools;
    take.tools = [{ ...address, description: '听众和分工不变。只填共同感知的原文 excerpt。',
      parameters: { ...address.parameters, required: ['excerpt'] } }];
  } else {
    take.system = '玩家已独自动身，谁也还没听到话。从原来的 departure 接这一步，只写一处，不能兼做两件事。'
      + (farewells.length ? '若要告别，只用 address 摘原地的人共同听到的原话。动身前和 departure 中分开选一处，不夹私想、去向或路程。' : '')
      + '已走到选择的地方才用 arrive。在 arrivalOptions 中的地方即便换了称呼也只用它的 locationId，不写 performance。新地点只填 locationId 和完整现场 performance。重访旧处才填 from，值为那一页楼号，绝不是出发地。'
      + '其他情况直接写沿路所见，不交代谁在场、代答或替玩家改选。';
  }
  if (!fitsContent(take, take.messages[0].content, budget)) return declined;
  const fresh = await perform(take, { references: [] });
  if (fresh.unusable || badReference(fresh)) return declined;
  if (fresh.name === 'address') {
    if (mixedFarewell && fresh.args.speakers === undefined && fresh.args.listeners === undefined) {
      const { speakers, listeners = [] } = part.args;
      fresh.args = { speakers, listeners, excerpt: fresh.args.excerpt };
    }
    const { speakers, listeners, excerpt } = fresh.args;
    if (!unique(view.inputText, excerpt) || !farewells.some(({ args }) => args.excerpt.includes(excerpt)
      && samePeople(speakers, args.speakers) && samePeople(listeners, args.listeners))) return declined;
  }
  return fresh;
}

// Offer only an addition to the original decision, never trade an earlier
// page or an existing action for this shorthand. Both parts have the same
// local audience; an invitation to return is not proof of attendance.
export function offerActionAndWords(packet, budget, tool, locate) {
  const content = packet.messages[0].content;
  const { observers } = peopleInView(JSON.parse(content), locate);
  if (!observers.length) return;
  const people = { type: 'array', items: { type: 'string', enum: observers }, uniqueItems: true };
  const act = tool('act_then_speak', '玩家已就地做成自己的动作，紧接着对人说话。action 和 words 依次照摘 inputText 中的动作和原话，分别唯一。'
    + 'performance 只写做成后当场可见的结果，不抄话、不带私想、不代人行动。speakers 自己回应，listeners 只旁听，都要既看见又听见。',
  { action: field, performance: field, words: field, speakers: { ...people, minItems: 1 }, listeners: people },
  ['action', 'performance', 'words', 'speakers']);
  const next = { ...packet, tools: [...packet.tools, act], system: packet.system
    + '先做成再开口，用 act_then_speak 让对方先见结果再听原话。若只是打算、自称、还等别人同意或交出，照常交本人决定。' };
  if (fitsContent(next, content, budget)) return { packet: next, act, observers };
}

// An action quotation locates the player's choice. It is neither the
// completed performance nor part of the words a listener actually heard.
export function actionAndWords(part, offered, unique) {
  const playerContent = offered.packet.messages[0].content;
  const { inputText } = JSON.parse(playerContent);
  const { action, words, performance, speakers, listeners = [] } = part.args;
  const observers = [...speakers, ...listeners];
  if (part.text.trim() || !speakers.length || !unique(inputText, action) || !unique(inputText, words)
    || !performance.trim() || !performance.isWellFormed() || inputText.includes(performance.trim())
    || performance.includes(words) || new Set(observers).size !== observers.length
    || !observers.every(ref => offered.observers.includes(ref))) return { unconfirmed: true };
  const start = inputText.indexOf(words);
  const at = inputText.indexOf(action);
  if (at + action.length > start) return { unconfirmed: true };
  return { name: 'publish_seen', text: '', args: { speakers, observers, sight: performance }, playerContent, story: performance,
    spoken: { start, end: start + words.length, afterAction: { start: at, end: at + action.length, original: action } } };
}

// The writer may keep a performance without publishing a bystander's
// scripted reaction. Select whole paragraphs in order, not a montage of
// fragments. The final audience sees the exact page that the player saw.
export function sharedPerformance(draft, { sight, performance, speakers }) {
  if (performance === undefined) return speakers?.length ? undefined : { story: draft, sight };
  if (sight !== undefined || !performance.trim() || !performance.isWellFormed()) return;
  const paragraphs = text => text.split(/[\r\n\u2028\u2029]/u).map(row => row.trim()).filter(Boolean);
  const chosen = paragraphs(performance);
  let i = 0;
  for (const row of paragraphs(draft)) {
    if (row === chosen[i] && ++i === chosen.length) return { story: performance, sight: performance };
  }
}

// Spend space on an optional response only if the existing view fits as-is.
// Never evict an earlier witness just to offer another speaking turn.
export function withWitnesses(packet, content, budget, witness) {
  const speakers = { type: 'array', items: field, uniqueItems: true };
  const reactions = { ...witness,
    description: witness.description + '用 performance 时，若有人需要当场自己反应，可从 observers 中按顺序选 speakers。公开的回应同圈人也能听见。',
    parameters: { ...witness.parameters, properties: { ...witness.parameters.properties, speakers } } };
  for (const option of [reactions, witness]) {
    const review = { ...packet, tools: [...packet.tools, option] };
    if (fitsContent(review, content, budget)) return review;
  }
}

export function reviewScene(edit, stage, state, budget, tool, locate, exchangeTurn) {
  // Use the writer's existing editing pass, not an extra arbiter. A regular
  // character's decision cannot be made in a transition they never received.
  const content = edit.messages[0].content;
  const page = JSON.parse(content);
  if (!page.draft) return edit;
  if (edit.tools.some(t => t.name === 'guest')) {
    const familiar = [...page.history, ...(page.recalledHistory ?? [])].filter(row => guestReferences(row).length);
    if (familiar.length) {
      const review = { ...edit, system: edit.system + '旁白换了称呼或接着写同一场事，人不会因此换掉。若是已接过话的人作答、拒绝、改变主意或处置物件，交还他自己。安静做事、普通景物或遇到新人照常写。' };
      if (fitsContent(review, content, budget)) edit = review;
    }
    if ((page.contacts.length || familiar.length) && page.draft?.trim()) {
      const offer = fitScene(page, stage.routeProof?.stop.arrival, history => {
        const { observers } = peopleInView({ ...page, history }, locate);
        if (!observers.length) return false;
        const body = history === page.history ? content : JSON.stringify({ ...page, history });
        const seen = tool('publish_seen', '只交眼前已做成的结果。observers 是这次确实看见或听见的一圈人。整篇能发表且只需见证，用 sight 逐字摘一段共见原文。否则用 performance 留下 draft 中当众呈现的完整自然段，原文原序，不发表其余段落。两种写法不混。',
          { observers: { type: 'array', items: { type: 'string', enum: observers }, minItems: 1, uniqueItems: true },
            sight: field, performance: field }, ['observers']);
        const review = { ...edit, system: edit.system
          + '先分清：等别人答话、办事或拿主意，直接交玩家原话，不能把草稿替他写的回答当成他看见的事。'
          + '若先由玩家念完、做完或演示，才用 publish_seen 把现场成果给人。只留他们能直接感知的部分，别带上私想、密语和代答。安静旁观也可以。' };
        review.messages = [{ role: 'user', content: body }];
        return withWitnesses(review, body, budget, seen);
      }, exchangeTurn);
      if (offer) edit = offer;
    }
  }
  if (!edit.tools.some(t => t.name === 'arrive') || state.lwnStop?.inTransit
    && (stage.arrival?.companion || stage.arrival?.companions?.length)) return edit;
  const option = tool('publish_here', '玩家主动到了新落脚处，整篇 draft 可以原样发表。place 是落脚处原名或描述。整句就是独自落脚，只报 place 即选中整句，不必抄写。含有私想或别的事，须用 excerpt 逐字摘出实际行动。',
    { excerpt: field, place: field }, ['place']);
  const checked = { ...edit, tools: [...edit.tools, option],
    system: edit.system + '例外：若玩家这一步确已独自到了一个新的即兴地点，原稿准确自然，不替旁人接话也无需改动，可用 publish_here 保留原稿。'
      + '只是说起、等人、在路上、已有旧址、同行或另需本人回应时不用。' };
  return fitsContent(checked, edit.messages[0].content, budget) ? checked : edit;
}

// Looking for a stranger can be the first sight of their workplace. A
// failed address can never give the stranger a voice or a past. Let the
// writer finish only the player's own established, unaccompanied journey.
export async function firstSightOnRoad(ports, stage, part, activity, { tool, perform, unique }) {
  const { budget, work } = ports;
  const { from, excerpt } = part.args;
  if (!part.frontView || part.discardedDraft || !stage.road || stage.arrival.companion
    || stage.arrival.companions?.length || stage.waiting.length || Object.keys(part.args)
      .some(k => !['from', 'excerpt', 'portrayal'].includes(k))) return;
  const view = JSON.parse(part.playerContent);
  const page = guestPage(view, from);
  if (view.contacts.length || (page && !page.unconfirmed) || !unique(view.inputText, excerpt)) return;
  const rows = [...view.history, ...(view.recalledHistory ?? [])];
  // Whoever was already entrusted with a voice here needs their original
  // reference. Keep previousEncounter available even if the last try failed.
  if (rows.some(row => guestReferences(row).length || row.turnNumber > stage.arrival.turnNumber
      && row.story?.trim() && !row.unconfirmed)) return;
  const content = JSON.stringify({ journeyOrigin: stage.routeProof.edge.place, departure: stage.road,
    actions: activity, inputText: view.inputText, clock: view.clock, situation: view.situation, writingGuide: view.writingGuide,
    arrivalOptions: view.arrivalOptions });
  const shot = { ...part.frontView, messages: [{ role: 'user', content }],
    system: '你在写一段玩家独自走过的路。journeyOrigin 是起点，departure 是他选的行动，actions 仅是随后做的尝试。这些话还没有人接到。'
      + '若由来路和眼下亲自做的事，确定已在一个新的地方停下办事，用 arrive 写这一次真实看到的门面、环境和偶遇的人在做什么。'
      + '不要让他们接话、承认已听见、办成交易或替玩家选择。未到、打算、隔空问、等人或旧地点就直接写沿途可见的事，别解释。',
    tools: [tool('arrive', '只在一个从未去过、不在 arrivalOptions 的新地方落脚。locationId 填短地名，performance 是完整现场。',
      { locationId: field, performance: field })] };
  if (!fitsContent(shot, content, budget)) return;
  const choice = await perform(shot, { references: [] });
  if (choice.text?.trim()) return { text: choice.text, unresolved: true };
  if (choice.name !== 'arrive') return { unconfirmed: true };
  const { locationId: place, performance } = choice.args;
  if (!performance?.trim() || !performance.isWellFormed() || !place?.trim() || work.reservedSite(place)
    || formerAddress(stage, view, place)) return { unconfirmed: true };
  // Only the new page can record the place. No previous attempted delivery,
  // old name or unsent answer participates in the publication decision.
  return { name: 'publish_here', args: { place }, story: performance, text: '', frontView: shot,
    playerContent: JSON.stringify({ ...JSON.parse(content), history: [] }) };
}

// A name can help the writer recognise a previous stop, but only an
// explicit pointer into this view can select its existing identity.
export async function soloStop(ports, stage, part, name, excerpt, actions) {
  const { selectOnly, tool } = actions;
  const { from, performance } = part.args;
  if (!name?.trim()) return;
  if (ports.work.reservedSite(name)) {
    if (part.name !== 'arrive' || !part.frontView || from !== undefined || !part.playerContent) return;
    const view = JSON.parse(part.playerContent);
    if (!view.departure || view.departure !== excerpt || !view.arrivalOptions.some(o => o.locationId === name)) return;
    const content = JSON.stringify({ leavingFrom: view.leavingFrom, movement: excerpt,
      destination: view.arrivalOptions.find(o => o.locationId === name), clock: view.clock });
    const arrive = { ...part.frontView, messages: [{ role: 'user', content }],
      system: '只核实脚下。movement 是玩家出发时的原话。只有他自己已经选定了这处 destination，且确已走完这段路进到该处，才确认。'
        + '经过、朝某处走、门外张望、打算或还要另做选择，答未确认。不代答、不写稿。',
      tools: [tool('arrive', '我确认已经到达该处。', {})] };
    if (!fitsContent(arrive, content, ports.budget) || !(await selectOnly(arrive))) return;
    return stage.select(name, excerpt, false);
  }
  if (from !== undefined) return stage.select(name, excerpt, false, from, part.playerContent);
  const view = JSON.parse(part.playerContent);
  const address = formerAddress(stage, view, name);
  if (address) {
    const choice = await stopOnRoute(ports, stage, part, address, excerpt, selectOnly, tool);
    if (choice?.name !== 'new_place') return choice?.stop;
  } else {
    const mapped = await namedRoute(ports, stage, part, view, name, excerpt, selectOnly, tool);
    if (mapped) return mapped.stop;
  }
  let target;
  if (part.name === 'publish_here') target = await publishedStop(ports, stage, part, selectOnly, tool);
  else if (performance === undefined) target = stage.select(name, excerpt, false);
  else target = await publishedStop(ports, stage, { ...part, story: performance, args: { place: name, excerpt } }, selectOnly, tool);
  return address ? target : checkProposedStop(ports, stage, part, target, view, actions);
}

// One previously unpublished story can be accepted by its own writer as
// the final public-to-player text. No residence, identity or audience is
// derived from it; named destinations use their existing permission path.
async function publishedStop({ work, budget }, stage, part, selectOnly, tool) {
  const { place, excerpt } = part.args;
  if (!part.story?.trim() || !part.story.isWellFormed() || !place.trim() || place !== place.trim() || !place.isWellFormed()
    || work.reservedSite(place) || place.includes('\0') || place === '途中') return;
  const view = JSON.parse(part.playerContent);
  if (place === view.place) return;
  // A whole-page choice never turns a private aside into a place name.
  // Ground the name in the signed scene or get the writer's confirmation.
  const chosen = excerpt !== undefined && stage.select(place, excerpt, false);
  if (chosen) return chosen;
  if (part.story.includes(place)) {
    const described = stage.select(place, part.story, false);
    if (described) return { ...described, storyPlace: true };
    return;
  }
  if (!part.frontView) return;
  // A description (e.g. the courtyard behind the shop) is not necessarily
  // a contiguous quotation. Let the writer settle that distinction instead
  // of accepting any invented address or demanding a literal shop sign.
  const content = JSON.stringify({ ...view, draft: part.story, proposedName: place, movement: excerpt ?? view.inputText });
  const check = { ...part.frontView, messages: [{ role: 'user', content }],
    system: '你是写这篇稿的人。仅当 movement 是玩家本次实际选择的行动，确已独自走到落脚处，proposedName 只是对 draft 里这同一处的描述，整篇可原样发表时，才确认。'
      + '名字不必逐字一样。旧址、同伴、尚在路上、只提及、另一个地方或有疑问，答未确认，不写正文。',
    tools: [tool('publish_here', '确认原稿中的同一处与描述吻合，不引入另一地点。', {})] };
  if (!fitsContent(check, content, budget)) return;
  if (await selectOnly(check)) return describedPlace(work, place);
}

export function checkPublishedPlace(work, turn, before, after) {
  const [edge, story, ...rest] = turn.trace.lwn.sources;
  requireLwn(work.experiment === 'preview' && edge.storyPlace === true && !edge.roadFrom && !edge.revisit
    && !edge.inTransit && !edge.withActor && !edge.withActors && !edge.receivers.length
    && !work.reservedSite(edge.destination) && edge.destination !== before.lwnPlace
    && story?.origin === 'story' && story.author === 'player' && story.kind === 'performance'
    && !story.public && !story.receivers.length && !story.unresolvedContact && story.locationId === after.locationId
    && story.start === 0 && story.end === turn.narrativeText.length && !rest.length
    && (edge.described === true ? edge.destination.trim() === edge.destination && edge.destination !== '途中'
      && !edge.destination.includes('\0') && edge.destination.isWellFormed() && !!edge.destination
      : turn.narrativeText.includes(edge.destination)), 'LWN_STALE_SOURCE');
}
