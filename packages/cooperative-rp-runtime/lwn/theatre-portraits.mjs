import { isDeepStrictEqual } from 'node:util';
import { fitsContent } from './continuity.mjs';
import { contactSource, checkSource, exchangeByline, foregroundScene, landedBefore, printedVoices } from './experience.mjs';
import { checkGuestReceipt, guestPointer } from './guest-witness.mjs';
import { contactFor, guestPage, guestReferences, introductionPage } from './theatre-acquaintances.mjs';
import { originalPassage } from './theatre-prose.mjs';
import { playerReceipt } from './player-memory.mjs';
import { omitUnconfirmedStories } from './scene-continuity.mjs';
import { requireLwn } from './work.mjs';

const field = { type: 'string', minLength: 1 };
const piecesOf = story => [...story.matchAll(/[^\r\n\u2028\u2029]+/gu)].filter(m => m[0].trim());
const rootKey = n => 'guest:theatre:' + n;
const also = { type: 'array', items: field, uniqueItems: true };
const sameMeeting = '相邻几页若是同一次碰面，also 可逐段摘其他页里这同一个人亲自做过、说过的原文。只摘本人的经历，不含玩家、同名者、转述或旁人私事。拿不准就不加。';

// These are leads for the original writer, never a guest's own history.
export function nearbyPages(view, number, eligible) {
  const pages = new Map([...view.history, ...(view.recalledHistory ?? [])]
    .filter(p => introductionPage(p) && !p.voices).map(p => [p.turnNumber, p]));
  if (!pages.has(number)) return [];
  const rows = [];
  for (const step of [-1, 1]) {
    for (let n = number + step; pages.has(n); n += step) {
      const page = pages.get(n);
      if (eligible && !eligible(page)) break;
      rows.push(page);
    }
  }
  return rows;
}

// Offer a shared first greeting only when the writer has a page to point
// back to. Line breaks need not separate the people in it.
export function offerFirstGreeting(packet, content, budget) {
  const guest = packet.tools.find(t => t.name === 'guest');
  if (!guest) return;
  const { history, recalledHistory = [] } = JSON.parse(content);
  if (!history.some(introductionPage) && !recalledHistory.some(introductionPage)) return;
  const parameters = { ...guest.parameters, properties: { ...guest.parameters.properties, together: field } };
  const description = guest.description + '若当面问初遇同页的几个人，together 说明问哪几位，from 指他们一起出现的原页，excerpt 只摘共同听见的原话。此时只填这三项。';
  const tools = packet.tools.map(t => t === guest ? { ...guest, description, parameters } : t);
  if (fitsContent({ ...packet, tools }, content, budget)) packet.tools = tools;
  const printed = new Set([...history, ...recalledHistory].filter(p => introductionPage(p) && !p.voices).map(p => p.turnNumber));
  if (![...printed].some(n => printed.has(n + 1))) return;
  const extended = tools.map(t => t.name !== 'guest' ? t : { ...t, description: t.description + '初次单独交给一人时，' + sameMeeting,
    parameters: { ...parameters, properties: { ...parameters.properties, also } } });
  if (fitsContent({ ...packet, tools: extended }, content, budget)) packet.tools = extended;
}

export function mixedIntroduction(person, content) {
  if (!person || person.prior) return false;
  const page = JSON.parse(content);
  if (!page.familiar?.length) return false;
  const first = [...page.history, ...(page.recalledHistory ?? [])].find(t => t.turnNumber === person.meeting.turnNumber);
  return first && piecesOf(first.story).length > 1;
}

// A page number and a literal quote can point in different directions. The
// quote is a lead for the writer, not permission to divert the message.
export function arrivalPortrait(part, cited, arrival, pages) {
  const { portrayal, excerpt } = part.args;
  if (!arrival || !part.frontView || !cited.guestReply || cited.via || cited.turnNumber >= arrival.turnNumber
    || !portrayal?.trim() || !portrayal.isWellFormed() || Object.keys(part.args).length !== 3) return;
  const matches = pages.filter(row => row.story?.includes(portrayal));
  const [page] = matches;
  if (matches.length !== 1 || page.turnNumber !== arrival.turnNumber || page.story !== arrival.story
    || page.story.indexOf(portrayal) !== page.story.lastIndexOf(portrayal)) return;
  return { ...part, args: { from: String(page.turnNumber), excerpt, portrayal }, candidateQuote: portrayal,
    priorReference: cited.turnNumber };
}

// A reply and the memory of who made it must agree on the very same
// introduction, including a silent addressee of a shared first greeting.
export function firstExchange(first, readPage, id, origin, throughTurn) {
  requireLwn(origin.revision === first.revision && origin.requestId === first.requestId
    && Number.isSafeInteger(origin.start) && origin.start >= 0 && origin.excerpt?.length
    && first.row.story.startsWith(origin.excerpt, origin.start) && Number.isSafeInteger(origin.grantTurn)
    && origin.grantTurn > first.row.turnNumber && origin.grantTurn <= throughTurn, 'LWN_STALE_SOURCE');
  const initial = readPage(origin.grantTurn);
  if (!initial) return;
  const reply = initial.performances.find(p => p.person?.id === id && isDeepStrictEqual(p.person.origin, origin));
  const present = initial.addressed?.some(p => p.id === id && isDeepStrictEqual(p.origin, origin));
  if (reply || present) return { initial, reply, present };
}

// The same published scene can be the beginning of several independent
// acquaintances. Only inspect its own addressable spans, never a cast list.
export function* originalExchanges(store, branchId, throughTurn, first, readPage) {
  const { turnNumber, story, guestReply, unconfirmed } = first.row;
  if (!story || unconfirmed || guestReply) return;
  const primary = rootKey(turnNumber);
  const head = guestPointer(store, branchId, { id: primary, turnNumber }, throughTurn);
  if (!head.prior) return;
  const ids = new Set([primary, ...piecesOf(story).map(p => primary + ':' + p.index)]);
  for (const id of ids) {
    const { direct } = id === primary ? head : guestPointer(store, branchId, { id, turnNumber }, throughTurn);
    if (!direct) continue;
    const latest = readPage(direct);
    const speaker = latest?.performances.find(p => p.person?.id === id)?.person;
    const origin = (speaker ?? latest?.addressed?.find(p => p.id === id))?.origin;
    if (!origin) continue;
    const grant = firstExchange(first, readPage, id, origin, direct);
    if (!grant) continue;
    const { initial, reply, present } = grant;
    // Follow only the actual first joint receipt. A second person in the
    // same paragraph need not be at any paragraph start. A silent first
    // addressee is a link to the receipt, not an extra line of dialogue.
    if (id === primary && present) for (const member of initial.addressed) {
      if (member.turnNumber === turnNumber && member.origin.grantTurn === origin.grantTurn
        && member.id === primary + ':' + member.origin.start) ids.add(member.id);
    }
    yield { id, origin, initial, reply, latest: speaker && direct !== origin.grantTurn ? latest : undefined };
  }
}

// People who once answered but are no longer reachable are easy to mistake
// for a new face. Show the writer a byline, never a target or a whereabouts.
export function pastPerformers({ store, work, budget }, { branchId, state }, { stage, tool, uniqueExcerpt }) {
  const used = new Map();
  const followUps = [];
  const byPacket = new WeakMap();
  const speakers = new WeakMap();
  function read(turnNumber, recipient) {
    const turn = store.readTurnByNumber({ branchId, turnNumber });
    if (!turn || turn.hiddenFromContext) return;
    checkSource(turn, work);
    requireLwn(turn.branchId === branchId && turn.turnNumber === turnNumber && turn.turnId
      && Number.isSafeInteger(turn.revision) && turn.trace.lwn.binding.experiment === 'preview', 'LWN_STALE_SOURCE');
    const receipt = playerReceipt(turn.inputText, turn.narrativeText);
    const signed = store.trustedStatements(turn);
    requireLwn(isDeepStrictEqual(signed.filter(r => r.actorId === receipt.actorId), [receipt]), 'LWN_STALE_SOURCE');
    let received;
    if (recipient) {
      const seen = store.readVisibleTurn({ branchId, turnNumber, viewer: { role: 'actor', actorId: recipient } });
      requireLwn(seen?.turnNumber === turnNumber && isDeepStrictEqual(signed.filter(r => r.actorId === recipient),
        [{ actorId: recipient, perceptionOnly: true, perceptions: seen.perceptions }]), 'LWN_STALE_SOURCE');
      if (!seen.perceptions.some(p => p.author === 'player' && ['action', 'speech'].includes(p.kind)
        && !p.via && (!p.shared || p.addressedToMe))) return;
      received = seen.perceptions;
    }
    const performances = [];
    const printed = printedVoices(turn);
    for (const row of turn.trace.lwn.sources) {
      if (row.origin !== 'story' || row.kind !== 'performance' || row.author === 'player') continue;
      const local = turn.trace.lwn.guestContacts?.find(p => p.id === row.author);
      if (!local && !work.nameOf(row.author)) continue;
      const text = turn.narrativeText.slice(row.start, row.end);
      if (text.trim() && row.receivers.includes(row.author) && signed.some(r => r.actorId === row.author
        && r.perceptions?.some(p => p.author === row.author && p.relation === 'own'
          && p.kind === 'performance' && p.excerpt === text))) {
        const credit = printed.find(p => p.author === row.author && p.start === row.start && p.end === row.end);
        performances.push({ actorId: row.author, text, ...(local && { local, from: credit?.from }),
          ...(!row.atOrigin && { site: row.locationId }) });
      }
    }
    const first = contactSource(turn.trace.lwn.sources);
    const remote = first?.remote && { actorId: first.receivers[0], home: first.remote.home };
    return { id: turn.turnId, revision: turn.revision, input: turn.inputText, story: turn.narrativeText, performances, remote,
      ...(recipient && { received }) };
  }
  function offer(packet, content, present, landing) {
    const view = JSON.parse(content);
    const eligible = new Set([...present, ...(view.apart ?? []).map(p => p.id), ...(view.approaching ?? []).map(p => p.id)]);
    const visible = new Map([...view.history, ...(view.recalledHistory ?? [])].map(row => [row.turnNumber, row]));
    const proofs = new Map(), familiar = [], voices = [], byline = new Map();
    const unanswered = [];
    function visiblePage(n) {
      if (!visible.has(n)) return;
      if (!proofs.has(n)) proofs.set(n, used.get(n) ?? read(n));
      const row = proofs.get(n);
      if (row) requireLwn(row.input === visible.get(n).input && row.story === visible.get(n).story, 'LWN_STALE_SOURCE');
      return row;
    }
    for (const [id, actor] of Object.entries(state.actors)) {
      const n = actor.lwnLastExchange;
      if (!n || eligible.has(id)) continue;
      const latest = visiblePage(n);
      const home = latest?.remote?.actorId === id && latest.remote.home;
      const original = home && visiblePage(home);
      const anchor = original?.performances?.length === 1 && original.performances[0].actorId === id;
      const row = anchor && !latest.performances.length ? original : latest;
      const own = row?.performances.filter(p => p.actorId === id);
      if (!own?.length) {
        // A silent receipt is not a byline. Follow only visible direct
        // receipts for this person; never walk past a newer reply.
        const arrival = state.lwnPrevious?.turnNumber;
        if (!latest || latest.remote || landing || state.lwnStop?.inTransit || !arrival
          || actor.lwnLastWitness >= arrival || !actor.locationId || actor.locationId === state.locationId
          || view.place !== state.lwnPlace || n <= (work.lifeStart ?? 0) + 1) continue;
        const receipts = [];
        let direct = n;
        while (direct > (work.lifeStart ?? 0) + 1) {
          const before = store.readTurnState({ branchId, turnNumber: direct - 1 });
          const prior = before?.actors[id]?.lwnLastExchange;
          if (!Number.isSafeInteger(prior) || prior <= (work.lifeStart ?? 0) || prior >= direct
            || before.locationId !== actor.locationId || before.lwnStop?.inTransit
            || before.lwnPrevious?.turnNumber > prior) break;
          const reply = visiblePage(prior);
          if (!reply || reply.remote || visible.get(prior).unconfirmed) break;
          receipts.push(direct);
          const ownReply = reply.performances.find(p => p.actorId === id);
          if (ownReply) {
            if (reply.performances.length === 1 && ownReply.site === actor.locationId) {
              unanswered.push({ id, receipts, spokeAt: prior });
            }
            break;
          }
          direct = prior;
        }
        continue;
      }
      const spokeAt = row === original ? home : n;
      const reference = { name: work.nameOf(id), spokeAt };
      familiar.push(reference);
      // The same addressee may be indicated by their in-person reply or
      // by the last message. Silence itself is never a spoken reply.
      if (anchor && !landing) byline.set(home, id);
      // This is the address of a particular former speaker in familiar.
      // A co-author still available here makes a bare page ambiguous too.
      const ambiguous = row.performances.some(p => p.actorId !== id);
      const eligibleHere = !landing || !latest.remote && landing(id, n);
      byline.set(spokeAt, ambiguous || !eligibleHere ? undefined : id);
      voices.push({ ...reference, passages: own.map(p => p.text) });
    }
    if (!familiar.length && !unanswered.length) return content;
    const meeting = landing ? [...byline.values()].some(Boolean) : state.lwnPrevious && view.place === state.lwnPlace;
    const system = packet.system + 'familiar 只是曾经亲自接过话的旧人。别从过场另造一个他，也别替他回答。确有另一个人可以照常初识。'
      + (landing && meeting ? '刚到约处就招呼旧人，用 guest 引他原来的 spokeAt 楼号，由本人决定他是否也到了。'
        : meeting ? '联系熟人、到约处等他或同路人在这一站赶上，用 guest 引他原来的 spokeAt 楼号，请原人核实。隔地的联络不等于到场。' : '');
    let candidate;
    if (unanswered.length) {
      const extra = unanswered.map(({ id, spokeAt }) => ({ name: work.nameOf(id), spokeAt }));
      const expanded = JSON.stringify({ ...view, familiar: [...familiar, ...extra] });
      if (fitsContent({ ...packet, system }, expanded, budget)) {
        candidate = expanded;
        for (const { id, receipts, spokeAt } of unanswered) {
          byline.set(spokeAt, id);
          for (const n of receipts) used.set(n, proofs.get(n));
        }
      }
    }
    if (!candidate) {
      if (!familiar.length) return content;
      candidate = JSON.stringify({ ...view, familiar });
      if (!fitsContent({ ...packet, system }, candidate, budget)) return content;
    }
    packet.system = system;
    byPacket.set(packet, voices);
    if (meeting) speakers.set(packet, byline);
    for (const [n, proof] of proofs) if (proof && (byline.has(n) || proof.remote)) used.set(n, proof);
    return candidate;
  }
  // A proposal to travel together cannot reach someone who isn't on this
  // road. Their earlier, signed exchange can identify a stop, not a passenger.
  function soloReturn(part) {
    const { name, args, frontView } = part;
    if (!frontView || !args?.toward || (name !== 'guest' && name !== 'handoff') || !stage.road
      || stage.arrival.companion || stage.arrival.companions?.length || stage.routeProof.followed?.length
      || stage.waiting.length || state.present.length || part.candidateQuote || args.together !== undefined) return;
    const view = JSON.parse(part.playerContent ?? frontView.messages[0].content);
    if (view.contacts.length || !uniqueExcerpt(view.inputText, args.excerpt)) return;
    const byline = speakers.get(frontView);
    const reference = name === 'handoff'
      ? view.familiar?.find(row => byline?.get(row.spokeAt) === args.actorId)?.spokeAt : args.from;
    if (!reference) return;
    const cited = guestPage(view, String(reference));
    if (!cited || (!guestReferences(cited).includes(reference) && !byline?.get(cited.turnNumber))) return;
    const address = name === 'guest' ? part.destinationFrom : args.from;
    if (address !== undefined && address !== String(cited.turnNumber)) return;
    delete view.draft;
    return oldSite({ ...part, playerContent: JSON.stringify(view) }, cited, { settingOnly: true, returning: true });
  }

  // An old reply may identify a place the player visited, never the current
  // whereabouts of its author. Only use a route already offered in this view.
  function oldSite(part, cited, { settingOnly = false, returning = false } = {}) {
    const { frontView, args } = part;
    if (!frontView || !cited?.turnNumber || cited.via || cited.unconfirmed || part.discardedDraft
      || args.via !== undefined || args.heard !== undefined || args.portrayal !== undefined || !returning && args.toward !== undefined) return;
    const view = JSON.parse(part.playerContent);
    if (!settingOnly && !uniqueExcerpt(view.inputText, args.excerpt)
      || view.departure && (stage.arrival?.companion || stage.arrival?.companions?.length)) return;
    const n = cited.turnNumber;
    const original = used.get(n) ?? read(n);
    if (!original || original.remote) return;
    requireLwn(original.input === cited.input && original.story === cited.story, 'LWN_STALE_SOURCE');
    const priorScene = () => {
      const at = store.readTurnState({ branchId, turnNumber: n });
      requireLwn(at?.turn === n && at.workId === work.revision, 'LWN_STALE_SOURCE');
      if (at.lwnStop?.inTransit) return;
      return at.locationId;
    };
    const site = settingOnly ? priorScene() : original.performances[0]?.site;
    if (!site || site === state.locationId || !settingOnly && !original.performances.every(p => p.site === site)) return;
    const named = view.arrivalOptions.find(row => row.locationId === site);
    if (!named && !cited.place) return;
    if (returning && args.toward !== (named?.locationId ?? cited.place)) return;
    const location = named ? { locationId: site } : { locationId: cited.place, from: String(n) };
    const previousMeeting = { turnNumber: n, place: named?.name ?? cited.place };
    delete view.draft;
    // A failed address can still point to a real place. In that case reuse
    // the undelivered turn's own viewpoint, never the suggested speech.
    const content = settingOnly ? undefined : JSON.stringify({ ...view, previousMeeting, offered: args.excerpt });
    const packet = { ...frontView, messages: [{ role: 'user', content }],
      system: 'previousMeeting 是玩家当时见过人的地点，不知道现在有谁。若 inputText 确实已独自回到那里，用 arrive。'
        + '只有想起、准备、同一栋楼、还在路上、与人同行或不确定就不选。不得用 offered 在找谁推定抵达。未确认时不写正文。',
      tools: [tool('arrive', '只逐字摘 inputText 中玩家已经回到该处的动作，后面的招呼留给新现场。', { excerpt: field })] };
    if (!settingOnly && !fitsContent(packet, content, budget)) return;
    used.set(n, original);
    function arrival(choice) {
      if (choice?.name !== 'arrive') return;
      const { excerpt } = choice.args;
      if (!uniqueExcerpt(view.inputText, excerpt) || returning && !args.excerpt.includes(excerpt)) return;
      if (settingOnly) requireLwn(priorScene() === site, 'LWN_STALE_SOURCE');
      const selectedStop = stage.select(location.locationId, excerpt, false, location.from, part.playerContent);
      if (selectedStop?.destinationId !== site) return;
      return { name: 'arrive', text: '', args: { ...location, excerpt }, selectedStop, playerContent: part.playerContent };
    }
    return { packet, arrival, details: { previousMeeting }, tools: packet.tools,
      instruction: '只有 inputText 明确已独自回到 previousMeeting 那个地方才用 arrive。停在门外、只提到旧人、打算去、邀请同行或不确定，不换场。否则写正文：' };
  }
  // The shared page identifies the speaker only. A later answer remains
  // the appointment anchor; an unanswered page cannot acquire a byline.
  function directChain(actorId, site, first, visible) {
    const actor = state.actors[actorId];
    const steps = [];
    let n = actor.lwnLastExchange;
    while (n >= first) {
      const page = visible.get(n);
      if (!page || page.unconfirmed || page.via) return;
      const row = read(n, actorId);
      if (!row || row.remote) return;
      requireLwn(row.input === page.input && row.story === page.story, 'LWN_STALE_SOURCE');
      const after = store.readTurnState({ branchId, turnNumber: n });
      if (after?.turn !== n || after.workId !== work.revision || after.locationId !== site
        || after.lwnStop?.inTransit || !after.present.includes(actorId) || after.actors[actorId]?.lwnLastWitness !== n
        || after.actors[actorId]?.locationId !== site || after.actors[actorId].lwnLastExchange !== n
        || after.lwnPrevious?.turnNumber > first) return;
      const reply = row.performances.find(p => p.actorId === actorId);
      if (reply && (reply.site !== site || n !== first && n !== actor.lwnLastExchange)) return;
      steps.push(row);
      if (n === first) return reply && steps;
      const before = store.readTurnState({ branchId, turnNumber: n - 1 });
      const prior = before?.actors[actorId]?.lwnLastExchange;
      if (!Number.isSafeInteger(prior) || prior >= n || before.turn !== n - 1 || before.workId !== work.revision
        || before.locationId !== site || before.lwnStop?.inTransit || before.lwnPrevious?.turnNumber > first
        || !before.present.includes(actorId) || before.actors[actorId].locationId !== site) return;
      n = prior;
    }
  }
  // A turn can have several authors. A visible passage identifies a speaker,
  // not a place, an audience, permission to read or a channel to use.
  async function distinguish(part, cited, selectOnly, visit) {
    const { frontView, args } = part;
    const copied = args.portrayal !== undefined;
    if (!frontView || cited.guestReply || cited.unconfirmed || part.discardedDraft
      || args.toward !== undefined || args.heard !== undefined) return;
    if (copied && (!cited.voices || args.via !== undefined || !args.portrayal.trim() || String(cited.turnNumber) !== args.from)) return;
    const n = cited.turnNumber;
    const view = JSON.parse(part.playerContent);
    const original = used.get(n) ?? read(n);
    if (!original?.performances.length) return;
    requireLwn(original.input === cited.input && original.story === cited.story, 'LWN_STALE_SOURCE');
    const voices = copied ? original.performances.filter(p => p.local) : original.performances;
    if (cited.voices?.includes(args.from)) {
      const voice = voices.find(p => p.from === args.from);
      requireLwn(voice, 'LWN_STALE_SOURCE');
      used.set(n, original);
      return voice;
    }
    const single = voices.length === 1;
    if (single && !voices[0].local && !args.via) return;
    // Use the same bylines and original passages the writer will compare.
    // A unique byline permits a choice, never a meeting by elimination.
    const split = !args.via && !voices.some(p => p.local) && voices.some(p => state.present.includes(p.actorId));
    const eligible = voices.some(p => p.local || !state.present.includes(p.actorId)
      && (state.actors[p.actorId]?.locationId || state.lwnAway?.includes(p.actorId)));
    if (!eligible) return;
    const passages = voices.map(({ actorId, text }, i) => ({ ref: String(i + 1), name: work.nameOf(actorId), text }));
    const { arrival } = stage;
    const continued = new Map();
    let visible;
    function absent({ actorId, site }, index) {
      const actor = state.actors[actorId];
      if (state.present.includes(actorId) || !actor) return false;
      if (actor.lwnLastExchange !== n) {
        if (arrival.companion || arrival.companions?.length || !site || site !== actor.locationId
          || site === state.locationId || actor.lwnLastWitness >= arrival.turnNumber
          || n <= (work.lifeStart ?? 0) || !(actor.lwnLastExchange > n)) return false;
        if (!continued.has(actorId)) {
          visible ??= new Map([...view.history, ...(view.recalledHistory ?? [])].map(row => [row.turnNumber, row]));
          const chain = () => directChain(actorId, site, n, visible);
          const initial = chain();
          if (initial) followUps.push(() => requireLwn(isDeepStrictEqual(chain(), initial), 'LWN_STALE_SOURCE'));
          continued.set(actorId, !!initial);
        }
        return continued.get(actorId);
      }
      if (!view.familiar?.some(p => p.spokeAt === n)) return false;
      if (!arrival.companion && !arrival.companions?.length) return true;
      if (arrival.companion === actorId || arrival.companions?.includes(actorId)
        || stage.waiting.includes(actorId) || view.apart?.some(p => p.id === actorId)) return false;
      const { name } = passages[index];
      return view.familiar.some(p => p.spokeAt === n && p.name === name)
        && !passages.some((p, i) => p.name === name && voices[i].actorId !== actorId);
    }
    if (split && (!arrival || arrival.turnNumber <= n || state.lwnStop?.inTransit || original.remote
      || !voices.some(absent))) return;
    used.set(n, original);
    if (single && !copied) return voices[0];
    const content = JSON.stringify({ inputText: view.inputText, offered: args.excerpt, then: cited.input, passages,
      ...(copied && { proposed: args.portrayal }) });
    const question = { ...frontView, messages: [{ role: 'user', content }],
      system: (copied ? 'proposed 是对旧稿的复述，不是初遇或新见闻。只可指回原来那位，若复述和原稿指向不同的人就答未确认。' : '')
        + '这一页里几个人都曾亲自接话。then 是当时的玩家输入，passages 是当时各人的原稿。'
        + '这一次 inputText、offered 找的是其中哪一位？能从眼前的话和旧事明确区分时，用 speaker 指向那一段。'
        + '只在提到、想起、找别人、同名难辨或不确定，直接说未确认。只辨人，不写正文，不判断能否联系或到场。',
      tools: [tool('speaker', '这一段是要找的本人当时的言行。', { ref: { ...field, enum: passages.map(p => p.ref) } })] };
    let check = question;
    if (visit) {
      const { packet } = visit;
      const both = JSON.stringify({ ...JSON.parse(packet.messages[0].content), then: cited.input, passages });
      const joint = { ...packet, messages: [{ role: 'user', content: both }], tools: [...packet.tools, ...question.tools],
        system: packet.system + '如果没有换场，才辨认这次只找哪一个人。' + question.system };
      if (fitsContent(joint, both, budget)) check = joint;
    }
    if (check === question && !fitsContent(question, content, budget)) return null;
    const choice = await selectOnly(check);
    if (visit && choice?.name === 'arrive') return { arrival: visit.arrival(choice) ?? null };
    const index = passages.findIndex(p => p.ref === choice?.args.ref);
    const voice = voices[index];
    if (split && voice && !absent(voice, index)) return null;
    return voice && copied ? { ...voice, reselected: true } : voice ?? null;
  }
  function exchanges(first, readPage) {
    return originalExchanges(store, branchId, state.turn, first, readPage);
  }
  // The first and second passes must be able to point at the same people.
  // During identification a group byline carries just its own printed span,
  // not somebody else's reply or proof that anyone is still at this place.
  function jointReplies(page) {
    const n = page.turnNumber;
    const original = used.get(n) ?? read(n);
    requireLwn(original && page.story === original.story && page.input === original.input, 'LWN_STALE_SOURCE');
    const byline = new Map(original.performances.filter(p => p.from).map(p => [p.from, p]));
    used.set(n, original);
    return page.voices.map((voice, i) => {
      const speaker = byline.get(voice);
      const firstExchange = page.voiceOrigins?.[i];
      requireLwn(speaker?.local && firstExchange !== undefined && exchangeByline(speaker.local.origin) === firstExchange,
        'LWN_STALE_SOURCE');
      return { turnNumber: n, voice, firstExchange, story: speaker.text, place: page.place, via: page.via };
    });
  }
  function verify() {
    for (const [n, original] of used) requireLwn(isDeepStrictEqual(read(n), original), 'LWN_STALE_SOURCE');
    for (const verify of followUps) verify();
  }
  // A second joint question may point at the page of answers, without
  // requiring any of the people to have spoken to the player alone first.
  async function group(part, page, selectOnly) {
    const { from, together, excerpt } = part.args;
    const n = page.turnNumber;
    const original = used.get(n) ?? read(n);
    if (!original || String(n) !== from || !together.trim()) return;
    requireLwn(page.story === original.story && page.input === original.input, 'LWN_STALE_SOURCE');
    const passages = original.performances.filter(p => p.from && page.voices.includes(p.from))
      .map(p => ({ ref: p.from, text: p.text }));
    if (passages.length < 2) return;
    const { inputText, place } = JSON.parse(part.playerContent);
    const content = JSON.stringify({ inputText, place, together, excerpt, then: page.input, passages });
    const packet = { ...part.frontView, messages: [{ role: 'user', content }],
      system: '这些人曾在同一页各自开口。这次玩家真在当面对其中几位说 excerpt 吗？together 是这次的提议，不是旧页所有人。'
        + '只选原来提议且现在共同听到的各位。有人不在、弄不清指谁、有别人的私话或说的不是这几位，都答未确认。不补听、代写或替换。',
      tools: [tool('address', '按接话顺序选择原稿的 ref。', { passages: { type: 'array', uniqueItems: true,
        minItems: 2, items: { ...field, enum: passages.map(p => p.ref) } } })] };
    if (!fitsContent(packet, content, budget)) return;
    used.set(n, original);
    const reply = await selectOnly(packet);
    const selected = reply?.args.passages;
    if (reply?.name !== 'address' || !selected || selected.length < 2 || new Set(selected).size !== selected.length
      || !selected.every(ref => passages.some(p => p.ref === ref))) return;
    return { name: 'address', args: { speakers: selected.map(ref => 'guest:' + ref), excerpt }, playerContent: part.playerContent };
  }
  return { offer, verify, exchanges, jointReplies, distinguish, group, oldSite, soloReturn,
    voices: packet => byPacket.get(packet), speaker: (packet, n) => speakers.get(packet)?.get(n) };
}

// A failed encounter may explain a reference, but is not a source of
// identity or experience. Only point back to an earlier, visible original;
// resolveGuest will still validate that source and the actual location.
export async function previousEncounter(part, budget, perform, tool) {
  const { from, excerpt, heard, toward } = part.args;
  if (!part.portraitView) return;
  const view = JSON.parse(part.playerContent);
  const pages = [...view.history, ...(view.recalledHistory ?? [])];
  const scene = pages.find(p => String(p.turnNumber) === from);
  if (!scene?.unconfirmed) return;
  if (heard !== undefined || toward !== undefined || !excerpt.trim()
    || !view.inputText.includes(excerpt) || view.inputText.indexOf(excerpt) !== view.inputText.lastIndexOf(excerpt)) return null;
  const original = pages.filter(p => p.turnNumber > 0 && p.turnNumber < scene.turnNumber && !p.unconfirmed);
  if (!original.length) return null;
  // Leave room for the original material; do not repeat a rejected quote.
  delete view.draft;
  const content = JSON.stringify({ ...view, unresolved: { from, excerpt } });
  const packet = { ...part.portraitView, messages: [{ role: 'user', content }],
    system: '接着 inputText 写眼前场景，留在原地，不替任何人回答、不说明写作过程。unresolved 曾经没交到本人手里，不能给这个人补经历。'
      + '若认得玩家这次找的是哪位即兴相识，可不写正文，用 guest 回到过场之前有 guestReply 的楼，或当初第一次遇见他时只属于他的原文。'
      + '若是固定人物、同名难辨或没有依据，只写自然的环境与过渡。',
    tools: [tool('guest', '只指出已见的原楼 from。初遇另摘本人确切原段 portrayal；本人已接话的楼不再摘。',
      { from: field, portrayal: field }, ['from'])] };
  if (!fitsContent(packet, content, budget)) return null;
  const choice = await perform(packet, true);
  if (choice.text) return { text: choice.text };
  const page = choice.name && original.find(p => String(p.turnNumber) === choice.args.from);
  if (!page || (page.guestReply ? choice.args.portrayal !== undefined : !choice.args.portrayal?.trim())) return null;
  return { args: { ...choice.args, excerpt } };
}

// A greeting can be the second half of a return visit. The old speaker
// supplies a place to check, never proof of arrival or present-day contact.
export function revisitBeforeGreeting(ports, stage, part, cited, tool, lastSite) {
  const looking = part.name === 'expect';
  const { portrayal, toward, heard, via } = part.args;
  const from = looking ? String(cited.turnNumber) : part.args.from;
  if (!part.frontView || !cited.place || cited.via || cited.unconfirmed || part.discardedDraft
    || heard !== undefined || via !== undefined || toward !== undefined) return;
  // The stop belongs to the player's page, not to a quotation about its
  // occupants. Never show the proposed portrait here or carry it across.
  const scene = !cited.guestReply && !(looking && cited.voices);
  if (scene) {
    if (!cited.story?.trim() || !portrayal?.trim() || !portrayal.isWellFormed()) return;
  } else if (portrayal !== undefined) return;
  const view = JSON.parse(part.playerContent);
  delete view.draft;
  if (view.departure && (stage.arrival?.companion || stage.arrival?.companions?.length)) return;
  const destination = stage.select(cited.place, '', false, from, part.playerContent);
  if (!destination?.revisit) return;
  omitUnconfirmedStories(view);
  if (looking) {
    if (destination.destinationId !== lastSite || scene) return;
    const previousMeeting = { turnNumber: cited.turnNumber, place: cited.place };
    const content = JSON.stringify({ ...view, previousMeeting });
    const packet = { ...part.frontView, messages: [{ role: 'user', content }],
      system: '先看自己的脚步。previousMeeting 是以前见过这个人的地方，不证明他现在还在。'
        + '只有 inputText 明确已独自回到那里才用 arrive。原地等人、想去、还在路上、去另一处或拿不准都不算。不写正文。',
      tools: [tool('arrive', '只逐字摘玩家已回到 previousMeeting 的动作。不带人，不递话。', { excerpt: field })] };
    if (!fitsContent(packet, content, ports.budget)) return;
    return { packet, arrival(choice) {
      if (choice?.name !== 'arrive' || !arrivalExcerpt(view.inputText, choice.args.excerpt)) return;
      return { name: 'arrive', args: { locationId: cited.place, from, excerpt: choice.args.excerpt },
        selectedStop: destination, looking: true, playerContent: part.playerContent };
    } };
  }
  const offered = part.args.excerpt;
  const content = JSON.stringify({ ...view, previousMeeting: { turnNumber: cited.turnNumber, place: cited.place }, offered });
  const instruction = scene
    ? 'previousMeeting 是以前到过的场景。旧页里的人影和 offered 都不能证明谁还在那里。只核这次有没有回到同一处，别传话。'
    : 'offered 还没递出。previousMeeting 是上次与他接触的地点，不保证他还在。若到达后还当面与本人说话或互动，可另交后话。';
  const packet = { ...part.frontView, messages: [{ role: 'user', content }],
    system: instruction + '只按 inputText 和来路看玩家的实际脚步。认准上次见面处，看在那里做过的事，街名、门面和店名可以不同。回那里只填抵达原话，不要重填地名或楼号。'
      + (scene ? '' : '若是独自到了另外一处赴约或等人，选实际到达的地点，不传话，不假定对方到场。')
      + '只引用实际抵达的动作。只有打算、原地等候、想起、路过、朝那边走、与人同行或认不准，答未确认。不写正文。',
    tools: [tool('arrive', 'excerpt 只摘 inputText 中实际抵达的动作。'
      + (scene ? '' : '回到 previousMeeting 只填 excerpt，可另填 greeting 摘 offered 中抵达后给本人的连续原话；不填 locationId 和 from。仅到另一地点才填 excerpt 中的地名 locationId，若也是旧址，from 填那处的旧楼号。来路始终不填。'),
    scene ? { excerpt: field } : { excerpt: field, greeting: field, locationId: field, from: field }, ['excerpt'])] };
  if (!fitsContent(packet, content, ports.budget)) return;
  const arrival = decision => greetOnArrival(decision, part, cited, view);
  // Establish the player's step separately from the name of the venue.
  // A different name can denote the same counter. Conversely, a valid new
  // destination must not be ruled out just because the keeper is familiar.
  async function recognise(decision, selectOnly) {
    const proposed = arrival(decision);
    const { excerpt: movement, locationId, from: ref, greeting } = decision.args;
    if (destination.revisit.via || !arrivalExcerpt(view.inputText, movement)) return proposed;
    const pages = [...view.history, ...(view.recalledHistory ?? [])];
    if (ref !== undefined && pages.some(p => String(p.turnNumber) === ref)) return proposed;
    // There is no second address. A stray origin cannot select a page,
    // confirm a return or deliver a proposed greeting. Ask about the one
    // verified destination from the original view, without the failed draft.
    if (locationId === undefined && ref !== undefined) {
      if (!ref.trim() || !ref.isWellFormed() || ref.includes('\0') || /^\d+$/u.test(ref.trim())
        || ports.work.reservedSite(ref) || pages.some(p => p.place === ref && ref !== view.place || p.voices?.includes(ref))) return;
      const check = { ...packet, system: '只根据 inputText、脚下的 place 和 previousMeeting 当时的现场，确认玩家是否已经独自回到那一处。'
        + '回到能当面接触的地方才用 arrive。另有目的地、隔着一段路、只是招呼、等人或不确定，答未确认。不写故事。',
        tools: [tool('arrive', 'excerpt 逐字摘抵达的动作。此后还在和旧人当面说话，才用 greeting 从 offered 逐字摘本人可感知的后话。',
          { excerpt: field, greeting: field }, ['excerpt'])] };
      if (!fitsContent(check, content, ports.budget)) return;
      const choice = await selectOnly(check);
      if (choice?.name === 'arrive' && choice.args.excerpt === movement) return arrival(choice);
      return;
    }
    if (greeting !== undefined || !locationId?.trim() || !movement.includes(locationId)
      || locationId === view.place || ports.work.reservedSite(locationId)
      || pages.some(p => p.place === locationId && p.place !== cited.place)) return proposed;
    if (proposed && !pages.some(p => p.turnNumber && !p.unconfirmed && !p.via && p.story.includes(locationId))) return proposed;
    const previousMeeting = { turnNumber: cited.turnNumber, place: cited.place };
    const question = JSON.stringify({ ...view, movement, previousMeeting });
    const tools = [tool('arrive', '这一步已经回到原来那一处。', {})];
    if (proposed) tools.push(tool('new_place', '这一步确实到了另一处新地方。', {}));
    const check = { ...part.frontView, messages: [{ role: 'user', content: question }], tools,
      system: '只核玩家的脚步。结合 movement 和 previousMeeting 当时的现场，确实已独自回到那一处才用 arrive。'
        + '街道、店铺和铺面叫法可能有别。提及、打算、还在屋外或不能确定都只答未确认。不选人，不传话，不写正文。' };
    if (!fitsContent(check, question, ports.budget)) return;
    const choice = await selectOnly(check);
    if (choice?.name === 'new_place') return proposed;
    if (choice?.name === 'arrive') return { name: 'arrive', args: { locationId: cited.place, excerpt: movement, from },
      selectedStop: destination, playerContent: part.playerContent };
  }
  return { packet, arrival, ...(!scene && { recognise }) };
}

function arrivalExcerpt(text, excerpt) {
  return excerpt?.trim() && excerpt.isWellFormed() && text.includes(excerpt)
    && text.indexOf(excerpt) === text.lastIndexOf(excerpt);
}

function greetOnArrival(decision, part, cited, view) {
  const { from, excerpt: offered } = part.args;
  const { excerpt } = decision.args;
  if (!arrivalExcerpt(view.inputText, excerpt)) return;
  // The appointment can be at a third site. Never carry the proposed
  // recipient or greeting across this independent solo crossing.
  const { locationId, from: stop } = decision.args;
  if (locationId !== undefined || stop !== undefined) {
    if (!locationId?.trim() || !excerpt.includes(locationId) || decision.args.greeting !== undefined
      || locationId === cited.place || locationId === view.place) return;
    const prior = [...view.history, ...(view.recalledHistory ?? [])].filter(p => p.place === locationId);
    if (stop === undefined ? prior.length : !prior.some(p => String(p.turnNumber) === stop && !p.via
      && (!p.unconfirmed || p.arrivedHere))) return;
    return { name: 'arrive', args: { locationId, excerpt, from: stop }, playerContent: part.playerContent };
  }
  const visit = { name: 'arrive', args: { from, excerpt, locationId: cited.place }, playerContent: part.playerContent };
  if (decision.args.greeting !== undefined) {
    const { greeting } = decision.args;
    const start = view.inputText.indexOf(excerpt) + excerpt.length;
    // Do not clip a delivery in code. The writer may only narrow its own
    // proposal to a unique utterance after the verified movement.
    const valid = greeting.trim() && greeting.isWellFormed() && offered.includes(greeting)
      && view.inputText.indexOf(greeting) >= start && view.inputText.indexOf(greeting) === view.inputText.lastIndexOf(greeting);
    visit.greeting = valid ? { from, excerpt: greeting } : null;
  }
  return visit;
}

// Retain pre-existing primary keys. If a second independent speaker was
// explicitly identified in the same scene, their own paragraph locates them.
export function validPortrait(guest, readFirst) {
  const base = rootKey(guest.turnNumber);
  if (guest.id === base) return true;
  const origin = guest.origin;
  if (!Number.isSafeInteger(origin?.start) || origin.start < 0) return false;
  if (guest.id === base + ':' + origin.start) return true;
  // The key reserves a paragraph, not all the text inside it. Recover its
  // boundary from the original instead of storing a second editable offset.
  const first = readFirst(guest.turnNumber);
  if (!first || first.hiddenFromContext || first.turnNumber !== guest.turnNumber || first.revision !== origin.revision
    || first.trace?.submitRequestId !== origin.requestId || !first.narrativeText.startsWith(origin.excerpt, origin.start)) return false;
  const piece = piecesOf(first.narrativeText).find(p => p.index < origin.start && origin.start < p.index + p[0].length);
  return !!piece && guest.id === base + ':' + piece.index;
}

// The page's first joint receipt is the index for mid-paragraph addresses.
// Its members still have to resolve through their own latest signed turn.
function jointOriginal(store, work, first, turn, primary) {
  const { origin, turnNumber, id } = primary;
  const grant = { branchId: turn.branchId, turnNumber: origin.grantTurn };
  const receipt = turn.turnNumber === origin.grantTurn ? turn : store.readTurnByNumber(grant);
  if (!receipt || receipt.hiddenFromContext) return;
  checkSource(receipt, work);
  const group = receipt.trace.lwn;
  requireLwn(receipt.branchId === grant.branchId && receipt.turnNumber === origin.grantTurn
    && origin.grantTurn > turnNumber && origin.grantTurn <= turn.turnNumber && origin.grantSlot === 1
    && group.guestContacts?.[0]?.id === id && group.guestContacts.length > 1, 'LWN_STALE_SOURCE');
  checkGuestReceipt(group, primary, store.readTurnState(grant)?.locationId);
  for (const [index, person] of group.guestContacts.entries()) {
    const part = person.origin;
    requireLwn(person.turnNumber === turnNumber && part?.grantTurn === origin.grantTurn && part.grantSlot === index + 1
      && part.requestId === origin.requestId && part.revision === first.revision && part.excerpt?.length
      && Number.isSafeInteger(part.start) && part.start >= 0 && first.narrativeText.startsWith(part.excerpt, part.start)
      && (index === 0 || person.id === id + ':' + part.start), 'LWN_STALE_SOURCE');
  }
  return receipt;
}

export function portraitKey({ store, work }, branch, first, quote, reference, approved, slot) {
  const { branchId, state } = branch;
  const { turnNumber, narrativeText: story } = first;
  const id = rootKey(turnNumber);
  if (reference) {
    requireLwn(reference.turnNumber === turnNumber && validPortrait(reference, () => first), 'LWN_STALE_SOURCE');
    return { id: reference.id };
  }
  if (!quote || !story.includes(quote)) return { id };
  const primary = { id, turnNumber };
  const { prior } = guestPointer(store, branchId, primary, state.turn);
  if (!prior) {
    // Only the first recipient takes the original page key. Everyone else
    // uses the start of their own original in the joint receipt.
    if (slot > 1) return { id: id + ':' + story.indexOf(quote) };
    return { id };
  }
  const key = { branchId, turnNumber: prior };
  const turn = store.readTurnByNumber(key);
  if (!turn || turn.hiddenFromContext) return;
  checkSource(turn, work);
  const data = turn.trace.lwn;
  const old = contactFor(data, id);
  const origin = old?.origin;
  requireLwn(turn.branchId === branchId && turn.turnNumber === prior && data?.binding?.experiment === 'preview'
    && old?.id === id && old.turnNumber === turnNumber && origin?.requestId === first.trace.submitRequestId
    && origin.revision === first.revision && story.slice(origin.start, origin.start + origin.excerpt.length) === origin.excerpt,
  'LWN_STALE_SOURCE');
  if (origin.excerpt.includes(quote)) return { id };
  const start = story.indexOf(quote), end = start + quote.length;
  const pieces = piecesOf(story);
  const selected = pieces.filter(p => p.index < end && start < p.index + p[0].length);
  const firstPiece = selected[0], last = selected.at(-1);
  if (!firstPiece) return;
  const touches = part => selected.some(p => p.index < part.start + part.excerpt.length && part.start < p.index + p[0].length);
  let shared;
  if (origin.grantSlot !== undefined) {
    shared = jointOriginal(store, work, first, turn, old);
    if (!shared) return;
    const group = shared.trace.lwn.guestContacts;
    const owners = group.filter(({ origin: part }) => start >= part.start && end <= part.start + part.excerpt.length);
    if (owners.length) {
      const [member] = owners;
      requireLwn(owners.length === 1 && guestPointer(store, branchId, member, state.turn).prior >= origin.grantTurn,
        'LWN_STALE_SOURCE');
      return { id: member.id };
    }
    if (group.some(person => touches(person.origin))) return;
  } else if (touches(origin)) return;
  // A later reference may quote only the last sentence of a response.
  // Inspect possible starts on this one page, never every person or turn.
  // No second identity may cover a piece of an already signed response.
  let owner;
  for (const piece of pieces) {
    if (piece.index >= end) break;
    const other = { id: id + ':' + piece.index, turnNumber };
    const { prior: n } = guestPointer(store, branchId, other, state.turn);
    if (!n) continue;
    const at = { branchId, turnNumber: n };
    const previous = store.readTurnByNumber(at);
    if (!previous || previous.hiddenFromContext) return;
    checkSource(previous, work);
    const contact = contactFor(previous.trace.lwn, other.id);
    const source = contact?.origin;
    requireLwn(previous.branchId === branchId && previous.turnNumber === n && contact?.turnNumber === turnNumber
      && previous.trace.lwn.binding.experiment === 'preview' && contact.id === other.id
      && source?.requestId === first.trace.submitRequestId && source.revision === first.revision
      && Number.isSafeInteger(source.start) && source.start >= piece.index && source.start < piece.index + piece[0].length
      && source.excerpt?.length && story.startsWith(source.excerpt, source.start), 'LWN_STALE_SOURCE');
    const until = source.start + source.excerpt.length;
    if (until <= firstPiece.index) continue;
    if (owner || start < source.start || end > until) return;
    checkGuestReceipt(previous.trace.lwn, contact, store.readTurnState(at)?.locationId);
    owner = other.id;
  }
  if (!owner && !(approved && start >= firstPiece.index && end <= last.index + last[0].length)) return;
  const locationId = store.readTurnState(key)?.locationId;
  checkGuestReceipt(data, old, locationId);
  return { id: owner ?? id + ':' + firstPiece.index, verify() {
    requireLwn(isDeepStrictEqual(turn, store.readTurnByNumber(key))
      && (!shared || isDeepStrictEqual(shared, store.readTurnByNumber({ branchId, turnNumber: origin.grantTurn })))
      && prior === guestPointer(store, branchId, primary, state.turn).prior
      && locationId === store.readTurnState(key)?.locationId, 'LWN_STALE_SOURCE');
  } };
}

// Only the page immediately preceding this confirmed landing can supply
// the introduction: the last page of the journey or a signed solo scene.
export function atThreshold(edge, page, locationId, revision) {
  return edge?.origin === 'arrival' && edge.afterPage === page.turn
    && (page.lwnStop?.inTransit === true || Number.isSafeInteger(revision) && edge.sceneRevision === revision)
    && edge.locationId === page.locationId && landedBefore(edge, locationId);
}

// Group actual exchanges, not names or passages in which a bystander
// mentioned someone. A group is just a different view of the same pages.
function previousSpeakers(rows) {
  const bySpeaker = new Map();
  const chronological = rows.toSorted((a, b) => a.turnNumber - b.turnNumber);
  for (const { turnNumber, voice, firstExchange, input, story, place, via } of chronological) {
    const key = firstExchange ?? 'page:' + turnNumber;
    const person = bySpeaker.get(key) ?? { exchanges: [] };
    person.spokeAt = voice ?? turnNumber;
    person.exchanges.push({ turnNumber, voice, place, input, story, via });
    bySpeaker.set(key, person);
  }
  return [...bySpeaker.values()].sort((a, b) => b.exchanges.at(-1).turnNumber - a.exchanges.at(-1).turnNumber);
}

// The first writer may point into a page instead of typing it out again.
// This returns literal spans only; it never infers speakers from prose.
export async function choosePortrait(ports, branch, locationId, part, selectOnly, tool, alternatives, { past, archive, entry }) {
  const { store, work, budget } = ports;
  const { from, excerpt, heard, toward } = part.args;
  if (!part.portraitView || (!part.candidateQuote && toward !== undefined)) return;
  const firstOnly = part.firstAppearance || (heard !== undefined && !part.candidateQuote);
  const view = JSON.parse(part.playerContent);
  const visible = [...view.history, ...(view.recalledHistory ?? [])];
  const seen = visible.find(row => row.turnNumber > 0 && String(row.turnNumber) === from);
  if (!seen || seen.guestReply || !seen.story || !excerpt?.trim()) return;
  const { branchId, state: present } = branch;
  const doorstep = entry?.origin === 'arrival' && entry.afterPage === seen.turnNumber;
  if (doorstep && (heard !== undefined || toward !== undefined)) return;
  function read(page = seen) {
    const key = { branchId, turnNumber: page.turnNumber };
    const turn = store.readTurnByNumber(key);
    if (!turn || turn.hiddenFromContext) return;
    const state = store.readTurnState(key);
    checkSource(turn, work);
    const data = turn.trace.lwn;
    requireLwn(turn.branchId === key.branchId && turn.turnNumber === key.turnNumber && turn.turnId
      && Number.isSafeInteger(turn.revision) && state?.turn === key.turnNumber && state.workId === work.revision
      && turn.inputText === page.input && turn.narrativeText === page.story && data.binding.experiment === 'preview',
    'LWN_STALE_SOURCE');
    const receipt = playerReceipt(page.input, page.story);
    requireLwn(isDeepStrictEqual(store.trustedStatements(turn).filter(r => r.actorId === receipt.actorId), [receipt]), 'LWN_STALE_SOURCE');
    const front = foregroundScene(data);
    if ((doorstep && !atThreshold(entry, state, locationId, turn.revision))
      || !front || front.page.locationId !== state.locationId) return;
    return { turn, here: doorstep || state.locationId === locationId, end: front.page.end, single: !front.sight && !front.page.whileWaiting,
      threshold: atThreshold(entry, state, locationId, turn.revision) };
  }
  const original = read();
  if (!original) return;
  const together = part.args.together;
  const arrival = present.lwnPrevious?.turnNumber;
  if (together !== undefined && (!together.trim() || !together.isWellFormed()
    || (!doorstep && seen.turnNumber < (arrival ?? 0)))) return;
  const signed = turnNumber => guestPointer(store, branchId, { id: rootKey(turnNumber), turnNumber }, present.turn).prior;
  const prior = signed(seen.turnNumber);
  if (firstOnly && prior) return;
  // A distant, unclaimed description is neither an identity nor an address.
  // Let the writer point at a first encounter here instead. Do not carry a
  // quotation, a past listener or a speaker across the change of venue.
  const elsewhere = !original.here;
  let pages = [{ page: seen, end: original.end }];
  if (elsewhere) {
    if (!part.frontView || prior || firstOnly || part.priorReference || part.candidateQuote || part.discardedDraft
      || together !== undefined || heard !== undefined || toward !== undefined || part.args.via !== undefined
      || locationId !== present.locationId || present.lwnStop?.inTransit || !arrival || seen.turnNumber >= arrival) return;
    pages = visible.flatMap(page => {
      if (page.turnNumber < arrival || !page.story?.trim() || page.unconfirmed || page.guestReply || page.voices || page.via) return [];
      const face = read(page);
      return face?.here && !signed(page.turnNumber) ? [{ page, end: face.end }] : [];
    });
    alternatives = [];
  }
  const pieces = pages.flatMap(({ page, end }) => piecesOf(page.story.slice(0, end))
    .map(match => ({ page, text: match[0], start: match.index })));
  if (!pieces.length) return;
  const source = pieces.map(({ page, text }, i) => ({ ref: String(i + 1), text, ...(elsewhere && { turnNumber: page.turnNumber }) }));
  if (doorstep) alternatives = [];
  if (doorstep || (prior && heard === undefined && toward === undefined)) {
    const proposed = originalPassage(seen.story.slice(0, original.end), part.args.portrayal);
    if (proposed?.trim() && seen.story.indexOf(proposed) === seen.story.lastIndexOf(proposed)) {
      part = { ...part, candidateQuote: proposed };
    }
  }
  const includeGroup = !firstOnly && !part.priorReference && together === undefined;
  const replies = visible.flatMap(page => {
    if (page.guestReply) return [page];
    return includeGroup && page.voices?.length ? past.jointReplies(page) : [];
  });
  let addresses = replies.map(row => row.voice ?? String(row.turnNumber));
  // A byline can point to a former speaker without granting a meeting.
  // Only the original view can supply that person's unambiguous address.
  const old = !doorstep && !firstOnly && !part.priorReference && part.frontView && !part.discardedDraft
    && heard === undefined && toward === undefined && together === undefined
    ? (view.familiar ?? []).filter(p => past.speaker(part.frontView, p.spokeAt)
      && visible.some(row => row.turnNumber === p.spokeAt)) : [];
  const canRecognise = !firstOnly && !part.priorReference && (old.length || replies.length);
  const contrast = part.priorReference || view.familiar?.length && pieces.length > 1;
  const introduce = elsewhere || contrast || doorstep ? 'new_person' : 'guest';
  const packet = { ...part.portraitView,
    system: '你是刚才写现场的人。这次交接还没送达。请看已经发表的 source；刚才复述的旧稿不作为证据。'
      + (doorstep ? '眼下已经落脚。只选上页就在 place 的那位陌生人。路上擦肩的人、同行者、先前认识的人或不确定在这里的人不要选；不补听来路。' : '')
      + (elsewhere ? '刚才指到的是另一处的叙述，没有给任何人交话。source 只列这次停留里的现场。只有眼下确实是第一次交给这一位，才用 new_person 指出同一楼里的本人原段，不搬来别处的人或记忆。' : '')
      + (canRecognise ? '先辨人：replies 每项是一位旧相识，都有他亲自接过的原话。不论前一句是谁写的，接着做一件事、换了地点、换了称呼，也可能还是那个人。'
        + (old.length ? 'familiar 里也有可指认的旧人。' : '')
        + '认出就用 continue_guest 指他的 spokeAt，去向和是否见到另行核实。不能仅凭称呼、职业或相似语气认人。'
        : contrast ? '熟人、转述、仅提及或有歧义的答未确认。' : '')
      + (alternatives.length ? '若是先前分别的人，别另认新人。handoff 交原人；若玩家确已到达，先用可用的 arrive。' : '')
      + (firstOnly ? '原页只是线索。只在这一次明确对着原页上的一位新相识、能单独指出本人时选择。只交本次 excerpt，不补以前的听闻。' : '')
      + '只有确实另一个人，才从 source 指出只属于他的原段，保留他自己的介绍和承诺。朗读、转述或旁人故事里的人不因此在场。不要把玩家、同伴或旁人的言行塞给他。'
      + (prior ? '这一页已有独立接话的人；仅当问的是另一个人，才能指出只属于那个人的连续原段。' : '')
      + '没有这个人、认不准或夹有他人私事，答未确认。不写正文。',
    tools: [tool(introduce, part.candidateQuote
      ? '确认 proposed 里的新相识。只属于他就直接确认。若横跨多人，first 到 last 只选其中属于他的连续段号。'
      : '初次认识的另一位。first 选这人的起始段 ref，连续几段都属于他才补 last。不要摘录旧相识的新动作。',
    { first: field, last: field }, part.candidateQuote ? [] : ['first']), ...alternatives] };
  if (part.candidateQuote) packet.system += 'proposed 已经是从这页初遇摘出的原文。不能扩大或改选别处。';
  if (part.priorReference) {
    packet.system += '先前的页号指向 replies 中第' + part.priorReference + '楼的旧人，摘录却出自刚刚抵达的现场。'
      + '只有玩家此刻确实对 proposed 里的另一位新人说 excerpt，才用 new_person。指的是旧人、只是转述或拿不准就答未确认。';
  } else if (canRecognise) {
    const references = [...old.map(p => String(p.spokeAt)), ...addresses];
    const continuation = tool('continue_guest', '认出原来那位，from 选他亲自接过话的楼。只认人，不因此获得这次的话。',
      { from: { ...field, enum: [...new Set(references)] } });
    packet.tools.unshift(continuation);
  }
  const context = { inputText: view.inputText, place: doorstep ? entry.destination : view.place, excerpt, source, proposed: part.candidateQuote,
    contacts: view.contacts, apart: view.apart, approaching: view.approaching, familiar: view.familiar,
    ...(replies.length && { replies: previousSpeakers(replies) }),
    ...(alternatives.length && { unresolved: excerpt, arrivalOptions: view.arrivalOptions, lastPerformanceBy: view.lastPerformanceBy }) };
  if (replies.some(row => row.voice)) {
    packet.system += '合演中只列每个人自己的原段。指他时照写 spokeAt（如 8.2），不能用整页代替。';
  }
  if (together !== undefined) {
    context.together = together;
    packet.system = '只核对当面共同收到 excerpt 的人。以玩家 inputText 和已发表的 source 为准，together 只是提议。'
      + '玩家确实对这几位共同说了这段话，且每个人都还在眼前，才用 address。每人指出只属于自己的言行。几个人可以写在同一段里。'
      + '只选这页亲自出现的人；曾在此页相识的仍是原人。不能把其他地方的旧人或仅被提到的人当作在场。'
      + '若人数或身份不清、同一人、认不出独立原段、夹了他人私事或其中有人没听到，直接答未确认。不写正文。';
    packet.tools = [tool('address', '按接话顺序二选一：各占一整段用 passages 填各人的 ref；写在同段或只占一部分用 quotes，每人摘一句能认出本人的连续原文。不要重叠、改写或带上旁人的事。',
      { passages: { type: 'array', items: { ...field, enum: source.map(row => row.ref) } },
        quotes: { type: 'array', items: field } }, [])];
  }
  // A group reply is not a single guestReply. Let the writer identify
  // its members without having to transcribe a previous paragraph again.
  const people = prior && !firstOnly && !part.priorReference && !doorstep
    && archive?.introduced(seen.turnNumber);
  let candidates;
  if (people?.length) {
    const group = together !== undefined;
    const system = packet.system + (group
      ? 'acquaintances 是本页已分别接过话的人。用 passages 选他们各自的 ref 即可，不重抄或拆分旧稿；不能确定的人不猜。'
      : '同页的 acquaintances 已经接过话。即使后面另有他的动作，还是本人就用 speaker 选 ref；只有确实另一个人才选新原段。不能分辨就答未确认。');
    const tools = group ? structuredClone(packet.tools) : [...packet.tools, tool('speaker', '只找本页相识的这一位，按他原先的言行续接。',
      { ref: { ...field, enum: people.map(p => p.ref) } })];
    if (group) tools[0].parameters.properties.passages.items.enum.push(...people.map(p => 'speaker:' + p.ref));
    for (const withReply of [true, false]) {
      const acquaintances = people.map(({ ref, excerpt, reply }) => ({ ref: group ? 'speaker:' + ref : ref, excerpt, ...(withReply && reply && { reply }) }));
      if (!fitsContent({ ...packet, system, tools }, JSON.stringify({ ...context, acquaintances }), budget)) continue;
      candidates = people;
      for (const person of people) person.bind();
      Object.assign(packet, { system, tools });
      context.acquaintances = acquaintances;
      break;
    }
  }
  let content = JSON.stringify(context);
  const continuation = packet.tools.find(t => t.name === 'continue_guest');
  if (continuation && replies.length > context.replies?.length && !fitsContent(packet, content, budget)) {
    for (const person of context.replies) person.exchanges = [person.exchanges.at(-1)];
    addresses = context.replies.map(person => String(person.spokeAt));
    continuation.parameters.properties.from.enum = [...new Set([...old.map(p => String(p.spokeAt)), ...addresses])];
    content = JSON.stringify(context);
  }
  const voices = past.voices(part.portraitView);
  if (voices && view.familiar) {
    const detail = JSON.stringify({ ...context, formerVoices: voices });
    const system = packet.system + 'formerVoices 是曾经亲自说过的话。语气相似、提过同件事或称呼相同都不足以认人。';
    if (fitsContent({ ...packet, system }, detail, budget)) {
      packet.system = system;
      content = detail;
    }
  }
  let other;
  if (original.single && !prior && !doorstep && !elsewhere && !firstOnly && !part.priorReference && together === undefined
    && toward === undefined && !present.lwnStop?.inTransit) {
    // Reuse only pages that were visible before this selection. Do not
    // expose unselected pages to the person who is about to take over.
    const tools = packet.tools.map(t => t.name !== introduce ? t : { ...t,
      description: t.description + 'otherPages 只供初次认人。' + sameMeeting,
      parameters: { ...t.parameters, properties: { ...t.parameters.properties, also } } });
    const candidates = nearbyPages(view, seen.turnNumber, p => {
      const scene = read(p);
      return scene?.single && (scene.here || scene.threshold) && !signed(p.turnNumber);
    }).sort((a, b) => Math.abs(a.turnNumber - seen.turnNumber) - Math.abs(b.turnNumber - seen.turnNumber));
    if (candidates.length) {
      // Keep complete nearby pages. A distant page that doesn't fit should
      // not erase the person we just met on the neighbouring page.
      const main = JSON.parse(content);
      const lines = candidates.map(({ turnNumber, story }) => ({ turnNumber, story }));
      let lo = 0, hi = lines.length;
      while (lo < hi) {
        const count = hi === lines.length ? hi : Math.ceil((lo + hi) / 2);
        const material = JSON.stringify({ ...main, otherPages: lines.slice(0, count) });
        if (fitsContent({ ...packet, tools }, material, budget)) {
          content = material;
          lo = count;
        } else hi = count - 1;
      }
      if (lo) {
        packet.tools = tools;
        other = lines.slice(0, lo);
      }
    }
  }
  if (!fitsContent(packet, content, budget)) return;
  packet.messages = [{ role: 'user', content }];
  const choice = await selectOnly(packet, together === undefined ? [introduce, 'continue_guest'] : []);
  requireLwn(isDeepStrictEqual(original, read()) && prior === signed(seen.turnNumber), 'LWN_STALE_SOURCE');
  if (!choice) return { unusable: true };
  if (together !== undefined) {
    const { passages, quotes } = choice.args;
    if (choice.name !== 'address' || (passages === undefined) === (quotes === undefined)) return;
    const lines = new Map(source.map(row => [row.ref, row.text]));
    for (const person of candidates ?? []) lines.set('speaker:' + person.ref, person.excerpt);
    const portraits = quotes ?? passages.map(ref => lines.get(ref));
    if (portraits.length < 2 || portraits.some(text => !text?.trim() || !text.isWellFormed()
      || !source.some(row => row.text.includes(text)) || seen.story.indexOf(text) !== seen.story.lastIndexOf(text))) return;
    const spans = portraits.map(text => ({ start: seen.story.indexOf(text), length: text.length })).sort((a, b) => a.start - b.start);
    if (spans.some((span, i) => i && span.start < spans[i - 1].start + spans[i - 1].length)) return;
    return { portraits, ...(doorstep && { entry }) };
  }
  if (alternatives.some(t => t.name === choice.name)) return { retry: choice };
  if (choice.name === 'speaker') {
    const person = candidates?.find(p => p.ref === choice.args.ref);
    if (!person) return { unusable: true };
    return { args: { from, excerpt, portrayal: person.excerpt }, originalId: person.id };
  }
  if (choice.name === 'continue_guest') {
    const former = old.find(p => String(p.spokeAt) === choice.args.from);
    if (former) return { familiar: visible.find(row => row.turnNumber === former.spokeAt) };
    if (!addresses.includes(choice.args.from)) return { unusable: true };
    return { args: { from: choice.args.from, excerpt } };
  }
  function grant(args) {
    const identity = { ...args };
    delete identity.also;
    if (other && choice.args.also?.length && choice.args.also.every(q => other.some(p => p.story.includes(q)))) {
      identity.also = choice.args.also;
    }
    return { args: identity, ...(doorstep && { entry }) };
  }
  if (part.candidateQuote && choice.args.first === undefined && choice.args.last === undefined) {
    return grant({ ...part.args, portrayal: part.candidateQuote });
  }
  const first = source.findIndex(row => row.ref === choice.args.first);
  const last = choice.args.last === undefined ? first : source.findIndex(row => row.ref === choice.args.last);
  if (first < 0 || last < first || pieces[first].page !== pieces[last].page) return { unusable: true };
  const { page, start } = pieces[first];
  if (elsewhere) requireLwn(read(page)?.here && !signed(page.turnNumber), 'LWN_STALE_SOURCE');
  const portrayal = page.story.slice(start, pieces[last].start + pieces[last].text.length);
  if (part.candidateQuote) {
    if (portrayal.includes(part.candidateQuote)) return grant({ ...part.args, portrayal: part.candidateQuote });
    if (heard !== undefined || toward !== undefined || !part.candidateQuote.includes(portrayal)) return { unusable: true };
  }
  if (page.story.indexOf(portrayal) !== page.story.lastIndexOf(portrayal)) return { unusable: true };
  return grant({ from: String(page.turnNumber), excerpt, portrayal });
}
