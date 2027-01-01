import { join } from 'node:path';
import { createFileModelDefault } from './rph-0.2-real-host-files.mjs';
import { hostError } from './batch1-02-host-support.mjs';

/** The existing host selection and transport own model access; metadata is never model authority. */
export function createSocialModelPort02({ dataRoot, model }) {
  const main = createFileModelDefault({ file: join(dataRoot, 'rph-0.2', 'main-model.json'),
    assertAccess: () => true, assertModelSelection: model.assertModelSelection });
  const known = value => Number.isFinite(value) ? value : null;
  return Object.freeze({
    async isConfigured() { const selection = await main.readMain(); return Boolean(selection && await model.assertModelSelection(selection)); },
    async complete({ messages, signal }) {
      signal?.throwIfAborted();
      const modelSelection = await main.readMain();
      if (!modelSelection || !await model.assertModelSelection(modelSelection))
        throw hostError('MODEL_NOT_CONFIGURED', '请保存Live-Chat可用的主模型');
      const result = await model.transport.run({ messages, signal, modelSelection, tools: {} });
      const usage = result.receipt?.usage ?? {};
      return { text: result.text, model: modelSelection.model, latencyMs: known(result.receipt?.elapsedMs),
        usage: { promptTokens: known(usage.inputTokens), completionTokens: known(usage.outputTokens),
          cachedTokens: known(usage.cachedTokens), totalTokens: known(usage.totalTokens) } };
    },
  });
}
