import { COOPERATIVE_REASONING_RUNTIME_ID as runtimeId } from './cooperative-reasoning-transport.mjs';

export const REASONING_MODE_LABELS = Object.freeze({ fast: '轻快', standard: '标准', deep: '深度（手动）', auto: '自动', low: '低', medium: '中', high: '高' });
export const FAST_TIER_NOTICE='轻快档不支持人物信息隔离与防媚主；需要独立人物回应请选标准或深度。';
const modes = Object.keys(REASONING_MODE_LABELS);
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const id = value => typeof value === 'string' && value.length > 0;
const keyOf = value => JSON.stringify([value.runtimeId, value.workId, value.sessionId]);
const identity = value => ({ runtimeId: value.runtimeId, workId: value.workId, sessionId: value.sessionId });
const invalid = () => Object.assign(new Error('Living-World 实例配置回执无效。'), {
  code: 'INVALID_RUNTIME_REPLY', publicMessage: '配置回执与所选实例不一致，请重新读取。',
});
function snapshot(value, expected) {
  if (!object(value) || value.runtimeId !== runtimeId || !id(value.workId) || !id(value.sessionId)
    || (expected && keyOf(value) !== keyOf(expected)) || !Array.isArray(value.supportedModes) || !value.supportedModes.length
    || value.supportedModes.some(mode => !modes.includes(mode)) || new Set(value.supportedModes).size !== value.supportedModes.length
    || !object(value.config) || Object.keys(value.config).some(key => key !== 'reasoningMode')
    || (Object.hasOwn(value.config, 'reasoningMode') && !modes.includes(value.config.reasoningMode))
    || typeof value.busy !== 'boolean' || value.effective !== 'unknown') throw invalid();
  return { ...identity(value), supportedModes: [...value.supportedModes], config: { ...value.config }, busy: value.busy, effective: 'unknown' };
}

/** 设置状态独立于旧三端。对象只能来自host list；没有创建/open能力。 */
export function createCooperativeReasoningController({ service, onDiagnostic = () => {} } = {}) {
  if (['list', 'get', 'set'].some(name => typeof service?.[name] !== 'function')) throw new TypeError('reasoning list/get/set service required');
  let disposed = false;
  let state = { instances: [], selected: null, current: null, choice: '', operation: null, error: null, stale: false, notice: null };
  const listeners = new Set();
  const publish = patch => { if (!disposed) { state = { ...state, ...patch }; for (const listener of listeners) listener(); } };
  const report = (error, operation) => {
    try { onDiagnostic({ error, operation: `cooperativeReasoning.${operation}` }); } catch { /* observer cannot replace result */ }
    return { code: error?.code ?? 'RUNTIME_REQUEST_FAILED', message: error?.publicMessage ?? '推理配置请求失败，请重新读取。', operation };
  };
  async function run(operation, action) {
    if (disposed || state.operation) return false;
    publish({ operation, error: null, notice: null });
    try { return await action(); }
    catch (error) { if (!disposed) publish({ error: report(error, operation), stale: true }); return false; }
    finally { publish({ operation: null }); }
  }
  const accept = value => publish({ current: value, choice: value.config.reasoningMode ?? '', stale: false });
  return {
    getSnapshot: () => state,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    refresh() { return run('list', async () => {
      const values = await service.list({}); if (disposed) return false;
      if (!Array.isArray(values)) throw invalid();
      const instances = values.map(value => snapshot(value));
      if (new Set(instances.map(keyOf)).size !== instances.length) throw invalid();
      const selected = state.selected && instances.find(row => keyOf(row) === keyOf(state.selected));
      publish({ instances, selected: selected ? identity(selected) : null });
      if (selected) accept(selected);
      else publish({ current: null, choice: '', stale: false });
      return true;
    }); },
    select(key) { return run('get', async () => {
      const listed = state.instances.find(row => keyOf(row) === key);
      if (!listed) throw invalid();
      const selected = identity(listed);
      // 先清旧值，失败不能在新身份旁显示上一实例配置。
      publish({ selected, current: null, choice: '', stale: true });
      const value = snapshot(await service.get(selected), selected); if (disposed) return false;
      accept(value); return true;
    }); },
    read() { if (!state.selected) return false; const selected = state.selected;
      return run('get', async () => { const value = snapshot(await service.get(selected), selected);
        if (disposed) return false; accept(value); return true; }); },
    choose(mode) {
      if (disposed || state.operation || !state.current || !state.current.supportedModes.includes(mode)) return false;
      publish({ choice: mode, notice: null }); return true;
    },
    save() {
      const current = state.current, mode = state.choice;
      if (!current || state.stale || current.busy || !current.supportedModes.includes(mode)
        || current.config.reasoningMode === mode) return false;
      return run('set', async () => {
        const value = snapshot(await service.set({ ...identity(current), reasoningMode: mode }), current);
        if (disposed) return false;
        if (value.config.reasoningMode !== mode) throw invalid();
        accept(value); publish({ notice: '已保存，下一轮使用此模式。' }); return true;
      });
    },
    dispose() { disposed = true; listeners.clear(); },
  };
}
