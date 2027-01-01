import { fields, hostError } from './batch1-02-host-support.mjs';

export function createCapabilityProbe(transport, checkModel) {
  return async function probeCapability(input) {
    fields(input, ['providerId', 'model', 'capability', 'confirmed']);
    const { providerId, model, capability, confirmed } = input;
    if (confirmed !== true) throw hostError('MODEL_PROBE_CONFIRMATION_REQUIRED', '请先确认本次模型调用可能计费');
    if (![providerId, model].every(value => typeof value === 'string' && value.trim()) || !['chat', 'stream', 'tools'].includes(capability))
      throw hostError('RPH_02_INPUT', '请选择目录中的模型与单项能力');
    const modelSelection = { provider: providerId, model };
    await checkModel(modelSelection);
    const start = performance.now(), signal = AbortSignal.timeout(20000);
    const result = code => ({ providerId, model, capability, ok: !code, latencyMs: Math.round(performance.now() - start), ...(code && { code }) });
    const tool = capability === 'tools';
    const request = { modelSelection, signal, maxTokens: tool ? 48 : 16, llmRetry: { maxRetries: 0 },
      messages: [{ role: 'user', content: tool ? 'Call ping once with no arguments.' : 'Reply only OK.' }],
      ...(tool && { tools: [{ type: 'function', function: { name: 'ping', description: 'Connectivity check only',
        parameters: { type: 'object', properties: {}, additionalProperties: false } } }], toolChoice: { type: 'function', function: { name: 'ping' } } }) };
    try {
      if (capability === 'chat') {
        const reply = await transport.run(request);
        return result(reply?.text?.trim() && reply.finishReason === 'stop' ? undefined : 'MODEL_PROBE_INCONCLUSIVE');
      }
      if (!transport.stream) return result('MODEL_PROBE_UNAVAILABLE');
      let text = false, finish;
      const calls = [];
      for await (const event of transport.stream(request)) {
        if (event.type === 'text-delta' && event.text?.trim()) text = true;
        if (event.type === 'tool-call') calls.push(event.toolCall.function);
        if (event.type === 'finish') finish = event.reason.kind;
      }
      const ok = tool ? finish === 'tool_calls' && calls.length === 1 && calls[0].name === 'ping'
        && JSON.stringify(JSON.parse(calls[0].arguments)) === '{}' : text && finish === 'stop';
      return result(ok ? undefined : 'MODEL_PROBE_INCONCLUSIVE');
    } catch { return result(signal.aborted ? 'MODEL_PROBE_TIMEOUT' : 'MODEL_PROBE_FAILED'); }
  };
}
