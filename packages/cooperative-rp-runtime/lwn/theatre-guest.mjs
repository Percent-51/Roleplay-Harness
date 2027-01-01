import { isDeepStrictEqual } from 'node:util';
import { signedProjection } from './encounter.mjs';
import { fitsContent } from './continuity.mjs';
import { contactSource, checkSource, extract, foregroundScene, hasExchange, landedBefore, meetingOnArrival, passengersOf, playerHistory, printedVoices, witnessSite } from './experience.mjs';
import { contactFor, guestPage, guestReferences } from './theatre-acquaintances.mjs';
import { originalPassage } from './theatre-prose.mjs';
import { atThreshold, portraitKey } from './theatre-portraits.mjs';
import { openingLines, previousIntroduction } from './theatre-introduction.mjs';
import { checkGuestReceipt, guestPointer } from './guest-witness.mjs';
import { playerReceipt } from './player-memory.mjs';
import { stageCrossingReader } from './theatre-stage.mjs';
import { continuingRoad } from './theatre-company.mjs';
import { verifyDistance, verifyVisit } from './theatre-visit.mjs';
import { verifyWhileAway } from './theatre-interval.mjs';
import { requireLwn } from './work.mjs';

export const guestInstruction = '你是 self。firstMeeting 是初遇时你感知的玩家言行（如有）和你自己的回应，不代表所说的一定属实。只凭本人经历和眼前的 current 自主接戏。'
  + '直接写自己完整的言行，不代演别人。action 可能是言语或动作，private 表示定向交接。完全不回应才原生调用 silence。';

export function guestTool(tool, travel = false, separated = false, preview = false) {
  const string = { type: 'string', minLength: 1 };
  const opening = preview ? '亲自接过话的仍找本人，不从上一页旁白重建他。' : '普通接续可直接写，需同地陌生人本人意愿才交。';
  return tool('guest', opening + 'from 填 history 或 recalledHistory 楼号字符串，优先用此人的 guestReply 楼，不再摘旧文。'
    + '初交用 portrayal 摘 story 中此人连续完整的言行，可跨段，别漏后半段约定。heard 仅补当初那楼 input 中本人亲闻的原话，换场只取抵达后；本次说的话只填 excerpt，不填 heard。'
    + (preview ? '突发事件打断等待的那一楼只引本人言行，不填 heard。只听说有这么个人、只有地名或还没见过对方时先自然写出初遇，不用这个工具。摘时保留他自己的介绍，别把店名、旁人猜测当作本名。' : '')
    + '再引混合初遇楼只用 portrayal 定位原段。excerpt 摘本次 inputText 中本人能感知的部分。均取唯一连续原文，不含心声或旁人私话。'
    + (travel ? '旧段很长时只填 from 和 excerpt，可回原页指认。' + (preview ? '玩家确已选择同行才带 toward，约定、邀请或请对方先走都不填。' : '确要同行可带 toward，')
      + '选 arrivalOptions 中 together 的编号或摘录中的新地点。from 始终指本人出处。' : '')
    + (separated ? '正在联系别处的旧人，from 引他本人接话的楼，另用 via 指出实际采用的联络途径。' : ''),
    { from: string, excerpt: string, portrayal: string, heard: string, ...(travel && { toward: string }), ...(separated && { via: string }) }, ['from', 'excerpt']);
}

export { unique as uniqueExcerpt };
function unique(text, excerpt) {
  if (typeof excerpt !== 'string' || !excerpt.trim() || !excerpt.isWellFormed()) return false;
  const start = text.indexOf(excerpt);
  return start >= 0 && start === text.lastIndexOf(excerpt);
}

// The front chooses what was perceptible. We can prove the exact input span
// and its side of a crossing, not infer an audience from natural language.
function heardAt(store, branch, turn, locationId, excerpt) {
  if (!unique(turn.inputText, excerpt)) return;
  const { branchId, turnNumber } = turn;
  const prior = turnNumber === 1 ? branch.cycleOriginState : store.readTurnState({ branchId, turnNumber: turnNumber - 1 });
  if (prior?.workId !== turn.trace.lwn.revision || prior.turn !== turnNumber - 1 || !prior.locationId) return;
  const start = turn.inputText.indexOf(excerpt);
  const { binding, sources } = turn.trace.lwn;
  if (binding.sources?.length || sources[0]?.whileWaiting || sources.at(-1).destinationId || sources.at(-1).transition) return;
  if (sources.length === 1) {
    if (prior.locationId !== locationId) return;
  } else {
    const [edge] = sources;
    if (sources.length !== 2 || !landedBefore(edge, locationId, start) || edge.locationId !== prior.locationId) return;
    if (edge.origin === 'input' && (!Number.isSafeInteger(edge.start) || !Number.isSafeInteger(edge.end)
      || edge.start < 0 || edge.start >= edge.end || !unique(turn.inputText, edge.original))) return;
  }
  return { start, excerpt };
}

// The caller may identify a row in this exact player packet, never a person by
// name. The branch supplies both the original and any already bound identity.
export function resolveGuest(ports, branch, locationId, packet, args, after, { selected, landing, entry, speaker, slot } = {}) {
  if (args.together !== undefined) return;
  return resolvePerson(ports, branch, locationId, packet, args, { after, selected, landing, entry, speaker, slot });
}

export function resolveObserver(ports, branch, locationId, packet, from, landing, speaking = false) {
  const person = resolvePerson(ports, branch, locationId, packet, { from }, { observing: true, asActor: speaking, landing });
  if (locationId !== branch.state.locationId && !passengersOf(landing).some(p => p.id === person?.meeting.id)) return;
  if (person?.prior && !person.departure && person.prior >= (branch.state.lwnPrevious?.turnNumber ?? 0)) return person;
}

// Looking for a familiar face supplies a reference, not a line to deliver.
// Read the same receipt as an observer, retaining the actor's own history.
export function familiarAt(ports, branch, packet, from, locationId) {
  const person = resolvePerson(ports, branch, locationId, packet, { from },
    { observing: true, asActor: true });
  if (person?.prior) return person;
}

// The exchange has already been checked. A single guest may have answered
// in company, in which case the receipt includes the printed voice's slot.
export function guestFromReceipt(ports, branch, call) {
  const page = playerHistory(call);
  const refs = guestReferences(page);
  if (refs.length !== 1) return;
  const [line] = call.trace.lwn.sources;
  return atSource(ports, branch, line.locationId, page, { from: refs[0] }, { observing: true, asActor: true });
}

export function callerFromReceipt(ports, branch, call) {
  const person = guestFromReceipt(ports, branch, call);
  if (person?.prior === call.turnNumber) return person;
}

function travelledWith(edge, id) {
  return edge.withActor === id || edge.withActors?.includes(id)
    && (edge.origin === 'input' || passengersOf(edge).some(p => p.id === id));
}

function resolvePerson(ports, branch, locationId, packet, args, options) {
  const { from, excerpt } = args;
  const view = JSON.parse(packet);
  const { inputText } = view;
  const seen = guestPage(view, from);
  if (!seen || (options.observing ? !guestReferences(seen).includes(from) || ports.work.experiment !== 'preview'
    : !unique(inputText, excerpt) || inputText.indexOf(excerpt) < options.after)) return;
  return atSource(ports, branch, locationId, seen, args, options, inputText, view);
}

// Recognition alone doesn't establish a continuing conversation. A fresh
// call can name this speaker after a break, but needs a separate place check.
export function findHeardSpeaker(ports, branch, turn, from, asActor = false) {
  const page = playerHistory(turn);
  if (!page.voices?.includes(from)) return;
  const person = atSource(ports, branch, branch.state.locationId, page, { from }, { observing: true, asActor });
  if (person?.prior >= turn.turnNumber && !person.departure) return person;
}

export function resolveHeardVoice(ports, branch, turn, from, asActor = false) {
  const person = findHeardSpeaker(ports, branch, turn, from, asActor);
  if (person?.prior === turn.turnNumber) return person;
}

function atSource(ports, branch, locationId, seen, args, { selected, observing, asActor, landing, entry, speaker, slot }, inputText, view) {
  const { store, work } = ports;
  const { from, excerpt, heard } = args;
  const { branchId, state } = branch;
  const proofs = new Map();
  const locations = new Map();
  const mobile = work.experiment === 'preview';
  function read(turnNumber) {
    const key = { branchId, turnNumber };
    const turn = store.readTurnByNumber(key);
    requireLwn(turn?.branchId === branchId && turn.turnNumber === turnNumber && turn.turnId
      && Number.isSafeInteger(turn.revision) && turn.tier === 'lwn', 'LWN_STALE_SOURCE');
    if (turn.hiddenFromContext) return;
    checkSource(turn, work);
    const snapshot = store.readTurnState(key);
    const { inputText: input, narrativeText: story, trace } = turn;
    const expected = playerReceipt(input, story);
    const signed = store.trustedStatements(turn).filter(row => row.actorId === expected.actorId);
    requireLwn(snapshot?.workId === work.revision && snapshot.turn === turnNumber
      && trace.lwn.binding.experiment === work.experiment && isDeepStrictEqual(signed, [expected]), 'LWN_STALE_SOURCE');
    if (!mobile && snapshot.locationId !== locationId) return;
    if (locations.has(turnNumber)) requireLwn(locations.get(turnNumber) === snapshot.locationId, 'LWN_STALE_SOURCE');
    else locations.set(turnNumber, snapshot.locationId);
    return turn;
  }
  function use(n) {
    if (!proofs.has(n)) proofs.set(n, read(n));
    return proofs.get(n);
  }
  const cited = use(seen.turnNumber);
  if (!cited) return;
  requireLwn(cited.inputText === seen.input && cited.narrativeText === seen.story, 'LWN_STALE_SOURCE');
  if (seen.voices?.includes(from)) {
    if (heard !== undefined || args.portrayal !== undefined) return;
    const voice = printedVoices(cited).find(p => p.from === from);
    requireLwn(voice && (!speaker || speaker === voice.author), 'LWN_STALE_SOURCE');
    speaker = voice.author;
  }
  // A private day elsewhere is not the byline of the person seen here.
  let reference = speaker ? cited.trace.lwn.guestContacts?.find(p => p.id === speaker)
    : cited.trace.lwn.sources[0]?.whileWaiting ? undefined : cited.trace.lwn.guestContact;
  if (speaker && (!mobile || !reference || !cited.trace.lwn.sources.some(p => p.author === speaker
    && p.origin === 'story' && p.kind === 'performance' && p.receivers.includes(speaker)))) return;
  if (observing && !reference?.private && !speaker) return;
  // A quotation in a second page of the introduction still belongs to
  // the original addressee. Use their signed grant, never that page's ID.
  const linked = mobile && !reference && args.portrayal && previousIntroduction(store, branch, read, cited, args.portrayal);
  if (linked) {
    if (linked.blocked || heard !== undefined || args.also !== undefined) return;
    reference = linked.contact;
  }
  const turnNumber = reference?.turnNumber ?? seen.turnNumber;
  if (!Number.isSafeInteger(turnNumber) || turnNumber <= 0 || turnNumber > (linked ? linked.grant.turnNumber : seen.turnNumber)) return;
  const first = use(turnNumber);
  if (!first) return;
  const birthplace = locations.get(turnNumber);
  const front = foregroundScene(first.trace.lwn);
  if (!front || front.page.locationId !== birthplace) return;
  const story = first.narrativeText.slice(0, front.page.end);
  const portrayal = linked ? undefined : mobile ? originalPassage(story, args.portrayal) : args.portrayal;
  if (!linked && args.portrayal !== undefined && (!portrayal || !story.includes(portrayal))) return;
  const portrait = mobile ? portraitKey({ store, work }, branch, first, portrayal, reference, selected, slot)
    : { id: 'guest:theatre:' + turnNumber };
  if (!portrait) return;
  const { id } = portrait;
  const meeting = { id, turnNumber };
  // A confirmed fellow traveller can be addressed on arrival. Only an
  // earlier signed reply identifies them here, never a similar-looking face.
  const passenger = passengersOf(landing).find(p => p.id === id);
  const arriving = passenger && (speaker || reference?.private) && reference.id === id;
  const priorSite = arriving ? state.locationId : locationId;
  const latest = guestPointer(store, branchId, meeting, state.turn);
  let departure, departureTurn, departureRevision, firstAddress, verifyEntry, opening;
  function doorway(edge, destination) {
    const before = store.readTurnState({ branchId, turnNumber });
    requireLwn(before?.workId === work.revision && before.turn === turnNumber && before.locationId === birthplace
      && atThreshold(edge, before, destination, first.revision), 'LWN_STALE_SOURCE');
  }
  if (latest.prior) {
    const previous = use(latest.prior);
    if (!previous) return;
    // A citation can identify the same person from any old address. The latest
    // signed crossing alone changes where they can receive another message.
    if (witnessSite(previous.trace.lwn, id, locations.get(latest.prior)) !== priorSite) return;
    const previousContact = contactFor(previous.trace.lwn, id);
    const move = previousContact?.lastMove;
    if (mobile && move !== undefined) {
      requireLwn(Number.isSafeInteger(move) && move > turnNumber && move <= latest.prior, 'LWN_STALE_SOURCE');
      const journey = use(move);
      if (!journey) return;
      const [edge] = journey.trace.lwn.sources;
      requireLwn(locations.get(move) === priorSite && (travelledWith(edge, id) || edge.caughtUp?.ids.includes(id)
        || (contactSource(journey.trace.lwn.sources).metAgain || meetingOnArrival(journey.trace.lwn))
        && journey.trace.lwn.guestContact?.id === id && journey.trace.lwn.guestContact.lastMove === move), 'LWN_STALE_SOURCE');
      meeting.lastMove = move;
    } else if (birthplace !== priorSite && !previousContact?.origin?.atStop) return;
    const origin = previousContact?.origin;
    requireLwn(origin && Number.isSafeInteger(origin.grantTurn) && origin.grantTurn > turnNumber
      && origin.grantTurn <= latest.prior && origin.revision === first.revision
      && origin.requestId === first.trace.submitRequestId && unique(story, origin.excerpt)
      && story.indexOf(origin.excerpt) === origin.start, 'LWN_STALE_SOURCE');
    if (heard !== undefined) return;
    if (portrayal === undefined) {
      if (!reference && origin.excerpt !== story) return;
    } else if (!unique(story, portrayal) || !origin.excerpt.includes(portrayal)) return;
    meeting.origin = origin;
    if (arriving) {
      requireLwn(passenger.lastMove === state.turn + 1
        && turnNumber === passenger.turnNumber && isDeepStrictEqual(origin, passenger.origin), 'LWN_STALE_SOURCE');
      meeting.lastMove = passenger.lastMove;
    }
    const grant = use(origin.grantTurn);
    if (!grant) return;
    const saved = grant.trace.lwn.guestContact?.also;
    if (mobile && saved && (!observing || asActor)) {
      opening = openingLines(ports, branch, read, first, meeting, saved);
    }
    if (linked) {
      requireLwn(isDeepStrictEqual(linked.grant, grant), 'LWN_STALE_SOURCE');
      if (!opening) return;
    }
    if (origin.grantSlot !== undefined) {
      const recipients = grant.trace.lwn.guestContacts;
      requireLwn(Number.isSafeInteger(origin.grantSlot) && origin.grantSlot > 0 && recipients?.length > 1
        && recipients[origin.grantSlot - 1]?.id === id && grant.trace.lwn.sources.some(s => s.origin === 'input'
          && s.circle && s.address?.[origin.grantSlot - 1] === id), 'LWN_STALE_SOURCE');
    }
    if (origin.atStop !== undefined) {
      requireLwn(mobile && origin.atStop === turnNumber + 1 && origin.atStop <= origin.grantTurn
        && !origin.heard, 'LWN_STALE_SOURCE');
      const crossing = stageCrossingReader({ store, work }, branch);
      const shown = crossing(origin.atStop);
      const site = grant.trace.lwn.sources.find(s => s.origin === 'input' && s.receivers.includes(id))?.locationId;
      requireLwn(site && (move !== undefined || site === priorSite), 'LWN_STALE_SOURCE');
      doorway(shown.edge, site);
      verifyEntry = () => requireLwn(isDeepStrictEqual(crossing(origin.atStop), shown), 'LWN_STALE_SOURCE');
    }
    if (mobile) {
      const address = grant.trace.lwn.sources.find(s => s.origin === 'input' && s.receivers.includes(id));
      requireLwn(address?.author === 'player' && address.original?.trim(), 'LWN_STALE_SOURCE');
      firstAddress = { turnNumber: origin.grantTurn, excerpt: address.original };
    }
    const remote = contactSource(previous.trace.lwn.sources).remote;
    const last = previous.trace.lwn.sources.at(-1);
    const lastScene = remote?.departed ? use(remote.exit?.turnNumber ?? remote.home)
      : last.origin === 'apart' && last.fromExit ? use(last.fromExit.turnNumber) : previous;
    if (!lastScene) return;
    if (mobile && lastScene.trace.lwn.sources.some(row => row.author === id && row.transition === 'leave')) {
      departureTurn = lastScene.turnNumber;
      departureRevision = lastScene.revision;
      departure = signedProjection(store, lastScene, work, id);
    }
  } else {
    if (reference || !unique(story, portrayal)) return;
    if (birthplace !== locationId) {
      if (!mobile || !selected || !entry || heard !== undefined || args.toward !== undefined) return;
      verifyEntry = () => doorway(entry, locationId);
      verifyEntry();
    }
    // The event scene received no pending words from the interrupted plan.
    if (heard !== undefined && first.trace.lwn.passage?.event) return;
    const observed = heard !== undefined && heardAt(store, branch, first, locationId, heard);
    if (heard !== undefined && !observed) return;
    meeting.origin = { grantTurn: state.turn + 1, revision: first.revision, requestId: first.trace.submitRequestId,
      start: story.indexOf(portrayal), excerpt: portrayal, ...(observed && { heard: observed }),
      ...(slot && { grantSlot: slot }),
      ...(birthplace !== locationId && { atStop: turnNumber + 1 }) };
    if (mobile && args.also?.length && !slot && !entry && !landing && !args.toward && !args.via) {
      opening = openingLines(ports, branch, read, first, meeting, undefined, view, args.also);
    }
  }

  function validate(turn) {
    if (linked && turn.turnNumber === cited.turnNumber) return;
    if (turn.turnNumber === turnNumber) {
      const original = meeting.origin.heard;
      if (original !== undefined) requireLwn(isDeepStrictEqual(original,
        heardAt(store, branch, turn, birthplace, original?.excerpt)), 'LWN_STALE_SOURCE');
      return;
    }
    const data = turn.trace.lwn;
    requireLwn(witnessSite(data, id, locations.get(turn.turnNumber)) === locationId
      || (mobile && meeting.lastMove > turn.turnNumber), 'LWN_STALE_SOURCE');
    const point = guestPointer(store, branchId, meeting, turn.turnNumber);
    requireLwn(point.prior === turn.turnNumber && (point.direct === turn.turnNumber) === hasExchange(data, id)
      && (data.guestContact?.id === id && data.guestContact.private || mobile && contactFor(data, id)), 'LWN_STALE_SOURCE');
    checkGuestReceipt(data, meeting, locations.get(turn.turnNumber));
    if (mobile && (contactSource(data.sources).metAgain || meetingOnArrival(data))) verifyVisit({ store, work }, branch, turn, id, meeting);
    if (mobile && contactSource(data.sources).remote) verifyDistance({ store, work }, branch, turn, id, meeting);
    if (mobile) verifyWhileAway(store, work, turn, id);
    if (mobile && data.sources[0].caughtUp?.ids.includes(id)) {
      const at = store.readTurnState({ branchId, turnNumber: turn.turnNumber });
      const n = data.sources[0].caughtUp.from;
      requireLwn(Number.isSafeInteger(n) && n < turn.turnNumber && at.lwnPrevious?.turnNumber === n, 'LWN_STALE_SOURCE');
      const trip = stageCrossingReader({ store, work }, branch)(n);
      requireLwn(continuingRoad(store, work, branch, trip, at).followed?.includes(id), 'LWN_STALE_SOURCE');
    }
    if (mobile && (travelledWith(data.sources[0], id) || data.sources[0].withActors && data.sources[0].receivers.includes(id))) {
      const crossing = stageCrossingReader({ store, work }, branch)(turn.turnNumber);
      requireLwn(crossing.edge.receivers.includes(id) && crossing.edge.destinationId === locations.get(turn.turnNumber), 'LWN_STALE_SOURCE');
    }
    const perceptions = signedProjection(store, turn, work, id);
    const signed = store.trustedStatements(turn).filter(row => row.actorId === id);
    requireLwn(isDeepStrictEqual(signed, [{ actorId: id, perceptionOnly: true, perceptions }]), 'LWN_STALE_SOURCE');
  }
  // Include older inbox rows actually used by the actor, including a window
  // recall outside the recent receipt chain. No raw player history goes out.
  function bind(content) {
    const body = JSON.parse(content);
    for (const row of [...body.history, ...(body.recalledHistory ?? [])]) {
      const turn = use(row.turnNumber);
      requireLwn(turn && row.turnNumber > turnNumber && isDeepStrictEqual(row.perceptions,
        signedProjection(store, turn, work, id)), 'LWN_STALE_SOURCE');
    }
  }
  function verify() {
    portrait.verify?.();
    opening?.verify();
    if (mobile && !speaker && args.portrayal && !cited.trace.lwn.guestContact) {
      requireLwn(isDeepStrictEqual(linked, previousIntroduction(store, branch, read, cited, args.portrayal)), 'LWN_STALE_SOURCE');
    }
    verifyEntry?.();
    requireLwn(isDeepStrictEqual(latest, guestPointer(store, branchId, meeting, state.turn)), 'LWN_STALE_SOURCE');
    for (const [n, original] of proofs) {
      const turn = read(n);
      requireLwn(turn && isDeepStrictEqual(turn, original), 'LWN_STALE_SOURCE');
      validate(turn);
    }
  }
  if (observing && !asActor) return { meeting, prior: latest.prior, departure, verify };
  const input = !observing && { ...extract(inputText, { excerpt, kind: 'action' }, [id]), public: false, locationId };
  const firstMeeting = [];
  if (meeting.origin.heard) firstMeeting.push({ author: 'player', relation: 'observed', kind: 'action',
    excerpt: meeting.origin.heard.excerpt });
  firstMeeting.push({ author: id, relation: 'own', kind: 'performance', excerpt: meeting.origin.excerpt });
  // The extra lines fit as a group, but not necessarily on every delivery.
  function meetingTurns(actorId, lines) {
    requireLwn(actorId === id, 'LWN_STALE_SOURCE');
    const main = firstMeeting.map(() => turnNumber);
    if (isDeepStrictEqual(lines, firstMeeting)) return main;
    requireLwn(opening, 'LWN_STALE_SOURCE');
    return opening.turns(lines, main);
  }
  return { meeting, input, firstMeeting, meetingTurns, firstAddress, opening, prior: latest.prior, departure, departureTurn, departureRevision, bind, verify };
}

// A guestReply already points to a signed speaker. A conflicting quotation
// is not permission to drop it, expand the audience or create a new person.
export async function clarifyGuest(ports, branch, locationId, part, perform, tool) {
  const { from, excerpt, portrayal, heard, toward } = part.args;
  if (!part.frontView || !portrayal?.trim() || heard !== undefined || toward !== undefined) return;
  const view = JSON.parse(part.playerContent);
  const visible = [...view.history, ...(view.recalledHistory ?? [])];
  if (!visible.some(row => String(row.turnNumber) === from && row.guestReply)) return;
  const pending = resolveGuest(ports, branch, locationId, part.playerContent, { from, excerpt }, 0);
  if (!pending) return;
  for (const row of visible) {
    if (!row.guestReply || String(row.turnNumber) === from || !row.story.includes(portrayal)) continue;
    const key = { branchId: branch.branchId, turnNumber: row.turnNumber };
    if (ports.store.readTurnByNumber(key)?.trace.lwn.guestContact?.id !== pending.meeting.id) return;
  }
  const content = JSON.stringify({ ...view, unresolved: { from, excerpt, mistakenQuote: portrayal } });
  const packet = { ...part.frontView, messages: [{ role: 'user', content }],
    system: '交接还未送达。from 是对方亲自接话的楼号，mistakenQuote 不是可靠的初遇原文。'
      + '只按现有事实判断：这一次明确是继续对这位本人说 excerpt 吗？若有疑问直接写未确认。不要写故事。',
    tools: [tool('guest', '确认只接续 from 楼的同一位本人，只交 excerpt，不增加任何旧见闻。', {})] };
  if (!fitsContent(packet, content, ports.budget)) return;
  pending.verify();
  const result = await perform(packet, true);
  if (result.name !== 'guest') return;
  pending.verify();
  return pending;
}
