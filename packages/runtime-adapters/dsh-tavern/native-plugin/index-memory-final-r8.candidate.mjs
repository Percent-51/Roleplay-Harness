import { createViewBridge } from '../view-bridge.mjs';
import { installNativeMemoryHost } from './memory-host-final-writer-r2.candidate.mjs';
import { runtimeError } from '../adapter.mjs';

const send = (response, status, value) => {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(value));
};
async function body(request) {
  const chunks = []; let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 65536) throw runtimeError('DSHT_BODY_LIMIT', '接入控制请求超过64KiB');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

export const inject = ['webServer', 'connection', 'sessions', 'sessionController', 'workspaceController', 'agents'];

export function apply(ctx, config = {}, dependencies = {}) {
  if (config.memory?.enabled === true) return (dependencies.installMemory || installNativeMemoryHost)(ctx, config)
    .then(memoryHost => {
      ctx.provide('roleplayHarnessNativeMemoryHost', memoryHost);
      return applyBridge(ctx, config, memoryHost);
    });
  return applyBridge(ctx, config, null);
}
function applyBridge(ctx, config, memoryHost) {
  if (!config.workspaceRoot) throw new TypeError('Native bridge requires an explicit managed workspaceRoot');
  const bridge = createViewBridge({ timeoutMs: config.timeoutMs });
  const manager = createViewBridge({ timeoutMs: config.timeoutMs });
  let managerReserved = false;
  const sessions = ctx.get('sessions');
  const selected = input => input.ticket === manager.active?.ticket ? manager : bridge;
  function requireNoManager() {
    if (managerReserved || manager.active?.attached) throw runtimeError('DSHT_MANAGER_ACTIVE', '请先保存关闭或明确撤销原生管理，再打开作品');
  }
  async function flush(nativeSessionId, input, owner = bridge) {
    owner.authorizeDetach(input);
    // Retain the native Session while its authoritative JSONL writes drain.
    const session = sessions.get(nativeSessionId);
    if (!session && !memoryHost?.scope({ id: nativeSessionId })) throw runtimeError('DSHT_SESSION_UNLOADED', '指定原生会话尚未加载，不能确认保存');
    const running = () => ctx.get('agents').get(nativeSessionId)?.phase.kind === 'running';
    if (running()) await ctx.get('sessionController').cancel({ sessionId: nativeSessionId });
    const end = Date.now() + 20000;
    while (running() && Date.now() < end) await new Promise(resolve => setTimeout(resolve, 25));
    if (running()) throw runtimeError('DSHT_CANCEL_PENDING', '原生Agent尚未停止，请保留界面并重试关闭', true);
    owner.authorizeDetach(input);
    if (memoryHost?.scope({ id: nativeSessionId })) await memoryHost.saveSession(nativeSessionId);
    else await sessions.flush(session);
    // Same-Session saveSession already awaited its sync; unrelated failures stay in whole-host drain.
    return { saved: true };
  }
  const methods = {
    async prepareShutdown() {
      if (bridge.active) throw runtimeError('DSHT_VIEW_ACTIVE', '请先保存关闭原作品，再停止所属实例');
      requireNoManager();
      return memoryHost ? memoryHost.prepareShutdown() : { saved: true, pendingNativeSaves: 0 };
    },
    async createSession(input) {
      requireNoManager();
      if (input?.intent !== undefined && input.intent !== 'edit') throw runtimeError('DSHT_INPUT', '未知原生工作区用途');
      const path = input?.intent === 'edit' ? config.resourceWorkspaceRoot : config.workspaceRoot;
      if (!path) throw runtimeError('DSHT_WORKSPACE', '本实例原生资源工作区尚未配置');
      const workspace = await ctx.get('workspaceController').create({ path });
      const session = await ctx.get('sessionController').create({ workspaceId: workspace.workspace.workspaceId, agentPreset: 'tavern' });
      return session;
    },
    issue(input) { requireNoManager(); return bridge.issue(input.identity); },
    managerHome() {
      if (manager.active) return { ticket: manager.active.ticket };
      return manager.issue({ workId: null, sessionId: null, nativeSessionId: null, intent: 'manager' });
    },
    openManager() {
      if (bridge.active) throw runtimeError('DSHT_VIEW_ACTIVE', '请先保存关闭原生作品，再进入管理');
      requireNoManager();
      const issued = manager.issue({ workId: null, sessionId: null, nativeSessionId: null, intent: 'manager' });
      managerReserved = true;
      return issued;
    },
    managerStatus: () => ({ attached: Boolean(manager.active?.attached), reserved: managerReserved, ticket: manager.active?.ticket ?? null }),
    async closeManager(input) {
      const closed = manager.active?.attached ? await manager.close(input) : manager.revoke(input);
      managerReserved = false;
      return closed;
    },
    attach(input) {
      if (selected(input) === manager && bridge.active) throw runtimeError('DSHT_VIEW_ACTIVE', '请先保存关闭原生作品，再进入管理');
      return selected(input).attach(input);
    },
    poll: input => selected(input).poll(input),
    acknowledge: input => selected(input).acknowledge(input),
    authorizeDetach: input => selected(input).authorizeDetach(input),
    confirm: input => bridge.confirm(input),
    close: input => bridge.close(input),
    async flush(input) {
      if (selected(input) === manager) {
        manager.authorizeDetach(input);
        for (const session of sessions.list()) await flush(session.id, input, manager);
        if (memoryHost) await memoryHost.drain();
        return { saved: true };
      }
      const view = bridge.active;
      if (!view || view.ticket !== input.ticket || view.nativeSessionId !== input.nativeSessionId) throw runtimeError('DSHT_VIEW_IDENTITY', '保存目标与活动原生界面不匹配');
      return flush(input.nativeSessionId, input);
    },
  };
  ctx.effect(() => ctx.get('webServer').register({
    kind: 'exact', path: '/api/roleplay-harness-native',
    async handler(request, response) {
      const rejection = ctx.get('connection').requestRejection(request);
      if (rejection !== undefined) return send(response, rejection, { ok: false, error: { code: 'DSHT_AUTH', message: '请使用本次原生实例认证入口' } });
      if (request.method !== 'POST') return send(response, 405, { ok: false, error: { code: 'DSHT_METHOD', message: 'POST required' } });
      try {
        const input = await body(request);
        if (!Object.hasOwn(methods, input.method)) throw runtimeError('DSHT_METHOD', '未知原生接入控制方法');
        send(response, 200, { ok: true, value: await methods[input.method](input) });
      } catch (error) {
        send(response, 400, { ok: false, error: { code: error.code || 'DSHT_NATIVE_BRIDGE', message: error.message } });
      }
    },
  }));
}
