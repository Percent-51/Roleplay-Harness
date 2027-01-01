import { randomUUID } from 'node:crypto';
import { Context } from '@deepseek-ai/cordis';
import { LlmAdapter, createUserMessage } from '@deepseek-ai/dsh-llm';
import { failure } from '../protocol.mjs';
import { unresolvedModelCall } from '../../dsh-harness/llm-retry.mjs';
import { installSerialAgentLoop } from './adapter.mjs';

const provider = 'rph-workshop';
// run_code belongs to DSH's PTC root. Namespace all host tools, including
// the workshop's own restricted script reader, without changing wire names.
const dispatchName = name => 'rph_' + name;
const invalid = () => failure('AGENT_RESPONSE_INVALID', '创作工具回执与本次请求不一致，请按原请求核对。');

// DSH owns steps and dispatch. The bound provider runs the host's prepared
// request, not a second copy of its prompt assembled from the DSH event log.
class WorkshopAdapter extends LlmAdapter {
  constructor(advance) {
    super();
    this.advance = advance;
    this.received = 0;
  }
  async resolveModel(provider, model) { return { id: model, name: model, provider }; }
  async *stream({ signal }) {
    try {
      signal.throwIfAborted();
      if (this.fault) throw this.fault;
      if (this.concludedReply !== undefined || this.step && this.received !== this.step.calls?.length) throw invalid();
      this.step = await this.advance();
      this.received = 0;
      const { text, calls } = this.step;
      let index = 0;
      if (text) {
        yield { type: 'block-start', index, blockType: 'text' };
        yield { type: 'text-delta', index, text };
        yield { type: 'block-end', index: index++, block: { type: 'text', text } };
      }
      for (const { id, function: fn } of calls ?? []) {
        yield { type: 'block-start', index, blockType: 'tool-call' };
        yield { type: 'block-end', index: index++, block: { type: 'tool-call', id, name: dispatchName(fn.name), arguments: fn.arguments } };
      }
      yield { type: 'finish', reason: { kind: calls ? 'tool-calls' : 'stop' } };
    } catch (error) {
      this.fault ??= error;
      throw error;
    }
  }
  matches({ callId, name }) {
    const call = this.step?.calls?.[this.received];
    return call && call.id === callId && dispatchName(call.function.name) === name;
  }
  async execute(execution) {
    try {
      execution.signal.throwIfAborted();
      if (this.fault) throw this.fault;
      if (!this.matches(execution)) throw invalid();
      if (this.step.rejectedBatch) return 'batch-rejected';
      // The host retained the admitted arguments and handler for this ID.
      await this.step.execute(execution.callId);
      // concludeTurn ends the turn, not the batch. Only the last admitted
      // handler can ask the host for a verified, already-accounted reply.
      if (this.step.conclude && this.received + 1 === this.step.calls.length) {
        execution.signal.throwIfAborted();
        if (this.fault) throw this.fault;
        const reply = this.step.conclude();
        if (reply !== undefined) {
          execution.concludeTurn();
          this.concludedReply = reply;
        }
      }
      // The host owns the wire receipt and may still spill or shorten it for
      // the next request. Do not retain a second unbounded book in Session.
      return 'receipt-ready';
    } catch (error) {
      // The native pipeline converts thrown errors to results. Keep the first
      // cause and stop before any later handler or provider can run.
      this.fault ??= error;
      throw error;
    }
  }
  complete(execution, result) {
    // Final results also include unknown tools that bypass post-execute. A
    // rejected batch already has a host receipt for every original call ID.
    if (!this.matches(execution) || result.isError && !this.step.rejectedBatch ||
        this.concludedReply !== undefined && !result.concludesTurn) this.fault ??= invalid();
    this.received++;
  }
}

export async function runWorkshopLoop({ tools, advance, prompt, signal }) {
  signal?.throwIfAborted();
  const ctx = new Context(), adapter = new WorkshopAdapter(advance);
  let handle, error;
  const cancel = () => handle?.agent.cancel({ kind: 'user' });
  try {
    await installSerialAgentLoop(ctx, provider);
    ctx.llm.registerAdapter([provider], adapter);
    for (const { name, description, parameters } of tools) {
      ctx.tools.register({ name: dispatchName(name), description, parameters: structuredClone(parameters),
        output: { schema: { type: 'string' }, render: (_input, text) => [{ type: 'text', text }] },
        execute: (_input, execution) => adapter.execute(execution) });
    }
    ctx.on('tools/result', (execution, result) => adapter.complete(execution, result));
    handle = await ctx.agents.create({ sessionId: 'workshop-' + randomUUID(), signal,
      agentOptions: { provider, model: 'bound-model' } });
    signal?.addEventListener('abort', cancel, { once: true });
    signal?.throwIfAborted();
    const { agent } = handle;
    agent.followup(createUserMessage({ content: [{ type: 'text', text: prompt }], source: { kind: 'rph-workshop-request' } }));
    await agent.whenIdle();
    if (unresolvedModelCall(adapter.fault)) throw adapter.fault;
    signal?.throwIfAborted();
    if (adapter.fault) throw adapter.fault;
    const end = agent.session.snapshotEvents().findLast(event => event.type === 'turn/end');
    if (end?.data.reason.kind !== 'completed') throw invalid();
    if (adapter.concludedReply !== undefined) {
      if (adapter.received !== adapter.step.calls.length) throw invalid();
    } else if (!adapter.step?.reply) throw invalid();
  } catch (cause) { error = cause; }
  finally {
    signal?.removeEventListener('abort', cancel);
    try { await handle?.dispose(); } catch (cause) { error ??= cause; }
    try { await ctx.fiber.dispose(); } catch (cause) { error ??= cause; }
  }
  if (error) throw error;
  return adapter.concludedReply ?? adapter.step.reply;
}
