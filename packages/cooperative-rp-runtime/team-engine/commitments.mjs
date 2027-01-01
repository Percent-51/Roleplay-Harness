import { isDeepStrictEqual } from 'node:util';
import { validTerms } from './ledger-receipt.mjs';
import { addressedOffer, publicStatement } from './turn-evidence.mjs';
import { estimateHistoryTokens } from '../../agent-tavern-runtime/history-compaction.mjs';

const quote = text => typeof text === 'string' && text.trim() && text.length <= 320;

function agreementSpeaker(event, turn) {
  if (!turn.inputText.includes(event.playerQuote) || !turn.narrativeText.includes(event.replyQuote)) return null;
  return turn.actorResponses.find(actor => {
    if (actor.actorId !== event.actorId) return false;
    const { replyStance, stance, spoken, cooperationReply } = publicStatement(actor);
    if (cooperationReply && actor.perceptions.some(p => p.needsCooperation && p.excerpt === event.playerQuote)) {
      return cooperationReply.stance === 'agree' && cooperationReply.spoken === event.replyQuote
        && actor.independentReply.excerpt === event.playerQuote;
    }
    // 约定摘录不能从否定句中断章取义；由程序读原始受话，不要求演员复述。
    if (actor.consent && !replyStance) return addressedOffer(actor.perceptions) === event.playerQuote && spoken === event.replyQuote;
    if ((replyStance ?? stance) !== 'agree' || !spoken?.includes(event.replyQuote)) return false;
    if (replyStance) return actor.independentReply.excerpt === event.playerQuote && spoken === event.replyQuote;
    if (cooperationReply && actor.perceptions.some(p => p.needsCooperation && p.excerpt.includes(event.playerQuote))) return false;
    return actor.perceptions?.some(p => p.kind === 'addressed' && p.excerpt.includes(event.playerQuote));
  });
}

function agreement(event, turn, work) {
  if (!quote(event.playerQuote) || !quote(event.replyQuote)) return null;
  if (event.kind !== 'release' && turn.ledgerReceipt?.pendingOffers?.some(offer => offer.actorId === event.actorId
    && (!offer.quote || offer.quote.includes(event.playerQuote) || event.playerQuote.includes(offer.quote)))) return null;
  const speaker = agreementSpeaker(event, turn);
  if (!speaker) return null;
  // 明确同意当场执行的受话不能仅凭同一句再签成未来承诺。不同受话仍可立约。
  if (event.kind === 'agree' && speaker.consent && turn.ledgerReceipt?.changes?.some(c => c.before !== c.after
      && (!Object.keys(event.resourceDelta ?? {}).length || Object.hasOwn(event.resourceDelta, c.key)))
      && speaker.perceptions?.some(p => p.tradeOffer && p.excerpt.includes(event.playerQuote))) return null;
  const { dueMinute, resourceDelta = {} } = event;
  if (!validTerms(work, turn.time, dueMinute, event.kind === 'release' ? {} : resourceDelta)) return null;
  return { actorId: speaker.actorId, playerQuote: event.playerQuote, replyQuote: event.replyQuote,
    locationId: speaker.atLocationId ?? turn.locationId, dueMinute: dueMinute ?? null, resourceDelta,
    ...(Number.isSafeInteger(turn.revision) ? { acceptedRevision: turn.revision } : {}) };
}

const unframe = text => text.replace(/^[\s\p{P}]+|[\s\p{P}]+$/gu, '');

function hasOutcome(event, turn, current) {
  if (!quote(event.evidence)) return false;
  const responses = turn.actorResponses.map(publicStatement);
  const inRuling = Boolean(turn.arbiter?.ruling?.includes(event.evidence));
  const requested = turn.actorResponses.filter(a => a.actorId === event.actorId && a.perceptions?.some(p => p.needsCooperation));
  if (requested.length && event.kind === 'breach') {
    return requested.some(actor => {
      const statement = publicStatement(actor), reply = statement.cooperationReply ?? statement;
      return reply.stance === 'refuse' && reply.spoken?.includes(event.evidence) && actor.perceptions.some(p =>
        p.needsCooperation && (!statement.cooperationReply || p.excerpt === actor.independentReply?.excerpt)
        && [current.id, current.playerQuote, current.replyQuote].some(term => p.excerpt.includes(term)));
    });
  }
  if (event.kind === 'breach') {
    // 原文必须逐字命中。只在识别判词转引时忽略首尾标点，不用转引改变本人的立场。
    const excerpt = unframe(event.evidence);
    if (!excerpt) return false;
    const quoted = responses.filter(row => {
      if (row.spoken?.includes(event.evidence)) return true;
      if (!inRuling || !row.spoken) return false;
      const spoken = unframe(row.spoken);
      return spoken && (spoken.includes(excerpt) || excerpt.includes(spoken));
    });
    if (quoted.length) {
      const negotiating = turn.ledgerReceipt?.pendingOffers?.some(offer => offer.actorId === event.actorId);
      const own = quoted.filter(row => row.actorId === event.actorId);
      return own.length > 0 && own.every(row => (row.replyStance ?? (negotiating ? null : row.stance)) === 'refuse');
    }
  } else {
    const actions = responses.filter(row => row.action?.includes(event.evidence));
    if (current.paymentKind) {
      // 预付款已经结清不代表货物或服务已交付。不能仅靠判词引用把违约签成履约。
      return actions.some(row => row.actorId === event.actorId && row.stance === 'agree')
        && turn.narrativeText.includes(event.evidence);
    }
    if (actions.length) return actions.some(row => row.actorId === event.actorId);
    // 引用某人的答复不是交付。仍接受本人实际动作及判官独立裁定的客观结果。
    if (requested.length && !Object.keys(current.resourceDelta).length) return false;
    const excerpt = unframe(event.evidence);
    if (responses.some(row => row.cooperationRequested && [row.spoken, row.cooperationReply?.spoken].some(text => {
      const spoken = text && unframe(text);
      return spoken && (spoken.includes(excerpt) || excerpt.includes(spoken));
    }))) return false;
  }
  return inRuling;
}

// 硬账只读。同轮有多项约定，不能把同一份交付认领两次。
function availableTransfers(receipt, consumed) {
  const available = new Map();
  const reserved = new Set(receipt?.deliveredTrade?.fields ?? receipt?.paidTrade?.fields ?? []);
  for (const { key, before, after } of receipt?.arbiterTransfers ?? []) {
    if (reserved.has(key)) continue;
    // applyArbiterLedger 对每个字段只提交一次；重复行不是第二笔交付。
    if (Number.isFinite(before) && Number.isFinite(after)) {
      const amount = after - before;
      available.set(key, available.has(key) && available.get(key) !== amount ? 0 : amount);
    }
  }
  for (const { terms } of consumed) {
    for (const [key, amount] of Object.entries(JSON.parse(terms).resourceDelta)) {
      const balance = available.get(key);
      available.set(key, balance / amount >= 1 ? balance - amount : 0);
    }
  }
  return required => {
    if (!required) return false;
    const entries = Object.entries(required);
    if (!entries.every(([key, amount]) => available.get(key) / amount >= 1)) return false;
    for (const [key, amount] of entries) available.set(key, available.get(key) - amount);
    return true;
  };
}

const privileged = viewer => viewer?.role === 'arbiter' || viewer?.role === 'chronicler';
const validViewer = viewer => privileged(viewer) || viewer?.role === 'narrator'
  || (viewer?.role === 'actor' && typeof viewer.actorId === 'string' && viewer.actorId.length > 0);
const agreementKey = terms => JSON.stringify([terms.actorId, terms.playerQuote, terms.replyQuote]);
const heat = items => items.length ? estimateHistoryTokens(JSON.stringify({ activeCommitments: items })) : 0;

function packActive(candidates, namedCount, tokenBudget, recalled) {
  const budget = Math.min(500, tokenBudget);
  const items = [];
  const pointer = ({ id, actorId, opened, dueMinute, replaces }) => ({ id, actorId, opened, dueMinute,
    ...(replaces ? { replaces } : {}), status: 'active', needsSource: true });
  // 先为每份已点名的约定保留来源位置，再按优先级尝试放入完整原句。
  const reserved = Math.min(8, Math.max(namedCount, 1), candidates.length);
  for (let i = 0; i < reserved; i++) {
    const minimal = { id: candidates[i].id, needsSource: true };
    if (heat([...items, minimal]) > budget) break;
    items.push(minimal);
  }
  for (let i = 0; i < items.length; i++) {
    const ref = pointer(candidates[i]);
    if (heat(items.with(i, ref)) <= budget) items[i] = ref;
  }
  for (let i = 0; i < items.length; i++) {
    if (heat(items.with(i, candidates[i])) <= budget) items[i] = candidates[i];
  }
  for (let i = reserved; i < candidates.length && items.length < 8; i++) {
    const item = candidates[i];
    if (heat([...items, item]) <= budget) items.push(item);
    else if (!namedCount && recalled.has(item.id) && !items.some(row => row.needsSource)) {
      const ref = pointer(item);
      if (heat([...items, ref]) <= budget) items.push(ref);
    }
  }
  return { items, more: items.length < candidates.length || items.some(item => item.needsSource), estimatedTokens: heat(items) };
}

/** 调用方持有 team store 的事务。终态保留原句和一次结案依据，不进入任何生效索引。 */
export function createCommitmentBook(db, work, readSource) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS commitments (
      branch TEXT NOT NULL, id TEXT NOT NULL, actor TEXT NOT NULL, location TEXT NOT NULL,
      opened INTEGER NOT NULL, due INTEGER, terms TEXT NOT NULL, closed INTEGER, outcome TEXT, evidence TEXT,
      PRIMARY KEY(branch, id)
    );
    CREATE INDEX IF NOT EXISTS promises_actor ON commitments(branch,actor,opened DESC) WHERE closed IS NULL;
    CREATE INDEX IF NOT EXISTS promises_location ON commitments(branch,location,opened DESC) WHERE closed IS NULL;
    CREATE INDEX IF NOT EXISTS promises_deadline ON commitments(branch,due,id) WHERE closed IS NULL AND due IS NOT NULL;
    CREATE INDEX IF NOT EXISTS promises_recent ON commitments(branch,opened DESC) WHERE closed IS NULL;
    CREATE INDEX IF NOT EXISTS promises_actor_open_ended ON commitments(branch,actor,opened,id) WHERE closed IS NULL AND due IS NULL;
    CREATE INDEX IF NOT EXISTS promises_location_open_ended ON commitments(branch,location,opened,id) WHERE closed IS NULL AND due IS NULL;
    CREATE INDEX IF NOT EXISTS promises_settled ON commitments(branch,closed) WHERE outcome IN ('fulfilled','released');
  `);
  const read = db.prepare('SELECT * FROM commitments WHERE branch=? AND id=?');
  const insert = db.prepare('INSERT INTO commitments(branch,id,actor,location,opened,due,terms) VALUES (?,?,?,?,?,?,?)');
  const close = db.prepare(`UPDATE commitments SET closed=?,outcome=?,evidence=? WHERE branch=? AND id=?
    AND (closed IS NULL OR (closed>? AND json_type(evidence,'$.minute') IS NOT NULL))`);
  const byActor = db.prepare('SELECT * FROM commitments WHERE branch=? AND closed IS NULL AND actor=? ORDER BY opened DESC LIMIT 8');
  const local = db.prepare('SELECT * FROM commitments WHERE branch=? AND closed IS NULL AND location=? ORDER BY opened DESC LIMIT 4');
  const due = db.prepare('SELECT * FROM commitments WHERE branch=? AND closed IS NULL AND due>? ORDER BY due,id LIMIT 2');
  const recent = db.prepare('SELECT * FROM commitments WHERE branch=? AND closed IS NULL ORDER BY opened DESC LIMIT 8');
  const oldestByActor = db.prepare(`SELECT * FROM commitments WHERE branch=? AND actor=? AND closed IS NULL AND due IS NULL
    ORDER BY opened,id LIMIT 1`);
  const oldestHere = db.prepare(`SELECT * FROM commitments WHERE branch=? AND location=? AND closed IS NULL AND due IS NULL
    ORDER BY opened,id LIMIT 1`);
  const sameTurn = db.prepare('SELECT terms FROM commitments WHERE branch=? AND id BETWEEN ? AND ?');
  const settled = db.prepare(`SELECT actor,terms,outcome,evidence FROM commitments
    WHERE branch=? AND closed=? AND outcome IN ('fulfilled','released')`);
  function project(row) {
    return { id: row.id, opened: row.opened, ...JSON.parse(row.terms),
      status: row.outcome ?? 'active', ...(row.closed == null ? {} : { closed: row.closed, evidence: JSON.parse(row.evidence) }) };
  }

  // 只在一次选材或一次结算内复用同楼原文。重写、分叉和换世之后必须重新取证。
  function verified(row, turns) {
    const result = project(row);
    if (result.actorId !== row.actor || result.locationId !== row.location || result.dueMinute !== row.due) return null;
    if (readSource) {
      if (!turns.has(row.opened)) turns.set(row.opened, readSource({ branchId: row.branch, turnNumber: row.opened }));
      const turn = turns.get(row.opened);
      if (!turn) return null;
      if (result.paymentKind) {
        const paid = turn.paidTrade;
        if (paid?.actorId !== row.actor || paid.kind !== result.paymentKind || paid.acceptedOffer !== result.playerQuote
          || (paid.dueMinute ?? null) !== result.dueMinute || !isDeepStrictEqual(paid.resourceDelta ?? {}, result.resourceDelta)) return null;
      } else if (!agreementSpeaker(result, turn)) return null;
      result.sourceRevision = turn.revision;
    }
    return result;
  }

  function redact(item) {
    const { resourceDelta, evidence, ...visible } = item;
    return visible;
  }

  // 原 select() 的只读结果隐藏资源，既有调用方可把原对象直接交给同一个 book 结算。
  // 不把隐私数据序列化进演员视域，也不接受复制、伪造或删过条款的投影充作授权。
  const selectedResources = new WeakMap();
  function sameTerms(source, current) {
    if (source.status !== 'active') return false;
    const { sourceRevision, status, ...offered } = source;
    if (!Object.hasOwn(source, 'resourceDelta') && selectedResources.has(source)) offered.resourceDelta = selectedResources.get(source);
    const { sourceRevision: revision, status: currentStatus, closed, evidence, ...terms } = current;
    return isDeepStrictEqual(offered, terms);
  }

  function readForViewer({ branchId, id, viewer, asOfTurn = Number.MAX_SAFE_INTEGER }) {
    if (!validViewer(viewer) || typeof id !== 'string' || !Number.isSafeInteger(asOfTurn)) return null;
    const row = read.get(branchId, id);
    if (!row || (viewer.role === 'actor' && row.actor !== viewer.actorId) || row.opened > asOfTurn) return null;
    if (row.closed > asOfTurn) {
      row.closed = null;
      row.outcome = null;
      row.evidence = null;
    }
    const result = verified(row, new Map());
    return result && !privileged(viewer) ? redact(result) : result;
  }

  function candidates({ branchId, actorId, participants = [], locationId, inputText = '', minute }, hot) {
    const rows = new Map();
    const turns = new Map();
    const recalled = new Set();
    const add = row => {
      if (!row || rows.has(row.id) || rows.size === 8 || row.closed != null || (row.due != null && row.due <= minute)
        || (actorId && row.actor !== actorId)) return;
      const item = verified(row, turns);
      if (item) rows.set(row.id, item);
    };
    for (const [id] of inputText.matchAll(/\bc\d+-(?:[1-8]|paid)\b/g)) {
      if (!rows.has(id)) add(read.get(branchId, id));
      if (rows.size === 8) break;
    }
    const namedCount = rows.size;
    const recall = row => {
      if (!row) return;
      recalled.add(row.id);
      add(row);
    };
    if (actorId) {
      if (hot) recall(oldestByActor.get(branchId, actorId));
      byActor.all(branchId, actorId).forEach(add);
    } else {
      for (const id of new Set(participants.slice(0, 4))) {
        if (hot) recall(oldestByActor.get(branchId, id));
        byActor.all(branchId, id).slice(0, 2).forEach(add);
      }
      due.all(branchId, minute ?? Number.MIN_SAFE_INTEGER).forEach(add);
      if (locationId) {
        if (hot) recall(oldestHere.get(branchId, locationId));
        local.all(branchId, locationId).forEach(add);
      }
      recent.all(branchId).forEach(add);
    }
    return { rows: [...rows.values()], namedCount, recalled };
  }

  function projectActive({ viewer, tokenBudget = 500, ...scope }) {
    if (!validViewer(viewer)) return { items: [], more: false, estimatedTokens: 0 };
    const actorId = viewer.role === 'actor' ? viewer.actorId : null;
    const { rows, namedCount, recalled } = candidates({ ...scope, actorId }, true);
    return packActive(privileged(viewer) ? rows : rows.map(redact), namedCount, tokenBudget, recalled);
  }

  function select(scope) {
    const { rows } = candidates(scope, false);
    if (!scope.actorId && scope.includeResources) return rows;
    return rows.map(row => {
      const visible = redact(row);
      if (!scope.actorId) selectedResources.set(visible, row.resourceDelta);
      return visible;
    });
  }

  function settle(turn, events, offered) {
    const { branchId, turnNumber } = turn;
    const results = [];
    const batch = events.slice(0, 8);
    const past = settled.all(branchId, turnNumber);
    const transfers = batch.some(event => event?.kind === 'fulfill')
      ? availableTransfers(turn.ledgerReceipt, past.filter(row => row.outcome === 'fulfilled')) : null;
    const sources = new Set(sameTurn.all(branchId, `c${turnNumber}-1`, `c${turnNumber}-8`)
      .map(row => agreementKey(JSON.parse(row.terms))));
    for (const row of past) {
      if (row.outcome === 'released') sources.add(agreementKey({ actorId: row.actor, ...JSON.parse(row.evidence) }));
    }
    const known = new Map(offered.filter(c => !c.needsSource).map(c => [c.id, c]));
    const turns = new Map();
    for (const [i, event] of batch.entries()) {
      const reject = code => results.push({ index: i, code });
      if (!event || !['agree', 'amend', 'release', 'fulfill', 'breach'].includes(event.kind)
        || typeof event.actorId !== 'string') { reject('INVALID_EVENT'); continue; }
      const { kind, actorId, id } = event;
      let prior, current;
      if (kind !== 'agree') {
        const source = known.get(id);
        prior = source && read.get(branchId, id);
        // 即时动作可能已按下一楼时间标为过期，仍以本楼实际交付时的先后顺序裁断。
        const laterExpiry = prior?.closed > turnNumber && JSON.parse(prior.evidence)?.minute != null;
        if (!prior || prior.actor !== actorId || (prior.closed != null && !laterExpiry)
          || (prior.due != null && prior.due <= turn.time) || prior.opened >= turnNumber) {
          reject('NOT_ACTIVE'); continue;
        }
        current = verified(prior, turns);
        if (!current || !sameTerms(source, current)) { reject('NOT_ACTIVE'); continue; }
      }
      if (kind === 'fulfill' || kind === 'breach') {
        if (!hasOutcome(event, turn, current)) { reject('OUTCOME_UNCONFIRMED'); continue; }
        if (kind === 'fulfill' && !transfers(current.resourceDelta)) { reject('TRANSFER_UNCONFIRMED'); continue; }
        const status = kind === 'fulfill' ? 'fulfilled' : 'breached';
        close.run(turnNumber, status, JSON.stringify({ excerpt: event.evidence }), branchId, id, turnNumber);
        results.push({ id, status });
        continue;
      }

      const terms = agreement(event, turn, work);
      if (!terms) { reject('AGREEMENT_UNCONFIRMED'); continue; }
      const source = agreementKey(terms);
      const nextId = `c${turnNumber}-${i + 1}`;
      if (sources.has(source) || read.get(branchId, nextId)) { reject('DUPLICATE_EVENT'); continue; }
      sources.add(source);
      if (prior) {
        close.run(turnNumber, 'released', JSON.stringify({ playerQuote: terms.playerQuote, replyQuote: terms.replyQuote,
          ...(kind === 'amend' ? { replacementId: nextId } : {}) }), branchId, id, turnNumber);
        results.push({ id, status: 'released' });
        if (kind === 'release') continue;
        terms.replaces = id;
      }
      insert.run(branchId, nextId, actorId, terms.locationId, turnNumber, terms.dueMinute, JSON.stringify(terms));
      results.push({ id: nextId, status: 'active' });
    }
    return results;
  }

  return { select, settle, projectActive, readForViewer,
    lookup(branchId, id) {
      const row = read.get(branchId, id);
      return row ? project(row) : null;
    },
    expire(branchId, turnNumber, minute) {
      return db.prepare(`UPDATE commitments SET closed=?,
        outcome='expired', evidence=json_object('minute',due)
        WHERE branch=? AND closed IS NULL AND due IS NOT NULL AND due<=?`).run(turnNumber, branchId, minute).changes;
    },
    fork(from, to, cut) {
      db.prepare(`INSERT INTO commitments SELECT ?,id,actor,location,opened,due,terms,
        CASE WHEN closed<=? THEN closed END, CASE WHEN closed<=? THEN outcome END, CASE WHEN closed<=? THEN evidence END
        FROM commitments WHERE branch=? AND opened<=?`).run(to, cut, cut, cut, from, cut);
    },
    reset(branchId) { db.prepare('DELETE FROM commitments WHERE branch=?').run(branchId); },
  };
}
