import { isDeepStrictEqual } from 'node:util';
import { assertCurrent } from './commit.mjs';
import { localTime, passageTool, sceneAt, worldTime } from './calendar.mjs';
import { beforeWaiting, elapsedAtCut, elapsedInPause, incompleteClock, interruptedJourney, offerSceneEnd, offerSharedChange, orderByTime,
  resumedVisit, reviewClock, sharedChange, turningPoint } from './theatre-calendar.mjs';
import { canReturn, dangerTool, faceDanger, offerEarlierEvents } from './theatre-consequence.mjs';
import { extract, farewellSpan, independentLanding, landedBefore, messageNotice, passengersOf, performanceGap, projectSources } from './experience.mjs';
import { playerMemory } from './player-memory.mjs';
import { historyExcerpt } from './history-page.mjs';
import { personalCondition } from './theatre-possession.mjs';
import { clarifyGuest, familiarAt, guestInstruction, guestTool, resolveGuest, resolveObserver, uniqueExcerpt } from './theatre-guest.mjs';
import { reserveSources, sourceSelection, withEntryContext } from './theatre-source.mjs';
import { performWithReading } from './theatre-reading.mjs';
import { closeUp, lookOnOwn } from './theatre-close-up.mjs';
import { addressTool, answerSpeaker, fitSceneDirectory, sharedScene } from './shared-scene.mjs';
import { canAsk, confirmLanding, conversationJourney, journeyClock, sharedRoad, travelInCompany } from './theatre-company.mjs';
import { beforeEntry, confirmSharedName, confirmStay, newStopInAction, settleStep, stopInOwnWords } from './theatre-journey.mjs';
import { confirmFooting, locateOnRoad, offerFooting, restatedPlace, roadsideScene, situatedDelivery, takeFooting } from './theatre-footing.mjs';
import { previousStay } from './theatre-stay.mjs';
import { canVisitHere, lastGuestContact, lifeBetweenCalls, lookAround, offerAppointment, offerEncounter, ownScene, visitAtStop } from './theatre-visit.mjs';
import { offerMessage } from './theatre-distance.mjs';
import { actionAndWords, firstSightOnRoad, offerActionAndWords, offerPartingView, printedChoice, printedEnvelope, proposedVisit, recogniseStop, reconsiderJourney, reconsiderRoad, reviewScene, sharedPerformance, soloStop } from './theatre-prose.mjs';
import { conversationDraft, directAddress, gatherCircle, guestAddress, guestPage, guestReferences, limitRecipients, personalDelivery, recheckAudience, recheckLine, visiblePeople } from './theatre-acquaintances.mjs';
import { arrivalPortrait, choosePortrait, mixedIntroduction, offerFirstGreeting, pastPerformers, previousEncounter, revisitBeforeGreeting } from './theatre-portraits.mjs';
import { continuityEdit, forSceneReview, offerCompany, timeSinceReading } from './scene-continuity.mjs';
import { fitsContent } from './continuity.mjs';
import { makeRoom } from './memory.mjs';
import { needsPlayerFormat } from './performance.mjs';
import { reunionCandidates, theatreStage } from './theatre-stage.mjs';
import { offerWhileAway, remembered, theatreInterval, whileAway } from './theatre-interval.mjs';
import { theatreParting } from './theatre-parting.mjs';
import { returnView, visibleResult } from './theatre-traces.mjs';
import { dueCall, localReminder, offerCheckBack, receiptDates } from './theatre-dates.mjs';
import { justCalled, offerCall, offerReply, performRelay, relayTool } from './theatre-relay.mjs';
import { speakerPages } from './theatre-speakers.mjs';
import { requireLwn } from './work.mjs';

const front = '从玩家眼前续写完整正文，接住原话和动作，按作品笔法写环境、过渡或陌生人。不替玩家作重大决定。'
  + '独立人物自己表演，不代答或替他们决定去留。';
const lead = '你照看玩家眼前的场面。先看这一步该由谁做主。见过的人有自己的生活和选择，不是给你扮演的名单。'
  + '提问、邀请、招呼、递东西，要已有来历的人表态，就交本人，先不写正文。借还和同意也是如此。未见过的人不猜楼号，初次相遇直接写他自己的营生和言行；若已有称呼或身份，随本人的出场写，别混在旁人的私话里。'
  + '边走边说，先看脚步。同一人看得见或听得到的相邻动作、音量和对白一起摘。只取连续原文，避开私想、心中猜测和旁人的私话。'
  + '只问一人用 handoff。初遇后首次交给本人或翻原页找人用 guest。有人也听着、看着，用 address，即使只有一个人接话。'
  + '已选的动作有当场可见可听的内容，先把它写出来，别把意图交成台词或只写旁人反应。'
  + '不需要他们决定时，才按作品笔法写环境、玩家已选的动作、路途或新相识。留给玩家参与，不替玩家做重要决定。';
const choice = '别写反玩家点名的人、所选方向或明确拒绝的事。遇阻留给玩家改选。';
const sceneGuide = '按 clock 和 sceneNow 写眼前。明示尚未发生或最早时刻未到的事，旁白不能写成已发生；到点也不等于办成。人物可以猜测、转述或误判。现场明示已发生的变化照写。';
const direct = '按作品笔法从玩家眼前续写。环境、过渡、陌生人初遇直接写。' + choice
  + '不替玩家作重大决定，不代独立人物答话或决定去留。需本人时只选一人：contacts 用 handoff，此前即兴出场的人用 guest。'
  + '只摘本人能感知的连续原文，不夹私想或给旁人的话。';
const handoff = '需要本人接话就只交给 contacts 中一人';
const personal = '，只摘他能感知的连续原文，避开私想和给别人的话，不拼接。';
const role = '你是 self，只凭亲历和眼前的 current 接戏。直接写完整的言行，哪怕只是一个动作。可误会或拒绝，不代演旁人，不替玩家做决定。'
  + '玩家的 action 是你感知的现场，自己分辨言语和动作。private 只说明定向交接，不一定是耳语。';
const actor = role + '仍能接触就直接交正文，真正离开才用 leave_scene。工具和正文二选一。';
const companion = role + 'toward 只是方向。你和玩家确已一起到达才用 arrive_together，独自离开接触范围用 leave_scene。仍在途中或留下直接写正文。工具和正文二选一。';
const string = { type: 'string', minLength: 1 };
const companions = { type: 'array', items: string, minItems: 1, uniqueItems: true };

// Being within earshot and staying put are different. Both kinds of speaker
// need the choices actually offered on this step, even without a destination.
function ownStep(leaving, landing, target, trip) {
  return '你是 self，按亲历和 current 演自己，不替人迈步。分清 action 里的动作和话，private 是定向，未必是耳语。'
    + (target ? 'toward 只是方向。' : '')
    + (leaving ? '已一起动身还没到用 go_along。' : '')
    + (landing ? '确已同到用 arrive_together。' : '') + journeyClock(trip)
    + '独自离场用 leave_scene。没换场写眼下言行，可拒绝。无回应才用 silence。工具和正文二选一。';
}

// Keep travel references inside the turn. Only authored sites that the contact
// layer offered here can be selected, including its verified origin.
function destinations(work, contact) {
  const local = work.authoredSite?.(contact.nextState.locationId);
  const routes = new Map();
  if (!local) return routes;
  for (const { name, ref, turnNumber } of contact.places ?? []) {
    const locationId = turnNumber === 0 ? work.opening.locationId
      : [...(local.suggestions?.(name) ?? [])].find(id => local.allows(name, id));
    if (locationId && work.authoredSite(locationId).name === name) routes.set(locationId, { name, ref });
  }
  return routes;
}

export async function composeTheatre(ports, branch, request, { tool, response, supplementActor }) {
  const { work, store, backend, continuity, budget } = ports;
  const { inputText, signal, contact } = request;
  const { preview } = ports.mode;
  const state = contact.nextState;
  const calendar = work.calendar && worldTime(work, state);
  const earlierWindow = state.lwnStop?.inTransit ? undefined : sceneAt(work.calendar?.sceneWindows?.[state.locationId], state.time);
  const earlierScene = earlierWindow?.text;
  const stage = ports.mode.theatreStage && theatreStage(ports, branch, inputText, state);
  const reunion = ports.mode.theatreReunion && reunionCandidates(ports, branch, state, stage);
  const interval = ports.mode.theatreInterval && theatreInterval(ports, branch, state, stage, tool);
  const parting = ports.mode.theatreParting && theatreParting(ports, branch);
  const sources = [];
  const stay = preview && previousStay(ports, branch);
  const traces = preview && returnView(ports, branch);
  const dates = calendar && receiptDates(ports, branch);
  const past = preview && pastPerformers(ports, branch, { stage, tool, uniqueExcerpt });
  const archive = ports.mode.playerMemory && playerMemory(ports, branch, inputText, past);
  const condition = preview && personalCondition(ports, branch, request, tool, selectOnly);
  const events = calendar && { work, budget, traces, archive };
  const sceneActions = { perform: (packet, optional) => perform(condition ? condition.resume(packet) : packet, optional),
    tool, locate: sceneContact, selectOnly };
  const stopActions = { tool, selectOnly, signal, archive };
  let guest, settled, answering;
  const inspections = [];
  const visitor = id => guest?.meeting.id === id ? guest : request.guestCircle?.get(id);
  const checkedAudience = [];
  let unresolvedContact = false;
  request.verifyContact = () => {
    requireLwn(store.getActiveBranchId() === branch.branchId, 'LWN_CHANGED');
    if (archive) archive.verify();
    if (condition) condition.verify();
    if (stay) stay.verify();
    if (traces) traces.verify();
    dates?.verify();
    if (past) past.verify();
    if (stage) stage.verify();
    settled?.verify();
    for (const inspection of inspections) inspection.verify();
    answering?.verify();
    guest?.verify();
    for (const member of checkedAudience) member.verify();
    for (const member of request.guestCircle?.values() ?? []) member.verify();
    if (interval) interval.verify();
    if (parting) parting.verify();
  };
  continuity.begin(branch);
  const routes = stage ? undefined : destinations(work, contact);
  let arrived, revisitTurn;
  let sceneInput = inputText;
  let firstCall = true;
  let clockView, departureView;

  // The road is not a live view of the origin. Carry only the public
  // conditions already shown to this writer, after fitting the usual tools.
  function offerDepartureContext(packet) {
    if (!departureView || departureView.time !== state.time || departureView.locationId !== sources[0].locationId) return packet;
    const { sceneNow, placeDescription } = JSON.parse(departureView.content);
    if (!sceneNow) return packet;
    const [message] = packet.messages;
    const content = JSON.stringify({ ...JSON.parse(message.content), departureContext: { sceneNow, placeDescription } });
    const system = packet.system + 'departureContext 只说明刚离开时原处的公开情况，不是沿途见闻。别把即将发生写成已经发生，不替原处推进时间或给别人补听。';
    const offer = { ...packet, system, messages: [{ ...message, content }] };
    return fitsContent(offer, content, budget) ? offer : packet;
  }

  // Resolve one visible byline per acquaintance, not every page they've
  // appeared on. These suggestions neither move a person nor deliver a line.
  // A selected address still goes through resolveGuest and the receipt checks.
  const lastContact = new Map();
  function sceneContact(page, from, leavingFrom) {
    if (!lastContact.has(from)) lastContact.set(from, lastGuestContact(ports, branch, page, undefined, from));
    const last = lastContact.get(from);
    if (!last || last.away) return;
    if (passengersOf(settled?.edge).some(p => p.id === last.id)) return 'here';
    const site = leavingFrom ? branch.state : state;
    if (last.site !== site.locationId) return;
    return last.prior >= (site.lwnPrevious?.turnNumber ?? 0) ? 'here' : 'former';
  }

  // Being able to look for a former resident does not allow a handoff.
  function mayLookHere(row, from) {
    if (sceneContact(row, from)) return true;
    const last = lastContact.get(from);
    return last?.away && last.site === state.locationId;
  }

  function mayLookOnArrival(row, from) {
    if (mayLookHere(row, from)) return true;
    const last = lastContact.get(from);
    return last?.direct && !last.away && canVisitHere(work, last.anchor, last.id, state);
  }

  function canMeetSpeaker(id, turnNumber) {
    const site = branch.state.actors[id].locationId;
    if (!site || site === state.locationId) return false;
    let anchor = site;
    if (site !== work.opening.locationId && !work.authoredSite?.(site)) {
      const before = site === branch.state.locationId ? branch.state : store.readTurnState({ branchId: branch.branchId, turnNumber });
      if (!before || before.lwnStop?.inTransit || before.locationId !== site) return false;
      anchor = before.lwnStageVisit?.locationId;
    }
    return !!anchor && canVisitHere(work, anchor, id, state);
  }

  function crossedHere() {
    return earlierWindow && request.passage && !request.passage.event && !settled && !sources.length
      && state.locationId === branch.state.locationId && state.time >= earlierWindow.until;
  }

  function verify() {
    signal.throwIfAborted();
    ports.verify();
    assertCurrent(store, branch);
  }

  async function perform(packet, optional, {
    shareAtStop,
    correction, firstConversation, firstDraft, reviewing, distant, reply, companyHere, exchange, onSite, speakers, circle, sightReport, selection, ownExit, ownLook, handlingFrom, callFrom, canAct, meetingTurns,
  } = {}) {
    signal.throwIfAborted();
    let tools = structuredClone(packet.tools);
    if (preview && packet.role === 'player') {
      // Older turn producers may supply actorId for a single traveller.
      // Offer only one representation to writers of fresh journeys.
      const departure = tools.find(t => t.name === 'depart');
      if (departure) delete departure.parameters.properties.actorId;
      const confirmation = tools.find(t => t.name === 'new_person' && !t.parameters.required.length);
      if (confirmation) {
        const { proposed } = JSON.parse(packet.messages[0].content);
        if (!/[\r\n\u2028\u2029]/u.test(proposed)) {
          const { also } = confirmation.parameters.properties;
          confirmation.parameters.properties = also ? { also } : {};
        }
      }
      tools = limitRecipients(packet, tools, budget, sceneContact);
    }
    const selectionOnly = preview && packet.role === 'player' && Array.isArray(optional?.references);
    const departing = preview && packet.role === 'player' && optional?.departing;
    const proposalsOnly = !!(firstConversation || selectionOnly || departing);
    const outgoing = { ...packet, tools, ...(proposalsOnly && { proposalsOnly }) };
    // An unavailable audience or an obsolete journey field may have gone.
    // Use that room without changing any other proposal's authority.
    const expanded = calendar && packet.role === 'player' && offerEarlierEvents(outgoing, budget);
    if (expanded) tools = outgoing.tools;
    const signed = preview && packet.role === 'player' ? archive.withBylines(outgoing) : outgoing;
    const ready = companyHere?.remind ? companyHere.remind(signed) : signed;
    // A second expression of the same response reuses the actual delivered
    // view. Fewer actions must not buy a different date, voice or private note.
    const repeat = correction === 'speech';
    const dateReceipts = page => dates && !repeat ? dates.offer(page, exchange, state.time, optional?.departureTurn) : page;
    // Date the final offer. A timestamp must not crowd out a call or the
    // actor's own handling check when deciding on an unanswered invitation.
    const dateAfterTools = callFrom || (handlingFrom && exchange?.originalCount > 0 &&
      exchange.deliveries?.length === 1 && exchange.deliveries[0].lines.length === 1 && tools.some(t => t.name === 'show_up'));
    const dated = dateAfterTools ? ready : dateReceipts(ready);
    const speaking = preview && packet.role === 'actor';
    const view = speaking && !repeat ? interval.inCompany(dated) : onSite ? traces.earlier(dated, state) : dated;
    const voices = speakers ? speakers.distinguish(view) : view;
    const readyToSpeak = reply ? reply.invite(voices, packet.messages[0].content) : voices;
    const expandedView = selection ? withEntryContext(readyToSpeak, budget, selection) : readyToSpeak;
    // Keep intact originals for any address check after the writing pass.
    const combined = canAct && offerActionAndWords(expandedView, budget, tool, sceneContact);
    let presented = combined ? combined.packet : reviewing ? forSceneReview(expandedView, budget)
      : ownExit ? interval.offerOwnExit(expandedView) : expandedView;
    if (ownLook) {
      const offer = { ...presented, tools: [...presented.tools, ownLook] };
      if (fitsContent(offer, offer.messages[0].content, budget)) presented = offer;
    }
    // Add the relative clock last, after ordinary actions, sources and the
    // draft have their space. Decode and re-order only what was shown.
    if (work.calendar?.sceneWindows && (firstConversation || reviewing || canAct)) {
      const timed = offerSceneEnd(presented, budget);
      if (timed !== presented) {
        const clock = timed.tools.find(t => t.name === 'elapse');
        const include = t => t.name === 'elapse' ? clock : t;
        tools = tools.map(include);
        packet = { ...packet, tools: packet.tools.map(include) };
        presented = timed;
      }
    }
    if (reply) presented = reply.offerWhisper(presented);
    const call = callFrom && offerCall(ports, branch, presented, callFrom, tool);
    if (call) presented = call.view;
    const handling = handlingFrom && condition.handling.offer(presented,
      optional?.own && optional.leaving && optional.departureTurn <= handlingFrom ? optional.departureTurn : undefined);
    if (handling) presented = handling.packet;
    if (speaking && !repeat && !request.passage?.event && !request.privateMeeting?.reunionFrom) {
      presented = interval.offerNextMove(presented, sources, reply);
    }
    if (dateAfterTools) presented = dateReceipts(presented);
    if (dates && speaking && !repeat) {
      const turns = meetingTurns ?? visitor(packet.actorId)?.meetingTurns;
      if (turns) presented = dates.offerMeeting(presented, turns);
    }
    if (firstConversation && work.calendar?.sceneWindows) {
      departureView = { locationId: state.locationId, time: state.time, content: presented.messages[0].content };
    }
    if (departing) presented = offerDepartureContext(presented);
    if (shareAtStop) presented = offerSharedChange(presented, budget, tool, sceneContact);
    const actions = speaking ? presented.tools : expanded
      ? packet.tools.map(t => t.name === expanded.name ? expanded : t) : packet.tools;
    const witness = shareAtStop && presented.tools.find(t => t.name === 'in_view');
    const allowed = combined ? [...actions, combined.act] : witness ? [...actions, witness] : actions;
    if (combined) tools = presented.tools;
    // Only this writing pass owns the reminder. A review may replace the
    // system text, and a later pass may have a different clock or audience.
    if (preview && work.calendar?.sceneWindows && presented.role === 'player' && !optional && !state.lwnStop?.inTransit) {
      const content = presented.messages[0].content;
      if (JSON.parse(content).sceneNow) {
        const guided = { ...presented, system: presented.system + sceneGuide };
        if (fitsContent(guided, content, budget)) presented = guided;
      }
    }
    // Resolving the last available address can add evidence to this packet.
    verify();
    const result = await backend.call(presented);
    verify();
    // A complete answer can still be indecisive. This page cannot deliver
    // anything: validate each proposal, then decline the whole selection.
    if (proposalsOnly && result?.toolCalls?.length > 1) {
      let choices;
      try {
        choices = result.toolCalls.map(call => response({ ...result, toolCalls: [call] }, tools, false));
      } catch (error) {
        // No transition is authorised by a partly filled set of proposals.
        // Other phases may already have granted an audience or changed place.
        if (error.code === 'LWN_TOOL' && firstConversation && !request.passage && !sources.length
          && result.finishReason === 'tool_calls' && result.toolCalls.every(call =>
            call?.arguments && typeof call.arguments === 'object' && !Array.isArray(call.arguments)
            && tools.some(t => t.name === call.name))) return { unconfirmed: true };
        throw error;
      }
      if (selectionOnly) return { unusable: true };
      if (departing) return { proposals: choices };
      if (calendar && choices.some(c => c.name === 'elapse')) {
        return orderByTime(packet, choices, budget, selectOnly);
      }
      // A glimpse of someone cannot also establish where the observer is.
      // Neither an audience nor a journey has been authorised by these views.
      if (choices.length === 2 && !result.text.trim() && choices.some(p => p.name === 'expect')
        && choices.every(p => p.name === 'expect' || p.name === 'at_stop' && !p.args.companions)) {
        return { unconfirmed: true };
      }
      const situated = situatedDelivery(choices, packet, uniqueExcerpt);
      if (situated) return situated;
      const visit = !arrived && await proposedVisit(ports, stage, packet, choices, uniqueExcerpt, selectOnly, tool);
      if (visit) return visit;
      // Repeating one page cannot address its different authors. The only
      // remaining question here is the player's own return, never delivery.
      const [first] = choices;
      if (!arrived && !result.text?.trim() && first.name === 'guest' && choices.every(p => p.name === 'guest'
        && p.args.from === first.args.from && p.args.excerpt === first.args.excerpt && Object.keys(p.args).length === 2)) {
        const playerContent = packet.messages[0].content;
        const { history, recalledHistory = [] } = JSON.parse(playerContent);
        const page = [...history, ...recalledHistory].find(p => String(p.turnNumber) === first.args.from);
        const visit = !page?.guestReply && past.oldSite({ args: first.args, playerContent, frontView: packet }, page);
        if (visit) return visit.arrival(await selectOnly(visit.packet)) ?? { unconfirmed: true };
      }
      return { unconfirmed: true, conversation: conversationDraft(choices, packet, uniqueExcerpt) };
    }
    const printed = preview && result?.finishReason === 'stop' && !result.toolCalls?.length
      && (printedChoice(result.text, presented.tools) || printedEnvelope(result.text));
    if (printed && firstDraft) return { unreadableDraft: true };
    let part;
    try {
      if (preview && (printed || result?.malformedCall || needsPlayerFormat(result ?? {}, allowed))) requireLwn(false, 'LWN_TOOL');
      part = response(result, allowed, false);
      requireLwn(part.text.isWellFormed(), 'LWN_TOOL');
      if (preview) requireLwn(!printedEnvelope(part.text) && !printedEnvelope(part.args?.performance), 'LWN_TOOL');
      if (preview && part.name && printedChoice(part.args.performance, presented.tools)) requireLwn(false, 'LWN_TOOL');
      if (calendar && firstConversation && part.name === 'elapse') {
        if (part.text.trim()) return orderByTime(packet, [part], budget, selectOnly);
        if (!request.passage && !sources.length && !state.lwnStop?.inTransit)
          part.incompleteClock = incompleteClock(part.args, presented);
      }
      if (preview && (part.name === 'away' || part.name === 'show_up' || part.name === 'at_place')) {
        const note = part.args.experience;
        if (note?.trim() || part.name === 'away') {
          requireLwn(note.trim() && note.isWellFormed() && !printedEnvelope(note) && !printedChoice(note, tools)
            && !part.args.performance?.includes(note.trim()), 'LWN_TOOL');
        } else delete part.args.experience;
      }
      if (preview && (part.name === 'remember' || part.name === 'say_aloud')) {
        requireLwn(!printedEnvelope(part.args.experience) && !printedEnvelope(part.args.afterParting), 'LWN_TOOL');
        const note = part.args.nextMove?.trim();
        if (note) {
          requireLwn(note.isWellFormed() && !printedEnvelope(note) && !printedChoice(note, presented.tools)
            && !part.args.performance.includes(note), 'LWN_TOOL');
          if (circle) part.notes = { nextMove: part.args.nextMove };
        }
        const { notBefore } = part.args;
        if (notBefore !== undefined) {
          const offered = presented.tools.find(t => t.name === part.name).parameters.properties.notBefore;
          requireLwn(note && (notBefore !== 'scene_end' || offered.anyOf?.some(option => option.enum?.includes(notBefore)))
            && localReminder(work.calendar, state, notBefore), 'LWN_TOOL');
          part.notes = { ...part.notes, notBefore };
        }
      }
      if (part.name === 'whisper') {
        requireLwn(!printedEnvelope(part.args.words) && !printedChoice(part.args.words, presented.tools), 'LWN_TOOL');
      }
      const speech = part.name === 'say_aloud' || part.name === 'whisper';
      if (preview && (part.name === 'remember' || speech || part.name === 'relay') && part.args.keep?.trim()) {
        const note = part.args.keep.trim();
        requireLwn(note.isWellFormed() && !printedEnvelope(note) && !part.args.performance.includes(note), 'LWN_TOOL');
        part.notes = { ...part.notes, selfNote: part.args.keep };
      }
      if (preview && part.args?.afterExit !== undefined) {
        const note = part.args.afterExit.trim();
        if (!note) delete part.args.afterExit;
        else requireLwn(note.isWellFormed() && !printedEnvelope(note) && !part.args.performance.includes(note), 'LWN_TOOL');
      }
      if (part.name === 'check_own') {
        return { name: part.name, handling: condition.handling.read(presented, part.args, handlingFrom, handling?.departureTurn) };
      }
      if (part.name === 'look_back' || part.name === 'look_here') return { ...part, text: '' };
      // Some writers echo the one public-facing passage alongside their
      // signed response. Only the signed channel determines who hears it.
      if (preview && packet.role === 'actor' && (part.name === 'remember' || part.name === 'say_aloud')
        && part.text.trim() && part.text.trimEnd() === part.args.performance?.trimEnd()) part.text = '';
      if (optional?.footing && part.name && part.text.trim()) return { proposal: part.name }; // No words from this draft leave the choice.
      if (optional && !departing && part.name && part.text.trim()) {
        // Keep only the question as delivered, including any dates that fit.
        if (optional.reviewAppointment && part.name === 'expect' && !Object.keys(part.args).length
          && !printedChoice(part.text, presented.tools)) return { appointmentView: presented.messages };
        if (!selectionOnly || !optional.references.includes(part.name)) return { unusable: true };
        part.text = '';
      }

      if (preview && packet.role === 'actor' && part.name) requireLwn(!part.text.trim(), 'LWN_TOOL');
      if (part.name === 'call_out') {
        part.address = call.address(part.args);
        if (part.address) answering = part.address;
      }
      if (reply && part.name === 'relay') requireLwn((part.args.to === undefined) !== (part.args.quote === undefined), 'LWN_TOOL');
      if (reply && (speech || part.name === 'relay' && part.args.quote !== undefined)) {
        part.address = reply.address(part.args, packet.messages[0].content, part.name === 'relay');
        requireLwn(part.address, 'LWN_TOOL');
      }
      if (!preview || packet.role !== 'player') return part;
      if (witness && part.name === 'in_view') {
        return sharedChange(part, presented.messages[0].content, witness.parameters.properties.observers.items.enum, true);
      }
      if (part.name === 'act_then_speak') return actionAndWords(part, combined, uniqueExcerpt);
      const sceneTurn = firstConversation && !sources.length && tools.some(t => t.name === 'guest')
        && tools.some(t => t.name === 'handoff') && branch.state.turn;
      part = personalDelivery(part, packet.messages[0].content, sceneTurn);
    } catch (error) {
      if (!preview || !['LWN_TOOL', 'LWN_EMPTY'].includes(error.code)) throw error;
      // Nothing has executed. A single, fully returned but unreadable
      // suggestion is no more authoritative than a printed tool envelope.
      // Re-use the writer's review, never infer an operation from its name.
      if (!part && firstConversation && !request.passage && !sources.length
        && result?.finishReason === 'tool_calls' && result.toolCalls?.length === 1) {
        return firstDraft ? { unreadableDraft: true } : { unconfirmed: true };
      }
      const offered = result?.toolCalls?.length === 1 && allowed.some(t => t.name === result.toolCalls[0].name);
      // A closed identification question cannot execute any action. A
      // complete but unrelated choice has not identified anyone either.
      if ((selectionOnly || optional?.privateConfirmation) && result?.finishReason === 'tool_calls' && result.toolCalls?.length === 1) return { unusable: true };
      if (!result?.malformedCall && result?.finishReason !== 'stop' && !offered) throw error;
      const printedSpeech = printed && packet.role === 'actor' && !correction && !distant && optional === true;
      if (optional && !departing && !printedSpeech) return { unusable: true };
      if (packet.role === 'player' && packet.tools.length) return { unconfirmed: true };
      if (packet.role === 'actor' && !correction) {
        // The audience belongs to this encounter, not to the discarded draft.
        // A reply to a past speaker would need a fresh address, not this grant.
        const aloud = circle && packet.tools.find(t => t.name === 'say_aloud');
        const retry = { ...presented, system: distant ? presented.system
          : '你是 self。按自己的经历和刚收到的言行重新接戏。只写眼前自己的言行，不替别人决定，不换场。'
            + (aloud ? '让这圈人听见才用 say_aloud，只给玩家就直接写。' : '')
            + '不回应才用原生 silence，不写工具标签。' + (sightReport ?? '')
            + (JSON.parse(presented.messages[0].content).sceneNow ? sceneGuide : ''),
          tools: packet.tools.filter(t => t.name === 'silence' || t === aloud) };
        if (fitsContent(retry, retry.messages[0].content, budget)) {
          const fresh = await perform(retry, optional, { correction: 'speech' });
          return { ...fresh, corrected: true };
        }
      }
      throw error;
    }
    // Only the first complete, unexecuted proposal can come back here.
    // Editing, route choices and the check itself cannot ask again.
    if (!firstDraft || request.passage || sources.length || state.lwnStop?.inTransit
      || !part.args?.excerpt?.trim() || !part.args.excerpt.isWellFormed() || part.text.trim()
      || sceneInput.includes(part.args.excerpt)) return part;
    const check = recheckLine(part, packet, budget, tool,
      from => resolveObserver(ports, branch, state.locationId, packet.messages[0].content, from));
    if (!check) return part;
    checkedAudience.push(...check.guests.values());
    const fresh = await perform(check.review, { references: [] });
    if (fresh.name === 'address' && uniqueExcerpt(sceneInput, fresh.args.excerpt)) {
      return { ...part, args: { ...part.args, excerpt: fresh.args.excerpt } };
    }
    if (!fresh.name && fresh.text) {
      unresolvedContact = true;
      return { ...fresh, corrected: true };
    }
    return { unconfirmed: true };
  }

  // Identifying a person or a place is not a writing assignment. Only a
  // valid selection may leave this call, never its explanation or draft.
  async function selectOnly(packet, references = [], exchange) {
    const { name, args } = await perform(packet, { references }, { exchange });
    if (name) return { name, args };
  }

  // In a circle, remember is private prose with the author's own notes.
  // The stay check can then narrow the prose or discard both by silence.
  function circleReply(part) {
    return part.name === 'remember' ? { text: part.args.performance, notes: part.notes } : part;
  }

  async function write(viewer, system, tools, details, { query, sceneSearch, travel, looking, company, onlySpeaker, whereabouts, traveller, journey, origin, distant, atHome, departed, appointment, exchange, shareAtStop } = {}) {
    const guest = traveller ?? visitor(viewer);
    const { locationId } = origin ?? state;
    const ownDay = preview && (whereabouts?.own || whereabouts?.independent);
    const present = ownDay ? [viewer] : (origin ?? state).present;
    if (preview && guest && details.firstMeeting) system += 'firstMeeting 是你当初的出场原段，可能只有身影。firstAddress 是别人当初对你的言行，不是你的自述。拿自己的经历和改口认人、做决定。称呼可以有误，能澄清、反问，也可不提。';
    const site = departed ? undefined : work.authoredSite?.(locationId);
    const person = viewer !== 'player';
    const speakers = person && work.relay ? speakerPages(ports, viewer,
      whereabouts?.departureTurn ?? (whereabouts?.footing ? branch.state.turn : branch.state.turn + 1)) : undefined;
    const play = speakers || guest?.meetingTurns ? (page, optional, options) => perform(page, optional,
      { ...options, speakers, meetingTurns: guest?.meetingTurns }) : perform;
    if (preview && person && !whereabouts && !distant) system += '正文没有署名，叙述里的“我”仍是玩家。写自己的动作用名字或第三人称。对白里可以自然说“我”。'
      + '现场见闻里的叙述不是你自己的承诺。先看自己当时说过、做过什么。说起、给看、交到手上是不同的事。不要替对方拿出、递来、答应或打开。在旁只是旁听或旁观，别把听到的称呼当成自己的名字。听不准、没亲见的事可以猜、问，不能说成自己看过；听说有东西，不等于看过上面的字；听到故事不等于亲历了故事。'
      + '你自己也有事做。过去能改变你今天的做法，不必翻旧账。不必总指导对方、出下一道题，或每次都等他答。留给他行动。';
    if (ports.mode.theatreReturn && person && details.current?.some(row => row.author === 'player')) system += choice;
    const materials = work.project(guest ? work.guestReader : viewer);
    if (guest) delete materials.opening;
    const place = departed ? '已离开上次现场' : site?.name ?? (stage ? (origin ?? state).lwnPlace : undefined) ?? '开场地点';
    // A conversation here can use the current public conditions. Calls,
    // departures and decisions about whether to come here are not visits.
    const prior = guest ? guest.prior : branch.state.actors[viewer]?.lwnLastWitness;
    const ownHere = whereabouts?.own && !whereabouts.leaving && (!stage.arrival
      || stage.arrival.companion === viewer || stage.arrival.companions?.includes(viewer)
      || !prior || prior >= stage.arrival.turnNumber);
    const here = !distant && !departed && !origin && !details.leavingFrom && (!whereabouts || ownHere);
    const context = { ...materials, history: [], place,
      ...calendar?.now(person, here),
      ...(site?.description && { placeDescription: site.description }), ...details };
    if (person && context.sceneNow) system += sceneGuide;
    if (preview && speakers) context.current = speakers.current(context.current, locationId);
    const packet = { role: person ? 'actor' : 'player', ...(person && { actorId: viewer }),
      system, tools, maxTokens: budget.maxTokens, signal };
    if (preview && !person && (details.contacts.length || details.arrivalOptions.length)) {
      fitSceneDirectory(ports, branch, packet, context, tool, sceneSearch,
        firstCall && tools.length && !query && !sceneSearch && !details.correction);
    }
    const reading = preview && person && (!whereabouts || ownDay);
    const selection = preview ? sourceSelection() : undefined;
    const finishSource = work.theatreSources && reserveSources(ports, branch, viewer, guest?.meeting, present, packet, context, selection?.visible);
    if (appointment) offerAppointment(packet, context, appointment, tool, budget);
    let supplement;
    if (person && !guest) {
      const { current } = context;
      const recalled = work.theatreSources ? [] : work.retrieve(viewer, current).map(hit => hit.excerpt)
        .filter(text => !context.material.some(row => row.includes(text)));
      const relations = work.relationsFor(viewer, current, present);
      supplement = base => supplementActor(packet, base, recalled, relations, undefined, budget);
    }
    const memory = person && continuity.memoryFor(viewer, context.current, false,
      guest && { meeting: guest.meeting, locationId }, speakers?.receipt);
    const excluded = new Set();
    if (preview && whereabouts?.departureTurn) excluded.add(whereabouts.departureTurn);
    // The last unanswered delivery is already in this visitor's current.
    // Skip its history slot only if that one line is the entire signed page.
    const lastDelivery = exchange?.deliveries?.at(-1);
    const afterDelivery = preview && lastDelivery && details.self?.id === viewer && details.current === exchange.shared
      && tools.some(tool => tool.name === 'show_up');
    if (afterDelivery) {
      const { addressed, reference } = exchange;
      const { turn, lines } = lastDelivery;
      if (turn === addressed.turn && turn.branchId === branch.branchId && turn.turnNumber === reference.direct
        && turn.revision === reference.revision && lines.length === 1 && addressed.current.length === 1
        && lines[0] === addressed.current[0] && lines[0] === exchange.shared.at(-1)
        && isDeepStrictEqual(context.current.at(-1), lines[0])) excluded.add(turn.turnNumber);
    }
    let content = continuity.fit(packet, context, viewer, present, excluded, locationId,
      supplement, undefined, guest?.meeting, undefined, memory);
    if (content === null && whereabouts?.recent) {
      if (whereabouts.later) whereabouts.later.didNotFit = true;
      return { unusable: true };
    }
    if (content === null && whereabouts?.unprompted) {
      // There was no room to ask. Do not consume a saved opportunity.
      delete request.checkedAt;
      return { unusable: true };
    }
    requireLwn(content !== null, 'LWN_BUDGET');
    if (!person && archive) content = archive.prepare(packet, content, query, revisitTurn);
    if (!person && stay && !query) content = stay.offer(packet, content, state, revisitTurn);
    if (!person && traces && !query) content = traces.offer(packet, content, state);
    if (preview && person) content = memory.personalNote(packet, content);
    if (whereabouts?.later) {
      content = memory.intention(packet, content, whereabouts.later.turnNumber);
      if (content === null) {
        whereabouts.later.didNotFit = true;
        return { unusable: true };
      }
    }
    if (speakers && !guest) content = speakers.history(packet, content, state.actors[viewer].lwnLastExchange);
    if (finishSource) content = finishSource(content);
    if (ports.life.offer) content = ports.life.offer(packet, content, budget, query, revisitTurn, archive.laterReplies);
    if (guest?.firstAddress) {
      const { firstAddress } = guest;
      const returning = !distant && firstAddress.turnNumber < stage.arrival?.turnNumber;
      if (returning) content = memory.firstReply(packet, content, firstAddress.turnNumber, true);
      const view = JSON.parse(content);
      const candidate = JSON.stringify({ ...view, firstAddress });
      if (fitsContent(packet, candidate, budget)) content = candidate;
      // A regular visit or a phone call should not crowd out the latest
      // exchanges or a book already competing for the same space.
      if (!returning && !view.partialSource) content = memory.firstReply(packet, content, firstAddress.turnNumber, false);
    }
    if (preview && guest && speakers) content = speakers.history(packet, content, guest.prior, guest);
    else guest?.bind(content);
    if (guest?.opening && details.firstMeeting) content = guest.opening.include(packet, content);
    traveller?.verify();
    if (person && parting) content = parting.render(packet, content);
    // An unsolicited action needs the speaker's own receipt in their
    // actual view, even after book and history lookups competed for room.
    if (whereabouts?.recent) {
      const view = JSON.parse(content);
      const later = whereabouts.later;
      const last = later ? view.history.find(row => row.turnNumber === later.turnNumber)
        ?? view.recalledHistory?.find(row => row.turnNumber === later.turnNumber)
        : view.history.find(row => row.turnNumber === prior);
      const scene = whereabouts.recent === 'scene';
      if (whereabouts.recent === 'call') {
        if (!last?.perceptions.some(row => row.shared && historyExcerpt(row, 'observed', 'performance'))) return { unusable: true };
      } else if (scene && !view.sceneNow || !last?.perceptions.some(row =>
        historyExcerpt(row, 'own', scene ? 'performance' : 'nextMove') && (!later || row.notBefore === later.notBefore))
        || later && !view.history.some(row => row.turnNumber === prior)) return { unusable: true };
    }
    const circle = preview && (company || tools.some(t => t.name === 'say_aloud'));
    if (person && interval && !circle && !whereabouts && !distant) {
      interval.offer(packet, content, guest, sources[1]?.metAgain ? sources[1] : sources[0]);
    }
    if (journey) journey.offer(packet, content);
    if (preview && person && !whereabouts && !distant) interval.offerExit(packet, content);
    const fromStay = preview && whereabouts?.own && !whereabouts.leaving && !sources.some(s => s.inTransit || s.receivers.length)
      && interval.offerAbsence(packet, content, guest);
    if (whereabouts?.beforeGreeting && !fromStay) return { unconfirmed: true };
    if (preview && whereabouts?.independent && !request.guestCircle
      && (!sources.length || sources.length === 1 && independentLanding(sources[0]))) {
      interval.offerOwnDay(packet, content);
      if (!sources.length && whereabouts.mayWrite) offerMessage(packet, content, budget, tool);
      if (whereabouts.canWait) offerCheckBack(packet, content, budget, tool);
    }
    if (whereabouts?.leaving) content = offerWhileAway(packet, content, budget, tool, memory);
    if (preview && whereabouts?.own && !whereabouts.beforeGreeting && (fromStay || whereabouts.leaving)) interval.beforeMeeting(packet, content);
    if (whereabouts?.alreadyThere) {
      const tools = [...packet.tools, tool('at_place', '我在 current 里已先到一处停下，现在仍在那里。不需要知道同伴到没到。', {})];
      if (fitsContent({ ...packet, tools }, content, budget)) packet.tools = tools;
    }
    if (!person) {
      const credit = ports.mode.theatreCredit && (!arrived || settled) && !details.correction && tools.length > 0;
      // Credit belongs to the old performance. The contacts in this packet
      // still have to be present at the new stop before it can be shown.
      content = continuity.useHistory(content, credit ? { packet, state: settled ? branch.state : state } : undefined);
      if (reunion && !details.correction && !details.leavingFrom && (tools.length || arrived)) content = reunion.offer(packet, content, revisitTurn);
      if (past) content = past.offer(packet, content, state.present, independentLanding(sources[0]) && canMeetSpeaker);
    }
    if (preview && !person && !arrived && !details.unresolved && !details.correction) {
      content = offerFooting(packet, content, state, stage, ports, branch.branchId, tool) ?? content;
    }
    const cast = preview && !person && { actors: state.actors, arrival: stage.arrival?.turnNumber, laterReplies: archive.laterReplies,
      departure: stage.routeProof?.stop.arrival, revisitTurn };
    if (cast && arrived && !details.correction && !details.unresolved && !appointment
      && !state.lwnStop?.inTransit && !sources[0].withActor && !sources[0].withActors) {
      const landing = independentLanding(sources[0]);
      content = offerEncounter(packet, content, budget, tool, cast, {
        guest: landing ? mayLookOnArrival : mayLookHere,
        familiar: n => landing && past.speaker(packet, n),
      });
    }
    if (cast && !details.unresolved && tools.some(t => t.name === 'guest')) {
      content = offerCompany(packet, content, settled ? passengersOf(settled.edge) : stage.travellers, addressTool(tool, true), budget, cast);
      if (!arrived && !settled && !state.lwnStop?.inTransit) offerFirstGreeting(packet, content, budget);
      if (state.turn && !arrived && !settled && !state.lwnStop?.inTransit && !details.correction) {
        content = offerEncounter(packet, content, budget, tool, cast);
      }
    }
    let companyHere;
    if (preview && !person && !arrived && !details.unresolved && !details.correction && !state.lwnStop?.inTransit
      && packet.tools.some(t => t.name === 'guest')) {
      companyHere = archive.atScene(content, (row, from) =>
        sceneContact(row, from) === 'here' ? lastContact.get(from) : undefined);
    }
    const onSite = preview && !person && !departed && !details.leavingFrom;
    packet.messages = [{ role: 'user', content }];
    const initialChoice = preview && firstCall && !person && !arrived && !details.unresolved
      && !details.correction && !query && !sceneSearch && tools.length > 0;
    if (calendar && initialChoice) clockView = packet;
    const departing = preview && !person && details.leavingFrom && tools.some(t => t.name === 'arrive');
    const [edge, delivered] = sources;
    const view = looking ?? travel;
    const arrivedHere = view?.arrivalView && !edge.withActor && !edge.withActors
      && !edge.inTransit && delivered && landedBefore(edge, locationId, delivered.start);
    const direct = arrivedHere ? delivered : edge;
    const inView = reading && !whereabouts && !distant && (arrivedHere
      || view?.frontView && !branch.state.lwnStop?.inTransit)
      && direct.origin === 'input' && direct.author === 'player' && direct.locationId === locationId
      && !direct.public && !direct.remote && !direct.atOrigin
      && (circle ? direct.circle && direct.address.includes(viewer)
        : !direct.circle && sources.length === (arrivedHere ? 2 : 1)
          && direct.receivers.length === 1 && direct.receivers[0] === viewer);
    // The very first exchange can use the author's book. Only looking back
    // at a scene or answering an earlier speaker needs a prior turn.
    const local = inView && !direct.metAgain && !direct.reunionFrom;
    // Looking in on a conversation grants no new audience. A speaker who
    // heard the other person can still answer them without a player line.
    const watching = preview && whereabouts?.own && !whereabouts.leaving && !whereabouts.beforeGreeting && !sources.length
      && !arrived && !state.lwnStop?.inTransit && !guest?.meeting.reunionFrom;
    const staying = watching && ownHere && !fromStay && !departed && !settled && !request.passage?.event
      && branch.state.turn > (work.lifeStart ?? 0) && branch.state.locationId === locationId
      && (guest ? guest.prior : state.present.includes(viewer) && state.actors[viewer]?.locationId === locationId);
    const resident = staying && !whereabouts.recent;
    // A turn of one's own can reopen contact. Receiving that call cannot
    // itself start another chain of calls in the player's pauses.
    const canCall = staying && (whereabouts.recent ? whereabouts.recent !== 'call' : !request.passage);
    const placed = (resident || local && !arrivedHere && !direct.caughtUp && !guest?.meeting.reunionFrom
      && locationId === branch.state.locationId) && condition.handling?.placed;
    const examining = resident ? lookOnOwn(ports, branch, state, traces, stopActions, viewer, prior, placed)
      : atHome ? lookAround(ports, branch, atHome, tool, guest?.meeting)
      : inView && branch.state.turn > 0 && closeUp(ports, branch, signal, direct, view, tool, selectOnly, archive, inputText, viewer, placed, state.time);
    if (examining) inspections.push(examining);
    const inConversation = local && branch.state.turn > 0 && !circle && !arrivedHere && !guest?.meeting.reunionFrom;
    const reply = (watching && !whereabouts.recent && !request.passage || inConversation) && offerReply(ports, branch, packet, content, tool);
    if (reply) answering = reply;
    // Listening is not an alternative voice. A group with a single
    // speaker needs the same chance to answer as a direct addressee.
    const optionalVoice = circle && !onlySpeaker;
    const dueHere = initialChoice && state.time >= state.lwnHerePlans?.at;
    const fork = person ? travel?.review
      : !details.correction && !details.unresolved && tools.length
        && (present.length || companyHere?.hasGuest || details.arrivalOptions.length || state.lwnAway?.length || dueHere);
    // Waiting can break the thread of a conversation, not the resident's day.
    const speak = (page, optional, sightReport, ownLook, handlingFrom) => play(page, optional,
      { distant, reply, circle, sightReport, exchange, selection, ownExit: watching, ownLook, handlingFrom,
        callFrom: canCall && prior });
    const conversation = local && !arrivedHere && !request.passage && !journey?.started;
    const checkable = onSite && !arrived && !sources.length && !request.passage && !state.lwnStop?.inTransit
      && !details.correction && !details.unresolved && (initialChoice || query) && !request.finishCondition;
    const first = checkable ? condition.offer(packet) : onSite ? condition.resume(packet) : packet;
    const decide = page => play(departing ? offerPartingView(page, budget) : page,
      departing ? { departing: true } : optionalVoice || whereabouts,
      { firstConversation: initialChoice, firstDraft: initialChoice, companyHere, selection, canAct: checkable, shareAtStop,
        onSite: onSite && !fork, exchange: exchange ?? appointment?.exchange });
    // An unanswered follow-up is not a diary anchor. The actor can still
    // check their own handling on history already in this decision.
    const handlingOnly = !reading && afterDelivery && exchange.originalCount > 0 && condition.handling && prior;
    let part = reading || handlingOnly ? await performWithReading(ports, packet, speak, {
      memory, selection, guest, parting, optional: optionalVoice || whereabouts, inspection: examining, speakers, conversation, handlingOnly,
      // The same personal history is available before a greeting. The
      // reading gate excludes location checks that aren't the actor's day.
      handlingFrom: condition.handling && !distant && !departed && prior,
      laterEffort: !distant && !departed && prior && ((n, words) => condition.laterEffort(viewer, n, words, prior)),
    })
      : await decide(first);
    if (whereabouts?.later) request.consideredHere = viewer;
    if (first !== packet) {
      const choice = part.name === 'check_condition';
      const current = { ...first, tools: packet.tools };
      const checked = choice ? await condition.consult(current, part) : current;
      if (!checked) return { unconfirmed: true };
      Object.assign(packet, checked);
      content = packet.messages[0].content;
      if (choice) part = await decide(packet);
    }
    if (examining?.receipt) part.notes = { ...part.notes, ownLook: examining.receipt };
    if (part.address) {
      const guests = [guest, part.address.person].filter(Boolean);
      if (guests.length) {
        delete request.privateMeeting;
        request.guestCircle = new Map(guests.map(p => [p.meeting.id, p]));
      }
      return { text: part.args.performance, notes: { ...part.address.notes, ...part.notes } };
    }
    if (departing) part = await reconsiderRoad(part, packet, perform, uniqueExcerpt, budget);
    if (whereabouts?.footing) return confirmFooting(packet, part, whereabouts.unseenStep, budget, play);
    if (whereabouts) return part.name === 'away' ? { ...part, fromStay } : part;
    if (part.unusable || part.unconfirmed) return part;
    async function rewriteInPlace(instruction, group = false) {
      const stay = { ...packet, system: role + instruction,
        tools: group ? tools : packet.tools.filter(t => t.name === 'silence') };
      const original = packet.messages[0].content;
      if (JSON.parse(original).sceneNow) {
        const guided = stay.system + sceneGuide;
        if (fitsContent({ ...stay, system: guided }, original, budget)) stay.system = guided;
      }
      const replacement = group ? circleReply(await play(stay, true, { circle }))
        : await perform(stay, false, { correction: 'journey' });
      return confirmStay(stay, replacement, budget, perform, tool, uniqueExcerpt, sceneGuide);
    }
    if (journey && part.name === journey.step) {
      if (!part.args.performance.trim() || !part.args.performance.isWellFormed()) return { unusable: true };
      if (await journey.confirm()) return part;
      return rewriteInPlace('这次没有确认你们一起换了地方。只写你在当前地点的言行，不替对方选择。', true);
    }
    if (company && !part.name && !part.corrected) return await settleStep(packet, part.text, budget, play, tool) ?? part;
    if (preview && !person && arrived && state.lwnStop?.inTransit && !part.name) return part;
    if (preview && !part.name && !part.corrected && (fork || part.unreadableDraft)) {
      const draft = part.text;
      let edit = continuityEdit(packet, draft, budget, !person && stage.road ? stage.arrival.turnNumber : undefined,
        companyHere?.turnNumber);
      if (draft && !person && (!arrived || settled)) {
        edit = reviewScene(edit, stage, state, budget, tool, sceneContact, companyHere?.turnNumber);
        // Two shifts can post the same notice. The clock authorizes an offer,
        // never an observation or a decision on behalf of a bystander.
        if ((initialChoice || sceneSearch?.name === 'find_contacts') && crossedHere()) {
          edit = offerSharedChange(edit, budget, tool);
        }
      }
      part = await perform(edit, false, { firstConversation: initialChoice, reviewing: !person, companyHere, onSite, selection });
      if (part.unconfirmed) return part;
      // Making room for the draft may have dropped an earlier event.
      if (part.name === 'face_danger') part.frontView = edit;
      content = edit.messages[0].content;
      const exchangeTurn = draft && initialChoice ? companyHere?.turnNumber : undefined;
      const here = draft && dueHere;
      if (!person && (request.passage || exchangeTurn > 0 && exchangeTurn === branch.state.turn || here)
        && !part.name && part.text?.trim() && !part.corrected && !details.unresolved
        && !details.correction && !arrived && !settled && !state.lwnStop?.inTransit && !request.finishCondition) {
        part.quiet = { packet, content, exchangeTurn, here };
      }
      if (part.name === 'in_view') {
        const view = edit.tools.find(t => t.name === 'in_view');
        part = sharedChange(part, content, view.parameters.properties.observers.items.enum, true);
        if (part.unconfirmed) return part;
      } else if ((part.name === 'publish_here' || part.name === 'publish_seen') && !part.text.trim()) {
        if (part.name === 'publish_seen') {
          const page = sharedPerformance(draft, part.args);
          if (!page) return { unconfirmed: true };
          part.story = page.story;
          part.args.sight = page.sight;
        } else part.story = draft;
        part.playerContent = content;
        part.frontView = packet;
      }
    }
    const initialFront = firstCall && !person;
    firstCall = false;
    // An exact restatement changes nothing. Discard its prose before the
    // mixed-action gate so the ordinary in-place exchange can start afresh.
    if (initialChoice && part.name === 'at_stop' && part.text.trim()
      && restatedPlace(work, state, { ...part, playerContent: content })) part.text = '';
    const mixed = part.name && part.text.trim().length > 0;
    if (preview && part.name === 'handoff' && !work.nameOf(part.args.actorId)) return { unconfirmed: true };
    if (context.partialContacts && part.name) {
      const allowed = new Set(context.contacts.map(p => p.id));
      const { actorId, speakers = [], listeners = [], companions = [] } = part.args;
      if ((actorId && !allowed.has(actorId) && !reunion.has(actorId))
        || [...speakers, ...listeners].some(id => !allowed.has(id) && !guestAddress(id) && !reunion.invited(id))
        || companions.some(id => !allowed.has(id) && !guestAddress(id))) return { unconfirmed: true };
    }
    const delivery = preview && (part.name === 'address' || (part.name === 'guest'
      && part.args.toward === undefined && part.args.heard === undefined));
    const acceptsDraft = ports.mode.theatreDraft && !person && (initialFront
      ? part.name === 'handoff' || delivery : preview && mixed && !details.correction && directAddress(part, content));
    if (ports.mode.theatreContinue && initialFront && part.name) {
      // Before dispatch, a failed proposal can be abandoned without undoing any effects.
      const { actorId, excerpt } = part.args;
      if (excerpt !== undefined) requireLwn(excerpt.trim() && excerpt.isWellFormed(), 'LWN_EXCERPT');
      if ((mixed && !acceptsDraft) || (excerpt !== undefined && !uniqueExcerpt(sceneInput, excerpt))) {
        if (preview && !mixed && part.name === 'guest') {
          return { unconfirmed: true, visit: previousSetting({ ...part, playerContent: content, frontView: packet }) };
        }
        const solo = preview && mixed && !part.args.companions && !actorId && part.args.from === undefined
          && ['depart', 'arrive'].includes(part.name) && uniqueExcerpt(sceneInput, excerpt)
          && (part.name === 'depart' || !work.reservedSite(part.args.locationId)
            || details.arrivalOptions.some(p => p.locationId === part.args.locationId));
        if (preview && (solo || !mixed && ['depart', 'arrive', 'publish_here'].includes(part.name))) {
          const fresh = await reconsiderJourney(packet, stage, part, tool, perform, uniqueExcerpt, budget);
          if (fresh) {
            if (!fresh.name) unresolvedContact = true;
            return fresh;
          }
        }
        if (actorId !== undefined) requireLwn((present.includes(actorId) && state.actors[actorId]?.locationId === locationId)
          || (reunion && reunion.has(actorId)), 'LWN_TARGET');
        const conversation = preview && mixed && (part.name === 'depart' || part.name === 'arrive')
          && part.args.companions?.length && part.args.actorId === undefined && uniqueExcerpt(sceneInput, excerpt)
          && visiblePeople(content, part.args.companions);
        return { unconfirmed: true, ...(conversation && { conversation: { ids: part.args.companions, excerpt } }) };
      }
    }
    if (mixed) {
      // A later beat can also contain a draft and an unconfirmed proposal.
      // Preserve the already established point of view, not either payload.
      if (preview && !person && !acceptsDraft) return { unconfirmed: true };
      requireLwn(acceptsDraft, 'LWN_TOOL');
      // Only the original, independently verifiable delivery survives.
      part.text = '';
      part.discardedDraft = true;
    }
    if (part.name === 'remember') {
      // As with an aloud response, sharedScene checks the visible part
      // before accepting the note. An empty voice cannot erase another's.
      if (circle) return circleReply(part);
      const response = remembered(part.args, part.notes);
      if (preview && part.args.leftInView) {
        const result = await visibleResult(ports, signal, part.args, tool, selectOnly);
        if (result) response.notes.leftInView = result;
      }
      return response;
    }
    if (preview && !person && !part.delivery && !part.discardedDraft
      && (part.name === 'at_stop' || part.name === 'arrive' || part.name === 'publish_here')) {
      part.lookup = packet.tools.find(t => t.name === 'search_history');
    }
    if (preview && (part.name === 'guest' || part.delivery?.message.name === 'guest')) part.portraitView = packet;
    if (preview && !person && part.name === 'arrive') {
      part.frontView = packet;
      part.playerContent = content;
    }
    if (preview && (part.name === 'face_danger' || part.name === 'elapse' || part.name === 'handoff' || part.name === 'guest' || part.name === 'address' || part.name === 'expect')
      && !arrived && !part.discardedDraft) part.frontView ??= packet;
    // This view can substantiate a visible detail at the destination. It
    // cannot reopen the journey, bring anyone along or address a third party.
    if (preview && arrived && !person && !part.discardedDraft && !details.correction && !details.unresolved
      && (part.name === 'handoff' || part.name === 'guest' || part.name === 'address' || part.name === 'expect')) part.arrivalView = packet;
    if (part.name === 'arrive_together' && travel?.roadView) {
      const landing = await confirmLanding(travel.roadView, travel.excerpt, stage, budget, perform, tool, viewer, travel.identify);
      const trip = resumeTravel(landing);
      if (landing && !trip?.interrupted) return { ...part, landing, trip };
      return rewriteInPlace('双方尚未确认同到。只写你在' + (stage.road ? '途中' : '原处') + '此刻的言行，不换场。');
    }
    const landing = part.name === 'arrive_together';
    const playerView = travel?.limitedView || (!landing && travel?.frontView);
    if (playerView && (part.name === 'go_along' || landing)) {
      requireLwn(part.args.performance.trim() && part.args.performance.isWellFormed(), 'LWN_EMPTY');
      // Let the player side check its own step. The other person's draft
      // and the unshared remainder of the player's input never cross over.
      const { draft, ...original } = JSON.parse(playerView.messages[0].content);
      const who = guest ? { from: travel.from } : { actorId: viewer };
      const decision = JSON.stringify({ ...original, companion: { ...who, excerpt: travel.excerpt },
        ...(landing && { destination: travel.destination }) });
      const permit = landing ? tool('arrive', '玩家本次确已和此人一起到达 destination。', {})
        : tool('depart', '玩家本次明确已动身并与此人一同离开当下现场。', {});
      const confirmation = { ...playerView, tools: [permit],
        system: '只看玩家本次 inputText 和此前现场，判断玩家自己是否已和 companion 共同'
          + (landing ? '抵达 destination。还在途中不算。' : '出发。')
          + '谈及、邀请、打算、假设、明确留下或无法确定都直接写未确认，别替玩家选择。',
        messages: [{ role: 'user', content: decision }] };
      if (fitsContent(confirmation, decision, budget)
        && (await perform(confirmation, true)).name === permit.name) return part;
      return rewriteInPlace('双方尚未确认换场。只写你在 place 此刻的言行，不替对方行动。');
    }
    if (part.name === 'guest' || part.name === 'address' || part.name === 'expect' || part.name === 'at_stop' || part.name === 'depart' && part.args.companions
      || (!person && ports.mode.theatreRevisit && (part.args?.from !== undefined
        || part.name === 'arrive' && (arrived || part.args.performance !== undefined)))) part.playerContent = content;
    return part;
  }

  function firstView() {
    if (!arrived && !state.lwnStop?.inTransit && state.lwnPrevious?.turnNumber === branch.state.turn) {
      return continuity.arrivalScene(state.locationId);
    }
  }

  function previousSetting(part) {
    if (arrived || !part.frontView || part.name !== 'guest') return;
    const page = guestPage(JSON.parse(part.playerContent), part.args.from);
    return past.oldSite(part, page, { settingOnly: true });
  }

  // An undelivered question is not another invitation to play its addressee.
  // Leave their voice and the history of private exchanges out of this beat.
  async function pause(visit, { sceneryOnly = false, placeOnly = false, watching = false, attempt, lastView, clock, beforeWords } = {}) {
    const site = work.authoredSite?.(state.locationId);
    const view = { ...calendar?.now(false), writingGuide: work.project('player').writingGuide,
      place: site?.name ?? state.lwnPlace ?? '开场地点', placeDescription: site?.description,
      contacts: [], history: [] };
    // The same unreached destination or undelivered line would invite the
    // narrator to finish the transaction on behalf of the missing person.
    const ambient = !visit && (placeOnly || settled || watching);
    if (!ambient) view.inputText = sceneInput || (state.lwnStop?.inTransit && typeof arrived === 'string' ? arrived : '');
    const packet = { role: 'player', signal, maxTokens: budget.maxTokens, tools: [],
      system: '只写从玩家眼前自然发生的一小段动作、声音或景物。直接入戏，不解释处理过程，不复述规则或报告状态。'
        + 'inputText 和 history 是玩家的原话，不是事情办成的凭据。停在需要别人回应的地方，不代答，不断言对方知情、收下或归还物品。'
        + '联络只写拨号或准备，不写已经发出、接通、送达或有回复。不替人决定去留，不换场、不凭空添东西、不替玩家选下一步。'
        + (calendar ? 'clock 是眼下时刻。若有 elapsedMinutes，这段时间已经过去，不再跳过一次。place 是此刻的现场。路上只写沿途，不越过门槛。' : '') };
    if (ambient) {
      if (beforeWords && !arrived && !stage.road && !request.passage && !sources.length && sceneInput === inputText) {
        const content = JSON.stringify({ ...view, beforeWords });
        const system = '镜头留在 place。beforeWords 是玩家本轮联络原话之前的原文，不是送达凭据。'
          + '只接住其中玩家明确已经做出的准备动作，停在眼下还看不出是否送达的地方。没有明确动作就只写眼前一个细节。'
          + '不复述私想、猜测、打算或对白，不添动作、渠道、设备或提示。不要写已经发出、接通、送达、故障、被拒、对方知情或回复。'
          + '不替任何人决定下一步，不换场、不跳时、不解释处理过程。';
        const next = { ...packet, system, messages: [{ role: 'user', content }] };
        if (fitsContent(next, content, budget)) {
          unresolvedContact = true;
          return perform(next, false);
        }
      }
      if (!settled && stage.road) view.journeyOrigin = stage.routeProof.edge.place;
      // Reaching back to the person left behind and trying to make contact
      // up ahead are different attempts. Neither establishes a meeting.
      if (attempt && (lastView || view.journeyOrigin) && uniqueExcerpt(sceneInput, attempt)) {
        const content = JSON.stringify({ ...view, attempt, lastView });
        const system = lastView
          ? '你还在途中。lastView 是刚才沿路亲眼看见的现场。接着它写 attempt 这次尝试眼前的动作、距离或声音。'
            + '还不能确认已经抵达或见面。停在这里，不换方向或地点，不代答，不复述旧事，不写成有人听见、收下或答应了。'
          : '你已从 journeyOrigin 动身，还在途中。attempt 是你此刻想对临别那个人做的事，尚未和他碰上。'
            + '从眼前的动作、距离或声音接住这次尝试，停在没能接触到对方的地方。不要回放对白、写对方的去向或反应、确认送达或交付、替玩家返回或抵达。';
        const next = { ...packet, system, messages: [{ role: 'user', content }] };
        if (fitsContent(next, content, budget)) {
          unresolvedContact = true;
          return perform(next, false);
        }
      }
      packet.system = watching
        ? '只写 place 此时眼前自然可见的一幕，可以是景物，也可以是陌生人正在做的事。不必有人出现。不替熟人出场或应答，不写玩家心思、决定或去向，不推进时间。'
        : '镜头停在眼下的 place，只写此处自然可见、可听的一个细节。途中只写沿途，不进门。'
          + '不写人物的动作、对话或心理，不替玩家做事，不跨时间地点，不解释处理过程。';
      const content = JSON.stringify(view);
      requireLwn(fitsContent(packet, content, budget), 'LWN_BUDGET');
      packet.messages = [{ role: 'user', content }];
      if (watching) traces.groundHere(packet, state.locationId);
      else if (!sceneryOnly) unresolvedContact = true;
      return perform(packet, false);
    }
    let content = JSON.stringify(view);
    // A missed addressee does not erase where the player was headed.
    const road = !visit && !arrived && !settled && state.lwnStop?.inTransit && stage.routeProof;
    if (road) {
      const route = JSON.stringify({ ...view, journeyOrigin: road.edge.place, departure: stage.road });
      if (fitsContent(packet, route, budget)) {
        content = route;
        view.journeyOrigin = road.edge.place;
        view.departure = stage.road;
      }
    }
    const activity = continuity.ownActivity(state.locationId, road?.stop?.arrival);
    function fit(history) {
      const next = JSON.stringify({ ...view, history });
      if (!fitsContent(packet, next, budget)) return false;
      content = next;
      return true;
    }
    if (activity.length && !fit(activity)) makeRoom(activity, undefined, fit);
    if (!activity.length) {
      const arrival = firstView();
      if (arrival) {
        const recent = JSON.stringify({ ...view, arrival });
        const system = packet.system + 'arrival 是刚才独自到达时所见，接续眼下的环境，不重演、不推断谁听见。';
        if (fitsContent({ ...packet, system }, recent, budget)) {
          content = recent;
          packet.system = system;
        }
      }
    }
    packet.messages = [{ role: 'user', content }];
    if (clock) {
      const offer = reviewClock(packet, clock, budget, tool);
      if (offer) {
        const reply = await perform(offer, { references: [] });
        if (reply.name === 'elapse' && calendar.plan(reply.args)) return { ...reply, frontView: clockView };
        if (!reply.name && reply.text) {
          unresolvedContact = true;
          return reply;
        }
      }
    }
    if (visit) {
      const base = visit.movement ? { place: view.place, writingGuide: view.writingGuide, clock: view.clock } : JSON.parse(content);
      const enriched = JSON.stringify({ ...base, ...visit.details });
      const choice = { ...packet, tools: visit.tools, messages: [{ role: 'user', content: enriched }],
        system: visit.instruction + (visit.movement
          ? '若只写正文，写此刻自己的行动和身边的声音、景象，停在需要别人的地方，不擅自换场、不替人说话或泄露门后情形。自然入戏，不报告判断或解释规则。'
          : packet.system) };
      if (fitsContent(choice, enriched, budget)) {
        const reply = await perform(choice, visit.reviewAppointment ? { reviewAppointment: true } : true, { exchange: visit.exchange });
        if (reply.appointmentView) {
          const review = { ...choice, messages: reply.appointmentView,
            system: '玩家没有传话。只核 earlier 中双方是否确实约好在 place 见面，时机是否合适。两者都确认才单独用 expect，否则只答未确认。不要续写，不判断本人是否到了。',
            tools: [tool('expect', '只请原来这位本人决定是否露面。', {})] };
          if (fitsContent(review, review.messages[0].content, budget)) {
            request.verifyReturn();
            const decision = await selectOnly(review, [], visit.exchange);
            request.verifyReturn();
            if (decision?.name === 'expect') return visit.arrival(decision);
          }
        }
        const stop = visit.arrival(reply);
        if (stop) return stop;
        if (!reply.name && reply.text) {
          unresolvedContact = true;
          return reply;
        }
      }
    }
    if (!sceneryOnly) unresolvedContact = true;
    requireLwn(fitsContent(packet, content, budget), 'LWN_BUDGET');
    return perform(packet, false);
  }

  function soloQuestion(part) {
    return stopInOwnWords(work, stage, part, [], tool, uniqueExcerpt, roadsideScene(ports, branch, stage, part));
  }

  async function player({ missed, correction, atAppointment } = {}) {
    if (preview && missed && (missed !== 'arrival' || !arrived)) return pause();
    const landed = ports.mode.theatreLanding && arrived !== undefined;
    // A closing bracket or sentence terminator alone isn't a second action.
    // Preserve the exact suffix for the next perspective and its offsets.
    const finishHere = !sceneInput.trim() || (preview && landed && !settled
      && /^[\s\p{Sentence_Terminal}\p{Pe}\p{Pf}]+$/u.test(sceneInput));
    const departing = preview && landed && state.lwnStop?.inTransit && !settled && finishHere
      && (!missed || missed === 'arrival');
    const contacts = (departing ? branch.state : state).present.map(id => ({ id, name: work.nameOf(id) }));
    const tools = [];
    const arrivalOptions = [];
    const allowGuest = ports.mode.theatreGuest && !correction;
    let system = preview && allowGuest ? lead + choice
      : ports.mode.theatreReturn && allowGuest ? direct
      : front + (allowGuest ? '陌生人初遇直接写。需要本人接话时只选一人：contacts 里的人用 handoff，此前即兴出场的人用 guest' : handoff) + personal;
    if (missed) system = (missed === 'arrival' ? '目的地未确认，留在眼前现场。'
      : missed === 'guest' || missed === 'reunion' ? '未能确认这次交接，不能由此断言对方在场或不在场。' : '刚才要找的人不在接触范围，原话未送达。')
      + '只从玩家眼前续写自然正文，不替对方回答或断言对方沉默，不改投，不替玩家决定。'
      + (preview ? '直接写正在发生的事，不说明写作过程。' : '');
    else if (preview && landed && state.lwnStop?.inTransit) {
      arrivalOptions.push(...stage.options);
      system = front + choice + '玩家已独自动身，departure 是出发原话。以 place' + (calendar ? ' 和 clock' : '') + ' 为准。'
        + '未到、受阻或还需玩家选择，正文只写沿途。可以遇见人、听见远处动静、猜测来由，不凭声音、旧闻或去向断定目的地有了什么变化。不能让别人听到来路。'
        + '确已走到并落脚才用 arrive，按抵达时的现场接写。';
      tools.push(tool('arrive', '到达 arrivalOptions 里的地方（含简称），只填其中的 locationId，不写 performance。回到旧地方，from 填实际停留过的楼号，locationId 照填该楼 place，不写 performance。新去处用 departure 中明确的目的地原名。'
        + (finishHere ? '若走到一个新地方停下来、遇见人或开始办事，可直接用 performance 写完整现场，locationId 也可摘这段里实际落脚处的原名。不要另写正文。'
          : '其后的话留给抵达后的现场。'),
      { locationId: string, from: string, ...(finishHere && { performance: string }) }, ['locationId']));
    } else if (landed && finishHere) {
      system = front + choice + '玩家已独自抵达 place，接着写眼前现场。beforeArrival 是来路，不是当地人见闻。';
      if (revisitTurn) system += '你只写回到旧处第一眼所见。上次见过的人不一定仍在场，不替他们打招呼、兑现约定或答复。';
      if (reunion && state.lwnAway?.length) system += 'apart 里的人曾与玩家分开，不替他们写到场。';
    } else {
      const offerTravel = stage && !arrived && !correction;
      const revisit = offerTravel && ports.mode.theatreRevisit;
      if (revisit && preview) system += '接住玩家正在做的事。敲门、进店、找人，先让门那边的世界有回应，别总改成同行者出主意；安静等待也可以。让人物按各自的生活接戏。'
        + 'guestReply 是本人接过的楼，firstExchange 相同就是同一位。找本人优先用 handoff，选他最近署名的 guest:楼号，不要按最新旁白另找一个人。初遇才引出场原页。unconfirmed 没有交给本人，不算见面、送达或拒绝，不引用它找人。'
        + '赴约先用 arrive 落在真正到达的地方，不一定是上次交谈处。回旧处填原地点和 from 楼，给人说的话另留。隔地联络旧相识用 guest 引他接话的一页、via 说明渠道，不代表见面。'
        + '确已到新地方先用 arrive。同行用 companions，请本人听这句、回答并决定跟不跟。单人、同听、同行都可选 contacts 的 id 或 guest:本人接话楼，选同一人只用一处。只说话或指方向用 handoff。玩家自己也已选择同行才带 toward。重访即兴地点用已见旧楼的 place 与 from。';
      else if (revisit) system += ports.mode.theatreReturn
        ? '同行动身用 handoff 带 toward，独自抵达用 arrive。重访即兴地点照填已见旧楼的 place，from 填楼号字符串；同名勿猜，可查旧事。'
        : '重访即兴地点用 history 或 recalledHistory 里带 place 的旧楼：from 填楼号字符串，地名照填 place。同名未必同地，缺依据时可用旧事翻查。';
      const apart = reunion && !correction && (state.lwnAway?.length || stage.waiting.length);
      if (preview && !correction) {
        if (contacts.length || stage.waiting.length) tools.push(addressTool(tool, true));
        if (offerTravel && !state.lwnStop?.inTransit) {
          system += '已经离开现场、还没抵达用 depart，哪怕边走边商量下一站。只谈去处、邀请或打算不移动。';
          tools.push(tool('depart', '已经动身，还在路上。单独走不填人，结伴走用 companions，包括边走边聊。只从 inputText 逐字摘动身原句，不要在 excerpt 写故事。同行时只摘共同感知的言行。',
            { excerpt: string, actorId: string, companions }, ['excerpt']));
        }
      }
      if (apart) system += 'apart 是曾经分开的人，不代表在场。遇到重逢线索，仍用 handoff 找原人确认，别用 guest 另造一个他。只提到他、同名或将来有约不算见面。'
        + (offerTravel ? '人在路上就写路上，已抵达新地点先用 arrive，别在旧地直接写重逢。' : '');
      if (apart && stage.destination) system += 'approaching 曾与你同路，还没确认进场。你正和他说话时用 handoff 请本人确认是否已到，别替他进来或回答。';
      else if (apart && stage.waiting.length) system += 'apart 中 invited 是刚才也曾受邀同行、暂时不知有没有跟上的人。'
        + '玩家正和他搭话、递东西或等他反应时，用 handoff 让他自己接上；明确说给一圈人时也可在 address 里指他。不要在正文里替他跟上、答话或递东西。';
      const instruction = preview ? '熟人自己决定和回答。actorId 选 contacts 的 id，或 guest:楼号（那一楼亲自接话的人，不是被提到的人）；分开后请本人确认重逢，不带 toward。'
        : apart ? '眼前选 contacts，重逢请 apart 本人确认，不带 toward。' : '请一人直接接戏。actorId 用 contacts 的 id，';
      tools.push(tool('handoff', instruction + 'excerpt 在 inputText 中必须唯一。'
        + (offerTravel ? '正往别处走时可填 toward，让本人决定是否一同抵达。用 arrivalOptions 中 together 的 locationId，或 excerpt 内即兴地点的原名。邀请不算动身。' : '')
        + (preview && offerTravel ? '仅约定、问路、说起以后要去哪里或只让对方先走，不填 toward。' : ''),
      { actorId: string, excerpt: string, ...(offerTravel && { toward: string }), ...(revisit && { from: string }) }, ['actorId', 'excerpt']));
      if (allowGuest) tools.push(guestTool(tool, preview && offerTravel, preview && offerTravel && state.turn > 0, preview));
      if (preview && allowGuest && landed) system += '刚进门叫人，若还没有见到对方，可以先自然写出初遇的现场。别猜楼号，也不把指路的旧人当成眼前的人。';
      if (settled) system += '脚下已经是 place。接住完整 inputText，只交给实际在场的人各自能感知的原话。lastPerformanceBy 是上一页亲自接话且也已到场的人，用 handoff 交给他。没在场的同伴不替他发言。';
      else if (arrived) system += landed
        ? '已独自抵达 place。beforeArrival 是来路，只从 inputText 摘取当地人能感知的言行。'
        : '玩家已经独自抵达 place。只交出 arrived 之后在此处可感知的原话或动作。';
      if (correction) {
        system += '刚才的 handoff 未送达。只能给 correction.actorId 重选一次，或直接续写眼前正文。'
          + (correction.repeated ? '原摘录重复，请用包含它一次的相邻原文定位，只会交出原摘录。'
            : '原摘录在输入里找不到，请逐字摘录本人能感知的原文，不扩大到私想。');
      } else if (offerTravel) {
        arrivalOptions.push(...stage.options);
        const arrivalRule = preview
          ? '本次已经抵达才用；门外、窗下、隔门打招呼不算进屋。别把抵达后的问话当成仍在途中。结伴到达用 companions，请同行者确认。excerpt 逐字摘 inputText 的抵达动作，不写故事。同行只摘共同所见，独行不填人。'
          : ports.mode.theatreContinue
          ? '仅当 inputText 明确已独自抵达才换场。告别、打算去、在路上都不算。excerpt 只逐字摘录其中唯一的抵达动作，不含后话或续文。'
          : '已经独自抵达才换场，不携带他人。excerpt 唯一引用抵达动作，不含后话。';
        if (stage.road && preview) system += '这里是途中。玩家自己已经拐进别处坐下、办事或安顿，用 arrive 落在实际停留处，不必走到原计划的终点，也不必带上之前的同行人。若一起到请他们自己确认。只是路过、说起或想去不算到。';
        tools.push(tool('arrive', arrivalRule + 'locationId 用 arrivalOptions 的编号或摘录中即兴地点的原名。'
          + (stage.road ? '已到站但没重复地名，也可用 departure 中或这趟路大家共同听见的地名。出发本身不是到站。' : '')
          + (revisit ? '用 from 重访时，摘录可不含地名。' : ''),
        { locationId: string, excerpt: string, ...(revisit && { from: string }), ...(preview && { companions }) }, ['locationId', 'excerpt']));
      } else if (!arrived && routes?.size) {
        for (const [locationId, { name }] of routes) arrivalOptions.push({ locationId, name });
        tools.push(tool('arrive', '玩家已经独自抵达时先换场。选 arrivalOptions 的地点，excerpt 唯一引用抵达动作，不含后话。邀请、跟上、朝某处走都不等于已经抵达。',
          { locationId: string, excerpt: string }));
      }
      if (calendar && !correction && !arrived) {
        if (!request.passage) {
          system += 'local 若有，是当地处境和可能性，不是已发生的事或人物已知的材料。' + timeSinceReading(stage.firstLeg);
          tools.push(passageTool(tool));
          if (canReturn(work, state)) tools.push(dangerTool(tool));
        }
      }
      if (request.passage) system += 'clock 是此刻，elapsedMinutes 是本次已经过去的分钟数，只接这段时间结束时的结果。place 是已确认的现场，不再睡一觉、重复赶路、替别人办事或另跨时间。';
      system += '直接交正文或只用一个原生工具，不混用。';
    }
    if (departing) {
      system += '先看动身前或动身时，原处的人实际看见、听见了什么。contacts 和本人署名是原处的人，不代表同行。'
        + '若有当面交接、拿走或放下东西、告别或约定，先用 address 把这一刻交给亲历者。只看见无需回复的人放 listeners，speakers 可空。'
        + '只摘 departure 前或其中的一段连续原话，不传心思、路程和后话。没人需要交接才直接写沿途正文。不替留下的人接话或决定。';
      tools.push(addressTool(tool));
    }
    const onRoad = preview && state.lwnStop?.inTransit;
    const details = { contacts, arrivalOptions, ...(landed && !settled && !departing && { beforeArrival: inputText.slice(0, sources[0].start) }),
      ...(stage?.firstLeg && !request.passage && !arrived && { measuredBeforeDeparture: true }),
      ...(!settled && (onRoad ? { departure: arrived ?? stage.road, journeyOrigin: stage.routeProof?.edge.place } : { arrived })),
      ...(departing && { leavingFrom: sources[0].place }), inputText: departing ? inputText.slice(0, sources[0].end) : sceneInput, correction };
    const appointment = landed && finishHere && !revisitTurn && !tools.length && atAppointment?.();
    let part = await write('player', system, tools, details, { appointment });
    if (appointment && part.name === 'expect') {
      const visitor = await appointment.look(part.args.ownStep);
      return visitor ? { name: 'appearance', ...visitor } : pause();
    }
    if (appointment && !part.name) unresolvedContact = true;
    if (part.name === 'find_contacts' || part.name === 'find_place') {
      const query = part.args.query.trim();
      part = query ? await write('player', system, tools, details, { sceneSearch: { name: part.name, query } }) : { unconfirmed: true };
    }
    if (part.name === 'search_history') part = await write('player', system, tools, details, { query: part.args.query });
    if (departing && part.name === 'address') return { ...part, atOrigin: true };
    if (departing && part.unconfirmed) return alongTheRoad();
    if (preview && part.args?.excerpt !== undefined && !uniqueExcerpt(sceneInput, part.args.excerpt) && !correction) {
      part = { unconfirmed: true, visit: previousSetting(part) };
    }
    if (part.unconfirmed) {
      if (part.conversation) {
        const { ids, excerpt, allows, personalPage } = part.conversation;
        const speak = personalPage ? [tool('guest', '只向原来那一页本人递交他能感知的原话。',
          { from: { ...string, enum: ids.map(id => id.slice('guest:'.length)) }, excerpt: string })]
          : [tool('handoff', '当面交给 contacts 里的一人。excerpt 唯一摘自 inputText，不带旁人私话。',
          { actorId: string, excerpt: string }), addressTool(tool)];
        const reply = await write('player', '还在 place。只接眼前这一拍，不移动、不预写去向。'
          + (personalPage ? '若是向一位旧相识说话，选 guest 指向那位本人当初接话的楼。'
            : '玩家在向身边的人说话、招呼、递东西，直接交当事人，单人用 handoff、多人同听用 address。')
          + '不要替任何人回应。只是自己的动作就仅写动作本身，留在当下。', speak,
        { ...details, inputText: excerpt, contacts: contacts.filter(c => ids.includes(c.id)), arrivalOptions: [], unresolved: true });
        if (!reply.name && !reply.unconfirmed) {
          unresolvedContact = true;
          return reply;
        }
        if (reply.name && uniqueExcerpt(sceneInput, reply.args.excerpt) && excerpt.includes(reply.args.excerpt)) {
          const group = reply.name === 'handoff' ? [reply.args.actorId] : reply.name === 'guest' ? ['guest:' + reply.args.from]
            : [...reply.args.speakers, ...(reply.args.listeners ?? [])];
          if (group.every(id => ids.includes(id)) && (!allows || allows(reply))) {
            delete reply.frontView;
            return reply;
          }
        }
      }
      if (onRoad && part.unresolvedArrivalTime) return pause(undefined, { placeOnly: true });
      if (preview) return pause(part.crossing ? soloQuestion(part.crossing) : part.visit);
      const stay = onRoad ? '已经离开原处，仍在途中。只写路上，不写到站或谁收到了话，不替玩家改选去处。'
        : arrived ? '已在 place，后续交接未成立。仅续写眼前，不写他人知情。' : '仍在原地，尚未交接。只接住 inputText 写眼前正文，不写抵达、成交或他人已知情。';
      return write('player', front + stay,
        [], { ...details, arrivalOptions: [] });
    }
    return part;
  }

  // The front selects within the current scene. Receipts and actor views
  // always point into the player's unmodified submission, including on retry.
  function absolute(segment) {
    const offset = inputText.length - sceneInput.length;
    return { ...segment, start: segment.start + offset, end: segment.end + offset };
  }
  function original(excerpt) {
    requireLwn(excerpt.trim() && excerpt.isWellFormed(), 'LWN_EXCERPT');
    return { ...absolute(extract(sceneInput, { excerpt, kind: 'action' }, [])), public: false, locationId: state.locationId };
  }
  function complete(author, text, notes) {
    sources.push({ origin: 'story', author, start: 0, end: text.length, kind: 'performance',
      public: false, receivers: author === 'player' ? [] : [author], locationId: state.locationId,
      ...(unresolvedContact && author === 'player' && { unresolvedContact: true }), ...notes });
    if (notes?.inReplyTo && notes.address) return answerSpeaker(work, request, sources, text, write, tool);
    if (request.whileAway) {
      requireLwn((unresolvedContact || notes?.whileWaiting) && author === 'player' && !sources.some(s => s.receivers.length), 'LWN_STALE_SOURCE');
      sources.push(request.whileAway);
    }
    return { text, sources, status: 'completed' };
  }

  function receiveMessage({ id, text, remote, locationId }) {
    return complete(id, messageNotice + text, { start: messageNotice.length, locationId, remote });
  }

  // The player's finished action stays on the page, not in somebody
  // else's inbox. No selection or words from this turn go to that person.
  function contactOnPage(page, packet, content) {
    const from = String(page.turnNumber);
    if (guestReferences(page).includes(from)) {
      const site = lastGuestContact(ports, branch, page, undefined, from)?.site;
      const person = site && familiarAt(ports, branch, content, from, site);
      if (person) return { id: person.meeting.id, person };
    } else return { id: past.speaker(packet, page.turnNumber) };
  }

  function quietBeat(part) {
    return part.quiet && !sources.length && !unresolvedContact && !request.privateMeeting && !request.guestCircle;
  }

  async function inAPause(quiet) {
    const { passage } = request;
    if (request.nextCheck || request.whileAway || guest
      || passage && (passage.event || localTime(work.calendar, passage.from).day !== localTime(work.calendar, passage.to).day)) return;
    // checkedAt may have been cleared to keep an unread appointment alive.
    if (calendar && dueCall(work.calendar, branch.state, passage?.to ?? branch.state.time)) return;
    async function ask(speaker) {
      const { id, reason } = speaker;
      const later = reason === 'later' ? speaker : undefined;
      const choice = await ownScene(id, guest, work, write, tool, { recent: reason, later });
      if (!choice?.text) return;
      if (choice.notes?.inReplyTo) return { id, text: choice.text, sighting: choice.notes };
      if (guest) request.privateMeeting = guest.meeting;
      return { id, text: choice.text, sighting: { onOwn: true, ...choice.notes } };
    }
    if (quiet.here) {
      let deferred = false;
      for (const later of interval.dueHere(quiet)) {
        guest = later.person;
        const reply = await ask(later);
        // Only a failed fit before dispatch leaves this opportunity unused.
        if (!later.didNotFit) return reply;
        verify();
        guest = undefined;
        deferred = true;
      }
      if (deferred) return;
    }
    const recent = passage ? interval.recentSpeaker(quiet, earlierScene) : quiet.speaker;
    const called = !recent?.reason && justCalled(ports, branch, quiet);
    const speaker = called || recent;
    if (!speaker?.reason) return;
    const { id, from, turnNumber } = speaker;
    if (called) {
      answering = called;
      guest = speaker.person;
    } else if (!work.nameOf(id)) {
      const person = familiarAt(ports, branch, quiet.content, from, state.locationId);
      if (person?.meeting.id !== id || person.departure || person.prior !== turnNumber) return;
      guest = person;
    }
    return ask(speaker);
  }

  async function meanwhile(part) {
    const caller = request.passage && await lifeBetweenCalls(ports, branch, request, part,
      { identify: contactOnPage, write, tool, selectOnly });
    const reply = caller || await inAPause(part.quiet);
    if (!reply) return complete('player', part.text, request.whileAway && { whileWaiting: true });
    const notice = reply.remote ? messageNotice : '';
    const before = part.text + performanceGap(part.text, notice + reply.text) + notice;
    sources.push({ origin: 'story', author: 'player', start: 0, end: part.text.length, kind: 'performance',
      public: false, receivers: [], locationId: state.locationId, beforeContact: true });
    const notes = reply.remote ? { remote: reply.remote, locationId: reply.locationId } : reply.sighting;
    const scene = complete(reply.id, before + reply.text, { ...notes, start: before.length });
    if (!guest && notes?.transition === 'leave') contact.markDeparture(sources[1], 1);
    return scene;
  }

  async function farewell(part) {
    const { excerpt } = part.args;
    const before = branch.state;
    const quote = uniqueExcerpt(inputText, excerpt) && extract(inputText, { excerpt, kind: 'action' }, []);
    if (quote && farewellSpan(sources[0], quote)) {
      const group = gatherCircle(part, from => resolveGuest(ports, branch, before.locationId,
        part.playerContent, { from, excerpt }, 0));
      if (group && ![...group.guests.values()].some(p => p.departure)) {
        if (group.guests.size) request.guestCircle = group.guests;
        const input = { ...quote, public: false, locationId: before.locationId, atOrigin: true };
        const scene = await sharedScene(ports, request, sources, input, { ...group, origin: before }, write, tool);
        const road = part.args.performance;
        if (scene && !group.speakers.length && !part.discardedDraft && road?.trim() && road.isWellFormed()
          && !inputText.includes(road.trim())) return complete('player', road);
        if (scene) return scene;
        delete request.guestCircle;
      }
    }
    return complete('player', (await alongTheRoad()).text);
  }

  // No message landed at the origin. The walk is an independent scene,
  // not an unresolved exchange with the people we might meet on the road.
  async function alongTheRoad() {
    const step = sources[0];
    const content = JSON.stringify({ ...calendar?.now(false), writingGuide: work.project('player').writingGuide,
      place: state.lwnPlace, journeyOrigin: step.place, inputText: arrived, contacts: [], history: [] });
    const packet = { role: 'player', signal, maxTokens: budget.maxTokens, tools: [], messages: [{ role: 'user', content }],
      system: '你已经独自动身。inputText 是这次动身的原话。只写离开 journeyOrigin 以后，玩家此刻在路上看到、听到的事。'
        + '可有路人在做自己的事，也可以安静。不要倒回原处、代人答话、写谁听到了什么、替玩家办事或写成已经到站。' };
    requireLwn(fitsContent(packet, content, budget), 'LWN_BUDGET');
    return perform(packet, false);
  }

  function offerJourney(id, excerpt, here, from, tools) {
    const { toward } = part.args;
    let front = here && part.frontView;
    if (front && request.beforeDeparture) {
      // The player's own confirmation and the companion's response must
      // start at the same instant. Do not reuse an earlier draft or clock.
      const { draft, sceneNow, ...view } = JSON.parse(front.messages[0].content);
      const content = JSON.stringify({ ...view, ...calendar.now(false) });
      front = { ...front, messages: [{ role: 'user', content }] };
    }
    const limited = preview && toward && inputText.trim() !== excerpt.trim();
    const target = (!limited || front) && stage && stage.select(toward, excerpt, true, from, part.playerContent, [id]);
    const frontView = front && !target && !state.lwnStop?.inTransit && front;
    const leaving = preview && !state.lwnStop?.inTransit && (part.name === 'depart' || target || frontView);
    const identify = preview && front && !target && toward && from === undefined
      && newStopInAction(work, stage, toward, excerpt, front.messages[0].content, [id], uniqueExcerpt);
    const roadView = front && (identify || !toward && from === undefined && sharedRoad(state, stage, id)) && front;
    if (leaving) tools.push(tool('go_along', '你和玩家确已同行离开原现场，仍在途中。performance 写到这里，不替留守者确认见闻。', { performance: string }));
    const trip = travelTime(target);
    const landing = !!target && !trip?.interrupted || !!roadView;
    if (landing) {
      const description = target ? '只有你和玩家已经一起抵达 toward，才用 performance 交完整正文。拒绝、在途、独自先到或等候都不算。'
        : (identify ? '只看 current。' : '你们在同一段路上。') + '若 current 明确两人此刻一起到了某处，用此工具写刚到此处的完整回应。路上聊天、谈论去处、单独先到都不算。';
      tools.push(tool('arrive_together', description, { performance: string }));
    }
    const review = !!target || !!identify || part.name === 'depart' || (frontView && (from !== undefined || toward !== undefined));
    const direction = target ? { toward: target.destination, ...(trip?.arrival && { ifArrived: trip.arrival }) } : {};
    const steps = preview && ownStep(leaving, landing, target, trip);
    return { target, direction, trip, steps, travel: { frontView, arrivalView: here && part.arrivalView,
      limitedView: limited && target && front, destination: target?.destination,
      roadView, identify, review, excerpt, from: part.args.from } };
  }

  function accompany(actorId, input, target, reply, trip) {
    const { performance } = reply.args;
    requireLwn(performance.trim() && performance.isWellFormed(), 'LWN_EMPTY');
    if (reply.name === 'arrive_together') {
      const route = reply.landing ? reply.trip : trip;
      if (route) {
        requireLwn(!route.interrupted, 'LWN_MOVEMENT');
        request.passage = route.complete();
      }
    }
    sources[0] = reply.name === 'go_along' ? stage.depart(input, actorId) : stage.arrive(input, target, actorId);
    sources.push({ origin: 'story', author: actorId, start: 0, end: performance.length, kind: 'performance',
      public: false, receivers: [actorId], transition: 'accompany', locationId: input.locationId, destinationId: sources[0].destinationId });
    return { text: performance, sources, status: 'completed' };
  }

  function localGuest(packet, args, after, selected, entry) {
    return resolveGuest(ports, branch, state.locationId, packet, args, after, { selected, landing: settled?.edge, entry });
  }

  // A person may have stopped to lock the door. Only a real, still-current
  // invitation can ask them whether they caught up. No new words yet.
  function recipient(content, args, after) {
    const here = localGuest(content, args, after);
    if (here || !preview || arrived || !stage.waitingAt || args.heard !== undefined || args.portrayal !== undefined
      || args.toward !== undefined || args.via !== undefined) return here;
    const person = resolveGuest(ports, branch, stage.waitingAt, content, args, after);
    if (!person || person.departure || !stage.invitation(person.meeting.id) || !reunion.invited(person.meeting.id)) return;
    return { ...person, pending: true };
  }

  // Being back in sight is enough to examine what is offered now. Return
  // only the original view to the inspection, never a second journey.
  function meetingView({ frontView, arrivalView, args }) {
    return { frontView, arrivalView, excerpt: args.excerpt, from: args.from };
  }

  async function meetingElsewhere(part, cited, voice, priorSite) {
    const viewpoint = arrived ? part.arrivalView : part.frontView;
    if (!viewpoint || part.discardedDraft
      || part.args.heard !== undefined || part.args.portrayal !== undefined || part.args.toward !== undefined) return;
    const landing = arrived ? sources[0] : undefined;
    if (arrived && (sources.length !== 1 || !independentLanding(landing) || part.args.via !== undefined)) return;
    // Before any arrival only the walk itself can be considered.
    if (priorSite && !state.lwnPrevious) return pause(priorSite);
    const visit = priorSite ?? (!landing && cited.guestReply && part.args.via === undefined
      ? revisitBeforeGreeting(ports, stage, part, cited, tool) : undefined);
    let person, id;
    const ref = part.name === 'expect' ? part.args.person.slice('guest:'.length) : part.args.from;
    if (cited.guestReply || voice?.local || cited.voices?.includes(ref)) {
      if (state.lwnPrevious || part.args.via) {
        const speaker = voice?.actorId;
        const from = lastGuestContact(ports, branch, cited, speaker, ref)?.site;
        if (from && (from !== state.locationId || part.args.via)) {
          person = part.name === 'expect' ? familiarAt(ports, branch, part.playerContent, ref, from)
            : resolveGuest(ports, branch, from, part.playerContent, part.args, 0, { speaker });
          if (person?.prior) id = person.meeting.id;
        }
      }
    } else id = voice?.actorId ?? past.speaker(viewpoint, cited.turnNumber);
    if (landing && (!id || state.present.includes(id))) return;
    const answer = await visitAtStop(ports, branch, request, part, id, person, visit, { selectOnly, tool, write, pause, landing });
    // A question directed across a gap is not material for a second
    // narrator to impersonate the person who never received it.
    if (answer?.name === 'unreceived') return pause(undefined, { placeOnly: true, beforeWords: answer.beforeWords });
    if (!answer && (id || visit)) return pause(undefined, { placeOnly: true });
    if (answer?.name === 'waiting') return { text: answer.text };
    if (answer?.name === 'distance' || answer?.name === 'appearance' || answer?.name === 'message') {
      if (person) request.privateMeeting = person.meeting;
      return answer;
    }
    if (answer?.name === 'go_along') {
      const caughtUp = stage.catchUp([id], person && new Map([[id, person]]), answer.agreement);
      if (person) {
        person.input.locationId = state.locationId;
        person.input.caughtUp = caughtUp;
        guest = person;
        return { name: 'guest', args: part.args };
      }
      return { name: 'handoff', args: { actorId: id, excerpt: part.args.excerpt }, caughtUp };
    }
    if (answer?.name !== 'at_stop') return answer;
    const looking = meetingView(part);
    if (person) {
      guest = person;
      return { name: 'guest', args: part.args, looking };
    }
    return { name: 'handoff', args: { actorId: id, excerpt: part.args.excerpt }, sighting: answer.sighting, looking };
  }

  // Return to a former resident with a conditional greeting. A question is
  // not evidence that this person stayed here. Check the same history as a
  // silent visit before turning it into an ordinary, single-recipient line.
  async function greetIfPresent(part) {
    const { person, excerpt } = part.args;
    const view = JSON.parse(part.playerContent);
    if (!stage.arrival || state.lwnStop?.inTransit || !uniqueExcerpt(sceneInput, excerpt)) return;
    const from = guestAddress(person) && person.slice('guest:'.length);
    let id = person;
    if (from) {
      const row = guestPage(view, from);
      if (!row || !guestReferences(row).includes(from)) return;
      guest = localGuest(part.playerContent, { from, excerpt }, 0);
      if (!guest?.prior || guest.departure) return;
      id = guest.meeting.id;
    } else if (!view.contacts.some(c => c.id === id) || !state.present.includes(id)
      || state.actors[id]?.locationId !== state.locationId) return;
    const choice = await write(id, '你是 self。place 是上次见面的地方，没人向你说话。只据自己的生活和原先的经历判断。'
      + '此刻仍在这里且能当面见到才用 at_place。拿不准或不愿露面就直接答未确认，不向谁说话，不替别人决定。',
    [tool('at_place', '我现在就在这里，可以当面见到。', {})],
    { self: guest ? { id } : { id, name: work.nameOf(id) }, current: [], ...(guest && { firstMeeting: guest.firstMeeting }) },
    { whereabouts: { own: true, beforeGreeting: true } });
    if (choice.name === 'away') recordAbsence(id, choice.fromStay, choice.args.experience);
    if (choice.name !== 'at_place') return;
    const target = from ? { name: 'guest', args: { from, excerpt } } : { name: 'handoff', args: { actorId: id, excerpt } };
    return { ...target, looking: meetingView({ ...part, args: target.args }) };
  }

  async function identify(part) {
    if (preview && part.name === 'expect' && part.args.excerpt !== undefined) {
      return await greetIfPresent(part) ?? pause(undefined, { placeOnly: true });
    }
    if (part.name !== 'guest') return part;
    if (preview && part.args.together !== undefined) {
      const { from, excerpt } = part.args;
      if (!part.frontView || arrived || settled || state.lwnStop?.inTransit || Object.keys(part.args).length !== 3
        || !uniqueExcerpt(sceneInput, excerpt)) return part;
      const page = guestPage(JSON.parse(part.playerContent), from);
      if (page?.voices) return await past.group(part, page, selectOnly) ?? part;
      const visit = previousSetting(part);
      if (visit) return pause(visit);
      const choice = await choosePortrait(ports, branch, state.locationId, part, selectOnly, tool, [], { past, archive, entry: stage.entry });
      if (!choice?.portraits) return part;
      const guests = new Map();
      for (const portrayal of choice.portraits) {
        const person = resolveGuest(ports, branch, state.locationId, part.playerContent, { from, excerpt, portrayal }, 0,
          { selected: true, entry: choice.entry, slot: guests.size + 1 });
        if (!person || person.departure || guests.has(person.meeting.id)) return part;
        guests.set(person.meeting.id, person);
      }
      return { name: 'address', args: { excerpt }, firstGreeting: { speakers: [...guests.keys()], listeners: [], guests } };
    }
    if (preview && part.args.via !== undefined) {
      if (!part.args.via.trim() || !part.frontView || !uniqueExcerpt(sceneInput, part.args.excerpt)) return part;
      const page = guestPage(JSON.parse(part.playerContent), part.args.from);
      if (!page) return part;
      const voice = await past.distinguish(part, page, selectOnly);
      if (voice === null || !voice && !page.guestReply && !past.speaker(part.frontView, page.turnNumber)) return part;
      return await meetingElsewhere(part, page, voice) ?? part;
    }
    const after = arrived && !ports.mode.theatreLanding ? sources[0].end : 0;
    if (preview) {
      if (part.firstAppearance) {
        const selected = await choosePortrait(ports, branch, state.locationId, part, selectOnly, tool, [], { past });
        if (!selected?.args) return pause();
        const newcomer = localGuest(part.playerContent, selected.args, after, true);
        if (!newcomer || newcomer.prior) return pause();
        guest = newcomer;
        return { ...part, args: selected.args };
      }
      const previous = await previousEncounter(part, budget, perform, tool);
      if (previous === null) return part;
      if (previous?.text) {
        unresolvedContact = true;
        return previous;
      }
      if (previous) part = { ...part, args: previous.args, frontView: undefined };
    }
    guest = recipient(part.playerContent, part.args, after);
    if (preview && mixedIntroduction(guest, part.playerContent)) {
      part.candidateQuote = guest.meeting.origin.excerpt;
      guest = undefined;
    }
    if (guest || !preview || !uniqueExcerpt(sceneInput, part.args.excerpt)) return part;
    const view = JSON.parse(part.playerContent);
    const { history, recalledHistory = [], apart = [], approaching = [], contacts, arrivalOptions, lastPerformanceBy } = view;
    const cited = guestPage(view, part.args.from);
    const { excerpt, heard } = part.args;
    if (!cited) return part;
    if (arrived && part.arrivalView && Object.keys(part.args).length === 2 && (guestReferences(cited).includes(part.args.from)
      || past.speaker(part.arrivalView, cited.turnNumber))) return await meetingElsewhere(part, cited) ?? part;
    if (!arrived && part.args.toward !== undefined) {
      const visit = past.soloReturn(part);
      if (visit) return pause(visit);
    }
    const firstOnly = !part.candidateQuote && heard !== undefined;
    if (firstOnly) {
      // The proposed old observation is already inside the present delivery.
      // It cannot authorize a past experience or a different recipient.
      if (cited.guestReply || cited.unconfirmed || part.args.portrayal !== undefined || part.args.toward !== undefined
        || !uniqueExcerpt(excerpt, heard) || cited.input.includes(heard)) return part;
    }
    if (cited.guestReply) {
      if (!arrived) {
        const recent = part.args.portrayal && arrivalPortrait(part, cited, firstView(), [...history, ...recalledHistory]);
        if (recent && !localGuest(part.playerContent, { from: part.args.from, excerpt }, after)) {
          const choice = await choosePortrait(ports, branch, state.locationId, recent, selectOnly, tool, [], { past });
          if (!choice?.args) return part;
          guest = localGuest(part.playerContent, choice.args, after, true);
          return { ...part, args: choice.args };
        }
        guest = await clarifyGuest(ports, branch, state.locationId, part, perform, tool);
        if (!guest) return await meetingElsewhere(part, cited) ?? part;
      }
      return part;
    }
    if (!arrived && !cited.voices && part.args.portrayal !== undefined) {
      const stop = revisitBeforeGreeting(ports, stage, part, cited, tool);
      if (stop) {
        const decision = await selectOnly(stop.packet);
        return decision ? stop.arrival(decision) ?? part : part;
      }
    }
    const visit = past.oldSite(part, cited);
    const voice = await past.distinguish(part, cited, selectOnly, visit);
    if (voice === null) return part;
    if (voice && Object.hasOwn(voice, 'arrival')) return voice.arrival ?? part;
    if (voice?.local) {
      if (voice.reselected) {
        const args = { from: part.args.from, excerpt };
        guest = resolveGuest(ports, branch, state.locationId, part.playerContent, args, after, { speaker: voice.actorId });
        return { ...part, args };
      }
      guest = resolveGuest(ports, branch, state.locationId, part.playerContent, part.args, after, { speaker: voice.actorId });
      if (guest) return part;
    }
    if (voice || past.speaker(part.frontView, cited.turnNumber)) return await meetingElsewhere(part, cited, voice, voice ? undefined : visit) ?? part;
    const credited = cited.turnNumber === branch.state.turn && lastPerformanceBy;
    const choices = [];
    if ((credited || apart.length || approaching.length) && part.args.portrayal === undefined) choices.push(tool('handoff',
      '确为 contacts、apart 或 approaching 中的原人时才交本人。只摘 unresolved 中本人能感知的部分。',
      { actorId: string, excerpt: string }));
    if (choices.length && apart.length && !arrived && state.lwnStop?.inTransit) choices.push(tool('arrive', '仅玩家在 inputText 中已到达才选择 arrivalOptions 里的地点和原文动作。',
      { locationId: string, excerpt: string }));
    const options = choices.length || !contacts.length || part.args.portrayal !== undefined ? choices
      : [tool('handoff', '若是 contacts 中的原人，交给本人。只摘 unresolved 中本人能感知的部分。', { actorId: string, excerpt: string })];
    const page = await choosePortrait(ports, branch, state.locationId, part, selectOnly, tool, firstOnly ? [] : options,
      { past, archive, entry: settled?.edge ?? stage.entry });
    if (page?.familiar) {
      const known = { ...part, args: { from: String(page.familiar.turnNumber), excerpt } };
      return await meetingElsewhere(known, page.familiar) ?? known;
    }
    if (page?.args) {
      guest = localGuest(part.playerContent, page.args, after, true, page.entry);
      if (page.originalId && (!guest?.prior || guest.meeting.id !== page.originalId)) guest = undefined;
      const selected = { ...part, args: page.args };
      if (!guest && !arrived && !part.discardedDraft && !page.args.portrayal && !page.originalId
        && !heard && !part.args.toward && !firstOnly) {
        const prior = guestPage(view, page.args.from);
        if (prior?.guestReply) return await meetingElsewhere(selected, prior) ?? selected;
        if (prior?.voices?.includes(page.args.from)) {
          const voice = await past.distinguish(selected, prior, selectOnly);
          if (voice?.local) return await meetingElsewhere(selected, prior, voice) ?? selected;
        }
      }
      return selected;
    }
    if (firstOnly || page?.unusable || (!page && !choices.length)) return part;
    const retry = page?.retry ?? await write('player', '只辨认这次要找的人或先到达的地点。不要把他人错认成旧相识。'
      + '若确是分别后再见，先看是否需要先到达再交接。无法确认就答未确认，不写正文。', choices,
    { contacts, arrivalOptions, inputText: sceneInput, unresolved: excerpt });
    if (!retry.name) return part;
    const next = retry.args.excerpt;
    if (!uniqueExcerpt(sceneInput, next) || !excerpt.includes(next)) return part;
    if (retry.name === 'arrive') return arrivalOptions.some(p => p.locationId === retry.args.locationId) ? retry : part;
    if ((credited && credited === retry.args.actorId) || (page && contacts.some(p => p.id === retry.args.actorId))) return retry;
    return [...apart, ...approaching].some(p => p.id === retry.args.actorId) && reunion.has(retry.args.actorId) ? retry : part;
  }

  // A departure ends the inbox. Its owner may recognise the old place
  // without seeing the next question or anyone else's later conversation.
  async function confirmReturn(person) {
    if (!person.departure) return true;
    const { id } = person.meeting;
    const leaving = !request.guestCircle && !sources.some(s => s.inTransit || s.receivers.length);
    const answer = await write(id, '你是 self。place 是当时离开的地方，current 只含你上次离场时亲历的事。'
      + '只据自己的生活和计划判断此后是否已回到这里。已经回来才用 at_place，没回来、还在路上或不确定直接写近况。不要与人对话。',
    [tool('at_place', '我已回到原地。', {})],
    { self: { id }, firstMeeting: person.firstMeeting, current: person.departure },
    { whereabouts: { leaving, departureTurn: person.departureTurn } });
    if (answer.name === 'remember') {
      request.whileAway = whileAway(answer, id, { turnNumber: person.departureTurn, revision: person.departureRevision }, state.locationId);
      if (request.whileAway) request.privateMeeting = person.meeting;
    }
    if (answer.name !== 'at_place') return false;
    person.meeting.reunionFrom = person.departureTurn;
    return true;
  }

  async function observeHere() {
    if (!preview || sources.length || state.lwnStop?.inTransit || unresolvedContact) return complete('player', (await pause()).text);
    const scene = await pause(undefined, { watching: true });
    return complete('player', scene.text, { whileWaiting: true });
  }

  function recordAbsence(id, fromStay, experience) {
    request.whileAway = { origin: 'apart', kind: 'offstage', author: id, receivers: [id], public: false,
      original: experience, locationId: state.locationId, fromStay, transition: 'leave', destinationId: null };
    if (guest) request.privateMeeting = guest.meeting;
    else contact.markDeparture(request.whileAway, sources.length + 1);
  }

  // Deciding to look is not a line of dialogue. The actor sees only their
  // own side, including when the player has just arrived on this page.
  async function seeResident(id = guest?.meeting.id) {
    if (id) {
      const left = guest ? guest.departure && guest : reunion.lastDeparture(id, request);
      const choice = await ownScene(id, guest, work, write, tool, { left });
      if (choice?.text) {
        if (choice.notes?.inReplyTo) return complete(id, choice.text, choice.notes);
        if (guest) request.privateMeeting = guest.meeting;
        else if (left) contact.rejoin(id);
        const scene = complete(id, choice.text, { onOwn: true, ...choice.notes });
        if (!guest && choice.notes?.transition === 'leave') contact.markDeparture(sources[0], 0);
        return scene;
      }
      if (choice?.name === 'remember') {
        request.whileAway = whileAway(choice, id, { turnNumber: left.departureTurn, revision: left.departureRevision }, state.locationId);
        if (request.whileAway && guest) request.privateMeeting = guest.meeting;
      } else if (choice?.fromStay) recordAbsence(id, choice.fromStay, choice.experience);
      return observeHere();
    }
    return complete('player', (await pause()).text);
  }

  function travelTime(stop) {
    if (!calendar || !stop || stop.revisit) return;
    const { locationId, lwnWalk } = branch.state;
    // A stop borrows the surrounding routes, never their full price.
    const minutes = lwnWalk?.destinationId === stop.destinationId ? lwnWalk.remaining
      : work.authoredSite?.(locationId)?.travelMinutes?.[stop.destinationId];
    return calendar.journey(stop.destinationId, minutes, request.beforeDeparture);
  }

  // A route recognised after someone spoke does not start a new timed
  // journey. It can still complete a walk already cut short on this road.
  function resumeTravel(stop) {
    if (branch.state.lwnWalk) return travelTime(stop);
  }

  function arriveOnFoot(stop, wait) {
    const trip = resumeTravel(stop);
    if (!trip) return;
    if (wait) {
      const plan = calendar.plan(wait);
      if (!plan || !plan.event && plan.to - plan.from < branch.state.lwnWalk.remaining) return { unconfirmed: true };
      // The proposed total already includes reaching the door and the
      // time spent inside. Do not pay for the same last stretch twice.
      if (!trip.interrupted) return;
    }
    request.passage = trip.complete();
    if (trip.interrupted) return { interrupted: true };
  }

  function interruptedOnRoad(stop) {
    const travel = travelTime(stop);
    if (!travel) return false;
    request.passage = travel.complete();
    return !!request.passage?.event;
  }

  async function middleOfRoad() {
    // The solo traveller has left and nobody at either end is in earshot.
    const moment = await turningPoint(events, state, calendar.now(false), clockView, sceneActions);
    return complete('player', moment.text ?? moment.story);
  }

  // An observed scene can stand on its own even if a suggested witness
  // cannot be resolved. A writer's unreviewed draft cannot.
  async function witnessedScene(part, independent) {
    const { observers, sight } = part.args;
    const page = JSON.parse(part.playerContent);
    const group = observers.length && uniqueExcerpt(part.story, sight) && part.story.isWellFormed()
      && gatherCircle(part, (from, watching) => resolveObserver(ports, branch, state.locationId,
        part.playerContent, from, settled?.edge, !watching));
    if (!group || ![...group.speakers, ...group.listeners].every(id => group.guests.has(id) || state.present.includes(id)
      && state.actors[id]?.locationId === state.locationId && page.contacts.some(c => c.id === id))) {
      if (independent) return complete('player', part.story);
      if (part.spoken) return complete('player', (await pause()).text);
      return complete('player', (await player({ missed: 'guest' })).text);
    }
    if (group.guests.size) request.guestCircle = group.guests;
    const scene = complete('player', part.story);
    const start = part.story.indexOf(sight);
    const observation = { origin: 'story', author: 'player', kind: 'observation', locationId: state.locationId,
      start, end: start + sight.length, public: false, receivers: group.listeners };
    if (group.speakers.length) {
      return sharedScene(ports, request, sources, observation, { ...group, witnessed: part.story, spoken: part.spoken }, write, tool);
    }
    sources.push(observation);
    return scene;
  }

  let part = await player();
  if (part.incompleteClock) part = await pause(undefined, { clock: part.incompleteClock });
  if (stage?.road && part.name === 'elapse') {
    part = await beforeWaiting(part, calendar, ports, { selectOnly, tool }, branch.state.lwnWalk);
    if (!part) return complete('player', (await pause()).text);
  }
  if (part.name === 'face_danger') {
    const consequence = await faceDanger(events, branch, part, sceneActions);
    if (consequence?.name === 'publish_seen') return witnessedScene(consequence, true);
    if (consequence?.returning) request.returning = consequence.returning;
    return complete('player', consequence?.text ?? (await pause()).text);
  }
  if (stage?.road && part.name === 'guest') {
    const sight = await firstSightOnRoad(ports, stage, part, continuity.ownActivity(state.locationId),
      { tool, perform, unique: uniqueExcerpt });
    if (sight?.unconfirmed) return complete('player', (await pause()).text);
    if (sight?.unresolved) {
      unresolvedContact = true;
      return complete('player', sight.text);
    }
    if (sight) part = sight;
  }
  if (quietBeat(part) && !request.passage) {
    const speaker = interval.recentSpeaker(part.quiet, earlierScene);
    part.quiet.speaker = speaker;
    if (speaker && earlierScene) {
      const elapsed = await elapsedInPause(ports, state, part.quiet, sceneActions);
      if (elapsed && calendar.plan(elapsed)) part = { name: 'elapse', args: elapsed, frontView: clockView };
    }
  }
  if (part.name === 'elapse') {
    const visit = await resumedVisit(part, stage, calendar, ports, { selectOnly, tool, unique: uniqueExcerpt });
    if (visit) sources.push(stage.arrive(original(visit.excerpt), visit.target));
    request.passage = calendar.pass(part.args);
    if (request.passage?.event) {
      part = await turningPoint(events, state, calendar.now(false), part.frontView, sceneActions);
    } else if (request.passage) {
      // Waiting in place ends here, before any subsequent walk.
      if (part.args.until === 'scene_end' || part.beforeTravel) request.beforeDeparture = request.passage;
      firstCall = true;
      part = await player();
      // Here the new decision already has the elapsed time and must locate
      // the player anew. A clock reading *after* an arrival is not this check.
      if (part.name === 'arrive') part.afterWaiting = true;
    } else part = await pause();
  }
  if (quietBeat(part)) return meanwhile(part);
  const back = preview && part.name === 'handoff' && past.soloReturn(part);
  part = back ? await pause(back) : await identify(part);
  if (part.name === 'expect') {
    const ref = part.args.person;
    const view = JSON.parse(part.playerContent);
    const fixed = view.contacts.some(row => row.id === ref) && state.present.includes(ref);
    let atSite = fixed || reunion.atOrigin(ref) ? ref : undefined;
    let away, visitHome;
    if (!fixed && guestAddress(ref)) {
      const from = ref.slice('guest:'.length);
      const page = guestPage(view, from);
      if (page && guestReferences(page).includes(from)) {
        const site = lastGuestContact(ports, branch, page, undefined, from)?.site;
        if (site) guest = familiarAt(ports, branch, part.playerContent, from, site);
        if (site !== state.locationId) {
          away = guest?.meeting.id;
          if (away && !guest.departure) visitHome = revisitBeforeGreeting(ports, stage, part, page, tool, site);
        }
        else if (guest) atSite = guest.meeting.id;
      } else if (page && view.familiar?.some(p => p.spokeAt === page.turnNumber)) {
        away = past.speaker(part.frontView, page.turnNumber);
      }
    }
    if (atSite) return seeResident(atSite);
    if (away) {
      const visit = await visitAtStop(ports, branch, request, part, away, guest, visitHome, { selectOnly, tool, write, pause });
      if (visit?.name === 'lookAround') return observeHere();
      if (visit?.name === 'waiting') return complete('player', visit.text);
      if (visit?.name === 'appearance' || visit?.name === 'message') {
        if (guest) request.privateMeeting = guest.meeting;
        if (visit.name === 'message') return receiveMessage(visit);
        return complete(away, visit.text, visit.sighting);
      }
      if (visit?.looking) part = visit;
    }
    if (!part.looking) return complete('player', (await pause(undefined, { placeOnly: !!away })).text);
  }
  if (part.name === 'message') return receiveMessage(part);
  if (part.name === 'distance') {
    const { id, input, text } = part;
    sources.push(input);
    return text ? complete(id, text, { locationId: input.locationId }) : { text, sources, status: 'silent' };
  }
  if (part.name === 'appearance') return complete(part.id, part.text, part.sighting);
  // A visit discovered while identifying an old acquaintance is the same
  // crossing as a direct arrival. Time it once, before it can reach anyone.
  if (clockView && !request.passage && !sources.length && !part.wait) {
    const together = part.name === 'guest' ? guest && !guest.pending && !guest.departure
      : part.name === 'handoff' && state.present.includes(part.args.actorId);
    const cut = await elapsedAtCut(ports, state, clockView, part, { selectOnly, tool, uniqueExcerpt, together, firstLeg: stage.firstLeg });
    if (cut) {
      request.passage = calendar.pass(cut.elapsed);
      if (cut.beforeAction) request.beforeDeparture = request.passage;
    }
    if (request.passage?.event) {
      part = await turningPoint(events, state, calendar.now(false), clockView, sceneActions);
    }
  }
  const stayingHere = preview && restatedPlace(work, state, part);
  if (stayingHere) {
    // Time may have passed here. No arrival or conversation has occurred.
    // Use the original input in place of the otherwise empty scenery beat.
    const contacts = state.present.map(id => ({ id, name: work.nameOf(id) }));
    const exchange = await write('player', '脚下仍是 place。只接眼下的 inputText，不重新赶路或拨钟。'
      + '若是在这里和眼前的人交谈，交给本人，逐字摘本人能感知的部分，不带私想。刚见到的人用 guest 引他的原页。'
      + '另一个同名地点、隔着距离或不确定时不交话。也可以只写此时此地自然的一幕，不代人回应或决定。',
    [tool('handoff', handoff + '或有本人署名的 guest:楼号' + personal, { actorId: string, excerpt: string }),
      guestTool(tool, false, false, true), addressTool(tool)],
    { contacts, arrivalOptions: [], inputText: sceneInput, unresolved: true }, { shareAtStop: crossedHere() });
    if (exchange.name === 'publish_seen') return witnessedScene(exchange, true);
    if (exchange.unconfirmed || exchange.discardedDraft
      || (exchange.name && !uniqueExcerpt(sceneInput, exchange.args.excerpt))) {
      return complete('player', (await pause(undefined, { placeOnly: true })).text);
    }
    // Retain the page for identifying a speaker, not for authorising a
    // journey. There was no choice to visit someone or call them back.
    part = await identify({ ...exchange, frontView: undefined });
  }
  if (stayingHere && (part.name === 'handoff' && !state.present.includes(part.args.actorId)
    || part.name === 'guest' && (!guest || guest.pending || guest.departure))) {
    return complete('player', (await pause(undefined, { placeOnly: true })).text);
  }
  if (preview && part.args?.companions !== undefined && part.name !== 'at_stop') {
    const { companions, actorId, excerpt, locationId, from } = part.args;
    const { playerContent, frontView } = part;
    const group = actorId === undefined && visiblePeople(playerContent, companions)
      && gatherCircle({ playerContent, args: { speakers: companions } },
        ref => localGuest(playerContent, { from: ref, excerpt }, 0));
    if (group && canAsk(work, state, group.speakers, group.guests)) {
      const party = group.speakers;
      let segment = excerpt;
      let target = part.name === 'arrive' && stage.select(locationId, excerpt, true, from, playerContent, party);
      if (!target && part.name === 'arrive' && from === undefined) {
        const proposed = stage.sharedDestination(locationId, party, frontView);
        // The name was proposed before the time check. Both ways of
        // recognising the stop must now use the same clock as the travellers.
        let review = part;
        if (stage.road && frontView && request.passage && !request.passage.event) {
          const { draft, sceneNow, ...view } = JSON.parse(playerContent);
          const content = JSON.stringify({ ...view, ...calendar.now(false) });
          review = { ...part, playerContent: content, frontView: { ...frontView, messages: [{ role: 'user', content }] } };
        }
        if (proposed) {
          const decision = await confirmSharedName(review.frontView, proposed, excerpt, budget, selectOnly, tool);
          if (decision?.name === 'arrive') {
            target = proposed;
            segment = decision.args.excerpt;
          }
        } else {
          const local = await locateOnRoad(ports, state, stage, review, perform, tool, party);
          if (local?.name === 'at_stop') part = local;
          else if (local) return complete('player', local.text);
          else {
            const step = await pause(stopInOwnWords(work, stage, part, party, tool, uniqueExcerpt));
            if (!step.selectedStop) return complete('player', step.text);
            target = step.selectedStop;
            segment = step.args.excerpt;
          }
        }
      }
      if (target || part.name === 'depart') {
        const trip = travelTime(target);
        const scene = await travelInCompany(ports, request, stage, original(segment), group, target, write, tool, trip);
        if (!trip || !scene.sources[0].withActors) return scene;
        request.passage = trip.complete();
        if (!trip.interrupted) return scene;
        return interruptedJourney(events, state, calendar.now(false), clockView, sceneActions, scene, companions);
      }
    }
    if (part.name !== 'at_stop') {
      unresolvedContact = true;
      return complete('player', (await player({ missed: 'arrival' })).text);
    }
  }
  // A player may have chosen the next step without repeating a place name.
  // Locate it before dispatch: the answer may refer to the scene just seen.
  let soloTarget;
  if (preview && part.name === 'arrive' && !part.selectedStop) {
    const { locationId, excerpt, from } = part.args;
    soloTarget = stage.select(locationId, excerpt, false, from, part.playerContent);
    if (!soloTarget) {
      const step = await pause(soloQuestion(part));
      if (step.name === 'at_stop') part = step;
      else {
        if (!step.selectedStop) return complete('player', step.text);
        const selectedStop = stage.road ? step.selectedStop : await recogniseStop(ports, stage,
          { ...part, args: step.args }, step.selectedStop, stopActions);
        if (!selectedStop) return complete('player', (await player({ missed: 'arrival' })).text);
        part = { ...part, args: step.args, selectedStop };
      }
    }
  }
  if (part.name === 'at_stop') {
    const { delivery, playerContent } = part;
    if (delivery?.message.args.together !== undefined) return complete('player', (await player({ missed: 'guest' })).text);
    const stop = await takeFooting(ports, branch, state, stage, part,
      { ...stopActions, write, now: request.passage && calendar.now(false), arriveOnFoot });
    if (stop?.interrupted) {
      inspections.push(stop);
      const moment = await turningPoint(events, state, calendar.now(false), clockView, sceneActions);
      if (moment.name === 'publish_seen') return witnessedScene(moment, true);
      return complete('player', moment.text ?? moment.story);
    }
    if (!stop || stop.unconfirmed) {
      // A missed position alone doesn't undo the journey. A disputed
      // location or a missed handoff cannot serve as a fresh contact.
      const sceneryOnly = !!stage.road && !delivery && part.args.from === undefined && !stop?.unconfirmed;
      if (stop?.lastView) inspections.push(stop);
      const moment = await pause(undefined, { placeOnly: true, sceneryOnly, attempt: stop?.attempt, lastView: stop?.lastView });
      return complete('player', moment.text);
    }
    settled = stop;
    sources.push(settled.edge);
    arrived = true;
    revisitTurn = settled.edge.revisit?.from;
    if (part.wait) request.passage = calendar.pass(part.wait);
    if (request.passage?.event) {
      part = await turningPoint(events, state, calendar.now(false), clockView, sceneActions);
    } else if (delivery) {
      // The movement is final; subsequent words still require a recipient.
      // Never trim an audience to the people who followed or try a different
      // addressee. A local identity still has to match the resulting site.
      if (!delivery.ids.every(id => state.present.includes(id) || guestAddress(id) && passengersOf(settled.edge).length)) {
        return complete('player', (await player({ missed: 'guest' })).text);
      }
      const portraitView = part.portraitView;
      part = { ...delivery.message, playerContent };
      if (part.name === 'guest' && part.args.from === String(settled.edge.afterPage)) {
        part = await identify({ ...part, portraitView });
      } else if (part.name === 'guest') guest = localGuest(playerContent, part.args, 0);
    } else part = await identify(await player());
  }
  if (part.name === 'publish_seen') return witnessedScene(part, part.independent);
  if (part.name === 'publish_here') {
    const { place, excerpt } = part.args;
    const stop = await soloStop(ports, stage, part, place, excerpt, stopActions);
    if (!stop) return complete('player', (await player({ missed: 'arrival' })).text);
    if (!stop.revisit && !work.authoredSite?.(stop.destinationId)) {
      // publish_here without a quote explicitly selects this entire solo
      // action. A supplied but invalid quote never reaches this branch.
      sources.push(stage.arrive(original(excerpt ?? sceneInput), stop));
      return complete('player', part.story);
    }
    part = { name: 'arrive', args: { locationId: place, excerpt }, selectedStop: stop };
  }
  const soloRoad = part.name === 'depart' && part.args.actorId === undefined;
  if (soloRoad || part.name === 'arrive') {
    const { locationId } = part.args;
    let { excerpt } = part.args;
    const departure = soloRoad && original(excerpt);
    if (departure) sources.push(stage.depart(departure));
    else if (stage) {
      let target = part.selectedStop ?? soloTarget ?? stage.select(locationId, excerpt, false, part.args.from, part.playerContent);
      if (preview && !part.selectedStop) target = await recogniseStop(ports, stage, part, target, stopActions);
      if (!target) return complete('player', (await player({ missed: 'arrival' })).text);
      if (preview && !part.selectedStop && !part.afterWaiting && locationId === target.destinationId
        && work.authoredSite?.(locationId)?.residents) {
        const travel = travelTime(target);
        // If the road will be interrupted there is no doorway to cross yet.
        // Planning must not charge for a route we may still decline.
        if (!travel?.interrupted) {
          const entry = await pause(beforeEntry(work, stage, target, part, excerpt, tool));
          if (!entry.selectedStop) return complete('player', entry.text);
          target = entry.selectedStop;
        }
      }
      revisitTurn = target.revisit?.from;
      const step = original(excerpt);
      if (interruptedOnRoad(target)) {
        sources.push(stage.depart(step, undefined, target.destinationId));
        return middleOfRoad();
      }
      sources.push(stage.arrive(step, target));
    } else {
      const route = routes.get(locationId);
      requireLwn(route, 'LWN_MOVEMENT');
      const edge = contact.deliver(original(excerpt), { back: route.ref }, 0);
      requireLwn(edge.destinationId === locationId, 'LWN_MOVEMENT');
      // Moving the camera is not testimony for the people left behind.
      sources.push({ ...edge, receivers: [] });
    }
    arrived = excerpt;
    if (ports.mode.theatreLanding) sceneInput = inputText.slice(sources[0].end);
    if (part.looking) return seeResident();
    if (part.greeting !== undefined) {
      if (!part.greeting) return complete('player', (await player({ missed: 'guest' })).text);
      const atSite = JSON.stringify({ ...JSON.parse(part.playerContent), inputText: sceneInput });
      part = { name: 'guest', args: part.greeting, playerContent: atSite };
      guest = resolveGuest(ports, branch, state.locationId, atSite, part.args, 0);
    } else part = await identify(await player({ atAppointment: part.atAppointment }));
    if (soloRoad && part.atOrigin) return farewell(part);
    if (soloRoad && part.name === 'arrive') {
      const { locationId: name, performance } = part.args;
      const stop = await soloStop(ports, stage, part, name, excerpt, stopActions);
      if (!stop) {
        const stay = await player({ missed: 'arrival' });
        return stay.atOrigin ? farewell(stay) : complete('player', stay.text);
      }
      // The passage has one endpoint. No resident receives the provisional road.
      if (interruptedOnRoad(stop)) return middleOfRoad();
      sources[0] = stage.arrive(departure, stop);
      revisitTurn = stop.revisit?.from;
      if (performance !== undefined && !revisitTurn && !work.authoredSite?.(stop.destinationId)
        && stop.destinationId !== work.opening.locationId) return complete('player', performance);
      part = await identify(await player());
    }
  }
  if (part.name === 'appearance') return complete(part.id, part.text, part.sighting);
  if (part.name === 'expect' && arrived) {
    const { person } = part.args;
    const view = JSON.parse(part.playerContent);
    guest = undefined;
    if (reunion.atOrigin(person) || view.contacts.some(c => c.id === person) && state.present.includes(person)
      && state.actors[person]?.locationId === state.locationId) return seeResident(person);
    const from = guestAddress(person) && person.slice('guest:'.length);
    const page = from && guestPage(view, from);
    if (page && !page.via && guestReferences(page).includes(from) && mayLookHere(page, from)) {
      guest = familiarAt(ports, branch, part.playerContent, from, state.locationId);
    } else if (page && !page.via) {
      const visit = await meetingElsewhere(part, page);
      if (visit?.name === 'appearance') return complete(visit.id, visit.text, visit.sighting);
      if (visit?.text) return complete('player', visit.text);
    }
    return seeResident();
  }
  if (!part.name) return complete('player', part.text);
  if (part.name === 'address') {
    if (uniqueExcerpt(sceneInput, part.args.excerpt)) {
      // A single audience with identical spans is one observation, not a
      // split disclosure. Different excerpts still require distinct groups.
      const { sight, excerpt, speakers, listeners } = part.args;
      const oneView = sight === excerpt && !!speakers.length !== !!listeners?.length;
      if (sight !== undefined && !oneView && (!speakers.length || !listeners?.length
        || !uniqueExcerpt(sceneInput, sight) || !excerpt.includes(sight))) {
        return complete('player', (await player({ missed: 'guest' })).text);
      }
      let group = part.firstGreeting ?? gatherCircle(part, (from, watching) => watching
        ? resolveObserver(ports, branch, state.locationId, part.playerContent, from, settled?.edge)
        : recipient(part.playerContent, { from, excerpt }, 0));
      if (!group && stayingHere) return complete('player', (await pause(undefined, { placeOnly: true })).text);
      if (!group && preview && sight === undefined) {
        const confirmed = await recheckAudience(part, signal, budget, perform, tool, (page, from) => {
          if (arrived || settled) return;
          const site = lastGuestContact(ports, branch, page, undefined, from)?.site;
          if (!site) return;
          const person = resolveGuest(ports, branch, site, part.playerContent, { from, excerpt }, 0);
          if (!person?.prior || person.departure) return;
          checkedAudience.push(person);
          return { person, here: site === state.locationId };
        });
        if (confirmed?.text) {
          unresolvedContact = true;
          return complete('player', confirmed.text);
        }
        group = confirmed?.group;
        delete part.frontView;
      }
      if (group) {
        const input = original(excerpt);
        const pending = [...group.speakers, ...group.listeners].filter(id => group.guests.has(id)
          ? group.guests.get(id).pending : !state.present.includes(id));
        if (stayingHere && (pending.length || [...group.guests.values()].some(person => person.departure))) {
          return complete('player', (await pause(undefined, { placeOnly: true })).text);
        }
        if (sight !== undefined) {
          if (pending.length || [...group.guests.values()].some(person => person.departure)) {
            return complete('player', (await player({ missed: 'guest' })).text);
          }
          if (!oneView) group.sight = original(sight);
        }
        if (pending.some(id => !reunion.invited(id))) return complete('player', (await player({ missed: 'guest' })).text);
        if (group.guests.size) request.guestCircle = group.guests;
        for (const person of group.guests.values()) {
          if (!await confirmReturn(person)) {
            delete request.guestCircle;
            return complete('player', (await player({ missed: 'reunion' })).text);
          }
        }
        for (const id of pending) {
          if (!await reunion.meet(id, request, perform, tool, sources, group.guests.get(id))) {
            delete request.guestCircle;
            return complete('player', (await player({ missed: 'reunion' })).text);
          }
        }
        if (pending.length) input.caughtUp = stage.catchUp(pending, group.guests);
        const journey = preview && sight === undefined && !part.firstGreeting && !pending.length && !sources.length
          ? conversationJourney(ports, request, stage, part, group, selectOnly, tool, resumeTravel) : undefined;
        // Only a confirmed exchange already taking place here. The chooser
        // gets the same front view as a direct addressee, not another reply.
        if (preview && !part.firstGreeting && !pending.length && (part.frontView || part.arrivalView)
          && ![...group.guests.values()].some(p => p.departure)) {
          group.viewpoint = id => {
            const ref = speakers[group.speakers.indexOf(id)];
            return { frontView: part.frontView, arrivalView: part.arrivalView, excerpt,
              from: guestAddress(ref) ? ref.slice('guest:'.length) : undefined };
          };
        }
        const scene = await sharedScene(ports, request, sources, input, group, write, tool, journey);
        if (scene) return scene;
        delete request.guestCircle;
      }
    }
    return complete('player', (await player({ missed: 'guest' })).text);
  }
  if (part.name === 'guest') {
    if (!guest) return complete('player', (await player({ missed: 'guest' })).text);
    if (!await confirmReturn(guest)) return complete('player', (await player({ missed: 'reunion' })).text);
    request.privateMeeting = guest.meeting;
    const { id } = guest.meeting;
    const input = absolute(guest.input);
    if (guest.pending) {
      if (!await reunion.meet(id, request, perform, tool, sources, guest)) {
        delete request.privateMeeting;
        return complete('player', (await player({ missed: 'reunion' })).text);
      }
      input.locationId = state.locationId;
      input.caughtUp = stage.catchUp([id], new Map([[id, guest]]));
    }
    sources.push(input);
    const current = projectSources(sources, id, inputText, '', work);
    const tools = [tool('silence', '完全没有可见回应。', {})];
    if (preview) tools.push(tool('leave_scene', '自己离开接触范围，在 performance 写可见的完整告别或离开。计划不算。', { performance: string }));
    const { target, steps, travel, direction, trip } = offerJourney(id, part.args.excerpt, !guest.pending, part.destinationFrom, tools);
    const reply = await write(id, (steps || guestInstruction)
      + (guest.departure ? '你已回到原地。没亲见的事不当作自己的经历。' : ''), tools,
      { self: { id }, firstMeeting: guest.firstMeeting, current, ...direction },
      { travel, looking: part.looking });
    if (reply.name === 'leave_scene') {
      const { performance } = reply.args;
      requireLwn(performance.trim() && performance.isWellFormed(), 'LWN_EMPTY');
      return { ...contact.leave({ text: '', sources, actorId: id, meeting: guest.meeting }, performance, reply.args, true), status: 'completed' };
    }
    if (reply.name === 'arrive_together' || reply.name === 'go_along') return accompany(id, input, reply.landing ?? target, reply, trip);
    return reply.name === 'silence' ? { text: '', sources, status: 'silent' } : complete(id, reply.text, reply.notes);
  }
  const { actorId, excerpt } = part.args;
  requireLwn(actorId.trim() && actorId.isWellFormed(), 'LWN_TARGET');
  requireLwn(excerpt.trim() && excerpt.isWellFormed(), 'LWN_EXCERPT');
  const here = state.present.includes(actorId);
  const apart = !here && part.name === 'handoff' && reunion && reunion.has(actorId);
  if (part.discardedDraft) requireLwn(here || apart, 'LWN_TARGET');
  const name = work.nameOf(actorId);
  if (here) requireLwn(name && state.actors[actorId]?.locationId === state.locationId, 'LWN_TARGET');
  const start = sceneInput.indexOf(excerpt);
  const last = sceneInput.lastIndexOf(excerpt);
  if (arrived && !settled) {
    const anywhere = inputText.lastIndexOf(excerpt);
    requireLwn(anywhere < 0 || anywhere >= sources[0].end, 'LWN_EXCERPT');
  }
  const repeated = last !== start;
  let input;
  if (here && !part.discardedDraft && (start < 0 || repeated)) {
    const retry = await player({ correction: { actorId, excerpt, repeated } });
    if (!retry.name) return complete('player', retry.text);
    requireLwn(retry.args.actorId === actorId, 'LWN_TARGET');
    input = original(retry.args.excerpt);
    if (repeated) {
      // Context identifies a particular occurrence; it grants no additional perception.
      const offset = retry.args.excerpt.indexOf(excerpt);
      requireLwn(offset >= 0 && offset === retry.args.excerpt.lastIndexOf(excerpt), 'LWN_EXCERPT');
      input.start += offset;
      input.end = input.start + excerpt.length;
    }
  } else input = original(excerpt);
  requireLwn(!arrived || settled || input.start >= sources[0].end, 'LWN_EXCERPT');
  if (apart) {
    const from = part.args.toward === undefined && part.args.from === undefined
      && await reunion.meet(actorId, request, perform, tool, sources);
    if (!from) return complete('player', (await player({ missed: 'reunion' })).text);
    if (reunion.invited(actorId)) input.caughtUp = stage.catchUp([actorId]);
    else input.reunionFrom = from;
  } else if (!here) return complete('player', (await player({ missed: true })).text);
  if (part.sighting) Object.assign(input, part.sighting);
  if (part.caughtUp) input.caughtUp = part.caughtUp;
  input.receivers = [actorId];
  sources.push(input);
  const current = projectSources(sources, actorId, inputText, '', work);
  const tools = [tool('silence', '完全没有可见回应。', {}),
    tool('leave_scene', '确已离开接触范围，在 performance 写完整的离开正文。', { performance: string })];
  const { target, steps, travel, direction, trip } = offerJourney(actorId, inputText.slice(input.start, input.end), here, part.args.from, tools);
  const relay = work.relay && relayTool(work, state, actorId, tool);
  if (relay) tools.push(relay);
  const instruction = (steps || (target ? companion : actor))
    + (apart ? '你已到 place，与玩家重逢。分别期间没看见的事不要当成亲历。' : '')
    + (relay ? '若此刻需要一位熟人自己接话，用 relay 把当面言行交给他，不替他作答。' : '');
  const reply = await write(actorId, instruction, tools,
    { self: { id: actorId, name }, current, ...direction },
    { travel, looking: input.reunionFrom ? meetingView(part) : part.looking });
  if (reply.name === 'silence') return { text: '', sources, status: 'silent' };
  if (reply.name === 'relay') return performRelay(ports, request, sources, actorId, reply.args, write, tool, reply.notes);
  if (reply.name === 'arrive_together' || reply.name === 'go_along') return accompany(actorId, input, reply.landing ?? target, reply, trip);
  if (reply.name === 'leave_scene') {
    const { performance } = reply.args;
    requireLwn(performance.trim() && performance.isWellFormed(), 'LWN_EMPTY');
    return { ...contact.leave({ text: '', sources, actorId }, performance, reply.args, true), status: 'completed' };
  }
  return complete(actorId, reply.text, reply.notes);
}
