import { isDeepStrictEqual } from 'node:util';
import { readTeamStoreChangeStamp } from '../team-engine/store.mjs';
import { fitsContent } from './continuity.mjs';
import { signedProjection } from './encounter.mjs';
import { checkSource, dangerScene, foregroundScene, localForeground, performanceGap } from './experience.mjs';
import { makeRoom } from './memory.mjs';
import { playerReceipt, signedPlayerPage } from './player-memory.mjs';
import { readParting } from './theatre-parting.mjs';
import { printedEnvelope } from './theatre-prose.mjs';
import { inspectedSetting, localPerformances, sharedResponse, signedPerformances } from './theatre-setting.mjs';
import { lastStay, staysHere } from './theatre-stay.mjs';
import { requireLwn } from './work.mjs';

const kind = 'lwn-left-in-view';

// An outward result is a separate offer, never a projection of a private
// plan. Check its scope now, without the next visitor or their question.
export function visibleResult(ports, signal, args, tool, selectOnly) {
  const result = args.leftInView?.trim();
  if (!result) return;
  for (const text of [args.keep, args.experience, args.afterParting, args.performance]) {
    const other = text?.trim();
    if (other && (other.includes(result) || result.includes(other))) return;
  }
  return checkAppearance(ports, signal, result, tool, selectOnly,
    '必须是留下的人自己随手能造成、旁人到那里一眼可见的具体外观。'
    + '不可以有内心、原因、姓名、隐情、转述、打算、文字内容、他人行动、交易、重大破坏或人物去向。');
}

// An existing scene may include damage no one person could cause. A second
// reader sees only the proposed appearance, not the page or today's question.
export function publishedAppearance(ports, signal, result, tool, selectOnly) {
  return checkAppearance(ports, signal, result, tool, selectOnly,
    '必须整段都是路过就能看清的现场静态外观。不要人物言行、隐情、来历、猜测、文字、画中景物、随身物或交易。');
}

async function checkAppearance({ budget }, signal, result, tool, selectOnly, rule) {
  if (!result.isWellFormed() || printedEnvelope(result)) return;
  const content = JSON.stringify({ result });
  const packet = { role: 'player', signal, maxTokens: budget.maxTokens,
    system: '只辨明 result 能否单独交给一个在现场、此前一无所知的人。' + rule + '含有其他内容或不确定，答未确认。不要续写。',
    tools: [tool('visible_result', '整段只有留在原地、可直接看见的外观。', {})],
    messages: [{ role: 'user', content }] };
  if (fitsContent(packet, content, budget) && (await selectOnly(packet))?.name === 'visible_result') return result;
}

// Only a pointer. A matching pointer alone does not mean that the resident
// stayed behind, did anything, or that a bystander has noticed it.
export function indexVisibleResult(state, sources, archivedAtTurn) {
  if (!sources.some(s => s.leftInView !== undefined)) return;
  const entry = { kind, itemId: state.locationId, title: '', payload: {}, archivedAtTurn };
  state.pendingArchives = [...(state.pendingArchives ?? []), entry];
}

export function lastVisitHere(ports, branch, locationId) {
  const { store, work } = ports;
  const { branchId } = branch;
  const exit = lastStay(ports, branch, locationId);
  if (!exit) return;
  const before = store.readTurnState({ branchId, turnNumber: exit.n - 1 });
  requireLwn(before?.locationId === locationId && before.turn === exit.n - 1 && !before.lwnStop?.inTransit
    && before.workId === work.revision, 'LWN_STALE_SOURCE');
  const start = before.lwnPrevious?.turnNumber ?? 0;
  return { start, exit, changes: observer => visibleChanges(ports, branch, locationId, start, before.turn,
    { observer, exit, contiguous: !observer }) };
}

function atLastExit(ports, branch, locationId) {
  return lastVisitHere(ports, branch, locationId)?.changes() ?? [];
}

function lastChoice(store, branchId, locationId, throughTurn) {
  if (throughTurn < 1) return;
  const rows = store.readArchivedEntries({ branchId, kind, itemId: locationId, throughTurn });
  if (!rows.length) return;
  const n = rows[0].archivedAtTurn;
  requireLwn(Number.isSafeInteger(n) && n > 0 && n <= throughTurn
    && isDeepStrictEqual(rows, [{ kind, itemId: locationId, title: '', payload: {}, archivedAtTurn: n }]), 'LWN_STALE_SOURCE');
  return n;
}

// An inspection of an older feature may cross more than one absence.
// Bind each change to when it took effect, not when someone planned it.
export function visibleChanges(ports, branch, locationId, start, throughTurn, { observer, exit, contiguous } = {}) {
  const { store, work } = ports;
  const { branchId } = branch;
  const found = [];
  while (throughTurn >= start && throughTurn > 0) {
    const n = lastChoice(store, branchId, locationId, throughTurn);
    if (!n || n < start) break;
    throughTurn = n - 1;
    const turn = store.readTurnByNumber({ branchId, turnNumber: n });
    if (!turn || turn.hiddenFromContext) {
      if (contiguous) return;
      continue;
    }
    checkSource(turn, work);
    const choice = turn.trace.lwn.sources.find(s => s.leftInView !== undefined);
    requireLwn(choice && choice.locationId === locationId, 'LWN_STALE_SOURCE');
    if (choice.author === observer?.id) continue;
    const act = readParting(ports, branch, choice.author, n);
    if (!act) continue;
    requireLwn(act.turnId === turn.turnId && act.leftInView === choice.leftInView, 'LWN_STALE_SOURCE');
    if (exit) requireLwn(act.endedAt === exit.n && act.crossingId === exit.turnId
      && act.crossingRevision === exit.revision, 'LWN_STALE_SOURCE');
    found.push({ turnId: act.turnId, exitId: act.crossingId, detail: { turnNumber: n, revision: act.revision,
      endedAt: act.endedAt, crossingRevision: act.crossingRevision, excerpt: act.leftInView } });
  }
  return found.reverse();
}

function* originalPages(store, branchId, start, end) {
  let n = end;
  while (n >= start) {
    // I/O batch only. The model window decides how far back to read.
    const limit = Math.min(16, n - start + 1);
    const batch = store.readRecentTurns({ branchId, beforeTurn: n + 1, limit });
    requireLwn(batch.length === limit, 'LWN_STALE_SOURCE');
    for (const turn of batch.toReversed()) {
      requireLwn(turn.branchId === branchId && turn.turnNumber === n && turn.turnId
        && Number.isSafeInteger(turn.revision), 'LWN_STALE_SOURCE');
      yield turn;
      n--;
    }
  }
}

// The writer must be able to follow everything that happened *here* since
// a change. Time spent elsewhere can be skipped via the signed crossings.
function* earlierResults(ports, branch, locationId, through, getPage) {
  const { store, work } = ports;
  const first = (work.lifeStart ?? 0) + 1;
  let tip = lastChoice(store, branch.branchId, locationId, through);
  if (!tip || tip < first) return;
  const page = getPage();
  const present = new Map([...page.history, ...(page.recalledHistory ?? [])].map(row => [row.turnNumber, row]));
  let given = !!page.leftHere;
  let later = [], exits = [];
  for (const stay of staysHere(ports, branch, locationId)) {
    const { start, end, exit } = stay;
    if (exit && tip >= start) {
      if (!given) {
        const changes = visibleChanges(ports, branch, locationId, start, end, { exit, contiguous: true });
        if (!changes) return;
        if (changes.length) {
          const result = { turnNumber: exit.n, leftInView: changes.map(c => c.detail.excerpt) };
          // Keep the change and the later crossings together. The window
          // fitter treats a row without a turn number as a pinned opening.
          yield { changes, later, view: { turnNumber: exit.n, pages: [result, ...exits.toReversed()] } };
          later = [];
          exits = [];
        }
      }
      tip = lastChoice(store, branch.branchId, locationId, start - 1);
      if (!tip || tip < first) return;
    }
    if (exit) given = false;
    // The exit has its own signed crossing. Bind the versions of the
    // intervening local pages too, even if a rewrite kept the same prose.
    if (end - start >= present.size) return;
    for (let n = start; n <= end; n++) if (!present.has(n)) return;
    const pages = [];
    // previousVisit ends immediately before departure. Restore only the
    // absent crossing, never the trip, and never add a speaker address.
    const throughHere = exit && !present.has(exit.n) ? exit.n : end;
    for (const turn of originalPages(store, branch.branchId, start, throughHere)) {
      if (turn.hiddenFromContext) return;
      const { row, turnId, revision } = signedPlayerPage(store, work, turn);
      if (turn.turnNumber === exit?.n) {
        requireLwn(turnId === exit.turnId && revision === exit.revision, 'LWN_STALE_SOURCE');
        exits.push({ turnNumber: exit.n, leaving: { input: row.input, story: row.story } });
        continue;
      }
      const shown = present.get(turn.turnNumber);
      if (shown.input !== row.input || shown.story !== row.story) return;
      pages.push({ turnId, revision });
    }
    later.push({ exit, pages });
  }
}

// A private participant's testimony isn't a physical change to the scene.
// When a witness saw only part of the writer's page, retain only that part.
function publishedHere({ store, work }, turn, locationId) {
  const data = turn.trace?.lwn;
  if (!data || !turn.narrativeText.trim() || data.return || data.stop?.inTransit) return;
  const front = localForeground(data);
  if (!front || front.page.locationId !== locationId) return;
  checkSource(turn, work);
  const receipt = playerReceipt(turn.inputText, turn.narrativeText);
  requireLwn(isDeepStrictEqual(store.trustedStatements(turn).filter(r => r.actorId === receipt.actorId), [receipt]),
    'LWN_STALE_SOURCE');
  const { start, end } = front.sight ?? front.page;
  return { start, scene: turn.narrativeText.slice(start, end) };
}

// Only a turning point or an actual threat needs this view. The writer is
// allowed to read the player's published scenes but no private actor notes.
function* localHistory(ports, branch, locationId, exclude, since = 1) {
  const { branchId } = branch;
  for (const { start, end, exit } of staysHere(ports, branch, locationId)) {
    if (end < since) return;
    if (exit) {
      const changes = visibleChanges(ports, branch, locationId, start, end, { exit });
      if (changes.length) yield { changes,
        view: { turnNumber: exit.n, leftInView: changes.map(c => c.detail.excerpt) } };
    }
    const through = exclude ? Math.min(exclude, end) : end;
    for (const turn of originalPages(ports.store, branchId, Math.max(start, since), through)) {
      const { turnNumber } = turn;
      if (turn.hiddenFromContext) return;
      const setting = inspectedSetting(ports, turn, locationId);
      if (setting?.gap) return;
      if (setting) yield { turnId: turn.turnId, revision: turn.revision, exit, origins: setting.origins,
        view: { turnNumber, seenHere: setting.seenHere } };
      if (turnNumber === exclude) continue;
      const record = publishedHere(ports, turn, locationId);
      if (record) yield { turnId: turn.turnId, revision: turn.revision, exit, start: record.start,
        view: { turnNumber, scene: record.scene } };
      const scenes = localPerformances(turn, locationId);
      if (scenes.length) yield { turn, scenes, exit };
    }
  }
}

// Keep the most recent complete entries, not a smaller, older substitute
// for a change that didn't fit. The first omitted turn bounds any deeper read.
function newestPages(read, fit) {
  const recent = [];
  const pages = () => recent.map(p => p.view ?? p).reverse();
  let used = 0;
  function accept(rows) {
    if (!fit(rows)) return false;
    used = rows.length;
    return true;
  }
  let probe = 1, measured = 0;
  for (const item of read()) {
    recent.push(item);
    if (recent.length < probe) continue;
    measured = recent.length;
    if (!accept(pages())) break;
    probe *= 2;
  }
  if (measured !== recent.length) accept(pages());
  if (used !== recent.length) makeRoom(pages(), undefined, accept);
  const chosen = recent.slice(0, used);
  function verify() {
    const latest = read();
    for (const item of chosen) requireLwn(isDeepStrictEqual(latest.next().value, item), 'LWN_STALE_SOURCE');
  }
  return { chosen, verify, omitted: recent[used] };
}

// A question about today's danger must not supply the answer to yesterday's
// actions. The first reader sees only complete, signed performances, the
// second only their proposed outward results. Neither can write a scene.
async function readSetting(ports, packet, read, bind, tool, selectOnly) {
  const { budget } = ports;
  const { signal } = packet;
  const review = { role: 'player', signal, maxTokens: budget.maxTokens,
    system: '只读当时的现场和表演 performances，按原顺序区分已经发生的变化与人说的话、猜测和打算。'
      + '只摘当时确已留下、过路人一眼能看清的环境外观，每处用能独立成立的连续原文，保留否定和条件。'
      + '不摘姓名、来历、内心、对话、字样、画中景物、随身物或交易。同一处后来又有改变，以最后的结果为准。不确定就答未确认。',
    tools: [tool('visible_result', 'here 只列原地留下的完整外观，不改写。', {
      here: { type: 'array', items: { type: 'string', minLength: 1 }, minItems: 1, uniqueItems: true },
    })] };
  const selected = newestPages(read, rows => {
    const content = JSON.stringify({ performances: rows.flatMap(r => r.parts.map(p => p.text)) });
    if (!fitsContent(review, content, budget)) return false;
    review.messages = [{ role: 'user', content }];
    return true;
  });
  if (!selected.chosen.length) return;
  bind(selected.verify);
  const picked = await selectOnly(review);
  if (!picked?.args.here?.length) return;
  const appearances = [];
  for (const text of new Set(picked.args.here)) {
    if (!text.trim() || !text.isWellFormed() || printedEnvelope(text)) return;
    let match;
    for (const { turnNumber, input, parts } of selected.chosen) {
      for (const part of parts) {
        const at = part.text.indexOf(text);
        if (at < 0) continue;
        if (match || part.text.lastIndexOf(text) !== at || part.text.trim() === text.trim() || input.includes(text)) return;
        match = { turnNumber, start: part.start + at, text, shared: part.shared?.includes(text) };
      }
    }
    if (!match) return;
    if (!match.shared) appearances.push(match);
  }
  if (!appearances.length) return;
  appearances.sort((a, b) => a.turnNumber - b.turnNumber || a.start - b.start);
  const body = JSON.parse(packet.messages[0].content);
  const hereBefore = body.hereBefore ?? [];
  for (const [turnNumber, entries] of Map.groupBy(appearances, a => a.turnNumber)) {
    hereBefore.push({ turnNumber, thenVisible: entries.map(e => e.text) });
  }
  hereBefore.sort((a, b) => a.turnNumber - b.turnNumber);
  const content = JSON.stringify({ ...body, hereBefore });
  const system = packet.system + 'hereBefore 中 thenVisible 是在所列楼当时留下的原地外观，不是现在的判定。要看后来是否已改变；不说明是谁做的或谁看见了。';
  if (!fitsContent({ ...packet, system }, content, budget)) return;
  const result = appearances.map(a => a.text).join('\n');
  if (!await publishedAppearance(ports, signal, result, tool, selectOnly)) return;
  return { ...packet, system, messages: [{ role: 'user', content }] };
}

// Pass only the parts actually delivered, not the rest of the player's
// draft or the participant's private record. A reply cannot hide a new scene.
function localResponse(data, performances) {
  if (data.guestContact?.reunionFrom || data.guestContacts?.some(p => p.reunionFrom)) return;
  const delivered = [];
  const addressed = new Set();
  let story = '';
  for (const source of data.sources) {
    if (source.unresolvedContact || source.public || source.onOwn || source.caughtUp
      || source.reunionFrom || source.inReplyTo || source.relayTo) return;
    if (source.origin === 'input' && !story) {
      for (const id of source.address ?? source.receivers) addressed.add(id);
      if (!delivered.includes(source.original)) delivered.push(source.original);
      continue;
    }
    if (source.origin !== 'story' || source.kind !== 'performance' || source.author === 'player'
      || !addressed.has(source.author) || !source.receivers.includes(source.author)) return;
    const text = data.story.slice(source.start, source.end);
    if (!text.trim()) return;
    story += performanceGap(story, text) + text;
  }
  if (!delivered.length || story !== data.story || data.status !== (story ? 'completed' : 'silent')) return;
  requireLwn(performances.every(p => p.own), 'LWN_STALE_SOURCE');
  return { delivered, story };
}

// Both the decision and a later memory need the same uninterrupted record.
export function interveningHere(store, work, start, scene, through, withResponses) {
  const { branchId } = start;
  if (withResponses) {
    const front = foregroundScene(start.trace.lwn);
    if (!front || front.page.end !== start.narrativeText.length || front.page.locationId !== scene.locationId) return;
    for (const id of front.sight?.receivers ?? []) signedProjection(store, start, work, id);
  }
  const pages = [];
  for (let n = scene.turn + 1; n <= through; n++) {
    const key = { branchId, turnNumber: n };
    const turn = store.readTurnByNumber(key);
    if (turn?.hiddenFromContext) return;
    const then = store.readTurnState(key);
    requireLwn(turn?.branchId === branchId && turn.turnNumber === n && turn.turnId && turn.tier === 'lwn'
      && Number.isSafeInteger(turn.revision) && then?.turn === n && then.workId === work.revision, 'LWN_STALE_SOURCE');
    const { row, performances } = signedPlayerPage(store, work, turn);
    const data = turn.trace.lwn;
    requireLwn(data.binding?.experiment === work.experiment, 'LWN_STALE_SOURCE');
    if (data.return || data.passage || !data.sources.length
      || then.time !== scene.time || then.locationId !== scene.locationId || then.phase !== scene.phase
      || !isDeepStrictEqual(then.lwnLife, scene.lwnLife) || !isDeepStrictEqual(then.lwnStop, scene.lwnStop)
      || !isDeepStrictEqual(then.lwnPrevious, scene.lwnPrevious) || !isDeepStrictEqual(then.present, scene.present)) return;
    const response = withResponses && localResponse(data, performances);
    if (withResponses ? !response : row.story || data.status !== 'silent') return;
    const receivers = new Set();
    for (const source of data.sources) {
      if (source.origin === 'input') {
        if (source.author !== 'player' || !['speech', 'action'].includes(source.kind)) return;
      } else if (!withResponses) return;
      if (source.locationId !== scene.locationId || source.remote || source.transition || source.destinationId
        || source.metAgain || source.atOrigin || !source.receivers.length) return;
      for (const id of source.receivers) receivers.add(id);
    }
    for (const id of receivers) signedProjection(store, turn, work, id);
    pages.push({ turnId: turn.turnId, revision: turn.revision, input: row.input, ...(response && { response }) });
  }
  if (withResponses && !pages.some(page => page.response.story)) return;
  return pages;
}

// Check the provenance of the latest scene before asking what follows.
// A message is evidence of a message, not of a local physical threat.
function dangerAtHand({ store, work }, branch, page, following, withResponses) {
  const { branchId, state } = branch;
  const key = { branchId, turnNumber: page.turnNumber };
  const turn = store.readTurnByNumber(key);
  requireLwn(page.turnNumber + following.length === state.turn && turn?.branchId === branchId && turn.turnNumber === page.turnNumber
    && turn.turnId && Number.isSafeInteger(turn.revision) && !turn.hiddenFromContext && turn.narrativeText === page.story,
  'LWN_STALE_SOURCE');
  checkSource(turn, work);
  const scene = dangerScene(turn.trace.lwn, state.locationId);
  if (!scene) return;
  const { acts, story } = scene;
  const signed = store.trustedStatements(turn);
  const receipt = playerReceipt(turn.inputText, turn.narrativeText);
  requireLwn(isDeepStrictEqual(signed.filter(r => r.actorId === receipt.actorId), [receipt]), 'LWN_STALE_SOURCE');
  const people = acts.filter(s => s.author !== 'player');
  for (const s of people) {
    requireLwn(signed.some(r => r.actorId === s.author && r.perceptions?.some(p => p.author === s.author
      && p.kind === 'performance' && p.relation === 'own' && p.excerpt === page.story.slice(s.start, s.end))),
    'LWN_STALE_SOURCE');
  }
  const proof = { turnId: turn.turnId, revision: turn.revision, acts, story, source: people.length ? 'participant' : 'scene' };
  if (!following.length) return withResponses ? undefined : proof;
  const then = store.readTurnState(key);
  requireLwn(then?.turn === page.turnNumber && then.workId === work.revision, 'LWN_STALE_SOURCE');
  if (then.time !== state.time || then.locationId !== state.locationId) return;
  const intervening = interveningHere(store, work, turn, then, state.turn, withResponses);
  if (!intervening) return;
  requireLwn(intervening.every((p, i) => p.input === following[i].input
    && (p.response?.story ?? '') === following[i].story), 'LWN_STALE_SOURCE');
  return { ...proof, intervening };
}

// Local scenery already in the decision must not crowd out what happened
// after it. Stop at the first incomplete page, including a private reply.
function* approachScenes(ports, branch, history, here, before) {
  const { store, work } = ports;
  const { state, branchId } = branch;
  const first = (work.lifeStart ?? 0) + 1;
  const arrival = state.lwnPrevious?.turnNumber ?? first;
  const end = arrival - 1;
  for (let n = before - 1; n >= arrival; n--) {
    const row = history.get(n);
    if (!row?.story || row.unconfirmed || row.via) return;
    if (here.get(n) === row.story) continue;
    const turn = store.readTurnByNumber({ branchId, turnNumber: n });
    if (!turn || turn.hiddenFromContext) return;
    requireLwn(turn.branchId === branchId && turn.turnNumber === n && turn.turnId && Number.isSafeInteger(turn.revision)
      && turn.narrativeText === row.story, 'LWN_STALE_SOURCE');
    const shared = sharedResponse(ports, turn, state.locationId);
    if (!shared || shared.scene !== here.get(n)) return;
    yield { turnId: turn.turnId, revision: turn.revision, shared, view: { turnNumber: n, story: shared.story } };
  }
  if (end < first || !history.has(end)) return;
  const prior = store.readTurnState({ branchId, turnNumber: end });
  const start = prior?.lwnPrevious?.turnNumber ?? first;
  requireLwn(prior?.turn === end && prior.workId === work.revision && Number.isSafeInteger(start)
    && start >= first && start <= end, 'LWN_STALE_SOURCE');
  if (prior.lwnStop?.inTransit || prior.locationId === state.locationId) return;
  for (const turn of originalPages(store, branchId, start, end)) {
    const { turnNumber, turnId, revision } = turn;
    const row = history.get(turnNumber);
    if (!row?.story || row.unconfirmed || row.via || turn.hiddenFromContext) return;
    requireLwn(turn.tier === 'lwn' && turn.trace?.lwn?.binding?.experiment === work.experiment
      && turn.narrativeText === row.story, 'LWN_STALE_SOURCE');
    const result = publishedHere(ports, turn, prior.locationId);
    let shared;
    if (result?.scene !== row.story) {
      shared = sharedResponse(ports, turn, prior.locationId);
      if (!shared) return;
    }
    yield { turnId, revision, shared, view: { turnNumber, story: row.story } };
  }
}

export function returnView(ports, branch) {
  const checks = [];
  let stable;
  function bind(check) {
    checks.push(check);
    stable = undefined;
  }

  function dangerSource(page, following, withResponses) {
    const read = () => dangerAtHand(ports, branch, page, following, withResponses);
    const before = read();
    if (!before) return;
    bind(() => requireLwn(isDeepStrictEqual(read(), before), 'LWN_STALE_SOURCE'));
    const { intervening } = before;
    const result = { previous: before.story, previousSource: before.source };
    if (!intervening) return result;
    result.sceneRevisions = [before.revision, ...intervening.map(p => p.revision)];
    if (withResponses) result.responses = intervening.map(p => p.response);
    else result.unanswered = intervening.map(p => p.input);
    return result;
  }

  // Preserve the actual audience and inspection tools before spending the
  // remaining window. Explicit requests have their own all-or-nothing proof.
  function approach(packet, history, before) {
    const [message] = packet.messages;
    const page = JSON.parse(message.content);
    if (page.earlier) return packet;
    const visible = new Map(history.map(row => [row.turnNumber, row]));
    const here = new Map(page.hereBefore?.filter(r => r.scene).map(r => [r.turnNumber, r.scene]));
    const read = () => approachScenes(ports, branch, visible, here, before);
    const system = packet.system + 'earlier 是危急前紧接着的经历。和 hereBefore 按楼号合看，同一楼先有现场，再有当事人的表演。'
      + '核实准备、伤势、交付和耗用，分清实际动作和说法，旧地的东西未必带来，不能把旧事当作眼前的危险。';
    let content;
    const { chosen, verify } = newestPages(read, earlier => {
      const next = JSON.stringify({ ...page, earlier });
      if (!fitsContent({ ...packet, system }, next, ports.budget)) return false;
      content = next;
      return true;
    });
    if (!chosen.length) return packet;
    bind(verify);
    return { ...packet, system, messages: [{ ...message, content }] };
  }

  // A resident may look without being addressed. The selector sees only
  // printed passages from this stay, never the player's input or a dossier.
  function currentScenes(accept) {
    const { state, branchId } = branch;
    const { locationId } = state;
    const first = Math.max((ports.work.lifeStart ?? 0) + 1, state.lwnPrevious?.turnNumber ?? 1);
    function* read() {
      for (const turn of originalPages(ports.store, branchId, first, state.turn)) {
        if (turn.hiddenFromContext) return;
        const front = publishedHere(ports, turn, locationId);
        const actors = localPerformances(turn, locationId).filter(p => p.author !== 'player');
        if (!front && !actors.length) continue;
        const parts = front ? [front.scene] : [];
        if (actors.length) {
          const { performances } = signedPlayerPage(ports.store, ports.work, turn);
          for (const actor of actors) {
            const text = turn.narrativeText.slice(actor.start, actor.end);
            if (performances.some(p => p.own && p.author === actor.author && p.text === text)) parts.push(text);
          }
        }
        if (parts.length) yield { turnId: turn.turnId, revision: turn.revision,
          view: { turnNumber: turn.turnNumber, story: parts.join('\n\n') } };
      }
    }
    const { chosen, verify } = newestPages(read, accept);
    if (chosen.length) bind(verify);
    return chosen.map(item => item.view).reverse();
  }

  function groundHere(packet, locationId, exclude) {
    const message = packet.messages[0];
    const base = JSON.parse(message.content);
    const system = packet.system + 'hereBefore 是本世原址的过去。scene 是当时发表的现场，leftInView 是分别后留下的外观。'
      + 'seenHere 是此楼再看时仍在的外观，from 是它的原页。不是此刻才发生，也不能推断谁在场或是谁做的。'
      + '按先后看哪些布置仍有作用，听说、设想、已拆除或移走的都不算现状。不能搬运旧日私情，也不让人补听。';
    const envelope = { ...packet, system };
    let latestPerformance = 0;
    function* scenes() {
      for (const item of localHistory(ports, branch, locationId, exclude)) {
        if (item.turn) latestPerformance ||= item.turn.turnNumber;
        else yield item;
      }
    }
    const { chosen, verify, omitted } = newestPages(scenes, hereBefore => {
      const content = JSON.stringify({ ...base, hereBefore });
      if (!fitsContent(envelope, content, ports.budget)) return false;
      message.content = content;
      return true;
    });
    if (chosen.length) {
      packet.system = system;
      bind(verify);
    }
    const since = omitted ? omitted.view.turnNumber + 1 : 1;
    function* performances() {
      for (const { turn, exit, scenes } of localHistory(ports, branch, locationId, exclude, since)) {
        if (!turn) continue;
        const parts = signedPerformances(ports, turn, locationId, scenes);
        if (parts.length) yield { turnId: turn.turnId, turnNumber: turn.turnNumber, revision: turn.revision,
          input: turn.inputText, exit, parts };
      }
    }
    const inspect = latestPerformance >= since
      ? (current, tool, selectOnly) => readSetting(ports, current, performances, bind, tool, selectOnly) : undefined;
    const bring = exclude ? (envelope, history) => approach(envelope, history, exclude) : undefined;
    return { pages: chosen, inspect, bring };
  }
  function offer(packet, content, state) {
    const arrival = state.lwnPrevious?.turnNumber;
    if (!arrival || arrival < branch.state.turn || state.lwnStop?.inTransit) return content;
    const { locationId } = state;
    const found = atLastExit(ports, branch, locationId);
    if (!found.length || found[0].detail.endedAt >= arrival) return content;
    const system = packet.system + 'leftHere 是上次分别后这里确实留下过的可见变化。按后来实际变化续写，只写眼前能看见的，不臆测是谁做的或让人自动知情。';
    const next = JSON.stringify({ ...JSON.parse(content), leftHere: found.map(item => item.detail.excerpt) });
    if (!fitsContent({ ...packet, system }, next, ports.budget)) return content;
    packet.system = system;
    bind(() => requireLwn(isDeepStrictEqual(atLastExit(ports, branch, locationId), found), 'LWN_STALE_SOURCE'));
    return next;
  }
  // A second draft may have made room by dropping a subsequent local
  // page. Decide again over the final window, not over the first draft.
  function earlier(packet, state) {
    const arrival = state.lwnPrevious?.turnNumber;
    if (!arrival || state.lwnStop?.inTransit) return packet;
    const { locationId } = state;
    const [message] = packet.messages;
    let content, page;
    const getPage = () => page ??= JSON.parse(message.content);
    const read = () => earlierResults(ports, branch, locationId, arrival - 1, getPage);
    const system = packet.system + 'hereBefore 里 leftInView 是在相应楼分别后本地曾留下的外观。leaving 是后来离开的原页，别把目的地的事情算在这里。'
      + '按其后在此发生的事判断眼前所见，不推断是谁做的、谁见过或现在仍然如此。';
    const { chosen, verify } = newestPages(read, groups => {
      const next = JSON.stringify({ ...getPage(), hereBefore: groups.flatMap(group => group.pages) });
      if (!fitsContent({ ...packet, system }, next, ports.budget)) return false;
      content = next;
      return true;
    });
    if (!chosen.length) return packet;
    bind(verify);
    return { ...packet, system, messages: [{ ...message, content }] };
  }
  function verify() {
    if (!checks.length) return;
    const stamp = readTeamStoreChangeStamp(ports.store);
    if (typeof stamp === 'symbol' && stamp === stable) return;
    for (const check of checks) check();
    stable = typeof stamp === 'symbol' && stamp === readTeamStoreChangeStamp(ports.store) ? stamp : undefined;
  }
  return { offer, earlier, groundHere, currentScenes, dangerSource, verify };
}
