/**
 * harness-v1 / runtime.mjs
 *
 * runtime 只做四件事：openInstance / runTurn / call / commit。
 *
 * 它**不做**的事（这是本卡的分水岭）：
 *   - 不按输入做任何检索
 *   - 不认识 agent 的名字（`narrator` / `judge` / `keeper` 对它都只是 manifest 里的一个 id）
 *   - 不解释包里的内容
 *   - 不读 skill 文本去决定给不给权限
 *
 * 一回合的形状：
 *
 *   runTurn
 *     └─ entry.run(api)                     ← 包里自己写的入口，只负责「调哪个 agent」
 *          └─ api.call(agentId, messages)   ← 一次 agent 调用 = 一个 callId
 *               └─ backend.invoke(packet)   ← 模型（H1 是可注入 Mock）决定：写正文 or 发工具请求
 *               └─ 宿主执行工具（tools.dispatch）→ 结果追加进同一 call 的消息里 → 再问一次模型
 *          └─ api.emitText(...)             ← 正文回到 entry
 *     └─ commit（唯一写入口）
 *
 * 工具往返在同一 callId 内完成：**内部工具往返不算多次 agent 调用**。
 */

import { ContractError, assertAgentOutput } from './contracts.mjs';
import { createResources } from './loader.mjs';
import { createToolRegistry } from './tools.mjs';
import { cloneJson, readonlyJson, prepareTurnRequest, runCoordinated } from './execution-coordinator.mjs';
import { buildAgentContext, packetForRound } from './context.mjs';
import { createProgramServices, executeProgram } from './program-executor.mjs';
import { getCapabilities, assertClientEvent, assertSupportedCapability } from './protocol-v3.mjs';
import { createStepPipeline } from './artifact-pipeline.mjs';

/** 一个 agent 调用内允许的最大工具往返轮数（防死循环） */
const MAX_TOOL_ROUNDS = 8;

/**
 * @typedef {Object} TurnTrace
 * @property {string} turnId
 * @property {string} instanceId
 * @property {string} requestId
 * @property {string} input
 * @property {string} executor             backend id（H1 恒为 'mock' 或注入的其他 backend）
 * @property {{callId: string, agentId: string, rounds: number, toolCallIds: string[],
 *   rawText: string, text: string}[]} agentCalls   rawText 是模型/程序原始最终输出，text 是 after-call 派生正文
 * @property {import('./tools.mjs').ToolCallRecord[]} toolCalls
 * @property {string} text                 entry 最终 emit 的正文；显示处理不改它
 * @property {CommitReceipt|null} receipt
 * @property {Object|null} display         已提交正文的独立展示派生（status ok/failed）；commit:false 为 null
 * @property {Object[]} stepReceipts
 * @property {Object[]} stepDispatches
 * @property {number} worldRecords
 */

let turnSequence = 0;

/**
 * @param {Object} options
 * @param {Awaited<ReturnType<import('./loader.mjs').loadPackage>>} options.package
 * @param {ReturnType<import('./memory-store.mjs').createMemoryStore>} options.store
 * @param {{id: string, invoke: Function}} options.backend
 * @param {string} [options.instanceId]
 * @param {Function} [options.onEvent]  宿主事件流（日志/CLI 用；**不是**判据）
 * @param {number} [options.toolTimeoutMs]
 * @param {Function} [options.stepPipelineFactory] 仅测试宿主可传的窄注入口（把步骤分发器换成
 *   空实现来作真负对照）。manifest / entry / 模型都无法开关它；CLI 默认走真实实现。
 */
export function openInstance({ package: pkg, store, backend, instanceId = 'default', onEvent = () => {}, toolTimeoutMs, stepPipelineFactory = createStepPipeline, committedPrefixObserver, modelCallLoop }) {
  const { manifest } = pkg;
  const stateMode = manifest.state?.mode ?? 'none';

  // 开（或取回）实例。返回值是**只读快照**，不是活对象——store 不再交出账本本身
  // （H1-R1 缺陷 B）。下面任何地方都不要再长期持有它。
  store.openInstance({
    instanceId,
    packageId: manifest.id,
    packageDigest: pkg.digest,
    stateMode
  });

  const resources = createResources(pkg.snapshot, { instanceId, packageId: manifest.id });
  const execution = pkg.createExecutionContext();
  // 模板声明的必经步骤由宿主在这里准备；入口拿不到它，也不可能"决定不跑"。
  const pipeline = stepPipelineFactory({
    manifest,
    stepImplementations: execution.stepImplementations,
    instanceId,
    packageId: manifest.id,
    packageDigest: pkg.digest,
    resources
  });
  let closed = false;
  let executionClosed = false;
  let storeClosed = false;
  function assertOpen() {
    if (closed) throw new ContractError('instance_closed', `instance "${instanceId}" is closed`);
  }

  // 每次 openInstance 一套独立 registry：两个实例的工具记录互不可见
  const toolRegistry = createToolRegistry({
    manifest,
    toolImplementations: execution.toolImplementations,
    resources,
    timeoutMs: toolTimeoutMs,
    onEvent
  });

  // 开实例时就把声明的静态资源读一遍：缺文件要在这里失败，
  // 而不是等第一次调用模型才发现包是残的。
  for (const agent of manifest.agents) {
    readTextAsset(agent.definition);
    for (const skill of agent.skills ?? []) readTextAsset(skill);
  }

  function readTextAsset(relativePath) {
    return resources.readText(relativePath);
  }

  /**
   * 组装一个 agent 的 packet：身份 + skill 文本 + 工具清单 + 本轮可见的事实。
   * **skill 只是文本**，它进 packet 是为了让模型读到工作法；它不参与任何放行判断。
   */
  function buildPacket(agentId, snapshot) {
    const agent = manifest.agents.find((candidate) => candidate.id === agentId);
    if (agent === undefined) {
      throw new ContractError('agent_not_declared', `agent "${agentId}" is not declared in the manifest`);
    }
    return {
      agentId,
      instanceId,
      packageId: manifest.id,
      definition: readTextAsset(agent.definition),
      skills: (agent.skills ?? []).map((skillPath) => ({
        path: skillPath,
        text: readTextAsset(skillPath)
      })),
      ...buildAgentContext({ agent, manifest, resources, snapshot }),
      tools: toolRegistry.listForAgent(agentId)
    };
  }

  /**
   * 一次 agent 调用。工具往返在这一个 callId 里闭环。
   *
   * 调用级步骤（before-call / before-model-request / after-call）在这里的真实执行点上跑，
   * **不是**交给 entry 记得调用：宿主自己 await，失败按 fail-visible 抛出。
   *
   * @param {string} agentId
   * @param {{role: 'user'|'assistant'|'tool', content: string, meta?: Object}[]} messages
   * @param {Object} [snapshot]       本回合接纳时的只读快照
   * @param {{requestId?: string, baseVersion?: number}} [stepContext]
   *   回合内调用带真实 requestId / 接纳版本；独立宿主 call 的 requestId 为 null、baseVersion 取调用时快照版本。
   * @returns {Promise<{callId: string, agentId: string, text: string, rawText: string,
   *   execution: 'model'|'program', rounds: number, toolCallIds: string[],
   *   stepReceipts: Object[], stepDispatches: Object[]}>}
   */
  async function call(agentId, messages, snapshot, stepContext = {}) {
    assertOpen();
    snapshot ??= store.snapshot(instanceId);
    if (!Array.isArray(messages)) throw new ContractError('call_invalid', 'api.call requires an array of messages');
    const base = buildPacket(agentId, snapshot);
    const agent = manifest.agents.find((candidate) => candidate.id === agentId);
    turnSequence += 1;
    const callId = `call-${String(turnSequence).padStart(4, '0')}`;
    const stepRequestId = stepContext.requestId ?? null;
    const stepBaseVersion = stepContext.baseVersion ?? snapshot.version;

    /** @type {{role: string, content: string, meta?: Object}[]} */
    let conversation = cloneJson(messages, 'call_invalid');
    /** @type {string[]} 每条显式消息的来源：entry / model / tool / step:<stepId> */
    let sources = conversation.map(() => 'entry');
    /** @type {string[]} */
    const toolCallIds = [];
    /** @type {Object[]} 本 call 的步骤回执与匹配证据 */
    const stepReceipts = [];
    const stepDispatches = [];
    let rounds = 0;

    /**
     * 记录一次 hook 分发（含未匹配证据）。
     * 这个执行点上没有任何步骤声明时不写空证据：没有声明不是"未匹配"。
     */
    function recordStep(result) {
      const uninteresting = result.receipts.length === 0 &&
        result.dispatch.matched.length === 0 && result.dispatch.skipped.length === 0;
      if (uninteresting) return;
      if (result.receipts.length > 0) stepReceipts.push(...result.receipts);
      stepDispatches.push(result.dispatch);
    }

    /**
     * after-call：模型最终正文或程序成功正文之后各执行一次；工具请求与工具中间响应不触发。
     * 原始最终输出保留在 `rawText`，派生正文返回给 entry。
     */
    async function finishCall({ text, execution: kind, rounds: usedRounds }) {
      const afterCall = await pipeline.runHook({
        hook: 'after-call',
        agentId,
        requestId: stepRequestId,
        callId,
        round: usedRounds,
        baseVersion: stepBaseVersion,
        value: { agentId, callId, execution: kind, text }
      });
      recordStep(afterCall);
      return {
        callId,
        agentId,
        text: afterCall.value.text,
        rawText: text,
        execution: kind,
        rounds: usedRounds,
        toolCallIds,
        stepReceipts,
        stepDispatches
      };
    }

    onEvent({ type: 'agent.call', callId, agentId, execution: agent.execution, skills: base.skills.map((skill) => skill.path) });

    async function dispatchTool(toolId, args = {}, signal) {
      assertOpen();
      const record = await toolRegistry.dispatch({ agentId, callId, toolId, args, signal });
      signal?.throwIfAborted();
      toolCallIds.push(record.toolCallId);
      if (record.status !== 'ok') {
        throw new ContractError(
          record.code ?? (record.status === 'rejected' ? 'tool_rejected' : 'tool_execution_failed'),
          `tool "${record.toolId}" failed in agent "${agentId}" (${record.status}): ${record.message}`,
          { toolCallId: record.toolCallId, toolId: record.toolId, status: record.status, callId }
        );
      }
      return record;
    }

    // before-call：每次正式 api.call / 宿主 call 开始执行一次，model 与 program 都覆盖。
    // 只变换显式消息；岗位、绑定和自动注入材料不由步骤决定。
    const beforeCall = await pipeline.runHook({
      hook: 'before-call',
      agentId,
      requestId: stepRequestId,
      callId,
      round: 1,
      baseVersion: stepBaseVersion,
      value: conversation,
      sources
    });
    recordStep(beforeCall);
    conversation = beforeCall.value;
    sources = beforeCall.sources;

    if (agent.execution === 'program') {
      const packet = packetForRound(base, callId, conversation, sources);
      onEvent({ type: 'agent.packet', callId, agentId, execution: 'program', round: 1, packet: cloneJson(packet) });
      const services = createProgramServices({ agent, resources,
        dispatchTool: async (toolId, args) => (await dispatchTool(toolId, args)).result ?? null });
      const output = await execution.run(() => executeProgram({
        agent, execute: execution.programImplementations.get(agentId), packet, services
      }));
      onEvent({ type: 'agent.output', callId, agentId, execution: 'program', round: 1, output: cloneJson(output) });
      return finishCall({ text: output.text, execution: 'program', rounds: 1 });
    }

    async function invokeModel(conversation, sources) {
      if (rounds === MAX_TOOL_ROUNDS) throw new ContractError(
        'tool_round_limit', `agent "${agentId}" exceeded ${MAX_TOOL_ROUNDS} tool rounds without producing text`
      );
      rounds += 1;
      const packet = packetForRound(base, callId, conversation, sources);
      // before-model-request：每次 backend.invoke 前执行，输入是本轮**未加工**的 packet 副本；
      // program 不触发。只允许显式消息变化，其他字段必须深值相等。
      const prepared = await pipeline.runHook({
        hook: 'before-model-request',
        agentId,
        requestId: stepRequestId,
        callId,
        round: rounds,
        baseVersion: stepBaseVersion,
        value: packet,
        sources
      });
      recordStep(prepared);
      const outbound = prepared.value;
      onEvent({ type: 'agent.packet', callId, agentId, execution: 'model', round: rounds, packet: cloneJson(outbound) });

      const output = assertAgentOutput(await execution.run(() => backend.invoke(outbound)));
      onEvent({ type: 'agent.output', callId, agentId, execution: 'model', round: rounds, output: cloneJson(output) });
      return output;
    }

    if (modelCallLoop) {
      const output = await modelCallLoop({ callId, agentId, messages: conversation, sources, tools: base.tools,
        invoke: invokeModel, dispatchTool });
      return finishCall({ text: output.text, execution: 'model', rounds });
    }

    while (rounds < MAX_TOOL_ROUNDS) {
      const output = await invokeModel(conversation, sources);

      if (!output.toolRequests?.length) {
        return finishCall({ text: output.text, execution: 'model', rounds });
      }

      // 需要工具：宿主执行，结果回灌同一个 callId
      conversation.push({ role: 'assistant', content: JSON.stringify({ toolRequests: output.toolRequests }) });
      sources.push('model');

      for (const request of output.toolRequests) {
        const record = await dispatchTool(request.toolId, request.args ?? {});

        conversation.push({
          role: 'tool',
          content: JSON.stringify(record.result ?? null),
          meta: { toolCallId: record.toolCallId, toolId: record.toolId }
        });
        sources.push('tool');
      }
    }

    throw new ContractError(
      'tool_round_limit',
      `agent "${agentId}" exceeded ${MAX_TOOL_ROUNDS} tool rounds without producing text`
    );
  }

  /**
   * 跑一回合。entry 决定调谁，runtime 只负责把它跑起来并提交。
   *
   * **幂等是「执行前查」，不是「执行后查」**（H2 的核心修正）：
   * 同 requestId 已经提交过，就直接返回上一次的正文和回执，
   * **不调 backend、不调工具**。执行后再去重只是「假装幂等」——
   * 玩家重试一次会看到另一段话，而账本里仍然只有一条。
   *
   * @param {{input: string, requestId?: string, commit?: boolean, baseVersion?: number,
   *          proposal?: any, worldRecords?: any[]}} request
   * @returns {Promise<TurnTrace>}
   */
  async function runTurn(request) {
    assertOpen();
    const accepted = prepareTurnRequest(request);
    const startedAt = Date.now();
    let acceptedSnapshot;
    return runCoordinated({
      store,
      instanceId,
      request: accepted,
      readVersion: () => {
        acceptedSnapshot = store.snapshot(instanceId);
        return acceptedSnapshot.version;
      },
      execute: (baseVersion) => executeTurn(accepted, baseVersion, startedAt, acceptedSnapshot),
      replay: async (prior) => {
        const replay = {
          turnId: prior.turn?.turnId ?? `turn-${prior.version}`,
          instanceId,
          packageId: manifest.id,
          requestId: accepted.requestId,
          input: accepted.input,
          executor: backend.id,
          agentCalls: [],
          toolCalls: [],
          text: prior.text,
          receipt: cloneJson(prior.receipt),
          committed: false,
          replayed: true,
          // 重放跳过全部提交前步骤与模型/工具；未提交的执行缓存也没有"已提交显示"。
          display: null,
          stepReceipts: [],
          stepDispatches: [],
          stateMode,
          worldRecords: store.snapshot(instanceId).worldRecordsCount,
          durationMs: Date.now() - startedAt
        };
        if (prior.receipt !== null && prior.receipt !== undefined) {
          // 同一次已提交请求的重放仍走同一显示管线，并带回成功/失败状态；
          // 显示失败不能把已提交的事改写成"未提交，请重新生成"。
          replay.display = await pipeline.runDisplay({
            requestId: accepted.requestId,
            version: prior.version,
            text: prior.text
          });
        }
        onEvent({ type: 'turn.replay', turnId: replay.turnId, requestId: accepted.requestId, version: prior.version });
        onEvent({ type: 'turn.end', ...replay });
        return replay;
      }
    });
  }

  async function executeTurn(request, baseVersion, startedAt, snapshot) {
    const { input, requestId } = request;
    const turnId = `turn-${baseVersion + 1}-${requestId}`;
    const prefixTicket=committedPrefixObserver?.accept({snapshot,requestId,baseVersion,
      executionIdentity:typeof store.executionIdentity==='function'?store.executionIdentity(instanceId):store,
      packageId:manifest.id,packageDigest:pkg.digest});
    // 缺陷 C：工具记录是按实例累计的。这里记下本回合的起点，
    // 之后只取起点之后的那些——否则第二回合不查，trace 里还会显示上一回合的调用。
    const toolMark = toolRegistry.mark();

    /** @type {TurnTrace['agentCalls']} */
    const agentCalls = [];
    /** @type {string|null} */
    let finalText = null;
    let proposed = null;
    let proposalFailure = null;
    let failedCall = null;
    const startedCalls = [];
    /** @type {Object[]} 本回合的步骤回执与匹配/未匹配证据（持久化到 turn JSON 扩展） */
    const stepReceipts = [];
    const stepDispatches = [];
    let entryOpen = true;

    function assertEntryOpen() {
      if (!entryOpen) throw new ContractError('turn_closed', 'the entry has finished; this turn API can no longer start work');
    }

    const turnState = {
      turnId,
      requestId,
      instanceId,
      input,
      stateMode
    };

    /** entry 拿到的那一套 API —— 只有这些，没有别的 */
    const api = {
      // 入口能看到的：这一回合的输入、这个实例的身份、包里声明的 agent 清单（只有 id，不解释含义）
      turn: turnState,
      ...(prefixTicket===undefined?{}:{readCommittedPrefix:()=>prefixTicket}),
      instanceId,
      packageId: manifest.id,
      agents: manifest.agents.map((agent) => agent.id),

      /**
       * 调一个 agent。**entry 只能通过这个口让模型干活。**
       * @param {string} agentId
       * @param {{role: string, content: string}[]} messages
       */
      call(agentId, messages) {
        if (!entryOpen) {
          return Promise.reject(new ContractError('turn_closed', 'the entry has finished; this turn API can no longer start work'));
        }
        const pending = (async () => {
          try {
            if (!Array.isArray(messages)) {
              throw new ContractError('call_invalid', 'api.call(agentId, messages) requires an array of messages');
            }
            const result = await call(agentId, messages, snapshot, { requestId, baseVersion });
            agentCalls.push({
              callId: result.callId,
              agentId: result.agentId,
              execution: result.execution,
              rounds: result.rounds,
              toolCallIds: result.toolCallIds,
              rawText: result.rawText,
              text: result.text
            });
            stepReceipts.push(...result.stepReceipts);
            stepDispatches.push(...result.stepDispatches);
            return { callId: result.callId, text: result.text, execution: result.execution };
          } catch (error) {
            // entry 捕获错误也不能把失败回合改成成功提交；保留第一次原始错误及 cause。
            failedCall ??= { error };
            throw error;
          }
        })();
        startedCalls.push(pending);
        // 宿主拥有该调用的完成状态，即使 entry 未 await，也会在回合结束前收敛错误。
        pending.catch(() => {});
        return pending;
      },

      /**
       * 声明本回合的正文。只能调用一次——第二次说明 entry 想覆盖，拒绝。
       * @param {string} text
       */
      emitText(text) {
        assertEntryOpen();
        if (typeof text !== 'string' || text.trim() === '') {
          throw new ContractError('emit_invalid', 'api.emitText requires a non-empty string');
        }
        if (finalText !== null) {
          throw new ContractError('emit_conflict', 'api.emitText may be called at most once per turn');
        }
        finalText = text;
      },

      /**
       * 只读工具结果视图。**不是**执行口：entry 不能借此自己动手查。
       * @returns {import('./tools.mjs').ToolCallRecord[]}
       */
      toolRecords() {
        return toolRegistry.recordsSince(toolMark);
      },

      /**
       * 本实例**已提交**的会话记录（深拷贝 + 深冻结）。
       * 只读：改它不会影响账本，严格模式下写入直接抛错。
       * @returns {Readonly<any[]>}
       */
      readConversation() {
        return readonlyJson(snapshot.turns);
      },

      /** 权威 records 与本轮自动材料共享接纳时基准版本。 */
      readRecords() {
        return readonlyJson(snapshot.worldRecords);
      },

      /** 包只提交提案；持久提交仍由宿主在 entry 成功后统一执行。 */
      propose(value) {
        assertEntryOpen();
        try {
          if (proposed !== null) throw new ContractError('proposal_conflict', 'api.propose may be called at most once per turn');
          if (request.worldRecords !== undefined || request.proposal !== null) {
            throw new ContractError('proposal_conflict', 'package proposal cannot be combined with host proposal/worldRecords');
          }
          const copied = cloneJson(value, 'proposal_invalid');
          if (copied === null || typeof copied !== 'object' || Array.isArray(copied) || !Array.isArray(copied.worldRecords)) {
            throw new ContractError('proposal_invalid', 'api.propose requires an object with a worldRecords JSON array');
          }
          if (stateMode === 'none' && copied.worldRecords.length > 0) {
            throw new ContractError('state_mode_none', 'state.mode="none" cannot propose world records');
          }
          proposed = copied;
        } catch (error) {
          proposalFailure = error;
          throw error;
        }
      }
    };

    let entryFailure = null;
    try {
      await execution.entry(api);
    } catch (error) {
      entryFailure = { error };
    } finally {
      entryOpen = false;
    }
    // 即使 entry 已失败也先等待已启动调用，不能提前提交或释放同实例执行门。
    await Promise.allSettled(startedCalls);
    if (entryFailure !== null) throw entryFailure.error;
    if (failedCall !== null) throw failedCall.error;
    if (proposalFailure !== null) throw proposalFailure;

    if (finalText === null) {
      throw new ContractError(
        'turn_no_output',
        'the entry finished without emitting text; a turn must produce exactly one body of text'
      );
    }

    /** @type {CommitReceipt} */
    let receipt = null;
    /** @type {Object|null} 已提交正文的独立展示派生；不参与提交、不回写正文 */
    let display = null;
    const committedNow = request.commit !== false;
    // 候选提交载荷只在这里组装一次：before-commit 看到的就是将要写入的那份。
    const proposalForCommit = proposed === null ? request.proposal : {
      ...proposed,
      binding: { instanceId, packageDigest: pkg.digest, baseVersion },
      rawText: finalText
    };
    const recordsForCommit = proposed === null ? request.worldRecords : proposed.worldRecords;
    const turnRecord = {
      turnId,
      input,
      text: finalText,
      agentCalls,
      toolCallIds: agentCalls.flatMap((agentCall) => agentCall.toolCallIds),
      at: startedAt,
      // 原文/引用/回执放进现有 turn JSON 扩展，不改 store schema；不含展示派生结果。
      // 没有任何步骤证据时不写这个键，未声明步骤的包保持原来的 turn 形状。
      ...(stepReceipts.length > 0 || stepDispatches.length > 0
        ? { steps: { version: 1, receipts: stepReceipts, dispatches: stepDispatches } }
        : {})
    };

    if (committedNow) {
      // before-commit：entry、全部在途调用/工具与提案收敛之后，唯一 commit 之前执行。
      // 这一波是只读校验：输出必须与候选深值相等，不能暗中重判、改提案或改外层绑定。
      const candidate = cloneJson({
        input,
        text: finalText,
        worldRecords: recordsForCommit ?? [],
        proposal: proposalForCommit ?? null,
        binding: { instanceId, packageId: manifest.id, packageDigest: pkg.digest, baseVersion }
      }, 'commit_invalid');
      const beforeCommit = await pipeline.runHook({
        hook: 'before-commit',
        requestId,
        baseVersion,
        value: candidate
      });
      stepReceipts.push(...beforeCommit.receipts);
      stepDispatches.push(beforeCommit.dispatch);

      receipt = commit({
        requestId,
        input,
        baseVersion,
        proposal: proposalForCommit,
        worldRecords: recordsForCommit,
        execution: { fingerprint: request.fingerprint, writeMode: request.writeMode },
        turn: turnRecord
      });
      // 正常成功提交后走同一条显示管线；显示失败不回滚已提交记录。
      display = await pipeline.runDisplay({ requestId, version: receipt.version, text: finalText });
      // 展示派发生在提交之后：它只进 trace 证据，不进已提交的 turn 快照。
      if (display.dispatch) stepDispatches.push(display.dispatch);
    }

    const trace = {
      turnId,
      instanceId,
      packageId: manifest.id,
      requestId,
      input,
      executor: backend.id,
      agentCalls,
      // 只含**本回合**产生的工具记录（缺陷 C）
      toolCalls: toolRegistry.recordsSince(toolMark),
      text: finalText,
      receipt,
      committed: committedNow,
      replayed: false,
      display,
      stepReceipts,
      stepDispatches,
      stateMode,
      worldRecords: store.snapshot(instanceId).worldRecordsCount,
      durationMs: Date.now() - startedAt
    };

    onEvent({ type: 'turn.end', ...trace });
    return trace;
  }

  /**
   * 唯一写入口。entry / 模型 / 工具都拿不到它，只有宿主能调。
   *
   * @param {{requestId: string, turn?: any, worldRecords?: any[]}} request
   */
  function commit(request) {
    assertOpen();
    const receipt=store.commit({ instanceId, ...request });
    committedPrefixObserver?.committed({request:{instanceId,...request},receipt,
      executionIdentity:typeof store.executionIdentity==='function'?store.executionIdentity(instanceId):store});
    return receipt;
  }

  return {
    instanceId,
    packageId: manifest.id,
    backend: backend.id,
    stateMode,
    call,
    runTurn,
    commit,
    capabilities: getCapabilities,
    async dispatchEvent(value) {
      assertOpen();
      const event = assertClientEvent(value);
      if (event.kind === 'input.submit') {
        assertSupportedCapability('ordinaryTurns');
        return runTurn({ input: event.text, requestId: event.requestId });
      }
      assertSupportedCapability(event.kind === 'interaction.reply' ? 'interaction'
        : event.kind === 'game.command' ? 'gameCommands' : 'ui');
    },
    /**
     * 手动执行入口：这一波只支持生命周期自动触发。
     * 能力表 `steps=true` 表示五个执行点已实现，**不**等于开放手动步骤执行。
     */
    async runSteps() {
      assertOpen();
      throw new ContractError(
        'step_manual_invocation_unsupported',
        'steps only run at host lifecycle execution points; manual step invocation is not supported',
        { capability: 'steps' }
      );
    },
    /**
     * 已提交正文的独立展示派生（只读）。
     *
     * 从**本实例**的 findCompleted 取得原正文与绑定，运行 before-display；
     * 不调用 entry / model / program / tool，也不 commit。未知请求显式
     * `completed_request_missing`（`commit:false` 的结果不在其中）。
     */
    async renderCommitted(requestId) {
      assertOpen();
      if (typeof requestId !== 'string' || requestId.trim() === '') {
        throw new ContractError('completed_request_missing', 'renderCommitted requires a non-empty request id');
      }
      const prior = typeof store.findCompleted === 'function' ? store.findCompleted(instanceId, requestId) : undefined;
      if (prior === undefined || prior === null) {
        throw new ContractError(
          'completed_request_missing',
          `no committed request "${requestId}" in instance "${instanceId}"`,
          { requestId, instanceId }
        );
      }
      // 每次从原文起步，不从上次显示结果起步。
      const display = await pipeline.runDisplay({ requestId, version: prior.version, text: prior.text });
      return { requestId, receipt: cloneJson(prior.receipt), display };
    },
    /**
     * 执行前幂等查询。命中就直接返回那份已完成的记录（正文 + 回执），
     * 调用方可以据此跳过 backend 与工具。**这不是写口。**
     *
     * @param {string} requestId
     */
    findCompleted(requestId) {
      return typeof store.findCompleted === 'function' ? store.findCompleted(instanceId, requestId) : undefined;
    },
    /**
     * 本实例已提交的会话记录（只读）。重开之后也读得到。
     */
    readConversation() {
      return store.readConversation(instanceId);
    },
    readRecords() {
      return store.readRecords(instanceId);
    },
    /** 只读视图，给 CLI / demo / 测试用 */
    inspect() {
      return {
        instanceId,
        packageId: manifest.id,
        // 该 runtime 实际装载的包摘要与画像摘要：打开时从已装载 package 捕获，
        // 与任何后续 activation 传入的 package 无关（桥用它做身份核对）。
        digest: pkg.digest,
        executionProfileDigest: pkg.executionProfileDigest,
        backend: backend.id,
        stateMode,
        store: store.snapshot(instanceId),
        storeInfo: typeof store.inspect === 'function' ? store.inspect(instanceId) : undefined,
        toolRecords: toolRegistry.records(),
        tools: toolRegistry.stats(),
        execution: execution.inspect()
      };
    },
    /** 关掉底层连接（落盘 store 用；内存 store 上是空操作） */
    close() {
      closed = true;
      if (!executionClosed) {
        execution.close();
        executionClosed = true;
      }
      if (!storeClosed) {
        if (typeof store.close === 'function') store.close(instanceId);
        storeClosed = true;
      }
    }
  };
}

/**
 * 组装一次性 harness：装包 → 开实例。
 *
 * @param {Object} options
 * @param {Awaited<ReturnType<import('./loader.mjs').loadPackage>>} options.package
 * @param {ReturnType<import('./memory-store.mjs').createMemoryStore>} options.store
 * @param {{id: string, invoke: Function}} options.backend
 * @param {string} [options.instanceId]
 * @param {Function} [options.onEvent]
 */
export function createHarness(options) {
  return {
    openInstance(overrides = {}) {
      return openInstance({ ...options, ...overrides });
    }
  };
}
