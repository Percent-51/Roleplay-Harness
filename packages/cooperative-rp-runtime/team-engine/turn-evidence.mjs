const perceptionOrder = ['seen', 'overheard', 'addressed'];

export function perceptionPriority(perceptions) {
  return perceptions.reduce((rank, p) => Math.max(rank, perceptionOrder.indexOf(p.kind)), -1);
}

// 主持标注语义；接收人、发生顺序和原文归属由引擎核对。绝不把意图摘要当作可闻台词。
export function quotedSpeech(text) {
  return Array.from(text.matchAll(/“([^“”\n]{1,320})”|「([^「」\n]{1,320})」/gu), match => ({
    offset: match.index + 1, excerpt: match[1] ?? match[2],
  }));
}

// “到了船尾再谈”不是已经抵达。动作锚点须在引号外唯一出现。
export function arrivalBoundary(text, anchor) {
  const pairs = new Map([['“', '”'], ['「', '」'], ['『', '』'], ['‘', '’'], ['"', '"']]);
  const stack = [];
  let boundary = -1;
  if (/[“”「」『』‘’"]/u.test(anchor)) return -1;
  for (let i = 0; i < text.length; i++) {
    if (stack.at(-1) === text[i]) stack.pop();
    else if (pairs.has(text[i])) stack.push(pairs.get(text[i]));
    else if (!stack.length && text.startsWith(anchor, i)) {
      if (boundary !== -1) return -1;
      boundary = i + anchor.length;
    }
  }
  return boundary;
}

export function locateObservation(text, item, quotes) {
  if (!perceptionOrder.includes(item.kind)) return { error: 'INVALID_KIND' };
  let start = 0;
  if (item.afterMove != null) {
    if (typeof item.afterMove !== 'string' || !item.afterMove.trim()) return { error: 'INVALID_ARRIVAL' };
    start = arrivalBoundary(text, item.afterMove);
    if (start < 0) return { error: 'INVALID_ARRIVAL' };
  }
  const { excerpt, quoteNo } = item;
  if (Object.hasOwn(item, 'quoteNo')) {
    const quote = Number.isSafeInteger(quoteNo) && quoteNo > 0 && quotes[quoteNo - 1];
    if (!quote || !quote.excerpt.trim() || item.kind === 'seen') return { error: 'INVALID_QUOTE' };
    if (excerpt !== undefined && excerpt !== quote.excerpt) return { error: 'QUOTE_MISMATCH' };
    if (quote.offset < start) return { error: 'INVALID_ARRIVAL' };
    return quote;
  }
  if (typeof excerpt !== 'string' || !excerpt.trim()) return { error: 'INVALID_EXCERPT' };
  // 主持有时把抵达动作也摘入给某人的问句。完整锚点唯一且原文连续时，只投递其后的部分。
  if (start && item.kind === 'addressed' && item.actorId !== 'present' && excerpt.startsWith(item.afterMove)
    && text.startsWith(excerpt, start - item.afterMove.length)) {
    const speech = excerpt.slice(item.afterMove.length);
    return speech.trim() ? { excerpt: speech, offset: start } : { error: 'INVALID_EXCERPT' };
  }
  const offset = text.indexOf(excerpt, start);
  if (offset < 0) return { error: 'INVALID_EXCERPT' };
  if (text.indexOf(excerpt, offset + 1) >= 0) return { error: 'AMBIGUOUS_EXCERPT' };
  return { excerpt, offset };
}

// 判官入账时目的地名单还未确定。这里只拦预支收付，不授予任何人读权。
export function hasArrivalOffer(text, observations, quotes) {
  return Array.isArray(observations) && observations.some(item => item?.afterMove != null && item.kind === 'addressed'
    && item.tradeOffer === true && typeof item.actorId === 'string' && item.actorId.trim() && !locateObservation(text, item, quotes).error);
}

export function actorPerceptions(text, observations, actorId, { arrival = false, localBoundary, newlyPresent = false, uniqueName, actorFirst = false, quotes = [], onReject, onCooperation } = {}) {
  if (!Array.isArray(observations)) return [];
  const excerpts = new Map();
  const restricted = observations.flatMap(row => {
    if (!row || !Object.hasOwn(row, 'audience') || row.audience === 'public') return [];
    const span = locateObservation(text, row, quotes);
    if (span.error) return [];
    return [{ ...span, allowed: Array.isArray(row.audience) && row.audience.includes(actorId) }];
  });
  // 抵达片段只参与原场排除，不借其他人的标注补发。编号、整句和局部摘录都比较原文区间。
  const arrivals = arrival ? [] : observations
    .filter(item => item?.afterMove != null && typeof item.actorId === 'string' && item.actorId.trim())
    .map(item => locateObservation(text, item, quotes)).filter(p => !p.error);
  for (const item of observations) {
    if (!item) continue;
    // 只有首次进入接触圈的明确收件人可领取无移动锚点的直话；绝不补发旁听、全场或同行者旧话。
    const directArrival = arrival && newlyPresent && item.actorId === actorId && item.kind === 'addressed';
    if ((item.afterMove != null) !== arrival && !directArrival) continue;
    const direct = item.actorId === actorId || (arrival && uniqueName && item.actorId === uniqueName);
    const broadcast = item.audience === 'public' || (arrival && item.actorId === 'present' && !Object.hasOwn(item, 'audience'));
    const listed = Array.isArray(item.audience) && item.audience.includes(actorId);
    if (!direct && !broadcast && !listed) continue;
    const { excerpt, offset, error } = locateObservation(text, item, quotes);
    if (error) {
      onReject?.(error);
      continue;
    }
    // 同址分场也按原文切开。跨越切点的整段不能送给任一侧。
    if (localBoundary != null && (arrival ? offset < localBoundary : offset + excerpt.length > localBoundary)) {
      onReject?.('LOCAL_SCENE_MISMATCH');
      continue;
    }
    const overlaps = restricted.filter(p => p.offset < offset + excerpt.length && offset < p.offset + p.excerpt.length);
    // 不能借较宽的公开标注拼入密语，或把其中的局部私话重新归成另一人的受托事项。
    if (overlaps.length && (!listed || overlaps.some(p => !p.allowed))) continue;
    const kind = !direct && item.actorId !== 'present' && item.kind === 'addressed' ? 'overheard' : item.kind;
    if (arrivals.some(p => p.offset < offset + excerpt.length && offset < p.offset + p.excerpt.length)) {
      onReject?.('ARRIVAL_CONFLICT');
      continue;
    }
    // 是否需要裁决取决于有效受话；是否让判官等待答复才取决于存档规则。
    const request = !arrival && kind === 'addressed' && item.needsCooperation === true && item.tradeOffer !== true;
    if (request) onCooperation?.();
    const previous = excerpts.get(offset);
    if (previous && perceptionOrder.indexOf(previous.kind) > perceptionOrder.indexOf(kind)) continue;
    if (previous?.kind === kind) {
      if (kind !== 'addressed') continue;
      if (item.tradeOffer !== true && (previous.tradeOffer || !actorFirst || arrival || !item.needsCooperation)) continue;
      if (previous.tradeOffer && previous.excerpt.length >= excerpt.length) continue;
    }
    excerpts.set(offset, { kind, excerpt,
      ...(overlaps.length ? { private: true } : item.audience === 'public' && { broadcast: true }),
      ...(actorFirst && request ? { needsCooperation: true } : {}),
      ...(kind === 'addressed' && item.tradeOffer === true ? { tradeOffer: true } : {}) });
  }
  return [...excerpts].sort(([a], [b]) => a - b).map(([, item]) => item);
}

export function addressedOffer(perceptions) {
  const heard = perceptions.filter(p => p.kind === 'addressed');
  const offers = heard.length > 1 ? heard.filter(p => p.tradeOffer) : heard;
  return offers.length === 1 && !offers[0].needsCooperation ? offers[0].excerpt : null;
}

// 只拆有明确单一受众的对白，不拼接、不推断、不把未识别受众改成广播。
export function unpackActorSpeech(data, living) {
  const raw = data.spoken;
  if (raw == null || typeof raw === 'string') return { data };
  const row = Array.isArray(raw) && raw.length === 1 ? raw[0] : raw;
  if (!row || typeof row !== 'object' || Array.isArray(row) || Object.keys(row).some(k => !['audience', 'text'].includes(k)))
    return { error: 'spoken 仅接受对白字符串或一份仅含 audience、text 的对白，不可合并多条或附带私密字段' };
  if (!isPublicText(row.text) || !row.text.trim() || /\b(?:innerThought|publicDetail|proposedEvents|sharedEntryIds)\b|["“](?:audience|spoken|stance|action)["”]\s*[:：]/iu.test(row.text))
    return { error: 'spoken.text 必须是非空对白，不能包含私密字段或协议' };
  const single = value => Array.isArray(value) && value.length === 1 ? value[0] : value;
  const audience = single(row.audience);
  if (audience !== 'public' && !(living && audience === 'player'))
    return { error: 'spoken.audience 需要单一明确受众；其他私语请使用顶层 audience 数组和字符串 spoken' };
  if (Object.hasOwn(data, 'audience') && single(data.audience) !== audience)
    return { error: 'spoken.audience 与顶层 audience 不一致，请保留原始受众' };
  return { data: { ...data, spoken: row.text, audience: audience === 'public' ? 'public' : ['player'] } };
}

export function isPublicText(value) {
  // 旧版曾把截断 JSON 存进 spoken 及场记笔记；字段可能无引号，首键也可能是元数据。
  if (typeof value !== 'string' || /\binnerThought\b["'”]?\s*[:：]/i.test(value)) return false;
  return !value.includes('{') || !/[{,，]\s*["'“]?(?:stance|spoken|action|publicDetail|proposedEvents|sharedEntryIds)["'”]?\s*[:：]/i.test(value);
}

// Only the published reader copy contains these exact asides. Preserve a boundary between
// the surrounding fragments so that removing one cannot create a new contiguous quote.
export function witnessedText(text, statements) {
  for (const row of statements) {
    if (typeof row.dramaticAside === 'string' && row.dramaticAside && !row.tradeSpeechWithheld) {
      text = text.replaceAll(row.dramaticAside, '\n');
    }
  }
  return text;
}

export function publicStatement(actor) {
  const { actorId, actorName, stance, action, publicDetail, atLocationId, counterOffer, independentReply, perceptions } = actor;
  // 被拒收付的原答复只留作审计，不把演员预演的收讫台词送进正文、重写或场记。
  const spoken = actor.tradeSpeechWithheld ? independentReply?.spoken : actor.spoken;
  const requests = Array.isArray(perceptions) ? perceptions.filter(p => p?.needsCooperation === true) : [];
  const independent = actor.separateCooperation && requests.some(p => p.excerpt === independentReply?.excerpt)
    && isPublicText(independentReply.spoken) ? independentReply : null;
  return {
    actorId, actorName,
    // 原答复不构成授权时，不能只留下一个脱离条件的 agree。
    ...(actor.tradeSpeechWithheld && !actor.consent && stance === 'agree' ? {} : { stance: actor.privateReply ? 'neutral' : stance }),
    ...(actor.consent ? { consent: true } : {}),
    ...(perceptions?.some(p => p.kind === 'overheard') && !perceptions.some(p => p.kind === 'addressed')
      ? { overheardOnly: true } : {}),
    ...(requests.length ? { cooperationRequested: true } : {}),
    ...(actor.separateCooperation ? { cooperationReply: independent
      ? { stance: independent.stance, spoken: independent.spoken } : { stance: 'neutral' } } : {}),
    ...(atLocationId ? { atLocationId } : {}),
    ...(actor.scenePart ? { scenePart: actor.scenePart } : {}),
    ...(actor.actionHeld && { actionHeld: actor.actionHeld }),
    ...(actor.delivery?.player && !actor.delivery.broadcast && spoken && { privateSpeech: true }),
    ...(spoken && isPublicText(spoken) ? { spoken } : {}),
    ...(actor.answerQuote && isPublicText(spoken) && spoken.includes(actor.answerQuote) ? { answerQuote: actor.answerQuote } : {}),
    ...(independentReply && spoken === independentReply.spoken && isPublicText(spoken)
      ? { replyStance: independentReply.stance } : {}),
    ...(counterOffer && isPublicText(counterOffer) ? { counterOffer } : {}),
    ...(action && isPublicText(action) ? { action } : {}),
    ...(publicDetail && isPublicText(publicDetail) ? { publicDetail } : {}),
  };
}

export function heardSpeech(actors, actorId) {
  const heard = [];
  for (const {delivery, tradeSpeechWithheld, scenePart} of actors) {
    if (!delivery || tradeSpeechWithheld || !isPublicText(delivery.text)) continue;
    const listener = delivery.listeners.find(row => row.actorId === actorId);
    if (listener) heard.push({ speaker: listener.speaker, excerpt: delivery.text,
      ...(scenePart && { scenePart }), ...(!delivery.broadcast && { private: true }) });
  }
  return heard;
}

export function ownStatement(row) {
  const own = publicStatement(row);
  if (row.privateReply) own.stance = row.stance;
  if (row.delivery && !row.delivery.player && !row.tradeSpeechWithheld) {
    own.spoken = row.delivery.text;
    own.privateSpeech = true;
  }
  return own;
}

export function actorHistory(turn, actorId) {
  const own = turn.actorResponses.filter(a => a.actorId === actorId);
  const heard = heardSpeech(turn.actorResponses, actorId);
  if (!own.length && !heard.length) return null;
  const perceptions = own.flatMap(a => a.perceptions ?? []);
  return {
    playerInput: perceptions.map(p => p.excerpt).join('\n'),
    perceptions,
    ownResponses: own.filter(a => !a.perceptionOnly).map(ownStatement),
    ...(heard.length && { heardSpeech: heard }),
    ...(own.some(a => a.confirmedResult) ? { confirmedResults: own.flatMap(a => a.confirmedResult ?? []) } : {}),
  };
}

export function revealSource(entry, ruling) {
  const source = ruling.revealSources.find(s => s?.entryId === entry.id);
  if (source) {
    if (typeof source.excerpt !== 'string' || !source.excerpt.trim() || !ruling.ruling.includes(source.excerpt)) return null;
    return { via: source.via, fromId: typeof source.fromId === 'string' ? source.fromId : null };
  }
  // 只有披露 ID、没有亲历来源时，不得从允许的途径中选出一个「亲见」。
  if (entry.discoverableBy.includes('ask')) return { via: 'ask', fromId: null };
  if (entry.discoverableBy.includes('told') && entry.shareable.allowed && entry.shareable.asReliability !== 'verified') return { via: 'told', fromId: null };
  return null;
}

export function rulingNotices({ ruling, worldNotices, roamingIntroductions }) {
  const cited = items => (Array.isArray(items) ? items : []).filter(item =>
    typeof item?.excerpt === 'string' && item.excerpt.trim() && typeof ruling === 'string' && ruling.includes(item.excerpt));
  return {
    worldNotices: cited(worldNotices).filter(n => ['fact', 'rumor'].includes(n.kind)).slice(0, 2)
      .map(({ excerpt, kind }) => ({ excerpt, kind })),
    roamingIntroductions: cited(roamingIntroductions).filter(n => typeof n.name === 'string' && n.name.trim() && n.excerpt.includes(n.name))
      .map(({ name, excerpt }) => ({ name, excerpt })),
  };
}

// 同一人的原场和抵达记录可并存；只有目击、本人行动和受权感官能作为亲历依据。
function personalSources(actors, actorId) {
  const sources = [];
  for (const actor of actors) {
    if (actor.speechListeners?.includes(actorId) && actor.spoken) sources.push({ excerpt: actor.spoken, label: '亲耳听到', kind: 'rumor' });
    if (actor.actorId !== actorId) continue;
    for (const p of actor.perceptions) {
      const label = { addressed: '对我说', overheard: '旁听', seen: '看到' }[p.kind];
      sources.push({ excerpt: p.excerpt, label, kind: p.kind === 'seen' ? 'fact' : 'rumor' });
    }
    if (actor.spoken) sources.push({ excerpt: actor.spoken, label: '我说', kind: 'rumor' });
    if (actor.cooperationReply?.spoken) sources.push({ excerpt: actor.cooperationReply.spoken, label: '我说', kind: 'rumor' });
    for (const excerpt of [actor.action, actor.publicDetail].filter(Boolean)) sources.push({ excerpt, label: '我的举动', kind: 'fact' });
    for (const excerpt of actor.unexplainedSensations ?? []) sources.push({ excerpt, label: '我感到', kind: 'fact' });
  }
  return sources;
}

function supportedAs(sources, fields) {
  let kind = 'fact';
  for (const field of fields) {
    const matches = sources.filter(s => s.excerpt.includes(field));
    if (!matches.length) return null;
    if (!matches.some(s => s.kind === 'fact')) kind = 'rumor';
  }
  return kind;
}

const technicalId = /^[A-Za-z0-9_-]+$/;

// 审核作品接口已规范化的候选副本；包括继承的标签和范围，拒绝时连同过时标记一起丢弃。
export function authorizeDynamicEntry(entry, replaced, actors, arbiter, confirmedEntries = []) {
  const { scope, actorIds } = entry.visibility;
  const old = replaced?.visibility;
  if (old?.scope === 'public' && scope !== 'public') return false;
  if (old?.scope === 'actors' && scope !== 'public' && old.actorIds.some(id => !actorIds.includes(id))) return false;
  if (scope === 'world_only' || scope === 'player_only') {
    // 私记可保留转述和润色，但权限不是证明。只认整项来源，不能截掉否定词或拼接两条证词。
    const source = entry.text;
    const confirmed = arbiter?.worldNotices?.some(n => n.kind === 'fact' && n.excerpt === source)
      || (source === arbiter?.ruling && !arbiter.worldNotices?.some(n => n.kind === 'rumor'))
      || actors.some(a => a.action === source || a.publicDetail === source)
      || confirmedEntries.some(row => row.text === source && row.title === entry.title);
    if (entry.reliability === 'verified' && !confirmed) {
      entry.reliability = actors.some(a => a.spoken?.includes(source) || a.cooperationReply?.spoken?.includes(source))
        || arbiter?.worldNotices?.some(n => n.kind === 'rumor' && n.excerpt === source) ? 'rumor' : 'impression';
    }
    return true;
  }
  if (!technicalId.test(entry.id)) return false;
  const fields = [entry.title, entry.text, ...entry.tags.filter(t => t !== '动态演化')];
  const audiences = scope === 'public' ? [arbiter?.worldNotices ?? []] : actorIds.map(id => personalSources(actors, id));
  const support = audiences.map(sources => supportedAs(sources, fields));
  if (!support.length || support.includes(null)) return false;
  if (support.includes('rumor')) entry.reliability = 'rumor';
  return true;
}

// 只保存读者亲见的原句。标题、标签、归属和可信度不从全知场记自由文本继承。
export function observedEntry(item, narrative) {
  const text = item?.excerpt ?? item?.text;
  if (typeof text !== 'string' || !text.trim() || text.length > 240 || (item.id && !technicalId.test(item.id)) || !narrative.includes(text)
    || item.supersedesId || (item.visibility && item.visibility.scope !== 'player_only')) return null;
  return { id: item.id, title: text.slice(0, 40), text, visibility: { scope: 'player_only' },
    reliability: item.reliability === 'rumor' ? 'rumor' : 'impression' };
}

export function projectRoamingActor(item, arbiter, narrative = '', previous = '') {
  const name = typeof item?.name === 'string' ? item.name.trim() : '';
  if (!name) return null;
  if (item.id && (typeof item.id !== 'string' || !technicalId.test(item.id))) return null;
  const intro = arbiter?.roamingIntroductions?.find(i => i.name === name);
  const actor = intro ? { id: item.id, name, tier: item.tier, summary: intro.excerpt } : { name };
  // 玩家看到的上下文不是新演员本人的履历。只取外观称呼，不采信自报档案或 ID。
  if (!intro && (typeof item.excerpt !== 'string' || name.length > 40 || !item.excerpt.includes(name) || !narrative.includes(item.excerpt))) return null;
  const portrait = item.portrait;
  if (typeof portrait === 'string' && portrait.length <= 120 && portrait.includes(name)
    && !/[“”「」『』"\n]/u.test(portrait) && (narrative.includes(portrait) || previous.includes(portrait))) {
    actor.core = { identity: [actor.summary, portrait].filter(Boolean).join('；') };
  }
  return actor;
}

export function authorizeDossier(entry, actors, actorId) {
  if (entry.use === 'world') return true;
  if (!technicalId.test(entry.slotId)) return false;
  const fields = [entry.scope, entry.text, entry.category, entry.relatedActorId, entry.revealMinStage, ...entry.tags].filter(Boolean);
  const support = supportedAs(personalSources(actors, actorId), fields);
  if (!support) return false;
  if (support === 'rumor' && entry.text) entry.text = `听闻，未证实：${entry.text}`;
  return true;
}

export function projectActorGrowth(item, actors, library, state, turnId) {
  const { actorId, kind, targetId, newStage, skill, arcId } = item ?? {};
  const sources = personalSources(actors, actorId);
  const sourceFor = text => typeof text === 'string' && text.trim() && sources.find(s => s.excerpt.includes(text));
  const excerpt = item?.excerpt ?? item?.summary;
  const source = sourceFor(excerpt);
  if (!source) return null;
  const summary = `${source.label}：${excerpt}`;
  const change = { actorId, kind, summary, sourceEventId: turnId };
  const character = library.index.charactersById.get(actorId) ?? state.roamingActors[actorId];
  if (kind === 'learn') {
    if (!sourceFor(skill)) return null;
    return { ...change, skill };
  }
  if (kind === 'arc') {
    if (!character?.growth?.potentialArcs?.some(a => a.id === arcId)) return null;
    return { ...change, arcId };
  }
  if (targetId != null && targetId !== 'player' && !library.index.charactersById.has(targetId)
    && !(typeof targetId === 'string' && Object.hasOwn(state.roamingActors, targetId))) return null;
  if (kind === 'attitude') {
    const track = character?.growth?.attitudeTracks?.find(t => t.targetId === targetId);
    // 已定义的阶段枚举与跨级校验由 applyCharacterGrowth 负责，自由阶段则须有本人可读原文。
    if (!track && !sourceFor(newStage)) return null;
    return { ...change, targetId, newStage, violatedHardLimit: item.violatedHardLimit };
  }
  return { ...change, targetId, trustDelta: item.trustDelta };
}

export function isHearsay(item) {
  return item?.via === 'ask' || item?.via === 'told';
}

// 场记看过全楼，不能把自己的全知视角当成角色的经历。
export function hasKnowledgeSource(item, actorResponses, narrativeText, heardThisTurn) {
  const { target, fromId, excerpt } = item;
  const heard = isHearsay(item);
  if (typeof excerpt !== 'string' || !excerpt.trim()) return false;
  if (!heard && heardThisTurn.get(target)?.has(item.entryId)) return false;
  if (target === 'player') return narrativeText.includes(excerpt);
  // 明确投递的同场耳闻不要求听者自己也开口；无回执的旧楼仍走旧证明链。
  if (heard && fromId && actorResponses.some(a => a.actorId === fromId && a.speechListeners?.includes(target)
    && isPublicText(a.spoken) && a.spoken.includes(excerpt))) return true;
  return actorResponses.some(actor => {
    if (actor.actorId !== target) return false;
    if (fromId != null && fromId !== 'player') {
      return heard && Boolean(actor.atLocationId) && actorResponses.some(a => a.actorId === fromId
        && !a.speechListeners
        && a.atLocationId === actor.atLocationId
        // 一直在场者能听见同址新来者，反向不能推定新来者听过先前的谈话。
        && (a.scenePart === actor.scenePart || (actor.scenePart == null && a.scenePart === 'afterMove'))
        && !a.perceptions?.some(p => p.kind === 'addressed' && !actor.perceptions?.some(q => q.excerpt === p.excerpt))
        && [a.spoken, a.cooperationReply?.spoken].some(text => isPublicText(text) && text.includes(excerpt)));
    }
    return actor.perceptions?.some(p => (p.kind !== 'seen') === heard && p.excerpt.includes(excerpt));
  });
}
