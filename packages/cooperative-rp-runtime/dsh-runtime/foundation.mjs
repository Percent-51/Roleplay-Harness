import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
export const DSH_VERSION = '0.2.3-alpha.3';

export function dshRuntimeEnabled(value = 'off') {
  if (value !== 'on' && value !== 'off') throw new TypeError('dshRuntime must be on or off');
  return value === 'on';
}

/** 原提交 owner 是 Storage 的数据形式；不改变它的媒体与保存格式。 */
export function createLivingWorldFoundation({ store, instanceId, sessionRoot }) {
  const { Context } = require('@deepseek-ai/cordis');
  const { default: Storage } = require('@deepseek-ai/dsh-storage');
  const storageContext = new Context();
  const storage = new Storage(storageContext);
  const unmount = storage.mount('livingWorld', store);
  const sessions = [];

  async function modelCall({ callId, agentId, messages, sources, tools, invoke, dispatchTool, signal }) {
    const { default: LlmRuntime, LlmAdapter, createUserMessage } = require('@deepseek-ai/dsh-llm');
    const { default: SessionStore } = require('@deepseek-ai/dsh-session');
    const { default: SessionProjection } = require('@deepseek-ai/dsh-session-projection');
    const { default: SystemPrompt } = require('@deepseek-ai/dsh-system-prompt');
    const { default: ToolRuntime } = require('@deepseek-ai/dsh-tools');
    const NativeToolRegistry = require('@deepseek-ai/dsh-tool-registry-native');
    const { default: AgentRegistry } = require('@deepseek-ai/dsh-agent');
    const { default: AgentLoop } = require('@deepseek-ai/dsh-agent-loop');
    const ctx = new Context();
    const sessionId = `lw-${instanceId}-${callId}-${randomUUID()}`;
    const toolNames = new Map(tools.map((tool, index) => [tool.id, `lw_tool_${index}`]));
    const toolIds = new Map([...toolNames].map(([id, name]) => [name, id]));
    const records = new Map();
    let failure, finalText, agent, handle;
    const cancel = () => agent.cancel({ kind: 'user' });

    // 模型收到的仍是原 packet；只把 dsh 事件派生的工具历史翻回原消息合同。
    class LivingWorldAdapter extends LlmAdapter {
      async resolveModel(provider, model) { return { provider, id: model, name: model }; }
      async *stream(options) {
        if (failure) throw failure;
        const conversation = structuredClone(messages), provenance = [...sources];
        for (const message of options.messages) {
          if (message.role === 'assistant') {
            const calls = message.content.filter(block => block.type === 'tool-call');
            if (calls.length) {
              conversation.push({ role: 'assistant', content: JSON.stringify({ toolRequests: calls.map(block => ({
                toolId: toolIds.get(block.name), args: JSON.parse(block.arguments),
              })) }) });
              provenance.push('model');
            }
          } else if (message.role === 'tool') {
            const record = records.get(message.source.callId);
            if (!record) throw new Error(`dsh tool result has no Living-World receipt: ${message.source.callId}`);
            conversation.push({ role: 'tool', content: JSON.stringify(record.result ?? null),
              meta: { toolCallId: record.toolCallId, toolId: record.toolId } });
            provenance.push('tool');
          }
        }
        let output;
        try { output = await invoke(conversation, provenance); }
        catch (error) { failure = error; throw error; }
        if (!output.toolRequests?.length) {
          finalText = output.text;
          yield { type: 'block-start', index: 0, blockType: 'text' };
          yield { type: 'text-delta', index: 0, text: output.text };
          yield { type: 'block-end', index: 0, block: { type: 'text', text: output.text } };
          yield { type: 'finish', reason: { kind: 'stop' } };
          return;
        }
        for (const [index, request] of output.toolRequests.entries()) {
          const name = toolNames.get(request.toolId);
          if (!name) {
            // 原 registry 负责准确的未声明/未授权错误，而不是改成 dsh 的通用 UNKNOWN_TOOL。
            try { await dispatchTool(request.toolId, request.args ?? {}, options.signal); }
            catch (error) { failure = error; throw error; }
            throw new Error(`Living-World tool was not registered with dsh: ${request.toolId}`);
          }
          const id = `lw-tcall-${randomUUID()}`, argumentsJson = JSON.stringify(request.args ?? {});
          yield { type: 'block-start', index, blockType: 'tool-call' };
          yield { type: 'tool-call-delta', index, id, name, argumentsDelta: argumentsJson };
          yield { type: 'block-end', index, block: { type: 'tool-call', id, name, arguments: argumentsJson } };
        }
        yield { type: 'finish', reason: { kind: 'tool-calls' } };
      }
    }

    try {
      await ctx.plugin(LlmRuntime);
      await ctx.plugin(SessionStore);
      await ctx.plugin(SessionProjection);
      await ctx.plugin(SystemPrompt);
      await ctx.plugin(ToolRuntime);
      await ctx.plugin(NativeToolRegistry);
      await ctx.plugin(AgentRegistry);
      if (sessionRoot) {
        await ctx.plugin(require('@deepseek-ai/dsh-session-persistence-jsonl'), {
          root: sessionRoot, compression: 'none',
        });
      }
      await ctx.plugin(AgentLoop, { maxParallelToolCalls: 1 });
      ctx.llm.registerAdapter(['living-world'], new LivingWorldAdapter());
      // 原岗位 definition、材料与工具列表在原 packet 中，不额外注入 dsh 编程人格。
      ctx.on('system-prompt/assemble', async () => ({ sections: [], contexts: [], tools: [], variables: {} }));
      for (const tool of tools) {
        ctx.tools.register({ name: toolNames.get(tool.id), description: tool.description,
          parameters: { type: 'object', additionalProperties: true },
          output: { schema: {}, render: (_args, record) => [{ type: 'text', text: JSON.stringify(record.result ?? null) }] },
          async execute(args, execution) {
            try {
              const record = await dispatchTool(tool.id, args, execution.signal);
              execution.signal.throwIfAborted();
              records.set(execution.callId, record);
              return record;
            } catch (error) { failure = error; throw error; }
          },
        });
      }
      handle = await ctx.agents.create({ sessionId, signal, agentOptions: { provider: 'living-world', model: 'original-backend' } });
      agent = handle.agent;
      signal?.addEventListener('abort', cancel, { once: true });
      signal?.throwIfAborted();
      ctx.on('agent/error', ({ agent: subject, error }) => { if (subject === agent) failure ??= error; });
      agent.followup(createUserMessage({ content: [{ type: 'text', text: JSON.stringify({ messages, sources }) }], source: { kind: 'user' } }));
      await agent.whenIdle();
      signal?.throwIfAborted();
      if (failure) throw failure;
      const end = agent.session.snapshotEvents().findLast(event => event.type === 'turn/end');
      if (end?.data.reason.kind !== 'completed' || finalText === undefined)
        throw new Error(`dsh did not complete Living-World call ${callId}: ${end?.data.reason.kind}`);
      return { text: finalText };
    } finally {
      signal?.removeEventListener('abort', cancel);
      if (agent) sessions.push({ sessionId, callId, agentId, events: agent.session.snapshotEvents() });
      try { await handle?.dispose(); } finally { await ctx.fiber.dispose(); }
    }
  }

  return {
    store: storage.form('livingWorld'), modelCall,
    inspect: () => ({ version: DSH_VERSION, storageForm: 'livingWorld', sessionRoot: sessionRoot ?? null,
      sessions: structuredClone(sessions) }),
    async close() { unmount(); await storageContext.fiber.dispose(); },
  };
}

export const livingWorldSessionRoot = (dataRoot, instanceId) => join(dataRoot, 'instances', instanceId, 'state', 'dsh-sessions');
