import { atWindow, readAtHistory } from './at-history.mjs';
import { projectAtTurnStateChanges } from './at-turn-state-changes.mjs';
import { staleHistory, wrongHistory } from './play-history.mjs';
import { playerBackground } from './player-personas.mjs';
import { compareAt } from './workshop-precheck.mjs';
import { toolRoundRequest } from '../agent-tavern-runtime/tool-round-contract.mjs';
import { objectReplyFrame } from '../agent-tavern-runtime/author-object-rule.mjs';
import { noteImplicitWriterStop, notePreviousReplyFrame, previousReplyForSettlement } from '../agent-tavern-runtime/writer-adoption.mjs';
import { inspectDryRun as inspectWriter } from '../agent-tavern-runtime/dry-run-inspector.mjs';
import { checkPlayDispatch, modelInvoked } from './play-model-invocation.mjs';
import { PLAY_RESEARCH_PROMPT } from './rph-0.2-second-wave-plugins.mjs';
import * as fs from 'node:fs/promises';
import { projectDependencyHealth } from '../agent-tavern-runtime/dependency-health.mjs';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { fileGeneration } from '../agent-tavern-runtime/file-generation.mjs';
import { sceneFailure } from '../agent-tavern-runtime/suggestion-public-scene.mjs';
import { join } from 'node:path';
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID, createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { fenceOf, jsonData, requireText } from '../agent-tavern-runtime/protocol.mjs';
import { hasBranchActionSubmission } from '../agent-tavern-runtime/store.mjs';
import { isReferenceCommand } from '../agent-tavern-runtime/self-inquiry.mjs';
import { inventoryAction, inventoryActions } from './inventory-action.mjs';
import { packForSession } from '../agent-tavern-runtime/pack.mjs';
import { previewOpeningState } from '../agent-tavern-runtime/opening-proposal.mjs';
import { usesSceneSuggestions } from '../agent-tavern-runtime/action-catalog.mjs';
import { visibleTurnDirection } from '../agent-tavern-runtime/turn-direction.mjs';
import { createPortableGameSession, exportPortableBackup } from '../compatibility/charx-and-portable-backup.mjs';
import { readSessionHeader, sessionFile, sessionIdFromName } from '../agent-tavern-runtime/session-files.mjs';
import { createSessionStore, createAgentTavernMemory, createAgentTavernEngine, projectVisualUi,
  examplePacks, currentNode, availableActions } from '../agent-tavern-runtime/index.mjs';
import { checkedPath, leaf, readBoundFile } from './rph-0.2-real-host-files.mjs';
import { describeAgentWorkContents } from './rph-0.2-work-contents.mjs';
import { createFileModelDefault } from './rph-0.2-real-host-files.mjs';
import { fields, hostError, object } from './batch1-02-host-support.mjs';
import { mergeStVariables } from '../compatibility/st-shell-semantics.mjs';
import { createAgentTavernGenerationAdapter } from '../agent-tavern-runtime/generation-adapter.mjs';
import { settleWithModelRoutes } from '../agent-tavern-runtime/settlement-model-router.mjs';
import { validateMessageQuote } from '../compatibility/message-quote.mjs';
import { publicationNotices } from '../publication-guard/index.mjs';
import { atTemplateValues, createAtCardDisplay, selectAtDisplayRules } from './at-card-display.mjs';
import { automaticJournal } from './story-memory.mjs';
import { memoryV2ScopeKey } from '../memory-service/v2/scope.mjs';
import { projectAtArchivePage } from './at-archive-display.mjs';
import { createAgentTavernCardLibrary } from '../agent-tavern-runtime/card-library.mjs';
import { createNativeEditingService } from '../runtime-adapters/native-editing/service.mjs';
import { createScopedNativeEditingOwner } from '../runtime-adapters/native-editing/scoped-owner.mjs';
import { alignWorkshopAtWorldbook } from './workshop-at-worldbook.mjs';
import { hasOpeningDraft, openingShortcuts } from '../agent-tavern-runtime/action-sources.mjs';
import { originalCardUi, originalUiCommand, originalHelperScripts, intactWorkshopOpening } from '../agent-tavern-runtime/original-card-ui.mjs';
import { atTemplateRootFields } from './author-template-roots.mjs';
import { displayEjsContext, projectTemplateProtocol, scopedHelperOperation, templateHasActions, visualInputs } from './at-template-scope.mjs';
import { copyOpeningSource } from '../agent-tavern-runtime/opening-display-source.mjs';
import { projectHelperReadState, activeHelperScripts } from '../agent-tavern-runtime/helper-read-projection.mjs';
import { projectHelperWorldbook } from '../compatibility/st-compat/bridge/helper-read-contract.mjs';
import { safeBoundBookEntries } from '../client/runtime-shell/custom-ui/protocol.mjs';
import { projectDisplayDiagnostics } from '../agent-tavern-runtime/display-diagnostics.mjs';
import { withOriginalUiLibraries } from '../agent-tavern-runtime/original-ui-libraries.mjs';
import { htmlAuthorPanelFences, isExecutableAuthorFragment } from '../compatibility/html-author-panels.mjs';
import { parseDisplayAttributes, workshopCaptureDocument, workshopOpeningDocument } from '../compatibility/play-display-regex.mjs';
import { renderCardMarkdown } from '../compatibility/st-compat/card-formats.mjs';
import { resolveAgentTavernSettlementRoutes, resolveModelSlot } from '../client/runtime-shell/model-slot-inheritance.mjs';
import { createModelSlotConfigurationHost } from './batch1-02-model-host.mjs';
import { modelStructuredOutputSupport, modelReasoningEfforts, resolveModelReasoningEffort } from './model-output-capabilities.mjs';
import { estimateModelInput, modelMessageRow, modelOutputLimit, modelToolsForApi, toolModelProfile } from './model-request-capacity.mjs';
import { estimateWorldBookTokens } from '../agent-tavern-runtime/vendor/dsh-worldbook-budget.mjs';
import { createLocalPluginFlow } from '../local-plugins/flow.mjs';
import { publicSettlementFailure } from '../agent-tavern-runtime/settlement-failure.mjs';
import { savedMessages } from '../agent-tavern-runtime/message-history.mjs';
import { displayHostMacros, expandHostMacros } from '../compatibility/st-compat/display-host-macros.mjs';
import { createStStreamDisplay } from '../compatibility/st-compat/regex/stream-display.mjs';
import { executePanelSlash, literalPanelSend } from '../compatibility/st-compat/panel-slash-commands.mjs';
import { projectWorldbookExecutionDiagnostics } from '../compatibility/worldbook-execution-diagnostics.mjs';
import { queryPlayWorldbook } from './play-worldbook.mjs';
import { projectStateKeyDriftDiagnostics } from '../compatibility/state-key-drift-diagnostics.mjs';
import { agentEjsRenderer, requireAgentEjs } from '../agent-tavern-runtime/ejs-chain.mjs';
import { projectMessageDisplay, projectMessageDisplayAsync } from '../client/runtime-shell/message-display.mjs';
import { createPlayVisionInput } from './rph-0.2-play-vision-input.mjs';
import { atTurnStartupOptions, createEngineConfigService, normalizeAtTuning } from './rph-0.2-engine-config-service.mjs';
import { ENGINE_PRESET_DEFAULTS } from '../agent-tavern-runtime/engine-preset.mjs';
import { applyModelHabits, normalizeModelHabits } from '../agent-tavern-runtime/model-habits.mjs';
import { capHistorySummaryRequestForInherited } from '../agent-tavern-runtime/history-compaction.mjs';
import { INHERITED_AUX_MAX_TOKENS, capSettlementRequestForInherited, selectInheritedSettlement, compactSettlementBudget, projectPlayerOptionsForModel,
  projectPreviousReply, projectSettlementForModel, projectTurnEvidence } from '../agent-tavern-runtime/settlement-request.mjs';
import { createAtomicJsonFile } from './batch1-02-host-support.mjs';

// Library bytes are reader dependencies, never an author template. The
// display reader already treats script dollars as literals.
function supplyPanelLibraries(rule) {
  const html = rule.replaceString ?? rule.replacement ?? '';
  if (!htmlAuthorPanelFences(html).length) return rule;
  const supplied = withOriginalUiLibraries({ html, script: '' }).html;
  const libraries = supplied.slice(0, supplied.length - html.length);
  if (!libraries) return rule;
  const replacement = html.replace(/(```html[ \t]*\r?\n)/i, (_, opening) => opening + libraries);
  return { ...rule, ...(rule.replaceString !== undefined ? { replaceString: replacement } : { replacement }) };
}

const validTemperature = value => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 5 ? value : undefined;

/** 选模快照只保留在宿主，不把整张岗位表带进工具包或模型消息。 */
// Keep phase signals out of model payloads, request inspection and the story ledger.
const liveWriterPhase = new AsyncLocalStorage();
function inheritedOptions(request) {
  if (request.role !== 'options' || !request.perceptionOnly || request.generation?.maxOutputTokens != null) return request;
  return { ...request, generation: { ...request.generation, maxOutputTokens: request.maxOutputTokens ?? 700 } };
}

export function createAgentTavernGenerationBoundary02({ dataRoot, model }) {
  const vision = createPlayVisionInput();
  const main = createFileModelDefault({ file: join(dataRoot, 'rph-0.2', 'main-model.json'), assertAccess: () => true,
    assertModelSelection: model.assertModelSelection });
  const turns = new AsyncLocalStorage();
  const readConfiguration = async explicit => {
    const selected = explicit ?? await main.readMain();
    const slots = createModelSlotConfigurationHost({ file: join(dataRoot, 'rph-0.2', 'model-slots.json'),
      assertAccess: () => true, readMain: () => selected });
    return { ...await slots.read(), main: selected };
  };
  const configuration = explicit => {
    const turn = turns.getStore() ?? {};
    return turn.configuration ??= readConfiguration(explicit);
  };
  const writerRoute = async explicit => resolveModelSlot(await configuration(explicit), 'at.writer').route;
  const habits = createAtomicJsonFile({ file: join(dataRoot, 'rph-0.2', 'at-model-habits.json') });
  const readModelHabits = async () => normalizeModelHabits((await habits.read())?.antiModelHabits ?? false);
  const selection = async explicit => {
    const value = explicit ?? await main.readMain();
    if (!value || !await model.assertModelSelection(value)) throw hostError('MODEL_NOT_CONFIGURED', '请保存Agent-Tavern可用的主模型');
    return value;
  };
  async function readProvider(route) {
    if (typeof model.settings?.read !== 'function') return;
    const settings = await model.settings.read();
    if (settings?.ok !== true) throw hostError('MODEL_SETTINGS_READ', '所选模型协议读取失败');
    return settings.value.providers.find(row => row.id === route.provider);
  }
  function routeProfile(route) {
    let provider, window;
    const details = () => provider ??= readProvider(route);
    async function resolveWindow(signal) {
      if (typeof model.resolveContextWindow === 'function') return model.resolveContextWindow(route, { signal });
      const row = await details();
      const entry = (row?.modelDetails ?? row?.models)?.find(item => typeof item === 'object' && (item.id ?? item.model) === route.model);
      return entry?.contextWindow ?? row?.contextWindow ?? model.contextWindow ?? model.capability?.contextWindow ?? null;
    }
    return { route, details, contextWindow: signal => window ??= resolveWindow(signal) };
  }
  // The engine resolves the writer before constructing the prompt. Keep that choice for
  // every candidate page in this turn, independently of the default and settlement slots.
  function writerProfile(route) {
    const turn = turns.getStore() ?? {};
    if (!turn.writer || !isDeepStrictEqual(turn.writer.route, route)) turn.writer = routeProfile(route);
    return turn.writer;
  }
  const inputOf = async (request, profile) => {
    let selected = request.modelSelection, effectiveRequest = request;
    if (request.role === 'history-summary' && request.modelSelection == null) {
      const summary = resolveModelSlot(await configuration(request.mainModelSelection), 'at.history-summary');
      selected = summary.route;
      if (summary.source === 'main') effectiveRequest = capHistorySummaryRequestForInherited(request);
    } else if (request.role === 'options' && selected == null) {
      const slot = resolveModelSlot(await configuration(request.mainModelSelection), 'at.options');
      selected = slot.route;
      if (slot.source === 'main') effectiveRequest = inheritedOptions(request);
    } else if (request.role === 'actor') {
      selected = resolveModelSlot(await configuration(request.modelSelection), 'at.actor').route;
    } else if (request.role === 'writer' && selected == null) {
      selected = await writerRoute();
    }
    const modelSelection=await selection(selected);let tools=effectiveRequest.tools;
    let reasoningEffort=effectiveRequest.generation?.reasoningEffort ?? modelSelection.reasoningEffort;
    const lowReasoning = effectiveRequest.role === 'settlement'
      || (effectiveRequest.role === 'options' && effectiveRequest.perceptionOnly === true);
    if(lowReasoning||reasoningEffort!==undefined){
      let catalog;
      if(typeof model.settings?.readCatalog==='function'){
        const result=await model.settings.readCatalog();
        if(result?.ok!==true)throw hostError(result?.code??'MODEL_CATALOG_READ',result?.message??'结算模型目录读取失败');
        catalog=result.value;
      }
      const efforts=modelReasoningEfforts(modelSelection,catalog);
      reasoningEffort=resolveModelReasoningEffort(efforts,reasoningEffort,{settlement:lowReasoning});
      if(reasoningEffort===undefined)console.warn(`MODEL_${effectiveRequest.role==='settlement'?'SETTLEMENT':'GENERATION'}_REASONING_UNKNOWN: ${modelSelection.provider}/${modelSelection.model} 未声明可用推理档位且无实测补充，省略 reasoning 参数`);
    }
    const support=modelStructuredOutputSupport(modelSelection);
    const outputSchema=['settlement','options'].includes(effectiveRequest.role)?effectiveRequest.outputSchema:undefined;
    let outputFormat={};
    const supportedSchema=outputSchema&&(support.chat==='enforced'||support.responses==='enforced');
    const supportedObject=outputSchema&&support.jsonObject?.chat==='enforced';
    if((tools?.length||supportedSchema||supportedObject||effectiveRequest.submission==='tool')&&typeof model.settings?.read==='function'){
      const provider = effectiveRequest.role === 'writer' ? await writerProfile(modelSelection).details()
        : profile ? await profile.details() : await readProvider(modelSelection);
      const responses = provider?.protocol === 'openai-responses';
      if(effectiveRequest.role==='settlement'&&effectiveRequest.submission==='tool'){
        if(support.tools?.[responses?'responses':'chat']!=='enforced')throw hostError('MODEL_SETTLEMENT_TOOL_UNSUPPORTED','所选模型通道没有工具提交结算的实测证据');
        tools=[{type:'function',function:{name:'submit_settlement',description:'只调用一次提交整笔结算，不输出正文或推理。',parameters:outputSchema.schema}}];
      }
      tools = modelToolsForApi(tools, provider?.protocol);
      if(outputSchema&&support[responses?'responses':'chat']==='enforced'){
        const format={name:outputSchema.name,schema:outputSchema.schema,strict:true};
        outputFormat=responses?{text:{format:{type:'json_schema',...format}}}
          :{response_format:{type:'json_schema',json_schema:format}};
      }else if(outputSchema&&!responses&&support.jsonObject?.chat==='enforced'&&effectiveRequest.submission!=='tool'){
        outputFormat={response_format:{type:'json_object'}};
      }
    }
    const effectiveTemp = validTemperature(effectiveRequest.temperature ?? effectiveRequest.generation?.temperature);
    const messages = effectiveRequest.role === 'writer'
      ? applyModelHabits(effectiveRequest.messages, effectiveRequest.antiModelHabits ?? await readModelHabits(), modelSelection)
      : effectiveRequest.messages;
    return {messages,signal:effectiveRequest.signal,modelSelection,contextInsight:{scene:'at'},
      ...(effectiveRequest.assertMemoryAccess !== undefined && { assertMemoryAccess: effectiveRequest.assertMemoryAccess }),
      callContext: { scene: 'at', role: effectiveRequest.role, phase: effectiveRequest.continuation ? 'continuation' : effectiveRequest.role,
        toolRound: 0, emptyResponseRetry: 0, ...effectiveRequest.callContext, requestId: effectiveRequest.callContext?.requestId ?? randomUUID() },
      ...(effectiveRequest.llmRetry ? { llmRetry: effectiveRequest.llmRetry } : {}),
      ...(effectiveRequest.generation?.maxOutputTokens===undefined?{}:{maxTokens:effectiveRequest.generation.maxOutputTokens}),
      ...(effectiveTemp===undefined?{}:{temperature:effectiveTemp}),
      ...(reasoningEffort===undefined?{}:{reasoningEffort}),
      ...(tools?.length?{tools,...(effectiveRequest.toolChoice!==undefined?{toolChoice:effectiveRequest.toolChoice}:{})}:{}),...outputFormat};
  };
  // Only the prepared first attempt shares a wire projection. Adapter retries
  // use new request objects, and must build their own request id and tail.
  const prepared = new WeakMap();
  function checkDispatch(input) {
    input.signal?.throwIfAborted();
    checkPlayDispatch({ assertMemoryAccess: input.assertMemoryAccess });
  }
  const complete = async request => {
    const input = prepared.get(request)?.input ?? await inputOf(request);
    checkDispatch(input);
    return model.transport.run(input);
  };
  function settlementRoom(input, contextWindow, provider) {
    const { maxAutoOutputTokens } = toolModelProfile(provider, input.modelSelection.model);
    const countInput = messages => estimateModelInput(messages.map(modelMessageRow), input.tools);
    const current = countInput(input.messages);
    const reserve = modelOutputLimit({ contextWindow, max_output_tokens: maxAutoOutputTokens }, current, input.maxTokens);
    // Provider preflight counts declarations, but not the forced choice or format.
    const control = { ...(input.toolChoice && { tool_choice: input.toolChoice }),
      ...(input.response_format && { response_format: input.response_format }), ...(input.text && { text: input.text }) };
    const available = contextWindow - reserve - (Object.keys(control).length ? estimateWorldBookTokens(JSON.stringify(control)) : 0);
    return { available, current, countInput };
  }
  return Object.freeze({
    async prepareInheritedSettlement({ request, restoreTurn, completeAlternative }) {
      if (!restoreTurn && !completeAlternative) return request;
      const profile = routeProfile(request.modelSelection);
      const input = await inputOf(request, profile);
      const contextWindow = await profile.contextWindow(request.signal);
      request.signal?.throwIfAborted();
      if (contextWindow == null || contextWindow <= INHERITED_AUX_MAX_TOKENS) {
        prepared.set(request, { input, profile });
        return request;
      }
      const { available, current, countInput } = settlementRoom(input, contextWindow, await profile.details());
      const complete = completeAlternative?.();
      const result = complete && countInput(complete) <= available
        ? { ...request, messages: complete }
        : restoreTurn && available > current ? restoreTurn(available, countInput) : request;
      prepared.set(result, { input: { ...input, messages: result.messages }, profile });
      return result;
    },
    async preparePreviousReply(request, previous) {
      // Price the actual route after any inherited restoration. Preserve the
      // selected base for the next route, correction or larger empty retry.
      const prior = prepared.get(request);
      const profile = prior?.profile ?? routeProfile(request.modelSelection);
      const input = prior?.input ?? await inputOf(request, profile);
      if (!prior) prepared.set(request, { input, profile });
      const contextWindow = await profile.contextWindow(request.signal);
      request.signal?.throwIfAborted();
      if (!Number.isSafeInteger(contextWindow) || contextWindow <= 0) return request;
      const provider = await profile.details();
      if (!provider && input.maxTokens === undefined) return request;
      const { available, current, countInput } = settlementRoom(input, contextWindow, provider);
      if (available <= current) return request;
      const result = projectPreviousReply(request, previous);
      if (result === request || countInput(result.messages) > available) return request;
      prepared.set(result, { input: { ...input, messages: result.messages }, profile });
      return result;
    },
    withModelTurn: operation => turns.run({}, operation), configuration, writerRoute,
    resolveWriterSelection: async explicit => selection(await writerRoute(explicit)),
    readModelHabits,
    async saveModelHabits(value) {
      const antiModelHabits = normalizeModelHabits(value);
      return habits.change(() => ({ value: { antiModelHabits }, result: { antiModelHabits } }));
    },
    async prepareUserMessage({ text, attachments, modelSelection }) {
      const route = await selection(await writerRoute(modelSelection)), catalog = await model.settings.readCatalog();
      if (catalog?.ok !== true) throw hostError(catalog?.code ?? 'MODEL_CATALOG_READ', '模型目录读取失败');
      const info = catalog.value.groups.find(row => row.id === route.provider)?.models.find(row => row.id === route.model);
      return vision.buildUserMessage({ text, attachments, modelInfo: info });
    },
    async isConfigured() { const value = await writerRoute(); return Boolean(value && await model.assertModelSelection(value)); },
    async resolveContextWindow({ modelSelection, signal } = {}) {
      signal?.throwIfAborted();
      const route = await selection(await writerRoute(modelSelection));
      return writerProfile(route).contextWindow(signal);
    },
    async writerCapacity(request) {
      const route = await selection(request.modelSelection);
      const profile = writerProfile(route);
      const contextWindow = await profile.contextWindow(request.signal);
      if (contextWindow == null) return null;
      const provider = request.tools?.length ? await profile.details() : undefined;
      const { protocol, maxAutoOutputTokens } = toolModelProfile(provider, route.model);
      const tools = modelToolsForApi(request.tools, protocol);
      return { contextWindow, outputTokens: request.generation?.maxOutputTokens, maxAutoOutputTokens,
        inputTokens: messages => estimateModelInput(applyModelHabits(messages, request.antiModelHabits, route).map(modelMessageRow), tools) };
    },
    async *stream(request) {
      const input=await inputOf(request);
      checkDispatch(input);
      const frame = objectReplyFrame(request, input);
      notePreviousReplyFrame(request, input);
      if(typeof model.transport.stream==='function'){
        let usage;
        for await(const event of model.transport.stream(input)){
          if (event.type === 'reasoning-delta' || event.type === 'reasoning') liveWriterPhase.getStore()?.('reasoning');
          if (event.type === 'tool-call') liveWriterPhase.getStore()?.('tool');
          if(event.type==='text-delta') {
            frame?.append(event.text);
            yield {type:'delta',text:event.text};
          }
          else if(event.type==='reasoning-delta'||event.type==='reasoning')yield {type:'reasoning',text:String(event.text??event.reasoning_content??'')};
          else if(event.type==='tool-call')yield {type:'tool_call',id:event.toolCall.id,name:event.toolCall.function.name,input:JSON.parse(event.toolCall.function.arguments)};
          else if(event.type==='usage')usage=event.usage;
          else if(event.type==='finish') {
            frame?.finish(event.reason.kind);
            yield {type:'finish',finishReason:event.reason.kind,usage:usage??{},
              ...(typeof event.reasoning_content==='string'&&event.reasoning_content?{reasoning_content:event.reasoning_content}:{})};
          }
          else throw hostError('MODEL_STREAM_INVALID','Agent模型端口返回未知流事件');
        }
      }else{
        const result=await model.transport.run(input);
        frame?.append(result.text ?? '');
        frame?.finish(result.finishReason ?? 'stop');
        const reasoning=typeof result.reasoning_content==='string'&&result.reasoning_content
          ? result.reasoning_content : (typeof result.reasoning==='string'&&result.reasoning ? result.reasoning : '');
        if(reasoning)yield {type:'reasoning',text:reasoning};
        if(result.text)yield {type:'delta',text:result.text};
        for(const call of result.tool_calls??[])yield {type:'tool_call',id:call.id,name:call.function.name,input:JSON.parse(call.function.arguments)};
        const finish = {type:'finish',finishReason:result.finishReason??'stop',usage:result.receipt?.usage??{},
          ...(reasoning?{reasoning_content:reasoning}:{})};
        if (result.finishReason == null) noteImplicitWriterStop(request, finish);
        yield finish;
      }
    },complete,
  });
}

export function createAgentTavernModelBackend02({dataRoot,model,dshRuntime='off',historyReview,onDshSession,onSettlementRouteDiagnostic,settlementMemberSnapshots=false,settlementTurnEvidence=false,compactRuleBudget=false}){
  const boundary=createAgentTavernGenerationBoundary02({dataRoot,model});
  const adapter=createAgentTavernGenerationAdapter({writerCapacity:boundary.writerCapacity,stream:boundary.stream,complete:boundary.complete,enableSelfInquiry:true,dshRuntime,historyReview,onDshSession});
  async function submit(request, onModelSelection, selectAfterRouting, previous) {
    const { settlementRequest: input } = request;
    const send = async routed => {
      const base = selectAfterRouting ? await selectAfterRouting(routed) : routed;
      const settlementRequest = previous ? await boundary.preparePreviousReply(base, previous) : base;
      onModelSelection?.(settlementRequest.modelSelection, settlementRequest.messages, settlementRequest.outputSchema, base.messages);
      return adapter.settle({ ...request, settlementRequest });
    };
    if (!input.syntaxRepair || input.submission !== undefined || input.toolChoice !== undefined || !input.outputSchema ||
        modelStructuredOutputSupport(input.modelSelection).tools?.chat !== 'enforced' || typeof model.settings?.read !== 'function') {
      return send(input);
    }
    const settings = await model.settings.read();
    if (!settings?.ok) throw hostError('MODEL_SETTINGS_READ', '所选模型协议读取失败');
    const protocol = settings.value.providers.find(row => row.id === input.modelSelection.provider)?.protocol;
    if (protocol !== 'openai-completions') return send(input);
    // Same correction budget and schema. Only the delivery channel changes; this tool never executes code.
    return send({ ...input, submission: 'tool',
      ...(input.syntaxToolMessage && { messages: input.messages.with(-1, input.syntaxToolMessage) }),
      toolChoice: { type: 'function', function: { name: 'submit_settlement' } } });
  }
  const onDiagnostic=async diagnostic=>{
    const directory=join(dataRoot,'rph-0.2');
    await fs.mkdir(directory,{recursive:true});
    await fs.appendFile(join(directory,'settlement-route-diagnostics.jsonl'),JSON.stringify({at:new Date().toISOString(),...diagnostic})+'\n');
    await onSettlementRouteDiagnostic?.(diagnostic);
  };
  return Object.freeze({isConfigured:boundary.isConfigured,resolveContextWindow:boundary.resolveContextWindow,prepareUserMessage:boundary.prepareUserMessage,
    readModelHabits:boundary.readModelHabits,saveModelHabits:boundary.saveModelHabits,
    withModelTurn: boundary.withModelTurn, resolveWriterSelection: boundary.resolveWriterSelection,
    actor:adapter.actor,summarize:adapter.summarize,
    previewWriterMessages({ messages, toolNames, inputIntent, modelSelection, habits }) {
      const tools = toolNames.map(name => ({ type: 'function', function: { name } }));
      const first = toolRoundRequest(messages, tools, 0, undefined, { inputIntent, modelSelection });
      return applyModelHabits(first.messages, habits, modelSelection);
    },
    async *writer(request) {
      // DSH 与普通工具循环都要先看到实际主笔，才能按正确供应商生成工具策略。
      const modelSelection = await boundary.writerRoute(request.modelSelection);
      const antiModelHabits = request.antiModelHabits ?? await boundary.readModelHabits();
      yield* adapter.writer({ ...request, modelSelection, antiModelHabits });
    },
    async settle({settlementRequest,signal,pack,session,modelSelection,mainModelSelection,maxJsonRetries,onModelSelection}){
      const previous = maxJsonRetries === 0 && previousReplyForSettlement(settlementRequest);
      // Independent suggestions carry cancellation on the call, not in their public scene.
      // The route loop and adapter both check the nested signal before each attempt.
      if (signal && signal !== settlementRequest.signal) {
        settlementRequest = { ...settlementRequest, signal: settlementRequest.signal
          ? AbortSignal.any([signal, settlementRequest.signal]) : signal };
      }
      settlementRequest.signal?.throwIfAborted();
      const explicit=modelSelection??settlementRequest.modelSelection;
      // 调用方显式路由不引入槽位文件读取前提；未指定时才读取配置。
      const configuration=explicit!=null?{}:await boundary.configuration(mainModelSelection);
      const perceptionOnly = settlementRequest.perceptionOnly === true;
      const optionsSlot = perceptionOnly && explicit == null ? resolveModelSlot(configuration, 'at.options') : null;
      const routes=perceptionOnly ? [{ route: explicit ?? optionsSlot.route, automatic: false }]
        : resolveAgentTavernSettlementRoutes(configuration,explicit);
      const inherited = !perceptionOnly && explicit == null && resolveModelSlot(configuration, 'at.settlement').source === 'main';
      const projected = !perceptionOnly && settlementMemberSnapshots === true ? projectSettlementForModel(settlementRequest) : settlementRequest;
      const reviewed = !perceptionOnly && settlementTurnEvidence === true && pack ? projectTurnEvidence(projected, packForSession(pack, session)) : projected;
      let effectiveSettlementRequest = reviewed, selectAfterRouting;
      if (perceptionOnly) {
        const options = projectPlayerOptionsForModel(reviewed);
        effectiveSettlementRequest = optionsSlot?.source === 'main' ? inheritedOptions(options) : options;
      } else if (inherited) {
        // Only one known route can restore the turn. Multiple routes share
        // the base selection unless syntax repair changes the correction tail.
        if (routes.length === 1) selectAfterRouting = routed =>
          boundary.prepareInheritedSettlement(selectInheritedSettlement(routed, { compactRuleBudget }));
        else if (reviewed.syntaxRepair) selectAfterRouting = routed => capSettlementRequestForInherited(routed, { compactRuleBudget });
        else effectiveSettlementRequest = capSettlementRequestForInherited(reviewed, { compactRuleBudget });
      } else if (compactRuleBudget) effectiveSettlementRequest = compactSettlementBudget(reviewed);
      if(routes.length===1){
        return submit({settlementRequest:{...effectiveSettlementRequest,modelSelection:routes[0].route},maxJsonRetries},onModelSelection,selectAfterRouting,previous);
      }
      // 自动路由原本只调用一次；其它路由继承调用方额度，0不能丢回适配器默认重试。
      return settleWithModelRoutes({settle:request=>{
        return submit({...request,maxJsonRetries:request.maxJsonRetries??maxJsonRetries},onModelSelection,selectAfterRouting,previous);
      },settlementRequest:effectiveSettlementRequest,routes,onDiagnostic});
    }});
}

// The author confirms the same text the AT turn will use, not a directory
// entry, avatar or an older, shadowed description.
export function atPlayerPersona(prefs) {
  const p = prefs?.userPersona;
  if (!p || typeof p !== 'object' || Array.isArray(p)) return null;
  const name = typeof p.name === 'string' && p.name.trim() ? p.name.trim() : undefined;
  const desc = playerBackground(p);
  return name || desc ? { ...(name ? { name } : {}), ...(desc ? { desc } : {}) } : null;
}

/** Thin production binding of the existing store, archive and writer/settlement engine. */
export async function createAgentTavernHost02({ dataRoot, workspaceId, stageFrames, backend, packs = examplePacks, restoredWorks = [], loadRegistered = false, writingPresets, cardLibrary, worldbookSelection,
  pluginsEnabled = process.env.RPH_PLUGINS === 'on', pluginDirectory, pluginLogger, pluginMarketFactory, playResearch, ejsRenderer = agentEjsRenderer,
  engineConfigFor, defaultPlayerName, embeddingProvider, semanticRetriever, deferHelperWorldbook = false, trialHudKeys, observeTrialState } = {}) {
  const watched = trialHudKeys && new Set(trialHudKeys);
  const engineConfig = createEngineConfigService({ dataRoot });
  const unconfigured = atTurnStartupOptions();
  const readTuning = engineConfigFor ? async scope => {
    const config = await engineConfigFor(scope);
    return config === undefined ? undefined : normalizeAtTuning(config.atTuning, unconfigured);
  } : async () => existsSync(join(dataRoot, 'rph-0.2', 'engine-config.json')) ? (await engineConfig.readAtTuning()).tuning : undefined;
  const displayConfig = engineConfigFor ?? (async () => {
    try { return JSON.parse((await readBoundFile(join(dataRoot, 'rph-0.2'), 'engine-config.json')).toString('utf8')); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  });
  const configGeneration = () => {
    if (engineConfigFor) return;
    try { return fileGeneration({ statSync }, join(dataRoot, 'rph-0.2', 'engine-config.json')); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  };
  const readUserPersona = (prefs = readPlayPrefs()) => atPlayerPersona(prefs);
  const readPlayPrefs = () => {
    try {
      const prefs = JSON.parse(readFileSync(join(dataRoot, 'rph-0.2', 'ui-prefs.json'), 'utf8'));
      if (prefs && typeof prefs === 'object' && !Array.isArray(prefs)) {
        if (Object.hasOwn(prefs, 'showActionChoices') && typeof prefs.showActionChoices !== 'boolean') prefs.showActionChoices = false;
        return prefs;
      }
    } catch (error) {
      if (error.code === 'ENOENT') return {};
    }
    return { showActionChoices: false };
  };
  const plugins = await createLocalPluginFlow({ enabled: pluginsEnabled, dataRoot, directory: pluginDirectory, logger: pluginLogger, marketFactory: pluginMarketFactory });
  const rows = new Map(), calls = new AsyncLocalStorage(); let closing = false, cardCapabilityGate;
  const vision = createPlayVisionInput();
  const helperSettingsFile = join(dataRoot, 'native', 'helper-extension-settings.json');
  let helperExtensionSettings = { variables: { global: {} } };
  try { helperExtensionSettings = JSON.parse(await fs.readFile(helperSettingsFile, 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  const saveHelperSettings = async value => {
    jsonData(value); await fs.mkdir(join(dataRoot, 'native'), { recursive: true });
    const pending = helperSettingsFile + '.' + randomUUID() + '.pending';
    await fs.writeFile(pending, JSON.stringify(value, null, 2)); await fs.rename(pending, helperSettingsFile);
    helperExtensionSettings = structuredClone(value);
  };
  const library = cardLibrary ?? createAgentTavernCardLibrary({ directory: join(dataRoot, 'native', 'agent-tavern-cards') });
  const versions = new Map(), versionKey = (id, version) => JSON.stringify([id, version]);
  const missing = () => { throw hostError('MODEL_NOT_CONFIGURED', '请供应Agent-Tavern主笔与结算模型端口'); };
  const check = () => { if (closing) throw hostError('HOST_02_RETIRED', 'Agent-Tavern正在关闭'); };
  const rowFor = (input, { cachedOnly = false } = {}) => {
    check(); const row = rows.get(input.workId);
    if (!row) throw hostError('PLAY_WORK_INVALID', 'Agent-Tavern作品未登记');
    if (!input.sessionId) return row;
    const id = leaf(input.sessionId);
    if (row.store.hasCurrentHead(id)) return row;
    for (const version of versions.values()) {
      if (version !== row && version.store.pack.id === input.workId && version.store.directory === row.store.directory &&
        version.store.hasCurrentHead(id)) return version;
    }
    if (cachedOnly) return undefined;
    const saved = readSessionHeader(sessionFile(row.store.directory, id));
    const key = versionKey(input.workId, saved.packVersion);
    if (!versions.has(key)) {
      const previous = library.readWork(input.workId).history.find(pack => pack.version === saved.packVersion);
      if (!previous) throw hostError('PLAY_WORK_VERSION_MISSING', '原局绑定的作品版本未登记');
      versions.set(key, createRow(previous, row.store.directory));
    }
    return versions.get(key);
  };
  const inWorkspace = session => {
    if (session.workspaceId !== workspaceId) throw hostError('PLAY_SESSION_INVALID', 'Agent-Tavern会话不属于本工作区');
    return session;
  };
  const read = (row, sessionId, expectedEpoch) => inWorkspace(row.store.read(sessionId, expectedEpoch));
  const capture = (row, sessionId) => {
    const saved = row.store.readSnapshot(sessionId);
    inWorkspace(saved.session);
    return saved;
  };
  const scopeFor = (row, session) => ({ workspaceId, runtimeId: 'agent-tavern', workId: row.store.pack.id,
    sessionId: session.sessionId, branchId: session.branchId });
  const scoped = (row, input, session = read(row, input.sessionId)) => {
    if (!isDeepStrictEqual(input.scope, scopeFor(row, session))) throw hostError('PLAY_SCOPE_INVALID', '操作不属于当前五维范围'); return session; };
  const controlsFor = (row, sessionId) => row.controls.get(sessionId) ?? { editor: null, confirmation: null };
  const publicActors = (row, value) => {
    if (value?.executed !== true || !Number.isSafeInteger(value.count) || value.count < 1 ||
      !Array.isArray(value.targets) || !value.targets.length || value.targets.some(id => !row.store.pack.characters.some(actor => actor.id === id))) return undefined;
    return { executed: true, count: value.count, targets: [...new Set(value.targets)] };
  };
  const savedActorReceipt = (row, session, record) => record?.state === 'terminal' && record.outcome === 'completed' &&
    record.binding?.sessionId === session.sessionId && record.binding.workId === row.store.pack.id ? record.actorReceipt : undefined;
  const actorsFor = (row, session, requestId) => {
    if (requestId !== undefined) return publicActors(row, savedActorReceipt(row, session, session.hostRequests?.[requestId])?.actors);
    if (row.controllers.has(session.sessionId) || row.narratives.has(session.sessionId) || session.pendingInput) return undefined;
    const turnId = session.turns.at(-1)?.id;
    if (!turnId) return undefined;
    const current = row.actorReceipts.get(session.sessionId);
    if (current?.turnId === turnId) return publicActors(row, current.actors);
    const saved = Object.values(session.hostRequests ?? {}).map(record => savedActorReceipt(row, session, record)).find(receipt => receipt?.turnId === turnId);
    return publicActors(row, saved?.actors);
  };
  const resolveMessage = (session, messageId) => {
    if (messageId === 'opening') return { turnId: null, role: 'assistant' };
    if (session.pendingInput && messageId === 'user-' + session.pendingInput.turnId) return { turnId: session.turns.at(-1)?.id ?? null, role: 'user', pending: true };
    const role = messageId?.startsWith('user-') ? 'user' : 'assistant', turnId = role === 'user' ? messageId.slice(5) : messageId;
    const turn = session.turns.find(turn => turn.id === turnId);
    if (!turn) throw hostError('TURN_NOT_FOUND', '没有此已保存楼层'); return { turn, turnId, role };
  };
  const outcome = (row, session, requestId, epoch) => {
    const saved = session.hostRequests?.[requestId];
    if (!saved) return { requestId, state: 'not-accepted' };
    if (saved.state === 'accepted') {
      const active = row.inflight.get(session.sessionId);
      return { requestId, runId: requestId, state: active?.requestId === requestId && active.epoch === epoch ? 'accepted' : 'unknown' };
    }
    const result = saved.result, binding = saved.binding;
    const completedFork = saved.state === 'terminal' && saved.outcome === 'completed' && binding?.method === 'fork' && binding.sessionId === session.sessionId
      && binding.workId === row.store.pack.id && isDeepStrictEqual(binding.scope, scopeFor(row, session))
      && result?.runtimeId === 'agent-tavern' && result.workId === row.store.pack.id && result.sourceSessionId === session.sessionId
      && typeof result.sessionId === 'string' && result.sessionId !== session.sessionId && typeof result.branchId === 'string'
      && typeof result.requiresRestart === 'boolean' && typeof result.checkpointIncluded === 'boolean';
    return { requestId, state: 'terminal', outcome: saved.outcome, ...(saved.error ? { error: { code:saved.error.code, message:saved.error.message, retryable:saved.error.retryable } } : {}),
      ...(completedFork ? { result: Object.fromEntries(['runtimeId','workId','sourceSessionId','sessionId','branchId','requiresRestart','checkpointIncluded']
        .map(key => [key, result[key]])) } : {}) };
  };
  function checkBranch(input, session) {
    if (input.branchId !== undefined && input.branchId !== session.branchId)
      throw hostError('PLAY_SCOPE_INVALID', '请求不属于当前分支');
  }
  // A second API call may generate from the just-appended player floor, never from
  // an arbitrary last message. Its request ID is fixed by the first receipt.
  function verifyPanelAppend(session, input) {
    const { afterRequestId, panelSource, templateId } = input.payload;
    const prior = session.hostRequests?.[afterRequestId];
    const binding = prior?.binding, receipt = prior?.panelReceipt;
    const message = session.commandMessages?.at(-1);
    if (prior?.state !== 'terminal' || prior.outcome !== 'completed' || binding?.method !== 'action' ||
        binding.actionId !== input.actionId || binding.workId !== input.workId || binding.sessionId !== input.sessionId ||
        binding.branchId !== input.branchId || binding.payload?.templateId !== templateId ||
        binding.payload.expectedRevision + 1 !== session.revision || !isDeepStrictEqual(receipt?.panelSource, panelSource) ||
        receipt?.appended !== true || receipt.generated !== false || receipt.triggerRequestId !== input.requestId ||
        message?.command !== 'send' || message.role !== 'user' || message.afterTurns !== session.turns.length ||
        message.revision !== session.revision || isReferenceCommand(message.text))
      throw hostError('AT_PANEL_SOURCE', '请在刚追加玩家消息的原面板请求回复');
  }
  function pendingStageRequest(row, session, requestId) {
    const record = session.hostRequests?.[requestId];
    if (record?.state !== 'accepted' || record.reviewed) return;
    const binding = record.binding, payload = binding?.payload;
    if (binding?.method !== 'action' || binding.actionId !== 'message:retry-stage' ||
        binding.workId !== row.store.pack.id || binding.sessionId !== session.sessionId ||
        binding.branchId !== undefined && binding.branchId !== session.branchId ||
        binding.scope !== undefined && !isDeepStrictEqual(binding.scope, scopeFor(row, session)) ||
        !['settlement', 'options'].includes(payload?.stage) || !payload.messageId) return;
    const active = row.inflight.get(session.sessionId);
    if (active?.requestId === requestId && active.epoch === row.store.readSnapshot(session.sessionId).epoch) return;
    return payload;
  }
  function unresolvedStages(row, session) {
    const result = [];
    for (const requestId of Object.keys(session.hostRequests ?? {})) {
      const payload = pendingStageRequest(row, session, requestId);
      if (!payload) continue;
      const latest = session.turns.at(-1);
      const message = payload.stage === 'options' ? '上次生成建议没有完整回执。可以直接输入下一句。'
        : latest?.id === payload.messageId && latest.settled ? '上次补算没有完整回执。当前楼的状态已记入，不要再次结算。'
        : '上次补算没有完整回执。请先核对存档状态和模型用量。';
      result.push({ requestId, runId: requestId, error: { code: 'AT_STAGE_OUTCOME_UNKNOWN', message, retryable: false } });
    }
    return result;
  }
  function inactiveTrackedSend(row, session, input, requestId) {
    const record = session.hostRequests?.[requestId];
    if (record?.state !== 'accepted' || record.trackSubmission !== true || record.binding?.method !== 'send') return;
    const scope = scopeFor(row, session);
    for (const source of [input, record.binding]) {
      if (source.workId !== scope.workId || source.sessionId !== scope.sessionId ||
          source.branchId !== undefined && source.branchId !== scope.branchId ||
          source.workspaceId !== undefined && source.workspaceId !== scope.workspaceId ||
          source.runtimeId !== undefined && source.runtimeId !== scope.runtimeId ||
          source.scope !== undefined && !isDeepStrictEqual(source.scope, scope)) return;
    }
    const active = row.inflight.get(session.sessionId);
    if (active?.requestId === requestId && active.epoch === row.store.readSnapshot(session.sessionId).epoch) return;
    return record;
  }
  // This is a way back to the receipt, not evidence that the writer committed a turn.
  function pendingSendNotice(row, session, input) {
    const requestId = session.pendingSubmission;
    if (input.requestId !== undefined || typeof requestId !== 'string' || !requestId.trim()) return;
    const record = inactiveTrackedSend(row, session, input, requestId);
    if (!record || record.reviewed) return;
    return { requestId, runId: requestId, error: { code: 'REQUEST_OUTCOME_UNKNOWN',
      message: '上次发送没有完整回执。请先核对本档的回复和模型用量，不要重复发送。', retryable: false } };
  }
  function canSubmitReply(binding) {
    return binding?.method === 'send' || binding?.method === 'action' &&
      ['message:confirm', 'original-ui:command'].includes(binding.actionId);
  }
  function submittedHere(session, requestId, record) {
    const last = session.turns.at(-1);
    if (!canSubmitReply(record?.binding) || last?.submitRequestId !== requestId) return false;
    if (record.turnId !== undefined) return record.turnId === last.id;
    if (record.binding.method === 'action') return !session.parent || hasBranchActionSubmission(session, last);
    if (record.state === 'accepted') {
      if (record.reviewed || last.id === record.priorTurnId) return false;
      if (!session.parent) return true;
      const { binding, priorTurnId, acceptedTurnCount, acceptedRevision } = record;
      if (!record.trackSubmission || session.pendingSubmission !== requestId || binding.workId !== session.packId ||
          binding.sessionId !== session.sessionId || binding.branchId !== undefined && binding.branchId !== session.branchId) return false;
      const previous = session.turns.at(-2);
      if (priorTurnId !== undefined)
        return acceptedTurnCount === undefined && acceptedRevision === undefined &&
          previous?.id === priorTurnId && previous.submitRequestId === requestId;
      // An unanchored second fork can retain the original user-floor anchor.
      // Inside that prefix only this send's actual start can prove an append.
      if (!Number.isSafeInteger(session.forkTurn) || session.forkTurn < 0) return false;
      if (acceptedTurnCount === undefined && acceptedRevision === undefined) return session.turns.length > session.forkTurn;
      return acceptedTurnCount === session.turns.length - 1 && acceptedTurnCount < session.forkTurn &&
        Number.isSafeInteger(acceptedRevision) && acceptedRevision >= 0 && last.revision > acceptedRevision &&
        (!previous || previous.submitRequestId !== requestId && previous.revision <= acceptedRevision);
    }
    // Older completed sends can lack a turnId. A failed send without proof
    // or an out-of-story inquiry cannot acquire one from an inherited reply.
    return record.outcome === 'completed' && !record.inquiry || record.error?.saveState === 'saved';
  }
  function evidence(row, session, requestId, result, query) {
    const saved = session.hostRequests?.[requestId];
    const last = session.turns.at(-1);
    const current = submittedHere(session, requestId, saved);
    let turnId = canSubmitReply(saved?.binding) ? saved.turnId ?? (current ? last.id : undefined) : undefined;
    // A lost action receipt need not block the next send. The older reply
    // still proves its own write, never the stage of the new last turn.
    if (!turnId && session.parent && saved?.binding.method === 'action' && canSubmitReply(saved.binding)) {
      turnId = session.turns.findLast(turn => turn.submitRequestId === requestId &&
        hasBranchActionSubmission(session, turn))?.id;
    }
    const pendingStage = current && (last.pendingArchive ? 'archive' : !last.settled ? 'settlement' : undefined);
    const reviewed = query && result.state === 'unknown' && session.pendingSubmission !== requestId &&
      inactiveTrackedSend(row, session, query, requestId)?.reviewed === true;
    return { ...(turnId ? { committed: true, turnId } : result.state === 'not-accepted' ? { committed: false } : {}),
      ...(reviewed && { reviewed: true }),
      ...(pendingStage && { pendingStage }),
      ...(typeof saved?.error?.modelInvoked === 'boolean' && {
        modelInvoked:saved.error.modelInvoked, saveState:saved.error.saveState }),
      ...(result.state === 'unknown' && (session.pendingSubmission === requestId || pendingStageRequest(row, session, requestId)) && { requiresReview: true }) };
  }
  const request = async (row, input, method, operation) => {
    const { session, epoch } = capture(row, input.sessionId);
    checkBranch(input, session);
    const previous = input.requestId && session.hostRequests?.[input.requestId];
    // 同号重读仍走原来的内容绑定；换号不能绕过尚未核清的同楼、同阶段。
    if (!previous && method === 'action' && input.actionId === 'message:retry-stage') {
      const payload = input.payload ?? {};
      for (const requestId of Object.keys(session.hostRequests ?? {})) {
        const prior = pendingStageRequest(row, session, requestId);
        if (prior && prior.messageId === payload.messageId && prior.stage === payload.stage)
          throw hostError('AT_STAGE_OUTCOME_UNKNOWN', '请先核对上次操作的结果，再决定是否重试。');
      }
    }
    if (method === 'send' || method === 'fork' || method === 'action' && input.actionId === 'message:confirm') {
      if (session.pendingSubmission && session.pendingSubmission !== input.requestId && !row.inflight.has(input.sessionId))
        throw hostError('REQUEST_OUTCOME_UNKNOWN', '请先读取并核对上次发送的结果');
    }
    if (!input.requestId) { // Original non-tracked callers keep their entry point, not a second concurrent writer.
      if (row.inflight.has(input.sessionId)) throw hostError('TURN_BUSY', '本会话已有已接纳操作');
      return operation();
    }
    const { sessionId, requestId } = input;
    requireText(requestId, '请求ID');
    // 附件仅当前请求持有；摘要保留原 requestId 内容冲突围栏，不把 base64 写入普通请求账本。
    const binding = { method, ...Object.fromEntries(Object.entries(input).filter(([key]) => !['requestId', 'runtimeId', 'signal', 'attachments', 'userContent'].includes(key))),
      ...(input.userContent ? { attachments: input.userContent.slice(1).map(block => ({ mimeType: block.image_url.url.slice(5, block.image_url.url.indexOf(';')),
        byteLength: Buffer.from(block.image_url.url.slice(block.image_url.url.indexOf(',') + 1), 'base64').length,
        contentDigest: createHash('sha256').update(block.image_url.url).digest('hex') })) } : {}) }; jsonData(binding);
    if (previous) {
      if (!isDeepStrictEqual(previous.binding, binding)) throw hostError('REQUEST_ID_CONFLICT', '同请求ID不能改变原操作');
      if (previous.state === 'accepted') {
        if (method === 'fork') throw hostError('REQUEST_OUTCOME_UNKNOWN', '原分叉请求尚未核明，禁止创建第二分支');
        const requestOutcome = outcome(row, session, requestId, epoch);
        return { ...await snapshot(row, session, requestId), requestOutcome };
      }
      if (previous.error) throw Object.assign(hostError(previous.error.code, previous.error.message),
        { saveState:previous.error.saveState ?? 'unknown', modelInvoked:previous.error.modelInvoked });
      if (previous.inquiry) return { ...await snapshot(row, session, requestId), inquiry: structuredClone(previous.inquiry) };
      if (previous.panelReceipt) return { ...await snapshot(row, session, requestId), commandReceipt: structuredClone(previous.panelReceipt) };
      return previous.result == null ? snapshot(row, session, requestId) : structuredClone(previous.result);
    }
    if (row.inflight.has(sessionId)) throw hostError('TURN_BUSY', '本会话已有已接纳操作');
    const prior = session.turns.at(-1);
    const receiptStart = { binding, state: 'accepted' };
    if (method === 'send') {
      receiptStart.trackSubmission = true;
      if (prior?.submitRequestId === requestId) receiptStart.priorTurnId = prior.id;
      else if (session.parent && Number.isSafeInteger(session.forkTurn) && session.turns.length < session.forkTurn) {
        receiptStart.acceptedTurnCount = session.turns.length;
        receiptStart.acceptedRevision = session.revision;
      }
    }
    const accepted = row.store.commitHostRequest(sessionId, requestId, receiptStart, epoch).session.hostRequests[requestId];
    row.inflight.set(sessionId, { requestId, epoch });
    let finish; const completed = new Promise(resolve => { finish = resolve; }); row.accepted.add(completed);
    const proof = () => {
      const current = row.store.readSnapshot(sessionId).session;
      const last = current.turns.at(-1);
      // A confirmation can also be an edit, and a panel may only fill a draft.
      if (last === undefined || last.id === prior?.id) return {};
      return submittedHere(current, requestId, accepted) ? { turnId: last.id } : {};
    };
    try {
      let result;
      try { result = await operation(epoch); }
      catch (error) {
        const saved = proof();
        // 无回执不等于未写入。保留 accepted 和待核对标记，原 ID 只读账，新 ID 等确认。
        if (method === 'send' && !saved.turnId && (error.unknown || error.committed || error.saveState === 'unknown')) throw error;
        const diagnostic = method === 'send' && modelInvoked() !== undefined ? { modelInvoked:modelInvoked(),
          saveState:saved.turnId || error.committed ? 'saved' : error.unknown ? 'unknown' : error.saveState ?? 'not-committed' } : {};
        Object.assign(error, diagnostic);
        row.store.commitHostRequest(sessionId, requestId, { binding: accepted.binding, ...saved, state: 'terminal', outcome: error.name === 'AbortError' ? 'cancelled' : 'failed',
          error: { code: typeof error.code === 'string' ? error.code : error.name, message: error.message, retryable: false, ...diagnostic } }, epoch);
        throw error;
      }
      // If recording success fails, the operation may already have committed. Leave it unknown.
      const receipt = row.actorReceipts.get(sessionId);
      row.store.commitHostRequest(sessionId, requestId, { binding: accepted.binding, ...proof(), state: 'terminal', outcome: 'completed',
        ...(result?.inquiry ? { inquiry: result.inquiry } : {}),
        ...(result?.commandReceipt?.panelSource && { panelReceipt: result.commandReceipt }),
        ...(receipt?.runId === requestId ? { actorReceipt: { turnId: receipt.turnId, actors: receipt.actors } } : {}),
        ...(method === 'fork' ? { result } : {}) }, epoch);
      return result;
    } finally { row.inflight.delete(sessionId); row.accepted.delete(completed); finish(); }
  };
  const panelIds = view => (view.authorPanels ?? []).map((panel, index) => `message-panel-${index}:${panel.sourceEntryId}`);
  // A display rule can match more than one floor. Record the actual projected
  // panel position, not just the template id used by legacy action dispatch.
  function rememberFrames(frames, value, index, view) {
    const message = value.messages[index];
    if (!stageFrames || value.cardSourceFamily !== 'legacy-workshop' || message?.role !== 'assistant' || !view?.authorPanels?.length) return;
    const panels = view.authorPanels.map(({ sourceEntryId, grouped, html }) => {
      if (typeof sourceEntryId !== 'string') return;
      if (grouped) return { sourceEntryId, frameStorage: 'group' };
      if (!sourceEntryId || !/^<iframe\b/i.test(html)) return;
      const rules = value.displayRules.filter(rule => rule.id === sourceEntryId);
      const [rule] = rules;
      if (rules.length !== 1 || rule.disabled || rule.enabled === false || rule.promptOnly ||
          !htmlAuthorPanelFences(rule.replaceString ?? rule.replacement ?? '').some(row => row.html === html)) return;
      const tag = /^<iframe\b((?:[^<>"']|"[^"]*"|'[^']*')*)>/i.exec(html);
      const attrs = tag && parseDisplayAttributes(tag[1]);
      const sandbox = attrs?.filter(([name]) => name === 'sandbox');
      if (sandbox?.length === 1 && sandbox[0][1].toLowerCase().split(/\s+/).includes('allow-scripts') &&
          attrs.some(([name]) => name === 'srcdoc')) return { sourceEntryId, frameStorage: 'literal' };
    });
    if (panels.some(Boolean)) frames.set(message.messageId, panels);
  }
  const messageDisplay = (row, value, index) => {
    const message = value.messages[index], lastMessageId = value.messages.length - 1;
    return projectMessageDisplay(message.displayText ?? message.text, {
      runtimeId: value.runtimeId, rules: value.displayRules, depth: lastMessageId - index, lastMessageId,
      templateProtocol: value.originalUi?.templateProtocol, cardTitle: row.store.pack.title, data: value.visualUi.snapshot.values,
    });
  };
  // Identity stays inside this host. Neither imported JSON nor a previous
  // snapshot can supply the provenance of this newly generated document.
  const generatedOpenings = new WeakSet();
  const publishPanelActions = (row, value, ids, openingHasPanels = false, history, openingView, frames) => {
    const first = value.messages[0], staged = value.stShellState?.displayOnly;
    if (first?.messageId === 'opening' && first.role === 'assistant') {
      const ui = value.originalUi, templates = ui?.templates ?? [];
      const matches = templates.filter(item => item.id === 'original-opening');
      const generated = matches.length === 1 && matches[0].placement === 'top' && generatedOpenings.has(matches[0]) ? matches[0] : null;
      const html = staged ? value.stShellState.display.find(view => view.id === first.messageId)?.html : openingView?.html;
      const menu = value.agentTavern;
      const sceneOpening = value.messages.length === 1 && menu.optionsSource !== 'disabled' && usesSceneSuggestions(row.store.pack);
      const draft = (generated || sceneOpening) && hasOpeningDraft(html);
      // The static reader already owns the whole document. Never retire an independent
      // declaration, script, form or a partial display-rule replacement by its ID alone.
      if (generated && staged && !openingHasPanels && draft && !generated.script && !generated.css &&
          !ui.literalOpeningRuleId && generated.html === (first.displayText ?? first.text) &&
          !isExecutableAuthorFragment(generated.html) && !/<(?:iframe|input|select|textarea|form)\b/i.test(generated.html) &&
          renderCardMarkdown(generated.html) === html) {
        ui.templates = templates.filter(template => template !== generated);
      } else if (generated && !staged && !openingHasPanels) first.openingTemplateId = generated.id;
      if (sceneOpening && (draft || templateHasActions(row.store.pack, templates,
          ui?.templateProtocol?.namespaced ? ui.templateProtocol.state : value.visualUi.snapshot.values,
          cardCapabilityGate?.isGranted(value.cardUiIdentity, 'card_iframe')))) {
        menu.optionsSource = 'author-panel';
        menu.suggestedActions = [];
      }
    }
    // Each row is bound to one work version. Never accept a display-rule ID as proof of a mounted panel.
    const revision = Number(value.revision);
    if (row.issuedHeads.get(value.sessionId) === revision) row.issuedPanels.set(value.sessionId, {
      branchId: value.memoryScope.branchId, revision, ids, history, frames, openingDepth: value.messages.length - 1,
      bottomIds: value.originalUi?.templates.filter(item => item.placement === 'bottom').map(item => item.id),
      openingIssued: value.originalUi?.templates.some(template => template.id === 'original-opening'),
    });
    if (ids.size || value.originalUi?.templates.length) value.actions.push({ actionId: 'original-ui:command', label: '原面板行动' });
    if (ids.size && value.helperReadState && !value.actions.some(action => action.actionId === 'original-helper:api'))
      value.actions.push({ actionId: 'original-helper:api', label: '原脚本保存' });
    return value;
  };
  const finishDisplay = (row, value, { session, openingView, pluginEdits } = {}) => {
    // The authenticated stage projects the same legacy rules as ST, after plugin
    // edits. Expanding them here too would turn their document sources into prose.
    if (stageFrames && cardCapabilityGate && value.cardSourceFamily === 'legacy-st')
      return { ...value, displayRules: value.displayRules.map(supplyPanelLibraries) };
    if (row.store.pack.stCompatibility && value.displayRules.some(rule => (rule.replaceString ?? rule.replacement ?? '').includes('<%')))
      return renderSnapshotDisplay(row, session ?? read(row, value.sessionId), value);
    const ids = new Set();
    if (!value.displayRules.length) {
      const view = openingView ?? (/<button\b/i.test(value.messages[0]?.text) && messageDisplay(row, value, 0));
      return publishPanelActions(row, value, ids, false, undefined, view);
    }
    const latest = value.messages.findLastIndex(message => message.role === 'assistant');
    const view = openingView ?? messageDisplay(row, value, 0);
    const frames = new Map();
    rememberFrames(frames, value, 0, view);
    const opening = panelIds(view);
    for (const id of opening) ids.add(id);
    if (latest > 0) {
      const lastView = messageDisplay(row, value, latest);
      rememberFrames(frames, value, latest, lastView);
      for (const id of panelIds(lastView)) ids.add(id);
    }
    return publishPanelActions(row, { ...value, displayRules: value.displayRules.map(supplyPanelLibraries) }, ids,
      opening.length > 0, latest > 1 ? { latest, pluginEdits } : undefined, view, frames);
  };
  const snapshot = (row, session, requestId, sendNotice) => {
    row.issuedHeads.set(session.sessionId, session.revision);
    row.history = atWindow(row.store, session);
    const { value, openingView } = snapshotData(row, session, requestId);
    if (sendNotice) (value.unresolvedRequests ??= []).push(sendNotice);
    return plugins ? value : finishDisplay(row, value, { session, openingView });
  };
  const renderSnapshotDisplay = async (row, session, value) => {
    const context = displayEjsContext(row.store.pack, session);
    const frames = new Map();
    const messages = [], panelRules = [], rules = value.displayRules, diagnostics = [...(value.displayDiagnostics ?? [])], ids = new Set();
    let openingView;
    for (const [index, message] of value.messages.entries()) {
      if (message.role !== 'assistant') { messages.push(message); continue; }
      const view = await projectMessageDisplayAsync(message.displayText ?? message.text, {
        runtimeId: 'agent-tavern', rules, depth: value.messages.length - index - 1,
        templateProtocol: value.originalUi?.templateProtocol, cardTitle: row.store.pack.title,
        userName: session.userName, data: value.originalUi?.templateProtocol?.namespaced ? {} : session.state,
        lastMessageId: value.messages.length - 1, panelKey: message.messageId,
        renderEjs: (source, ruleId) => requireAgentEjs(source, { ...context, message_id: index }, ejsRenderer,
          `display.${message.messageId}.${ruleId}`, 'display'),
      });
      messages.push({ ...message, displayText: view.displayText });
      rememberFrames(frames, value, index, view);
      for (const rule of view.displayRules)
        panelRules.push(rule.scope === 'host-ejs-display' ? rule : supplyPanelLibraries(rule));
      for (const id of panelIds(view)) ids.add(id);
      if (message.messageId === 'opening') openingView = view;
      for (const issue of view.diagnostics) diagnostics.push({ code: issue.code,
        message: issue.message ?? `显示规则未执行：${issue.code}`, ...(issue.id ? { ruleIds: [String(issue.id)] } : {}) });
      if (message.messageId === 'opening' && value.originalUi) {
        value.originalUi = { ...value.originalUi, templates: value.originalUi.templates.flatMap(template => {
          if (template.id !== 'original-opening') return [template];
          if (view.authorPanels?.length) return [];
          const rendered = { ...template, html: view.renderedText };
          if (generatedOpenings.has(template) && view.renderedText?.trim()) generatedOpenings.add(rendered);
          return [rendered];
        }) };
      }
    }
    return publishPanelActions(row, { ...value, messages, displayRules: [...rules.map(rule => ({ ...rule, disabled: true })), ...panelRules],
      ...(diagnostics.length ? { displayDiagnostics: diagnostics } : {}) }, ids, Boolean(openingView?.authorPanels?.length), undefined, openingView, frames);
  };
  const snapshotData = (row, session, requestId) => {
    const scope = { workspaceId, runtimeId: 'agent-tavern', workId: row.store.pack.id,
      sessionId: session.sessionId, branchId: session.branchId };
    const prefs = readPlayPrefs();
    const showActionChoices = prefs.showActionChoices !== false;
    const activePack = packForSession(row.store.pack, session);
    const publicInputs = visualInputs(activePack, session);
    const visual = projectVisualUi({ ...publicInputs, archive: row.memory.directory(session.sessionId), showActionChoices });
    // Capture the public state after template isolation, before host macros replace same-named keys.
    observeTrialState?.(scope, session.revision, visual.state);
    const hudDifferences = watched && visual.hudDifferences?.filter(item => watched.has(item.left) && watched.has(item.right));
    // Opening-specific state and an authored HUD are independent of the card's import family.
    const hudSource = activePack.ui.hud ? 'declared' : Object.keys(activePack.stateSchema).length ? 'state' : 'empty';
    const { chapter, beat } = currentNode(activePack, session);
    let choices = visual.options;
    if (showActionChoices && !choices.length && row.store.pack.actionCatalog) {
      if (!usesSceneSuggestions(row.store.pack)) choices = availableActions(row.store.pack, session.state).slice(0, 4);
      else if (!session.turns.length) choices = openingShortcuts;
    }
    const helperScripts = originalHelperScripts(row.store.pack);
    const displayDiagnostics = projectDisplayDiagnostics(row.store.pack);
    const temporary = row.narratives.get(session.sessionId);
    const actors = actorsFor(row, session, requestId);
    const latest = session.turns.at(-1);
    const optionsSource = showActionChoices ? latest?.optionsSource : 'disabled';
    const sceneCode = optionsSource === 'failed' ? latest.optionsFailure?.code : undefined;
    const userPersona = readUserPersona(prefs);
    const { user, char, persona } = displayHostMacros({ user: session.userName ?? userPersona?.name,
      char: row.store.pack.characters[0].name, persona: userPersona?.desc ?? '', messageVariables: false });
    const observed = row.settlements.get(session.sessionId);
    const pending = latest && row.engine.isSettling(session.sessionId, latest.id);
    const optionsBasis = pending && latest.settled && !latest.pendingArchive &&
      row.engine.optionsWaitFence(session.sessionId, latest.id, session.revision);
    if (optionsBasis) row.optionsWrites.set(session.sessionId, { before: optionsBasis });
    let settlement = observed?.turnId === latest?.id && observed?.stateCommitted === latest?.settled &&
      (observed?.failedRevision === undefined || observed.failedRevision === session.revision) ? observed : undefined;
    if (latest?.settlement) settlement = { ...publicSettlementFailure(latest.settlement, latest.id),
      memoryExcerpts: { status: 'none', registered: 0, entries: [], diagnostics: [] } };
    else if (latest?.pendingArchive) settlement = { turnId: latest.id, status: 'failed', stateCommitted: true,
      code: 'SETTLEMENT_ARCHIVE_PENDING', memoryExcerpts: settlement?.memoryExcerpts ??
        { status: 'failed', registered: 0, entries: [], diagnostics: [] } };
    else if (latest && !latest.settled && !pending && settlement?.failedRevision === undefined)
      settlement = { turnId: latest.id, status: 'failed', stateCommitted: false, code: 'SETTLEMENT_NOT_COMMITTED',
        memoryExcerpts: { status: 'none', registered: 0, entries: [], diagnostics: [] } };
    if (settlement?.failedRevision !== undefined) {
      const { failedRevision, ...diagnostic } = settlement;
      settlement = diagnostic;
    }
    const annotations = new Map(), targets = [];
    for (const turn of session.turns) {
      if (!turn.triggerOnly) targets.push({ messageId: 'user-' + turn.id, kinds: ['edit'] });
      const kinds = ['edit', 'regenerate', 'retry'];
      if (turn === latest) kinds.push('retry-stage');
      targets.push({ messageId: turn.id, kinds });
      if (turn.truncated || turn.settlementPartial || turn.settlement) annotations.set(turn.id, turn);
    }
    const projectedMessages = savedMessages(session).map(({ state, afterTurns, revision, command, compact, name, openingTemplateId, ...message }) => {
      const turn = annotations.get(message.messageId);
      // Standalone command fields and nested edits belong to the immutable save.
      const projected = command || message.revisions ? structuredClone(message) : message;
      if (turn?.truncated) Object.assign(projected, { finishReason: 'length', truncated: true });
      if (turn?.settlementPartial) projected.settlementPartial = { status: 'partial', fields: structuredClone(turn.settlementPartial.fields) };
      if (message.role === 'assistant' && /\{\{\s*(?:user|char|persona)\s*\}\}|<(?:user|char|bot)>/i.test(message.displayText ?? message.text))
        projected.displayText = expandHostMacros(message.displayText ?? message.text, { user, char, persona });
      if (command === 'comment') projected.role = 'system';
      if (turn?.settlement) projected.settlement = publicSettlementFailure(turn.settlement, message.messageId);
      return projected;
    });
    const { displayRules, cardOrigin, workshopSemantics, stCompatibility } = row.store.pack;
    const workshopRules = cardOrigin?.family === 'legacy-workshop' &&
      (workshopSemantics?.enabled || stCompatibility?.worldbook?.groupIsCategory);
    const projectedDisplayRules = displayRules.map(entry => {
      // Never accept a projection flag from a saved or imported card.
      let rule = entry;
      if (Object.hasOwn(rule, 'workshopScriptDollars')) {
        rule = { ...entry };
        delete rule.workshopScriptDollars;
      }
      const original = rule.replaceString ?? rule.replacement ?? '';
      const replacement = expandHostMacros(original, { user, char, persona });
      if (replacement === original && workshopRules && workshopCaptureDocument(entry, displayRules))
        return { ...rule, workshopScriptDollars: true };
      if (replacement === original) return rule;
      return { ...rule, ...(rule.replaceString !== undefined ? { replaceString: replacement } : { replacement }) };
    });
    const openingDepth = projectedMessages.length - 1;
    let literalOpeningRuleId;
    const originalUi = originalCardUi(row.store.pack, publicInputs.session, openingDepth, id => { literalOpeningRuleId = id; },
      template => generatedOpenings.add(template));
    let projectedOriginalUi = originalUi, openingView;
    if (originalUi.some(template => template.id === 'original-opening')) {
      const openingMsg = projectedMessages.find(m => m.messageId === 'opening');
      const openingSource = openingMsg ? (openingMsg.displayText ?? openingMsg.text ?? '') : '';
      // Preserve the reader’s fenced panels and the existing display-rule boundary.
      // Without display rules a bare document has no message-panel owner.
      const rawPanel = (projectedDisplayRules.length > 0 && htmlAuthorPanelFences(openingSource).length > 0) ||
        /(?:^|\n)```html[ \t]*\r?\n[\s\S]*?\n```[ \t]*(?:\r?\n|$)/i.test(openingSource);
      const generated = originalUi.find(template => generatedOpenings.has(template));
      const pack = row.store.pack, openings = session.openingMode === 'group' ? pack.groupOpenings : pack.openings;
      if (!rawPanel && generated && !generated.script && !generated.css && workshopRules &&
          openingSource === session.opening && openingSource === openings?.[session.openingIndex ?? 0]) {
        // Reconcile only a unique author's page with the actual workshop result.
        // The injected libraries and the stored card never pass through replace.
        const matches = projectedDisplayRules.flatMap((rule, index) => {
          if (rule !== pack.displayRules[index]) return [];
          const html = workshopOpeningDocument(rule, openingSource);
          return html && withOriginalUiLibraries({ html, script: '' }).html === generated.html ? [{ rule, index, html }] : [];
        });
        if (matches.length === 1) {
          const [{ rule, index, html }] = matches;
          if (projectedDisplayRules.filter(row => row.id === rule.id).length === 1)
            projectedDisplayRules[index] = { ...rule, replaceString: html, replacement: html };
        }
      }
      const checkReader = !rawPanel || generated && intactWorkshopOpening(row.store.pack, session, openingSource, generated);
      if (checkReader) openingView = projectMessageDisplay(openingSource, { runtimeId: 'agent-tavern',
        rules: projectedDisplayRules, depth: openingDepth, lastMessageId: openingDepth, cardTitle: row.store.pack.title,
        data: { ...visual.displayValues, user, char, persona, progress: visual.progress } });
      if (!checkReader || openingView.authorPanels?.length) {
        projectedOriginalUi = originalUi.filter(template => template.id !== 'original-opening');
      }
    }
    const unresolvedRequests = unresolvedStages(row, session);
    const helper = activePack.authorState?.namespaced ? projectHelperReadState(activePack, session) : undefined;
    const templateProtocol = projectTemplateProtocol(activePack, session, helper);
    const value = { runtimeId: 'agent-tavern', workId: row.store.pack.id, sessionId: session.sessionId, revision: String(session.revision), quoteReply: true,
      ...(unresolvedRequests.length && { unresolvedRequests }),
      ...(actors ? { actors } : {}),
      messages: projectedMessages,
      guides: structuredClone(session.guides ?? []), guideRevision: session.guideRevision ?? 0,
      actions: [{ actionId: 'guides:replace', label: '保存本局指导' }, ...(helperScripts.length || projectedOriginalUi.length || session.helperData ? [{ actionId: 'original-helper:api', label: '原脚本保存' }] : []), ...Object.entries({ edit: '编辑此楼', 'save-edit': '确认改写内容', 'cancel-edit': '取消编辑', regenerate: '重新生成此楼', retry: '重试此楼', 'retry-stage': '重试结算或建议行动', confirm: '确认操作', cancel: '取消操作' })
        .map(([kind, label]) => ({ actionId: 'message:' + kind, label }))], surface: null,
      messageMutation: { editor: controlsFor(row, session.sessionId).editor, confirmation: controlsFor(row, session.sessionId).confirmation, running: row.controllers.has(session.sessionId),
        targets },
      ...(session.pendingInput || controlsFor(row, session.sessionId).authorDraft !== undefined ? {
        pendingAction: { text: session.pendingInput?.text ?? controlsFor(row, session.sessionId).authorDraft } } : {}),
      generation: { state: temporary?.state ?? (row.controllers.has(session.sessionId) ? 'running' : 'idle'),
        runId: temporary?.runId ?? row.controllers.get(session.sessionId)?.runId ?? null,
        ...(temporary?.error ? { error: temporary.error } : {}) },
      ...(temporary ? { temporaryNarrative: { scope, runId: temporary.runId, state: temporary.state,
        text: temporary.preview?.text ?? '', sequence: temporary.sequence } } : {}),
      memoryScope: scope, displayRules: projectedDisplayRules,
      ...(displayDiagnostics.length ? { displayDiagnostics } : {}),
      cardUiIdentity: { workspaceId, runtimeId: 'agent-tavern', workId: row.store.pack.id, cardRevision: row.store.pack.version },
      cardSourceFamily: row.store.pack.cardOrigin?.family ?? 'native',
      ...(controlsFor(row, session.sessionId).commandReceipt ? { commandReceipt: controlsFor(row, session.sessionId).commandReceipt } : {}),
      ...(controlsFor(row, session.sessionId).commandNotification ? { commandNotification: controlsFor(row, session.sessionId).commandNotification } : {}),
      ...(helper || session.chatVariables || session.helperData || originalUi.length || helperScripts.length || row.store.pack.stCompatibility && row.store.pack.displayRules.some(rule => /\b(?:getVariables|getChatMessages|getAllVariables|replaceVariables|updateVariablesWith|setChatMessages|getWorldbook|getWorldbookNames|getCharWorldbookNames)\b/.test(rule.replaceString ?? rule.replacement ?? ''))
        ? { helperReadState: { ...(helper ?? projectHelperReadState(row.store.pack, session)), context: {
          sessionId: session.sessionId, revision: session.revision, characterName: row.store.pack.characters[0].name, userName: user,
          extensionSettings: structuredClone(helperExtensionSettings), scriptIds: helperScripts.map(script => script.id),
          worldbook: deferHelperWorldbook
            ? { name: row.store.pack.stCompatibility?.worldbook.name ?? row.store.pack.characters[0].name }
            : structuredClone(row.store.pack.stCompatibility?.worldbook ?? { entries: [] }),
        } } } : {}),
      ...(projectedOriginalUi.length || helperScripts.length || templateProtocol?.namespaced ? { originalUi: { scope,
        templates: projectedOriginalUi.map(template => {
          const keys = row.templateRoots.get(template.id);
          return keys ? { ...template, rootFields: [...keys] } : template;
        }),
        ...(literalOpeningRuleId && projectedOriginalUi.some(row => row.id === 'original-opening') ? { literalOpeningRuleId } : {}),
        ...(helperScripts.length ? { helperScripts } : {}),
        ...(templateProtocol ? { templateProtocol } : {}) } } : {}),
      visualUi: { snapshot: { scope, revision: session.revision,
        values: { ...atTemplateValues(visual.displayValues, { user, char, persona }, projectedOriginalUi), progress: visual.progress } }, surfaces: visual.surfaces },
      agentTavern: { scope, revision: String(session.revision), hudSource, ...(hudDifferences?.length && { hudDifferences }),
        outline: { actId: chapter.id, title: chapter.title,
        summary: beat.outline, step: session.progress.beat, total: chapter.beats.length },
        ...(optionsSource ? { optionsSource } : {}),
        ...(sceneCode === 'OPTIONS_SCENE_EMPTY' || sceneCode === 'OPTIONS_SCENE_UNVERIFIED'
          ? { optionsFailure: { code: sceneCode } } : {}),
        suggestedActions: choices.map((row, index) => ({ id: row.actionId ?? 'suggestion-' + index, label: row.label, text: row.input })),
        ...([...publicationNotices(row.store.pack, session.turns.at(-1)?.publicationAudit), ...(row.settingNotices.get(session.sessionId) ?? [])].length
          ? { publicationNotices: [...publicationNotices(row.store.pack, session.turns.at(-1)?.publicationAudit), ...(row.settingNotices.get(session.sessionId) ?? [])] } : {}) },
      ...(optionsBasis && { optionsPendingTurnId: latest.id }),
      ...(pending ? { settlementPendingTurnId: latest.id } : settlement ? { settlement: structuredClone(settlement) } : {}) };
    return { value, openingView: !value.originalUi?.templateProtocol ? openingView : undefined };
  };
  const panelsForAction = (row, session, templateId, predecessor) => {
    const issued = row.issuedPanels.get(session.sessionId);
    const current = issued?.branchId === session.branchId && (issued.revision === session.revision ||
      (predecessor !== undefined && issued.revision === predecessor));
    if (current && !issued.openingIssued && templateId === 'original-opening') return [];
    if (/^message-panel-\d+:.+$/u.test(templateId))
      return current && issuedMessagePanel(row, session, issued, templateId) ? [{ id: templateId }] : [];
    const { pack } = row.store;
    return originalCardUi(pack, visualInputs(pack, session).session, current ? issued.openingDepth : savedMessages(session).length - 1);
  };
  const issuedMessagePanel = (row, session, issued, id) => {
    if (issued.ids.has(id)) return true;
    if (!issued.history) return false;
    // Old clients send no floor number. Only an explicit history action pays for checking older assistant floors.
    const { value } = snapshotData(row, session);
    for (let index = issued.history.latest - 1; index > 0; index--) {
      const message = value.messages[index];
      if (message.role !== 'assistant') continue;
      const edit = issued.history.pluginEdits?.get(message.messageId);
      if (edit !== undefined) message.displayText = edit;
      if (panelIds(messageDisplay(row, value, index)).includes(id)) return true;
    }
    return false;
  };
  const closeRow = async row => { await row.engine.close(); await Promise.allSettled([...row.accepted]); row.memory.close(); };
  const writerRequest = request => {
    // The engine already composed the persona, including host macros. Forward
    // only this generation's metadata; never add a second copy to its messages.
    const { userContent, researchScope, userPersona, ...selection } = calls.getStore() ?? {};
    let messages = request.messages;
    if (userContent && Array.isArray(messages)) {
      messages = structuredClone(request.messages);
      const at = messages.findLastIndex(message => message.role === 'user');
      if (at >= 0) messages[at].content = [{ type: 'text', text: messages[at].content }, ...userContent.slice(1)];
    }
    const research = researchScope && playResearch?.tools(researchScope, request.signal);
    const enabled = research && Object.keys(research).length > 0;
    if (enabled) {
      messages = messages.slice();
      const at = messages.findLastIndex(message => message.role === 'user');
      messages.splice(at < 0 ? messages.length : at, 0, { role:'system', content:PLAY_RESEARCH_PROMPT });
    }
    return { ...request, ...selection, pluginFlowOwned: true,
      ...(enabled && { tools:{ ...request.tools, ...research } }),
      ...(userPersona?.name ? { userName: userPersona.name } : {}),
      ...(userPersona?.desc ? { userPersonaDesc: userPersona.desc } : {}),
      ...(messages !== request.messages ? { messages } : {}) };
  };
  const createRow = (pack, directory) => {
    const originalUi = originalCardUi(pack);
    const issuedPanels = new Map(), optionsWrites = new Map();
    const card = { workspaceId, runtimeId: 'agent-tavern', workId: pack.id, cardRevision: pack.version };
    const authorActionsAvailable = ({ sessionId, branchId, state }) => {
      const issued = issuedPanels.get(sessionId);
      return issued?.branchId === branchId && !!issued.bottomIds?.length &&
        templateHasActions(pack, originalUi.filter(item => issued.bottomIds.includes(item.id)), state,
          cardCapabilityGate?.isGranted(card, 'card_iframe'));
    };
    const store = createSessionStore({ directory, pack, sqlite: process.env.RPH_AT_SQLITE !== '0' });
    copyOpeningSource(pack, store.pack);
    const memory = createAgentTavernMemory({ filename: join(directory, 'memory-v2.sqlite'), store });
    const coldHistory = process.env.RPH_AT_COLD_HISTORY !== '0';
    const sessionOptionsFor = async session => {
      const prefs = readPlayPrefs();
      const { userPersona = readUserPersona(prefs) } = calls.getStore() ?? {};
      const generation = configGeneration();
      const personaOptions = {
        authorActionsAvailable: () => authorActionsAvailable(session),
        platformSuggestionsAllowed: () => {
          const current = readPlayPrefs();
          return current.showActionChoices !== false && generation === configGeneration() &&
            isDeepStrictEqual(readUserPersona(current), userPersona);
        },
        ...(userPersona?.name ? { userName: userPersona.name } : {}),
        ...(userPersona?.desc ? { userPersonaDesc: userPersona.desc } : {}),
      };
      const tuning = await readTuning(scopeFor({ store }, session));
      // The original ST writer owns in-scene dialogue, unless this work explicitly isolates its actors.
      const dialogueInquiry = !pack.stCompatibility || pack.writerIsolation === true;
      if (tuning === undefined) return {
        ...personaOptions, ...unconfigured, dialogueInquiry,
        ...(prefs?.showActionChoices === false && { actionSuggestions: false }),
        // Direct native packs bypass card intake, which enables lookup even before the first settings save.
        ...(!pack.stCompatibility && pack.worldbook.length > 0 && pack.settingInjection === undefined && { settingInjection: {} }),
      };
      const options = {
        ...personaOptions, dialogueInquiry,
        actionSuggestions: prefs?.showActionChoices === false ? false : tuning.actionSuggestions,
        sceneTimeCues: tuning.sceneTimeCues,
        earlyHistory: tuning.earlyHistory,
        stableWriterPrefix: tuning.stableWriterPrefix,
        ...(!session.turns.length && session.enginePreset === undefined ? { enginePreset: {
          playerControlMode: tuning.playerControlMode, antiRepetitionLevel: tuning.antiRepetitionLevel, directorMode: tuning.directorMode,
          ...(tuning.stylePresetItems.length ? { writingPreset: tuning.stylePresetItems } : {}) } } : {}),
        hotPush: tuning.hotPush,
        toolResultPruning: tuning.toolResultPruning,
        settingInjection: { ...pack.settingInjection, staticLoreCooldownTurns: tuning.staticLoreCooldownTurns },
        ...(tuning.defaultMaxOutputTokens == null ? {} : { writerMaxTokens: tuning.defaultMaxOutputTokens }),
        historyCompaction: { thresholdRatio: tuning.autoCompactionThreshold },
        ...(tuning.semanticRetrieval.enabled ? { embeddingProvider, semanticRetriever,
          ...(!embeddingProvider && !semanticRetriever ? { settingRecallTrace: { mode: 'lexical',
            fallbackReason: 'semanticRetrieval 已开启，但宿主未提供 embeddingProvider 或 semanticRetriever' } } : {}) } : {}),
      };
      if (tuning.styleRecall.enabled) {
        const mode = tuning.styleRecall.mode;
        if (mode === 'opening') options.styleRecall = { enabled: true, source: 'opening' };
        else if (mode === 'fixed' && pack.styleRecall?.reference)
          options.styleRecall = { enabled: true, reference: pack.styleRecall.reference };
        else if (mode === 'dynamic-scene' && pack.styleRecall?.snippets?.length)
          options.styleRecall = { enabled: true, mode, snippets: pack.styleRecall.snippets };
        else {
          options.styleRecall = { enabled: false };
          options.styleRecallTrace = { mode, available: false, reason: mode === 'fixed' ? '作品未提供 reference 样文' : '作品未提供 snippets 样文库' };
        }
        if (options.styleRecall.enabled && mode !== 'dynamic-scene') options.styleRecallTrace = { mode, available: true };
      }
      return options;
    };
    const engine = createAgentTavernEngine({ store, memory, plugins, writingPresets, worldbookSelection, ejsRenderer,
      coldHistory, sessionOptionsFor, independentSuggestions: true, streamDisplay: false,
      onAutomaticOptionsWrite(before, updated) {
        // Object identity ties this one transition to a published waiting head.
        if (optionsWrites.get(before.sessionId)?.before !== before) return;
        optionsWrites.set(before.sessionId, { before, after: store.generationFence(updated), turnId: updated.turns.at(-1).id });
      },
      async resolveSuggestionScene(input) {
        if (pluginsEnabled !== false && await plugins?.hasMessagePostprocessor() !== false) throw sceneFailure();
        const scene = await display.suggestionScene({ ...input, pack, cardIdentity: card, scope: scopeFor({ store }, input.session) });
        return { text: scene.text, current: () => scene.current() &&
          (pluginsEnabled === false || plugins?.messagePostprocessingIdle() === true) };
      },
      ...(typeof backend?.resolveContextWindow === 'function' ? {
        resolveContextWindow: request => backend.resolveContextWindow({ ...request, modelSelection: calls.getStore()?.modelSelection }) } : {}),
      writer: request => typeof backend?.writer === 'function' && typeof backend?.settle === 'function' ? backend.writer(writerRequest(request)) : missing(),
      ...(typeof backend?.actor === 'function' ? { actor: request => backend.actor({ ...request, modelSelection: calls.getStore()?.modelSelection, ...(calls.getStore()?.temperature === undefined ? {} : { temperature: calls.getStore().temperature }) }) } : {}),
      ...(typeof backend?.summarize === 'function' ? { summarize: ({ request, ...rest }) => backend.summarize({ ...rest,
        request: { ...request, mainModelSelection: calls.getStore()?.modelSelection } }) } : {}),
      settle: request => typeof backend?.settle === 'function' ? backend.settle({ ...request,
        mainModelSelection: calls.getStore()?.modelSelection,
        ...(request.settlementRequest.perceptionOnly || calls.getStore()?.settlementModelSelection == null ? {} : { modelSelection: calls.getStore().settlementModelSelection }) }) : missing() });
    return { store, memory, engine, coldHistory, sessionOptionsFor, originalUi, templateRoots: atTemplateRootFields(store.pack, originalUi),
      settingNotices: new Map(), controllers: new Map(), narratives: new Map(), progress: new Map(), actorReceipts: new Map(), referenceViews: new Map(), settlements: new Map(), controls: new Map(), inflight: new Map(), accepted: new Set(), issuedHeads: new Map(), issuedPanels, optionsWrites };
  };
  try {
    const existing = new Set(loadRegistered ? library.registeredIds() : []);
    const ids = new Set([...packs.map(pack => pack.id), ...existing, ...restoredWorks.map(row => row.workId)]);
    for (const id of ids) {
      const restored = restoredWorks.find(row => row.workId === id);
      const registered = existing.has(id) ? library.readWork(id) : library.registerPack({
        pack: restored?.work ?? packs.find(pack => pack.id === id),
        directory: restored?.directory ?? join(dataRoot, 'native', 'agent-tavern', leaf(id)) });
      const pack = registered.pack, directory = await checkedPath(registered.directory);
      await fs.mkdir(directory, { recursive: true });
      const row = createRow(pack,directory); rows.set(pack.id, row); versions.set(versionKey(pack.id, pack.version), row);
    }
  } catch (error) { await Promise.allSettled([...rows.values()].map(closeRow)); await plugins?.close(); throw error; }
  const adoptCurrent = work => {
    const key = versionKey(work.workId, work.pack.version);
    if (!versions.has(key)) versions.set(key, createRow(work.pack, work.directory));
    rows.set(work.workId, versions.get(key));
  };
  const updateWorkshopCard = async ({ workId, expectedRevision, pack }) => {
    rowFor({ workId });
    const owners = [...versions.values()].filter(row => row.store.pack.id === workId);
    if (owners.some(row => row.controllers.size || row.accepted.size || row.inflight.size))
      throw hostError('TURN_BUSY', '请等此作品输出完成再保存字段');
    let prepared;
    try {
      const saved = library.replacePack({ workId, expectedRevision, pack,
        beforeCommit: next => { prepared = createRow(next.pack, next.directory); } });
      if (prepared) {
        versions.set(versionKey(workId, saved.pack.version), prepared);
        rows.set(workId, prepared);
      }
      return saved;
    } catch (error) {
      if (prepared) {
        try { await closeRow(prepared); } catch (closeError) { error.closeError = closeError; }
      }
      throw error;
    }
  };
  const editingOwner = createScopedNativeEditingOwner({
    assertAuthorized: scope => !closing && scope.runtimeId === 'agent-tavern' && rows.has(scope.workId),
    read: scope => {
      const work = library.readWork(scope.workId); adoptCurrent(work);
      const row = scope.sessionId ? rowFor(scope) : null, session = row ? read(row, scope.sessionId) : null;
      const version = session?.turns.at(-1)?.cardVersion;
      const executedPack = version && version !== row.store.pack.version ? work.history.find(pack => pack.version === version) : row?.store.pack;
      const worldbookDiagnostics = session ? projectWorldbookExecutionDiagnostics({ pack: executedPack, session }) : undefined;
      const stateKeyDriftDiagnostics = session ? projectStateKeyDriftDiagnostics({ session }) : undefined;
      return { revision: work.revision, native: work.pack, ...(worldbookDiagnostics ? { worldbookDiagnostics } : {}),
        ...(stateKeyDriftDiagnostics ? { stateKeyDriftDiagnostics } : {}) };
    },
    commit: ({ scope, expectedRevision, native }) => updateWorkshopCard({ workId: scope.workId, expectedRevision,
      pack: alignWorkshopAtWorldbook(rows.get(scope.workId).store.pack, native) }),
  });
  const nativeEditing = createNativeEditingService({ owner: editingOwner });
  function readBoundWorldbook({ scope, cardRevision, name }) {
    const row = rowFor(scope), { pack } = row.store;
    scoped(row, { scope }, inWorkspace(row.store.readHead(scope.sessionId)));
    const card = { workspaceId, runtimeId: 'agent-tavern', workId: pack.id, cardRevision: pack.version };
    if (cardRevision !== card.cardRevision || !name || name !== (pack.stCompatibility?.worldbook.name ?? pack.characters[0].name))
      throw hostError('ST_API_SCOPE', '当前作品或世界书绑定已变化');
    if (!cardCapabilityGate?.isGranted(card, 'card_iframe'))
      throw hostError('CUSTOM_UI_CAPABILITY_DENIED', '原面板授权已失效');
    return safeBoundBookEntries(projectHelperWorldbook(pack.stCompatibility?.worldbook, pack.characters[0].name).entries);
  }
  const display = createAtCardDisplay({ rowFor, stageFrames, dataRoot, displayConfig, getGate: () => cardCapabilityGate,
    publishPanelActions, readBoundWorldbook, ejsEnabled: typeof ejsRenderer?.render === 'function',
    messageFrameFor({ scope, expectedRevision, cardRevision, messageId, panelIndex, sourceEntryId }) {
      const owner = rowFor(scope), { store, issuedPanels } = owner;
      const { sessionId, branchId } = scope, issued = issuedPanels.get(sessionId);
      if (!issued?.frames || issued.branchId !== branchId || String(issued.revision) !== expectedRevision ||
          store.pack.cardOrigin?.family !== 'legacy-workshop' || store.pack.version !== cardRevision) return;
      const head = scoped(owner, { scope }, inWorkspace(store.readHead(sessionId)));
      if (head.revision !== issued.revision) return;
      if (!issued.frames.has(messageId) && issued.history) {
        const { value } = snapshotData(owner, read(owner, sessionId));
        const index = value.messages.findIndex(row => row.messageId === messageId);
        if (index > 0 && index < issued.history.latest && value.messages[index].role === 'assistant') {
          const edit = issued.history.pluginEdits?.get(messageId);
          if (edit !== undefined) value.messages[index].displayText = edit;
          rememberFrames(issued.frames, value, index, messageDisplay(owner, value, index));
        }
      }
      const panel = issued.frames.get(messageId)?.[panelIndex];
      if (!panel || panel.sourceEntryId !== sourceEntryId) return;
      const cardIdentity = { workspaceId, runtimeId: 'agent-tavern', workId: store.pack.id, cardRevision };
      return { scope, cardIdentity, store, revision: issued.revision, panelSources: issued.frames,
        issued() {
          const latest = issuedPanels.get(sessionId);
          if (closing || owner.issuedHeads.get(sessionId) !== issued.revision || latest?.branchId !== branchId) return false;
          const source = latest.frames?.get(messageId)?.[panelIndex];
          return source?.sourceEntryId === sourceEntryId && source.frameStorage === panel.frameStorage;
        } };
    },
    displayRenderer(row, value) {
      let context;
      return (source, ruleId, index) => {
        context ??= displayEjsContext(row.store.pack, read(row, value.sessionId));
        return requireAgentEjs(source, { ...context, message_id: index }, ejsRenderer,
          `display.${value.messages[index].messageId}.${ruleId}`, 'display');
      };
    },
  });
  function requiredTurnPending(row, saved) {
    const last = saved.turns.at(-1);
    return last && (!last.settled || last.pendingArchive || (row.engine.isSettling(saved.sessionId, last.id) &&
      !row.engine.optionsWaitFence(saved.sessionId, last.id, saved.revision)));
  }
  function savePanelVariables(row, saved, controls, input, payload) {
    const scope = scopeFor(row, saved);
    requireText(input.requestId, '请求ID');
    if (input.runtimeId !== scope.runtimeId || input.workId !== scope.workId || input.branchId !== scope.branchId)
      throw hostError('PLAY_SCOPE_INVALID', '面板不属于当前作品和分支');
    const { domain, mode, value, expectedRevision, panelSource, messageId } = payload;
    if (!['chat', 'message'].includes(domain)) throw hostError('ST_COMMAND_SCOPE', '仅允许本档聊天和楼层变量');
    fields(payload, ['domain', 'mode', 'value', 'expectedRevision', 'panelSource', ...(domain === 'message' ? ['messageId'] : [])]);
    if (!object(value) || !['merge', 'replace'].includes(mode)) throw hostError('ST_COMMAND_INPUT', '请提供变量对象及写入方式');
    if (expectedRevision !== saved.revision) throw hostError('REVISION_STALE', '变量所属存档已更新，请重新读取');
    if (saved.pendingSubmission || saved.pendingInput || controls.editor || controls.confirmation || requiredTurnPending(row, saved))
      throw hostError('TURN_BUSY', '请先完成当前回合或消息操作');
    const { messageIds: issued } = display.verifyPanelSource(scope, saved.revision, panelSource);
    const operation = { kind: 'variables', type: domain, variables: value };
    let previous = saved.chatVariables ?? {};
    if (domain === 'message') {
      if (!Number.isSafeInteger(messageId) || messageId < 0 || messageId >= issued.length)
        throw hostError('ORIGINAL_UI_MESSAGE_SCOPE', '目标楼层不存在');
      const [target] = savedMessages(saved, { from: messageId, to: messageId });
      if (!target || target.command === 'comment' || target.messageId !== issued[messageId])
        throw hostError('ORIGINAL_UI_MESSAGE_SCOPE', '目标楼层已变化或不可见');
      operation.message_id = messageId;
      previous = { ...saved.helperData?.messages?.[target.messageId] };
      // A helper-only merge must not resubmit or initialize the checkpoint.
      if (Object.hasOwn(value, 'stat_data')) {
        if (row.store.pack.authorState?.namespaced)
          throw hostError('ORIGINAL_HELPER_WRITE_SCOPE', '楼层面板不能代写其他面板的变量');
        previous.stat_data = target.state;
      } else delete previous.stat_data;
    }
    if (mode === 'merge') operation.variables = mergeStVariables(previous, value);
    const updated = row.store.saveHelper(saved.sessionId, operation, row.store.generationFence(saved));
    row.engine.retireOptions(saved.sessionId);
    row.memory.syncSession(saved.sessionId, row.store.fence(saved.sessionId), { incremental: true });
    return { status: 'applied', revision: updated.revision, domain };
  }
  const api = {
    projectCardDisplay: display.projectCardDisplay, stage: display.stage, panelResourceOwner: display.panelResourceOwner,
    async inspectDryRun(input, { compare = false } = {}) {
      const { scope, expectedRevision, text } = input;
      const { runtimeId, workId, sessionId } = scope;
      const row = rowFor(scope, { cachedOnly: true });
      if (!row) throw hostError('PLAY_SCOPE_INVALID', '请先打开当前存档');
      const session = scoped(row, { scope, sessionId }), fence = row.store.generationFence(session);
      const checkSnapshot = () => {
        check();
        if (row.inflight.has(sessionId) || row.controllers.has(sessionId) || session.pendingSubmission)
          throw hostError('TURN_BUSY', '请等待当前操作完成再预览');
        if (String(session.revision) !== expectedRevision || !row.store.isCurrent(fence))
          throw hostError('REVISION_STALE', '存档已变化，请重新读取后预览');
      };
      checkSnapshot();
      const pack = row.store.pack;
      if (compare && input.cardRevision !== pack.version) throw hostError('REVISION_STALE', '作品版本已变化，请重新打开');
      const { stableWriterPrefix, sceneTimeCues, settingInjection, writerMaxTokens, historyCompaction,
        hotPush, styleRecall, userPersonaDesc, toolResultPruning, enginePreset } = await row.sessionOptionsFor(session);
      const preset = await writingPresets?.read({ work: pack, scope });
      const configured = !backend?.isConfigured || await backend.isConfigured();
      const contextWindow = configured ? await backend?.resolveContextWindow?.({ sessionId }) : undefined;
      const habits = compare ? undefined : await backend?.readModelHabits?.();
      const selection = configured && !compare ? await backend?.resolveWriterSelection?.() : undefined;
      checkSnapshot();
      const archive = row.memory.archiveFor(sessionId), perspective = archive.perspective();
      const options = { pack, session, input: text, contextWindow, coldHistory: row.coldHistory,
        stableWriterPrefix, sceneTimeCues, settingInjection, writerMaxTokens, historyCompaction,
        hotPush, styleRecall, userPersonaDesc, toolResultPruning,
        enginePreset: session.turns.length && !session.enginePreset ? ENGINE_PRESET_DEFAULTS : enginePreset,
        writingPreset: preset?.preset, writingPresetExplicit: preset?.explicit,
        worldbookSelection: typeof worldbookSelection === 'function' ? worldbookSelection(session) : worldbookSelection,
        // Rebuild the same default AT perspective in RAM, without binding the live archive to the preview.
        memorySnapshot: row.memory.snapshotSaved([sessionId]), memoryContext: {} };
      const inspect = worldbook => inspectWriter(worldbook === undefined ? options : { ...options,
        pack: { ...pack, stCompatibility: { ...pack.stCompatibility, worldbook } } });
      const result = compare ? await compareAt(input, packForSession(pack, session), session,
        cardCapabilityGate?.project({ workspaceId, runtimeId, workId, cardRevision: pack.version }), inspect) : await inspect();
      checkSnapshot();
      if (!isDeepStrictEqual(perspective, archive.perspective())) throw hostError('MEMORY_CONTEXT_STALE', '记忆视角已变化');
      if (compare) return result;
      const { toolNames, inputIntent, ...preview } = result;
      const { messages, tools } = calls.run({ researchScope: { runtimeId, workId, sessionId } },
        () => writerRequest({ messages: preview.messages }));
      return { ...preview, scope, revision: expectedRevision, messages: backend?.previewWriterMessages
        ? backend.previewWriterMessages({ messages, toolNames: [...toolNames, ...Object.keys(tools ?? {})], inputIntent,
          modelSelection: selection, habits }) : messages };
    },
    readDiagnostics(input) {
      const row = rowFor(input), session = input.scope === undefined ? read(row, input.sessionId) : scoped(row, input);
      const turn = session.turns.at(-1);
      const direction = turn?.settled ? visibleTurnDirection(row.store.pack, session, turn) : null;
      return structuredClone({ scope: scopeFor(row, session), revision: session.revision, turnId: turn?.id ?? null,
        dependencyHealth: projectDependencyHealth(row.store.pack),
        enginePreset: session.enginePreset ?? (session.turns.length ? ENGINE_PRESET_DEFAULTS : row.store.pack.enginePreset ?? ENGINE_PRESET_DEFAULTS),
        ...(turn?.settingRecallTrace ? { settingRecallTrace: turn.settingRecallTrace } : {}),
        hotPushLoreIds: turn?.hotPushLoreIds ?? [], ...(turn?.styleRecallTrace ? { styleRecallTrace: turn.styleRecallTrace } : {}),
        ...(turn?.directorTrace ? { directorTrace: turn.directorTrace } : {}),
        ...(direction ? { turnDirection: direction.turnDirection } : {}),
        predictedLoreIds: direction?.predictedLoreIds ?? [] });
    },
    agentStoreFor(input, options) {
      if (options?.cachedOnly) return rowFor(input, options)?.store;
      const row = input.sessionId && existsSync(sessionFile(rowFor({ workId: input.workId }).store.directory, leaf(input.sessionId)))
        ? rowFor(input) : rowFor({ workId: input.workId });
      return row.store;
    },
    async retireSession(input) {
      display.retire(input.sessionId);
      for (const row of new Set(versions.values())) {
        if (row.store.pack.id !== input.workId) continue;
        await row.engine.flush(input.sessionId, { history: 'cancel' });
        await Promise.allSettled([...row.accepted]);
        if (row.history?.sessionId === input.sessionId) delete row.history;
        for (const map of [row.controls, row.narratives, row.progress, row.actorReceipts, row.settlements, row.settingNotices, row.issuedHeads, row.issuedPanels, row.optionsWrites]) map.delete(input.sessionId);
      }
      return true;
    },
    bindCardCapabilityGate(gate) { cardCapabilityGate = gate; },
    nativeEditing, updateWorkshopCard,
    writingPresetContext(input, { allowBusy = false } = {}) {
      const row = rowFor(input), session = scoped(row, input);
      const frozen = session.enginePreset?.writingPreset;
      if (frozen && !Array.isArray(frozen))
        throw hostError('WRITING_PRESET_UNSUPPORTED', '此存档已固定完整写作预设，主笔将沿用原预设，无法在本档切换');
      if (!allowBusy && (row.controllers.has(input.sessionId) || row.inflight.size))
        throw hostError('TURN_BUSY', '请等当前输出完成后切换写作预设');
      return { work: row.store.pack, scope: scopeFor(row, session) };
    },
    async adoptRestoredWork(adopted) {
      check(); const old = rows.get(adopted.workId);
      if (old && (await api.listSessions({workId:adopted.workId})).length) throw hostError('BACKUP_CONFLICT','当前作品已有保存，恢复不覆写');
      const row = createRow(adopted.work,adopted.directory);
      try { library.registerPack({ pack: adopted.work, directory: adopted.directory, adopt: true });
        for (const previous of versions.values()) if (previous.store.pack.id === adopted.workId) await closeRow(previous); }
      catch(error) { await closeRow(row); throw error; }
      rows.set(adopted.workId,row);
      for (const [key, previous] of versions) if (previous.store.pack.id === adopted.workId) versions.delete(key);
      versions.set(versionKey(adopted.workId, row.store.pack.version), row);
    },
    openArchive(input) {
      const row = rowFor(input), head = inWorkspace(row.store.readHead(input.sessionId));
      return { scope: scopeFor(row, head), archive: row.memory.archiveFor(head.sessionId),
        preparedHistory: () => row.engine.preparedHistory(head.sessionId),
        runJournal: task => row.engine.runJournal(head.sessionId, task),
        storyState: () => {
          const session = row.store.readSnapshot(head.sessionId).session;
          if (session.branchId !== head.branchId) throw hostError('PLAY_ARCHIVE_RETIRED', '分支已改变');
          return session;
        },
        ...(backend?.summarize && { summarize: request => backend.summarize({ request }) }),
        projectList: page => projectAtArchivePage(page, row.store) };
    },
    hasWork(workId) { check(); return rows.has(workId); },
    listWorks() { check(); return [...rows.values()].map(row => ({ runtimeId: 'agent-tavern', workId: row.store.pack.id, title: row.store.pack.title, canEdit: true, contents: describeAgentWorkContents(row.store.pack) })); },
    readHistory(method, input) {
      const row = rowFor(input.scope, { cachedOnly: true });
      if (!row) throw hostError('REVISION_STALE', '请重新读档后查询历史');
      if (method === 'turnStateChanges') {
        const { scope, messageId, cardRevision, expectedRevision } = input;
        const { store, history } = row;
        if (cardRevision !== store.pack.version || history?.sessionId !== scope.sessionId ||
            String(history.revision) !== expectedRevision || !store.peekHistoryHead(scope.sessionId, history.fence)) throw staleHistory();
        const card = { workspaceId, runtimeId: 'agent-tavern', workId: store.pack.id, cardRevision };
        if (!cardCapabilityGate?.isGranted(card, 'card_iframe'))
          throw hostError('CUSTOM_UI_CAPABILITY_DENIED', '本卡面板查看权已撤回');
        const saved = capture(row, scope.sessionId);
        const session = scoped(row, input, saved.session);
        const turn = saved.originOf(messageId)?.turn;
        if (!turn || turn.id !== messageId) throw wrongHistory();
        const result = projectAtTurnStateChanges({ pack: packForSession(store.pack, session), session, turn });
        if (!store.peekHistoryHead(scope.sessionId, history.fence)) throw staleHistory();
        return { scope, revision: expectedRevision, cardRevision, messageId, ...result };
      }
      return readAtHistory(row.store, row.history, method, input);
    },
    async listSessions(input) {
      const row = rowFor(input), sessions = [];
      for (const name of await fs.readdir(row.store.directory)) {
        const sessionId = sessionIdFromName(name);
        if (!sessionId) continue;
        const bound = rowFor({ workId: input.workId, sessionId });
        const session = inWorkspace(bound.store.readSummary(sessionId));
        const chapter = bound.store.pack.chapters[session.progress.chapter], beat = chapter.beats[session.progress.beat];
        sessions.push({ runtimeId: 'agent-tavern', workId: row.store.pack.id, sessionId: session.sessionId, title: row.store.pack.title,
          turnCount: session.turnCount, messageCount: session.messageCount,
          lastSavedAt: (await fs.stat(join(row.store.directory, name))).mtime.toISOString(),
          progressLabel: `${chapter.title ?? chapter.id ?? `章节 ${session.progress.chapter + 1}`} · ${beat.title ?? beat.id ?? `节点 ${session.progress.beat + 1}`}${session.progress.completed ? '（已完成）' : ''}` });
      }
      return sessions;
    },
    async status() { check(); const modelConfigured = typeof backend?.writer === 'function' && typeof backend?.settle === 'function'
      && (typeof backend.isConfigured !== 'function' || await backend.isConfigured());
      return { runtimeId: 'agent-tavern', state: modelConfigured ? 'ready' : 'stopped', label: 'Agent-Tavern（Agent 酒馆）',
        modelConfigured, ...(modelConfigured ? {} : { code: 'MODEL_NOT_CONFIGURED', message: '主模型未配置；可查看已有开场' }), unifiedPlay: true }; },
    open(input) {
      const row = rowFor(input);
      const userPersona = readUserPersona();
      const userName = (typeof input.userName === 'string' && input.userName.trim() ? input.userName.trim() : undefined)
        ?? userPersona?.name ?? defaultPlayerName;
      const session = input.sessionId ? capture(row, input.sessionId).session : row.store.create({ workspaceId,
        openingMode: input.openingMode, openingIndex: input.openingIndex,
        ...(userName ? { userName } : {}) });
      row.memory.openForPlay(session);
      return snapshot(row, session, undefined, pendingSendNotice(row, session, input));
    },
    submitScope(input) {
      const row = rowFor(input);
      return scopeFor(row, inWorkspace(row.store.readHead(input.sessionId)));
    },
    readPlayWorldbook(input) {
      const { scope, cardRevision } = input, row = rowFor(scope), { pack } = row.store;
      scoped(row, { scope }, inWorkspace(row.store.readHead(scope.sessionId)));
      if (cardRevision !== pack.version) throw hostError('PLAY_SCOPE_INVALID', '存档绑定的作品版本已变化，请重新打开');
      const receipt = input.recent && row.store.readSnapshot(scope.sessionId).session.turns.at(-1)?.bookReferences;
      const ids = receipt?.version === pack.version && Array.isArray(receipt.ids) ? new Set(receipt.ids) : undefined;
      return queryPlayWorldbook(pack.stCompatibility?.worldbook.entries ?? pack.worldbook, input, ids && (entry => ids.has(entry.id)));
    },
    readBoundWorldbook,
    progress(input) {
      const row = rowFor(input, { cachedOnly: true });
      const item = row?.progress.get(input.sessionId);
      if (!item || item.requestId !== input.requestId || item.branchId !== input.branchId) return null;
      const { session, epoch } = capture(row, input.sessionId);
      if (epoch !== item.epoch || session.branchId !== item.branchId) return null;
      const temporary = row.narratives.get(input.sessionId);
      return { stage: item.stage, version: item.version, elapsedMs: Math.round((item.end ?? performance.now()) - item.start),
        ...(input.version !== item.version && { text: temporary?.runId === item.requestId ? temporary.preview?.text.slice(0, 16384) ?? '' : '' }) };
    },
    snapshot(input) {
      const row = rowFor(input);
      const current = () => {
        const { session: saved, epoch } = capture(row, input.sessionId);
        if (input.scope !== undefined) scoped(row, input, saved);
        checkBranch(input, saved);
        const requestOutcome = input.requestId && outcome(row, saved, input.requestId, epoch);
        const requestEvidence = requestOutcome && input.branchId !== undefined && evidence(row, saved, input.requestId, requestOutcome, input);
        const value = snapshot(row, saved, input.requestId, pendingSendNotice(row, saved, input));
        const finish = result => {
          if (!input.requestId) {
            const legacy = row.referenceViews.get(input.sessionId);
            if (legacy?.revision === saved.revision && legacy.branchId === saved.branchId)
              return { ...result, inquiry: structuredClone(legacy.inquiry), messages: [...result.messages,
                { messageId: legacy.id, role: 'assistant', text: legacy.inquiry.text, outsideStory: true }] };
            return result;
          }
          const inquiry = saved.hostRequests?.[input.requestId]?.inquiry;
          return { ...result, requestOutcome, ...(inquiry && { inquiry: structuredClone(inquiry) }), ...(requestEvidence && { requestEvidence }) };
        };
        return value instanceof Promise ? value.then(finish) : finish(value);
      };
      return input.waitForSettlementTurnId ? row.engine.waitForSettlement(input.sessionId, input.waitForSettlementTurnId).then(current) : current();
    },
    async inquire(input, signal) {
      const row = rowFor(input);
      checkBranch(input, read(row, input.sessionId));
      return request(row, input, 'inquire', async epoch => {
        const answer = await calls.run({ modelSelection: input.modelSelection }, () => row.engine.inquire({
          sessionId: input.sessionId, input: input.text, actorId: input.actorId, mode: input.mode,
          quote: input.quote, signal, requestId: input.requestId, expectedEpoch: epoch }));
        return { ...await snapshot(row, read(row, input.sessionId)), inquiry: answer.inquiry };
      });
    },
    async send(input, prepareVision, signal) {
      // 转述决策与实际发包共用本轮快照，不替换本人问答和结算继承的主力。
      if (prepareVision) input = await prepareVision(await backend.resolveWriterSelection(input.modelSelection));
      const row = rowFor(input);
      if (input.attachments !== undefined && (!Array.isArray(input.attachments) || input.attachments.length > 0)) {
        const message = await (backend?.prepareUserMessage ? backend.prepareUserMessage(input)
          : vision.buildUserMessage({ text: input.text, attachments: input.attachments, modelInfo: backend?.modelInfo }));
        if (Array.isArray(message.content)) input = { ...input, userContent: message.content };
      }
      if (input.quote !== undefined) input = { ...input, quote: validateMessageQuote(input.quote, (await snapshot(row, capture(row, input.sessionId).session)).messages) };
      signal?.throwIfAborted();
      const result = await request(row, input, 'send', epoch => generate(row, input, epoch));
      if (result.inquiry || !activeHelperScripts(row.store.pack).length) return result;
      // Helper MESSAGE_SENT/RECEIVED writes share the settlement owner. Publish its
      // committed head, not the pre-settlement head that will immediately expire.
      if (result.settlementPendingTurnId) await row.engine.waitForRequiredSettlement(input.sessionId, result.settlementPendingTurnId);
      return snapshot(row, capture(row, input.sessionId).session, input.requestId);
    },
    async action(input) {
      const row = rowFor(input);
      if (input.actionId === 'original-ui:command' && input.payload?.panelSource !== undefined) {
        const payload = input.payload;
        const followUp = payload.command === '/trigger' && typeof payload.afterRequestId === 'string' && payload.afterRequestId.length > 0;
        fields(payload, ['templateId', 'command', 'expectedRevision', 'panelSource', ...(followUp ? ['afterRequestId'] : [])]);
        const send = followUp ? null : literalPanelSend(payload.command);
        if (!followUp && (!send || send.trigger && isReferenceCommand(send.text)))
          throw hostError('ST_COMMAND_UNSUPPORTED', '当前面板仅支持单条玩家输入及其发送');
        requireText(input.requestId, '请求ID');
        const generateReply = followUp || send.trigger;
        return request(row, input, generateReply ? 'send' : 'action', async epoch => {
          const saved = read(row, input.sessionId, epoch), scope = scopeFor(row, saved);
          if (input.runtimeId !== scope.runtimeId || input.workId !== scope.workId || input.branchId !== scope.branchId)
            throw hostError('PLAY_SCOPE_INVALID', '面板不属于当前作品和分支');
          if (saved.revision !== payload.expectedRevision) throw hostError('REVISION_STALE', '面板所在的存档已更新');
          const source = payload.panelSource;
          const { panel } = display.verifyPanelSource(scope, saved.revision, source);
          if (panel.stageAppId || !source.sourceEntryId || payload.templateId !== `message-panel-${source.panelIndex}:${source.sourceEntryId}` ||
              !panelsForAction(row, saved, payload.templateId).length)
            throw hostError('AT_PANEL_SOURCE', '操作不属于当前已签发的消息面板');
          const controls = controlsFor(row, input.sessionId);
          if (row.controllers.has(input.sessionId) || saved.pendingInput || controls.editor || controls.confirmation ||
              saved.pendingSubmission && saved.pendingSubmission !== input.requestId ||
              requiredTurnPending(row, saved))
            throw hostError('TURN_BUSY', '请先完成当前回合或消息操作');
          const card = { workspaceId, runtimeId: scope.runtimeId, workId: scope.workId, cardRevision: source.cardRevision };
          cardCapabilityGate.assertGranted(card, 'card_iframe');
          cardCapabilityGate.assertGranted(card, 'auto_send_message');
          let submitted;
          if (generateReply) {
            if (followUp) verifyPanelAppend(saved, input);
            const { sessionId, requestId, modelSelection, signal } = input;
            submitted = await generate(row, { sessionId, requestId, modelSelection, signal,
              ...(followUp ? { text: '', triggerOnly: true } : { text: send.text }) }, epoch);
            if (activeHelperScripts(row.store.pack).length) {
              if (submitted.settlementPendingTurnId) await row.engine.waitForRequiredSettlement(sessionId, submitted.settlementPendingTurnId);
              submitted = undefined; // Helper writes may have advanced the head.
            }
          } else {
            row.store.appendCommandMessage(input.sessionId, 'send', send.text, {}, row.store.fence(input.sessionId, epoch));
            row.engine.retireOptions(input.sessionId);
          }
          const result = submitted ?? await snapshot(row, read(row, input.sessionId, epoch), input.requestId);
          return { ...result, commandReceipt: { pipe: '', generated: generateReply, appended: !followUp,
            ...(!generateReply && { triggerRequestId: randomUUID() }),
            ...(followUp && { afterRequestId: payload.afterRequestId }), panelSource: { ...source },
            trace: generateReply ? '已发送并收到回复' : '已追加玩家消息' } };
        });
      }
      if (input.actionId === 'request:acknowledge') {
        const { session, epoch } = capture(row, input.sessionId);
        const { requestId, expectedRevision, confirmed } = input.payload ?? {};
        checkBranch(input, session);
        const stage = pendingStageRequest(row, session, requestId);
        if (row.inflight.has(input.sessionId) || stage && (row.controllers.has(input.sessionId) ||
            row.engine.isSettling(input.sessionId, session.turns.at(-1)?.id))) throw hostError('TURN_BUSY', '原请求仍在执行');
        if (!input.branchId || confirmed !== true || typeof requestId !== 'string' || !requestId ||
            requestId !== session.pendingSubmission && !stage)
          throw hostError('PLAY_REQUEST_INVALID', '请核对原请求及当前分支');
        if (String(session.revision) !== expectedRevision) throw hostError('REVISION_STALE', '存档已更新，请重新核对');
        const record = session.hostRequests[requestId];
        const { turnId } = evidence(row, session, requestId, { state: 'unknown' });
        const reviewed = { ...record, reviewed: true, ...(turnId && { turnId }) };
        if (!stage && record.trackSubmission) {
          delete reviewed.priorTurnId;
          delete reviewed.acceptedTurnCount;
          delete reviewed.acceptedRevision;
        }
        row.store.commitHostRequest(input.sessionId, requestId, reviewed, epoch);
        return api.snapshot({ ...input, requestId });
      }
      // Local variable writes use the save revision as their fence, never another durable copy of both item arrays.
      const localWrite = ['original-helper:api', 'st-card-variable-write'].includes(input.actionId) || inventoryActions.includes(input.actionId);
      return request(row, localWrite ? { ...input, requestId: undefined } : input, 'action', async epoch => {
        if (input.actionId === 'dismissTurnDirection') await row.engine.flush(input.sessionId, { history: 'skip' });
        const saved = read(row, input.sessionId, epoch), controls = controlsFor(row, input.sessionId), payload = input.payload ?? {};
        let draftText, openingProposal;
        if (row.controllers.has(input.sessionId)) throw hostError('TURN_BUSY', '本会话正在输出');
        if (input.actionId === 'st-card-variable-write') {
          const variableReceipt = savePanelVariables(row, saved, controls, input, payload);
          return { ...await snapshot(row, read(row, input.sessionId, epoch)), variableReceipt };
        }
        if (input.actionId === 'dismissTurnDirection') {
          if (input.scope !== undefined) scoped(row, input);
          const expectedRev = Number(payload.expectedRevision);
          if (!Number.isSafeInteger(expectedRev) || expectedRev !== Number(saved.revision)) throw hostError('REVISION_STALE', '剧情方向的保存头已改变');
          if (!saved.turns.at(-1)?.settled || payload.turnId !== saved.turns.at(-1)?.id)
            throw hostError('PLAY_ACTION_STALE', '剧情方向不属于最新已结算楼层');
          row.store.dismissTurnDirection(input.sessionId, payload.turnId, fenceOf(saved));
        } else if (input.actionId === 'original-helper:api') {
          if (input.scope !== undefined) scoped(row, input);
          const operation = payload.api, edge = row.optionsWrites.get(input.sessionId);
          const predecessor = edge?.after && edge.before.revision === payload.expectedRevision &&
            edge.before.branchId === saved.branchId && edge.turnId === saved.turns.at(-1)?.id &&
            saved.revision === edge.before.revision + 1 && saved.revision === edge.after.revision && row.store.isCurrent(edge.after);
          if (saved.revision !== payload.expectedRevision && !predecessor) throw hostError('REVISION_STALE', 'Helper 保存头已改变');
          const scriptOwned = payload.templateId === undefined && activeHelperScripts(row.store.pack).some(script => script.id === payload.scriptId);
          // A newly retired opening may finish only its own next floor-zero write. The fence
          // expires on any save, branch change or close. It is never an action/command grant.
          const tail = controls.openingTail;
          const finishing = tail && tail.templateId === payload.templateId && row.store.isCurrent(tail.fence) &&
            operation?.kind === 'variables' && operation.type === 'message' && operation.message_id === 0;
          const panel = !finishing && payload.scriptId === undefined && payload.templateId &&
            panelsForAction(row, saved, payload.templateId, predecessor ? payload.expectedRevision : undefined).find(template => template.id === payload.templateId);
          const panelOwned = payload.scriptId === undefined && payload.templateId && (finishing || panel);
          if (!scriptOwned && !panelOwned)
            throw hostError('ORIGINAL_HELPER_IDENTITY', '写入不属于当前卡的启用 Helper');
          if (panelOwned && (!['variables', 'messages'].includes(operation.kind) || operation.kind === 'variables' && operation.type === 'global'))
            throw hostError('ORIGINAL_HELPER_WRITE_SCOPE', '面板只允许保存本卡变量和消息');
          if (predecessor && (operation.kind === 'settings' || operation.type === 'global')) row.optionsWrites.delete(input.sessionId);
          if (operation.kind === 'settings') await saveHelperSettings(operation.settings);
          else if (operation.kind === 'variables' && operation.type === 'global') {
            await saveHelperSettings({ ...helperExtensionSettings, variables: { ...helperExtensionSettings.variables, global: operation.variables } });
          } else {
            const { pack } = row.store;
            const write = pack.authorState?.namespaced ? scopedHelperOperation(pack, saved, operation, panel,
              cardCapabilityGate?.isGranted({ workspaceId, runtimeId: 'agent-tavern', workId: pack.id, cardRevision: pack.version }, 'card_iframe')) : operation;
            const updated = row.store.saveHelper(input.sessionId, write, predecessor ? edge.after : row.store.generationFence(saved));
            row.optionsWrites.delete(input.sessionId);
            row.engine.retireOptions(input.sessionId);
            delete controls.openingTail;
            if (panelOwned && !saved.turns.length && !saved.pendingInput && saved.opening !== updated.opening &&
                operation.kind === 'messages' && operation.messages.length === 1 && operation.messages[0].message_id === 0 &&
                (payload.templateId === 'original-opening' || row.issuedPanels.get(input.sessionId)?.ids.has(payload.templateId))) {
              controls.openingTail = { templateId: payload.templateId, fence: row.store.generationFence(updated) };
              row.controls.set(input.sessionId, controls);
            }
          }
          row.memory.syncSession(input.sessionId, row.store.fence(input.sessionId), { incremental: true });
        } else if (inventoryActions.includes(input.actionId)) {
          if (input.scope !== undefined) scoped(row, input, saved);
          requireText(input.requestId, '请求ID');
          const { pack } = row.store, turn = saved.turns.at(-1);
          const card = { workspaceId, runtimeId: 'agent-tavern', workId: pack.id, cardRevision: pack.version };
          if (!cardCapabilityGate?.isGranted(card, 'card_iframe')) throw hostError('CUSTOM_UI_CAPABILITY_DENIED', '本卡脚本授权已撤回');
          const messages = savedMessages(saved), last = messages.at(-1);
          const templateId = input.actionId === 'original-ui:preview-inventory' ? payload.templateId : controls.inventoryOffer?.templateId;
          const template = templateId && panelsForAction(row, saved, templateId).find(item => item.id === templateId);
          const schema = packForSession(pack, saved).stateSchema;
          const receipt = inventoryAction({ owner: controls, input, template, card, branchId: saved.branchId, session: saved,
            grantVersion: cardCapabilityGate.grantVersion?.(card, 'card_iframe'),
            latest: !saved.pendingInput && turn?.settled && last.messageId === turn.id ? last : undefined,
            writable: root => Object.hasOwn(schema, root) && !schema[root].readonly });
          row.controls.set(input.sessionId, controls);
          if (!receipt.stat_data) return { ...await snapshot(row, saved), ...receipt };
          const { stat_data } = receipt;
          const variables = { ...saved.helperData?.messages?.[last.messageId], stat_data };
          const updated = row.store.saveHelper(input.sessionId, { kind: 'variables', type: 'message', message_id: messages.length - 1, variables }, fenceOf(saved));
          row.memory.syncSession(input.sessionId, fenceOf(updated), { incremental: true });
          return { ...await snapshot(row, updated), inventoryApplied: input.requestId };
        } else if (input.actionId === 'original-ui:adopt-opening') {
          const offer = controls.openingOffer;
          if (!offer || payload.proposalId !== offer.id || payload.expectedRevision !== saved.revision ||
              !row.store.isCurrent(offer.fence) || saved.turns.length || saved.helperOpeningState || saved.pendingInput ||
              Object.keys(payload).some(key => !['proposalId', 'expectedRevision'].includes(key)))
            throw hostError('PLAY_ACTION_STALE', '这份开局预览已失效，请从当前面板重新建档');
          const card = { workspaceId, runtimeId: 'agent-tavern', workId: row.store.pack.id, cardRevision: row.store.pack.version };
          if (!cardCapabilityGate?.isGranted(card, 'card_iframe')) throw hostError('CUSTOM_UI_CAPABILITY_DENIED', '本卡脚本授权已撤回');
          if (cardCapabilityGate.grantVersion?.(card, 'card_iframe') !== offer.grantVersion)
            throw hostError('PLAY_ACTION_STALE', '本卡授权已变更，请重新确认开局');
          const variables = { ...saved.helperData?.messages?.opening, stat_data: offer.candidate };
          row.store.saveHelper(input.sessionId, { kind: 'variables', type: 'message', message_id: 0, variables }, offer.fence);
          const { openingOffer, ...rest } = controls;
          row.controls.set(input.sessionId, { ...rest, commandReceipt: {
            pipe: '', generated: false, appended: false, trace: '已写入本档开局，尚未发送', adoptedOpening: offer.id } });
          row.memory.syncSession(input.sessionId, row.store.fence(input.sessionId), { incremental: true });
        } else if (input.actionId === 'original-ui:command') {
          if (input.scope !== undefined) scoped(row, input);
          if (saved.revision !== payload.expectedRevision) throw hostError('REVISION_STALE', '原面板保存头已改变');
          const templates = panelsForAction(row, saved, payload.templateId);
          const command = originalUiCommand(row.store.pack, templates, payload);
          if (command.kind === 'compose') {
            draftText = command.text;
            const card = { workspaceId, runtimeId: 'agent-tavern', workId: row.store.pack.id, cardRevision: row.store.pack.version };
            const grantVersion = cardCapabilityGate?.grantVersion?.(card, 'card_iframe');
            const proposal = payload.templateId === 'original-opening' && grantVersion !== undefined
              ? previewOpeningState(row.store.pack, saved, draftText) : undefined;
            if (proposal) openingProposal = { id: randomUUID(), ...proposal.preview };
            row.controls.set(input.sessionId, { ...controls, authorDraft: draftText,
              openingOffer: proposal && { id: openingProposal.id, candidate: proposal.candidate, grantVersion, fence: row.store.fence(input.sessionId, epoch) },
              commandReceipt: { pipe: '', generated: false, appended: false, trace: '原行动已暂存，等待玩家发送' } });
          } else {
            const card = { workspaceId, runtimeId: 'agent-tavern', workId: row.store.pack.id, cardRevision: row.store.pack.version };
            const allowed = !command.writes || cardCapabilityGate?.isGranted(card, 'auto_send_message') === true;
            if (!allowed) {
              const send = command.commands.find(row => row.name === 'send');
              draftText = send?.unnamed ?? payload.command;
              row.controls.set(input.sessionId, { ...controls, authorDraft: draftText,
                commandReceipt: { pipe: '', generated: false, appended: false, trace: '仅填输入框，未执行写操作' } });
            } else {
              if (command.writes && controls.authorDraft !== undefined) {
                const { authorDraft, ...rest } = controls; row.controls.set(input.sessionId, rest);
              }
              let appended = false, generated = false;
              const assertGrant = () => { if (command.writes) cardCapabilityGate.assertGranted(card, 'auto_send_message'); };
              const getVariable = (key, args = {}) => {
                let value = read(row, input.sessionId, epoch).chatVariables?.[key] ?? '';
                if (args.index !== undefined) {
                  const index = Number(args.index);
                  value = JSON.parse(value)[Number.isNaN(index) ? args.index : index] ?? '';
                }
                if (value !== null && typeof value === 'object') value = JSON.stringify(value);
                return value?.trim?.() === '' || isNaN(Number(value)) ? value || '' : Number(value);
              };
              const pipe = await executePanelSlash(command, {
                user: displayHostMacros({ user: saved.userName, messageVariables: false }).user, char: row.store.pack.characters[0].name, getVariable,
                appendMessage: async (name, text, args) => {
                  assertGrant(); const result = row.store.appendCommandMessage(input.sessionId, name, text, args, row.store.fence(input.sessionId, epoch));
                  appended = true; return result.commandMessages.at(-1);
                },
                setVariable: async (key, value, args) => {
                  assertGrant(); row.store.setChatVariable(input.sessionId, key, value, args, row.store.fence(input.sessionId, epoch)); return value;
                },
                echo: async (text, args) => { row.controls.set(input.sessionId, { ...controlsFor(row, input.sessionId),
                  commandNotification: { text, severity: args.severity ?? 'info', title: args.title ?? '' } }); },
                trigger: async awaitGeneration => {
                  assertGrant(); generated = true;
                  const operation = generate(row, { ...input, text: '', triggerOnly: true }, epoch);
                  if (awaitGeneration) await operation;
                  else void operation.catch(error => { row.settingNotices.set(input.sessionId, [error.message]); });
                },
              });
              row.controls.set(input.sessionId, { ...controlsFor(row, input.sessionId), commandReceipt: { pipe, generated, appended,
                trace: generated ? '已触发生成' : appended ? '只追加，没有触发' : '命令已完成' } });
            }
          }
        } else if (input.actionId === 'message:edit') {
          const target = resolveMessage(saved, payload.messageId); if (!target.turn) throw hostError('PLAY_OPERATION_UNSUPPORTED', '开场不支持改写');
          row.controls.set(input.sessionId, { editor: { messageId: payload.messageId, editId: randomUUID(), text: target.role === 'user' ? target.turn.input : target.turn.text }, confirmation: null,
            fence: fenceOf(saved), target });
        } else if (input.actionId === 'message:cancel-edit' || input.actionId === 'message:cancel') {
          const token = input.actionId === 'message:cancel-edit' ? controls.editor?.editId : controls.confirmation?.confirmationId;
          if (!token || token !== (payload.editId ?? payload.confirmationId)) throw hostError('PLAY_ACTION_STALE', '取消不属于当前操作');
          row.controls.delete(input.sessionId);
        } else if (input.actionId === 'message:save-edit') {
          if (!controls.editor || payload.editId !== controls.editor.editId || !row.store.isCurrent(controls.fence)) throw hostError('PLAY_ACTION_STALE', '编辑楼层已改变');
          requireText(payload.text, '改写正文');
          row.controls.set(input.sessionId, { ...controls, editor: null, patch: { [controls.target.role === 'user' ? 'input' : 'text']: payload.text },
            confirmation: { messageId: controls.editor.messageId, confirmationId: randomUUID(), kind: 'edit', label: '修订这条消息，保留后续剧情与已结算账；旧内容可展开查看。' } });
        } else if (input.actionId === 'guides:replace') {
          row.engine.saveGuides({ sessionId: input.sessionId, guides: payload.guides, expectedGuideRevision: payload.expectedGuideRevision });
        } else if (input.actionId === 'message:retry-stage') {
          const target = resolveMessage(saved, payload.messageId);
          if (!target.turn || target.role !== 'assistant') throw hostError('PLAY_OPERATION_UNSUPPORTED', '请选择已保存的助手楼');
          if (!['settlement', 'options'].includes(payload.stage)) throw hostError('INPUT_INVALID', '重试阶段须为 settlement 或 options');
          if (payload.expectedRevision !== undefined) {
            if (payload.expectedRevision !== String(saved.revision)) throw hostError('REVISION_STALE', '本楼已变化，请重新读取。');
            if (payload.stage === 'settlement' && row.engine.isSettling(input.sessionId, target.turnId))
              throw hostError('TURN_BUSY', '原楼还在处理，请稍候。');
          }
          const retry = payload.stage === 'settlement' ? 'retrySettlement' : 'retryOptions';
          const accepted = retry === 'retryOptions' && input.requestId ? row.inflight.get(input.sessionId) : undefined;
          let signal = input.signal;
          if (accepted) {
            const controller = new AbortController();
            signal = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
            accepted.optionsRetry = { controller, branchId: saved.branchId };
          }
          let result;
          try {
            result = await calls.run({ modelSelection: input.modelSelection, settlementModelSelection: input.settlementModelSelection },
              () => row.engine[retry]({ sessionId: input.sessionId, turnId: target.turnId, guidance: payload.guidance, signal,
                expectedEpoch: epoch, ...(retry === 'retryOptions' && { revision: saved.revision }) }));
          } finally {
            if (accepted) delete accepted.optionsRetry;
          }
          if (result.status === 'discarded') throw hostError('REVISION_STALE', '本次补算已取消或楼层已改变，请重新读取。');
          if (result.status === 'failed') {
            rememberSettlement(row, input.sessionId, target.turnId, result);
            const pending = read(row, input.sessionId, epoch).turns.at(-1)?.pendingArchive;
            throw hostError(result.code, pending ? '状态已更新，记忆仍未写入。请在原楼补写记忆。'
              : result.stateCommitted ? '状态已更新，后续通知失败。' : '本次结算未完成，正文已保留，状态仍为更新前的值。');
          }
          if (retry === 'retrySettlement') {
            row.settlements.delete(input.sessionId);
            rememberSettlement(row, input.sessionId, target.turnId, result);
            if (['SETTLEMENT_NOT_COMMITTED', 'SETTLEMENT_ARCHIVE_PENDING'].includes(row.narratives.get(input.sessionId)?.error?.code))
              row.narratives.delete(input.sessionId);
          }
        } else if (['message:regenerate','message:retry'].includes(input.actionId)) {
          const target = resolveMessage(saved, payload.messageId); if (!target.turn || target.role !== 'assistant') throw hostError('PLAY_OPERATION_UNSUPPORTED', '请选择已保存的助手楼');
          row.controls.set(input.sessionId, { editor: null, target, fence: fenceOf(saved), guidance: payload.guidance, rewriteSource: payload.rewriteSource, confirmation: { messageId: payload.messageId,
            confirmationId: randomUUID(), kind: input.actionId.slice(8), label: '重生此楼将移除后续剧情，并回到此楼前的作品状态；使用原玩家输入，失败恢复原档' } });
        } else if (input.actionId === 'message:confirm') {
          if (!controls.confirmation || payload.confirmationId !== controls.confirmation.confirmationId || !row.store.isCurrent(controls.fence)) throw hostError('PLAY_ACTION_STALE', '确认不属于当前保存头');
          if (controls.confirmation.kind === 'edit') {
            const revised = row.store.reviseTurn(input.sessionId, controls.target.turnId, controls.patch, controls.fence, { requestId: input.requestId });
            row.memory.syncSession(input.sessionId, fenceOf(revised), { incremental: true });
            if (plugins) await plugins.emitEvent('save.after', { scope: scopeFor(row, revised), revision: revised.revision,
              turnId: controls.target.turnId, reason: 'edit' });
          } else await generate(row, { ...input, guidance: controls.guidance, rewriteSource: controls.rewriteSource }, epoch, controls.target.turnId);
          row.settlements.delete(input.sessionId);
          row.controls.delete(input.sessionId);
        } else throw hostError('PLAY_OPERATION_UNSUPPORTED', '动作没有由本宿主接入');
        const result = await snapshot(row, read(row, input.sessionId, epoch));
        // Only this action can offer a draft. Reads and request replays reuse controls, not this receipt.
        return draftText === undefined ? result : { ...result, commandReceipt: { ...result.commandReceipt, draftText,
          ...(openingProposal ? { openingProposal } : {}) } };
      });
    },
    async fork(input) {
      const row = rowFor(input); return request(row, input, 'fork', async epoch => {
        let saved = scoped(row, input); const requested = String(input.revision);
        const valid = () => String(saved.revision) === requested || saved.closeReceipt?.requestedRevision === requested && saved.closeReceipt.confirmedRevision === saved.revision;
        if (!valid()) throw hostError('REVISION_STALE', '分叉源保存头已改变');
        if (row.controllers.has(input.sessionId)) throw hostError('TURN_BUSY', '请先完成本页已接纳输出');
        await row.engine.flush(input.sessionId, { history: 'skip' }); saved = read(row, input.sessionId, epoch);
        // This operation owns the settlement drain from the checked source head.
        row.store.acknowledgeClose(input.sessionId, requested, epoch);
        const anchor = input.anchor ? resolveMessage(saved, input.anchor.messageId) : { turnId: saved.turns.at(-1)?.id ?? null, role: 'assistant' };
        const branch = row.store.branchFromTurn(input.sessionId, anchor.turnId, { before: anchor.role === 'user' && !anchor.pending,
          includePending: !input.anchor || anchor.pending === true, parentMessageId: input.anchor?.messageId, expectedFence: row.store.generationFence(saved) });
        row.memory.syncSession(branch.sessionId);
        if (plugins) await plugins.emitEvent('save.after', { scope: scopeFor(row, branch), revision: branch.revision, reason: 'fork' });
        return { runtimeId: 'agent-tavern', workId: input.workId, sourceSessionId: input.sessionId, sessionId: branch.sessionId,
          branchId: branch.branchId, requiresRestart: false, checkpointIncluded: true };
      });
    },
    async exportSaved(input) {
      const row = rowFor(input); scoped(row, input);
      const ids = input.sessionIds ?? [input.sessionId]; if (!ids.length || new Set(ids).size !== ids.length) throw hostError('PLAY_SESSION_INVALID', '请选择原存档');
      const bound = ids.map(id => rowFor({ workId: input.workId, sessionId: id }));
      if (bound.some(owner => owner.store.pack.version !== row.store.pack.version))
        throw hostError('PLAY_EXPORT_MIXED_VERSIONS', '新旧存档绑定不同作品版本，请按作品版本分别导出，避免改写原档');
      for (const id of ids) { read(row, id); if (row.controllers.has(id) || row.inflight.has(id)) throw hostError('TURN_BUSY', '请先完成选定档的已接纳操作'); await row.engine.flush(id, { history: 'skip' }); }
      const sessions = ids.map(id => { const save = read(row, id); return { scope: scopeFor(row, save), save }; });
      const branches = sessions.map(({ scope, save }) => ({ scope, parent: save.parent ?? null }));
      const memorySnapshot = row.memory.snapshotSaved(ids);
      const portable = exportPortableBackup({ scope: 'work', works: [{ id: input.workId, card: row.store.pack,
        sessions: sessions.map(({ scope, save }) => createPortableGameSession({ scope, nativeSave: save, pack: row.store.pack })),
        branches, memorySnapshot, assets: [], preferences: {} }] });
      return { format: 'unified-play-archive@1', work: { runtimeId: 'agent-tavern', workId: input.workId, pack: row.store.pack },
        sessions, branches, memorySnapshot, assets: [], checkpointIncluded: true,
        download: { filename: input.workId + '-save.zip', mimeType: 'application/zip', encoding: 'base64', base64: portable.bytes.toString('base64'), manifest: portable.manifest } };
    },
    async listSavedWorksForBackup() {
      check();
      const works = [];
      for (const row of rows.values()) {
        const ids = [];
        try {
          for (const name of await fs.readdir(row.store.directory)) {
            const id = sessionIdFromName(name);
            if (id) ids.push(id);
          }
        } catch (error) { if (error.code !== 'ENOENT') throw error; }
        if (!ids.length) continue;
        const rawSessions = ids.map(id => { const save = read(row, id); return { scope: scopeFor(row, save), save }; });
        const sessions = rawSessions.map(({ scope, save }) => createPortableGameSession({ scope, nativeSave: save, pack: row.store.pack }));
        const branches = rawSessions.map(({ scope, save }) => ({ scope, parent: save.parent ?? null }));
        const memorySnapshot = row.memory.snapshotSaved(ids);
        works.push({ id: row.store.pack.id, card: row.store.pack, sessions, branches,
          memorySnapshot, assets: [], preferences: { runtimeId: 'agent-tavern' } });
      }
      return works;
    },
    cancel(input) {
      const row = rowFor(input);
      const { session, epoch } = capture(row, input.sessionId);
      checkBranch(input, session);
      const accepted = row.inflight.get(input.sessionId);
      if (input.runId && accepted?.optionsRetry) {
        if (input.runId !== accepted.requestId || epoch !== accepted.epoch || session.branchId !== accepted.optionsRetry.branchId)
          throw hostError('PLAY_REQUEST_INVALID', '取消不属于当前请求');
        accepted.optionsRetry.controller.abort();
        return api.snapshot(input);
      }
      const active = row.controllers.get(input.sessionId);
      if (active && input.runId && input.runId !== active.runId) throw hostError('PLAY_REQUEST_INVALID', '取消不属于当前请求');
      active?.controller.abort();
      const temporary = row.narratives.get(input.sessionId);
      if (active && temporary?.runId === active.runId) Object.assign(temporary, { state: 'cancelled', preview: undefined });
      return api.snapshot(input); },
    async closeSession(input) {
      const row = rowFor(input), before = read(row, input.sessionId), issuedRevision = row.issuedHeads.get(input.sessionId) ?? before.revision;
      checkBranch(input, before);
      const controls = controlsFor(row, input.sessionId);
      delete controls.openingOffer;
      delete controls.inventoryOffer;
      row.controllers.get(input.sessionId)?.controller.abort(); await row.engine.flush(input.sessionId, { history: 'cancel' });
      const saved = row.store.acknowledgeClose(input.sessionId, issuedRevision);
      row.issuedPanels.delete(input.sessionId);
      row.optionsWrites.delete(input.sessionId);
      display.retire(input.sessionId);
      if (plugins) await plugins.emitEvent('save.after', { scope: scopeFor(row, saved), revision: saved.revision, reason: 'close' });
      return { runtimeId: 'agent-tavern', workId: input.workId, sessionId: input.sessionId, status: 'closed', saved: true,
        sourceRevision: String(issuedRevision), revision: String(saved.revision) };
    },
    async close() { closing = true; await Promise.all([...new Set(versions.values())].map(closeRow)); await plugins?.close(); },
  };
  function rememberSettlement(row, sessionId, turnId, result) {
    if (result.status === 'discarded') return;
    if (result.status === 'settled' && !result.partial && backend?.summarize) {
      const owner = api.openArchive({ workId: row.store.pack.id, sessionId });
      automaticJournal({ ...owner, bindingKey: memoryV2ScopeKey(owner.scope) });
    }
    const source = result.memoryExcerpts;
    if (!source || source.status === 'none' && !result.settlement && !result.partial) return;
    row.settlements.set(sessionId, { turnId, status: result.status,
      ...(result.settlementSaveError ? { failedRevision: result.revision } : {}),
      ...(result.partial ? { partial: true, failedFields: structuredClone(result.failedFields) } : {}),
      ...(result.settlement ? publicSettlementFailure(result.settlement, turnId, result.settlementSaveError) : {}),
      ...(result.code ? { code: result.code } : {}), stateCommitted: result.stateCommitted ?? result.status === 'settled',
      memoryExcerpts: { status: source.status, registered: source.registered,
        entries: source.entries.slice(0, 24).map(({ index, id, kind, sourceId, sourceMessageId }) => ({ index, id, kind, sourceId, sourceMessageId })),
        diagnostics: source.diagnostics.slice(0, 24).map(({ index, code, sourceId, sourceMessageId }) => ({ index, code, sourceId, sourceMessageId })) } });
  }
  function writerPreview(pack, session, player, config) {
    const { user, char, persona } = displayHostMacros({ user: session.userName ?? player?.name,
      char: pack.characters[0].name, persona: player?.desc ?? '', messageVariables: false });
    const identity = { user, char, persona };
    const rules = (pack.stCompatibility?.regexScripts ?? pack.displayRules)
      .filter(rule => rule && rule.cleanRoomUi?.renderMode !== 'passive-static-fallback');
    if (!pack.stCompatibility) {
      // The native reader defaults to assistant display without ST placement
      // flags. Its prompt-only and input rules never own output.
      const visible = rules.filter(rule => rule.promptOnly !== true && !rule.substituteRegex &&
        !['prompt', 'prompt_only', 'system', 'input', 'user', 'user_input'].includes(rule.scope ?? rule.target));
      return createStStreamDisplay(visible.map(rule => ({
        ...rule, placement: rule.placement === undefined ? [2] : rule.placement, markdownOnly: true,
        findRegex: rule.findRegex ?? rule.find_regex ?? rule.pattern ?? rule.regex,
        replaceString: rule.replaceString ?? rule.replace_string ?? rule.replacement ?? rule.replace ?? '',
      })), { depth: 0, macros: identity, identity });
    }
    const workshop = pack.workshopSemantics?.enabled || pack.stCompatibility?.worldbook.groupIsCategory;
    const selected = selectAtDisplayRules(rules, config);
    return createStStreamDisplay(selected.rules, { depth: 0, macros: identity, identity,
      workshopRules: workshop && selected.enabled ? new Set(rules) : undefined });
  }
  async function generate(row, input, expectedEpoch, turnId) {
      inWorkspace(row.store.readHead(input.sessionId, expectedEpoch));
      if (typeof backend?.writer !== 'function' || typeof backend?.settle !== 'function') missing();
      if (row.controllers.has(input.sessionId)) throw hostError('TURN_BUSY', 'Agent-Tavern本会话正在输出');
      const controls = controlsFor(row, input.sessionId);
    row.referenceViews.delete(input.sessionId);
    if (!isReferenceCommand(input.text) && controls.authorDraft !== undefined) { const { authorDraft, ...rest } = controls; row.controls.set(input.sessionId, rest); }
      const controller = new AbortController(), runId = input.requestId ?? randomUUID();
      const { session, epoch } = capture(row, input.sessionId);
      // A direct submission can follow a managed fork without playOpen.
      if (session.parent) row.memory.openForPlay(session, input.requestId);
      const item = { requestId: runId, branchId: session.branchId, epoch, stage: 'preparing', version: 0, start: performance.now() };
      row.progress.set(input.sessionId, item);
      const phase = (stage, advanced = false) => {
        if (item.end !== undefined || row.progress.get(input.sessionId) !== item || (item.stage === stage && !advanced)) return;
        item.stage = stage; item.version++;
        if (['done', 'failed', 'cancelled'].includes(stage)) item.end = performance.now();
      };
      const onPhase = stage => { if (item.stage !== 'settlement' && !controller.signal.aborted) phase(stage); };
      const userPersona = readUserPersona();
      const temporary = { runId, state: 'running', sequence: 0 };
      row.settingNotices.delete(input.sessionId);
      row.controllers.set(input.sessionId, { controller, runId }); row.narratives.set(input.sessionId, temporary);
      try {
        const signal = input.signal ? AbortSignal.any([input.signal, controller.signal]) : controller.signal;
        // Reserve the turn before reading settings, including for callers without a request id.
        const { pack } = row.store;
        let config;
        if (pack.cardOrigin?.family === 'legacy-st' && pack.stCompatibility) {
          const scope = scopeFor(row, session);
          config = await displayConfig(scope);
          signal.throwIfAborted();
          scoped(row, { scope }, inWorkspace(row.store.readHead(input.sessionId, epoch)));
        }
        temporary.preview = writerPreview(pack, session, userPersona, config);
        const onDelta = ({ accumulatedText }) => {
          if (!signal.aborted && row.narratives.get(input.sessionId) === temporary) {
            temporary.preview.replace(accumulatedText);
            temporary.sequence++;
            phase('writing', true);
          }
        };
        const onStatus = event => { if (event.notices && !signal.aborted) row.settingNotices.set(input.sessionId, [...event.notices]); };
        const temperature = validTemperature(input.temperature ?? input.payload?.temperature);
        const delivered = await liveWriterPhase.run(onPhase, () => calls.run({ userPersona, modelSelection: input.modelSelection,
          researchScope: { runtimeId:'agent-tavern', workId:row.store.pack.id, sessionId:input.sessionId },
          ...(input.settlementModelSelection === undefined ? {} : { settlementModelSelection: input.settlementModelSelection }),
          ...(input.antiModelHabits === undefined ? {} : { antiModelHabits: normalizeModelHabits(input.antiModelHabits) }),
          ...(temperature === undefined ? {} : { temperature }), ...(input.userContent ? { userContent: input.userContent } : {}) }, () => turnId
          ? row.engine.regenerate({ sessionId: input.sessionId, turnId, signal, onDelta, onStatus, onPhase, preserveHistory: true, requestId: input.requestId, expectedEpoch,
            guidance: input.guidance, rewriteSource: input.rewriteSource })
          : row.engine.play({ sessionId: input.sessionId, input: input.text, triggerOnly: input.triggerOnly === true, signal, onDelta, onStatus, onPhase, requestId: input.requestId, expectedEpoch,
            ...(input.quote === undefined ? {} : { quote: input.quote }) })));
        const evidence = delivered.selfInquiry;
        if (delivered.inquiry) {
          row.narratives.delete(input.sessionId);
          phase('done');
          const saved = capture(row, input.sessionId).session;
          if (!input.requestId) row.referenceViews.set(input.sessionId, { inquiry: delivered.inquiry,
            revision: saved.revision, branchId: saved.branchId, id: 'inquiry-' + runId });
          return { ...await snapshot(row, saved), inquiry: delivered.inquiry };
        }
        const actors = publicActors(row, { executed: true, count: evidence?.actorCalls, targets: evidence ? [evidence.actorId] : [] });
        if (actors) row.actorReceipts.set(input.sessionId, { runId, turnId: delivered.turnId, actors });
        else row.actorReceipts.delete(input.sessionId);
        row.narratives.delete(input.sessionId);
        phase('settlement');
        // Register the committed turn exactly once. A later discarded choice must
        // neither lose its archive receipt nor turn successful progress into failure.
        const required = row.engine.waitForRequiredSettlement(input.sessionId, delivered.turnId) ?? delivered.settlement;
        void required.then(result => {
          phase(result.status === 'settled' && !result.partial ? 'done' : 'failed');
          rememberSettlement(row, input.sessionId, delivered.turnId, result);
        }, () => phase('failed'));
      } catch (error) {
        temporary.state = controller.signal.aborted || input.signal?.aborted || error.name === 'AbortError' ? 'cancelled' : 'error';
        phase(temporary.state === 'cancelled' ? 'cancelled' : 'failed');
        temporary.preview = undefined;
        if (temporary.state === 'error') temporary.error = { code: typeof error.code === 'string' ? error.code : error.name,
          message: error.message, retryable: false };
        throw error;
      }
      finally { row.controllers.delete(input.sessionId); }
      return snapshot(row, capture(row, input.sessionId).session);
  }
  if (backend?.withModelTurn) {
    for (const method of ['send', 'action', 'inquire']) {
      const operation = api[method];
      api[method] = (...args) => backend.withModelTurn(() => operation(...args));
    }
  }
  if (!plugins) return Object.freeze(api);
  const projected = { ...api };
  for (const method of ['open', 'snapshot', 'send', 'action', 'cancel']) projected[method] = async (input, ...rest) => {
    const result = await api[method](input, ...rest);
    if (!Array.isArray(result.messages)) return result;
    if (method === 'open' && !input.sessionId) await plugins.emitEvent('save.after', { scope: result.memoryScope,
      revision: Number(result.revision), reason: 'create' });
    const messages = [], pluginEdits = new Map();
    for (const message of result.messages) {
      if (message.role !== 'assistant' || message.messageId === 'opening') { messages.push(message); continue; }
      const processed = await plugins.postprocessMessage({ messageId: message.messageId, role: message.role, text: message.text });
      if (processed.results.length && processed.message.text !== (message.displayText ?? message.text))
        pluginEdits.set(message.messageId, processed.message.text);
      messages.push(processed.results.length ? { ...message, displayText: processed.message.text } : message);
    }
    const variables = plugins.readVariables(result.memoryScope);
    const value = { ...result, messages, ...(Object.keys(variables).length ? { visualUi: { ...result.visualUi,
      snapshot: { ...result.visualUi.snapshot, values: { ...result.visualUi.snapshot.values, pluginVariables: variables } } } } : {}) };
    return finishDisplay(rowFor(input), value, { pluginEdits });
  };
  return Object.freeze(projected);
}
