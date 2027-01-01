import { clockTimePattern, passageTool } from './calendar.mjs';
import { fitsContent } from './continuity.mjs';
import { performanceGap } from './experience.mjs';
import { peopleInView } from './theatre-acquaintances.mjs';
import { originalPassage, printedEnvelope, withWitnesses } from './theatre-prose.mjs';
import { requireLwn } from './work.mjs';

// The writer of a scheduled change never sees the player's plan or the
// future calendar. It starts from what has actually happened here.
export async function turningPoint(events, state, now, original, actions, travelling) {
  const { work, budget } = events;
  const view = JSON.parse(original.messages[0].content);
  // A new crossing changes the audience. Neither the departure directory
  // nor earlier guest signatures on the player's page prove they came too.
  const audience = travelling ? { contacts: travelling, departing: true }
    : { ...view, contacts: state.present.map(id => ({ id, name: work.nameOf(id) })) };
  const place = work.authoredSite?.(state.locationId)?.name ?? state.lwnPlace ?? '开场地点';
  const journey = state.lwnStop?.inTransit && {
    from: view.journeyOrigin ?? view.place,
    vicinity: work.authoredSite?.(state.lwnStop.anchor)?.name,
  };
  const here = { place, surroundings: work.authoredSite?.(state.locationId)?.description,
    ...(journey && { journey }), clock: now.clock, sceneNow: now.sceneNow,
    happeningNow: now.happeningNow, ...(now.local && { local: now.local }) };
  const content = JSON.stringify(here);
  const packet = { role: 'player', signal: original.signal, maxTokens: budget.maxTokens,
    system: '此刻 happeningNow 已发生，计划被打断。只写玩家在 place 最先能感知到的现场和迫在眉睫的处境。'
      + '用自然正文，不讲规则或全局，不越过眼下的选择，不代替玩家和认识的人做事、说话或决定生死。只写外部可感知的事。local 若有，只供把握当地条件，不要预支日后的困难。'
      + (journey ? 'journey 是实际来路和所在一带。沿着来处写路上，不能搬到另一片区域，不能说已经回到起点或进了目的地。' : ''),
    messages: [{ role: 'user', content }], tools: [] };
  requireLwn(fitsContent(packet, content, budget), 'LWN_BUDGET');
  const proposal = await performAtScene(events, state, packet, audience, actions);
  if (!proposal.unconfirmed) return proposal;
  // The event is due even if the proposed view was unusable.
  return actions.perform({ ...packet, tools: [] }, false);
}

// Preserve each person's own performance at the starting point. The new
// scene is seen on the road and can never quote from these earlier replies.
export async function interruptedJourney(events, state, now, original, actions, departure, references) {
  const { text, sources } = departure;
  const [edge] = sources;
  const travelling = new Set(edge.withActors);
  const people = new Map();
  edge.receivers.forEach((id, i) => {
    if (travelling.has(id)) people.set(references[i], id);
  });
  const contacts = Array.from(people, ([ref, id]) => ({ id: ref, name: events.work.nameOf(id) }));
  const moment = await turningPoint(events, state, now, original, actions, contacts);
  const scene = moment.story ?? moment.text;
  const prefix = text + performanceGap(text, scene);
  const start = prefix.length;
  edge.interrupted = true;
  const page = { origin: 'story', author: 'player', kind: 'performance', public: false, receivers: [],
    locationId: state.locationId, start, end: start + scene.length };
  sources.push(page);
  if (moment.name === 'publish_seen') {
    const { sight, observers } = moment.args;
    const offset = start + scene.indexOf(sight);
    const receivers = observers.map(ref => people.get(ref));
    sources.push({ ...page, kind: 'observation', receivers, start: offset, end: offset + sight.length });
  }
  return { ...departure, text: prefix + scene };
}

// A danger check also knows the player's intentions. Preserve the evidence
// it needs first; share only an explicitly selected visible result.
export async function performAtScene({ budget, traces, archive }, state, packet, audience, { perform, tool, locate, selectOnly }, dangerSite) {
  const { observers } = peopleInView(audience, locate);
  if (observers.length) {
    const instruction = dangerSite
      ? '玩家还活着，有人目睹这一刻的新结果才选。performance 写这一幕，sight 逐字摘其中一处大家实际能看见或听见的结果。不要摘心思、动机、旧事或密谈。observers 只选真正目睹的人，不替他们反应。'
      : '同场者能直接感知才选。performance 是玩家眼前的完整景象。observers 只选此刻实际目睹者。只看见或听到其中一部分，sight 逐字摘一处共同感知的新现象，绝不把原先的准备、私事一并交给他们；整段都是共同现象才可省 sight。没人确认时直接写正文。';
    const witnessed = tool('in_view', instruction, {
      performance: { type: 'string', minLength: 1 },
      sight: { type: 'string', minLength: 1 },
      observers: { type: 'array', items: { type: 'string', enum: observers }, minItems: 1, uniqueItems: true },
    }, ['observers', 'performance']);
    const known = JSON.stringify({ ...JSON.parse(packet.messages[0].content), nearby: audience.contacts });
    // The travellers have already spoken for themselves on this page.
    const plain = { ...packet, tools: [...packet.tools, witnessed] };
    const offer = audience.departing ? fitsContent(plain, known, budget) && plain : withWitnesses(packet, known, budget, witnessed);
    if (offer) {
      packet.tools = offer.tools;
      packet.messages[0].content = known;
    }
  }
  const site = dangerSite ?? traces.groundHere(packet, state.locationId);
  let outgoing = packet;
  if (site.pages.length && packet.tools.some(t => t.name === 'in_view') && observers.length > audience.contacts.length) {
    const scenes = new Map(site.pages.filter(p => p.view.scene).map(p => [p.view.turnNumber, p]));
    outgoing = archive.withBylines(packet, { audience, observers: new Set(observers), scenes });
  }
  let first = outgoing;
  if (site.inspect) {
    const look = tool('look_here', '可查看这里实际留下过的布置、损坏等环境变化，判断是否影响眼前处境。不查对话和打算。', {});
    const offer = { ...outgoing, tools: [...outgoing.tools, look] };
    if (fitsContent(offer, offer.messages[0].content, budget)) first = offer;
  }
  if (site.bring) first = site.bring(first, audience.history);
  let proposal;
  while (true) {
    const history = site.consult?.(first);
    proposal = await perform(history?.offer ?? first, false);
    if (proposal.name === 'search_history') {
      first = history.read(proposal.args.query);
      if (!first) return { unconfirmed: true };
      continue;
    }
    if (proposal.name !== 'look_here') break;
    const current = { ...first, tools: outgoing.tools };
    const checked = await site.inspect(current, tool, selectOnly);
    // The tools-free rewrite of an unusable event must see the same evidence.
    if (checked) Object.assign(packet, checked);
    first = checked ?? current;
  }
  if (proposal.name !== 'in_view') return proposal;
  return sharedChange(proposal, JSON.stringify(audience), observers, !!dangerSite);
}

// After a public interval, a finished scene may differ from the draft:
// the writer had to remove another person's invented answer. Reuse the
// current audience and ask for an exact span of the published version.
export function offerSharedChange(edit, budget, tool, locate) {
  const content = edit.messages[0].content;
  let observers = edit.tools.find(t => t.name === 'publish_seen')?.parameters.properties.observers;
  if (locate) {
    // The in-place continuation has no draft or publication tool. Use only
    // the audience of the final view, without adding a round of replies.
    const ids = peopleInView(JSON.parse(content), locate).observers;
    if (!ids.length) return edit;
    observers = { type: 'array', items: { type: 'string', enum: ids }, minItems: 1, uniqueItems: true };
  }
  if (!observers) return edit;
  const view = tool('in_view', 'performance 写给玩家的完整终稿，不代人应答。sight 逐字摘终稿中大家实际看见或听见的同一处新变化，绝不夹带私想、旧话或暗中发生的事。observers 只选亲历者。', {
    performance: { type: 'string', minLength: 1 }, sight: { type: 'string', minLength: 1 }, observers,
  }, ['observers', 'performance', 'sight']);
  const ready = { ...edit, system: edit.system
    + '刚才那段公开时段已经过去，不代表事情办成了。现场确有变化且别人也亲历时，用 in_view 给见证人留下这一刻。无人留意就直接写。' };
  if (locate) {
    const offer = { ...ready, tools: [...ready.tools, view] };
    return fitsContent(offer, content, budget) ? offer : edit;
  }
  return withWitnesses(ready, content, budget, view) ?? edit;
}

export function sharedChange(proposal, playerContent, observers, requireSight) {
  const { performance, observers: ids, sight: excerpt, speakers } = proposal.args;
  if (proposal.text.trim() || !performance.trim() || !performance.isWellFormed() || printedEnvelope(performance)) {
    return { unconfirmed: true };
  }
  const sight = excerpt === undefined && !requireSight ? performance : originalPassage(performance, excerpt);
  if (!ids.length || ids.some(id => !observers.includes(id)) || !sight?.trim() || !sight.isWellFormed()
    || !performance.includes(sight) || performance.indexOf(sight) !== performance.lastIndexOf(sight)) return { text: performance };
  return { name: 'publish_seen', text: '', story: performance, playerContent, independent: true,
    args: { observers: ids, sight, speakers } };
}

// Wait for the end of the current public condition, not for a hidden
// schedule. The next condition and its timing stay with the world clock.
export function offerSceneEnd(packet, budget) {
  const clock = packet.tools.find(t => t.name === 'elapse');
  if (!clock) return packet;
  const content = packet.messages[0].content;
  if (!JSON.parse(content).sceneNow) return packet;
  const until = { type: 'string', enum: ['scene_end'],
    description: '已在原地等到 sceneNow 描述的这一段结束时，单填此项。不猜具体时间，不用它等人、等别的事或跳到下一次。' };
  const parameters = { ...clock.parameters, properties: { ...clock.parameters.properties, until } };
  const offer = { ...packet, tools: packet.tools.map(t => t === clock ? { ...clock, parameters } : t) };
  return fitsContent(offer, content, budget) ? offer : packet;
}

// The original time alone cannot identify a day. Preserve the choices the
// writer actually had, never the guessed time or a hidden schedule.
export function incompleteClock(args, presented) {
  if (Object.keys(args).length === 1 && clockTimePattern.test(args.toTime))
    return presented.tools.find(t => t.name === 'elapse');
}

export function reviewClock(packet, clock, budget, tool) {
  const { toDay, toTime, until } = clock.parameters.properties;
  const system = '刚才只报了时分，日序不明，钟还没走。只按已发生的生活和 inputText 重新判断一次。'
    + '确已等到终点才单用 elapse，不附正文。不能确定就不拨钟，' + packet.system;
  const options = until ? [{ toDay, toTime, until }, { toDay, toTime }] : [{ toDay, toTime }];
  for (const fields of options) {
    const description = '终点必须同时报当地日序和时分，当天也不省略日序。'
      + (fields.until ? '若只知道等到了眼前这段场景结束，单填 until。' : '');
    const choice = tool('elapse', description, fields, fields.until ? [] : ['toDay', 'toTime']);
    const offer = { ...packet, system, tools: [choice] };
    if (fitsContent(offer, packet.messages[0].content, budget)) return offer;
  }
}

// Time the lead-in to a proposed journey before anyone agrees to it.
// An ordinary conversation is not a proposed journey.
export async function elapsedAtCut({ work, budget }, state, front, part, { selectOnly, tool, uniqueExcerpt, together, firstLeg }) {
  const departing = part.name === 'depart';
  const joining = together && part.frontView && part.args.toward;
  if (!joining && !departing && !['arrive', 'at_stop', 'publish_here'].includes(part.name)) return;
  const { inputText, history, clock, place, arrivalOptions, placeDescription, sceneNow, local } = JSON.parse(front.messages[0].content);
  const { excerpt, companions } = part.args;
  const prefix = uniqueExcerpt(inputText, excerpt) ? inputText.slice(0, inputText.indexOf(excerpt)) : undefined;
  if (joining && prefix === undefined) return;
  const activity = prefix && /[^\s\p{P}]/u.test(prefix);
  // A proposed joint arrival is not yet a trip, even at a new address.
  const beforeAction = !!(joining || activity || state.lwnWalk || (part.name === 'arrive' && companions?.length && prefix !== undefined));
  const start = state.lwnClockAt ?? work.lifeStart ?? 0;
  const played = history.filter(p => p.turnNumber > start && !p.unconfirmed && p.story)
    .map(({ input, story }) => ({ input, story }));
  // A new departure can finish the activity begun on the arrival page.
  // Continuing through a doorway is not a second occasion to time it.
  const justArrived = departing && start && state.lwnPrevious?.turnNumber === start && !state.lwnStop?.inTransit;
  const atReading = justArrived && history.find(p => p.turnNumber === start && !p.unconfirmed)?.story;
  const onRoad = firstLeg && history.some(p => p.turnNumber === start && !p.unconfirmed && p.story === firstLeg.story)
    && firstLeg.excerpts;
  const otherActivity = !!(played.length || atReading || activity);
  if (!otherActivity && !onRoad) return;
  const routes = arrivalOptions.filter(p => p.minutes).map(({ name, minutes }) => ({ name, minutes }));
  const page = { clock, place, ...(atReading && { atReading }), played,
    inputText: beforeAction ? prefix ?? '' : inputText, ...(!beforeAction && routes.length && { routes }) };
  const elapsed = await readClock(page, { budget, signal: front.signal, tool, selectOnly,
    beforeAction, placeDescription, sceneNow, local, onRoad, otherActivity });
  if (elapsed) return { elapsed, beforeAction };
}

// A quiet beat after a conversation can finish more than a sentence. Use
// the same time judgment as a journey, but neither a draft nor a route.
export async function elapsedInPause({ work, budget }, state, { content, packet }, { tool, selectOnly }) {
  const { inputText, history, clock, place, placeDescription, sceneNow, local } = JSON.parse(content);
  const start = Math.max(state.lwnClockAt ?? 0, state.lwnPrevious?.turnNumber ?? 0, work.lifeStart ?? 0);
  if (!sceneNow || start + 1 >= state.turn) return;
  const pages = history.filter(row => row.turnNumber > start);
  if (pages.length !== state.turn - start || pages.some((p, i) => p.turnNumber !== start + i + 1
    || !p.story || p.unconfirmed || p.via || p.attemptedMove)) return;
  const played = pages.map(({ input, story }) => ({ input, story }));
  return readClock({ clock, place, sceneNow, played, inputText }, { budget, signal: packet.signal, tool, selectOnly,
    placeDescription, sceneNow, local });
}

async function readClock(page, { budget, signal, tool, selectOnly, beforeAction, placeDescription, sceneNow, local, onRoad, otherActivity }) {
  const content = JSON.stringify(page);
  const packet = { role: 'player', signal, maxTokens: budget.maxTokens,
    system: '只判断时间。clock 是上次对表的时刻，played 是此后已经发表的生活，inputText 是眼下这一步。'
      + (page.atReading ? 'atReading 是上次对表时的现场，不重算抵达和已过的时间。只算这之后真正发生的事。' : '')
      + '从 clock 算到现在，做事、交谈、等候和休息都可能耗时，不能只算最后一段路。只提到或打算做的事不计，不补写未见的经历。参考 routes 时只算实际走过的路，不预支余程。'
      + '确有时间经过，只调用一次 elapse，不附正文或解释。能确定当地终点就报日序和时分，不必倒算；只知道时长就报总时长。仍是同一分钟或拿不准，直接答未变。'
      + (beforeAction ? '眼下只给出了先前的部分，只算这段确实发生的事，不计算接下来的话和路。' : ''),
    messages: [{ role: 'user', content }], tools: [passageTool(tool)] };
  if (!fitsContent(packet, content, budget)) return;
  let evidence = page;
  function offer(extra, guidance) {
    const next = { ...evidence, ...extra };
    const context = JSON.stringify(next);
    const system = packet.system + guidance;
    if (!fitsContent({ ...packet, system }, context, budget)) return false;
    evidence = next;
    packet.system = system;
    packet.messages[0].content = context;
    return true;
  }
  // Keep the existing interval when the earlier, complete road scene does
  // not fit. A departure by itself is no reason to ask about an empty page.
  if (onRoad) {
    const fit = offer({ onRoad }, 'onRoad 是对表后、played 之前已发表的沿途经历。同行各人的同一段路只算一次，不重算出发前的事或整段路。');
    if (!fit && !otherActivity) return;
  }
  // The venue may supply hours or a duration. Read only the conditions
  // available at this cut, without displacing the actions to be timed.
  if (placeDescription || sceneNow || local) {
    offer({ placeDescription, sceneNow, local }, '场所说明与当地条件只用于核对已发生的过程。日程、开门时间或一般耗时本身不代表已经做完。');
  }
  const canWaitHere = sceneNow && (beforeAction || page.sceneNow);
  const decision = await selectOnly(canWaitHere ? offerSceneEnd(packet, budget) : packet);
  if (decision?.name === 'elapse') return decision.args;
}

// Different intentions in a single complete proposal are not a transport
// failure. No arguments from that proposal are executable or re-used here.
export async function orderByTime(packet, choices, budget, selectOnly) {
  const { draft, ...original } = JSON.parse(packet.messages[0].content);
  const content = JSON.stringify(original);
  const proposed = new Set(choices.map(c => c.name));
  const first = { ...packet, messages: [{ role: 'user', content }],
    system: '只用 inputText 和已发表的现场，选择实际发生的第一件事。clock 是已经走过的时间。'
      + (original.measuredBeforeDeparture ? 'measuredAt 当楼只算到动身前，别漏掉此后已走过的路。' : 'measuredAt 及之前不重复计算。')
      + '睡了一觉、工作几天、等待结束，按真实终点或经过的时间用 elapse。只是说起、打算或约定的时间不计。'
      + '若先到达、再等候，先确认脚下。其他人自己决定。只选一件原生工具，不写故事或标签，拿不准就答未确认。',
    tools: packet.tools.filter(t => proposed.has(t.name) && t.name !== 'publish_here' && t.name !== 'publish_seen') };
  if (fitsContent(first, content, budget)) {
    const chosen = await selectOnly(first);
    if (chosen) return { ...chosen, text: '' };
  }
  return { unconfirmed: true, ...(proposed.has('elapse') && proposed.has('arrive') && { unresolvedArrivalTime: true }) };
}

// A road is not a place to spend the rest of one's life. The player can
// choose to resume a settled routine, not just finish the original trip.
// This read has the existing player's view, not the upcoming event.
export async function resumedVisit(part, stage, calendar, { budget }, { selectOnly, tool, unique }) {
  if (!stage.road || stage.arrival.companion || stage.arrival.companions?.length || stage.waiting.length) return;
  const front = part.frontView;
  if (front.tools.some(t => t.name === 'at_stop')) return;
  const plan = calendar.plan(part.args);
  if (!plan?.event) return;
  const content = front.messages[0].content;
  const view = JSON.parse(content);
  const stops = [...view.history, ...view.recalledHistory ?? []].filter(row => row.turnNumber > 0
    && row.turnNumber < stage.arrival.turnNumber && row.place && !row.unconfirmed && !row.via);
  if (!stops.length) return;
  const from = new Set(stops.map(p => String(p.turnNumber)));
  const now = JSON.stringify({ place: view.place, clock: view.clock, elapsedMinutes: plan.to - plan.from,
    inputText: view.inputText, visits: stops });
  const check = { ...front, messages: [{ role: 'user', content: now }],
    system: '到眼下仅过去了 elapsedMinutes 分钟。玩家原来在途中。只根据 inputText 中自己已在过的日子和 visits 中亲自去过的现场，判断现在在哪里。'
      + '只有明确按原来的生活独自回到某一处，期间已经来得及走到，而且此时确实在那里，才用 arrive。不要用过去上过班、打算、路过、别人曾在或后面几天的安排替他做决定。'
      + '若尚在路上、只提名字、同行、同名不确定、缺到达依据或作息不符，答未确认。只判断玩家自己的位置，不写故事。',
    tools: [tool('arrive', 'from 指向实际去过的那一页，excerpt 逐字摘出 inputText 的生活行动，不要带其他事情。', {
      from: { type: 'string', enum: [...from] }, excerpt: { type: 'string', minLength: 1 },
    })] };
  if (!fitsContent(check, now, budget)) return;
  const choice = await selectOnly(check);
  if (choice?.name !== 'arrive' || !from.has(choice.args.from) || !unique(view.inputText, choice.args.excerpt)) return;
  const visit = stops.find(p => String(p.turnNumber) === choice.args.from);
  const target = stage.select(visit.place, choice.args.excerpt, false, choice.args.from, content);
  if (target?.revisit) return { target, excerpt: choice.args.excerpt };
}

// Account for the order of a journey and a wait without publishing either
// proposal. The selected location still goes through takeFooting, including
// the separate, private decision of each traveller.
export async function beforeWaiting(part, calendar, { budget }, { selectOnly, tool }, walk) {
  const front = part.frontView;
  const scene = front.tools.find(t => t.name === 'at_stop');
  const plan = calendar.plan(part.args);
  if (!scene || !plan) return part;
  const { draft, ...view } = JSON.parse(front.messages[0].content);
  const content = JSON.stringify({ ...view, elapsedMinutes: plan.to - plan.from });
  const stay = tool('elapse', '我就在路上度过了这段时间，还没有落脚。', {});
  const check = { ...front, messages: [{ role: 'user', content }], tools: [scene, stay],
    system: '现在还记在途中。眼前经过了 elapsedMinutes 分钟。只根据已发表的来路和这一次 inputText 判先后，不把将来的打算当事实。'
      + '若先已抵达、再在那里休息或办事，用 at_stop 指认所在处，有编号就用编号。同行的人须自己确认，仅候选，不代表到场。'
      + '若时间只在途中度过，用 elapse。路还没走完、没证据说时间过去、或不能确定就直接写未确认。不要演戏。' };
  if (!fitsContent(check, content, budget)) return;
  const choice = await selectOnly(check);
  if (choice?.name === 'elapse') return walk ? { ...part, beforeTravel: true } : part;
  if (choice?.name !== 'at_stop') return;
  const { place, from } = choice.args;
  const matches = view.arrivalOptions.filter(o => o.locationId === place || o.name === place);
  const selected = from === undefined && matches.length === 1 ? matches[0] : undefined;
  if (plan.event && !(walk && selected?.locationId === walk.destinationId)) {
    // Unless the route is known to finish first the interruption belongs
    // on the road. A destination in a plan is not an arrival.
    if (!selected?.minutes || selected.minutes >= plan.to - plan.from) return part;
  }
  const args = selected ? { ...choice.args, place: selected.locationId } : choice.args;
  return { ...choice, args, text: '', playerContent: front.messages[0].content, wait: part.args };
}
