import { DEFAULT_RUNTIME_IDS, RUNTIME_LABELS, resolveRuntimeIds } from './runtime-registry.mjs';
import { nativeViewUrl } from './view-policy.mjs';
import { partitionResumeSessions } from './restored-play-sessions.mjs';
// 保留既有导出含义：省略宿主配置时仍只启用原两系统。
export const RUNTIME_IDS = DEFAULT_RUNTIME_IDS;
export { RUNTIME_LABELS };

const issue = (error, operation, runtimeId) => ({
  operation, runtimeId, code: error?.code ?? 'RUNTIME_REQUEST_FAILED',
  message: error?.publicMessage ?? '运行系统请求失败。请检查运行状态；原始错误已交宿主诊断。',
  retryable: error?.retryable === true,
  ...(operation === 'closeManager' && error?.managementReleased === true ? { managementReleased: true } : {}),
});
const invalid = message => Object.assign(new Error(message), { code: 'INVALID_RUNTIME_REPLY', publicMessage: message });
const keyOf = row => JSON.stringify([row.runtimeId, row.workId]);
export { keyOf as workKey };

/** UI 状态仅保存公开身份；原生作品/聊天数据和模型设置始终属于 adapter。 */
export function createRuntimeShellController({ service, storage = null, onDiagnostic = () => {}, runtimeIds, runtimeProfile }) {
  const enabledRuntimeIds = resolveRuntimeIds(runtimeIds, runtimeProfile);
  const listeners = new Set();
  let disposed = false;
  let epoch = 0;
  let catalogEpoch = 0;
  let managerRecoveryUrl = null;
  let state = {
    runtimeIds: enabledRuntimeIds,
    catalog: Object.fromEntries(enabledRuntimeIds.map(id => [id, { status: 'idle', works: [], unavailableWorks: [], runtime: null, error: null, stale: false }])),
    selected: null, sessions: [], unavailableSessions: [], sessionsStatus: 'idle', sessionsError: null,
    active: null, manager: null, operation: null, error: null, notice: null, last: null,
  };
  const publish = patch => {
    if (disposed) return;
    state = { ...state, ...patch };
    for (const listener of listeners) listener();
  };
  const diagnose = (error, operation, runtimeId) => {
    try { onDiagnostic({ error, operation, runtimeId }); } catch { /* 观察者不改变操作结果。 */ }
    return issue(error, operation, runtimeId);
  };
  const call = async (method, input) => {
    if (typeof service?.[method] !== 'function') throw Object.assign(new Error('运行系统尚未接入，请检查客户端宿主配置。'), { code: 'RUNTIME_UNAVAILABLE', publicMessage: '运行系统尚未接入，请检查客户端宿主配置。' });
    return service[method](input);
  };
  try {
    const text = storage?.getItem('multi-runtime:last@1');
    if (text) {
      const last = JSON.parse(text);
      if (enabledRuntimeIds.includes(last.runtimeId) && typeof last.workId === 'string' && typeof last.sessionId === 'string') state.last = last;
    }
  } catch (error) {
    state.notice = '无法读取上次打开记录；仍可从原生会话列表继续。';
    diagnose(error, 'readLast', null);
  }
  function remember(active) {
    if (active.intent === 'edit') return;
    const last = { runtimeId: active.runtimeId, workId: active.workId, sessionId: active.sessionId };
    publish({ last });
    try { storage?.setItem('multi-runtime:last@1', JSON.stringify(last)); }
    catch (error) {
      diagnose(error, 'writeLast', active.runtimeId);
      publish({ notice: '无法记录快捷续玩位置；原生会话仍由运行系统保存。' });
    }
  }
  async function refresh() {
    const revision = ++catalogEpoch;
    await Promise.all(enabledRuntimeIds.map(async runtimeId => {
      publish({ catalog: { ...state.catalog, [runtimeId]: { ...state.catalog[runtimeId], status: 'loading', error: null } } });
      const [statusResult, worksResult] = await Promise.allSettled([
        call('getStatus', { runtimeId }), call('listWorks', { runtimeId }),
      ]);
      if (disposed || revision !== catalogEpoch) return;
      // 目录可保留为上次读取，健康失败则不能继续显示上次的「已就绪」。
      let runtime = null;
      let error = null;
      if (statusResult.status === 'fulfilled') runtime = statusResult.value;
      else error = diagnose(statusResult.reason, 'getStatus', runtimeId);
      // 宿主仍持有管理预留时，保无 iframe 恢复态；明确恢复才重新读取并挂回原 URL。
      // false 或旧宿主缺字段都不能撤销已有 iframe / 恢复态。
      if (runtime?.managerActive === true && state.manager === null) {
        try { managerRecoveryUrl = nativeViewUrl(runtime.nativeHomeUrl, typeof location === 'undefined' ? null : location.origin); }
        catch { managerRecoveryUrl = null; }
        publish({ manager: { runtimeId, url: null, recoveryOnly: true } });
      }
      if (worksResult.status === 'rejected') {
        error = diagnose(worksResult.reason, 'listWorks', runtimeId);
        publish({ catalog: { ...state.catalog, [runtimeId]: { ...state.catalog[runtimeId], runtime, status: 'error', stale: true, error } } });
        return;
      }
      try {
        if (!Array.isArray(worksResult.value)) throw invalid('作品目录不是数组。');
        const rows = worksResult.value, counts = new Map(), works = [], unavailableWorks = [];
        for (const row of rows) if (typeof row?.workId === 'string' && row.workId) counts.set(row.workId, (counts.get(row.workId) ?? 0) + 1);
        rows.forEach((row, index) => {
          const workId = typeof row?.workId === 'string' && row.workId ? row.workId : null;
          const title = typeof row?.title === 'string' ? row.title : null;
          const [code, reason] = !workId ? ['INVALID_WORK_ID', '作品身份缺失或无效']
            : counts.get(workId) > 1 ? ['DUPLICATE_WORK_ID', '作品身份重复，无法确定要打开哪一部']
              : title === null ? ['INVALID_WORK_TITLE', '作品标题缺失或无效'] : [];
          if (!code) { works.push({ ...row, runtimeId }); return; }
          const failure = Object.assign(new Error(reason), { code, publicMessage: reason, retryable: true });
          unavailableWorks.push({ runtimeId, index, workId, title, error: diagnose(failure, 'listWorks', runtimeId) });
        });
        // 逐条问题使用既有目录错误区展示；不把正常作品标成 stale，也不静默吞掉坏记录。
        if (unavailableWorks.length) {
          const details = unavailableWorks.map(row => `第 ${row.index + 1} 条${row.title || row.workId ? `（${row.title || row.workId}）` : ''}：${row.error.message}`).join('；');
          error = { operation: 'listWorks', runtimeId, code: 'INVALID_WORK_ENTRIES', retryable: true,
            message: `已隔离 ${unavailableWorks.length} 条问题作品，其余作品可正常使用。${details}${error ? `；${error.message}` : ''}` };
        }
        publish({ catalog: { ...state.catalog, [runtimeId]: { status: 'ready', works, unavailableWorks, runtime, error, stale: false } } });
      } catch (failure) {
        publish({ catalog: { ...state.catalog, [runtimeId]: { ...state.catalog[runtimeId], runtime, status: 'error', stale: true, error: diagnose(failure, 'listWorks', runtimeId) } } });
      }
    }));
  }
  async function select(work) {
    if (state.operation || disposed) return false;
    const revision = ++epoch;
    publish({ selected: work, sessions: [], unavailableSessions: [], sessionsStatus: 'loading', sessionsError: null, error: null });
    try {
      const rows = await call('listSessions', { runtimeId: work.runtimeId, workId: work.workId });
      if (disposed || revision !== epoch) return false;
      const directory = partitionResumeSessions(rows, work);
      publish({ ...directory, sessionsStatus: 'ready' });
      return true;
    } catch (error) {
      if (revision === epoch) publish({ sessionsStatus: 'error', sessionsError: diagnose(error, 'listSessions', work.runtimeId) });
      return false;
    }
  }
  async function closeActive() {
    if (!state.active) return;
    const { runtimeId, workId, sessionId } = state.active;
    const reply = await call('close', { runtimeId, workId, sessionId });
    if (reply?.status !== 'closed') throw invalid('运行系统尚未确认关闭。');
    publish({ active: null });
  }
  async function open(intent, sessionId = null) {
    const work = state.selected;
    if (!work || state.operation || state.manager || disposed) return false;
    if (!['new', 'resume', 'edit'].includes(intent)) throw new TypeError('Unknown open intent');
    if (intent === 'resume' && !state.sessions.some(row => row.sessionId === sessionId)) return false;
    publish({ operation: { name: 'open', intent, runtimeId: work.runtimeId }, error: null, notice: null });
    try {
      await closeActive();
      const input = { runtimeId: work.runtimeId, workId: work.workId, intent, ...(intent === 'resume' ? { sessionId } : {}) };
      const reply = await call('open', input);
      if (reply?.runtimeId !== work.runtimeId || reply.workId !== work.workId || !['ready', 'mounting'].includes(reply.status)
        || (intent === 'resume' && reply.sessionId !== sessionId)
        || (intent !== 'edit' && (typeof reply.sessionId !== 'string' || !reply.sessionId))
        || typeof reply.view?.url !== 'string') throw invalid('运行系统打开回执与指定作品或会话不一致。');
      const active = { ...reply, sessionId: reply.sessionId ?? null, intent, title: work.title, frameLoaded: false, requiresConfirm: reply.status === 'mounting' };
      publish({ active });
      if (reply.status === 'ready') remember(active);
      return true;
    } catch (error) {
      publish({ error: diagnose(error, 'open', work.runtimeId) });
      return false;
    } finally { publish({ operation: null }); }
  }
  async function frameLoaded(active) {
    if (!state.active || state.active !== active || state.operation || disposed) return;
    if (active.status === 'ready') { publish({ active: { ...active, frameLoaded: true } }); return; }
    publish({ operation: { name: 'confirmOpen', runtimeId: active.runtimeId }, error: null });
    try {
      const reply = await call('confirmOpen', { runtimeId: active.runtimeId, workId: active.workId, sessionId: active.sessionId });
      if (reply?.status !== 'ready' || reply.runtimeId !== active.runtimeId || reply.workId !== active.workId || reply.sessionId !== active.sessionId) throw invalid('原生界面尚未确认定位到指定会话。');
      const confirmed = { ...active, status: 'ready', frameLoaded: true };
      publish({ active: confirmed });
      remember(confirmed);
    } catch (error) { publish({ error: diagnose(error, 'confirmOpen', active.runtimeId) }); }
    finally { publish({ operation: null }); }
  }
  async function close() {
    if (state.operation || !state.active || disposed) return false;
    const runtimeId = state.active.runtimeId;
    publish({ operation: { name: 'close', runtimeId }, error: null });
    let closed = false;
    try { await closeActive(); closed = true; }
    catch (error) { publish({ error: diagnose(error, 'close', runtimeId) }); return false; }
    finally { publish({ operation: null }); }
    // 新建会话只有原生保存后才进入列表；关闭成功后读取，才能立即继续同一局。
    if (closed && state.selected) await select(state.selected);
    return closed;
  }
  async function openManager(runtimeId) {
    if (state.operation || state.manager || disposed || !enabledRuntimeIds.includes(runtimeId)) return false;
    const runtime = state.catalog[runtimeId].runtime;
    const requiresExplicitOpen = runtime?.managerOpenRequired === true;
    if ((!requiresExplicitOpen && !runtime?.nativeHomeUrl) || runtime?.state !== 'ready') return false;
    publish({ operation: { name: 'openManager', runtimeId }, error: null });
    let openRequestIssued = false;
    try {
      let url = runtime.nativeHomeUrl;
      // 静态入口没有管理预留；非法地址必须在关闭当前作品前拒绝。
      if (!requiresExplicitOpen) url = nativeViewUrl(url, typeof location === 'undefined' ? null : location.origin);
      await closeActive();
      if (requiresExplicitOpen) {
        if (typeof service?.openManager !== 'function') throw Object.assign(new Error('运行系统尚未接入，请检查客户端宿主配置。'), { code: 'RUNTIME_UNAVAILABLE', publicMessage: '运行系统尚未接入，请检查客户端宿主配置。' });
        openRequestIssued = true;
        const reply = await call('openManager', { runtimeId });
        if (reply?.runtimeId !== runtimeId || reply.status !== 'mounting' || typeof reply.view?.url !== 'string') {
          throw invalid('运行系统管理打开回执与请求不一致。');
        }
        url = nativeViewUrl(reply.view.url, typeof location === 'undefined' ? null : location.origin);
      }
      publish({ manager: { runtimeId, url } });
      managerRecoveryUrl = null;
      return true;
    } catch (error) {
      const reported = diagnose(error, 'openManager', runtimeId);
      publish({
        ...(openRequestIssued ? { manager: { runtimeId, url: null, recoveryOnly: true, recoveryError: reported } } : {}),
        error: reported,
      });
      if (openRequestIssued) managerRecoveryUrl = null;
      return false;
    }
    finally { publish({ operation: null }); }
  }
  async function recoverManager() {
    const manager = state.manager;
    if (!manager?.recoveryOnly || state.operation || disposed) return false;
    const runtimeId = manager.runtimeId;
    publish({ operation: { name: 'recoverManager', runtimeId } });
    try {
      const runtime = await call('getStatus', { runtimeId });
      if (disposed || state.manager !== manager) return false;
      if (runtime?.runtimeId !== runtimeId || runtime.managerActive !== true || typeof runtime.nativeHomeUrl !== 'string') {
        throw invalid('尚未取得当前原生管理的有效地址；保留管理状态，请重新读取后恢复。');
      }
      const origin = typeof location === 'undefined' ? null : location.origin;
      let url;
      try { url = nativeViewUrl(runtime.nativeHomeUrl, origin); }
      catch (error) { throw Object.assign(error, { code: 'NATIVE_ORIGIN_REJECTED', publicMessage: error.message }); }
      if (managerRecoveryUrl !== null && url !== nativeViewUrl(managerRecoveryUrl, origin)) {
        throw invalid('原生管理地址或票据已改变；保留原管理状态，不能挂载另一管理页面。');
      }
      managerRecoveryUrl = url;
      publish({ manager: { ...manager, url, recoveryOnly: false }, error: null });
      return true;
    } catch (error) {
      publish({ error: diagnose(error, 'recoverManager', runtimeId) });
      return false;
    } finally { publish({ operation: null }); }
  }
  async function finishManager() {
    if (!state.manager || state.operation || disposed) return false;
    const runtimeId = state.manager.runtimeId;
    publish({ operation: { name: 'closeManager', runtimeId }, error: null });
    try {
      const reply = await call('closeManager', { runtimeId });
      if (reply?.status !== 'closed') throw invalid('原生管理界面尚未确认保存。');
      managerRecoveryUrl = null;
      publish({ manager: null, notice: '原生管理已结束，正在刷新作品库。' });
    } catch (error) {
      const reported = diagnose(error, 'closeManager', runtimeId);
      if (reported.managementReleased === true) {
        managerRecoveryUrl = null;
        publish({ manager: null, notice: '已退出未挂载的原生管理；未执行保存。', error: reported });
        await refresh(); // Read the retired manager token's replacement before another explicit open.
      } else publish({ error: reported });
      return false;
    }
    finally { publish({ operation: null }); }
    await refresh();
    if (state.selected) await select(state.selected);
    return true;
  }
  return {
    getSnapshot: () => state,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    refresh, select, open, close, frameLoaded, openManager, recoverManager, finishManager,
    frameFailed() { if (state.active) publish({ error: { runtimeId: state.active.runtimeId, operation: 'frameLoad', code: 'NATIVE_VIEW_LOAD_FAILED', message: '原生界面加载失败。请检查运行系统状态；关闭确认前会话仍保留。', retryable: true } }); },
    reloadNative() {
      if (!state.active || state.operation || disposed) return false;
      publish({ active: { ...state.active, status: state.active.requiresConfirm ? 'mounting' : 'ready', frameLoaded: false, reload: (state.active.reload ?? 0) + 1 }, error: null });
      return true;
    },
    clearError() { publish({ error: null }); },
    dispose() { disposed = true; ++epoch; ++catalogEpoch; listeners.clear(); },
  };
}
