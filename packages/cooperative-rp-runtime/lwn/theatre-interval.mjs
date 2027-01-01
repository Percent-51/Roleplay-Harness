import { isDeepStrictEqual } from 'node:util';
import { clockTimePattern, localTime, sceneAt } from './calendar.mjs';
import { fitsContent } from './continuity.mjs';
import { signedProjection } from './encounter.mjs';
import { contactSource, checkSource, directPerformance, hasExchange, inPersonHere, witnessSite } from './experience.mjs';
import { checkGuestReceipt, guestPointer } from './guest-witness.mjs';
import { makeRoom } from './memory.mjs';
import { signedPlayerPage } from './player-memory.mjs';
import { contactFor, guestReferences } from './theatre-acquaintances.mjs';
import { dueLocalPlans, localPlan, localReminder } from './theatre-dates.mjs';
import { guestFromReceipt } from './theatre-guest.mjs';
import { stageCrossingReader } from './theatre-stage.mjs';
import { canVisitHere, exchangeOrigin, verifyDistance } from './theatre-visit.mjs';
import { requireLwn, theatrePartingMode } from './work.mjs';

const string = { type: 'string', minLength: 1 };
const instruction = '重逢时可直接写正文。仅想同时记下自己在两次见面之间未说出口的经历才用此工具。experience 只给自己，不推算相隔多久，不替别人定事；performance 写眼前完整可见的言行。';
const plan = '通常直接交正文。想留私记才用，performance 写眼前可见的完整言行。afterParting 可选一件分别后自己留在原处随手就做的私事，不改他人或世界事实。再次接话未续留即作罢。历史中 afterPartingPlan 只是打算，afterPartingDone 已发生。';
const past = 'experience 可另记上次见面以来自己的私历，不推算时间或改写已发生的事。';
const keep = { type: 'string', description: '给以后的自己留句话，只有会影响以后选择才写。如自己是谁、在意的约定或改了的主意。只代表你此时的理解，不替别人定事。' };
const leftInView = { type: 'string', description: '另可选：若这次对方离开，你留下就会顺手造成的现场变化。只写旁人可直接看见的外观结果，不能有姓名、原因、私事、愿望、他人行动或交易。无需为此编事。' };
const nextMove = { type: 'string', description: '若有想稍后再决定的事，可只留给自己。默认在紧接着的空隙再考虑。不算已经做了，不替他人决定。' };
const notBefore = { type: 'string', description: '若想晚些再考虑这件 nextMove，另填今天比 clock 更晚的当地时刻 HH:MM。只提醒自己，不走时，不算约好。' };
const byScene = { type: 'string', anyOf: [{ pattern: clockTimePattern.source }, { enum: ['scene_end'] }],
  description: '想晚些再考虑 nextMove，填今天稍后的当地时刻 HH:MM；想等眼前 sceneNow 这段过去，填 scene_end。只提醒自己，不走时，不算约好。' };

// The same departure can be seen in public or in private. What the actor
// does afterwards belongs only to that actor, even after a public goodbye.
const exitNote = { type: 'string', description: '可选。你走远后随即做的私事或感受，只留给自己。不算到站，不替别人行动，不改公共事实。' };

// Stage verifies the crossing; the inbox verifies the history actually sent.
// For a fixed actor bind the endpoint of their last receipt, not the start
// of an accompanying move. Guest binding already checks the same site.
export function theatreInterval(ports, branch, state, stage, tool) {
  const { store, work, budget } = ports;
  const proofs = [];
  // The audience of a performance must not decide who can keep a thought.
  // Offer both choices together, after the actual reading and sight tools fit.
  function inCompany(packet) {
    const aloud = packet.tools.find(t => t.name === 'say_aloud');
    if (!aloud) return packet;
    const tools = packet.tools.map(t => t === aloud
      ? tool(t.name, t.description, { ...t.parameters.properties, keep }, t.parameters.required) : t);
    if (!tools.some(t => t.name === 'remember' || t.name === 'show_up')) {
      tools.push(tool('remember', '只给玩家看的言行，另给自己留句话。旁人两者都收不到。',
        { performance: string, keep }, ['performance']));
    }
    const offer = { ...packet, tools };
    return fitsContent(offer, packet.messages[0].content, budget) ? offer : packet;
  }
  // Offer this last: a private intention cannot displace an existing way
  // to speak, read, look around or leave. A group has no single next speaker.
  function offerNextMove(packet, sources, replying) {
    if (state.lwnStop?.inTransit || !inPersonHere(sources, packet.actorId, state.locationId)) return packet;
    // say_aloud can instead address a different, earlier speaker. In that
    // case only a private answer to the player still has one recipient.
    const choices = packet.tools.filter(t => (t.name === 'remember' || !replying && t.name === 'say_aloud')
      && t.parameters.properties.performance);
    if (!choices.length) return packet;
    function add(fields) {
      const tools = packet.tools.map(t => choices.includes(t)
        ? tool(t.name, t.description, { ...t.parameters.properties, ...fields }, t.parameters.required) : t);
      const offer = { ...packet, tools };
      if (fitsContent(offer, packet.messages[0].content, budget)) return offer;
    }
    if (work.calendar) {
      const { clock, sceneNow } = JSON.parse(packet.messages[0].content);
      if (clock && sceneNow && localReminder(work.calendar, state, 'scene_end')?.sceneThen === sceneNow) {
        const offer = add({ nextMove, notBefore: byScene });
        if (offer) return offer;
      }
      if (clock) return add({ nextMove, notBefore }) || add({ nextMove }) || packet;
    }
    return add({ nextMove }) || packet;
  }

  // A later change in public conditions can reach the same speaker after
  // uninterrupted time here. The intervening pages are evidence, not mail.
  function stayedHere(history, turnNumber) {
    const { branchId, state: prior } = branch;
    const { locationId, time } = prior;
    const window = sceneAt(work.calendar.sceneWindows[locationId], time);
    const pages = history.filter(row => row.turnNumber > turnNumber);
    if (!window || pages.length !== prior.turn - turnNumber || pages.some((p, i) =>
      p.turnNumber !== turnNumber + i + 1 || !p.story || p.unconfirmed || p.via)) return;
    const then = store.readTurnState({ branchId, turnNumber });
    requireLwn(then?.workId === work.revision && then.turn === turnNumber, 'LWN_STALE_SOURCE');
    if (then.locationId !== locationId || then.time < window.from || then.time > time
      || localTime(work.calendar, then.time).day !== localTime(work.calendar, time).day) return;
    const turns = store.readRecentTurns({ branchId, beforeTurn: prior.turn + 1, limit: pages.length });
    if (turns.length !== pages.length) return;
    const receipts = [];
    for (const [i, turn] of turns.entries()) {
      if (turn.hiddenFromContext) return;
      const { row } = signedPlayerPage(store, work, turn);
      requireLwn(turn.branchId === branchId && turn.turnNumber === pages[i].turnNumber && turn.turnId
        && turn.tier === 'lwn' && Number.isSafeInteger(turn.revision)
        && row.input === pages[i].input && row.story === pages[i].story, 'LWN_STALE_SOURCE');
      const data = turn.trace.lwn;
      if (data.status !== 'completed' || data.passage?.event || data.return || data.stop?.inTransit
        || data.guestContact || data.guestContacts || data.nextCheck || !isDeepStrictEqual(data.sources, [
          { origin: 'story', author: 'player', kind: 'performance', start: 0, end: row.story.length,
            public: false, receivers: [], locationId },
        ])) return;
      receipts.push({ turnId: turn.turnId, revision: turn.revision });
    }
    return { time: then.time, receipts };
  }

  function signedSpeaker(turn, page) {
    const { branchId, state: prior } = branch;
    const turnNumber = page?.turnNumber ?? turn.turnNumber;
    const reply = turn.trace.lwn.sources.at(-1);
    const original = signedPlayerPage(store, work, turn);
    if (!directPerformance(turn.trace.lwn, work)) return;
    const { author: id } = reply;
    requireLwn(turn.branchId === branchId && turn.turnNumber === turnNumber && turn.turnId && Number.isSafeInteger(turn.revision)
      && turn.tier === 'lwn' && reply.locationId === prior.locationId
      && (!page || page.input === original.row.input && page.story === original.row.story)
      && original.performances.some(p => p.author === id && p.own), 'LWN_STALE_SOURCE');
    const perceptions = signedProjection(store, turn, work, id);
    const signed = store.trustedStatements(turn).filter(r => r.actorId === id);
    requireLwn(isDeepStrictEqual(signed, [{ actorId: id, perceptionOnly: true, perceptions }]), 'LWN_STALE_SOURCE');
    return turn;
  }

  // The writer's window does not set the length of someone else's day.
  // Check the old page even when the writer no longer needs to see it.
  function* dueHere({ content }) {
    const { branchId, state: prior } = branch;
    const pending = prior.lwnHerePlans;
    if (!pending || state.time < pending.at || prior.locationId !== state.locationId
      || prior.lwnStop?.inTransit || state.lwnStop?.inTransit) return;
    const view = JSON.parse(content);
    const pages = new Map([...view.history, ...(view.recalledHistory ?? [])].map(row => [row.turnNumber, row]));
    for (const { id, turnNumber, at } of dueLocalPlans(store, branchId, prior, state.time)) {
      const page = pages.get(turnNumber);
      if (page?.unconfirmed || page?.via) continue;
      const fixed = work.nameOf(id);
      if (fixed) {
        const actor = prior.actors[id];
        if (!prior.present.includes(id) || actor?.locationId !== prior.locationId
          || !(actor.lwnLastExchange >= turnNumber) || actor.lwnDeparture) continue;
      }
      function read() {
        const key = { branchId, turnNumber };
        const turn = store.readTurnByNumber(key);
        if (turn?.hiddenFromContext) return;
        const then = store.readTurnState(key);
        const reply = turn?.trace?.lwn?.sources.at(-1);
        requireLwn(turn?.turnNumber === turnNumber && reply?.author === id && reply.notBefore && directPerformance(turn.trace.lwn, work)
          && then?.workId === work.revision && then.turn === turnNumber && then.locationId === prior.locationId
          && then.lwnPrevious?.turnNumber === prior.lwnPrevious?.turnNumber && then.lwnHerePlans?.since === pending.since
          && then.time <= prior.time && isDeepStrictEqual(localPlan(store, branchId, prior, id), { turnNumber, at }), 'LWN_STALE_SOURCE');
        const reminder = localReminder(work.calendar, then, reply.notBefore);
        requireLwn(reminder?.at === at, 'LWN_STALE_SOURCE');
        return { turn: signedSpeaker(turn, page), sceneThen: reminder.sceneThen };
      }
      const saved = read();
      if (!saved?.turn) continue;
      const person = fixed ? undefined : guestFromReceipt(ports, branch, saved.turn);
      if (!fixed && (person?.meeting.id !== id || person.departure || !(person.prior >= turnNumber))) continue;
      proofs.push(() => requireLwn(isDeepStrictEqual(read(), saved), 'LWN_STALE_SOURCE'));
      yield { id, turnNumber, reason: 'later', notBefore: saved.turn.trace.lwn.sources.at(-1).notBefore,
        sceneThen: saved.sceneThen, person };
    }
  }

  // An undated thought only applies immediately. The foreground writer
  // never learns whether the other person kept any intention.
  function recentSpeaker({ content, exchangeTurn: turnNumber }, earlierScene) {
    const { branchId, state: prior } = branch;
    if (!turnNumber || turnNumber <= (work.lifeStart ?? 0) || prior.locationId !== state.locationId || prior.lwnStop?.inTransit) return;
    const view = JSON.parse(content);
    const page = view.history.find(row => row.turnNumber === turnNumber);
    if (!page?.story || page.unconfirmed || page.via) return;
    const newScene = view.elapsedMinutes > 0 && view.sceneNow && view.sceneNow !== earlierScene;
    if (turnNumber !== prior.turn) {
      if (!newScene) return;
      const readGap = () => stayedHere(view.history, turnNumber);
      const gap = readGap();
      if (!gap) return;
      proofs.push(() => requireLwn(isDeepStrictEqual(readGap(), gap), 'LWN_STALE_SOURCE'));
    }
    function read() {
      const turn = store.readTurnByNumber({ branchId, turnNumber });
      const data = turn?.trace?.lwn;
      const reply = data?.sources.at(-1);
      if (!reply || turn.hiddenFromContext || !earlierScene && !newScene && (!reply.nextMove || reply.notBefore)) return;
      return signedSpeaker(turn, page);
    }
    const saved = read();
    if (!saved) return;
    const { author: id, nextMove, notBefore } = saved.trace.lwn.sources.at(-1);
    const [from] = guestReferences(page);
    if (work.nameOf(id)) {
      const person = prior.actors[id];
      if (!view.contacts.some(c => c.id === id) || !prior.present.includes(id) || person?.locationId !== prior.locationId
        || person.lwnLastWitness !== turnNumber || person.lwnLastExchange !== turnNumber || person.lwnDeparture) return;
    } else if (!from) return;
    proofs.push(() => requireLwn(isDeepStrictEqual(read(), saved), 'LWN_STALE_SOURCE'));
    return { id, from, turnNumber, reason: newScene ? 'scene' : nextMove && !notBefore ? 'plan' : undefined };
  }

  function offerExit(packet, content) {
    if (!packet.tools.some(t => t.name === 'leave_scene' || t.name === 'leave_aloud')) return;
    const tools = packet.tools.map(t => t.name === 'leave_scene' || t.name === 'leave_aloud'
      ? tool(t.name, t.description, { ...t.parameters.properties, afterExit: exitNote }, t.parameters.required) : t);
    if (fitsContent({ ...packet, tools }, content, budget)) packet.tools = tools;
  }
  function offerOwnExit(packet) {
    const content = packet.messages[0].content;
    const exit = tool('leave_scene', '此刻我当面离开了。performance 只写能看到的离开。打算走、仍在场用 show_up。',
      { performance: string });
    const tools = [...packet.tools, exit];
    const offered = { ...packet, tools };
    if (!fitsContent(offered, content, budget)) return packet;
    offerExit(offered, content);
    return offered;
  }
  function offer(packet, content, guest, input) {
    const parting = theatrePartingMode(work.experiment);
    function fit(description, fields) {
      const tools = [...packet.tools, tool('remember', description, { ...fields, performance: string }, ['performance'])];
      if (!fitsContent({ ...packet, tools }, content, budget)) return;
      return tools;
    }
    function fits(description, fields) {
      if (work.experiment !== 'preview') return fit(description, fields);
      if (fields.afterParting && !state.lwnStop?.inTransit && input?.origin === 'input'
        && input.locationId === state.locationId && !input.destinationId && !input.remote && !input.circle
        && !input.public && !input.metAgain && input.receivers.length === 1 && input.receivers[0] === packet.actorId) {
        const offered = fit(description.replace('想留私记才用', '想留私记或现场变化才用'), { ...fields, keep, leftInView });
        if (offered) return offered;
      }
      return fit(description, { ...fields, keep }) ?? fit(description, fields);
    }
    const experience = { type: 'string' };
    const afterParting = { type: 'string' };
    // A private account given before hearing this question already covers
    // the gap. A new decision or a note for later can still follow it.
    const alreadyTold = input?.beforeMeeting && input.receivers[0] === packet.actorId;
    const tools = !alreadyTold && reunion(packet.actorId, content, guest, input, () =>
      (parting && fits(plan + past, { experience, afterParting })) || fits(instruction, { experience }));
    if (tools) packet.tools = tools;
    else if (parting) packet.tools = fits(plan, { afterParting }) ?? packet.tools;
  }
  function reunion(actorId, content, guest, input, fit) {
    const { arrival } = stage;
    const prior = guest ? guest.prior : branch.state.actors[actorId].lwnLastWitness;
    if (!arrival || arrival.companion === actorId || arrival.companions?.includes(actorId)
      || !prior || prior >= arrival.turnNumber && !input?.metAgain) return;
    const { history, recalledHistory = [] } = JSON.parse(content);
    if (![...history, ...recalledHistory].some(row => row.turnNumber === prior && row.perceptions?.length)) return;
    const tools = fit();
    if (!tools) return;
    // The independent arrival already binds the previous receipt and the
    // new stop for this recipient. It confers no history on a relay partner.
    if (input?.metAgain && input.receivers.length === 1 && input.receivers[0] === actorId) {
      requireLwn(work.experiment === 'preview' && input.metAgain.prior === prior
        && input.metAgain.arrival === arrival.turnNumber && input.locationId === state.locationId, 'LWN_STALE_SOURCE');
      return tools;
    }
    if (!guest) {
      const { locationId } = state;
      const key = { branchId: branch.branchId, turnNumber: prior };
      function read() {
        const end = store.readTurnState(key);
        requireLwn(end?.workId === work.revision && end.turn === prior
          && end.actors[actorId]?.lwnLastWitness === prior, 'LWN_STALE_SOURCE');
        if (end.actors[actorId].locationId !== locationId) return;
        const turn = store.readTurnByNumber(key);
        requireLwn(turn?.branchId === key.branchId && turn.turnNumber === prior && turn.turnId && Number.isSafeInteger(turn.revision)
          && !turn.hiddenFromContext && turn.trace?.lwn?.binding?.experiment === work.experiment, 'LWN_STALE_SOURCE');
        checkSource(turn, work);
        if (end.locationId !== locationId || !end.present.includes(actorId)) {
          if (work.experiment !== 'preview' || end.locationId === locationId
            || witnessSite(turn.trace.lwn, actorId, end.locationId) !== locationId) return;
          if (turn.trace.lwn.sources.at(-1)?.fromMeeting) verifyWhileAway(store, work, turn, actorId);
          else if (!contactSource(turn.trace.lwn.sources).remote) stageCrossingReader({ store, work }, branch)(prior);
        }
        const perceptions = signedProjection(store, turn, work, actorId);
        const signed = store.trustedStatements(turn).filter(row => row.actorId === actorId);
        requireLwn(isDeepStrictEqual(signed, [{ actorId, perceptionOnly: true, perceptions }]), 'LWN_STALE_SOURCE');
        return turn;
      }
      const original = read();
      if (!original) return;
      proofs.push(() => requireLwn(isDeepStrictEqual(read(), original), 'LWN_STALE_SOURCE'));
    }
    return tools;
  }

  // There is no departure to infer from a timetable or an empty doorway.
  // Only this person can settle it, in the same call that can show them.
  function offerAbsence(packet, content, guest) {
    if (state.lwnStop?.inTransit || guest?.departure) return;
    const tools = reunion(packet.actorId, content, guest, undefined, () => {
      const away = tool('away', '上回在这里，分别后我已经离开，此刻仍在别处，听不到这里的话。'
        + 'experience 只记我自己做的事，不指定新地点或改别人的经历。没露面但人还在、只是打算走或不确定，都不用。',
      { experience: string });
      const options = [...packet.tools, away];
      if (fitsContent({ ...packet, tools: options }, content, budget)) return options;
    });
    if (!tools) return;
    const turnNumber = guest ? guest.prior : branch.state.actors[packet.actorId].lwnLastWitness;
    const last = store.readTurnByNumber({ branchId: branch.branchId, turnNumber });
    requireLwn(last?.turnId && last.branchId === branch.branchId && last.turnNumber === turnNumber
      && !last.hiddenFromContext && Number.isSafeInteger(last.revision), 'LWN_STALE_SOURCE');
    // The inbox already checked the call against its in-person origin.
    // Hearing from someone again is not proof that they stayed there.
    if (contactSource(last.trace.lwn.sources).remote?.departed) return;
    packet.tools = tools;
    const { arrival } = stage;
    return { turnNumber, revision: last.revision, arrival: arrival.turnNumber,
      ...(arrival.revision !== undefined && { arrivalRevision: arrival.revision }) };
  }
  // A resident and a visitor can both have had a day of their own. Add the
  // private account to an available choice, never a second way to get there.
  function beforeMeeting(packet, content) {
    const experience = { type: 'string', description: '可选。分别后、重逢前自己的经历或感受。只给自己，不替人行动、确认交易或传话。' };
    const tools = packet.tools.map(t => t.name === 'at_place' || t.name === 'show_up'
      ? tool(t.name, t.description, { ...t.parameters.properties, experience }, t.parameters.required) : t);
    if (fitsContent({ ...packet, tools }, content, budget)) packet.tools = tools;
  }
  function offerOwnDay(packet, content) {
    const away = tool('away', '没去赴约，自己另有经历想留下才用。experience 只写自己做过的事、感受或改了的打算。'
      + '不替人行动，不确认交易、传话或新去处。不会发表，也不算见过面。', { experience: string });
    const options = [...packet.tools, away];
    if (fitsContent({ ...packet, tools: options }, content, budget)) packet.tools = options;
    beforeMeeting(packet, content);
  }
  return { offer, inCompany, offerNextMove, recentSpeaker, dueHere, offerExit, offerOwnExit, offerAbsence, offerOwnDay, beforeMeeting,
    verify() { for (const check of proofs) check(); } };
}

// A private choice made while still absent is a receipt, not a return,
// a second answer to the farewell or a message to somebody else.
export function offerWhileAway(packet, content, budget, tool, memory) {
  const system = packet.system + 'current 是离开时，不是现在。后来自己做过的事接着往下过，无需重演。还没回来但确有新经历，可只记在自己这里。';
  const tools = [...packet.tools, tool('remember', '我没回来。只记自己后来做过的事、感受或改变的打算。不代人行动、确认交付或传话。',
    { experience: string })];
  const offer = { ...packet, system, tools };
  if (!fitsContent(offer, content, budget)) {
    const sent = JSON.parse(content);
    const { direct, noteTurn } = memory.reader(sent);
    const keep = noteTurn && new Set([noteTurn]);
    if (!makeRoom(sent.history, direct, history => {
      const candidate = JSON.stringify({ ...sent, history });
      if (!fitsContent(offer, candidate, budget)) return false;
      content = candidate;
      return true;
    }, keep)) return content;
  }
  Object.assign(packet, { system, tools });
  return content;
}

export function whileAway(part, id, departure, locationId) {
  const text = part.name === 'remember' && part.args.experience;
  if (text && text.trim() && text.isWellFormed()) {
    return { origin: 'apart', kind: 'offstage', author: id, receivers: [id], public: false,
      original: text, locationId, fromExit: departure };
  }
}

// The earlier witness marks the place, not a fictional account of leaving.
// Keep the last conversation as the contact for any later phone call.
function verifyAbsence(store, work, turn, note) {
  const { branchId, turnNumber } = turn;
  const { author: id, locationId, fromStay } = note;
  const key = { branchId, turnNumber: fromStay.turnNumber };
  const prior = store.readTurnByNumber(key);
  requireLwn(prior?.branchId === branchId && prior.turnNumber === key.turnNumber && prior.turnId
    && !prior.hiddenFromContext && prior.revision === fromStay.revision, 'LWN_STALE_SOURCE');
  checkSource(prior, work);
  const data = prior.trace.lwn;
  const old = store.readTurnState(key);
  const before = store.readTurnState({ branchId, turnNumber: turnNumber - 1 });
  const after = store.readTurnState({ branchId, turnNumber });
  requireLwn(data.binding.experiment === 'preview' && !contactSource(data.sources).remote?.departed
    && old?.workId === work.revision && old.turn === key.turnNumber
    && witnessSite(data, id, old.locationId) === locationId
    && before?.workId === work.revision && before.turn === turnNumber - 1
    && after?.workId === work.revision && after.turn === turnNumber && after.locationId === locationId
    && after.lwnPrevious?.turnNumber === fromStay.arrival && !after.lwnStop?.inTransit, 'LWN_STALE_SOURCE');
  const arrival = stageCrossingReader({ store, work }, { branchId, state: after })(fromStay.arrival);
  requireLwn(arrival.edge.destinationId === locationId && arrival.edge.withActor !== id
    && (fromStay.arrival === turnNumber || fromStay.arrivalRevision === arrival.revision)
    && !arrival.edge.withActors?.includes(id), 'LWN_STALE_SOURCE');
  const guest = turn.trace.lwn.guestContact;
  if (contactSource(data.sources).remote) verifyDistance({ store, work }, store.readBranch(branchId), prior, id, guest);
  if (guest) {
    const then = contactFor(data, id);
    requireLwn(guest.id === id && then?.turnNumber === guest.turnNumber && then.lastMove === guest.lastMove
      && isDeepStrictEqual(then.origin, guest.origin)
      && guestPointer(store, branchId, guest, before.turn).prior === key.turnNumber, 'LWN_STALE_SOURCE');
    checkGuestReceipt(data, guest, old.locationId);
  } else {
    const actor = after.actors[id];
    requireLwn(old.actors[id]?.locationId === locationId && old.actors[id].lwnLastWitness === key.turnNumber
      && before.actors[id]?.locationId === locationId && before.actors[id].lwnLastWitness === key.turnNumber
      && actor?.locationId === null && !after.present.includes(id) && after.lwnAway?.includes(id)
      && actor.lwnLastWitness === turnNumber && actor.lwnDeparture?.turnNumber === turnNumber
      && actor.lwnDeparture.sourceIndex === turn.trace.lwn.sources.length - 1
      && actor.lwnDeparture.locationId === locationId && actor.lwnDeparture.unseen === true, 'LWN_STALE_SOURCE');
  }
  signedProjection(store, prior, work, id);
  return signedProjection(store, turn, work, id);
}

// A person who stayed behind has no exit to cite. Verify the last actual
// exchange once, rather than walking a chain of subsequent private notes.
function verifyOwnDay(store, work, turn, note) {
  const { branchId, turnNumber } = turn;
  const { author: id, locationId, fromMeeting } = note;
  const key = { branchId, turnNumber: fromMeeting.turnNumber };
  const last = store.readTurnByNumber(key);
  requireLwn(last?.branchId === branchId && last.turnId && last.turnNumber === key.turnNumber
    && last.revision === fromMeeting.revision && !last.hiddenFromContext, 'LWN_STALE_SOURCE');
  checkSource(last, work);
  const data = last.trace.lwn;
  const before = store.readTurnState({ branchId, turnNumber: turnNumber - 1 });
  const after = store.readTurnState({ branchId, turnNumber });
  requireLwn(data.binding.experiment === 'preview' && hasExchange(data, id) && !contactSource(data.sources).remote?.departed
    && data.sources.some(s => s.origin === 'story' && s.author === id && s.kind === 'performance'
      && s.locationId === locationId && !s.transition && s.receivers.includes(id))
    && before?.workId === work.revision && before.turn === turnNumber - 1
    && after?.workId === work.revision && after.turn === turnNumber && !after.present.includes(id)
    && after.locationId === turn.trace.lwn.sources.at(-2).locationId, 'LWN_STALE_SOURCE');
  // Only the player made the crossing. Check its original receipt and the
  // speaker's own route without walking a chain of later private notes.
  const guest = turn.trace.lwn.guestContact;
  const landed = turn.trace.lwn.sources.length === 3;
  const previous = (guest || landed) && store.readTurnState(key);
  if (guest || landed) requireLwn(previous?.workId === work.revision && previous.turn === key.turnNumber, 'LWN_STALE_SOURCE');
  if (landed) {
    const branch = store.readBranch(branchId);
    const { edge } = stageCrossingReader({ store, work }, branch)(turnNumber);
    const origin = exchangeOrigin({ store, work }, branch, last, previous, locationId);
    requireLwn(!contactSource(data.sources).remote && edge.destinationId === after.locationId && !origin.lwnStop?.inTransit
      && canVisitHere(work, origin.lwnStageVisit?.locationId ?? locationId, id, after), 'LWN_STALE_SOURCE');
  } else requireLwn(after.locationId === before.locationId, 'LWN_STALE_SOURCE');
  if (guest) {
    const then = contactFor(data, id);
    requireLwn(guest.id === id && then?.turnNumber === guest.turnNumber && then.lastMove === guest.lastMove
      && isDeepStrictEqual(then.origin, guest.origin)
      && guestPointer(store, branchId, guest, before.turn).direct === key.turnNumber, 'LWN_STALE_SOURCE');
    checkGuestReceipt(data, guest, previous.locationId);
  } else {
    const actor = after.actors[id];
    requireLwn(before.actors[id]?.locationId === locationId && actor?.locationId === locationId
      && before.actors[id].lwnLastExchange === key.turnNumber && actor.lwnLastExchange === key.turnNumber
      && actor.lwnLastWitness === turnNumber, 'LWN_STALE_SOURCE');
  }
  signedProjection(store, last, work, id);
}

export function verifyWhileAway(store, work, turn, actorId) {
  const note = turn.trace.lwn.sources.at(-1);
  if (note?.origin !== 'apart' || note.author !== actorId) return;
  if (note.transition === 'leave') return verifyAbsence(store, work, turn, note);
  if (note.fromMeeting) return verifyOwnDay(store, work, turn, note);
  const { branchId, turnNumber } = turn;
  const key = { branchId, turnNumber: note.fromExit.turnNumber };
  const left = store.readTurnByNumber(key);
  requireLwn(left?.branchId === branchId && left.turnNumber === key.turnNumber && left.turnId
    && left.revision === note.fromExit.revision && !left.hiddenFromContext, 'LWN_STALE_SOURCE');
  checkSource(left, work);
  const data = left.trace.lwn;
  const exit = data.sources.find(s => s.author === actorId && s.transition === 'leave');
  requireLwn(data.binding.experiment === 'preview' && exit?.locationId === note.locationId
    && exit.destinationId === null && exit.receivers.includes(actorId), 'LWN_STALE_SOURCE');
  if (exit.origin === 'apart') verifyAbsence(store, work, left, exit);
  else requireLwn(exit.origin === 'story' && signedProjection(store, left, work, actorId).some(p => p.relation === 'own'
    && p.kind === 'performance' && p.author === actorId && p.excerpt === left.narrativeText.slice(exit.start, exit.end)),
  'LWN_STALE_SOURCE');
  const here = turn.trace.lwn.guestContact;
  if (here) {
    const prior = contactFor(data, actorId);
    requireLwn(here.id === actorId && prior?.turnNumber === here.turnNumber && here.lastMove === prior.lastMove
      && isDeepStrictEqual(here.origin, prior.origin), 'LWN_STALE_SOURCE');
  } else {
    const after = store.readTurnState({ branchId, turnNumber });
    const actor = after?.actors?.[actorId];
    requireLwn(after?.workId === work.revision && after.turn === turnNumber && actor?.locationId === null
      && after.lwnAway?.includes(actorId) && Array.isArray(after.present) && !after.present.includes(actorId)
      && actor.lwnLastWitness === turnNumber
      && actor.lwnDeparture?.turnNumber === key.turnNumber && actor.lwnDeparture.locationId === note.locationId,
    'LWN_STALE_SOURCE');
  }
}

export function remembered({ experience, afterParting, nextMove, performance }, notes = {}) {
  requireLwn(performance.trim() && performance.isWellFormed(), 'LWN_TOOL');
  for (const [key, value] of Object.entries({ experience, afterParting, nextMove })) {
    if (!value?.trim()) continue;
    requireLwn(value.isWellFormed() && value.trim() !== performance.trim(), 'LWN_TOOL');
    notes[key] = value;
  }
  return { text: performance, notes };
}
