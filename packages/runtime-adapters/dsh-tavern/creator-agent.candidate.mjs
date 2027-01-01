import { randomUUID } from 'node:crypto';
import { creatorOwnerErrorWire } from './creator-owner-ipc.candidate.mjs';
import { OPENING_DRAFT_TOOL } from './creator-opening-draft-tool.candidate.mjs';

function failure(code, message, cause) {
  return Object.assign(new Error(message, { cause }), { code });
}
const failedTurns = new WeakMap();
export const readDshCreatorFailedTurnEvidence = error => {
  const row = failedTurns.get(error);
  return row?.disposed === true && row.flushConfirmed === true ? structuredClone(row) : null;
};
export const isDshCreatorFailedTurnReleased = (error, sessionId) =>
  failedTurns.get(error)?.sessionId === sessionId && failedTurns.get(error)?.disposed === true;

function readReply(session, firstSeq) {
  let turns = 0, endings = 0, reason, text, startSeq, endSeq, turn;
  for (let seq = firstSeq; seq < session.seq; seq++) {
    const event = session.eventAt(seq);
    if (!event) throw failure('DSHT_CREATOR_AGENT_TRACE', '制作助手回合记录不完整');
    if (event.type === 'turn/start') { turns++; startSeq = seq; turn = event.data.turn; }
    if (event.type === 'assistant/message') {
      const content = event.data.message.content;
      if (content.some(block => block.type === 'tool-call')) {
        throw failure('DSHT_CREATOR_AGENT_TRACE', '制作助手回合包含未允许的工具调用');
      }
      text = content.filter(block => block.type === 'text').map(block => block.text).join('');
    }
    if (event.type === 'turn/end') { endings++; reason = event.data.reason; endSeq = seq; }
  }
  if (turns !== 1 || reason?.kind !== 'completed' || !text?.trim()) {
    const error = failure('DSHT_CREATOR_AGENT_INCOMPLETE', '制作助手未返回已完成的提案', reason);
    if (turns === 1 && endings === 1 && reason?.kind === 'error' && session.eventAt(endSeq).data.turn === turn)
      failedTurns.set(error, { sessionId: session.id, disposed: false, flushConfirmed: true,
        firstSeq, startSeq, endSeq, turn, reason: structuredClone(reason) });
    throw error;
  }
  return text;
}

/** A trusted creator-project call port. Never resumes or forks a player's Session. */
function originalCreateDshCreatorAgentCall({ ctx, createUserMessage, agentOptions, assertCurrent,
  id = () => `session-${randomUUID()}`, expectedSessionId, openingDraft, onAgent } = {}) {
  if (typeof ctx?.agents?.create !== 'function' || typeof ctx?.sessions?.flush !== 'function' ||
      typeof createUserMessage !== 'function' || typeof assertCurrent !== 'function' ||
      typeof agentOptions?.provider !== 'string' || !agentOptions.provider ||
      typeof agentOptions?.model !== 'string' || !agentOptions.model) {
    throw new TypeError('制作助手必须绑定原 DSH 服务、明确模型路由和当前作者授权');
  }
  if (openingDraft && (!expectedSessionId || openingDraft.definition?.name !== OPENING_DRAFT_TOOL ||
      typeof openingDraft.readCompletedProposal !== 'function')) {
    throw new TypeError('开场工具需要绑定本次已预留的原作者 Session');
  }
  const route = structuredClone(agentOptions);
  if (onAgent !== undefined && (typeof onAgent !== 'function' || typeof expectedSessionId !== 'string' || !expectedSessionId))
    throw new TypeError('取消控制需要本次准确独立作者 Session');
  return async function call(agentId, messages) {
    if (agentId !== 'creator-document' || !Array.isArray(messages) || messages.length !== 2 ||
        messages[0]?.role !== 'system' || messages[1]?.role !== 'user' ||
        messages.some(row => typeof row.content !== 'string' || !row.content.trim())) {
      throw failure('DSHT_CREATOR_AGENT_INPUT', '仅接受工坊结构化提案请求');
    }
    const [{ content: instructions }, { content: text }] = messages;
    let cancelRequested = false, controlLive = false, cancelFailure;
    const assertCallCurrent = onAgent ? async () => {
      await assertCurrent();
      if (cancelRequested) { if (cancelFailure) throw cancelFailure; throw failure('DSHT_CREATOR_AGENT_CANCELLED', '本次作者生成已请求取消，不接受迟到稿'); }
    } : assertCurrent;
    await assertCallCurrent();
    const user = createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } });
    const handle = await ctx.agents.create({ sessionId: id(), agentOptions: route, setup(child) {
      child.tools.restrict({ allow: [] });
      if (openingDraft) child.tools.register(openingDraft.definition);
      child.tools.guard(openingDraft
        ? execution => execution.name === OPENING_DRAFT_TOOL ? undefined : '制作助手仅能执行本次许可的开场提案操作'
        : () => '制作助手仅能提案，不执行工具');
      child.systemPrompt.suppressRuntimeContext();
      // rc.2 refreshContext restores even a suppressed required cwd. Replace
      // its presentation in this author scope; the actual cwd remains.
      child.systemPrompt.context({ name: 'working-directory:current', required: true, interpolate: false,
        order: child.systemPrompt.getContextOrder('WORKING_DIRECTORY'), text: '' });
      child.systemPrompt.section({ name: 'deployment:persona', complete: true, interpolate: false,
        order: child.systemPrompt.getSectionOrder('DEPLOYMENT_PERSONA_PREFIX'), text: instructions });
      child.on('agent/pre-step', async ({ step }, next) => {
        const decision = await next();
        if (decision.kind !== 'enter') return decision;
        // A root Agent with no game still gets Tavern's “select a card” turn
        // snapshot. Wait for native preparation, then admit only this author's
        // original input. This hook is scoped to the new author Agent.
        const authored = decision.messages.filter(message => message.role === 'user' &&
          message.source?.kind === 'user' && message.id === user.id);
        if (step !== 1 || authored.length !== 1 || authored[0].content.length !== 1 ||
            authored[0].content[0].type !== 'text' || authored[0].content[0].text !== text) {
          throw failure('DSHT_CREATOR_AGENT_SCOPE', '制作请求不是本次作者输入的唯一原生步骤');
        }
        await assertCallCurrent();
        return { ...decision, messages: authored };
      }, { prepend: true });
    } });
    const { agent } = handle;
    let failed = false, primary, result;
    try {
      if (expectedSessionId !== undefined && agent.session.id !== expectedSessionId) {
        throw failure('DSHT_CREATOR_AGENT_SESSION', '原 Agent 未使用本次预分配的独立作者 Session');
      }
      if (onAgent) {
        controlLive = true;
        onAgent(Object.freeze({ sessionId: agent.session.id, cancel() {
          if (!controlLive) throw failure('DSHT_CREATOR_AGENT_CANCEL_SCOPE', '本次作者作用域已释放');
          if (cancelRequested) { if (cancelFailure) throw cancelFailure; return { requested: true }; }
          cancelRequested = true;
          try { agent.cancel({ kind: 'user' }); } catch (error) { cancelFailure = error; throw error; }
          return { requested: true };
        } }));
      }
      await agent.whenIdle();
      await assertCallCurrent();
      // The inherited mask does not cover tools installed locally into this
      // scope by a host extension. Refuse such a composition before followup.
      const visible = agent.ctx.tools.schemas(agent);
      if (visible.length !== (openingDraft ? 1 : 0) || (openingDraft && visible[0]?.name !== OPENING_DRAFT_TOOL) || agent.status !== 'idle') {
        throw failure('DSHT_CREATOR_AGENT_SCOPE', '制作助手未取得仅提案的空闲原生作用域');
      }
      // An explicit title pins the original session-title service and prevents
      // a second, auxiliary provider call from observing the author's prompt.
      ctx.get?.('sessionTitle')?.rename(agent.session, '工坊制作提案');
      const firstSeq = agent.session.seq;
      agent.followup(user);
      await agent.whenIdle();
      if (await ctx.sessions.flush(agent.session) !== true) {
        throw failure('DSHT_CREATOR_AGENT_FLUSH', '制作助手原生回合未确认保存');
      }
      result = openingDraft ? JSON.stringify(openingDraft.readCompletedProposal({ session: agent.session, firstSeq }))
        : readReply(agent.session, firstSeq);
    } catch (error) {
      failed = true;
      primary = error;
    }
    try { await handle.dispose(); controlLive = false; }
    catch (error) {
      if (failed) throw new AggregateError([primary, error], '制作助手执行失败且原生作用域未确认释放');
      throw error;
    }
    if (failed) {
      const failedTurn = failedTurns.get(primary);
      if (failedTurn?.sessionId === agent.session.id) failedTurn.disposed = true;
      throw primary;
    }
    await assertCallCurrent();
    return result;
  };
}

/** Trusted synchronous terminal observer. The original call above establishes
 * flush, trace, disposal and current-owner facts before a completed outcome. */
export function createDshCreatorAgentCall(options = {}) {
  const { expectedSessionId, observeNativeOutcome } = options;
  if (observeNativeOutcome !== undefined && typeof observeNativeOutcome !== 'function')
    throw new TypeError('Native author outcome observer must be a trusted function');
  const call = originalCreateDshCreatorAgentCall(options);
  if (expectedSessionId === undefined || observeNativeOutcome === undefined) return call;
  if (typeof expectedSessionId !== 'string' || !expectedSessionId)
    throw new TypeError('Native author outcome observer requires an explicit author Session');
  const codes = value => [value?.code ?? value?.name ?? 'Error',
    ...(value instanceof AggregateError ? value.errors.flatMap(codes) : []),
    ...(value?.cause ? codes(value.cause) : [])];
  return async (...args) => {
    let result;
    try { result = await call(...args); }
    catch (error) {
      try { observeNativeOutcome(expectedSessionId, { status: 'failed', failureCodes: codes(error), failureError: creatorOwnerErrorWire(error), ...(readDshCreatorFailedTurnEvidence(error) ?? {}) }); }
      catch (recordError) { throw new AggregateError([error, recordError], '原作者失败且终态观察失败'); }
      throw error;
    }
    observeNativeOutcome(expectedSessionId, { status: 'completed', flushConfirmed: true, agentDisposed: true });
    return result;
  };
}
