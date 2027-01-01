import { isDeepStrictEqual } from 'node:util';
import { OPENING_DRAFT_TOOL } from '../creator-opening-draft-tool.candidate.mjs';

export const NORMAL_AUTHOR_MODEL_SELECTION = 'dsh-normal-author-model-selection@1';
const fail = (code, message) => Object.assign(new Error(message), { code });
const text = value => typeof value === 'string' && value.trim().length > 0;
const freeze = value => {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
};

/** Child-local normal selection only. The trusted author owner reserves USER,
 * project and Session first; the native Agent owns prepareCall/tools/stream. */
export function createNormalAuthorModelSelection({ getServices, binding, assertRuntimeCurrent } = {}) {
  if (typeof getServices !== 'function' || typeof assertRuntimeCurrent !== 'function' ||
    binding?.ownerIdentity == null || binding?.runtimeGeneration == null || binding.runtimeVersion !== '0.2.1-rc.2')
    throw new TypeError('正常作者选模须绑定准确child owner/runtime与原服务读取');
  const fixedBinding = freeze(structuredClone(binding));
  let live = true;
  function runtimeCurrent() {
    if (!live || assertRuntimeCurrent(fixedBinding) !== true)
      throw fail('DSHT_NORMAL_AUTHOR_MODEL_STALE', '正常作者模型供应所属child owner/runtime已退休');
  }
  return Object.freeze({
    contract: NORMAL_AUTHOR_MODEL_SELECTION,
    async prepareReservation({ sessionId, assertCurrent, signal, maxTokens, toolName } = {}) {
      if (!text(sessionId) || typeof assertCurrent !== 'function' || typeof signal?.throwIfAborted !== 'function' ||
        maxTokens !== undefined && (!Number.isSafeInteger(maxTokens) || maxTokens <= 0) ||
        toolName !== undefined && toolName !== OPENING_DRAFT_TOOL)
        throw new TypeError('正常作者选模仅接可信reservation、原signal/budget及准确开场工具');
      const check = () => {
        signal.throwIfAborted();
        runtimeCurrent();
        if (assertCurrent() !== true) throw fail('DSHT_NORMAL_AUTHOR_MODEL_REVOKED', '本次原作者reservation已撤回');
        return true;
      };
      check();
      const { agentDefaultModel, llm } = getServices() ?? {};
      const missing = reason => Object.freeze({ contract: NORMAL_AUTHOR_MODEL_SELECTION, status: 'missing', reason,
        binding: fixedBinding, sessionId });
      if (typeof agentDefaultModel?.currentSelection !== 'function') return missing('normal-default-model');
      if (typeof llm?.resolveCallConfig !== 'function') return missing('normal-child-llm');
      const selected = agentDefaultModel.currentSelection();
      if (!text(selected?.provider) || !text(selected?.model)) return missing('normal-default-selection');
      const selection = freeze({ provider: selected.provider, model: selected.model,
        ...(selected.reasoningEffort === undefined ? {} : { reasoningEffort: selected.reasoningEffort }) });
      const resolved = await llm.resolveCallConfig({ ...selection, ...(maxTokens === undefined ? {} : { maxTokens }) }, signal);
      check();
      if (resolved.provider !== selection.provider || resolved.model !== selection.model)
        throw fail('DSHT_NORMAL_AUTHOR_MODEL_ROUTE', '原正常作者选择解析为不同provider/model');
      // rc.2 AgentOptions has only these four native fields. PreparedLlmCall is
      // not a CreateAgent option; do not pre-prepare and discard its one-shot stream.
      const agentOptions = freeze({ provider: resolved.provider, model: resolved.model,
        ...(resolved.reasoningEffort === undefined ? {} : { reasoningEffort: resolved.reasoningEffort }),
        ...(resolved.maxTokens === undefined ? {} : { maxTokens: resolved.maxTokens }) });
      if (maxTokens !== undefined && agentOptions.maxTokens !== maxTokens)
        throw fail('DSHT_NORMAL_AUTHOR_MODEL_BUDGET', '正常作者原预算解析发生变化');
      const result = { contract: NORMAL_AUTHOR_MODEL_SELECTION, status: 'ready', binding: fixedBinding, sessionId,
        selection, agentOptions, toolNames: Object.freeze(toolName === undefined ? [] : [toolName]),
        assertCurrent: check };
      return Object.freeze(result);
    },
    assertBinding(value) {
      runtimeCurrent();
      if (!isDeepStrictEqual(value, fixedBinding)) throw fail('DSHT_NORMAL_AUTHOR_MODEL_STALE', '作者选模结果不属于同child owner/runtime');
      return true;
    },
    dispose() { live = false; },
  });
}
