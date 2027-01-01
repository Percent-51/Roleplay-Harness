import { runtimeError } from '../adapter.mjs';
import { createAssistantStreamReader } from './assistant-stream.mjs';

const requireId = value => {
  if (typeof value !== 'string' || !value) throw runtimeError('DSHT_INPUT', '必须指定准确原生身份');
  return value;
};

/** Official controller owns admission, Agent/tool continuation, cancellation and logs. */
export function createOfficialSessionPort({ sessionController, workspaceController, sessions, agents, workspaceRoot, getMemoryHost, readAssistantStream = createAssistantStreamReader() }) {
  if (!sessionController || !workspaceController || !sessions || !agents || !workspaceRoot) {
    throw new TypeError('Explicit official session services and isolated workspaceRoot are required');
  }
  const signal = () => new AbortController().signal;
  // The pinned controller exposes follow/projections, not state(). Runtime
  // activity and pending work belong to the already-attached official Agent.
  // Reading the registry must not resolve/resume a cold Agent.
  const stateFor = sessionId => {
    const agent = agents.get(sessionId);
    return { running: agent?.status === 'running',
      queue: [...(agent?.inbox.nextTurn ?? [])], pendingInput: [...(agent?.inbox.nextStep ?? [])] };
  };
  return {
    async create() {
      const workspace = await workspaceController.create({ path: workspaceRoot });
      return sessionController.create({ workspaceId: workspace.workspace.workspaceId, agentPreset: 'tavern' });
    },
    async read({ sessionId }) {
      requireId(sessionId);
      // Passive official follow opening, including transient assistant chunks.
      // No activate, prompt, new Agent, or implicit generation on reads.
      const stream = sessionController.follow({ address: { kind: 'session', sessionId },
        maxMessages: Number.MAX_SAFE_INTEGER, assistantStream: true, activate: false }, signal());
      let opening;
      try { opening = (await stream.next()).value; }
      finally { await stream.return?.(); }
      if (opening?.type !== 'snapshot' || opening.header?.id !== sessionId || opening.hasMore === true) {
        throw runtimeError('DSHT_NATIVE_REPLY', '原生完整历史快照缺失或身份不同');
      }
      const state = stateFor(sessionId);
      return { opening, state, assistantPartial: await readAssistantStream(opening) };
    },
    async submit({ sessionId, requestId, text }) {
      requireId(sessionId); requireId(requestId);
      if (typeof text !== 'string' || !text.trim()) throw runtimeError('DSHT_INPUT', '请输入玩家行动');
      // DSH queue is the actual fixed-version contract (not legacy followup).
      // Its durable rpcId receipt supplies exact-once admission across reconnects.
      return sessionController.prompt({ sessionId, requestId, mode: 'queue',
        content: [{ type: 'text', text }] }, signal());
    },
    async activate({ sessionId }) {
      requireId(sessionId);
      const result = await sessionController.resolveAgent(sessionId);
      if (result.error) throw result.error;
      if (result.agent?.session?.id !== sessionId) throw runtimeError('DSHT_NATIVE_REPLY', '原生Agent激活身份不符');
      return { activated: true };
    },
    async continue({ sessionId, requestId }) {
      requireId(sessionId); requireId(requestId);
      // Empty input uses the official eligible-failure continuation gate.
      return sessionController.prompt({ sessionId, requestId, mode: 'queue', content: [] }, signal());
    },
    async cancel({ sessionId }) {
      requireId(sessionId);
      return sessionController.cancel({ sessionId });
    },
    async flush({ sessionId }) {
      requireId(sessionId);
      const state = stateFor(sessionId);
      if (state.running || state.queue?.length || state.pendingInput?.length) {
        throw runtimeError('DSHT_BUSY', '原生执行或待处理输入尚未结束，不能关闭');
      }
      const session = sessions.get(sessionId) || agents.get(sessionId)?.session;
      // An unloaded, passive session is already in official persistence. Do not
      // resume an Agent merely to flush it or manufacture an empty session.
      const memoryHost = getMemoryHost?.();
      const bound = memoryHost?.scope({ id: sessionId });
      if (bound && !session) throw runtimeError('DSHT_MEMORY_SESSION_UNLOADED', '已绑定记忆的原Session尚未加载，请保留界面沿原恢复入口加载后再保存');
      if (session) await sessions.flush(session);
      // sync's original per-Session queue waits prior work and this durable
      // commit. A single work must not drain failures of unrelated bindings.
      if (bound) await memoryHost.afterNativeSave(session);
      return { saved: true };
    },
  };
}
