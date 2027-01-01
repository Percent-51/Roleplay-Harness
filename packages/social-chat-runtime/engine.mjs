import * as defaultScheduler from './scheduler.mjs';
import { autonomousChatterChain } from './chatter-chain.mjs';
import { rejectedActionOutcome, projectRejectedActionFacts, rejectedActionTextConflict } from './action-outcomes.mjs';
import { applyModerationAction, canMemberSpeak } from './moderation.mjs';
import { planIdleProgress, projectIdleSummary, idleTimestampAt } from './idle-progress.mjs';
import { publicationDeclaration } from '../publication-guard/index.mjs';
import { guardSocialReply } from './publication.mjs';
import { commitProposalsEnabled, commitPlayerProposals, projectCommitProposalReceipts } from './commit-proposals.mjs';
import { promptCacheConfig, createPrefixDiagnostics } from '../prompt-cache/prefix.mjs';
import { cardRoomBudget, recordCardEvaluation } from './active-card.mjs';
import { assertSubjectBindings } from './subjects.mjs';
import { qualifyRelationshipProposal } from './relations.mjs';

/**
 * store 接收 (state, payload)，返回 state 或 { state, message/room }；引擎持有最新状态。
 * promptBuilder 接收 { pack, actorView, scheduleIntent, options }，返回数组或 { messages }。
 * 同一引擎的回合串行提交；调用失败原样抛出，已提交消息保留，可由宿主查看并重试。
 * 表演延迟传给提示词／调用方，不用真实 sleep 阻塞模型调用；自主续聊默认一次、最多两次。
 */
const unwrapState = res => (res && res.state ? res.state : res);
const hopLimit = value => Math.min(2, Math.max(0, Math.trunc(value ?? 1)));
const plainText = value => typeof value === 'string' && value.trim() ? value.trim() : null;
const emptyUsage = () => ({ calls: 0, promptTokens: 0, completionTokens: 0, cachedTokens: 0, totalTokens: 0, latencyMs: 0 });
const failure = (code, text) => Object.assign(new Error(text), { code });

export function createSocialChatEngine({ pack, state: initialState, deps, options = {} }) {
  assertSubjectBindings(initialState, pack);
  const { store, isolation, promptBuilder, modelClient, commitProposalClient = modelClient, memoryBridge, scheduler = defaultScheduler } = deps;
  const declaredPublication = publicationDeclaration(pack);
  const promptCacheSettings = promptCacheConfig(pack.promptCache, options.promptOptions?.promptCache);
  const inspectPromptPrefix = createPrefixDiagnostics({ config: promptCacheSettings,
    onDiagnostic: options.onPromptCacheDiagnostic });
  let state = initialState;
  let queue = Promise.resolve();
  let autonomousController = null, autonomousEpoch = 0;
  const stopAutonomousChatter = () => {
    autonomousEpoch++;
    autonomousController?.abort(Object.assign(new Error('玩家优先：自治已打断'), { name: 'AbortError' }));
  };
  const maxAutonomousHops = hopLimit(options.maxAutonomousHops);
  const commit = res => { state = unwrapState(res); return res; };
  const enqueue = operation => {
    if (deps.turnQueue) return deps.turnQueue.enqueue(operation);
    const pending = queue.then(operation);
    queue = pending.catch(() => {});
    return pending;
  };
  const roomFor = roomId => {
    const room = state.rooms[roomId];
    if (!room || !room.memberIds.includes(pack.player.id) && !(room.kind === 'feed' && !room.memberIds.length))
      throw failure('SOCIAL_CHAT_ACCESS_DENIED', `玩家不能进入房间：${roomId}`);
    return room;
  };
  const markRead = (roomId, actorId, upToSeq) => commit(store.markRoomRead(state, { roomId, actorId, upToSeq }));
  const append = (payload, baseState = state) => {
    const res = commit(store.appendMessage(baseState, payload));
    return res.message ?? state.messages.at(-1);
  };
  const updateActor = (actorId, patch) => {
    state = { ...state, characterStates: { ...state.characterStates,
      [actorId]: { ...state.characterStates?.[actorId], ...patch } } };
  };
  const beginTurn = () => { state = { ...state, turnSeq: (state.turnSeq ?? 0) + 1 }; };
  const prepareClock = timestamp => store.advanceVirtualClock
    ? unwrapState(store.advanceVirtualClock(state, { timestamp, variableDefs: pack.variableDefs ?? [] }))
    : timestamp === undefined ? state : { ...state, clock: { ...state.clock, virtualTime: timestamp } };
  const mentionsFor = (text, roomId) => {
    const mentions = (scheduler.extractMentions ?? defaultScheduler.extractMentions)(text, pack);
    const memberIds = state.rooms[roomId].memberIds;
    return [...new Set([...(mentions.characterIds ?? []), ...(mentions.mentionAll
      ? pack.characters.map(actor => actor.id) : [])])].filter(id => memberIds.includes(id));
  };
  const resultFor = playerMessage => ({ state, turnSeq: state.turnSeq, playerMessage, schedule: null,
    deliveredMessages: [], recalledMessageIds: [], dmMessages: [], usageSummary: emptyUsage(), actionWarnings: [],
    socialInitiatives: [], groupMessages: [], promptDiagnostics: [],
    actionDiagnostics: [], diagnosticCounts: { memoryNormalized: 0, relationshipNormalized: 0, proposalRejected: 0,
      memoryApplied: 0, relationshipsApplied: 0, replyCleaned: 0 } });

  function recordUsage(result, response) {
    const usage = response.usage ?? {};
    const summary = result.usageSummary;
    for (const key of ['promptTokens', 'completionTokens', 'cachedTokens']) summary[key] =
      summary[key] === null || !Number.isFinite(usage[key]) ? null : summary[key] + usage[key];
    const total = Number.isFinite(usage.totalTokens) ? usage.totalTokens
      : Number.isFinite(usage.promptTokens) && Number.isFinite(usage.completionTokens) ? usage.promptTokens + usage.completionTokens : null;
    summary.totalTokens = summary.totalTokens === null || total === null ? null : summary.totalTokens + total;
    summary.latencyMs = summary.latencyMs === null || !Number.isFinite(response.latencyMs) ? null : summary.latencyMs + response.latencyMs;
  }

  function diagnoseAction(result, actorId, roomId, action, raw, status, reason, attempted = true) {
    const diagnostic = { actorId, roomId, action, status, reason, raw: raw ?? null,
      ...(status === 'rejected' ? { outcome: rejectedActionOutcome(state, { actorId, roomId, action, reason }) } : {}) };
    result.actionDiagnostics.push(diagnostic);
    if (status === 'rejected' && attempted) {
      result.diagnosticCounts.proposalRejected++;
      result.actionWarnings.push(diagnostic);
    }
    if (store.recordModelDiagnostic) commit(store.recordModelDiagnostic(state, diagnostic));
    return diagnostic.outcome;
  }

  function commitProposals(actorId, roomId, reply, sourceMessage, result, suppliedMemoryIds = [], groupMessage = null, visibleMessages = []) {
    const room = state.rooms[roomId];
    // 投影省略 visibleTo，来源权限仍以 store 的原消息为准。
    sourceMessage = state.messages.find(message => message.id === sourceMessage?.id) ?? sourceMessage;
    const diagnose = (action, raw, status, reason) => diagnoseAction(result, actorId, roomId, action, raw, status, reason);
    const notes = [reply.memoryNote, reply.memoryNotes].filter(value => value != null).flatMap(value => Array.isArray(value) ? value : [value]);
    for (const raw of notes) {
      const isString = typeof raw === 'string';
      const note = isString ? { text: raw, knownBy: [actorId] } : raw;
      if (!note || typeof note !== 'object' || !plainText(note.text) || (note.knownBy != null && !Array.isArray(note.knownBy))) {
        diagnose('memoryNote', raw, 'rejected', 'invalid_memory_note'); continue;
      }
      if (note.confidence !== undefined && !['rumor', 'confirmed'].includes(note.confidence)) {
        diagnose('memoryNote', raw, 'rejected', 'invalid_memory_confidence'); continue;
      }
      if (note.sourceAction !== undefined && !['bubbles', 'groupProposal'].includes(note.sourceAction)) {
        diagnose('memoryNote', raw, 'rejected', 'unknown_memory_source_action'); continue;
      }
      const memorySource = note.sourceAction === 'bubbles' ? sourceMessage
        : note.sourceAction === 'groupProposal' ? groupMessage : groupMessage ?? sourceMessage;
      if (!memorySource) { diagnose('memoryNote', raw, 'rejected', 'missing_visible_source'); continue; }
      const memoryRoom = state.rooms[memorySource.roomId];
      const requested = note.knownBy ?? memoryRoom.memberIds;
      const knownBy = [...new Set(requested)].filter(id => memoryRoom.memberIds.includes(id)
        && (!Array.isArray(memorySource.visibleTo) || memorySource.visibleTo.includes(id)));
      if (!knownBy.length) { diagnose('memoryNote', raw, 'rejected', 'no_authorized_knower'); continue; }
      const noteKinds = ['entity_registry', 'relationship_impression', 'story_diary', 'player_note'];
      commit(store.addKnowledgeNote(state, { kind: noteKinds.includes(note.kind) ? note.kind : 'story_diary', actorId,
        title: plainText(note.title) ?? '聊天记事', text: note.text,
        originalText: note.text, sourceMessageId: memorySource.id, roomId: memorySource.roomId, knownBy, pinned: false,
        ...(suppliedMemoryIds.length ? { derivedFromMemoryIds: suppliedMemoryIds } : {}),
        ...(note.confidence === undefined ? {} : { confidence: note.confidence }) }));
      result.diagnosticCounts.memoryApplied++;
      const normalized = isString || knownBy.length !== requested.length;
      if (normalized) result.diagnosticCounts.memoryNormalized++;
      diagnose('memoryNote', raw, normalized ? 'normalized' : 'applied', isString ? 'string_to_actor_diary' : 'room_scoped_note');
    }
    if (commitProposalsEnabled(pack)) {
      // 新声明作品由输入提取独占落账，多个回复者不得重复消费同一句话。
      for (const action of ['relationshipDelta', 'variableProposal']) if (reply[action] != null) {
        diagnose(action, reply[action], 'narrative', 'player_commit_chain_owns_state');
      }
      return;
    }
    const entries = raw => {
      if (Array.isArray(raw)) return raw.flatMap(entries);
      if (!raw || typeof raw !== 'object') return [{ value: raw, raw, normalized: false }];
      if (['targetId', 'target', 'with', 'affinityDelta', 'trustDelta', 'respectDelta', 'warinessDelta', 'tags', 'affinity', 'trust', 'delta', 'note', 'reason'].some(key => Object.hasOwn(raw, key)))
        return [{ value: raw, raw, normalized: ['target', 'with', 'affinity', 'trust', 'delta', 'reason'].some(key => Object.hasOwn(raw, key)) }];
      if (!Object.keys(raw).length) return [{ value: raw, raw, normalized: false }];
      return Object.entries(raw).map(([targetId, value]) => ({ value: typeof value === 'number' ? { targetId, delta: value }
        : value && typeof value === 'object' && !Array.isArray(value) ? { ...value, targetId } : null,
      raw: { [targetId]: value }, normalized: true }));
    };
    for (const entry of reply.relationshipDelta == null ? [] : entries(reply.relationshipDelta)) {
      const delta = entry.value;
      if (!delta || typeof delta !== 'object') { diagnose('relationshipDelta', entry.raw, 'rejected', 'unrecognized_relationship_shape'); continue; }
      const targetKey = ['targetId', 'target', 'with'].find(key => Object.hasOwn(delta, key));
      const target = targetKey ? delta[targetKey] : pack.player.id;
      const targetId = [pack.player, ...pack.characters].find(actor => actor.id === target || actor.name === target || actor.nickname === target)?.id;
      const affinityDelta = delta.affinityDelta ?? delta.affinity ?? (typeof delta.delta === 'number' ? delta.delta : delta.delta?.affinityDelta ?? delta.delta?.affinity);
      const trustDelta = delta.trustDelta ?? delta.trust ?? delta.delta?.trustDelta ?? delta.delta?.trust;
      const respectDelta = delta.respectDelta, warinessDelta = delta.warinessDelta;
      const note = delta.note ?? delta.reason;
      if (!targetId || !room.memberIds.includes(targetId) && room.kind !== 'dm' || targetId === actorId) {
        diagnose('relationshipDelta', entry.raw, 'rejected', 'target_not_in_room'); continue;
      }
      const metricObjects = [delta, ...(delta.delta && typeof delta.delta === 'object' ? [delta.delta] : [])];
      const badMetric = metricObjects.some(row => ['affinityDelta', 'trustDelta', 'affinity', 'trust']
        .some(key => Object.hasOwn(row, key) && !Number.isFinite(row[key])));
      if ([respectDelta, warinessDelta].some(value => value !== undefined && (!Number.isFinite(value) || Math.abs(value) > 20))
        || delta.tags !== undefined && (!Array.isArray(delta.tags) || delta.tags.some(tag => !['ally','rival','superior','crush','debtor'].includes(tag)) || new Set(delta.tags).size !== delta.tags.length)
        || badMetric || (Object.hasOwn(delta, 'delta') && affinityDelta === undefined && trustDelta === undefined)
        || [affinityDelta, trustDelta].some(value => value !== undefined && !Number.isFinite(value)) || (note !== undefined && typeof note !== 'string')) {
        diagnose('relationshipDelta', entry.raw, 'rejected', 'invalid_relationship_value'); continue;
      }
      if (affinityDelta === undefined && trustDelta === undefined && respectDelta === undefined && warinessDelta === undefined && !plainText(note)) {
        diagnose('relationshipDelta', entry.raw, 'rejected', 'unrecognized_relationship_shape'); continue;
      }
      const qualification = qualifyRelationshipProposal(state, { proposal: delta, actorId, roomId, visibleMessages });
      if (qualification.reason) { diagnose('relationshipDelta', entry.raw, 'rejected', qualification.reason); continue; }
      commit(store.updateRelationship(state, { characterId: actorId, targetId,
        affinityDelta: affinityDelta ?? 0, trustDelta: trustDelta ?? 0, note: plainText(note) ?? undefined,
        ...(respectDelta === undefined ? {} : { respectDelta }), ...(warinessDelta === undefined ? {} : { warinessDelta }),
        ...(delta.tags === undefined ? {} : { tags: delta.tags }), pack, allowThirdParty: room.kind === 'dm',
        reason: plainText(note).slice(0, 512), relationshipSource: qualification.kind,
        ...(suppliedMemoryIds.length ? { derivedFromMemoryIds: suppliedMemoryIds } : {}),
        sourceMessageId: qualification.sourceMessage.id }));
      result.diagnosticCounts.relationshipsApplied++;
      const normalized = entry.normalized || target !== targetId;
      if (normalized) result.diagnosticCounts.relationshipNormalized++;
      diagnose('relationshipDelta', entry.raw, normalized ? 'normalized' : 'applied', 'room_scoped_relationship');
    }
    if (reply.variableProposal && typeof reply.variableProposal === 'object' && !Array.isArray(reply.variableProposal)) {
      const patch = {};
      for (const [key, value] of Object.entries(reply.variableProposal)) {
        const def = (pack.variableDefs ?? []).find(row => row.key === key);
        if (def?.countdown) {
          diagnose('variableProposal', { [key]: value }, 'rejected', 'clock_owned_countdown'); continue;
        }
        // 数值边界由 store 按作品定义钳制；这里仅挡住未知键和错误类型。
        const valid = def && typeof value === def.kind && (def.kind !== 'number' || Number.isFinite(value));
        if (valid) patch[key] = value;
        else {
          diagnose('variableProposal', { [key]: value }, 'rejected', 'invalid_variable_value');
          result.actionWarnings.at(-1).key = key; // 保留原warning的调用方字段。
        }
      }
      if (Object.keys(patch).length) commit(store.applyVariablePatch(state, patch, pack.variableDefs ?? []));
    }
  }

  async function executeActor(plan, roomId, result, timestamp, autonomousSignal = null,
    socialBudget = { used: false, epoch: autonomousEpoch }) {
    const room = state.rooms[roomId];
    const actor = pack.characters.find(row => row.id === plan.actorId);
    // 已排定的后续回复也重新检查，管理员刚执行的动作立即生效。
    if (room?.moderation !== undefined && !canMemberSpeak(state, roomId, plan.actorId)) return null;
    if (!actor || actor.id === pack.player.id || !room.memberIds.includes(actor.id))
      throw failure('SOCIAL_CHAT_ACCESS_DENIED', `调度人物不属于房间：${plan.actorId}`);
    if (plan.chatterTopic && !(pack.chatterTopics ?? []).some(topic => topic.id === plan.chatterTopic.id
      && topic.roomId === roomId && JSON.stringify(topic) === JSON.stringify(plan.chatterTopic)))
      throw failure('SOCIAL_CHAT_ACCESS_DENIED', '自治谈资必须来自作者声明的本群话题');
    if (plan.chatterReply) {
      const source = autonomousChatterChain(state, roomId, plan.chatterReply.sourceMessageId);
      if (pack.chatterTopics === undefined || !source || source.rootMessageId !== plan.chatterReply.rootMessageId
        || plan.chatterReply.hop !== source.hop + 1 || plan.chatterReply.hop > 2
        || source.actorIds.includes(actor.id) || source.message.visibleTo && !source.message.visibleTo.includes(actor.id))
        throw failure('SOCIAL_CHAT_ACCESS_DENIED', '自治接话必须来自可见的实际链消息且不超过两跳');
    }
    const socialIntent = (scheduler.planSocialInitiative ?? defaultScheduler.planSocialInitiative)({ state, pack, roomId, actorId: actor.id, options });
    const preparedPresence = defaultScheduler.syncActiveHours({ state, pack }).characterStates[actor.id]?.online;
    const cooling = room.lastSocialInitiativeAt && Date.parse(state.clock.virtualTime) - Date.parse(room.lastSocialInitiativeAt)
      < (options.socialInitiativeCooldownMs ?? 30000);
    const canInitiate = !socialBudget.used && socialBudget.epoch === autonomousEpoch && !cooling
      && ['online', 'away', true].includes(preparedPresence);
    plan = { ...plan, allowDmPivot: canInitiate && (plan.allowDmPivot || socialIntent?.type === 'dm'),
      socialInitiative: canInitiate ? socialIntent : null };
    const currentRejected = [];
    for (const denied of plan.socialInitiative?.diagnostics ?? []) {
      currentRejected.push(diagnoseAction(result, actor.id, roomId, denied.action, null, 'rejected', denied.reason, false));
    }
    const localView = isolation.projectActorView(state, pack, actor.id, roomId);
    const actorView = { ...(memoryBridge ? memoryBridge.projectActorView({ state, actorId: actor.id, roomId, actorView: localView }) : localView),
      ...(commitProposalsEnabled(pack) ? { commitProposalReceipts: projectCommitProposalReceipts(state, pack, actor.id, roomId) } : {}),
      rejectedActionFacts: projectRejectedActionFacts(state, actor.id),
      ...(room.moderation?.adminIds.includes(actor.id) ? { moderationState: {
        memberStates: Object.fromEntries(Object.entries(room.moderation.memberStates).map(([id, row]) =>
          [id, Object.fromEntries(['status', 'until', 'since'].filter(key => row[key] !== undefined).map(key => [key, row[key]]))])),
        receipts: state.eventLog.filter(row => row.type === 'moderation_committed' && row.roomId === roomId).slice(-6)
          .map(row => ({ actorId: row.actorId ?? null, timestamp: row.timestamp,
            ...Object.fromEntries(['action', 'memberId', 'status', 'until', 'duration', 'atSeq']
              .filter(key => row.payload[key] !== undefined).map(key => [key, row.payload[key]])) })),
      } } : {}) };
    const visibleMessages = actorView.targetRoomMessages ?? [];
    const lastVisibleSeq = Math.max(0, ...visibleMessages.map(message => message.seq ?? 0));
    if (lastVisibleSeq) markRead(roomId, actor.id, lastVisibleSeq);
    const built = promptBuilder.buildActorPromptMessages({ pack, actorView, scheduleIntent: plan,
      options: options.promptOptions ?? {} });
    if (built.cacheMeta?.staticPrefixBytes !== undefined) {
      const diagnostic = { actorId: actor.id, roomId, ...built.cacheMeta,
        ...(built.promptSegments ? { promptSegments: built.promptSegments } : {}) };
      result.promptDiagnostics.push(diagnostic);
      if (store.recordModelDiagnostic) commit(store.recordModelDiagnostic(state, { actorId: actor.id, roomId,
        action: 'promptBytes', status: 'observed', reason: 'per_actor_static_prefix', raw: diagnostic }));
    }
    const signal = autonomousSignal && options.signal ? AbortSignal.any([autonomousSignal, options.signal]) : autonomousSignal ?? options.signal;
    signal?.throwIfAborted();
    result.usageSummary.calls++;
    inspectPromptPrefix(JSON.stringify([actorView.scope?.workspaceId, pack.id, state.sessionId, state.branchId,
      actor.id, roomId, state.cycleId ?? 1, 'reply']), Array.isArray(built) ? built : built.messages);
    const operation = modelClient.complete({ messages: Array.isArray(built) ? built : built.messages,
      temperature: options.temperature ?? 0.85, maxTokens: options.maxTokens ?? 650, signal,
      ...(built.requestContext ? { requestContext: structuredClone(built.requestContext) } : {}),
      ...(built.cacheMeta ? { promptMeta: { cacheMeta: structuredClone(built.cacheMeta),
        promptSegments: structuredClone(built.promptSegments ?? []) } } : {}) });
    let onAbort;
    const response = await (autonomousSignal ? Promise.race([operation, new Promise((resolve, reject) => {
      onAbort = () => reject(signal.reason);
      signal.addEventListener('abort', onAbort, { once: true });
      if (signal.aborted) onAbort();
    })]).finally(() => signal.removeEventListener('abort', onAbort)) : operation);
    recordUsage(result, response);
    signal?.throwIfAborted();
    let reply;
    try { reply = promptBuilder.parseActorModelReply(response.text, { fallbackRoomId: roomId, actorView,
      ...(room.moderation === undefined ? {} : { moderationEnabled: true }) }); }
    catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      reply = { bubbles: plainText(response.text) ? [response.text] : [] };
    }
    if (declaredPublication) reply = guardSocialReply({ pack, state, actor, actorView, roomId, reply,
      store, isolation, result, record: entry => {
        if (store.recordModelDiagnostic) commit(store.recordModelDiagnostic(state, { actorId: actor.id, roomId,
          action: 'publicationGuard', status: 'observed', reason: entry.type, raw: entry }));
      } });
    for (const raw of reply.cleanupDiagnostics ?? []) {
      const diagnostic = { actorId: actor.id, roomId, action: 'replyCleanup', status: 'normalized', reason: raw.rule, raw };
      result.actionDiagnostics.push(diagnostic);
      result.diagnosticCounts.replyCleaned++;
      if (store.recordModelDiagnostic) commit(store.recordModelDiagnostic(state, diagnostic));
    }
    const initiativeAllowed = canInitiate && socialBudget.epoch === autonomousEpoch && !socialBudget.used;
    const groupIntent = plan.socialInitiative, proposed = reply.groupProposal;
    const validGroup = proposed != null && groupIntent?.type === 'coalition' && initiativeAllowed && store.ensureSocialGroup
      && plainText(proposed.text) && typeof proposed.name === 'string' && proposed.name.trim() && proposed.name.length <= 80
      && Array.isArray(proposed.memberIds) && proposed.memberIds.length === 3 && new Set(proposed.memberIds).size === 3
      && groupIntent.memberIds.every(id => proposed.memberIds.includes(id));
    if (proposed != null && !validGroup) {
      currentRejected.push(diagnoseAction(result, actor.id, roomId, 'groupProposal', proposed, 'rejected', 'not_planned_or_budget_or_members'));
    }
    const canDm = plan.allowDmPivot && initiativeAllowed && !validGroup && room.kind === 'group' && room.memberIds.includes(pack.player.id);
    const originalDmText = plainText(typeof reply.dmFollowup === 'string' ? reply.dmFollowup : reply.dmFollowup?.text);
    if (originalDmText && !canDm) {
      currentRejected.push(diagnoseAction(result, actor.id, roomId, 'dmFollowup', reply.dmFollowup, 'rejected', 'not_scheduled'));
    }
    const hasRecall = reply.recallAction || reply.recallLast === true || plainText(reply.recallCorrection);
    const requestedRecallId = reply.recallAction?.messageId;
    const recallRejected = Boolean(hasRecall && (!plan.allowRecall || requestedRecallId
      && !visibleMessages.some(message => message.id === requestedRecallId && message.senderId === actor.id && !message.recalled)));
    if (recallRejected) currentRejected.push(diagnoseAction(result, actor.id, roomId, 'recallLast',
      reply.recallAction ?? reply.recallCorrection ?? true, 'rejected', plan.allowRecall ? 'no_visible_own_message' : 'not_scheduled'));
    let rejectedPost = false;
    if (reply.momentPost != null) {
      const post = typeof reply.momentPost === 'string' ? { text: reply.momentPost } : reply.momentPost;
      const feed = Object.values(state.rooms).find(row => row.kind === 'feed' && (!row.memberIds.length || row.memberIds.includes(actor.id)));
      let reason = null;
      if (!feed || !plainText(post?.text) || !store.postMoment) reason = 'no_authorized_feed_or_text';
      else try {
        // 原store纯函数先核权限，不提交试运行结果；避免正文先声称无权发布的动态已发。
        store.postMoment(state, { roomId: feed.id, authorId: actor.id, text: post.text,
          visibility: post.visibility ?? { mode: 'friends', actorIds: room.memberIds.filter(id => !feed.memberIds.length || feed.memberIds.includes(id)) },
          audienceLimit: room.memberIds, timestamp });
      } catch (error) {
        if (!['SOCIAL_CHAT_STATE_INVALID', 'SOCIAL_CHAT_ACCESS_DENIED'].includes(error.code)) throw error;
        reason = error.message;
      }
      if (reason) {
        currentRejected.push(diagnoseAction(result, actor.id, roomId, 'momentPost', post, 'rejected', reason));
        rejectedPost = true;
      }
    }
    // 私聊续谈仍不能把先前未成立的小群说成已拉；新获准coalition不受旧失败永久限制。
    const constraints = [...currentRejected, ...actorView.rejectedActionFacts.filter(fact => !fact.laterCommitted
      && !(fact.action === 'coalition' && validGroup)
      && !(fact.action === 'direct_message' && canDm && originalDmText)
      && !(fact.action === 'recall' && plan.allowRecall && hasRecall && !recallRejected)
      && !(fact.action === 'moment_post' && reply.momentPost != null && !rejectedPost))
      .map(fact => fact.action === 'coalition' && groupIntent?.type === 'coalition'
        ? { ...fact, reason: 'previous_attempt_not_happened' } : fact)];
    const guardText = (text, field) => {
      const conflict = rejectedActionTextConflict(text, constraints, { pack, actorId: actor.id });
      if (!conflict) return text;
      diagnoseAction(result, actor.id, roomId, conflict.fact.action, { field, text }, 'rejected',
        'text_claims_rejected_action');
      return null; // 整条不提交，保留合格原文；不伪造反向台词。
    };
    reply = { ...reply, bubbles: (reply.bubbles ?? []).map((text, i) => guardText(text, `bubbles[${i}]`)).filter(Boolean) };
    const guardValue = (value, field) => typeof value === 'string' ? guardText(value, field)
      : value && typeof value.text === 'string' ? (guardText(value.text, `${field}.text`) === null ? null : value) : value;
    reply.dmFollowup = guardValue(reply.dmFollowup, 'dmFollowup');
    if (validGroup) reply.groupProposal = guardValue(reply.groupProposal, 'groupProposal');
    reply.momentPost = guardValue(reply.momentPost, 'momentPost');
    if (rejectedPost) reply.momentPost = null;
    reply.recallCorrection = guardValue(reply.recallCorrection, 'recallCorrection');
    reply.mood = guardValue(reply.mood, 'mood');
    if (reply.variableProposal && typeof reply.variableProposal === 'object' && !Array.isArray(reply.variableProposal))
      reply.variableProposal = Object.fromEntries(Object.entries(reply.variableProposal)
        .filter(([key, value]) => typeof value !== 'string' || guardText(value, `variableProposal.${key}`) !== null));
    if (reply.recallAction?.correction) reply.recallAction = { ...reply.recallAction,
      correction: guardText(reply.recallAction.correction, 'recallAction.correction') };
    for (const field of ['memoryNote', 'memoryNotes']) reply[field] = Array.isArray(reply[field])
      ? reply[field].map((row, i) => guardValue(row, `${field}[${i}]`)).filter(value => value != null) : guardValue(reply[field], field);
    // 不允许被拒文本从关系理由回到下一轮。
    if (reply.relationshipDelta) {
      const rows = Array.isArray(reply.relationshipDelta) ? reply.relationshipDelta : [reply.relationshipDelta];
      const safe = rows.filter((row, i) => !row || typeof row !== 'object'
        || guardText(row.note ?? row.reason, `relationshipDelta[${i}].reason`) !== null);
      reply.relationshipDelta = Array.isArray(reply.relationshipDelta) ? safe : safe[0] ?? null;
    }
    const visibleIds = new Set(visibleMessages.map(message => message.id));
    const replyToId = visibleIds.has(reply.replyToId) ? reply.replyToId : null;
    let lastMessage = null;
    let chatterRootId = null;
    for (const text of Array.isArray(reply.bubbles) ? reply.bubbles : []) {
      if (!plainText(text)) continue;
      const payload = { roomId, senderId: actor.id, text: text.trim(), replyToId,
        mentions: mentionsFor(text, roomId), timestamp };
      if (plan.chatterTopic && !chatterRootId) {
        lastMessage = commit(store.appendChatterTopicMessage(state, payload, plan.chatterTopic.id)).message;
        chatterRootId = lastMessage.id;
      } else if (plan.chatterTopic) lastMessage = commit(store.appendChatterReplyMessage(state, payload,
        { rootMessageId: chatterRootId, hop: 0 })).message;
      else if (plan.chatterReply && replyToId === plan.chatterReply.sourceMessageId)
        lastMessage = commit(store.appendChatterReplyMessage(state, payload, plan.chatterReply)).message;
      else lastMessage = append(payload);
      result.deliveredMessages.push(lastMessage);
    }
    const recallAction = reply.recallAction;
    const targetMessage = recallAction?.messageId
      ? visibleMessages.find(message => message.id === recallAction.messageId && message.senderId === actor.id && !message.recalled)
      : lastMessage ?? (recallAction ? visibleMessages.findLast(message => message.senderId === actor.id && !message.recalled) : null);
    const correction = plainText(recallAction?.correction) ?? plainText(reply.recallCorrection);
    if (recallAction || reply.recallLast === true || correction) {
      if (plan.allowRecall && !recallRejected) {
        if (!targetMessage) diagnoseAction(result, actor.id, roomId, 'recallLast', recallAction, 'rejected', 'no_visible_own_message');
        else {
          const recalled = commit(store.recallMessage(state, { messageId: targetMessage.id, actorId: actor.id, timestamp }));
          result.recalledMessageIds.push(targetMessage.id);
          const index = result.deliveredMessages.findIndex(message => message.id === targetMessage.id);
          if (index >= 0) result.deliveredMessages[index] = recalled.message ?? state.messages.find(message => message.id === targetMessage.id);
          if (correction) {
            lastMessage = append({ roomId, senderId: actor.id, text: correction, replyToId: targetMessage.id,
              mentions: mentionsFor(correction, roomId), timestamp });
            result.deliveredMessages.push(lastMessage);
          } else lastMessage = null;
        }
      }
    }
    const dmText = plainText(typeof reply.dmFollowup === 'string' ? reply.dmFollowup : reply.dmFollowup?.text);
    let groupMessage = null;
    if (reply.groupProposal != null) {
      const proposed = reply.groupProposal, intent = plan.socialInitiative;
      const source = lastMessage ?? visibleMessages.at(-1);
      if (validGroup && source) {
        const created = commit(store.ensureSocialGroup(state, { sourceRoomId: roomId, actorId: actor.id,
          playerId: pack.player.id, partnerId: intent.partnerId, name: proposed.name, sourceMessageId: source.id }));
        groupMessage = append({ roomId: created.room.id, senderId: actor.id, text: proposed.text, timestamp });
        result.groupMessages.push(groupMessage);
        socialBudget.used = true;
        result.socialInitiatives.push({ type: 'coalition', actorId: actor.id, roomId: created.room.id, sourceMessageId: source.id });
        if (store.recordSocialInitiative) commit(store.recordSocialInitiative(state, { roomId, actorId: actor.id, type: 'coalition' }));
      } else if (validGroup && !source) diagnoseAction(result, actor.id, roomId, 'groupProposal', proposed, 'rejected', 'missing_visible_source');
    }
    if (dmText) {
      if (canDm && !socialBudget.used) {
        const direct = commit(store.ensureDirectRoom(state, { playerId: pack.player.id,
          characterId: actor.id, characterName: actor.name }));
        const dmRoom = direct.room;
        if (!dmRoom || dmRoom.kind !== 'dm' || dmRoom.memberIds.length !== 2
          || !dmRoom.memberIds.includes(actor.id) || !dmRoom.memberIds.includes(pack.player.id))
          throw failure('SOCIAL_CHAT_ACCESS_DENIED', '私聊房间必须且只能包含玩家与发言人物');
        const message = append({ roomId: dmRoom.id, senderId: actor.id, text: dmText,
          mentions: mentionsFor(dmText, dmRoom.id), timestamp });
        result.dmMessages.push(message);
        socialBudget.used = true;
        result.socialInitiatives.push({ type: 'dm', actorId: actor.id, roomId: dmRoom.id, sourceMessageId: lastMessage?.id ?? visibleMessages.at(-1)?.id ?? null });
        if (store.recordSocialInitiative) commit(store.recordSocialInitiative(state, { roomId, actorId: actor.id, type: 'dm' }));
      }
    }
    if (reply.momentPost != null) {
      const post = typeof reply.momentPost === 'string' ? { text: reply.momentPost } : reply.momentPost;
      const feed = Object.values(state.rooms).find(row => row.kind === 'feed' && (!row.memberIds.length || row.memberIds.includes(actor.id)));
      if (feed && plainText(post?.text) && store.postMoment) {
        // 默认只给本轮房间的知情者；模型不得将小群事实默认公开广播。
        const proposed = post.visibility ?? { mode: 'friends', actorIds: room.memberIds.filter(id => !feed.memberIds.length || feed.memberIds.includes(id)) };
        try {
          const posted = store.postMoment(state, { roomId: feed.id, authorId: actor.id, text: post.text,
            visibility: proposed, audienceLimit: room.memberIds, timestamp });
          // 模型转场的受众不超过本次事实供给房间，玩家手动发帖则按明确选择。
          if (posted.audienceRestricted) result.actionWarnings.push({ actorId: actor.id,
            action: 'momentPost', reason: 'audience_limited_to_source_room' });
          commit(posted);
          (result.momentMessages ??= []).push(posted.message);
        } catch (error) {
          if (!['SOCIAL_CHAT_STATE_INVALID', 'SOCIAL_CHAT_ACCESS_DENIED'].includes(error.code)) throw error;
          diagnoseAction(result, actor.id, roomId, 'momentPost', post, 'rejected', error.message);
        }
      } else diagnoseAction(result, actor.id, roomId, 'momentPost', post, 'rejected', 'no_authorized_feed_or_text');
    }
    const delivered = result.dmMessages.filter(message => message.senderId === actor.id).at(-1)
      ?? result.deliveredMessages.filter(message => message.senderId === actor.id).at(-1);
    updateActor(actor.id, { ...(plainText(reply.mood) ? { mood: reply.mood.trim() } : {}),
      ...(delivered ? { lastSpokeSeq: delivered.seq, lastActiveRoomId: delivered.roomId, lurkingStreak: 0 }
        : { lurkingStreak: (state.characterStates?.[actor.id]?.lurkingStreak ?? 0) + 1 }) });
    const suppliedMemoryIds = [...new Set([...(actorView.accessibleMemories ?? []), ...(actorView.pinnedPlayerRules ?? []),
      ...(actorView.subjectContext?.memories ?? [])].map(row => row.id))];
    commitProposals(actor.id, roomId, reply, lastMessage ?? visibleMessages.at(-1), result, suppliedMemoryIds, groupMessage, visibleMessages);
    if (room.moderation !== undefined && reply.moderationActions != null) {
      const actions = Array.isArray(reply.moderationActions) ? reply.moderationActions : [reply.moderationActions];
      for (const action of actions) {
        try {
          const applied = applyModerationAction(state, { ...action, roomId, actorId: actor.id });
          commit(applied);
          (result.moderationReceipts ??= []).push(applied.receipt);
          diagnoseAction(result, actor.id, roomId, 'moderationActions', action, 'applied', applied.receipt.action);
        } catch (error) {
          if (error.code !== 'SOCIAL_CHAT_MODERATION_REJECTED') throw error;
          diagnoseAction(result, actor.id, roomId, 'moderationActions', action, 'rejected', error.reason);
        }
      }
    }
    memoryBridge?.syncState(state);
    return lastMessage;
  }

  async function executeTurn({ roomId, triggerMessage, maxResponders, allowAutonomousFollowup, timestamp, result,
    initiativeEpoch = autonomousEpoch }) {
    const socialBudget = { used: false, epoch: initiativeEpoch };
    if (scheduler.prepareTurnState) state = scheduler.prepareTurnState({ state, pack });
    const scheduleOptions = { ...options, maxResponders: maxResponders ?? options.maxResponders ?? 3,
      allowAutonomousFollowup, maxAutonomousHops };
    const schedule = scheduler.planRoomTurn({ state, pack, roomId, triggerMessage, options: scheduleOptions });
    result.schedule = schedule;
    for (const lurker of schedule.lurkers) {
      if (state.rooms[roomId].moderation !== undefined && !canMemberSpeak(state, roomId, lurker.actorId)) continue;
      if (!state.rooms[roomId].memberIds.includes(lurker.actorId) || !pack.characters.some(actor => actor.id === lurker.actorId))
        throw failure('SOCIAL_CHAT_ACCESS_DENIED', '潜水人物不属于房间');
      if (lurker.readOnly && triggerMessage?.seq) markRead(roomId, lurker.actorId, triggerMessage.seq);
      updateActor(lurker.actorId, { lurkingStreak: (state.characterStates?.[lurker.actorId]?.lurkingStreak ?? 0) + 1 });
    }
    let lastMessage = null;
    const seen = new Set();
    for (const plan of schedule.responders.slice(0, scheduleOptions.maxResponders)) {
      if (seen.has(plan.actorId) || plan.actorId === triggerMessage?.senderId) continue;
      seen.add(plan.actorId);
      lastMessage = await executeActor(plan, roomId, result, timestamp, null, socialBudget) ?? lastMessage;
    }
    const budget = allowAutonomousFollowup ? Math.min(maxAutonomousHops, schedule.autonomousBudget ?? maxAutonomousHops) : 0;
    for (let hopsUsed = 0; hopsUsed < budget && lastMessage; hopsUsed += 1) {
      const plan = scheduler.planAutonomousHop({ state, pack, roomId, lastMessage, hopsUsed, options: scheduleOptions });
      if (!plan || plan.actorId === lastMessage.senderId) break;
      lastMessage = await executeActor(plan, roomId, result, timestamp, null, socialBudget);
    }
    result.state = state;
    return result;
  }

  async function executeAutonomousBatch({ roomId, timestamp, budget, epoch = autonomousEpoch, idle = false, beforeActor }) {
        const room = roomFor(roomId);
        if (room.kind !== 'group') throw failure('SOCIAL_CHAT_INPUT', '自治仅用于群聊');
        state = prepareClock(timestamp);
        const batch = { state, steps: [], stopReason: 'step_budget', usageSummary: emptyUsage() };
        const cooldown = options.autonomousCooldownMs ?? 30000;
        if (!Number.isFinite(cooldown) || cooldown < 0) throw failure('SOCIAL_CHAT_INPUT', 'autonomousCooldownMs必须为非负数');
        if (epoch !== autonomousEpoch) { batch.stopReason = 'interrupted'; return batch; }
        if (!idle && room.lastAutonomousAt && Date.parse(state.clock.virtualTime) - Date.parse(room.lastAutonomousAt) < cooldown) {
          batch.stopReason = 'room_cooldown'; batch.state = state; return batch;
        }
        const controller = new AbortController(); autonomousController = controller;
        const socialBudget = { used: false, epoch };
        let lastMessage = null;
        const attemptedTopics = [];
        const attemptedReplySources = [];
        let topicStarted = false;
        try {
          for (let step = 0; step < budget; step++) {
            if (epoch !== autonomousEpoch || controller.signal.aborted) { batch.stopReason = 'interrupted'; break; }
            state = defaultScheduler.syncActiveHours({ state, pack });
            const plan = (scheduler.planAutonomousStep ?? defaultScheduler.planAutonomousStep)({ state, pack, roomId, lastMessage,
              options: pack.chatterTopics === undefined ? options : { ...options, activeCard: !!beforeActor, excludeChatterTopicIds: attemptedTopics,
                excludeChatterReplySourceIds: attemptedReplySources, allowChatterTopic: !topicStarted } });
            if (!plan) { batch.stopReason = 'no_active_responder'; break; }
            // 注入调度也不能越过活跃时段或房间成员边界。
            if (!canMemberSpeak(state, roomId, plan.actorId)
              || !['online', 'away', true].includes(state.characterStates[plan.actorId]?.online)) {
              batch.stopReason = 'no_active_responder'; break;
            }
            if (step === 0 && store.recordAutonomousBatch) commit(store.recordAutonomousBatch(state, { roomId, timestamp: state.clock.virtualTime }));
            beforeActor?.(plan);
            beginTurn();
            const result = resultFor(null); batch.steps.push(result);
            result.schedule = { roomId, responders: [plan], lurkers: [], autonomousBudget: 0 };
            if (plan.chatterTopic || plan.chatterReply) {
              if (plan.chatterTopic) attemptedTopics.push(plan.chatterTopic.id);
              if (plan.chatterReply) attemptedReplySources.push(plan.chatterReply.sourceMessageId);
              // 新谈资同样推进未发言者的潜水时长，不伪造种子消息或已读水位。
              result.schedule.lurkers = pack.characters.filter(actor => state.rooms[roomId].memberIds.includes(actor.id)
                && canMemberSpeak(state, roomId, actor.id)
                && actor.id !== plan.actorId).map(actor => ({ actorId: actor.id, mode: 'lurk', modelCalls: 0,
                readOnly: ['online', 'away', true].includes(state.characterStates[actor.id]?.online) }));
              for (const lurker of result.schedule.lurkers) updateActor(lurker.actorId,
                { lurkingStreak: (state.characterStates[lurker.actorId]?.lurkingStreak ?? 0) + 1 });
            }
            lastMessage = await executeActor(plan, roomId, result, timestamp, controller.signal, socialBudget);
            if (plan.chatterTopic && lastMessage) topicStarted = true;
            result.state = state;
            if (!lastMessage) {
              batch.stopReason = 'quiet';
              if (plan.chatterTopic || plan.chatterReply) continue;
              break;
            }
          }
        } catch (error) {
          if (!controller.signal.aborted) throw error;
          batch.stopReason = 'interrupted';
          const incomplete = batch.steps.at(-1)?.usageSummary;
          if (incomplete) for (const key of ['promptTokens', 'completionTokens', 'cachedTokens', 'totalTokens', 'latencyMs']) incomplete[key] = null;
        } finally { if (autonomousController === controller) autonomousController = null; }
        for (const step of batch.steps) for (const key of Object.keys(batch.usageSummary)) batch.usageSummary[key] =
          batch.usageSummary[key] === null || step.usageSummary[key] === null ? null : batch.usageSummary[key] + step.usageSummary[key];
        batch.usageIncomplete = Object.values(batch.usageSummary).some(value => value === null);
        batch.state = state;
        return batch;
  }

  async function executeIdleProgress(roomId, timestamp, epoch = autonomousEpoch) {
    const room = roomFor(roomId);
    if (room.kind !== 'group' || !pack.idleProgress) return null;
    const plan = planIdleProgress({ state, pack, roomId, timestamp });
    if (!plan) return projectIdleSummary(state, roomId, pack.player.id);
    const rounds = [];
    let status = 'completed', failed;
    for (const time of plan.timestamps) {
      if (epoch !== autonomousEpoch || options.signal?.aborted) { status = 'interrupted'; break; }
      const beforeSeq = state.nextMsgSeq;
      try {
        // 其他房间可能已推进全局时钟；不倒拨时钟。配额由已过空档槽决定，不以这次补算耗时重判冷却。
        const safeTime = idleTimestampAt(Math.max(Date.parse(time), Date.parse(state.clock.virtualTime)), plan.to);
        const batch = await executeAutonomousBatch({ roomId, timestamp: safeTime, budget: 1, epoch, idle: true });
        if (batch.stopReason === 'interrupted') status = 'interrupted';
      } catch (error) { failed = error; status = 'failed'; }
      const messages = state.messages.filter(message => message.roomId === roomId && message.seq >= beforeSeq
        && message.senderId !== pack.player.id && message.kind === 'text');
      if (messages.length) {
        const topic = state.eventLog.findLast(event => event.type === 'chatter_topic_consumed' && event.roomId === roomId
          && messages.some(message => message.id === event.payload.messageId));
        rounds.push({ messageIds: messages.map(message => message.id), ...(topic ? { topicId: topic.payload.topicId } : {}) });
      }
      if (failed || status === 'interrupted') break;
    }
    state = prepareClock(plan.to);
    commit(store.recordIdleProgress(state, { ...plan, rounds, status }));
    memoryBridge?.syncState(state);
    if (failed) throw failed;
    if (status === 'interrupted') throw options.signal?.reason ?? failure('SOCIAL_CHAT_INTERRUPTED', '空档推进已停止');
    return projectIdleSummary(state, roomId, pack.player.id);
  }

  return {
    ...(promptCacheSettings ? { clearPromptCacheDiagnostics: inspectPromptPrefix.clear } : {}),
    getState: () => state,
    runCardActivity({ active = false, timestamp, elapsedMs, excludeRoomId, requestId, roomIds }) {
      const epoch = autonomousEpoch;
      return enqueue(async () => {
        if (!active) return { state };
        if (!Number.isFinite(elapsedMs) || elapsedMs < 0) throw failure('SOCIAL_CHAT_INPUT', '卡页累计运行时间无效');
        if (roomIds !== undefined && (!Array.isArray(roomIds) || roomIds.some(id => !state.rooms[id]?.memberIds.includes(pack.player.id))))
          throw failure('SOCIAL_CHAT_ACCESS_DENIED', '活动会话不属于当前卡页');
        if (requestId && state.eventLog.some(e => e.type === 'card_room_evaluated' && e.payload.requestId === requestId)) return { state };
        for (const room of Object.values(state.rooms)) {
          if (epoch !== autonomousEpoch || options.signal?.aborted) throw options.signal?.reason ?? failure('SOCIAL_CHAT_INTERRUPTED', '整卡已暂停');
          if (roomIds && !roomIds.includes(room.id) || room.id === excludeRoomId || !room.memberIds.includes(pack.player.id) || !['group', 'dm'].includes(room.kind)
            || cardRoomBudget(state, room.id, elapsedMs) === 0) continue;
          let receiptSeq, error;
          const firstSeq = state.nextMsgSeq;
          const beforeActor = plan => {
            commit(recordCardEvaluation(state, { roomId: room.id, elapsedMs }));
            receiptSeq = state.eventLog.at(-1).seq;
            if (requestId) state.eventLog.at(-1).payload.requestId = requestId;
            if (plan?.cardSourceMessageId) state.eventLog.at(-1).payload.sourceMessageId = plan.cardSourceMessageId;
          };
          try {
            if (room.kind === 'group') {
              const batch = await executeAutonomousBatch({ roomId: room.id, timestamp, budget: 1, epoch, beforeActor });
              if (batch.stopReason === 'interrupted') throw failure('SOCIAL_CHAT_INTERRUPTED', '整卡已暂停');
            } else {
              const prepared = defaultScheduler.syncActiveHours({ state: prepareClock(timestamp), pack });
              const actor = pack.characters.find(a => room.memberIds.includes(a.id));
              if (!actor || !canMemberSpeak(prepared, room.id, actor.id)
                || !['online', 'away', true].includes(prepared.characterStates[actor.id]?.online)) continue;
              const history = state.messages.some(m => m.roomId === room.id && m.kind === 'text' && !m.recalled);
              const rng = defaultScheduler.createLocalScheduleRng({ state, roomId: room.id });
              if (!history && rng() >= (actor.habits?.dmTendency ?? 0)) continue;
              state = prepared; beforeActor(); beginTurn();
              const result = resultFor(null), controller = new AbortController(); autonomousController = controller;
              try { await executeActor({ actorId: actor.id, bubbleStyle: 'single', softMaxBubbles: 1, allowRecall: false,
                allowDmPivot: false, cardConversation: '本卡页面仍开着。按自己的立场和本私聊已知原话继续聊；玩家没有新增私聊输入，可以不说，不引用不属于自己的信息。' },
              room.id, result, timestamp, controller.signal, { used: true, epoch }); }
              finally { if (autonomousController === controller) autonomousController = null; }
            }
          } catch (failure) { error = failure; }
          if (receiptSeq !== undefined) {
            const messageIds = state.messages.filter(m => m.roomId === room.id && m.seq >= firstSeq && m.senderId !== pack.player.id).map(m => m.id);
            commit(recordCardEvaluation(state, { roomId: room.id, elapsedMs, seq: receiptSeq, messageIds,
              status: error ? 'failed' : messageIds.length ? 'completed' : 'quiet' }));
            memoryBridge?.syncState(state);
          }
          if (error) throw error;
        }
        return { state };
      });
    },
    returnToRoom({ roomId, timestamp }) {
      const epoch = autonomousEpoch;
      return enqueue(async () => {
        await executeIdleProgress(roomId, timestamp, epoch);
        return { state, idleSummary: projectIdleSummary(state, roomId, pack.player.id) };
      });
    },
    sendPlayerMessage({ roomId, text, replyToId = null, kind = 'text', widgetPayload = null, timestamp,
      maxResponders, allowAutonomousFollowup = true }) {
      stopAutonomousChatter();
      const initiativeEpoch = autonomousEpoch;
      return enqueue(async () => {
        roomFor(roomId);
        const idleSummary = pack.idleProgress && (maxResponders ?? options.maxResponders ?? 3) > 0
          ? await executeIdleProgress(roomId, timestamp, initiativeEpoch) : null;
        if (initiativeEpoch !== autonomousEpoch || options.signal?.aborted) {
          if (pack.idleProgress) throw options.signal?.reason ?? failure('SOCIAL_CHAT_INTERRUPTED', '空档推进已停止，玩家消息尚未发送');
        }
        const prepared = prepareClock(timestamp);
        const playerMessage = append({ roomId, senderId: pack.player.id, text, replyToId, kind, widgetPayload,
          mentions: mentionsFor(text, roomId), timestamp }, prepared);
        beginTurn();
        if (pack.idleProgress) playerMessage.idleTurnSeq = state.turnSeq;
        const result = resultFor(playerMessage);
        if (commitProposalsEnabled(pack)) {
          let receivedExtractionUsage = false;
          const applied = await commitPlayerProposals({ state, pack, sourceMessage: playerMessage, store,
            modelClient: { complete: request => {
              result.usageSummary.calls++;
              return commitProposalClient.complete(request);
            } }, signal: options.signal, onResponse: response => {
              receivedExtractionUsage = true;
              recordUsage(result, response);
            } });
          if (applied.receipt?.status === 'extraction_failed' && !receivedExtractionUsage)
            for (const key of ['promptTokens', 'completionTokens', 'cachedTokens', 'totalTokens', 'latencyMs']) result.usageSummary[key] = null;
          commit(applied);
          result.commitProposalReceipt = applied.receipt;
          memoryBridge?.syncState(state);
        }
        if (idleSummary) result.idleSummary = idleSummary;
        return executeTurn({ roomId, triggerMessage: playerMessage, maxResponders, allowAutonomousFollowup,
          timestamp, result, initiativeEpoch });
      });
    },
    stopAutonomousChatter,
    runAutonomousChatter({ roomId, timestamp, maxAutonomousSteps = options.maxAutonomousSteps ?? 2 }) {
      if (!Number.isSafeInteger(maxAutonomousSteps) || maxAutonomousSteps < 0) throw failure('SOCIAL_CHAT_INPUT', 'maxAutonomousSteps必须为非负整数');
      const epoch = autonomousEpoch;
      return enqueue(() => executeAutonomousBatch({ roomId, timestamp, budget: Math.min(2, maxAutonomousSteps), epoch }));
    },
    postMoment({ roomId, text, visibility, timestamp }) {
      return enqueue(() => {
        roomFor(roomId);
        const res = commit(store.postMoment(prepareClock(timestamp), { roomId, authorId: pack.player.id, text, visibility, timestamp }));
        memoryBridge?.syncState(state);
        return res;
      });
    },
    likeMoment({ messageId }) {
      return enqueue(() => commit(store.likeMoment(state, { messageId, actorId: pack.player.id })));
    },
    commentOnMoment({ messageId, text, timestamp }) {
      return enqueue(() => {
        const res = commit(store.addMomentComment(state, { messageId, authorId: pack.player.id, text, timestamp }));
        memoryBridge?.syncState(state);
        return res;
      });
    },
    triggerAutonomousTick({ roomId, timestamp }) {
      return enqueue(async () => {
        const room = roomFor(roomId);
        if (room.kind !== 'group') throw failure('SOCIAL_CHAT_INPUT', '静观群聊仅用于群聊房间');
        state = prepareClock(timestamp);
        beginTurn();
        return executeTurn({ roomId, triggerMessage: { roomId, senderId: pack.player.id, text: '', kind: 'autonomous_tick' },
          maxResponders: 1, allowAutonomousFollowup: true, timestamp, result: resultFor(null) });
      });
    },
    switchRoom(roomId) {
      roomFor(roomId);
      commit(store.switchActiveRoom(state, roomId, pack.player.id));
      deps.turnQueue?.checkpointAfterSwitch();
      return state;
    },
    ...(pack.rooms?.some(room => room.moderation !== undefined) ? Object.fromEntries(['mute', 'kick'].map(type => [type, input =>
      enqueue(() => {
        const applied = applyModerationAction(prepareClock(input.timestamp), { ...input, type });
        commit(applied);
        memoryBridge?.syncState(state);
        return applied;
      })])) : {}),
  };
}
