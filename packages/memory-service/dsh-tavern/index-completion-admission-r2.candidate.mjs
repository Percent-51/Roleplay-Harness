import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { appendMemoryPacket, memoryError, scopeKey } from '../index.mjs';
import { createRepairCoordinator } from '../repair.mjs';
import { appendLocalPassageMemoryPacket } from '../recall-local-passages.candidate.mjs';

export const PRODUCER = 'plugin:roleplay-harness-memory';
export function createDshMemoryPacket(result) {
  const packet = appendMemoryPacket([], result)[0];
  return packet ? { id: randomUUID(), role: 'user', content: [{ type: 'text', text: packet.content }], source: { kind: PRODUCER } } : null;
}
/** 只由显式历史增强 port 消费；旧 packet factory 保原 renderer。 */
export function createDshHistoryMemoryPacket(result) {
  const packet = appendLocalPassageMemoryPacket([], result)[0];
  return packet ? { id: randomUUID(), role: 'user', content: [{ type: 'text', text: packet.content }], source: { kind: PRODUCER } } : null;
}
const text = message => (message?.content || []).filter(part => part.type === 'text').map(part => part.text).join('\n');
const nativePlayerInputText = message => (Array.isArray(message?.content) ? message.content : [])
  .filter(part => part && part.type === 'text').map(part => String(part.text ?? '')).join('');

/** 只投影本服务的请求资料，保原生surface及其他消息/reasoning/replay对象。 */
export function projectCurrentMemoryRequest(request, packet) {
  const kept = request.messages.filter(message => message.source?.kind !== PRODUCER);
  if (!packet && kept.length === request.messages.length) return request;
  return { ...request, messages: packet ? [...kept, packet] : kept };
}

// The basic compactor writes summary → checkpoint → successful end synchronously.
// Only checkpoints reachable from the current surface witness retained native text.
function compactedNodes(nodes, bySeq) {
  const seen = new Set(nodes.map(node => node.seq));
  const archive = [], stack = [...nodes].reverse();
  while (stack.length) {
    const node = stack.pop(), op = node.surfaceOp;
    if (node.type !== 'user/message' || node.data?.source?.kind !== 'compact-checkpoint' || op?.op !== 'replace') continue;
    const refs = node.sourceEventSeqs ?? [];
    const start = bySeq.get(refs[0]), summary = bySeq.get(node.seq - 1), end = bySeq.get(node.seq + 1);
    if (start?.type !== 'compaction/start' || summary?.type !== 'compaction/summary' || end?.type !== 'compaction/end'
      || end.data.error || !start.data.compactionId || start.data.compactionId !== summary.data.compactionId
      || !isDeepStrictEqual(start.data, end.data) || start.seq >= summary.seq || refs[1] !== summary.seq) continue;
    const { shadowedRange, shadowedSeqs } = summary.data;
    if (!Array.isArray(shadowedSeqs) || !shadowedSeqs.length
      || shadowedRange?.start !== op.startSeq || shadowedRange?.end !== op.endSeq
      || shadowedSeqs[0] !== op.startSeq || shadowedSeqs.at(-1) !== op.endSeq
      || !isDeepStrictEqual(refs.slice(2), shadowedSeqs)
      || new Set(shadowedSeqs).size !== shadowedSeqs.length
      || shadowedSeqs.some(seq => seq >= start.seq || !bySeq.has(seq))) continue;
    for (const seq of shadowedSeqs) {
      if (seen.has(seq)) continue;
      seen.add(seq);
      const prior = bySeq.get(seq);
      archive.push(prior); stack.push(prior);
    }
  }
  return archive;
}

/** Reads native immutable events and current surface; never infers completed actions from prose. */
function projectNativeEvidence(session, { audience, playerName, narratorName, chat }) {
  const events = session.snapshotEvents();
  const bySeq = new Map(events.map(event => [event.seq, event]));
  const turnAt = new Map(), firstInput = new Map(), lastModel = new Map(), completed = new Set(); let openTurn = null;
  for (const event of events) {
    if (event.type === 'turn/start') openTurn = event.data.turn;
    const turn = event.data?.turn ?? openTurn;
    turnAt.set(event.seq, turn);
    if (!event.surfaceOp || event.surfaceOp === 'append') {
      if (event.type === 'user/message' && event.data.source?.kind === 'user' && !firstInput.has(turn)) firstInput.set(turn, event);
      if (event.type === 'assistant/message' && event.data?.message?.source?.kind === 'model'
        && Array.isArray(event.data.stream) && event.data.stream.length) lastModel.set(turn, event.seq);
    }
    if (event.type === 'turn/end') {
      if (event.data?.reason?.kind === 'completed') completed.add(event.data.turn);
      openTurn = null;
    }
  }
  const inherited = session.inheritedEventCount || 0;
  const lineage = seq => {
    const found = new Set();
    const identity = event => event?.type === 'assistant/message' ? event.data?.message
      : { id: event?.data?.id, role: event?.data?.role, content: event?.data?.content, source: event?.data?.source };
    const visit = value => {
      if (found.has(value)) return;
      found.add(value);
      const event = bySeq.get(value), refs = event?.sourceEventSeqs || [];
      // Native restore cites displaced nodes first, then the archived exact copy; displacement is not prose provenance.
      const copied = event?.surfaceOp?.op === 'replace' ? refs.filter(parent => {
        const prior = bySeq.get(parent);
        return prior?.type === event.type && isDeepStrictEqual(identity(event), identity(prior))
          && (event.type !== 'assistant/message' || isDeepStrictEqual(event.data?.stream, prior.data?.stream));
      }).at(-1) : undefined;
      for (const parent of copied === undefined ? refs : [copied]) visit(parent);
    };
    visit(seq); return [...found].sort((a, b) => a - b);
  };
  const nodes = session.surface.nodes.map(seq => bySeq.get(seq)).filter(Boolean);
  const archive = chat ? compactedNodes(nodes, bySeq) : [];
  const liveSeqs = new Set(nodes.map(node => node.seq));
  const evidence = [...nodes, ...archive];
  const inputIndex = list => {
    const index = new Map();
    for (const event of list) if (event.type === 'user/message' && event.data?.source?.kind !== 'compact-checkpoint') {
      const roots = lineage(event.seq);
      for (const seq of roots) if (!index.has(seq)) index.set(seq, { event, roots });
    }
    return index;
  };
  const liveInputs = inputIndex(nodes), archivedInputs = inputIndex(archive);
  const replyPositions = new Map();
  chat?.messages.forEach((row, index) => {
    const anchor = row.nativeAnchor?.reply;
    if (row.role === 'assistant' && !row.greeting && !row.incomplete && !replyPositions.has(anchor)) replyPositions.set(anchor, index);
  });
  const sources = [], liveIds = new Set(), compactedIds = new Set();
  for (const node of evidence) {
    if (node.type !== 'assistant/message' || node.data?.interrupted) continue;
    const message = session.deriveEventMessage(node);
    if (message?.role !== 'assistant' || message.source?.kind !== 'model' || message.content.some(p => p.type === 'tool-call')) continue;
    const roots = lineage(node.seq);
    // Replacement/undo can copy a stop stream and close an edit turn; only model appends grant eligibility.
    const origin = roots.map(seq => bySeq.get(seq)).filter(e => e?.type === 'assistant/message' && (!e.surfaceOp || e.surfaceOp === 'append') && e.seq >= inherited && !e.data?.interrupted && completed.has(turnAt.get(e.seq)) && e.data?.message?.source?.kind === 'model'
      && !e.data.message.content.some(part => part.type === 'tool-call') && Array.isArray(e.data.stream)
      && e.data.stream.some(entry => (entry.type === 'chunk' ? entry.chunk : entry)?.type === 'finish' && (entry.type === 'chunk' ? entry.chunk : entry)?.reason?.kind === 'stop')).at(-1);
    if (!origin) continue;
    const historical = !liveSeqs.has(node.seq);
    const completionId = `native:${origin.seq}:${origin.data.message.id}`;
    if (historical && (liveIds.has(completionId) || compactedIds.has(completionId))) continue;
    let replyPosition;
    if (chat) {
      replyPosition = roots.reduce((position, seq) => Math.min(position, replyPositions.get(seq) ?? Infinity), Infinity);
      const savedReply = chat.messages[replyPosition];
      if (!savedReply) continue;
      const savedReplyMatches = typeof savedReply.text === 'string' ? savedReply.text === text(message)
        : [savedReply.projectionText, savedReply.sourceText].some(value => typeof value === 'string' && value === text(message));
      if (!savedReplyMatches) {
        if (historical) continue;
        throw memoryError('MEMORY_NATIVE_SOURCE_CHANGED', '已保存Chat与当前原生正文尚不一致，须完成原生同步后再更新记忆');
      }
    }
    const turn = turnAt.get(origin.seq);
    if (lastModel.get(turn) !== origin.seq) continue;
    const originalInput = firstInput.get(turn);
    const input = originalInput && (liveInputs.get(originalInput.seq) ?? (historical ? archivedInputs.get(originalInput.seq) : undefined));
    let playerMessage = input && session.deriveEventMessage(input.event);
    if (chat && playerMessage) {
      const anchor = chat.messages[replyPosition].nativeAnchor, savedInput = chat.messages[replyPosition - 1];
      if (!input.roots.includes(anchor?.input) || savedInput?.role !== 'user'
        || (historical && anchor.turn !== turn)
        || ((savedInput.source?.rpcId || originalInput.data.source?.rpcId)
          && savedInput.source?.rpcId !== originalInput.data.source?.rpcId)) playerMessage = undefined;
      else {
        const savedInputText = typeof savedInput.text === 'string' ? savedInput.text
          : savedInput.projectionText ?? savedInput.sourceText ?? savedInput.text ?? '';
        if (savedInputText !== nativePlayerInputText(playerMessage)) {
          if (historical) continue;
          throw memoryError('MEMORY_NATIVE_SOURCE_CHANGED', '已保存Chat与当前原生输入尚不一致，须完成原生同步后再更新记忆');
        }
      }
    }
    // A shadowed completion cannot stand on its own: require the native Chat pair.
    if (historical && !playerMessage) continue;
    const append = (event, projected, speaker, kind, rootSeq) => {
      projected.content.forEach((part, partIndex) => {
        if (part.type !== 'text' || typeof part.text !== 'string' || !part.text.trim()) return;
        sources.push({ sourceId: `event:${rootSeq}:part:${partIndex}`, text: part.text, speaker, kind, audience,
          order: event.seq * 1000 + partIndex, provenance: { format: 'dsh-session-v4', completionId, originSeq: rootSeq, currentSeq: event.seq, messageId: projected.id, partIndex, turn, source: structuredClone(projected.source) } });
      });
    };
    append(node, message, narratorName, 'narrative', origin.seq);
    (historical ? compactedIds : liveIds).add(completionId);
    if (playerMessage) append(input.event, playerMessage, playerName, 'original-utterance', originalInput.seq);
  }
  return { sources: [...new Map(sources.map(source => [source.sourceId, source])).values()], liveIds, compactedIds };
}

export function projectSavedSession(session, options) {
  const { sources, liveIds, compactedIds } = projectNativeEvidence(session, options);
  return { sources, completionIds: [...liveIds, ...compactedIds] };
}

export function createDshMemoryBinding({ enabled = false, audience, service, flush, readChat, admitFreshCompletion, preparePacket, requiresPersistence, bindings = [], historyMode = false } = {}) {
  if (!enabled) return { enabled: false, sync: async () => null, packet: async () => null, recover: async () => null, retire: async () => null, drain: async () => [], scope: () => null };
  if (typeof historyMode !== 'boolean') throw memoryError('MEMORY_BINDING', 'historyMode 须由可信构造阶段明确选择');
  if (audience !== 'public-narrative') throw memoryError('MEMORY_PERMISSION', 'dsh-tavern启用须显式public-narrative');
  if (typeof flush !== 'function') throw memoryError('MEMORY_NATIVE_SAVE', '需要官方sessions.flush');
  if (admitFreshCompletion !== undefined && typeof admitFreshCompletion !== 'function') {
    throw memoryError('MEMORY_BINDING', '首次记忆资格需要可信的原生授权见证回调');
  }
  if (preparePacket !== undefined && typeof preparePacket !== 'function') {
    throw memoryError('MEMORY_BINDING', '受控记忆包需要可信的准备回调');
  }
  if (requiresPersistence !== undefined && (typeof requiresPersistence !== 'function' || !admitFreshCompletion)) {
    throw memoryError('MEMORY_BINDING', '范围持久义务分流须同时绑定可信的范围判定和首次记忆资格回调');
  }
  const map = new Map();
  for (const binding of bindings) {
    scopeKey(binding.scope);
    if (binding.scope.runtimeId !== 'dsh-tavern' || !binding.playerName || !binding.narratorName) throw memoryError('MEMORY_BINDING', '须绑定准确dsh-tavern范围和发言人');
    if (map.has(binding.scope.sessionId)) throw memoryError('MEMORY_BINDING', '同一session重复绑定');
    map.set(binding.scope.sessionId, binding);
  }
  const coordinator = createRepairCoordinator({ service });
  const queues = new Map();
  const scope = session => map.get(session.id)?.scope || null;
  const run = (id, work) => {
    const result = (queues.get(id) || Promise.resolve()).catch(() => {}).then(work);
    queues.set(id, result); return result;
  };
  // In the binding queue, under the host's outer scope/consent queue when live.
  async function hasPersistenceDuty(binding) {
    const required = await requiresPersistence(Object.freeze({ ...binding.scope }));
    if (typeof required !== 'boolean') throw memoryError('MEMORY_BINDING', '范围持久义务回调必须明确返回 boolean');
    return required;
  }
  const matches = (current, previous, id) => {
    const now = current.filter(source => source.kind === 'narrative' && source.provenance.completionId === id);
    const before = previous.filter(source => source.kind === 'narrative' && source.provenance.completionId === id);
    return now.length > 0 && now.length === before.length && now.every(source => before.some(prior =>
      prior.sourceId === source.sourceId && prior.text === source.text && prior.speaker === source.speaker && prior.kind === source.kind));
  };
  const sourceGroups = rows => {
    const groups = new Map();
    for (const row of rows) {
      const id = row.provenance.completionId;
      if (!groups.has(id)) groups.set(id, new Map());
      groups.get(id).set(row.sourceId, row);
    }
    return groups;
  };
  const sameGroup = (now, previous) => now?.size > 0 && now.size === previous?.size && [...now].every(([id, row]) => {
    const prior = previous.get(id);
    return prior && ['text', 'speaker', 'kind', 'audience', 'order'].every(key => row[key] === prior[key])
      && isDeepStrictEqual(row.provenance, prior.provenance);
  });
  const eligibility = (bound, current, pending, stored) => {
    const ids = new Set(service.confirmedIds(bound)), recovered = new Set();
    const compacted = sourceGroups(current.sources.filter(row => current.compactedIds.has(row.provenance.completionId)));
    if (compacted.size) {
      const active = sourceGroups(stored.filter(row => row.active));
      for (const id of ids) if (current.compactedIds.has(id) && !sameGroup(compacted.get(id), active.get(id))) ids.delete(id);
    }
    for (const intent of pending) {
      if (Array.isArray(intent.retainedAssistantIds)) for (const id of ids) {
        if (!intent.retainedAssistantIds.includes(id)) { ids.delete(id); recovered.delete(id); }
      }
      const id = intent.completedAssistantId;
      if (id && (current.compactedIds.has(id) ? sameGroup(compacted.get(id), sourceGroups(intent.sources).get(id))
        : matches(current.sources, intent.sources, id))) { ids.add(id); recovered.add(id); }
    }
    for (const id of ids) if (!current.liveIds.has(id) && !current.compactedIds.has(id)) { ids.delete(id); recovered.delete(id); }
    return { ids: [...ids], recovered: [...recovered] };
  };
  async function retireBinding(binding) {
    const staged = service.stageRepair(binding.scope, [], { retainedAssistantIds: [] });
    try { return service.retireScope(binding.scope); }
    catch (error) {
      if (staged.repairId) {
        try { service.recordRepairFailure(binding.scope, staged.repairId, error); }
        catch (diagnostic) { error.repairDiagnosticError = diagnostic; }
      }
      throw error;
    }
  }
  const identityMatches = (chat, binding) => chat && chat.sessionId === binding.scope.sessionId
    && chat.cardPath === binding.scope.workId && chat.timeline?.branchId === binding.scope.branchId
    && ['story', 'script'].includes(chat.mode);
  async function sync(session) {
    const binding = map.get(session.id); if (!binding) return null;
    const work = async () => {
      if (requiresPersistence !== undefined && !await hasPersistenceDuty(binding)) return null;
      const saved = await flush(session);
      if (!saved) throw memoryError('MEMORY_NATIVE_SAVE', '原生未提供持久化参与者');
      const chat = readChat ? await readChat(binding) : undefined;
      if (readChat && !identityMatches(chat, binding)) {
        await retireBinding(binding);
        throw memoryError('MEMORY_NATIVE_IDENTITY', '原生作品/存档/分支或游玩模式已改变，记忆范围已撤权');
      }
      const current = projectNativeEvidence(session, { ...binding, audience, chat });
      const history = service.repairHistory(binding.scope), stored = service.history(binding.scope);
      // 历史发布可能早于原 idle 首次准入；仅新模式区分已有来源与真实资格。
      const confirmed = historyMode ? new Set(service.confirmedIds(binding.scope)) : null;
      const observed = new Set([...stored.filter(source => !historyMode || confirmed.has(source.provenance.completionId)).map(source => source.provenance.completionId),
        ...history.flatMap(intent => [intent.completedAssistantId, ...intent.sources.map(source => source.provenance.completionId)])]);
      const fresh = [];
      for (const completionId of current.liveIds) {
        if (observed.has(completionId)) continue;
        const admitted = admitFreshCompletion ? await admitFreshCompletion(Object.freeze({
          scope: Object.freeze({ ...binding.scope }), sessionId: session.id, completionId,
        })) : true;
        if (typeof admitted !== 'boolean') throw memoryError('MEMORY_BINDING', '首次记忆资格回调必须明确返回 boolean');
        if (admitted) fresh.push(completionId);
      }
      const prior = eligibility(binding.scope, current, coordinator.pending(binding.scope), stored);
      const allowed = new Set([...prior.ids, ...fresh]);
      const sources = current.sources.filter(source => allowed.has(source.provenance.completionId));
      const retained = [...current.liveIds, ...prior.ids.filter(id => current.compactedIds.has(id))];
      // 先持久当前已核保存（包括删除），再处理旧故障；旧事件不反复授新资格。
      for (const completedAssistantId of fresh.length ? fresh : [null]) {
        service.stageRepair(binding.scope, sources, { completedAssistantId, retainedAssistantIds: retained });
      }
      const pending = coordinator.pending(binding.scope);
      if (!pending.length) return { added: 0, active: sources.length, unchanged: true };
      const eligible = eligibility(binding.scope, current, pending, stored);
      try {
        return await coordinator.resolve(binding.scope, current.sources.filter(source => eligible.ids.includes(source.provenance.completionId)), {
          repairIds: pending.map(row => row.repairId), completedAssistantIds: eligible.recovered, retainedAssistantIds: eligible.ids,
        });
      } catch (error) {
        try { service.recordRepairFailure(binding.scope, pending.at(-1).repairId, error); }
        catch (diagnostic) { error.repairDiagnosticError = diagnostic; }
        throw error;
      }
    };
    return run(session.id, work);
  }
  return { enabled: true, scope, sync,
    drain: () => Promise.allSettled([...queues.values()]),
    async packet(session, query) {
      const bound = scope(session); if (!bound) return null;
      const synced = await sync(session);
      if (requiresPersistence !== undefined && synced === null) return null;
      if (!query.trim()) return null;
      const result = service.search(bound, { query, audience });
      if (preparePacket !== undefined) return historyMode ? preparePacket(bound, result, query) : preparePacket(bound, result);
      return historyMode ? createDshHistoryMemoryPacket(result) : createDshMemoryPacket(result);
    },
    retire(session) {
      const id = typeof session === 'string' ? session : session.id, binding = map.get(id);
      return binding ? run(id, async () => {
        if (requiresPersistence !== undefined && !await hasPersistenceDuty(binding)) return null;
        return retireBinding(binding);
      }) : Promise.resolve(null);
    },
    async recover(session) {
      if (session) return sync(session);
      if (!readChat) return { checked: 0, deferred: map.size };
      let checked = 0, retired = 0;
      for (const [id, binding] of map) await run(id, async () => {
        if (requiresPersistence !== undefined && !await hasPersistenceDuty(binding)) return;
        const chat = await readChat(binding); // 读取异常保原Error，不推定删除。
        checked++;
        if (!identityMatches(chat, binding)) { await retireBinding(binding); retired++; }
      });
      return { checked, retired, deferred: checked - retired };
    },
  };
}

export const queryText = messages => (messages || []).filter(message => message.source?.kind === 'user').map(text).join('\n');
