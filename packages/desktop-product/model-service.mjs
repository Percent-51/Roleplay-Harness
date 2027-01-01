import { createStreamingCooperativeBackend } from '../cooperative-rp-runtime/streaming-backend.mjs';

/** A borrowed current-product service, not a credential/connection factory. */
export function createDesktopModelService({ llm, agentDefaultModel }) {
  const selection = explicit => {
    const value = explicit?.provider && explicit?.model ? explicit : agentDefaultModel.currentSelection();
    return {
      provider: value.provider,
      model: value.model,
      ...(value.reasoningEffort === undefined ? {} : { reasoningEffort: value.reasoningEffort }),
    };
  };
  return {
    async prepareCall(explicit, controls = {}, signal) {
      const selected = selection(explicit);
      let reasoning;
      const prepared = await llm.prepareCall({ ...selected, ...controls,
        provider: selected.provider, model: selected.model }, signal, (resolvedControls, info) => {
        reasoning = info.reasoning;
        return resolvedControls;
      });
      return {
        metadata: { ...prepared.config, reasoning },
        stream: options => prepared.stream({ ...prepared.config, ...options,
          provider: prepared.config.provider, model: prepared.config.model }),
      };
    },
    async prepare(explicit) {
      const resolved = await llm.resolveCallConfig(selection(explicit));
      const fixed = {
        provider: resolved.provider,
        model: resolved.model,
        ...(resolved.reasoningEffort === undefined ? {} : { reasoningEffort: resolved.reasoningEffort }),
      };
      const info = await llm.resolveModelInfo(fixed.provider, fixed.model);
      return {
        metadata: { ...fixed, reasoning: info.reasoning },
        stream: options => llm.stream({ ...fixed, ...options, provider: fixed.provider, model: fixed.model }),
      };
    },
    async *stream(options) {
      const prepared = await this.prepare(options);
      yield* prepared.stream(options);
    },
    close() {},
  };
}

/** Each invoke uses the model selected at admission, including assistant-source ownership. */
export function createDesktopCooperativeModelBackend({ modelService, sdk, maxTokens = 16384, onCall }) {
  return {
    id: 'roleplay-harness-product-cooperative',
    async invoke(packet) {
      // Preserve an older injected service's original prepare contract.
      // Invalid reasoning still reaches the shared core's original mode error.
      const controls = { maxTokens,
        ...(packet.reasoning && ['low', 'medium', 'high'].includes(packet.reasoning.requested)
          ? { reasoningEffort: packet.reasoning.requested } : {}) };
      const connection = typeof modelService.prepareCall === 'function'
        ? await modelService.prepareCall(undefined, controls, packet.signal)
        : await modelService.prepare();
      const { provider, model } = connection.metadata;
      const messagesFor = rows => rows.map(row => {
        if (row.role === 'system') return sdk.createSystemMessage(row.content);
        const content = [{ type: 'text', text: row.content }];
        return row.role === 'assistant'
          ? sdk.createAssistantMessage({ content, source: { provider, model } })
          : { role: 'user', content };
      });
      const backend = createStreamingCooperativeBackend({
        id: 'roleplay-harness-product-cooperative', connection, reasoningConnection: connection,
        messagesFor, maxTokens, ...(onCall === undefined ? {} : { onCall }),
      });
      try { return await backend.invoke(packet); }
      finally { await backend.close(); }
    },
    close() {},
  };
}
