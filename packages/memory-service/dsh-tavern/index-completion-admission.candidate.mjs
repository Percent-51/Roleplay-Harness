import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { appendMemoryPacket, memoryError, scopeKey } from '../index.mjs';
import { createRepairCoordinator } from '../repair.mjs';

export const PRODUCER = 'plugin:roleplay-harness-memory';
const text = message => (message?.content || []).filter(part => part.type === 'text').map(part => part.text).join('\n');

/** 只投影本服务的请求资料，保原生surface及其他消息/reasoning/replay对象。 */
export function projectCurrentMemoryRequest(request, packet) {
  const kept = request.messages.filter(message => message.source?.kind !== PRODUCER);
  if (!packet && kept.length === request.messages.length) return request;
  return { ...request, messages: packet ? [...kept, packet] : kept };
}

/** Reads native immutable events and current surface; never infers completed actions from prose. */
export function projectSavedSession(session, { audience, playerName, narratorName, chat }) {
  const events = session.snapshotEvents();
  const bySeq = new Map(events.map(event => [event.seq, event]));
  const turnAt = new Map(); let openTurn = null;
  for (const event of events) {
    if (event.type === 'turn/start') openTurn = event.data.turn;
    turnAt.set(event.seq, event.data?.turn ?? openTurn);
    if (event.type === 'turn/end') openTurn = null;
  }
  const completed = new Set(events.filter(e => e.type === 'turn/end' && e.data?.reason?.kind === 'completed').map(e => e.data.turn));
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
  const sources = [], completionIds = [];
  for (const node of nodes) {
    if (node.type !== 'assistant/message' || node.data?.interrupted) continue;
    const message = session.deriveEventMessage(node);
    if (message?.role !== 'assistant' || message.source?.kind !== 'model' || message.content.some(p => p.type === 'tool-call')) continue;
    const roots = lineage(node.seq);
    // Replacement/undo can copy a stop stream and close an edit turn; only model appends grant eligibility.
    const origin = roots.map(seq => bySeq.get(seq)).filter(e => e?.type === 'assistant/message' && (!e.surfaceOp || e.surfaceOp === 'append') && e.seq >= inherited && !e.data?.interrupted && completed.has(turnAt.get(e.seq)) && e.data?.message?.source?.kind === 'model'
      && !e.data.message.content.some(part => part.type === 'tool-call') && Array.isArray(e.data.stream)
      && e.data.stream.some(entry => (entry.type === 'chunk' ? entry.chunk : entry)?.type === 'finish' && (entry.type === 'chunk' ? entry.chunk : entry)?.reason?.kind === 'stop')).at(-1);
    if (!origin) continue;
    let savedReply;
    if (chat) {
      savedReply = chat.messages.find(row => row.role === 'assistant' && !row.greeting && !row.incomplete && roots.includes(row.nativeAnchor?.reply));
      if (!savedReply) continue;
      if (![savedReply.projectionText, savedReply.sourceText, savedReply.text].some(value => typeof value === 'string' && value === text(message))) {
        throw memoryError('MEMORY_NATIVE_SOURCE_CHANGED', '已保存Chat与当前原生正文尚不一致，须完成原生同步后再更新记忆');
      }
    }
    const turn = turnAt.get(origin.seq);
    const lastModel = events.filter(e => e.type === 'assistant/message' && (!e.surfaceOp || e.surfaceOp === 'append') && turnAt.get(e.seq) === turn && e.data?.message?.source?.kind === 'model' && Array.isArray(e.data.stream) && e.data.stream.length).at(-1);
    if (lastModel?.seq !== origin.seq) continue;
    const completionId = `native:${origin.seq}:${origin.data.message.id}`;
    const append = (event, projected, speaker, kind, rootSeq) => {
      projected.content.forEach((part, partIndex) => {
        if (part.type !== 'text' || typeof part.text !== 'string' || !part.text.trim()) return;
        sources.push({ sourceId: `event:${rootSeq}:part:${partIndex}`, text: part.text, speaker, kind, audience,
          order: event.seq * 1000 + partIndex, provenance: { format: 'dsh-session-v4', completionId, originSeq: rootSeq, currentSeq: event.seq, messageId: projected.id, partIndex, turn, source: structuredClone(projected.source) } });
      });
    };
    append(node, message, narratorName, 'narrative', origin.seq);
    completionIds.push(completionId);
    const originalInput = events.find(e => e.type === 'user/message' && turnAt.get(e.seq) === turn && e.data.source?.kind === 'user' && (!e.surfaceOp || e.surfaceOp === 'append'));
    if (originalInput) {
      const input = nodes.find(e => e.type === 'user/message' && lineage(e.seq).includes(originalInput.seq));
      if (input) {
        const projected = session.deriveEventMessage(input);
        if (chat) {
          const replyPosition = chat.messages.indexOf(savedReply);
          const savedInput = chat.messages[replyPosition - 1];
          if (!lineage(input.seq).includes(savedReply.nativeAnchor?.input) || savedInput?.role !== 'user') continue;
          if ((savedInput.source?.rpcId || originalInput.data.source?.rpcId)
            && savedInput.source?.rpcId !== originalInput.data.source?.rpcId) continue;
          const savedInputText = typeof savedInput.text === 'string' ? savedInput.text
            : savedInput.projectionText ?? savedInput.sourceText ?? savedInput.text ?? '';
          if (savedInputText !== text(projected)) {
            throw memoryError('MEMORY_NATIVE_SOURCE_CHANGED', '已保存Chat与当前原生输入尚不一致，须完成原生同步后再更新记忆');
          }
        }
        append(input, projected, playerName, 'original-utterance', originalInput.seq);
      }
    }
  }
  return { sources: [...new Map(sources.map(source => [source.sourceId, source])).values()], completionIds: [...new Set(completionIds)] };
}

export function createDshMemoryBinding({ enabled = false, audience, service, flush, readChat, admitFreshCompletion, bindings = [] } = {}) {
  if (!enabled) return { enabled: false, sync: async () => null, packet: async () => null, recover: async () => null, retire: async () => null, drain: async () => [], scope: () => null };
  if (audience !== 'public-narrative') throw memoryError('MEMORY_PERMISSION', 'dsh-tavern启用须显式public-narrative');
  if (typeof flush !== 'function') throw memoryError('MEMORY_NATIVE_SAVE', '需要官方sessions.flush');
  if (admitFreshCompletion !== undefined && typeof admitFreshCompletion !== 'function') {
    throw memoryError('MEMORY_BINDING', '首次记忆资格需要可信的原生授权见证回调');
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
  const matches = (current, previous, id) => {
    const now = current.filter(source => source.kind === 'narrative' && source.provenance.completionId === id);
    const before = previous.filter(source => source.kind === 'narrative' && source.provenance.completionId === id);
    return now.length > 0 && now.length === before.length && now.every(source => before.some(prior =>
      prior.sourceId === source.sourceId && prior.text === source.text && prior.speaker === source.speaker && prior.kind === source.kind));
  };
  const eligibility = (bound, current, pending) => {
    const ids = new Set(service.confirmedIds(bound)), recovered = new Set();
    for (const intent of pending) {
      if (Array.isArray(intent.retainedAssistantIds)) for (const id of ids) {
        if (!intent.retainedAssistantIds.includes(id)) { ids.delete(id); recovered.delete(id); }
      }
      const id = intent.completedAssistantId;
      if (id && matches(current.sources, intent.sources, id)) { ids.add(id); recovered.add(id); }
    }
    for (const id of ids) if (!current.completionIds.includes(id)) { ids.delete(id); recovered.delete(id); }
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
      const saved = await flush(session);
      if (!saved) throw memoryError('MEMORY_NATIVE_SAVE', '原生未提供持久化参与者');
      const chat = readChat ? await readChat(binding) : undefined;
      if (readChat && !identityMatches(chat, binding)) {
        await retireBinding(binding);
        throw memoryError('MEMORY_NATIVE_IDENTITY', '原生作品/存档/分支或游玩模式已改变，记忆范围已撤权');
      }
      const current = projectSavedSession(session, { ...binding, audience, chat });
      const history = service.repairHistory(binding.scope);
      const observed = new Set([...service.history(binding.scope).map(source => source.provenance.completionId),
        ...history.flatMap(intent => [intent.completedAssistantId, ...intent.sources.map(source => source.provenance.completionId)])]);
      const fresh = [];
      for (const completionId of current.completionIds.filter(id => !observed.has(id))) {
        const admitted = admitFreshCompletion ? await admitFreshCompletion(Object.freeze({
          scope: Object.freeze({ ...binding.scope }), sessionId: session.id, completionId,
        })) : true;
        if (typeof admitted !== 'boolean') throw memoryError('MEMORY_BINDING', '首次记忆资格回调必须明确返回 boolean');
        if (admitted) fresh.push(completionId);
      }
      const prior = eligibility(binding.scope, current, coordinator.pending(binding.scope));
      const allowed = new Set([...prior.ids, ...fresh]);
      const sources = current.sources.filter(source => allowed.has(source.provenance.completionId));
      // 先持久当前已核保存（包括删除），再处理旧故障；旧事件不反复授新资格。
      for (const completedAssistantId of fresh.length ? fresh : [null]) {
        service.stageRepair(binding.scope, sources, { completedAssistantId, retainedAssistantIds: current.completionIds });
      }
      const pending = coordinator.pending(binding.scope);
      if (!pending.length) return { added: 0, active: sources.length, unchanged: true };
      const eligible = eligibility(binding.scope, current, pending);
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
      await sync(session);
      if (!query.trim()) return null;
      const result = service.search(bound, { query, audience });
      const packet = appendMemoryPacket([], result)[0];
      return packet ? { id: randomUUID(), role: 'user', content: [{ type: 'text', text: packet.content }], source: { kind: PRODUCER } } : null;
    },
    retire(session) {
      const id = typeof session === 'string' ? session : session.id, binding = map.get(id);
      return binding ? run(id, () => retireBinding(binding)) : Promise.resolve(null);
    },
    async recover(session) {
      if (session) return sync(session);
      if (!readChat) return { checked: 0, deferred: map.size };
      let retired = 0;
      for (const [id, binding] of map) await run(id, async () => {
        const chat = await readChat(binding); // 读取异常保原Error，不推定删除。
        if (!identityMatches(chat, binding)) { await retireBinding(binding); retired++; }
      });
      return { checked: map.size, retired, deferred: map.size - retired };
    },
  };
}

export const queryText = messages => (messages || []).filter(message => message.source?.kind === 'user').map(text).join('\n');
