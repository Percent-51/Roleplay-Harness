import { projectStandpoint, listStandpoints } from './relations.mjs';
import { autonomousChatterChain } from './chatter-chain.mjs';
import { canMemberSpeak } from './moderation.mjs';

/**
 * 调度只读取状态；房间成员资格先于点名、关注点和概率。rng 可注入以稳定回放。
 * extractMentions 返回显式 characterIds 与 mentionAll；@all 的房间展开由引擎执行。
 * planAutonomousHop 返回一个 actorPlan 或 null；回复延迟是表演意图，不在此等待。
 */
const verbosityScore = { chatty: 52, balanced: 32, terse: 18, lurker: 6 };
const verbosityChance = { chatty: 0.85, balanced: 0.48, terse: 0.23, lurker: 0.04 };
const presenceScore = { online: 15, away: 5, busy: -8, offline: -25 };
const presenceChance = { online: 1, away: 0.65, busy: 0.35, offline: 0.06 };
const escapeRegExp = text => text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
const aliases = actor => [...new Set([actor.name, actor.nickname].filter(Boolean))];
const presence = actorState => actorState?.online === false ? 'offline'
  : actorState?.online === true || !actorState?.online ? 'online' : actorState.online;
const boundedHops = value => Math.min(2, Math.max(0, Math.trunc(value ?? 2)));
const draw = rng => Math.min(1, Math.max(0, rng()));
const opposed = row => row.tags.includes('rival') || row.wariness >= 30 || row.trust <= -30;

/** 同一输入种子复现同一本地调度；不调用产品模型或读取墙钟。 */
export function createLocalScheduleRng({ state, roomId }) {
  let seed = 2166136261;
  for (const char of `${state.sessionId}|${state.turnSeq}|${state.nextMsgSeq}|${roomId}`) seed = Math.imul(seed ^ char.charCodeAt(0), 16777619) >>> 0;
  return () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
}

export function planSocialInitiative({ state, pack, roomId, actorId, options = {} }) {
  const room = state.rooms[roomId];
  if (!room || room.kind !== 'group' || !room.memberIds.includes(pack.player.id) || !room.memberIds.includes(actorId)
    || !canMemberSpeak(state, roomId, actorId)
    || options.allowSocialInitiatives === false) return null;
  const prepared = syncActiveHours({ state, pack });
  if (!['online', 'away'].includes(presence(prepared.characterStates[actorId]))) return null;
  const cooldown = options.socialInitiativeCooldownMs ?? 30000;
  if (!Number.isFinite(cooldown) || cooldown < 0) throw new RangeError('socialInitiativeCooldownMs必须为非负数');
  if (room.lastSocialInitiativeAt && Date.parse(state.clock.virtualTime) - Date.parse(room.lastSocialInitiativeAt) < cooldown) return null;
  const rows = listStandpoints(actorId, { state, pack, roomId }).filter(row => row.targetId !== pack.player.id
    && row.private !== true
    && room.memberIds.includes(row.targetId) && ['online', 'away'].includes(presence(prepared.characterStates[row.targetId])));
  const rival = rows.filter(opposed)
    .toSorted((a, b) => b.wariness - a.wariness || a.trust - b.trust || a.targetId.localeCompare(b.targetId))[0];
  if (!rival || !rival.reason) return null;
  const ally = rows.find(row => {
    if (row.targetId === rival.targetId || !row.tags.includes('ally') || row.trust < 20 || !row.reason) return false;
    const towardTarget = projectStandpoint(row.targetId, rival.targetId,
      { state, pack, roomId, viewerId: actorId });
    return towardTarget.private !== true && Boolean(towardTarget.reason) && opposed(towardTarget);
  });
  return { type: ally ? 'coalition' : 'dm', actorId, excludedId: rival.targetId,
    ...(ally ? { partnerId: ally.targetId, memberIds: [pack.player.id, actorId, ally.targetId] } : {}),
    ...(!ally ? { diagnostics: [{ action: 'coalition', reason: 'no_qualified_partner', actorId, targetId: rival.targetId }] } : {}),
    motivation: { targetId: rival.targetId, tags: rival.tags, trust: rival.trust, wariness: rival.wariness,
      reason: rival.reason, sourceMessageId: rival.sourceMessageId }, modelCalls: 0 };
}

/** 用虚拟时钟的本地小时映射作品时段；只返回新状态，不读取墙钟。 */
export function syncActiveHours({ state, pack }) {
  const time = /T(\d{2}):(\d{2})/u.exec(state.clock.virtualTime);
  if (!time) throw new RangeError('clock.virtualTime必须包含ISO本地时间');
  const minute = Number(time[1]) * 60 + Number(time[2]);
  const characterStates = { ...state.characterStates };
  for (const actor of pack.characters) {
    if (!actor.habits?.activeHours) continue;
    const range = /^(\d{2}):(\d{2})-(\d{2}):(\d{2})$/u.exec(actor.habits.activeHours);
    if (!range || +range[1] > 23 || +range[2] > 59 || +range[3] > 24 || +range[4] > 59 || +range[3] === 24 && +range[4] !== 0)
      throw new RangeError(`activeHours时段无效：${actor.id}`);
    const start = +range[1] * 60 + +range[2], end = +range[3] * 60 + +range[4];
    const active = start === end || (start < end ? minute >= start && minute < end : minute >= start || minute < end);
    const current = characterStates[actor.id];
    if (!active && presence(current) !== 'offline') characterStates[actor.id] = { ...current, online: 'offline', presenceSource: 'activeHours' };
    else if (active && current?.presenceSource === 'activeHours') characterStates[actor.id] = { ...current, online: 'online', presenceSource: null };
  }
  return { ...state, characterStates };
}

export function extractMentions(text, pack) {
  const content = String(text ?? '');
  const matches = [];
  const names = pack.characters.flatMap(actor => aliases(actor).map(name => ({ name, id: actor.id })))
    .sort((a, b) => b.name.length - a.name.length);
  const pattern = new RegExp(`@(${['所有人', 'all', ...names.map(row => escapeRegExp(row.name))].join('|')})(?![\\p{L}\\p{N}_])`, 'giu');
  let mentionAll = false;
  for (const match of content.matchAll(pattern)) {
    if (match[1].toLowerCase() === 'all' || match[1] === '所有人') mentionAll = true;
    else {
      const row = names.find(item => item.name.toLowerCase() === match[1].toLowerCase());
      if (row && !matches.includes(row.id)) matches.push(row.id);
    }
  }
  return { characterIds: matches, mentionAll };
}

function topicMatches(actor, text) {
  const content = text.toLowerCase();
  const keywords = [...(actor.tags ?? []), ...(String(actor.bio ?? '').match(/[\p{L}\p{N}]{2,}/gu) ?? [])];
  // 中文简介取完整词段，不拆常见单字，避免无关人物被误触发。
  return [...new Set(keywords)].filter(keyword => keyword && content.includes(keyword.toLowerCase())).length;
}

function attentionMatches(actor, text) {
  const content = text.toLowerCase();
  const words = [...new Set(actor.attentionKeywords.map(word => word.trim().toLowerCase()))];
  return words.filter(word => content.includes(word));
}

function actorIntent(candidate, room, rng) {
  const habits = candidate.actor.habits ?? {};
  const terse = habits.verbosity === 'terse' || habits.verbosity === 'lurker';
  const bubbleStyle = terse ? 'terse' : habits.bubbleStyle === 'burst' ? 'burst'
    : habits.bubbleStyle === 'mixed' && draw(rng) < 0.5 ? 'burst' : 'single';
  const speed = candidate.online === 'offline' || candidate.online === 'busy' ? 'delayed' : habits.replySpeed ?? 'normal';
  const [min, max] = speed === 'instant' ? [400, 900] : speed === 'delayed' ? [2500, 4500] : [1000, 2400];
  return {
    actorId: candidate.actor.id, priority: candidate.score, reason: candidate.reason, bubbleStyle,
    ...(candidate.attentionDeclared ? { attentionMatchCount: candidate.affinity,
      matchedAttentionKeywords: candidate.matchedAttentionKeywords } : {}),
    softMaxBubbles: bubbleStyle === 'burst' ? 4 : 1,
    suggestedDelayMs: Math.round(min + draw(rng) * (max - min)),
    allowRecall: draw(rng) < (habits.recallRate ?? 0),
    allowDmPivot: room.kind === 'group' && room.memberIds.includes(candidate.playerId)
      && draw(rng) < (habits.dmTendency ?? 0),
  };
}

export function planRoomTurn({ state, pack, roomId, triggerMessage, options = {} }) {
  const { rng = createLocalScheduleRng({ state, roomId }), maxResponders = 3, allowAutonomousFollowup = true } = options;
  if (!Number.isSafeInteger(maxResponders) || maxResponders < 0) throw new RangeError('maxResponders必须是非负整数');
  const room = state.rooms[roomId];
  if (!room) throw new RangeError(`房间不存在：${roomId}`);
  if (pack.characters.some(actor => actor.habits?.activeHours)) state = syncActiveHours({ state, pack });
  const text = String(triggerMessage?.text ?? '');
  const mentions = extractMentions(text, pack);
  const tick = triggerMessage?.kind === 'autonomous_tick';
  const urgent = /紧急|着急|急事|救命|urgent|asap/iu.test(text);
  const members = pack.characters.filter(actor => room.memberIds.includes(actor.id) && actor.id !== pack.player.id
    && canMemberSpeak(state, roomId, actor.id));
  const attentionMembers = room.kind === 'group' ? members.filter(actor => actor.attentionKeywords !== undefined) : [];
  const candidates = pack.characters.filter(actor => room.memberIds.includes(actor.id)
    && canMemberSpeak(state, roomId, actor.id)
    && actor.id !== pack.player.id && actor.id !== triggerMessage?.senderId).map((actor, index) => {
    const actorState = state.characterStates?.[actor.id] ?? {};
    const online = presence(actorState);
    const verbosity = actor.habits?.verbosity ?? 'balanced';
    const explicit = mentions.characterIds.includes(actor.id) || (triggerMessage?.mentions ?? []).includes(actor.id);
    const named = explicit || aliases(actor).some(name => text.toLowerCase().includes(name.toLowerCase()));
    if (room.kind === 'group' && actor.attentionKeywords !== undefined) {
      const matchedAttentionKeywords = attentionMatches(actor, text);
      const affinity = matchedAttentionKeywords.length;
      // 分数严格随命中数增长且小于80，让原提及优先级不被词集长度挤掉。
      const score = (explicit ? 1000 : named ? 900 : mentions.mentionAll ? 100 : 0)
        + 80 * affinity / (affinity + 1);
      return { actor, playerId: pack.player.id, online, score, index, affinity, attentionDeclared: true,
        matchedAttentionKeywords, sortStreak: actorState.lurkingStreak ?? 0,
        willRespond: named || mentions.mentionAll || affinity > 0 && ['online', 'away'].includes(online),
        reason: named || mentions.mentionAll ? 'mentioned' : 'attention_match' };
    }
    const affinity = topicMatches(actor, text);
    const lastSeq = triggerMessage?.seq ?? state.nextMsgSeq - 1;
    const cooling = Number.isFinite(actorState.lastSpokeSeq) && actorState.lastSpokeSeq > 0
      && lastSeq - actorState.lastSpokeSeq <= 2;
    const streakBonus = Math.min(0.18, (actorState.lurkingStreak ?? 0) * 0.025);
    const stance = triggerMessage?.senderId && room.memberIds.includes(triggerMessage.senderId)
      && actor.id !== triggerMessage.senderId ? projectStandpoint(actor.id, triggerMessage.senderId, { state, pack, roomId }) : null;
    const stanceBonus = stance ? Math.max(-10, Math.min(10, (stance.trust + stance.affinity + stance.respect - stance.wariness) / 20)) : 0;
    const atmosphereBonus = ({ lively: 8, tense: -5, calm: 0 })[room.atmosphere] ?? 0;
    const score = (explicit ? 1000 : named ? 900 : mentions.mentionAll ? 100 : 0)
      + (verbosityScore[verbosity] ?? 32) + (presenceScore[online] ?? 0)
      + Math.min(40, affinity * 20) - (cooling ? 18 : 0) + streakBonus * 50 + stanceBonus + atmosphereBonus;
    const chance = Math.min(0.98, (verbosityChance[verbosity] ?? 0.48) * (presenceChance[online] ?? 1)
      + Math.min(0.45, affinity * 0.25) + streakBonus + (mentions.mentionAll ? 0.25 : 0) - (cooling ? 0.2 : 0)
      + stanceBonus / 100 + atmosphereBonus / 100);
    const dm = room.kind === 'dm';
    const eligible = room.kind === 'group' || dm;
    const willRespond = eligible && (dm ? online !== 'offline' || named || urgent
      : named || draw(rng) < chance);
    return { actor, playerId: pack.player.id, online, score, index, willRespond, stanceBonus, atmosphereBonus, sortStreak: 0,
      reason: dm ? 'dm_direct' : named ? 'mentioned' : affinity ? 'topic_match'
        : tick ? 'autonomous_start' : verbosity === 'chatty' ? 'chatty_chime_in' : 'occasional_chime_in' };
  }).sort((a, b) => b.score - a.score || b.sortStreak - a.sortStreak || a.index - b.index);
  let selected = candidates.filter(row => row.willRespond).slice(0, maxResponders);
  if (tick && room.kind === 'group' && selected.length === 0 && maxResponders > 0) {
    selected = candidates.filter(row => !row.attentionDeclared && (row.online === 'online' || row.online === 'away')).slice(0, 1);
  }
  const selectedIds = new Set(selected.map(row => row.actor.id));
  return {
    roomId, modelCalls: 0, schedulingMode: options.rng ? 'injected_local_rng' : 'seeded_local',
    selectionMode: !attentionMembers.length ? 'legacy_probability'
      : attentionMembers.length === members.length ? 'attention_overlap' : 'mixed_attention_legacy',
    responders: selected.map(row => ({ ...actorIntent(row, room, rng), socialInitiative:
      planSocialInitiative({ state, pack, roomId, actorId: row.actor.id, options }) })),
    lurkers: candidates.filter(row => !selectedIds.has(row.actor.id)).map(row => ({
      actorId: row.actor.id, readOnly: row.online === 'online' || row.online === 'away',
      mode: 'lurk', modelCalls: 0,
      reason: row.online === 'offline' ? 'offline' : row.willRespond ? 'response_budget'
        : row.attentionDeclared && row.affinity === 0 ? 'no_attention_match' : 'read_without_reply',
    })),
    autonomousBudget: room.kind === 'group' && allowAutonomousFollowup
      ? boundedHops(options.maxAutonomousHops) : 0,
  };
}

export function planAutonomousHop({ state, pack, roomId, lastMessage, hopsUsed, options = {} }) {
  const room = state.rooms[roomId];
  if (!room || room.kind !== 'group' || options.allowAutonomousFollowup === false
    || hopsUsed >= boundedHops(options.maxAutonomousHops) || !lastMessage
    || lastMessage.roomId !== roomId || !room.memberIds.includes(lastMessage.senderId)) return null;
  const mentions = extractMentions(lastMessage.text, pack);
  const named = pack.characters.some(actor => actor.id !== lastMessage.senderId
    && room.memberIds.includes(actor.id) && aliases(actor).some(name => String(lastMessage.text).includes(name)));
  if (!mentions.mentionAll && !mentions.characterIds.some(id => id !== lastMessage.senderId && room.memberIds.includes(id))
    && !named && !/[?？]|哈哈|笑死|离谱|槽点|谁来|怎么看/u.test(lastMessage.text ?? '')) return null;
  return planRoomTurn({ state, pack, roomId, triggerMessage: lastMessage,
    options: { ...options, maxResponders: 1, allowAutonomousFollowup: false } }).responders[0] ?? null;
}

/** 每步一个活跃人物，不触发下一层回合；无合适成员时停止。 */
export function planAutonomousStep({ state, pack, roomId, lastMessage = null, options = {} }) {
  const prepared = syncActiveHours({ state, pack });
  const room = prepared.rooms[roomId];
  if (!room || room.kind !== 'group') return null;
  const active = new Set(pack.characters.filter(actor => canMemberSpeak(prepared, roomId, actor.id)
    && ['online', 'away'].includes(presence(prepared.characterStates[actor.id])))
    .map(actor => actor.id));
  if (pack.chatterTopics !== undefined) {
    const chain = autonomousChatterChain(prepared, roomId);
    if (chain && chain.hop < 2 && !(options.excludeChatterReplySourceIds ?? []).includes(chain.message.id)) {
      const plan = planRoomTurn({ state: prepared, pack, roomId, triggerMessage: chain.message,
        options: { ...options, maxResponders: pack.characters.length, allowAutonomousFollowup: false } });
      const responder = plan.responders.find(row => active.has(row.actorId) && row.attentionMatchCount > 0
        && !chain.actorIds.includes(row.actorId) && (chain.message.visibleTo == null || chain.message.visibleTo.includes(row.actorId)));
      if (responder) return { ...responder, chatterReply: { sourceMessageId: chain.message.id,
        rootMessageId: chain.rootMessageId, hop: chain.hop + 1 } };
    }
    if (options.allowChatterTopic === false) return null;
    const consumed = new Set((state.eventLog ?? []).filter(row => row.type === 'chatter_topic_consumed'
      && row.roomId === roomId).map(row => row.payload.topicId));
    const excluded = new Set(options.excludeChatterTopicIds ?? []);
    const members = pack.characters.filter(actor => room.memberIds.includes(actor.id)
      && active.has(actor.id) && actor.attentionKeywords !== undefined);
    const candidates = pack.chatterTopics.filter(topic => topic.roomId === roomId
      && (topic.scheduledAt === undefined || Date.parse(topic.scheduledAt) <= Date.parse(state.clock.virtualTime))
      && !consumed.has(topic.id) && !excluded.has(topic.id)).map((topic, index) => {
      const text = [topic.text, ...(topic.tags ?? [])].join('\n');
      return { topic, text, index, score: Math.max(0, ...members.map(actor => attentionMatches(actor, text).length)) };
    }).filter(row => row.score > 0).sort((a, b) => b.score - a.score || a.index - b.index);
    for (const { topic, text } of candidates) {
      const plan = planRoomTurn({ state: prepared, pack, roomId,
        triggerMessage: { senderId: pack.player.id, text, kind: 'chatter_topic' },
        options: { ...options, maxResponders: pack.characters.length, allowAutonomousFollowup: false } });
      const responder = plan.responders.find(row => active.has(row.actorId) && row.attentionMatchCount > 0);
      if (responder) return { ...responder, chatterTopic: structuredClone(topic) };
    }
    if (options.activeCard === true) {
      const used = new Set((state.eventLog ?? []).filter(e => e.type === 'card_room_evaluated' && e.roomId === roomId)
        .map(e => e.payload.sourceMessageId));
      for (const message of (state.messages ?? []).filter(m => m.roomId === roomId && m.kind === 'text'
        && !m.recalled && (m.cycleId ?? 1) === (state.cycleId ?? 1) && !used.has(m.id)).toReversed()) {
        const plan = planRoomTurn({ state: prepared, pack, roomId, triggerMessage: message,
          options: { ...options, maxResponders: pack.characters.length, allowAutonomousFollowup: false } });
        const responder = plan.responders.find(row => active.has(row.actorId) && row.attentionMatchCount > 0
          && (message.visibleTo == null || message.visibleTo.includes(row.actorId)));
        if (responder) return { ...responder, cardSourceMessageId: message.id,
          cardConversation: '卡页仍开着，请沿cardSourceMessageId所指的本群真实原话接话，按自己的关注点回应，不当成玩家新发言。可以不说，不引用别群。' };
      }
    }
    return null;
  }
  const plan = planRoomTurn({ state: prepared, pack, roomId,
    triggerMessage: lastMessage ?? { senderId: pack.player.id, text: '', kind: 'autonomous_tick' },
    options: { ...options, maxResponders: pack.characters.length, allowAutonomousFollowup: false } });
  return plan.responders.find(row => active.has(row.actorId)) ?? null;
}
