import { isDeepStrictEqual } from 'node:util';
import { fitsContent } from './continuity.mjs';
import { signedProjection } from './encounter.mjs';
import { checkSource } from './experience.mjs';
import { playerReceipt } from './player-memory.mjs';
import { requireLwn } from './work.mjs';

// The joint step was not confirmed. Only the author of the replacement
// may keep a self-contained passage; this check cannot grant movement.
export async function confirmStay(packet, part, budget, perform, tool, uniqueExcerpt, sceneGuide) {
  const aloud = part.name === 'say_aloud';
  if (part.unusable || part.name && !aloud) return part;
  const performance = aloud ? part.args.performance : part.text;
  const { self, place, clock, sceneNow, placeDescription, current } = JSON.parse(packet.messages[0].content);
  const view = { self, place, clock, sceneNow, current, performance };
  const content = JSON.stringify(view);
  const keep = tool('stay_here', '整稿都成立时不填参数。只保留一段时，excerpt 逐字摘出能独立成立的完整原话，保留否定和条件。',
    { excerpt: { type: 'string', minLength: 1 } }, []);
  const check = { ...packet, messages: [{ role: 'user', content }],
    system: '你是 self。没有确认这次一起换场。只核你刚写的 performance，不能续写。'
      + '只能保留此刻在 place 成立的本人言行。可以邀约、自己先走两步回头等人，不能替玩家迈步。'
      + '仍在原处就不能写成已一起出发；已在途中可以继续同行，但不能写成已经抵达。'
      + '用 stay_here 保留整稿或唯一连续的一段，不拼接、不改写。没有独立成立的部分才选 silence。',
    tools: [keep, ...packet.tools.filter(t => t.name === 'silence')] };
  requireLwn(fitsContent(check, content, budget), 'LWN_DELIVERY');
  if (sceneNow) {
    const context = JSON.stringify({ ...view, placeDescription });
    const system = check.system + sceneGuide;
    if (fitsContent({ ...check, system }, context, budget)) {
      check.system = system;
      check.messages[0].content = context;
    }
  }
  const choice = await perform(check, false, { correction: 'speech' });
  if (choice.name === 'silence') return choice;
  requireLwn(choice.name === 'stay_here', 'LWN_DELIVERY');
  const { excerpt } = choice.args;
  if (excerpt === undefined) return part;
  requireLwn(uniqueExcerpt(performance, excerpt), 'LWN_DELIVERY');
  if (aloud) return { ...part, args: { ...part.args, performance: excerpt } };
  return { ...part, text: excerpt };
}

// The writer has already performed. Only that person may confirm what the
// action meant; the second response never supplies or replaces the prose.
export async function settleStep(packet, text, budget, perform, tool) {
  const step = packet.tools.find(t => t.name === 'go_along' || t.name === 'arrive_together');
  if (!step) return;
  const at = step.name === 'arrive_together';
  const view = JSON.parse(packet.messages[0].content);
  const content = JSON.stringify({ ...view, performance: text });
  const check = { ...packet, messages: [{ role: 'user', content }],
    system: '你是 self。performance 是你刚写好的原话，不能再改。只确认你自己最终走到哪一步。'
      + (at ? '只看自己是否已经与对方进了 toward 所指的同一处。接近、等在门外、让对方先进去、自己分头去找人，都不能确认；对方到了不代表你到了。'
        : '确已与对方同行离开原来的地方才确认。不必并排走，边领路边和身边的同行者说话也是一起走；仅答应、催促、留在原地或独自先行都不算。')
      + '其余情况直接写未确认，不续写，不替其他人判断。',
    tools: [tool(step.name, at ? '确认我已一同到达。' : '确认我已一同出发。', {})] };
  if (!fitsContent(check, content, budget)) return;
  if ((await perform(check, true)).name === step.name) return { name: step.name, args: { performance: text }, text: '' };
}

// A road can explain an elliptical place reference, not whether anyone has
// arrived. Only the just-verified departure and its actual travellers count.
export function namedOnRoad(crossing, name, party) {
  return onSameRoad(crossing, party) && crossing.edge.original.includes(name);
}

export function onSameRoad(crossing, party) {
  if (!crossing?.stop?.inTransit || !crossing.edge.inTransit) return false;
  const { edge } = crossing;
  const travelled = edge.withActors ?? (edge.withActor ? [edge.withActor] : []);
  return party.every(id => travelled.includes(id) || crossing.followed?.includes(id));
}

function knownStop(stage, view, name, alone) {
  const pages = [...view.history, ...(view.recalledHistory ?? [])];
  const first = view.history.find(p => p.turnNumber > 0)?.turnNumber;
  return name === view.place || pages.some(p => p.place === name)
    || first > 1 && !stage.earlierStops(name, first, { soloArrival: alone }).next().done;
}

// A bad reference to a previous visit is not a movement. The one current
// route already in view can still be identified from today's actual step.
export function routeInView(stage, page, name) {
  if (!stage.road || !name?.trim()) return;
  const routes = page.arrivalOptions.filter(p => p.locationId === name || p.name === name);
  if (routes.length !== 1) return;
  const [route] = routes;
  if (knownStop(stage, page, route.name, true)) return;
  return route;
}

// A longer label supplied by the writer is not part of anyone's testimony.
// Keep only the ability to point into the actual action, including checks
// against names whose ownership was established outside the active window.
export function newStopInAction(work, stage, locationId, excerpt, content, party, unique) {
  if (!locationId?.trim() || work.reservedSite(locationId) || locationId.includes('\0')
    || !locationId.isWellFormed() || excerpt.includes(locationId)
    || stage.road && !onSameRoad(stage.routeProof, party)) return;
  const view = JSON.parse(content);
  const known = name => knownStop(stage, view, name, !party.length);
  if (known(locationId) || !unique(view.inputText, excerpt)) return;
  return (name, step = excerpt) => {
    if (!step.trim() || !name.trim() || !excerpt.includes(step) || !unique(view.inputText, step)
      || !step.includes(name) || work.reservedSite(name) || known(name)) return;
    return stage.select(name, step, !!party.length, undefined, content, party);
  };
}

// The resident list is private until the player has chosen to cross the
// threshold. The writer only sees their own step and the name of the room.
export function beforeEntry(work, stage, target, part, excerpt, tool) {
  const { destinationId, destination } = target;
  return {
    movement: true,
    details: { crossing: excerpt, departure: stage.road, destinationId, destination },
    instruction: '只辨认玩家这次的 crossing 实际走到了哪一侧。departure 是来路，不能替玩家决定进门。'
      + '跨进去才用 destinationId。确实到门外另一个落脚处，可用原句里那个新地方的原名。停在外面、隔门听、敲门、只看见或说要去，都不算进入。'
      + '原地或拿不准只写在外面能感知的事，不写屋内的人和对话。',
    tools: [tool('arrive', '已经进到里面选 destinationId，停在外面的新地方只摘 crossing 的地点原名。',
      { locationId: { type: 'string', minLength: 1 } })],
    arrival(choice) {
      if (choice?.name !== 'arrive') return;
      const name = choice.args.locationId;
      if (name === destinationId) return { selectedStop: target, args: { locationId: name, excerpt } };
      if (!part.playerContent || !excerpt.includes(name) || work.reservedSite(name)) return;
      const view = JSON.parse(part.playerContent);
      if (knownStop(stage, view, name, true)) return;
      const selectedStop = stage.select(name, excerpt, false);
      if (selectedStop) return { selectedStop, args: { locationId: name, excerpt } };
    },
  };
}

export function stopInOwnWords(work, stage, part, party, tool, unique, lastScene) {
  const { locationId, excerpt, from } = part.args;
  if (!part.frontView || (!stage.road && party.length)) return;
  if (from !== undefined) {
    if (party.length || part.delivery || !part.playerContent) return;
    const page = JSON.parse(part.playerContent);
    if (!unique(page.inputText, excerpt)) return;
    const route = routeInView(stage, page, locationId);
    const target = route && stage.select(route.locationId, excerpt, false);
    return target && beforeEntry(work, stage, target, part, excerpt, tool);
  }
  const identify = newStopInAction(work, stage, locationId, excerpt, part.playerContent, party, unique);
  if (!identify) return;
  const field = { type: 'string', minLength: 1 };
  const alone = !party.length;
  // The proposed label is not evidence. Keep the routes already open to
  // this traveller, but never add a new route or change a companion's mind.
  const view = JSON.parse(part.playerContent);
  const options = alone ? view.arrivalOptions ?? [] : [];
  return {
    movement: true,
    details: { crossing: excerpt, departure: stage.road, ...(lastScene && { lastScene }),
      ...(part.earlierView && { earlierView: part.earlierView }), ...(options.length && { arrivalOptions: options }) },
    instruction: '只看玩家眼下的 crossing 到了哪。departure 是来路，不是到站证据。'
      + (lastScene ? 'lastScene 是刚才玩家亲眼看到的。顺着它已在眼前的新地点落脚，用 at_stop。看见门和走进去是两件事。' : '')
      + (part.earlierView ? 'earlierView 是先前见过的景象，不能当作人在眼前或已经回去的证明。' : '')
      + (options.length ? 'arrivalOptions 只是可去的地方，不要默认回到出发地。真正进入了其中某处才用编号；门外不算里面。' : '')
      + '确已抵达别处才用 arrive。原地、尚在路上或没把握，直接写当下动作。',
    tools: [...(lastScene ? [tool('at_stop', '结合 lastScene 与这一步，指明已经落脚的新地方。只写简短称呼，不带来路、私话或人名。', { place: field })] : []),
      tool('arrive', 'locationId 用本次给出的地址编号或 crossing 内新地点原名，不能为改称重建旧址。'
      + (alone ? '整段都是落脚动作时可省略 excerpt。' : '')
      + '有后话、心声或其他事时，excerpt 只摘抵达的动作原文。',
      { excerpt: field, locationId: field }, alone ? ['locationId'] : ['locationId', 'excerpt'])],
    arrival(choice) {
      if (lastScene && choice?.name === 'at_stop') {
        const { place } = choice.args;
        if (!work.reservedSite(place) && !knownStop(stage, view, place, true)) {
          return { ...choice, playerContent: part.playerContent };
        }
        return;
      }
      if (choice?.name !== 'arrive') return;
      const { locationId: name, excerpt: step = excerpt } = choice.args;
      if (!step.trim() || !excerpt.includes(step) || !unique(view.inputText, step)) return;
      const selectedStop = options.some(site => site.locationId === name)
        ? stage.select(name, step, false) : identify(name, step);
      if (selectedStop) return { ...choice, args: { ...choice.args, excerpt: step }, selectedStop };
    },
  };
}

// Re-read one common utterance, not a union of people's private knowledge.
// A name is only a reference. The current action still needs the writer's
// confirmation, and each traveller decides separately whether to arrive.
export function sharedName(store, work, branchId, road, party, name, turnNumber) {
  if (!party.length || !onSameRoad(road, party) || !Number.isSafeInteger(turnNumber)
    || turnNumber < 1 || turnNumber === road.stop.arrival) return;
  const enRoute = turnNumber > road.stop.arrival;
  const origin = !enRoute && store.readTurnState({ branchId, turnNumber: road.stop.arrival - 1 });
  if (!enRoute && (origin?.workId !== work.revision || origin.locationId !== road.edge.locationId
    || turnNumber < (origin.lwnPrevious?.turnNumber ?? 1))) return;
  const locationId = enRoute ? road.edge.destinationId : origin.locationId;
  const key = { branchId, turnNumber };
  const turn = store.readTurnByNumber(key);
  if (!turn || turn.hiddenFromContext) return;
  const state = store.readTurnState(key);
  requireLwn(turn.branchId === branchId && turn.turnNumber === turnNumber && turn.turnId && Number.isSafeInteger(turn.revision)
    && state?.workId === work.revision && state.turn === turnNumber && state.locationId === locationId
    && (!enRoute || isDeepStrictEqual(state.lwnStop, road.stop))
    && turn.trace?.lwn?.binding?.experiment === 'preview', 'LWN_STALE_SOURCE');
  checkSource(turn, work);
  const { inputText, narrativeText, trace } = turn;
  const sourceIndex = trace.lwn.sources.findIndex(row => {
    if (row.locationId !== locationId || row.destinationId || row.transition || row.unresolvedContact
      || !party.every(id => row.receivers.includes(id))) return false;
    if (row.origin === 'input') return row.author === 'player' && (row.kind === 'action' || row.kind === 'speech')
      && row.original.includes(name);
    return row.origin === 'story' && row.kind === 'performance' && narrativeText.slice(row.start, row.end).includes(name);
  });
  if (sourceIndex < 0) return;
  const signed = store.trustedStatements(turn);
  const player = playerReceipt(inputText, narrativeText);
  requireLwn(isDeepStrictEqual(signed.filter(row => row.actorId === player.actorId), [player]), 'LWN_STALE_SOURCE');
  for (const actorId of party) {
    const perceptions = signedProjection(store, turn, work, actorId);
    requireLwn(isDeepStrictEqual(signed.filter(row => row.actorId === actorId), [{ actorId, perceptionOnly: true, perceptions }]),
      'LWN_STALE_SOURCE');
  }
  return { namedAt: { turnNumber, sourceIndex }, turnId: turn.turnId, revision: turn.revision, inputText, narrativeText,
    source: trace.lwn.sources[sourceIndex] };
}

export async function confirmSharedName(front, target, excerpt, budget, selectOnly, tool) {
  const view = JSON.parse(front.messages[0].content);
  const content = JSON.stringify({ ...view, proposed: { place: target.destination, mentionedAt: target.namedAt.turnNumber, excerpt } });
  const packet = { ...front, messages: [{ role: 'user', content }],
    system: '刚才的地点只是一个提议。大家提过 proposed.place，不等于最后真去了。只看这一次玩家实际在做什么。'
      + '确实已经一起走到这同一处才确认，只摘这次大家共同可见的抵达部分。私话、心里想的、给别人的话都别带上。'
      + '否则答未确认，不写正文。',
    tools: [tool('arrive', '玩家此刻确已到达。excerpt 从 proposed.excerpt 逐字摘取，不能扩展。',
      { excerpt: { type: 'string', minLength: 1 } })] };
  if (!fitsContent(packet, content, budget)) return;
  const decision = await selectOnly(packet);
  if (!decision) return;
  const part = decision.args.excerpt;
  if (part?.trim() && part.isWellFormed() && excerpt.includes(part)
    && view.inputText.indexOf(part) === view.inputText.lastIndexOf(part)) return decision;
}
