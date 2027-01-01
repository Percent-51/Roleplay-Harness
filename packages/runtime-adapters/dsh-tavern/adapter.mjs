const nonempty = value => typeof value === 'string' && value.length > 0;
export const runtimeError = (code, message, retryable = false) => Object.assign(new Error(message), { code, retryable });

/** Native is an injectable dependency boundary; it never fabricates a model reply. */
export function createDshTavernAdapterCore({ service, native } = {}) {
  if (!service || !native) throw new TypeError('Explicit managed service and native driver are required');
  let active = null, operating = false, managerReserved = false;
  async function exclusive(operation) {
    if (operating) throw runtimeError('DSHT_BUSY', 'dsh-tavern正在处理前一操作');
    operating = true;
    try { return await operation(); } finally { operating = false; }
  }
  async function ensureReady() {
    if ((await service.getStatus()).state !== 'ready') throw runtimeError('DSHT_UNAVAILABLE', 'dsh-tavern原生实例尚未就绪', true);
  }
  async function works() {
    await ensureReady();
    const rows = await native.listWorks();
    if (!Array.isArray(rows)) throw runtimeError('DSHT_NATIVE_REPLY', '原生作品目录回执无效');
    const ids = new Set();
    for (const row of rows) {
      if (!nonempty(row.workId) || typeof row.title !== 'string' || ids.has(row.workId)) throw runtimeError('DSHT_NATIVE_REPLY', '原生作品身份无效或重复');
      ids.add(row.workId);
    }
    return rows;
  }
  async function work(workId) {
    if (!nonempty(workId)) throw runtimeError('DSHT_INPUT', '必须指定作品身份');
    const found = (await works()).find(row => row.workId === workId);
    if (!found) throw runtimeError('DSHT_WORK_NOT_FOUND', '指定dsh-tavern作品不存在');
    return found;
  }
  async function sessions(workId) {
    await work(workId);
    const rows = await native.listSessions({ workId });
    if (!Array.isArray(rows)) throw runtimeError('DSHT_NATIVE_REPLY', '原生会话目录回执无效');
    const ids = new Set();
    for (const row of rows) {
      if (!nonempty(row.sessionId) || row.workId !== workId || typeof row.title !== 'string' || ids.has(row.sessionId)) throw runtimeError('DSHT_NATIVE_REPLY', '原生会话身份无效或重复');
      ids.add(row.sessionId);
    }
    return rows;
  }
  const receipt = () => ({ runtimeId: 'dsh-tavern', workId: active.workId, sessionId: active.sessionId,
    view: { url: active.url }, status: active.status });
  return {
    runtimeId: 'dsh-tavern',
    start: () => exclusive(() => service.start()),
    stop: () => exclusive(async () => {
      if (active) throw runtimeError('DSHT_VIEW_ACTIVE', '请先保存并关闭原生界面，再停止所属实例');
      if (managerReserved) throw runtimeError('DSHT_MANAGER_ACTIVE', '请先保存关闭或明确撤销原生管理，再停止所属实例');
      if ((await service.getStatus()).state === 'stopped') return;
      if (native.managerActive && await native.managerActive()) throw runtimeError('DSHT_MANAGER_ACTIVE', '请先完成原生管理，再停止所属实例');
      await service.stop();
    }),
    async getStatus() {
      const status = await service.getStatus();
      const observedManager = managerReserved ? true
        : status.state === 'ready' && native.managerActive ? await native.managerActive() : undefined;
      return { runtimeId: 'dsh-tavern', label: 'DSH Tavern', ...status,
        ...(managerReserved || observedManager === true ? { managerActive: true }
          : observedManager === false ? { managerActive: false } : {}),
        ...(native.openManager ? { managerOpenRequired: true } : {}),
        ...(status.state === 'ready' && native.getHomeUrl ? { nativeHomeUrl: await native.getHomeUrl() } : {}) };
    },
    listWorks: works,
    listSessions: ({ workId }) => sessions(workId),
    openManager: () => exclusive(async () => {
      await ensureReady();
      if (active) throw runtimeError('DSHT_VIEW_ACTIVE', '当前原生作品尚未保存关闭');
      if (managerReserved) throw runtimeError('DSHT_MANAGER_ACTIVE', '请先完成或明确撤销当前原生管理');
      if (!native.openManager) throw runtimeError('DSHT_MANAGER_UNAVAILABLE', '原生管理打开尚未接入');
      managerReserved = true;
      try {
        const view = await native.openManager();
        if (view?.status !== 'mounting' || !nonempty(view.url)) throw runtimeError('DSHT_NATIVE_REPLY', '原生管理打开回执无效');
        return { runtimeId: 'dsh-tavern', status: 'mounting', view: { url: view.url } };
      } catch (error) {
        if (['DSHT_VIEW_ACTIVE', 'DSHT_MANAGER_ACTIVE'].includes(error.code)) managerReserved = false;
        throw error;
      }
    }),
    closeManager: () => exclusive(async () => {
      await ensureReady();
      if (active) throw runtimeError('DSHT_VIEW_ACTIVE', '当前原生作品尚未保存关闭');
      if (!native.closeManager) throw runtimeError('DSHT_MANAGER_UNAVAILABLE', '原生管理尚未接入');
      const closed = await native.closeManager();
      if (closed?.status !== 'closed') throw runtimeError('DSHT_NATIVE_REPLY', '原生管理保存脱离未完成');
      managerReserved = false;
      return closed;
    }),
    open(input) {
      return exclusive(async () => {
        const { workId, intent, sessionId } = input || {};
        if (!['new', 'resume', 'edit'].includes(intent) || (intent === 'resume' ? !nonempty(sessionId) : Object.hasOwn(input, 'sessionId'))) {
          throw runtimeError('DSHT_INPUT', '必须明确新开、继续或编辑；只有继续携带会话身份');
        }
        if (managerReserved) throw runtimeError('DSHT_MANAGER_ACTIVE', '请先保存关闭或明确撤销原生管理');
        await work(workId);
        if (active) {
          if (!(intent === 'resume' && active.workId === workId && active.sessionId === sessionId)) {
            throw runtimeError('DSHT_VIEW_BUSY', '请先保存并关闭当前dsh-tavern界面');
          }
          const view = await native.reattach({ workId, sessionId });
          if (view.sessionId !== sessionId) throw runtimeError('DSHT_NATIVE_REPLY', '重附着会话身份不匹配');
          active = { workId, sessionId, ...view };
          return receipt();
        }
        if (intent === 'resume' && !(await sessions(workId)).some(row => row.sessionId === sessionId)) {
          throw runtimeError('DSHT_SESSION_NOT_FOUND', '指定会话不属于该作品或已不存在');
        }
        const view = await native.open({ workId, intent, ...(intent === 'resume' ? { sessionId } : {}) });
        // Keep a returned native session available for explicit recovery even if its receipt is invalid.
        active = { workId, sessionId: view.sessionId ?? null, ...view };
        if ((intent !== 'edit' && !nonempty(active.sessionId)) || (intent === 'resume' && active.sessionId !== sessionId)
          || (intent === 'edit' && active.sessionId !== null) || !['mounting', 'ready'].includes(active.status) || !nonempty(active.url)) {
          throw runtimeError('DSHT_NATIVE_REPLY', '原生打开回执无效或身份不匹配');
        }
        return receipt();
      });
    },
    confirmOpen(input) {
      return exclusive(async () => {
        await ensureReady();
        if (!active || active.workId !== input?.workId || active.sessionId !== input?.sessionId) throw runtimeError('DSHT_VIEW_IDENTITY', '确认目标与活动原生界面不同');
        const confirmed = await native.confirmOpen(input);
        if (confirmed.workId !== active.workId || confirmed.sessionId !== active.sessionId || confirmed.status !== 'ready') throw runtimeError('DSHT_NATIVE_REPLY', '原生定位未确认相同作品及会话');
        active.status = 'ready';
        return receipt();
      });
    },
    close(input) {
      return exclusive(async () => {
        await ensureReady();
        if (!active || active.workId !== input?.workId || active.sessionId !== input?.sessionId) throw runtimeError('DSHT_VIEW_IDENTITY', '关闭目标与活动原生界面不同');
        const closed = await native.close(input);
        if (closed?.status !== 'closed') throw runtimeError('DSHT_NATIVE_REPLY', '原生保存和脱离未完成');
        active = null;
        return { status: 'closed' };
      });
    },
  };
}
