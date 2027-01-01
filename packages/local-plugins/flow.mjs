import { createLocalPluginMarket } from './market.mjs';

/** 生产流程持有市场，不绕过持久化启用和授权记录。 */
export async function createLocalPluginFlow({ enabled = process.env.RPH_PLUGINS === 'on', dataRoot, directory, logger,
  marketFactory = createLocalPluginMarket } = {}) {
  if (!enabled) return null;
  const log = logger ?? (record => console.error(JSON.stringify({ type: 'plugin-log', ...record })));
  let market;
  try { market = await marketFactory({ enabled: true, dataRoot, directory, logger: log }); }
  catch (error) {
    log({ stage: 'market', code: error.code ?? 'PLUGIN_MARKET_ERROR', message: error.message, level: 'error' });
    return null;
  }
  const values = new Map();
  let closed = false;
  const keyFor = scope => JSON.stringify([scope.workspaceId, scope.runtimeId, scope.workId, scope.sessionId, scope.branchId]);
  const call = async (method, args, unchanged) => {
    try { return await market[method](...args); }
    catch (error) {
      const issue = { stage: method, code: error.code ?? 'PLUGIN_FLOW_ERROR', message: error.message };
      log({ ...issue, level: 'error' });
      return { ...unchanged, errors: [issue] };
    }
  };
  return Object.freeze({
    async beforeGeneration(scope) {
      const key = keyFor(scope);
      const managed = typeof market.createVariableContext === 'function';
      if (!values.has(key)) values.set(key, managed ? market.createVariableContext() : {});
      const current = values.get(key);
      const supplied = await call('provideVariables', [current], { providers: {} });
      // A managed market has already committed (or revoked) its results in queue order.
      const variables = managed ? current : { ...current, ...supplied.providers };
      if (!managed) values.set(key, variables);
      const injected = await call('beforeGeneration', [{ scope, variables }], { fragments: [] });
      return { ...injected, variables: structuredClone(variables), errors: [...supplied.errors, ...injected.errors] };
    },
    async hasMessagePostprocessor() {
      // A failed probe must never follow call()'s unchanged-message fallback.
      const active = !closed ? await market.hasMessagePostprocessor?.() : undefined;
      if (closed || typeof active !== 'boolean')
        throw Object.assign(new Error('无法确认当前消息处理插件'), { code: 'PLUGIN_CAPABILITY_UNKNOWN' });
      return active;
    },
    messagePostprocessingIdle() {
      try {
        return !closed && typeof market.hasMessagePostprocessor === 'function' && market.messagePostprocessingIdle?.() === true;
      } catch { return false; }
    },
    async postprocessMessage(message) {
      return call('postprocessMessage', [message], { message, results: [] });
    },
    async composeImagePrompt(input, pluginId) {
      const fallback = { prompt: input?.text, negativePrompt: '', style: input?.style ?? '',
        notes: '提示词插件未生效，已直接使用本回合正文。', results: [] };
      return call('composeImagePrompt', [input, pluginId], fallback);
    },
    async emitEvent(name, event) {
      return call('emitEvent', [name, event], { results: [] });
    },
    readVariables(scope) { return structuredClone(values.get(keyFor(scope)) ?? {}); },
    async close() { closed = true; values.clear(); await market.close(); },
  });
}
