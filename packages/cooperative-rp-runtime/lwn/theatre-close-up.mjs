import { isDeepStrictEqual } from 'node:util';
import { localTime, sceneAt } from './calendar.mjs';
import { fitsContent } from './continuity.mjs';
import { contactSource, checkSource, checkedSight, localForeground, ownObservation, playerHistory, projectSources } from './experience.mjs';
import { makeRoom } from './memory.mjs';
import { playerHistorySearch, playerReceipt } from './player-memory.mjs';
import { verifiedStop } from './theatre-revisit.mjs';
import { stageCrossingReader } from './theatre-stage.mjs';
import { localPerformances, performedDetail, performedHere } from './theatre-setting.mjs';
import { publishedAppearance, visibleChanges } from './theatre-traces.mjs';
import { requireLwn } from './work.mjs';

function unique(text, piece) {
  const at = text.indexOf(piece);
  return at >= 0 && at === text.lastIndexOf(piece);
}

// A travelling performance belongs to the crossing, not to the scenery at
// either end. Only the people who themselves arrived can have handed the
// player an object on that arrival. Check the original road and signatures.
function arrivingHands(ports, branch, turn, proof) {
  const { story, sources } = turn.trace.lwn;
  const [edge, ...answers] = sources;
  const crossing = stageCrossingReader(ports, branch)(turn.turnNumber);
  requireLwn(crossing.turnId === turn.turnId && crossing.revision === turn.revision
    && isDeepStrictEqual(crossing.edge, edge), 'LWN_STALE_SOURCE');
  if (edge.withActor) requireLwn(answers.length === 1 && answers[0].start === 0 && answers[0].end === story.length,
    'LWN_STALE_SOURCE');
  const arrived = answers.filter(s => s.transition === 'accompany');
  if (proof.excerpt === undefined && answers.length > 1) {
    const passages = arrived.map(({ author, start, end }) => ({ author, start, end }));
    return { ...proof, transfer: true, passages };
  }
  const part = proof.excerpt === undefined ? arrived[0] : arrived.find(s => story.slice(s.start, s.end).includes(proof.excerpt));
  if (!part || (proof.excerpt && turn.inputText.includes(proof.excerpt))) return;
  return { ...proof, performer: part.author, transfer: true, foreground: story.slice(part.start, part.end),
    remainder: story.slice(part.end).trimStart() };
}

// The earlier page is not given to the recipient. It can substantiate the
// exact words on an object, or a result already shown in a visible scene.
function physicalDetail(ports, branch, { row, excerpt, surface }, locationId, observedAt) {
  const { store, work } = ports;
  const { branchId, state } = branch;
  const { turnNumber } = row;
  const key = { branchId, turnNumber };
  const turn = store.readTurnByNumber(key);
  if (!turn || turn.hiddenFromContext) return;
  const then = store.readTurnState(key);
  requireLwn(turn.branchId === branchId && turn.turnNumber === turnNumber && turn.turnId
    && Number.isSafeInteger(turn.revision) && turn.tier === 'lwn' && then?.workId === work.revision
    && then.turn === turnNumber && turn.trace?.lwn?.binding?.experiment === 'preview', 'LWN_STALE_SOURCE');
  checkSource(turn, work);
  const receipt = playerReceipt(turn.inputText, turn.narrativeText);
  const signed = store.trustedStatements(turn);
  requireLwn(isDeepStrictEqual(playerHistory(turn), row)
    && isDeepStrictEqual(signed.filter(r => r.actorId === receipt.actorId), [receipt]), 'LWN_STALE_SOURCE');
  if (then.lwnStop?.inTransit || (excerpt !== undefined && !unique(row.story, excerpt))) return;
  const data = turn.trace.lwn;
  const sight = checkedSight(data);
  const item = excerpt === undefined;
  const offset = item ? 0 : row.story.indexOf(excerpt);
  const through = item ? (sight?.circle ? 0 : row.story.length) : offset + excerpt.length;
  const scene = data.sources.find(s => performedHere(s, then.locationId) && s.start <= offset && s.end >= through);
  const proof = { turnId: turn.turnId, revision: turn.revision, turnNumber, excerpt };
  // Never offer a private notification as the physical continuation of a scene.
  const remainder = () => scene.beforeContact && data.sources[1].remote ? '' : row.story.slice(scene.end).trimStart();
  if (surface === 'player') {
    // A detail the player experienced can travel without the original
    // audience. Nobody's retelling, including the player's, is a surface.
    if (!scene || scene !== localForeground(data)?.page || data.return || turn.inputText.includes(excerpt)) return;
    const elapsedMinutes = work.calendar ? observedAt - then.time : undefined;
    if (work.calendar) requireLwn(Number.isSafeInteger(elapsedMinutes) && elapsedMinutes >= 0, 'LWN_STALE_SOURCE');
    return { ...proof, surface, elapsedMinutes, foreground: row.story.slice(scene.start, scene.end),
      remainder: remainder() };
  }
  const edge = contactSource(data.sources);
  if (!surface && edge.origin === 'input' && !edge.inTransit && edge.destinationId === then.locationId
    && (edge.withActor || edge.withActors)) return arrivingHands(ports, branch, turn, proof);
  if (item && (!scene || sight?.circle)) {
    // A page number needn't identify a single speaker. Check each eligible
    // handover once and keep the printed boundaries, not a union of claims.
    const passages = [];
    for (const part of localPerformances(turn, then.locationId)) {
      const detail = performedDetail({ store, work }, turn, then, signed, part, undefined, false, sight);
      if (detail?.transfer) passages.push({ author: part.author, start: part.start, end: part.end });
    }
    if (passages.length) {
      if (scene) passages.unshift({ author: scene.author, start: scene.start, end: scene.end });
      return { ...proof, transfer: true, passages };
    }
    if (!scene) return;
  }
  if (!scene) return;
  const samePlace = then.locationId === locationId;
  const local = samePlace && state.locationId === locationId && turnNumber >= (state.lwnPrevious?.turnNumber ?? 0);
  if (surface === 'setting') {
    if (!local || data.return || edge.remote && !scene.beforeContact || turn.inputText.includes(excerpt)) return;
    const foreground = row.story.slice(scene.start, scene.end);
    const onSite = scene.author !== 'player';
    // A whole private performance is not scenery. Only a foreground
    // already shown in full has that independent boundary.
    if ((onSite || !sight) && foreground.trim() === excerpt.trim()) return;
    if (onSite) {
      if (!performedDetail(ports, turn, then, signed, scene, excerpt, true, sight)) return;
    } else if (scene !== localForeground(data)?.page || sight && (sight.start > offset || sight.end < through)) return;
    return { ...proof, time: then.time, foreground, onSite, remainder: remainder() };
  }
  function priorStay() {
    // Use the actual destination, including an arrival with a handoff.
    if (then.lwnStop) verifiedStop(store, turn, then);
    else requireLwn(work.authoredSite?.(locationId) || locationId === work.opening.locationId, 'LWN_STALE_SOURCE');
    return then.lwnPrevious?.turnNumber ?? 0;
  }
  if (surface === 'posted') {
    // This is a place to read, not a transfer. The writer of the sign
    // need not be here today, but must really have acted here then.
    if (!samePlace || data.return || edge.remote && !scene.beforeContact) return;
    if (scene.author === 'player') {
      if (scene !== localForeground(data)?.page) return;
    } else if (!performedDetail(ports, turn, then, signed, scene, excerpt, true, sight)) return;
    return { ...proof, surface, performer: scene.author, foreground: row.story.slice(scene.start, scene.end),
      remainder: remainder(), ...(!local && { priorStay: priorStay() }) };
  }
  const outside = !item && sight && !row.story.slice(sight.start, sight.end).includes(excerpt);
  if (scene.author !== 'player' || (outside && samePlace)) {
    const here = !item && samePlace && !turn.inputText.includes(excerpt);
    const signedScene = performedDetail({ store, work }, turn, then, signed, scene, excerpt, here, sight);
    if (!signedScene) return;
    return { ...proof, ...signedScene, foreground: row.story.slice(scene.start, scene.end),
      remainder: row.story.slice(scene.end).trimStart(),
      ...(here && !local && { priorStay: priorStay() }) };
  }
  if (sight?.circle) {
    // The rest of this page is someone else's performance. It can
    // invalidate a result but cannot supply the original appearance.
    proof.foreground = row.story.slice(0, scene.end);
    proof.remainder = row.story.slice(scene.end).trimStart();
  } else if (scene.start !== 0 || scene.end !== row.story.length || scene.receivers.length || data.guestContact
    || data.sources.some(s => s !== scene && s !== sight && (s.destinationId !== then.locationId
      || s.receivers.length || !['input', 'arrival'].includes(s.origin)))) return;
  if (outside && turn.inputText.includes(excerpt)) return;
  if (item || outside) return { ...proof, objectOnly: true };
  if ((!sight && row.story === excerpt) || turn.inputText === excerpt) return;
  if (unique(turn.inputText, excerpt)) return local ? { ...proof, inscription: true } : undefined;
  if (!local && samePlace) return { ...proof, priorStay: priorStay() };
  return { ...proof, carried: !local };
}

const field = { type: 'string', minLength: 1 };
const segments = { type: 'array', items: field, minItems: 1, uniqueItems: true };

const placementHint = '核此人亲手放下的一份现在剩多少时，surface 填 placement，excerpt 摘当时放下的原段。';

// Preserve the normal lookup, including any earlier visits that fit.
// This is an optional distinction on the existing request, not a new call.
function withSurface(packet, budget, placed) {
  const [show, ...others] = packet.tools;
  const surface = { type: 'string', enum: ['player'], description: '看玩家身上露出的痕迹时填 player，仍须原页和原字。不用于手中物或环境。' };
  const both = { type: 'string', enum: ['player', 'posted'],
    description: '身上露出的痕迹填 player；原地公开贴出、立着或写下、此人眼下能直接读的完整字样填 posted。两者都要原页和原字。手中物或普通外观不填。' };
  const choices = [both, surface];
  if (placed) choices.unshift({ type: 'string', enum: [...both.enum, 'placement'], description: both.description + placementHint });
  for (const choice of choices) {
    const properties = { ...show.parameters.properties, surface: choice };
    const expanded = { ...packet, tools: [{ ...show, parameters: { ...show.parameters, properties } }, ...others] };
    if (fitsContent(expanded, packet.messages[0].content, budget)) return expanded;
  }
  return packet;
}

// A resident may have left a visible result nobody has narrated yet. The
// writer can point at that whole result, not at the resident's private plan.
// References are local to the offered view; none identify the person.
function previousResults(ports, branch, locationId) {
  const { state } = branch;
  const through = locationId === state.locationId ? (state.lwnPrevious?.turnNumber ?? 1) - 1 : state.turn;
  const read = () => visibleChanges(ports, branch, locationId, (ports.work.lifeStart ?? 0) + 1, through);
  const found = read();
  if (!found.length) return;
  let used = 0;
  function offer(packet, page) {
    const [detail, ...other] = packet.tools;
    const show = { ...detail, parameters: { ...detail.parameters, required: ['from'] },
      description: detail.description + '另可用 leftHere 中的 from 选原址留下的整条外观，此时不用抄 excerpt。' };
    const envelope = { ...packet, tools: [show, ...other],
      system: packet.system + 'leftHere 是分别后曾在这里留下的变化。endedAt 是离开的楼号，不保证现在仍然如此。' };
    let proposal;
    function fit(rows) {
      const leftHere = rows.map(({ endedAt, excerpt }, i) => ({ from: '现场:' + (rows.length - i), endedAt, excerpt }));
      const content = JSON.stringify({ ...page, leftHere });
      if (!fitsContent(envelope, content, ports.budget)) return false;
      used = Math.max(used, rows.length);
      proposal = { packet: { ...envelope, messages: [{ role: 'user', content }] },
        find: from => rows[leftHere.findIndex(r => r.from === from)] };
      return true;
    }
    const rows = found.map(item => item.detail);
    if (!fit(rows)) makeRoom(rows, undefined, fit);
    return proposal;
  }
  function verify() {
    if (used) requireLwn(isDeepStrictEqual(read().slice(-used), found.slice(-used)), 'LWN_STALE_SOURCE');
  }
  function later(row) {
    // Different people can leave changes at the same exit. Check all of
    // them together even if only the latest fit in the choice of views.
    const relevant = found.filter(item => item.detail.endedAt >= row.endedAt);
    used = Math.max(used, relevant.length);
    return relevant.filter(item => item.detail !== row);
  }
  return { offer, verify, later };
}

// The visitor asks to look, not to search somebody else's memory. Only
// the original viewpoint can go back through its own missing pages.
async function findShown({ budget, work }, branch, initial, signal, tool, selectOnly, archive, changes, placed) {
  const show = tool('show_detail', 'from 为已发表的原页楼号，excerpt 摘 story 中仍能看到的完整细节，保留否定。不交来历、私话或推测。',
    { from: field, excerpt: field });
  const item = tool('show_item', '玩家当面亮出实物时，只选原先拿到或看清它的那页 turnNumber，不抄原字。物件可以随人换地方。',
    { turnNumber: field });
  const system = '只核眼前。recipient 在看现场或 offered 里展示的东西。只认实际可见的部分，不必同意提问里的推断。'
    + '认原件用 history 或 recalledHistory 的 turnNumber，不照抄人物地址。缺原页先查，不能拿转述当原件。'
    + '区分展示、交到手中、打开和听说。异地看不见原处。换了、藏着、还需许可或看不清就答未确认，不续写。';
  const packet = { role: 'player', signal, maxTokens: budget.maxTokens, tools: [show], system };
  const search = { ...playerHistorySearch, description: '眼下确有东西可看，缺旧页时用原称、物件或当时的词翻查。可顺着新线索再找。不是让人知道来历。' };
  const lookup = { ...packet, tools: [show, search] };
  const seen = new Set();
  const queries = new Set();
  let page = initial;
  while (true) {
    const visible = [...page.history, ...(page.recalledHistory ?? [])].filter(row => row.turnNumber > (work.lifeStart ?? 0));
    const before = seen.size;
    for (const row of visible) seen.add(row.turnNumber);
    if (before === seen.size && queries.size) return;
    const content = JSON.stringify(page);
    const missing = seen.size < branch.state.turn - (work.lifeStart ?? 0);
    const check = missing && fitsContent(lookup, content, budget) ? lookup : packet;
    if (!fitsContent(check, content, budget)) return;
    const expanded = { ...check, tools: [...check.tools, item] };
    const take = fitsContent(expanded, content, budget) ? expanded : check;
    const listed = changes?.offer(take, page);
    const offer = listed?.packet ?? { ...take, messages: [{ role: 'user', content }] };
    const request = withSurface(offer, budget, placed);
    const choice = await selectOnly(request);
    if (choice?.name === show.name || choice?.name === item.name) {
      const { excerpt, surface } = choice.args;
      if (surface !== undefined && !request.tools[0].parameters.properties.surface?.enum.includes(surface)) return;
      const original = choice.name === item.name ? choice.args.turnNumber : choice.args.from;
      const result = choice.name === show.name && listed?.find(original);
      if (result) return !surface && (excerpt === undefined || excerpt === result.excerpt) ? { result } : undefined;
      const row = visible.find(r => String(r.turnNumber) === original);
      if (!row || row.unconfirmed || row.via) return;
      if (choice.name === item.name || (excerpt?.trim() && excerpt.isWellFormed())) return { row, excerpt, surface };
      return;
    }
    if (choice?.name !== search.name || check !== lookup) return;
    const query = choice.args.query.trim().toLowerCase();
    if (!query || !query.isWellFormed() || queries.has(query)) return;
    queries.add(query);
    const next = archive.prepare({ ...packet }, content, query, undefined, true);
    if (!next) return;
    page = JSON.parse(next);
  }
}

// Read from the front's perspective without inheriting its current message.
// Only a valid, complete selection leaves this temporary view.
function reviewer({ budget }, signal, tool, selectOnly) {
  return (system, ...tools) => {
    const packet = { role: 'player', signal, maxTokens: budget.maxTokens, system, tools };
    const fits = page => fitsContent(packet, JSON.stringify(page), budget);
    async function choose(page) {
      const content = JSON.stringify(page);
      if (!fitsContent(packet, content, budget)) return;
      const response = await selectOnly({ ...packet, messages: [{ role: 'user', content }] });
      if (tools.some(t => t.name === response?.name)) return response.args;
    }
    return { fits, choose };
  };
}

// Evidence on a ticket can be set off with quotation marks in prose.
// Do not accept an arbitrary substring: it can remove a condition or a negation.
function sameInscription(selected, written) {
  if (selected === written) return true;
  return ['“”', '「」', '『』', '‘’', '""'].some(([left, right]) => written === left + selected + right);
}

function distinctWriting(story, text) {
  return text?.trim() && text.isWellFormed() && text.trim() !== story.trim() && unique(story, text);
}

// Only the overlap with a complete, independently recognised result may
// reach this viewer. In particular, don't trim a negation off a longer line.
function recognised(story, excerpt, options) {
  const matches = options?.filter(text => text.trim() && text.isWellFormed() && unique(story, text) && excerpt.includes(text));
  return matches?.includes(excerpt) ? excerpt : matches?.length === 1 ? matches[0] : undefined;
}

// Without a selected passage, the blind reader can compare the separately
// signed parts on one page. No one receives today's desired answer.
async function objectOrSetting(review, tool, row, proof) {
  const condition = proof.passages?.[0].author === 'player'
    ? '首段现场中实物已在玩家手中，或后面一人确实亲手将它交给了玩家本人，不是递给别人或仅仅说起'
    : proof.transfer ? '一人确实亲手把这件实物交给了玩家本人，不是递给别人或仅仅说起'
    : proof.inscription ? '这行字当时确实已经写在眼前的实物上' : '玩家当时确实持有这件实物';
  const item = tool('on_object', 'excerpt 只摘这件实物上完整连续的一段原文。', { excerpt: field });
  const onItem = '仅当' + condition + '，逐字指出物件本身能独立看清的一段原字、图像或外观，保留否定和条件。';
  const limits = '不摘口头的话、心声、推测、经手过程、自留记录或旁人的事。多件难辨、没有原段或不确定就答未确认。';
  const story = proof.surroundings ?? row.story;
  const instruction = proof.passages ? '按原顺序读各人当时的表演。只能从一人的一段独立确认，不能拼接。' : '只读当时的故事。';
  let check = review(instruction + onItem + limits, item);
  if (proof.surroundings) {
    const place = tool('visible_result', 'here 只摘原地实际可见的环境结果，整段保留否定。', { here: segments });
    const withItem = proof.transfer || !proof.performer;
    const origin = proof.performer ? '只读当时这个人的表演。区分实际做成的事和他说的话。'
      : '只读当时的现场。不要把画面里的东西当成身边的环境。';
    const scene = review(origin
      + 'visible_result 只指出留在这里、过路人也能一眼看清的静态外观。不要文字、隐情、动作、谁放的、原因或随身物。'
      + (withItem ? '若是手里的东西则改用 on_object。' + onItem : '') + limits,
    place, ...(withItem ? [item] : []));
    if (!withItem || scene.fits({ story })) check = scene;
  }
  const result = await check.choose(proof.passages
    ? { performances: proof.passages.map(p => story.slice(p.start, p.end)) } : { story });
  if (result?.here) {
    const seen = recognised(story, proof.excerpt, result.here);
    if (seen && seen.trim() !== story.trim() && !row.input.includes(seen)) return { seen, here: true };
    return;
  }
  const text = result?.excerpt;
  if (!distinctWriting(story, text)) return;
  if (proof.passages) {
    const at = story.indexOf(text);
    const part = proof.passages.find(p => p.start <= at && p.end >= at + text.length);
    if (!part || story.slice(part.start, part.end).trim() === text.trim()
      || (part.author !== 'player' && row.input.includes(text))) return;
    return { seen: text, part };
  }
  if (proof.transfer && row.input.includes(text)) return;
  if (proof.excerpt === undefined) return { seen: text };
  if (sameInscription(proof.excerpt, text)) return { seen: proof.excerpt };
}

// The old scene sees neither today's desired answer nor who is looking.
// Only the independently recognised portion of the old text can be seen.
async function originalAppearance(review, tool, story, { carried, excerpt }) {
  const result = await review('只读当时这页已经写出的现场。指出确已成立、可以当场看清的实物外观或环境结果。'
    + '每段必须是能独立成立的连续原文，保留否定。不摘字样、秘密、旁人言行、打算、传闻、猜测、比喻或经手过程。没有就答未确认。',
  tool('visible_result', '拿在玩家手里可带走的东西的外观放 inHand，其余现场外观放 here。只摘原文。',
    { here: segments, inHand: segments }, [])).choose({ story });
  if (!result) return;
  const possible = carried ? result.inHand : [...(result.here ?? []), ...(result.inHand ?? [])];
  const seen = recognised(story, excerpt, possible);
  if (!seen) return;
  // Staying in the same room doesn't turn a pocketed object into scenery.
  // A witness on the old page doesn't settle which side is visible today.
  const taken = !!result.inHand?.includes(seen);
  if (taken && result.here?.includes(seen)) return;
  return { seen, carried: taken };
}

// Two pages may be in view while a correction or a change between them
// is not. Check the intervening pages in order. The observer never sees
// this exchange and the earlier pages never see today's question.
async function unchanged(archive, branch, row, { excerpt, carried, changes, continuation, endedAt, surface, elapsedMinutes, siteNow }, review, tool) {
  const later = continuation || row.turnNumber < branch.state.turn;
  const recheckNow = surface === 'setting' || surface === 'player' ? elapsedMinutes > 0 : !surface && siteNow;
  if (!later && !recheckNow) return true;
  const check = review('只核 source 当时确立的这件事，按顺序读 history。'
    + (siteNow ? 'sceneNow 是原址在 clock 这一刻的公开现场，不是旧页的状况。若据此已看不到'
      + (surface === 'posted' ? '原字' : '原来的外观') + '，就不确认。' : '')
    + (endedAt ? 'source.excerpt 是到第 endedAt 楼分别后留下的外观。也核对之前实际做的事和临走时带走的东西；有矛盾不能确认。' : '')
    + (surface === 'posted' ? '同一处的告示仍在原地向外展示，字样未变且没有被遮住才确认。leftInView 是该次分别后留下的变化。翻面、取走、涂改或被覆盖都不确认。'
      : surface === 'player' ? '看玩家身上同一处的痕迹。elapsedMinutes 若有，是从原页到现在已过的总分钟数。只有外观仍然成立才确认；已擦去、换下、处理、自然消退或时效不明都不确认。'
      : surface === 'setting' ? '核对原地外观此刻是否仍直接可见。考虑其后清理、遮盖与已经过的分钟数 elapsedMinutes；有变化或时效不明不确认。'
      : carried ? '玩家仍持有同一件东西、外观和内容没有改变，才确认。转交、替换、遗失、受损、改写或同名难辨都不确认。'
      : '原处这一可见结果仍然成立才确认。leftInView 是在该次离开后已发生的外观变化。若清理、更改、取走或无法辨认，不确认。')
    + '人物的话、玩家推测、未完成的尝试和 unconfirmed 不证明发生了改变，也不能证明交接。无变化可确认，拿不准答未确认。不续写。',
  tool('unchanged', '这一段没有推翻原有结果。', {}));
  const source = { turnNumber: row.turnNumber, story: row.story, excerpt, endedAt, elapsedMinutes };
  if (!later) return !!await check.choose({ source, ...siteNow, history: [] });
  let next = row.turnNumber + 1;
  // A later speaker can undo the result before the page even ends.
  const batch = continuation ? [continuation] : [];
  const byExit = Map.groupBy(changes ?? [], item => item.detail.endedAt);
  const page = count => ({ source, ...siteNow, history: batch.slice(0, count).map(({ row }) => {
    if (surface === 'setting') {
      const { turnNumber, story, unconfirmed, via } = row;
      return { turnNumber, story, unconfirmed, via };
    }
    const later = byExit.get(row.turnNumber);
    return later ? { ...row, leftInView: later.map(item => item.detail.excerpt) } : row;
  }) });
  while (next <= branch.state.turn || batch.length) {
    // Grow by whole pages up to the actual model window. A single oversized
    // or hidden page breaks the proof rather than being silently skipped.
    let count = 0;
    while (next <= branch.state.turn || count < batch.length) {
      const end = Math.min(batch.length + branch.state.turn - next + 1, count ? count * 2 : 1);
      while (batch.length < end) {
        const item = archive.inspectionPage(next++);
        if (!item) return false;
        batch.push(item);
      }
      if (!check.fits(page(end))) break;
      count = end;
    }
    if (!count) return false;
    let high = batch.length;
    while (count + 1 < high) {
      const mid = Math.floor((count + high) / 2);
      if (check.fits(page(mid))) count = mid;
      else high = mid;
    }
    const current = page(count);
    for (const item of batch.splice(0, count)) item.bind();
    if (!await check.choose(current)) return false;
  }
  return true;
}

// A remembered placement is not a live report. Ask what can be seen at
// that exact spot without disclosing the ledger's answer. No part of a
// later withdrawal or anyone's input becomes the observer's experience.
async function visiblePortion(placed, viewer, row, excerpt, review, tool, offered) {
  const check = review('这人刚主动查看自己曾经放东西的位置。placement 是本人当时实际放下的那一段。'
    + '按 history 中同一次停留的后续经过及经过的分钟数 elapsedMinutes（如有），核现在从此人所在处能否直接看清该处、分清原来那份并数清还剩几件。'
    + '同页也按先后核。offered 若有只是此刻当面收到的言行，不凭提问、转述或 unconfirmed 判定余量。'
    + '仅在原处清楚可见、能确认那份已不在时才填 0。需要打开、转移、获准才能看，受遮挡、混放难辨、只知道原数或不确定都答未确认。',
  tool('visible_count', 'spot 仅逐字摘 placement 中存放处的短语，不含人名、过程或来历。remaining 填此刻看清的件数，十进制整数。',
    { spot: field, remaining: field }));
  const kept = placed(viewer, row, excerpt, scene => check.fits({ ...scene, offered }));
  if (!kept) return;
  const { turnNumber, revision, start, scene, remaining } = kept;
  const visible = await check.choose({ ...scene, offered });
  const words = scene.placement;
  if (!visible || visible.remaining !== String(remaining) || !visible.spot.trim() || !visible.spot.isWellFormed()
    || visible.spot.trim() === words.trim() || !unique(words, visible.spot)) return;
  return { turnNumber, revision, start: start + words.indexOf(visible.spot), excerpt: visible.spot, visibleCount: remaining };
}

// No player is offering an object or addressing this viewer. Select an
// outward result without their question, then check the original separately.
export function lookOnOwn(ports, branch, state, traces, { signal, tool, selectOnly, archive }, viewer, prior, placed) {
  // There is no new scene to inspect immediately after this person's
  // entire solo performance. Hearing a line alone is not such a performance.
  if (prior === branch.state.turn && state.time === branch.state.time) {
    const latest = archive.inspectionPage(prior);
    if (!latest) return;
    const [first, second] = latest.performances;
    if (!second && first?.own && first.author === viewer && first.text === latest.row.story) return;
    latest.bind();
  }
  const look = tool('look_here', '决定下一步前，可以自己环顾这里，看看目前一眼可见的环境。不知道谁来过或在想什么。', {});
  const review = reviewer(ports, signal, tool, selectOnly);
  let verify, receipt;
  async function inspect() {
    const instruction = '从此次停留的已发表现场 history 中，选出一处今天仍能直接看到的环境外观。'
      + '只摘完整连续的原段，保留条件和否定。不要人物、言行、推测、随身物、文字、画中景物或来历。不能确认就不选。';
    const fields = { from: field, excerpt: field };
    const find = review(instruction, tool('show_detail', 'from 填所选原页的楼号，excerpt 只摘当时留下的静态外观。', fields));
    const history = traces.currentScenes(rows => find.fits({ history: rows }));
    if (!history.length) return;
    const count = placed && review(instruction + '另可确认本人存放处的现状。',
      tool('show_detail', '普通外观摘原段，不填 surface。' + placementHint,
        { ...fields, surface: { type: 'string', enum: ['placement'] } }, ['from', 'excerpt']));
    const ask = count && count.fits({ history }) ? count : find;
    const choice = await ask.choose({ history });
    const shown = choice && history.find(p => String(p.turnNumber) === choice.from);
    if (!shown || !choice.excerpt.trim() || !choice.excerpt.isWellFormed() || !unique(shown.story, choice.excerpt)) return;
    const page = archive.inspectionPage(shown.turnNumber);
    if (!page) return;
    const { row } = page;
    const { excerpt } = choice;
    if (choice.surface === 'placement') {
      const detail = await visiblePortion(placed, viewer, row, excerpt, review, tool);
      if (detail) return { view: ownObservation(detail), bind() { receipt = detail; } };
      return;
    }
    const read = () => physicalDetail(ports, branch, { row, excerpt, surface: 'setting' }, state.locationId);
    const proof = read();
    if (!proof) return;
    page.bind();
    verify = () => requireLwn(isDeepStrictEqual(read(), proof), 'LWN_STALE_SOURCE');
    const { foreground: story, remainder, turnNumber, revision } = proof;
    const visible = await review('只读这段当时发生的事。逐字指出到末尾确已留下、过路人能一眼看清的环境静态外观。'
      + '逐段保留条件和否定，不摘姓名、来历、人物动作、对话、心思、身体、随身物、画面或任何文字内容。没有就答未确认。',
    tool('visible_result', 'here 每项只取能独立成立的一处完整原文。', { here: segments })).choose({ story });
    if (!visible?.here?.includes(excerpt)) return;
    const continuation = remainder ? { row: { turnNumber, story: remainder }, bind: verify } : undefined;
    const elapsedMinutes = ports.work.calendar ? state.time - proof.time : undefined;
    if (ports.work.calendar) requireLwn(Number.isSafeInteger(elapsedMinutes) && elapsedMinutes >= 0, 'LWN_STALE_SOURCE');
    // The resident is still here. A wait can change the scene before a
    // single new line has been published, even on this very turn.
    const sceneNow = elapsedMinutes && sceneAt(ports.work.calendar.sceneWindows?.[state.locationId], state.time)?.text;
    const siteNow = sceneNow ? { clock: localTime(ports.work.calendar, state.time), sceneNow } : undefined;
    if (!await unchanged(archive, branch, { turnNumber, story },
      { excerpt, continuation, surface: 'setting', elapsedMinutes, siteNow }, review, tool)) return;
    verify();
    const detail = { turnNumber, revision, start: row.story.indexOf(excerpt), excerpt, ...(proof.onSite && { onSite: true }) };
    return { view: ownObservation(detail), bind() { receipt = detail; } };
  }
  return { look, inspect, spareOnly: true, get receipt() { return receipt; }, verify() { verify?.(); } };
}

// People in one conversation can choose independently. Do not disclose
// even a candidate title before that choice. The writer receives neither
// the person's draft nor their memories.
export function closeUp(ports, branch, signal, source, travel, tool, selectOnly, archive, originalInput, id, placed, observedAt) {
  const { state } = branch;
  const look = tool('look_here', '想亲眼检查周围环境、身上露出的痕迹或当面展示的东西时用。先看清再判断，别把对方的话当成自己亲见。不必预先知道有什么。', {});
  let verify, prior;
  function receive(detail) {
    const receipt = source.circle
      ? { inspections: [...(source.inspections ?? []), { viewer: id, ...detail,
        ...(source.address.indexOf(id) > 0 && { afterSpeakers: true }) }] }
      : { closeUp: detail };
    const view = projectSources([{ ...source, ...receipt }], id, originalInput, '', ports.work).at(-1);
    return { view, bind() { Object.assign(source, receipt); } };
  }
  async function inspect() {
    const front = travel.arrivalView || travel.frontView;
    const { history, recalledHistory = [], inputText, place, clock, sceneNow, measuredAt } = JSON.parse(front.messages[0].content);
    const site = sceneNow ? { clock, sceneNow } : undefined;
    // measuredAt includes waits and travel in this turn, before commitment.
    const settingSince = turnNumber => measuredAt > turnNumber ? site : undefined;
    const offered = originalInput.slice(source.start, source.end);
    if (!offered || offered !== travel.excerpt || !inputText.includes(offered)) return;
    const recipient = ports.work.nameOf(id) ? { id, name: ports.work.nameOf(id) } : { from: travel.from };
    prior = previousResults(ports, branch, source.locationId);
    const shown = await findShown(ports, branch, { place, inputText, offered, recipient, history, recalledHistory },
      signal, tool, selectOnly, archive, prior, placed);
    if (!shown) return;
    const review = reviewer(ports, signal, tool, selectOnly);
    if (shown.surface === 'placement') {
      const detail = await visiblePortion(placed, id, shown.row, shown.excerpt, review, tool, offered);
      return detail && receive(detail);
    }
    if (shown.result) {
      const original = archive.inspectionPage(shown.result.turnNumber);
      if (!original) return;
      original.bind();
      const { excerpt, endedAt } = shown.result;
      const facts = { excerpt, endedAt, changes: prior.later(shown.result), siteNow: settingSince(endedAt) };
      if (!await unchanged(archive, branch, original.row, facts, review, tool)) return;
      prior.verify();
      return receive(shown.result);
    }
    const { row, excerpt } = shown;
    const read = () => physicalDetail(ports, branch, shown, source.locationId, observedAt);
    const proof = read();
    if (!proof) return;
    let story = proof.foreground ?? row.story, remainder = proof.remainder;
    let seen = excerpt, carried = false;
    let changes;
    const readChanges = () => visibleChanges(ports, branch, source.locationId, proof.priorStay, state.turn)
      .filter(item => item.detail.endedAt > row.turnNumber);
    verify = () => requireLwn(isDeepStrictEqual(read(), proof)
      && (!changes || isDeepStrictEqual(readChanges(), changes)), 'LWN_STALE_SOURCE');
    let onSite;
    if (proof.surface === 'posted') {
      const result = await review('只读当时真正发表的这一段。仅认末尾仍留在原处、面向过路人直接展示的实物上的完整原字。'
        + '保留条件、限制和否定。不是说出的话、心思、拟稿、转述、照片、藏着的另一面或需要许可翻看的东西。没有或难辨就答未确认。',
      tool('posted_text', 'excerpt 只摘当时公开留在原地的一段完整连续原字，不带谁做了什么。', { excerpt: field })).choose({ story });
      const text = result?.excerpt;
      if (!distinctWriting(story, text) || !sameInscription(seen, text)) return;
    } else if (proof.surface === 'player') {
      const result = await review('只读当时现场。只摘到这段末尾实际留在玩家本人身体或穿戴上的、能从外面看见的痕迹。'
        + '保留否定和条件。不要经手过程、来历、感觉、诊断、猜测、照片、物件文字、旁人或隐情。没有独立原段就答未确认。',
      tool('visible_result', 'onPlayer 只列玩家身上能独立看清的连续原文。', { onPlayer: segments })).choose({ story });
      seen = recognised(story, excerpt, result?.onPlayer);
      if (!seen || seen.trim() === story.trim() || row.input.includes(seen)) return;
    } else if (proof.surroundings || proof.transfer || proof.objectOnly || proof.inscription) {
      const detail = await objectOrSetting(review, tool, { story, input: row.input }, proof);
      if (!detail) return;
      seen = detail.seen;
      onSite = detail.here;
      if (detail.part) {
        story = row.story.slice(detail.part.start, detail.part.end);
        remainder = row.story.slice(detail.part.end).trimStart();
      }
      if (onSite && !proof.performer && !await publishedAppearance(ports, signal, seen, tool, selectOnly)) return;
      carried = !onSite && !proof.inscription;
    } else {
      const appearance = await originalAppearance(review, tool, story, proof);
      if (!appearance) return;
      ({ seen, carried } = appearance);
    }
    if (proof.priorStay !== undefined && !carried) changes = readChanges();
    const original = { turnNumber: row.turnNumber, story: onSite ? proof.surroundings : story };
    const continuation = remainder
      ? { row: { turnNumber: row.turnNumber, story: remainder }, bind: verify } : undefined;
    // The search can be led by today's question, even with all pages in
    // view. Check later changes without that question before disclosure.
    const { surface, elapsedMinutes } = proof;
    // A same-turn arrival uses the destination view above, not the branch's
    // pre-move snapshot. Only the present-tense checks need its conditions.
    const siteNow = surface === 'posted' ? site
      : !surface && !carried && !proof.inscription ? settingSince(row.turnNumber) : undefined;
    const facts = { carried, changes, continuation, excerpt: seen, surface, elapsedMinutes, siteNow };
    if (!await unchanged(archive, branch, original, facts, review, tool)) return;
    if (surface === 'posted') {
      // The direction the sign faces matters. Use the last printed scene
      // at this site, not the player's thoughts or the actor's own notes.
      let nearby;
      if (state.turn > row.turnNumber && source.locationId === state.locationId && !state.lwnStop?.inTransit) {
        const last = archive.inspectionPage(state.turn);
        if (!last) return;
        const recent = last.row;
        if (!recent.via && !recent.unconfirmed && recent.story) {
          last.bind();
          nearby = { turnNumber: recent.turnNumber, story: recent.story };
        }
      }
      const visible = await review('story 是原处的留字，nearby 若有是刚才的现场。recipient 现在主动看，offered 是实际收到的这一段。'
        + (siteNow ? '以此地在 clock 这一刻的 sceneNow 为准，旧页能读不代表眼下能读。' : '')
        + '只核从此人眼下的位置是否能直接读清整段原字。方向不对、看不清、还得靠近、翻看或听人说才知道的，答未确认。不推断字样真假。',
      tool('visible_now', '此人现在可以独自看清这一整段留字。', {})).choose({ story, excerpt: seen, recipient, nearby, offered, ...siteNow });
      if (!visible) return;
    } else if (surface === 'player') {
      const visible = await review('只凭 offered 判断对方此刻能否看清玩家身上的 excerpt 全段。须已当面露出同一处且这段全是外观。'
        + '遮挡、只听说、转向别处、尚需许可、动作改变了痕迹或看不清，答未确认。不要推断原因或伤情。',
      tool('visible_now', '这处外观现在确实完整可见。', {})).choose({ excerpt: seen, offered });
      if (!visible) return;
    } else if (carried || proof.inscription) {
      // Today can determine visibility, never the past. Only the action
      // actually delivered to this person can authorize this particular view.
      const exposed = await review('只看 offered 实际交给对方看的这一面。story 是原物当时的依据。'
        + '仅在 excerpt 是保留了条件和否定的完整原文、offered 已让此人看见同一物件上的这一整段时确认；谈及、猜测、藏着、只露另一面、未展开、遮了部分或还需同意都不确认。',
      tool('visible_now', '此刻确实向他展示了这件实物的这一面，整段都能看见。', {})).choose({ story, excerpt: seen, offered });
      if (!exposed) return;
    }
    verify();
    const { turnNumber, revision } = proof;
    // The selected span is unique on the page, the recognised part may
    // also occur in another speaker's lines.
    const start = onSite ? row.story.indexOf(excerpt) + excerpt.indexOf(seen) : row.story.indexOf(seen);
    return receive({ turnNumber, revision, start, excerpt: seen, ...(onSite && { onSite: true }),
      ...(surface === 'posted' && { posted: true }) });
  }
  return { look, inspect, verify() { prior?.verify(); verify?.(); } };
}
