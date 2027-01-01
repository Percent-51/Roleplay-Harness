import { randomUUID } from 'node:crypto';
import { arrivalBoundary } from './turn-evidence.mjs';
import { resolveEffectiveCharacter } from '../setting-library/schema.mjs';
import { presentAtLocation } from '../setting-library/resolver.mjs';

const runtimeOf = (state, id) => state.actors[id] ?? state.roamingActors?.[id]?.runtime;

// 称呼只取本人已有的关系、听来的自报和作品授权，不转发关系描述或底本。
function visiblePerson(library, state, viewer, id, policy) {
  const person = library.index.charactersById.get(id) ?? state.roamingActors[id];
  const rule = policy?.recognition?.[viewer.id]?.[id];
  const learned = runtimeOf(state, viewer.id)?.knownNames?.[id];
  const relation = viewer.tensions?.[id];
  const alias = relation && resolveEffectiveCharacter(person, state).aliases.find(name => relation.includes(name));
  const prior = rule ?? (relation?.includes(person.name) ? 'name' : alias && { alias });
  const known = prior === 'name' ? prior : learned ?? prior;
  const appearance = policy?.appearance?.[id];
  const row = typeof appearance === 'string' && appearance.trim() ? { appearance } : {};
  if (known === 'name') return { ...row, identity: 'name', name: person.name };
  if (typeof known?.alias === 'string' && known.alias.trim()) return { ...row, identity: 'alias', name: known.alias };
  return { ...row, identity: 'unknown' };
}

// 局部席号避免把含真名的作品 ID 当作陌生人的称呼。
export function sceneSeats(library, state, viewer, roster, policy) {
  const seats = new Map();
  for (const [i, id] of roster.entries()) {
    if (id === viewer.id || runtimeOf(state, id)?.locationId !== state.locationId) continue;
    const ref = `p${i + 1}`;
    seats.set(ref, { id, row: { ref, ...visiblePerson(library, state, viewer, id, policy) } });
  }
  return seats;
}

// 接管席位已从演员库裁掉，不能用演员名册反查，也不能把真名 ID 当作公开席号。
export function playerSeat(anchor, state, viewerId, policy) {
  const id = anchor.player.id;
  const known = runtimeOf(state, viewerId)?.knownNames?.[id];
  const appearance = policy?.appearance?.[id];
  const seat = { ref: 'player', ...(typeof appearance === 'string' && appearance.trim() && { appearance }) };
  if (anchor.recognition.some(row => row.observer === viewerId) || known === 'name')
    return { ...seat, identity: 'name', name: anchor.player.name };
  if (typeof known?.alias === 'string' && known.alias.trim()) return { ...seat, identity: 'alias', name: known.alias };
  return { ...seat, identity: 'unknown' };
}

export function speechRoute(parsed, seats, perceptions) {
  // 旧答复不补猜第三方听者；混有私语时也不默认广播。
  const audience = Object.hasOwn(parsed, 'audience') ? parsed.audience
    : perceptions.some(p => p.private) ? ['player']
    : perceptions.some(p => p.broadcast) ? 'public' : undefined;
  if (audience === undefined) return null;
  const broadcast = audience === 'public';
  const refs = new Set(Array.isArray(audience) ? audience : []);
  const listeners = [];
  for (const [ref, seat] of seats) if (broadcast || refs.has(ref)) listeners.push(seat.id);
  return { listeners, player: broadcast || refs.has('player'), broadcast };
}

// Freeze labels at the time of hearing; later introductions cannot change an old witness receipt.
export function commitSpeech(library, source, next, actors, policy) {
  const observers = new Map();
  for (const actor of actors) {
    const { delivery, actorId, introduceAs } = actor;
    delete actor.introduceAs;
    if (!delivery || actor.tradeSpeechWithheld) continue;
    const person = library.index.charactersById.get(actorId);
    const roaming = next.roamingActors?.[actorId];
    const introduction = introduceAs?.trim() && introduceAs.length <= 40 && delivery.text.includes(introduceAs) &&
      (person?.name === introduceAs ? 'name' : roaming || resolveEffectiveCharacter(person, source)?.aliases.includes(introduceAs) ? { alias: introduceAs } : null);
    if (roaming && introduction && delivery.player) {
      roaming.playerAliases = [...new Set([...(roaming.playerAliases ?? []), introduceAs])];
    }
    delivery.listeners = delivery.listeners.map(id => {
      if (!observers.has(id)) {
        const fixed = library.index.charactersById.get(id);
        observers.set(id, { id, tensions: fixed && resolveEffectiveCharacter(fixed, source).tensions });
      }
      const seat = visiblePerson(library, source, observers.get(id), actorId, policy);
      const listener = runtimeOf(next, id);
      if (listener && introduction && seat.identity !== 'name') {
        listener.knownNames = { ...listener.knownNames, [actorId]: introduction };
      }
      return { actorId: id, speaker: seat.name ?? (introduction ? introduceAs : seat.appearance ?? '在场一人') };
    });
  }
}

// 只折叠排版句读，数字内部的分隔符、连字符和其他暗号符号不动。
const pauses = /[\s，。！？；：“”「」『』、…—︱﹘⸺!?;"]|(?<!\d)[.,:]|[.,:](?!\d)/gu;
// 保留成对的两个边界，不吞撇号，也不增加可插白位置。
const words = text => text.replace(pauses, '').replace(/‘(\p{Script=Han}+)’/gu, "'$1'");
const aside = /”[^“”「」『』"]{1,120}“|」[^“”「」『』"]{1,120}「|』[^“”「」『』"]{1,120}『/gu;

function delivered(spoken, text) {
  const quote = spoken.trim();
  if (text.includes(quote)) return true;
  const target = words(quote);
  if (!target) return false;
  if (words(text).includes(target)) return true;
  // 每个可跳过的插白必须夹在两段引语间，并对齐演员原话的句读，不能在暗号内部跳字。
  const cuts = new Set();
  let offset = 0;
  for (const part of quote.split(pauses)) cuts.add(offset += part.length);
  const pieces = text.split(aside).map(words);
  let end = 0;
  const gaps = pieces.slice(0, -1).map(part => end += part.length);
  const joined = pieces.join('');
  for (let at = joined.indexOf(target); at >= 0; at = joined.indexOf(target, at + 1)) {
    if (gaps.every(i => i <= at || i >= at + target.length || cuts.has(i - at))) return true;
  }
  return false;
}

// 只用于判断是否值得再请主笔一次，不作为听者、承诺或硬账证据。
export function speechCoverage(statements, text) {
  const draft = words(text);
  const pairs = new Set();
  for (let i = 1; i < draft.length; i++) pairs.add(draft.slice(i - 1, i + 1));
  return statements.flatMap(({ privateSpeech, spoken }, statementIndex) => {
    if (!privateSpeech) return [];
    if (delivered(spoken, text)) return [{ statementIndex, status: 'exact' }];
    // 分句检查，允许换语气词、插白和省去复述。一段有实质重合就不强求其余逐字一致。
    const target = words(spoken);
    const found = spoken.split(pauses).some(part => {
      if (!part) return false;
      if (part.length < 3) return draft.includes(part) && (part.length > 1 || target.length === 1);
      let hits = 0;
      for (let i = 1; i < part.length; i++) if (pairs.has(part.slice(i - 1, i + 1))) hits++;
      return hits >= Math.max(part.length > 4 ? 2 : 1, Math.ceil((part.length - 1) / 3));
    });
    return [{ statementIndex, status: found ? 'partial' : 'missing' }];
  });
}

// Failure only: linear longest prefix anywhere in the normalized draft. Never retain excerpts.
function speechDifference(spoken, text) {
  const target = words(spoken.trim()), draft = text.split(aside).map(words).join('');
  const prefix = new Uint32Array(target.length);
  for (let i = 1, n = 0; i < target.length; i++) {
    while (n && target[i] !== target[n]) n = prefix[n - 1];
    if (target[i] === target[n]) n++;
    prefix[i] = n;
  }
  let best = 0;
  for (let i = 0, n = 0; i < draft.length && best < target.length; i++) {
    while (n && draft[i] !== target[n]) n = prefix[n - 1];
    if (draft[i] === target[n]) n++;
    best = Math.max(best, n);
  }
  return { path: !target ? 'empty' : best === target.length ? 'aside-boundary' : 'content',
    matchedPrefix: best, expectedLength: target.length, draftLength: draft.length };
}

export function requireAsideSpeech(statements, asides, coverage, text) {
  const paired = new Set(asides.map(row => row.statementIndex));
  const missing = coverage.find(row => paired.has(row.statementIndex) && row.status !== 'exact');
  if (missing) throw Object.assign(new Error('心声不能替代本轮亲耳收到的密语，请完整交付原话。'), {
    code: 'LW_PRIVATE_SPEECH_MISSING', speechDifference: speechDifference(statements[missing.statementIndex].spoken, text),
  });
}

const leadLength = 80;
const refStart = '⟦LW:';

export function privateSpeechPlan(statements, { dramatic, retry } = {}) {
  if (!statements.some(row => row.privateSpeech)) return {};
  const nonce = randomUUID().slice(0, 8);
  const privateSpeechQuotes = statements.flatMap(({ privateSpeech, actorId, scenePart }, statementIndex) =>
    privateSpeech ? [{ statementIndex, actorId, ...(scenePart && { scenePart }),
      ref: refStart + nonce + ':' + statementIndex + '⟧' }] : []);
  const lines = privateSpeechQuotes.map(({ ref }) => '“' + ref + '”').join('、');
  return { privateSpeechQuotes, privateSpeechDelivery:
    (retry ? '上一稿漏了对白，请核对每位发言人。' : '') + (dramatic ? '心声另起，不替代对白。有心声的发言须完整保留私语原话，优先贴引用。' : '') +
    '按本人原场和顺序安排对白，可贴引用原位展开原话：' + lines +
    '。每段只写一次，无心声的对白可拆句穿插动作、自然润色，保留立场、条件、承诺、数字与暗号。' };
}

// 引用可能横跨任意分片。只暂扣从首个引用开始的部分，普通括号不影响后续流出。
export function beforeSpeechReference(text) {
  const at = text.indexOf(refStart);
  if (at >= 0) return text.slice(0, at);
  const tail = text.slice(1 - refStart.length);
  const last = tail.lastIndexOf(refStart[0]);
  return last >= 0 && refStart.startsWith(tail.slice(last)) ? text.slice(0, last - tail.length) : text;
}

export function expandPrivateSpeech(statements, quotes, text) {
  if (!quotes || !text.includes(refStart)) return text;
  const available = new Map(quotes.map(({ ref, statementIndex }) => [ref, statements[statementIndex].spoken]));
  return text.replace(/⟦LW:[a-zA-Z0-9:-]*⟧?/gu, ref => {
    const spoken = available.get(ref);
    available.delete(ref);
    return spoken ?? '';
  });
}

// 同一时段的独立动作不冲突。只有实际违背位置、独占条件或明确被裁掉的动作不兑现。
export function alignSceneActions(actors, locationId, state, ruling, previous = []) {
  const owners = ruling?.actionOwners ?? {};
  const held = new Set(previous.length ? [] : ruling?.heldActionActorIds);
  const used = new Set(previous.filter(a => a.action).map(a => a.actionClaim?.exclusiveKey));
  const counts = new Map();
  for (const { action, actionClaim } of actors) {
    const key = actionClaim?.exclusiveKey;
    if (action && key) counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  for (const row of actors) {
    if (!row.action) continue;
    const { fromLocationId, toLocationId, exclusiveKey: key } = row.actionClaim ?? {};
    const mismatch = fromLocationId && fromLocationId !== locationId ||
      toLocationId && toLocationId !== runtimeOf(state, row.actorId)?.locationId;
    const contested = key && (used.has(key) || (Object.hasOwn(owners, key) ? owners[key] !== row.actorId : counts.get(key) > 1));
    if (mismatch || contested || held.has(row.actorId)) {
      row.action = '';
      delete row.publicDetail;
      row.actionHeld = mismatch ? 'position' : contested ? 'exclusive' : 'ruling';
    }
  }
}

export function sceneAuthority(present, statements, known) {
  const here = new Set(present.map(p => p.id));
  const speakers = new Set(statements.filter(a => a.scenePart !== 'beforeMove' && here.has(a.actorId)
    && (a.spoken?.trim() || a.counterOffer?.trim())).map(a => a.actorId));
  const stillHere = new Set(statements.filter(a => a.scenePart !== 'beforeMove' && here.has(a.actorId)
    && a.action).map(a => a.actorId));
  const remote = [...known].filter(([id]) => !here.has(id)).map(([id, name]) => ({ id, name }));
  return { speakers: [...speakers], silentPresent: [...here].filter(id => !speakers.has(id)), remote,
    ...(stillHere.size && { stillHere: [...stillHere] }) };
}

export function answerHandoff(statements, quotes) {
  // 请求配合不撤销本人已经说过的话；交接发言不授予履约或接受条件的权限。
  const replies = statements.flatMap((a, statementIndex) => a.spoken?.trim() ? [statementIndex] : []);
  if (!replies.length) return {};
  const solo = new Set(replies.map(i => statements[i].actorId)).size === 1;
  const replyRule = '按发言清单各演一次，不安排相互接话。';
  return { replyRule, replyFacts: replies.map(statementIndex => {
    const { actorId, actorName, scenePart, answerQuote, spoken, privateSpeech } = statements[statementIndex];
    // replyFacts.answer 是必达内容，不能另给主笔一条与整段密语竞争的短摘句。
    if (privateSpeech) return { statementIndex, actorId, speaker: actorName, scenePart,
      answer: quotes?.find(row => row.statementIndex === statementIndex)?.ref ?? spoken };
    return { statementIndex, actorId, speaker: actorName, scenePart,
      ...(answerQuote ? { answer: answerQuote } : solo && { lead: spoken.split('\n', 1)[0].slice(0, leadLength) }) };
  }) };
}

// 地图只决定接触资格。明确离场后，路过同一地图、日程刷新和读档都不构成重新会合。
export function localMoveFor(input, move, state) {
  if (typeof move?.excerpt !== 'string' || !move.excerpt.trim()) return null;
  const boundary = arrivalBoundary(input, move.excerpt);
  if (boundary < 0) return null;
  const label = value => typeof value === 'string' && value.trim().length <= 48 ? value.trim() : '';
  const from = state.localPoint || label(move.from);
  const to = label(move.to);
  return to && to !== from ? { from, to, excerpt: move.excerpt, boundary } : null;
}

export function settledLocalMove(move, ruling) {
  if (!move || ruling?.heldFor || ruling?.localArrived === false || ['blocked', 'fail'].includes(ruling?.outcome)) return null;
  if (ruling?.reachedPoint) return ruling.reachedPoint === move.from ? null : { ...move, to: ruling.reachedPoint };
  if (ruling?.outcome === 'partial' && !ruling.localArrived) return null;
  return move;
}

export function transitionContacts(before, next, locationId, ruling, known, move = null) {
  const runtime = (state, id) => state.actors[id] ?? state.roamingActors?.[id]?.runtime;
  const departed = new Set(ruling?.departedActorIds ?? []);
  const joined = new Set(ruling?.joinedActorIds ?? []);
  const seats = new Set(before.present);
  const movedScene = locationId !== before.locationId;
  if (movedScene) delete next.localPoint;
  else if (move) {
    next.localPoint = move.to;
    if (move.from && !before.localPoint) {
      for (const trace of next.sceneTraces?.[locationId] ?? []) trace.localPoint ??= move.from;
    }
  }
  for (const id of [...Object.keys(next.actors), ...Object.keys(next.roamingActors ?? {})]) {
    const actor = runtime(next, id);
    const prior = runtime(before, id);
    if (prior?.locationId !== actor.locationId) delete actor.localPoint;
    if (actor.locationId !== locationId) {
      // 玩家与演员同楼分开，离场发生在原场，而不是玩家抵达的终场。
      if (departed.has(id) && seats.has(id) && actor.locationId === before.locationId) actor.contactPausedAt = before.locationId;
      continue;
    }
    const arrived = prior?.locationId !== locationId;
    if (move && !movedScene && !arrived) {
      if (seats.has(id) && move.from) actor.localPoint ??= move.from;
      if (actor.localPoint === move.to && actor.contactPausedAt !== locationId) seats.add(id);
    }
    if (departed.has(id) && (seats.has(id) || arrived || known.has(id))) {
      actor.contactPausedAt = locationId;
      seats.delete(id);
    } else if ((arrived && (!next.localPoint || joined.has(id)))
        || (joined.has(id) && (known.has(id) || actor.contactPausedAt === locationId))) {
      delete actor.contactPausedAt;
      if (next.localPoint) actor.localPoint = next.localPoint;
      else delete actor.localPoint;
      seats.add(id);
    } else if (movedScene && actor.contactPausedAt !== locationId) seats.add(id);
  }
  next.contactVersion = 1;
  return presentAtLocation(next, locationId, seats);
}

export function localExcerpt(text, actors) {
  if (Array.from(text).length <= 120) return text.trim();
  const answer = actors.findLast(a => a.answerQuote && text.includes(a.answerQuote))?.answerQuote;
  const end = answer ? text.lastIndexOf(answer) + answer.length : text.length;
  return Array.from(text.slice(0, end).trimEnd()).slice(-120).join('').trim();
}
