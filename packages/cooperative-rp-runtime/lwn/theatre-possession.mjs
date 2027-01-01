import { isDeepStrictEqual } from 'node:util';
import { readTeamStoreChangeStamp } from '../team-engine/store.mjs';
import { fitsContent } from './continuity.mjs';
import { historyExcerpt } from './history-page.mjs';
import { signedPlayerPage } from './player-memory.mjs';
import { stageCrossingReader } from './theatre-stage.mjs';
import { countedView, deliveryTo, stockReader, verifiedStock } from './theatre-stocktake.mjs';
import { requireLwn } from './work.mjs';

// One identity is one occurrence on a signed page, not the spelling of
// an item throughout a work. Forks remap turn IDs but preserve these spans.
const kind = 'lwn-physical';
const field = { type: 'string', minLength: 1 };
const objects = ['held', 'given', 'left', 'spent'];
const injuries = ['impaired', 'tended'];
const states = [...objects, ...injuries];
const key = ({ from, subject }) => JSON.stringify([from, subject]);
const pointer = (check, archivedAtTurn) => ({ kind, itemId: key(check), title: '', payload: {}, archivedAtTurn });

const origins = 'lwn-physical-origins';
const target = { from: field, subject: field };
const rows = (properties, required = Object.keys(properties)) => ({ type: 'array', minItems: 1,
  items: { type: 'object', properties, required, additionalProperties: false } });

export function fileCondition(nextState, lwn, { checks, additions }, turnNumber) {
  const [first, ...related] = checks;
  lwn.condition = first;
  if (related.length) lwn.alsoChecked = related;
  nextState.lwnLastCheck = turnNumber;
  const records = checks.map(check => pointer(check, turnNumber));
  for (const [itemId, spans] of additions) {
    records.push({ kind: origins, itemId, title: '', payload: { spans }, archivedAtTurn: turnNumber });
  }
  nextState.pendingArchives = [...(nextState.pendingArchives ?? []), ...records];
}

function unique(text, excerpt) {
  return typeof excerpt === 'string' && excerpt.trim() && excerpt.isWellFormed()
    && text.includes(excerpt) && text.indexOf(excerpt) === text.lastIndexOf(excerpt);
}

function published(item) {
  return item.via ? { messageOnly: true } : item.unconfirmed ? { unconfirmed: true } : { story: item.story };
}

// Only one performance can support the complete result. The person who
// actually took the item has to be its signatory, even if still unnamed.
function evidence(page, excerpt, status, intermediate) {
  if (page.reportOnly || !unique(page.story, excerpt)
    || !(states.includes(status) || intermediate && status === 'passed')) return;
  const part = page.parts.find(p => p.text.includes(excerpt));
  if (!part || status === 'given' && part.author === 'player') return;
  return { status, excerpt, at: page.n, author: part.author,
    ...(status === 'left' && { locationId: page.locationId }) };
}

// No name matching: each intermediate hand must have its own signed
// performance. Two people can act in sequence on the very same page.
function follow(before, { handoffs = [], ...last }, read) {
  const trail = [];
  let previous = before, end;
  for (const change of [...handoffs, last]) {
    const page = read(change.at);
    if (!page) return;
    const result = evidence(page, change.excerpt, change.status, change !== last);
    if (!result || handoffs.length && injuries.includes(result.status) || !possible(previous, result, page)) return;
    const start = page.story.indexOf(result.excerpt);
    if (end && (page.n < previous.at || page.n === previous.at && start < end)) return;
    end = start + result.excerpt.length;
    previous = result;
    trail.push({ ...result, revision: page.revision });
  }
  const { revision: resultRevision, ...result } = trail.pop();
  return { result, resultRevision, ...(trail.length && { handoffs: trail }) };
}

function projection(check, locationId) {
  if (check.unit) return countedView(check, locationId);
  const { from, subject, through, result } = check;
  const { status, excerpt, at } = result;
  return { from, subject, through, at, status, excerpt,
    ...(check.affected && { affected: check.affected }),
    ...(status === 'left' && { here: result.locationId === locationId }) };
}

function together(checks, site, last = false) {
  const [first, ...rest] = checks.map(check => projection(check, site));
  return last ? { lastChecked: first, ...(rest.length && { lastRelated: rest }) }
    : { checked: first, ...(rest.length && { alsoChecked: rest }) };
}

function add(packet, budget, extra, instruction) {
  const message = packet.messages[0];
  const content = JSON.stringify({ ...JSON.parse(message.content), ...extra });
  const expanded = { ...packet, system: packet.system + instruction };
  if (fitsContent(expanded, content, budget)) return { ...expanded, messages: [{ ...message, content }] };
}

const meaning = 'held 在玩家手里或随身；given 当事人亲手收走；left 留在原地，here 仅表示是否同一地点；spent 这一份已耗尽，不等于容器没了。'
  + 'impaired 这处伤仍有实际影响；tended 已处理或缓解，以原文为准，不保证痊愈。'
  + '已核的伤处标 affected 为 performer 时属于原段中亲自做出动作的人，不属于玩家；未标时属于玩家。';
const reminder = 'checked 和 alsoChecked 是这次行动前核到的物件或伤处，结合后来变化接戏。耗尽的一份不能再用，不代人归还。' + meaning;
const quantities = 'counted 是按整件清点的这一批。total 是原数，held 在玩家手里，left 在原处，here 只指是否在原处。'
  + 'startedInHand 表示最初就在手里，没有固定存放处。'
  + 'withOthers 在别人手里，spent 已经用掉，placed 另放在外，nearby 仅列此地各份的放下原段和余量，不等于有权拿。'
  + '不能超出各自持有量、隔地取用或替别人领取。按实际发生写清经手动作和件数。';
const rule = '只核 subject 所指的同一件实物、同一份耗材或同一人身上的同一处伤，也可核当事人自己表现的受限和处理。' + meaning
  + '判断已经做成的事，不把说法、答应、猜想或隐情当作交割、耗用、获救或诊断。留在原地的东西，须先在原处取走才能带到别处。别替别人行动。'
  + 'excerpt 必须逐字摘出完整结果，保留条件、否定和限制。同名难辨、后来又变了而依据不足或不确定，答未确认。';

// No per-turn assessor. Only a writer asking about a specific earlier
// occurrence can open the continuous record or propose an updated fact.
export function personalCondition({ work, store, budget, hasHiddenTurns }, branch, request, tool, selectOnly) {
  const { branchId, state } = branch;
  const since = work.lifeStart ?? 0;
  const pages = new Map(), snapshots = new Map(), indexes = new Map(), spans = new Map();
  const arrivals = new Map(), crossing = stageCrossingReader({ work, store }, branch);
  let stable, established;
  const inspect = tool('check_condition', '若行动取决于旧物还在谁手里、是否已经用掉或自己、在场者的伤势，先核目前状态。'
    + 'from 填本世 history、recalledHistory 的楼号，subject 摘该页能指明它的原字；曾核过的照原出处填。'
    + '需同时核实其他物件或伤处，列入 also。每一件只列一次。',
  { ...target, also: rows(target) }, Object.keys(target));
  const stock = work.stocktake && stockReader({ work, budget }, request.signal, tool, selectOnly);
  const count = stock && tool('check_condition', inspect.description
    + '对已点清的一批整件，填首次清点的出处和原单位 unit。主项和 also 里每项分别填，普通物件和伤处不填单位。',
  { ...target, also: rows({ ...target, unit: field }, Object.keys(target)), unit: field }, Object.keys(target));

  function read(n) {
    if (!Number.isSafeInteger(n) || n <= since || n > state.turn) return;
    const turn = store.readTurnByNumber({ branchId, turnNumber: n });
    if (!turn || turn.hiddenFromContext) return;
    requireLwn(turn.branchId === branchId && turn.turnNumber === n && turn.turnId && turn.tier === 'lwn'
      && Number.isSafeInteger(turn.revision) && turn.trace?.lwn?.binding?.experiment === 'preview', 'LWN_STALE_SOURCE');
    const { row, performances, turnId, revision } = signedPlayerPage(store, work, turn);
    const { condition, alsoChecked, sources } = turn.trace.lwn;
    const [edge] = sources;
    const landing = edge?.destinationId && !edge.inTransit && !edge.interrupted;
    const reportOnly = !!(row.via || row.unconfirmed || turn.trace.lwn.return || edge?.inTransit);
    const acts = sources.filter(s => s.origin === 'story' && s.kind === 'performance');
    let signed;
    const parts = [];
    for (const [i, p] of performances.entries()) {
      const act = acts[i];
      if (act.atOrigin || act.remote || (p.author !== 'player' && !p.own)) continue;
      if (act.destinationId ? !landing || act.destinationId !== edge.destinationId || act.transition !== 'accompany'
        : landing && act.locationId !== edge.destinationId) continue;
      if (stock && p.own) {
        signed ??= store.trustedStatements(turn);
        p.delivery = deliveryTo(sources, p.author, { ...row, signed });
      }
      if (!act.circle || !p.own || act.receivers.length < 2) {
        parts.push(p);
        continue;
      }
      // Sharing a scene is not enough. A recipient must have personally
      // received the other performer's move as well as signed their own.
      signed ??= store.trustedStatements(turn);
      const shownTo = signed.filter(r => r.actorId !== p.author && act.receivers.includes(r.actorId)
        && r.perceptions?.some(v => v.kind === 'performance' && v.relation === 'observed'
          && v.shared && v.author === p.author && v.excerpt === p.text)).map(r => r.actorId);
      parts.push({ ...p, shownTo });
    }
    return { n, story: row.story, parts, ...(landing && { arrival: edge }),
      turnId, revision, input: row.input, reportOnly, via: row.via, unconfirmed: row.unconfirmed,
      departures: sources.filter(s => s.transition === 'leave').map(s => s.author),
      checks: condition ? [condition, ...alsoChecked ?? []] : [] };
  }
  function readPlace(n) {
    const saved = store.readTurnState({ branchId, turnNumber: n });
    requireLwn(saved?.workId === work.revision && saved.turn === n, 'LWN_STALE_SOURCE');
    return { time: saved.time, locationId: saved.locationId };
  }
  // Only the endpoints need a clock or a site. Reading each intervening
  // performance must not deserialize the whole world at every step.
  const lookup = ({ kind, itemId, throughTurn }) => store.readArchivedEntries({ branchId, kind, itemId, throughTurn });
  function uninterrupted({ from, through }) {
    if (!hasHiddenTurns()) return true;
    const limit = through - from + 1;
    const rows = store.readStoryTurns({ branchId, beforeTurn: through + 1, limit });
    return rows.length === limit && rows.every((row, i) => row.turnNumber === from + i && !row.hiddenFromContext);
  }
  function cached(cache, id, read) {
    if (!cache.has(id)) {
      stable = undefined;
      cache.set(id, read(id));
    }
    return cache.get(id);
  }
  const page = n => cached(pages, n, read);
  const place = n => cached(snapshots, n, readPlace);
  function original(n) {
    const item = page(n);
    if (item?.arrival) {
      const trip = cached(arrivals, n, crossing);
      requireLwn(trip.turnId === item.turnId && trip.revision === item.revision && isDeepStrictEqual(trip.edge, item.arrival),
        'LWN_STALE_SOURCE');
    }
    return item;
  }
  function located(n) {
    const item = original(n);
    if (item) return { ...item, locationId: place(n).locationId };
  }
  function entries(kind, itemId, throughTurn = state.turn) {
    const id = JSON.stringify([kind, itemId, throughTurn]);
    return cached(indexes, id, () => ({ kind, itemId, throughTurn, records: lookup({ kind, itemId, throughTurn }) })).records;
  }
  function verify() {
    if (!pages.size && !indexes.size) return;
    const stamp = readTeamStoreChangeStamp(store);
    if (typeof stamp === 'symbol' && stamp === stable) return;
    for (const [n, old] of pages) requireLwn(isDeepStrictEqual(old, read(n)), 'LWN_STALE_SOURCE');
    for (const [n, old] of snapshots) requireLwn(isDeepStrictEqual(old, readPlace(n)), 'LWN_STALE_SOURCE');
    for (const [n, trip] of arrivals) requireLwn(isDeepStrictEqual(trip, crossing(n)), 'LWN_STALE_SOURCE');
    for (const entry of indexes.values()) requireLwn(isDeepStrictEqual(entry.records, lookup(entry)), 'LWN_STALE_SOURCE');
    for (const [ref, clear] of spans) requireLwn(clear === uninterrupted(ref), 'LWN_STALE_SOURCE');
    stable = typeof stamp === 'symbol' && stamp === readTeamStoreChangeStamp(store) ? stamp : undefined;
  }
  function sameSource(check) {
    const first = original(check.from);
    return first && !first.reportOnly && first.revision === check.revision && unique(first.story, check.subject)
      && first.parts.some(p => p.text.includes(check.subject));
  }
  function prior(ref, visit) {
    const id = key(ref);
    const found = entries(kind, id);
    if (!found.length) return;
    const n = found[0].archivedAtTurn;
    requireLwn(n > ref.from && n <= state.turn && isDeepStrictEqual(found, [pointer(ref, n)]), 'LWN_STALE_SOURCE');
    const saved = page(n);
    // Never retreat behind a hidden or superseded record to find a more
    // favourable version of the same item.
    if (!saved) return null;
    const matches = saved.checks.filter(check => key(check) === id);
    const [check] = matches;
    requireLwn(matches.length === 1 && [n - 1, n].includes(check.through)
      && check.result?.at >= check.from && check.result.at <= check.through, 'LWN_STALE_SOURCE');
    if (!sameSource(check)) return null;
    if (check.affected !== undefined) {
      const { result } = check;
      if (check.affected !== 'performer' || !injuries.includes(result.status) || check.unit !== undefined
        || !original(check.from).parts.some(p => p.own && p.author === result.author && p.text.includes(check.subject))) return null;
    }
    if (check.unit !== undefined) {
      requireLwn(stock && typeof check.unit === 'string' && check.unit.trim()
        && check.unit.isWellFormed(), 'LWN_STALE_SOURCE');
      return cached(spans, check, uninterrupted) && verifiedStock(check, n, located, visit) ? check : null;
    }
    const { result, handoffs, resultRevision } = check;
    if (handoffs !== undefined) requireLwn(Array.isArray(handoffs) && handoffs.length > 0
      && handoffs.every(step => Number.isSafeInteger(step?.at) && step.at >= check.from && step.at <= result.at),
    'LWN_STALE_SOURCE');
    const replay = follow(undefined, { ...result, handoffs }, handoffs || result.status === 'left' ? located : original);
    if (!replay || !isDeepStrictEqual(replay.result, result) || !isDeepStrictEqual(replay.handoffs, handoffs)
      || resultRevision !== undefined && resultRevision !== replay.resultRevision) return null;
    if (!cached(spans, check, uninterrupted)) return null;
    return check;
  }
  // Follow just the chosen personal action, not the player's current
  // question. Another lot can reserve a different span of the same page
  // later, so look up the version that actually registered this span.
  function registered(at, start, end) {
    let through = state.turn;
    while (through >= at) {
      const [record] = entries(origins, String(at), through);
      if (!record) return;
      const n = record.archivedAtTurn;
      requireLwn(Number.isSafeInteger(n) && n >= at && n <= through && Array.isArray(record.payload?.spans), 'LWN_STALE_SOURCE');
      if (!record.payload.spans.some(([a, b]) => a <= start && b >= end)) return;
      const saved = page(n);
      if (!saved) return;
      const found = saved.checks.filter(c => c.unit && c.moves?.some(step => step.at === at
        && step.start <= start && step.start + step.excerpt.length >= end));
      if (found.length) return found.length === 1 ? found[0] : undefined;
      through = n - 1;
    }
  }

  // A remembered performance is a clue, not authority to read the player's
  // findings. Return a pointer only; the actor's own inbox must reopen it.
  function* laterEffort(actorId, n, words, lastPersonal) {
    if (n <= since || n >= lastPersonal || !state.lwnLastCheck || state.lwnLastCheck < lastPersonal) return;
    const [index] = entries(origins, String(n));
    if (!index) return;
    requireLwn(Array.isArray(index.payload?.spans), 'LWN_STALE_SOURCE');
    const first = original(n);
    if (!first?.parts.some(p => p.author === actorId && p.own && p.text === words)) return;
    for (const [start, end] of index.payload.spans) {
      const subject = first.story.slice(start, end);
      if (!words.includes(subject)) continue;
      const ref = { from: n, subject };
      const [record] = entries(kind, key(ref));
      if (!record || record.archivedAtTurn < lastPersonal) continue;
      const saved = page(record.archivedAtTurn);
      if (!saved?.checks.some(c => c.affected === 'performer' && key(c) === key(ref))) continue;
      const check = prior(ref);
      if (check?.affected !== 'performer' || check.through < lastPersonal || check.result.author !== actorId) continue;
      const { at, excerpt } = check.result;
      if (at > n && at <= lastPersonal) yield { at, excerpt };
    }
  }

  function ownLines({ actorId, messages }, departureTurn) {
    const view = JSON.parse(messages[0].content);
    const performances = ({ turnNumber, perceptions }) => (perceptions ?? []).filter(p => p.author === actorId)
      .map(p => ({ at: turnNumber, words: historyExcerpt(p, 'own', 'performance') }))
      .filter(row => row.at > since && row.words);
    const history = [...view.history, ...view.recalledHistory ?? [], ...view.reading?.history ?? []].flatMap(performances);
    // The verified departure is sent as current instead of a duplicate history
    // row. Only ownScene can supply this address; never infer it from the text.
    const departure = departureTurn > since && view.self?.id === actorId
      ? performances({ turnNumber: departureTurn, perceptions: view.current }) : [];
    return { history, departure };
  }

  const recall = stock && tool('check_own', '若要弄清自己曾怎样经手一批东西，at 填本人经历里的楼号，excerpt 摘自己那次取用或交接的一段原话。只回看自己的言行。',
    { at: field, excerpt: field });
  const handling = stock && {
    offer(packet, departureTurn) {
      const { history, departure } = ownLines(packet, departureTurn);
      if (departure.length) {
        const page = original(departureTurn);
        if (page?.departures.includes(packet.actorId) && departure.some(line =>
          page.parts.some(p => p.own && p.author === packet.actorId && p.text === line.words))) {
          const addressed = { ...recall, description: recall.description + 'current 中本人离场时的言行在第' + departureTurn + '楼。' };
          const candidate = { ...packet, tools: [...packet.tools, addressed] };
          if (fitsContent(candidate, packet.messages[0].content, budget)) return { packet: candidate, departureTurn };
        }
      }
      if (!history.length) return;
      const candidate = { ...packet, tools: [...packet.tools, recall] };
      if (fitsContent(candidate, packet.messages[0].content, budget)) return { packet: candidate };
    },
    placed(id, { turnNumber, story }, excerpt, fits) {
      if (state.lwnStop?.inTransit || turnNumber <= since || turnNumber < (state.lwnPrevious?.turnNumber ?? 0)
        || !unique(story, excerpt)) return;
      const source = original(turnNumber);
      if (!source || source.story !== story) return;
      const offset = story.indexOf(excerpt);
      const anchor = registered(turnNumber, offset, offset + excerpt.length);
      if (!anchor) return;
      let deposit;
      const verified = prior(anchor, step => {
        if (step.at === turnNumber && step.author === id && step.move === 'put_down'
          && step.locationId === state.locationId && step.excerpt.includes(excerpt)) deposit = step;
      });
      // A count that stopped before the last page is not evidence of
      // today's contents. Never use the player's uncommitted proposal.
      if (!deposit || verified?.through !== state.turn) return;
      const left = verified.result.deposits?.find(item => item.at === turnNumber && item.excerpt === deposit.excerpt);
      const history = [];
      const scene = { placement: deposit.excerpt, history };
      if (work.calendar) {
        scene.elapsedMinutes = request.contact.nextState.time - place(turnNumber).time;
        requireLwn(Number.isSafeInteger(scene.elapsedMinutes) && scene.elapsedMinutes >= 0, 'LWN_STALE_SOURCE');
      }
      // Use the same signed pages as the count. Stop as soon as the
      // complete view no longer fits; a partial view might hide a change.
      let probe = 1;
      for (let n = turnNumber; n <= state.turn; n++) {
        const item = page(n);
        if (!item || item.departures.includes(id)) return;
        history.push({ turnNumber: n, ...published(item) });
        if (history.length === probe) {
          if (!fits(scene)) return;
          probe *= 2;
        }
      }
      return { turnNumber, revision: source.revision, start: deposit.start, scene, remaining: left?.amount ?? 0 };
    },
    read(packet, { at, excerpt }, lastPersonal, departureTurn) {
      const n = Number(at), id = packet.actorId;
      if (!Number.isSafeInteger(n) || String(n) !== at || n <= since || n > lastPersonal) return;
      const lines = ownLines(packet, departureTurn);
      const visible = (n === departureTurn ? lines.departure : lines.history).find(row => row.at === n && unique(row.words, excerpt));
      if (!visible) return;
      const source = original(n);
      if (!source || !source.parts.some(p => p.own && p.author === id && p.text === visible.words)
        || !unique(source.story, excerpt)) return;
      const start = source.story.indexOf(excerpt);
      const anchor = registered(n, start, start + excerpt.length);
      if (!anchor) return;
      const moves = [];
      const verified = prior(anchor, (step, next) => {
        if (step.author !== id) return;
        // The same outstretched hand can be met by acceptance or refusal.
        // Do not let a private answer change the giver's recollection.
        if (step.move === 'pass' && !original(step.at).parts.some(p => p.author === next.author
          && p.text.includes(next.excerpt) && p.shownTo?.includes(id))) return;
        moves.push(step);
      });
      if (!verified || verified.through < lastPersonal
        || !moves.some(step => step.at === n && step.excerpt.includes(excerpt))) return;
      // Return the actor's complete performances, never the clerk's
      // excerpts, inferred quantities, transaction types or counterparty.
      const history = [];
      for (const step of moves) {
        const own = original(step.at).parts.find(p => p.own && p.author === id && p.text.includes(step.excerpt));
        if (!own) return;
        if (history.at(-1)?.turnNumber !== step.at || history.at(-1).words !== own.text) {
          history.push({ turnNumber: step.at, words: own.text });
        }
      }
      return history;
    },
  };

  function offer(packet) {
    let ready = packet;
    const last = state.lwnLastCheck;
    if (last !== undefined) {
      requireLwn(Number.isSafeInteger(last) && last > since && last <= state.turn, 'LWN_STALE_SOURCE');
      const saved = page(last);
      if (saved && (hasHiddenTurns() || saved.checks.some(c => c.unit))) {
        // A count can have many changing hands. Do not replay that chain
        // to start an unrelated scene; offer the source, not a stale balance.
        const checkSources = saved.checks.filter(sameSource).map(({ from, subject, unit }) =>
          ({ from, subject, ...(unit && { unit }) }));
        if (checkSources.length) ready = add(packet, budget, { checkSources },
          'checkSources 只是可查的原文出处，不证明现在的状态。') ?? packet;
      } else if (saved) {
        requireLwn(saved.checks.length, 'LWN_STALE_SOURCE');
        const recent = saved.checks.filter(check => {
          const confirmed = prior(check);
          if (!confirmed) return false;
          requireLwn(isDeepStrictEqual(confirmed, check), 'LWN_STALE_SOURCE');
          return true;
        });
        if (recent.length) ready = add(packet, budget, together(recent, state.locationId, true),
          'lastChecked 和 lastRelated 仅为玩家上回核到各自 through 楼的结果，不是完整清单。后来发生的事另核，不替旁人补听。' + meaning) ?? packet;
      }
    }
    const body = ready.messages[0].content;
    const { history, recalledHistory, lastChecked, checkSources } = JSON.parse(body);
    if (!lastChecked && !checkSources && ![...history, ...(recalledHistory ?? [])]
      .some(p => p.turnNumber > since && p.story?.trim() && !p.via && !p.unconfirmed)) return ready;
    if (count) {
      const full = { ...ready, tools: [...ready.tools, count] };
      if (fitsContent(full, body, budget)) return full;
    }
    const proposal = { ...ready, tools: [...ready.tools, inspect] };
    return fitsContent(proposal, body, budget) ? proposal : ready;
  }
  // A single item keeps the small envelope. For several, bind every
  // answer to its own reference rather than the order of model output.
  function reader(count, description, fields) {
    const many = count > 1;
    const schema = many ? { results: rows({ ref: field, ...fields }) } : fields;
    const system = rule + description + (many ? '按 ref 分清各项，逐项只读自己的出处和后续。只报有依据的项，每项至多一次。' : '');
    const packet = { role: 'player', signal: request.signal, maxTokens: budget.maxTokens, system,
      tools: [tool('physical_result', '仅确认有明确依据的实际结果。', schema)] };
    function prepare(body, relay) {
      const content = JSON.stringify(body);
      if (relay) {
        const handoffs = rows({ ...(many && { ref: field }), ...(fields.at && { at: field }),
          status: { ...field, enum: ['held', 'given', 'left', 'passed'] }, excerpt: field });
        const description = '若中途还有交接，handoffs 按原文先后逐段列出末次结果之前的换手（含原持有人交还）。'
          + '同页也分开，每段只用一次。两人直接交接时，原持有人递出用 passed，须有同页另一人亲自接下的 given。末次仍照常填，不重复列。';
        const expanded = { ...packet, tools: [tool('physical_result', packet.tools[0].description + description,
          { ...schema, handoffs }, Object.keys(schema))] };
        if (fitsContent(expanded, content, budget)) return () => select(expanded, content);
        // Split history rather than dropping the means to prove a transfer.
        // A single performance can still prove one result without a relay.
        if (body.history?.length > 1) return;
      }
      if (fitsContent(packet, content, budget)) return () => select(packet, content);
    }
    async function select(offer, content) {
      const choice = await selectOnly({ ...offer, messages: [{ role: 'user', content }] });
      if (choice?.name !== 'physical_result') return;
      if (!many) return [choice.args];
      const found = new Map();
      for (const row of choice.args.results) {
        const n = Number(row.ref);
        if (!Number.isInteger(n) || String(n) !== row.ref || n < 1 || n > count || found.has(n)) return;
        found.set(n, { ...row });
      }
      for (const step of choice.args.handoffs ?? []) {
        const result = found.get(Number(step.ref));
        if (!result || step.ref !== result.ref) return;
        (result.handoffs ??= []).push(step);
      }
      return Array.from({ length: count }, (_, i) => found.get(i + 1));
    }
    return prepare;
  }

  function openingOf({ ref, old, change, start }, index, end) {
    const result = change?.result ?? old?.result;
    const prior = result && projection({ ...ref, through: start - 1, result, affected: (change ?? old).affected }, end.locationId);
    const item = { ref: String(index + 1), ...ref, ...(prior && { prior }) };
    if (work.calendar) {
      item.elapsedMinutes = end.time - place(prior?.through ?? ref.from).time;
      requireLwn(Number.isSafeInteger(item.elapsedMinutes) && item.elapsedMinutes >= 0, 'LWN_STALE_SOURCE');
    }
    return item;
  }

  // The very same reader works on one or several complete windows. Never
  // expose an item whose origin or previous check is still in the future.
  function section(pending, byUnit) {
    const start = Math.min(...pending.map(q => q.start));
    const history = [], acts = [];
    function prepare(end, site) {
      const visible = history.slice(0, end - start + 1);
      if (byUnit) {
        const decide = stock(byUnit, visible, site.locationId, located);
        if (decide) return { end, decide };
        return;
      }
      const active = pending.filter(q => q.start <= end);
      const review = reader(active.length, '从各自起点按楼号核到最后。from 是初次指到它的那页；若有 prior，从该次核实后续读。'
        + 'at 填实际结果所在的楼号；一直没变可沿用 prior 的原段。elapsedMinutes 为已经过的分钟数。'
        + 'messageOnly 只有远程联络，unconfirmed 是未确认的尝试；两者不证明实物有变化。',
      { status: { ...field, enum: states }, at: field, excerpt: field });
      const items = active.map((q, i) => openingOf(q, i, site));
      const { ref, ...single } = items[0];
      const body = { ...(items.length === 1 ? single : { items }), history: visible };
      const total = acts[end - start];
      // The first inspection may already span several handovers. For a
      // newly introduced item, earlier pages cannot contribute a step.
      const relay = total > 1 && items.some(({ prior }, i) => prior
        ? ['given', 'left'].includes(prior.status)
        : total - (acts[active[i].start - start - 1] ?? 0) > 1);
      const decide = review(body, relay);
      if (decide) return { active, end, decide };
    }
    // Grow using the current clock as a sizing probe. In the common
    // single-window case we need no intervening world snapshots at all.
    let end = start;
    while (true) {
      while (start + history.length <= end) {
        const turnNumber = start + history.length;
        const item = page(turnNumber);
        if (!item) return;
        history.push({ turnNumber, ...published(item) });
        acts.push((acts.at(-1) ?? 0) + (item.reportOnly ? 0 : item.parts.length));
      }
      const full = prepare(end, state);
      if (end === state.turn && full) return full;
      if (!full && (end === state.turn || !prepare(end, place(end)))) break;
      end = Math.min(state.turn, end + history.length);
    }
    // Only a real endpoint may supply elapsed time and place to the reader.
    let low = start, high = end - 1, best;
    while (low <= high) {
      const mid = low + Math.floor((high - low) / 2);
      const part = prepare(mid, place(mid));
      if (part) {
        best = part;
        low = mid + 1;
      } else high = mid - 1;
    }
    return best;
  }

  // A person's performance may describe treating the player. The author
  // alone never identifies the patient. Resolve a new ambiguous change
  // against those two performances only, not the writer's current plan.
  async function identifyPatient(ref, previous, change, latest) {
    const { result } = change;
    if (!injuries.includes(result.status)) return true;
    const first = original(ref.from).parts.find(p => p.text.includes(ref.subject));
    const last = latest.parts.find(p => p.author === result.author && p.text.includes(result.excerpt));
    if (!first || !last) return false;
    if (first.author === 'player' && last.author === 'player') return true;
    const samePerson = first.author !== 'player' && first.author === last.author;
    if (previous?.affected && !samePerson) return false;
    const content = JSON.stringify({ subject: ref.subject, original: first.text,
      ...(first.text !== last.text && { later: last.text }), excerpt: result.excerpt });
    const packet = { role: 'player', maxTokens: budget.maxTokens, signal: request.signal,
      system: '只核 subject 和 excerpt 中受限或得到处理的是谁，不按谁说话来猜。original 是当时的整段，later 若有是后来那段。'
        + '玩家是叙述里的“你”。旁人给玩家包扎，伤者仍是玩家。用力、受伤或处理必须真的发生。'
        + '传言、自称、假设、涉及第三人或两处不是同一人的同一问题，答未确认。',
      messages: [{ role: 'user', content }],
      tools: [tool('affected', 'player 是玩家，performer 是做出这段动作的人自己。只在明确时选择。',
        { who: { type: 'string', enum: ['player', 'performer'] } })] };
    if (!fitsContent(packet, content, budget)) return false;
    const answer = await selectOnly(packet);
    if (answer?.name !== 'affected') return false;
    const self = answer.args.who === 'performer';
    if (self && !samePerson || previous && self !== (previous.affected === 'performer')) return false;
    if (self) change.affected = 'performer';
    return true;
  }

  // A shorter window cannot turn an unsigned handover into a valid one.
  // Keep the chain of intervening moves, not every unchanged confirmation.
  async function advance(question, answer, end) {
    const { old, change, start } = question;
    const before = change?.result ?? old?.result;
    const { at, excerpt, status } = answer;
    const same = before && !answer.handoffs && at === String(before.at) && excerpt === before.excerpt && status === before.status;
    if (!same) {
      const next = follow(before, answer, value => {
        const n = Number(value);
        if (String(n) === value && n >= start && n <= end) return located(n);
      });
      if (!next || !await identifyPatient(question.ref, change ?? old, next, original(next.result.at))) return false;
      if (objects.includes(status) && (change || next.handoffs)) {
        const earlier = change?.handoffs ?? (old ? [{ ...old.result, revision: page(old.result.at).revision }] : []);
        next.handoffs = [...earlier, ...(change ? [{ ...change.result, revision: change.resultRevision }] : []),
          ...next.handoffs ?? []];
      }
      question.change = next;
    }
    question.start = end + 1;
    return true;
  }

  async function establish(questions) {
    // Spent portions never need a second opinion. Extending the check to
    // this turn still requires an unbroken, visible interval for every item.
    const from = Math.min(...questions.map(q => q.start));
    if (from <= state.turn && !cached(spans, { from, through: state.turn }, uninterrupted)) return;
    let pending = questions.filter(({ old }) => old?.through !== state.turn && old?.result.status !== 'spent');
    while (pending.length) {
      const batch = section(pending);
      if (!batch) return;
      const { active, end, decide } = batch;
      const answers = await decide();
      if (!answers) return;
      for (const [i, q] of active.entries()) {
        if (!answers[i] || !await advance(q, answers[i], end)) return;
      }
      if (end === state.turn) break;
      pending = pending.filter(q => q.change?.result.status !== 'spent');
    }
    return true;
  }

  async function settle(checks, { sources, text, status }) {
    const active = checks.filter(check => check.result.status !== 'spent');
    if (!active.length || status !== 'completed' || !text
      || sources.some(s => s.remote || s.unresolvedContact || s.inTransit || s.atOrigin || s.destinationId)) return;
    const parts = sources.filter(s => s.origin === 'story' && s.kind === 'performance'
      && (s.author === 'player' || s.receivers.includes(s.author)))
      .map(s => ({ author: s.author, text: text.slice(s.start, s.end), ...(s.circle && { shownTo: s.receivers }) }));
    if (!parts.length) return;
    const { locationId, actors } = request.contact.nextState;
    if (parts.every(p => p.author === 'player') && active.every(({ result }) => {
      const keeper = actors[result.author];
      return result.status === 'given' && keeper?.locationId && keeper.locationId !== locationId;
    })) return;
    const current = { n: state.turn + 1, revision: branch.revision + 1, story: text, parts, locationId };
    const set = new Set(active.flatMap(c => objects.includes(c.result.status) ? objects : injuries));
    const review = reader(active.length, 'before 是行动前已核的结果。只在 story 里有新的实际变化时确认新结果。'
      + '仅仅提及、再次看见、没有做到、换了另一件或没有变化都不要确认。',
    { status: { ...field, enum: [...set] }, excerpt: field });
    const prior = active.map(check => projection(check, state.locationId));
    const before = prior.length === 1 ? prior[0] : prior.map((item, i) => ({ ref: String(i + 1), ...item }));
    const decide = review({ before, story: text }, parts.length > 1 && active.some(c => objects.includes(c.result.status)));
    const found = await decide?.();
    if (!found) return;
    for (const [i, check] of active.entries()) {
      const answer = found[i];
      if (!answer) continue;
      const change = follow(check.result, answer, () => current);
      if (!change || !await identifyPatient(check, check, change, current)) continue;
      if (change.handoffs || check.handoffs) change.handoffs = [...check.handoffs ?? [],
        { ...check.result, revision: check.resultRevision }, ...change.handoffs ?? []];
      Object.assign(check, change, { through: current.n });
    }
  }

  async function countLot(ref, first, unit, old, additions) {
    if (!stock || !unit.trim() || unit.trim() !== unit || !unit.isWellFormed()
      || old && unit !== old.unit || !first.story.includes(unit)) return;
    // Do not let another spelling overlap a count. Only the independently
    // verified original passage can reserve a new source, not the query.
    if (!reserve(first, old?.result.origin ?? ref.subject, new Map(additions), !!old)) return;
    const through = old?.through ?? ref.from - 1;
    const check = { ...ref, revision: first.revision, unit, through, moves: [] };
    if (old) {
      check.result = old.result;
      if (old.moves.length) {
        const at = entries(kind, key(ref))[0].archivedAtTurn;
        check.previous = { at, revision: page(at).revision };
      } else check.previous = old.previous;
    }
    if (through < state.turn && !cached(spans, { from: through + 1, through: state.turn }, uninterrupted)) return;
    while (check.through < state.turn) {
      const batch = section([{ start: check.through + 1 }], check);
      if (!batch || !await batch.decide()) return;
    }
    for (const change of check.moves) {
      if (!reserve(page(change.at), change.excerpt, additions, false)) return;
    }
    return check;
  }

  async function settleLot(check, additions, { sources, text, status }) {
    if (status !== 'completed' || !text || sources.some(s => s.remote || s.inTransit || s.unresolvedContact)) return;
    const { locationId } = request.contact.nextState;
    const parts = sources.filter(s => s.origin === 'story' && s.kind === 'performance' && !s.atOrigin && !s.remote
      && (s.destinationId ? s.transition === 'accompany' && s.destinationId === locationId : s.locationId === locationId)
      && (s.author === 'player' || s.receivers.includes(s.author)))
      .map(s => ({ author: s.author, text: text.slice(s.start, s.end),
        delivery: deliveryTo(sources, s.author, { input: request.inputText, story: text }),
        ...(s.circle && { shownTo: s.receivers }) }));
    if (!parts.length) return;
    const n = state.turn + 1;
    const current = { n, revision: branch.revision + 1, story: text, parts, locationId };
    const decide = stock(check, [{ turnNumber: n, story: text }], locationId, () => current);
    requireLwn(decide, 'LWN_BUDGET');
    const earlier = check.moves.length;
    requireLwn(await decide(), 'LWN_STOCK_UNCONFIRMED');
    for (const change of check.moves.slice(earlier)) {
      requireLwn(reserve(current, change.excerpt, additions, false), 'LWN_STOCK_UNCONFIRMED');
    }
  }

  // A single signed page may introduce multiple things. Keep just their
  // disjoint offsets on that page. A shorter or longer spelling cannot
  // silently open a fresh supply over an already registered occurrence.
  function reserve(source, subject, additions, known) {
    const id = String(source.n), start = source.story.indexOf(subject), end = start + subject.length;
    // A transfer settled as it happened is signed on this very page,
    // including on saves made before retrospective spans were indexed.
    if (!known) {
      for (const check of source.checks ?? []) {
        if (check.unit || check.result.at !== source.n || !objects.includes(check.result.status)) continue;
        for (const step of [...check.handoffs ?? [], check.result]) {
          if (step.at !== source.n) continue;
          requireLwn(unique(source.story, step.excerpt), 'LWN_STALE_SOURCE');
          const offset = source.story.indexOf(step.excerpt);
          if (offset < end && offset + step.excerpt.length > start) return false;
        }
      }
    }
    const prior = entries(origins, id);
    if (prior.length) {
      // A counted withdrawal can already be reserved by the turn that
      // performed it. It is not an independent new source of stock.
      const sameTurn = prior[0].archivedAtTurn === source.n && source.checks?.some(check => check.unit
        && Array.isArray(check.moves) && check.moves.some(step => step.at === source.n));
      requireLwn(prior.length === 1 && (prior[0].archivedAtTurn > source.n || sameTurn)
        && Array.isArray(prior[0].payload?.spans), 'LWN_STALE_SOURCE');
    }
    const list = additions.get(id) ?? prior[0]?.payload.spans ?? [];
    for (const [a, b] of list) {
      requireLwn(Number.isSafeInteger(a) && Number.isSafeInteger(b) && a >= 0 && a < b && b <= source.story.length, 'LWN_STALE_SOURCE');
      if (a < end && b > start) return known && a === start && b === end;
    }
    additions.set(id, [...list, [start, end]]);
    return true;
  }
  async function consult(packet, part) {
    if (part.text.trim()) return;
    const view = JSON.parse(packet.messages[0].content);
    const visible = [...view.history, ...view.recalledHistory ?? []];
    const last = [view.lastChecked, ...view.lastRelated ?? [], ...view.checkSources ?? []].filter(Boolean);
    const targets = [], additions = new Map(), requested = new Set();
    for (const { subject, from, unit } of [part.args, ...part.args.also ?? []]) {
      const ref = { from: Number(from), subject };
      const seen = visible.find(p => String(p.turnNumber) === from);
      if (!subject.trim() || !subject.isWellFormed() || String(ref.from) !== from
        || !seen && !last.some(item => key(item) === key(ref)) || requested.has(key(ref))) return;
      requested.add(key(ref));
      const first = original(ref.from);
      if (!first || first.reportOnly || !unique(first.story, subject) || !first.parts.some(p => p.text.includes(subject))) return;
      if (seen) requireLwn(first.story === seen.story && first.input === seen.input, 'LWN_STALE_SOURCE');
      const old = prior(ref);
      if (old === null) return;
      const measure = unit ?? old?.unit;
      if (measure === undefined && !reserve(first, subject, additions, !!old)) return;
      targets.push({ ref, old, unit: measure, start: old ? old.through + 1 : ref.from });
    }
    // Each counted source has its own unit, balances and chain of signatures.
    // The other questions can still share one reading of the original pages.
    const lots = targets.filter(q => q.unit !== undefined);
    const questions = targets.filter(q => q.unit === undefined);
    for (const q of lots) {
      q.check = await countLot(q.ref, original(q.ref.from), q.unit, q.old, additions);
      if (!q.check) return;
    }
    if (questions.length && !await establish(questions)) return;
    for (const q of questions) {
      const { ref, old, change } = q;
      const { result, affected } = change ?? old;
      // A change first established from history lives on a later page.
      // Reserve only the newly proved occurrences, not the carried prefix.
      if (change && objects.includes(result.status)) {
        const through = old?.through ?? ref.from;
        for (const step of [...change.handoffs ?? [], result]) {
          if (step.at > through && !reserve(page(step.at), step.excerpt, additions, false)) return;
        }
      }
      q.check = { ...ref, revision: page(ref.from).revision, through: state.turn, result, ...(affected && { affected }),
        resultRevision: page(result.at).revision, ...(change?.handoffs && { handoffs: change.handoffs }) };
    }
    const checks = targets.map(q => q.check);
    const instruction = (questions.length ? reminder : '') + (lots.length ? quantities : '');
    const ready = add(packet, budget, together(checks, state.locationId), instruction);
    if (!ready) return;
    established = { checks, instruction };
    request.finishCondition = async outcome => {
      for (const { check } of lots) await settleLot(check, additions, outcome);
      await settle(questions.map(q => q.check), outcome);
      // An unchanged result still relies on its original chain. A new
      // signed change starts here, not with a copy of every earlier trip.
      for (const { old, check } of questions) {
        if (old?.handoffs && check.result === old.result) check.handoffs = old.handoffs;
      }
      request.condition = { checks, additions };
    };
    return ready;
  }
  // A passage of time or a dangerous situation starts another writing
  // view. The old finding is for that writer, not for actors or selectors.
  function resume(packet) {
    if (!established) return packet;
    const checked = together(established.checks, request.contact.nextState.locationId);
    const ready = add(packet, budget, checked, established.instruction);
    requireLwn(ready, 'LWN_BUDGET');
    return ready;
  }
  return { offer, consult, resume, handling, laterEffort, verify };
}

function possible(before, after, { locationId, parts }) {
  if (after.status === 'passed') return before?.status === 'given' && after.author === before.author;
  if (!before) return true;
  if (before.status === 'passed') return after.status === 'given' && after.at === before.at && after.author !== before.author
    && parts.some(p => p.author === before.author && p.text.includes(before.excerpt) && p.shownTo?.includes(after.author));
  if (objects.includes(before.status) !== objects.includes(after.status) || before.status === 'spent') return false;
  if (before.status === 'given' && after.author !== before.author) return false;
  if (before.status === 'left' && before.locationId !== locationId) return false;
  return true;
}
