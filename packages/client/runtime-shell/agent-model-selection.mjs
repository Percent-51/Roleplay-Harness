import { resolveModelSlot } from './model-slot-inheritance.mjs';

/** Read the saved selection at the gesture, not startup. Never prepares or applies global models. */
export function createAgentModelSelectionReader({ readDefault, getConfiguration = () => ({}) } = {}) {
  return async ({ kind }) => {
    if (typeof readDefault !== 'function') return undefined;
    const configuration = structuredClone(getConfiguration() ?? {});
    const result = await readDefault();
    if (result?.ok === false) throw result.error ?? Object.assign(new Error(result.message ?? '读取已保存主模型失败'), { code: result.code });
    const main = result?.value?.default?.selection ?? result?.value?.selection;
    const route = resolveModelSlot({ main, overrides: kind === 'workshop' ? configuration.overrides : {}, mainCapabilities: configuration.mainCapabilities }, 'workshop').route;
    if (!route) throw Object.assign(new Error('请先保存主模型或工坊槽位配置；原输入保留'), { code: 'AGENT_MODEL_SELECTION_MISSING' });
    return Object.freeze(route);
  };
}
