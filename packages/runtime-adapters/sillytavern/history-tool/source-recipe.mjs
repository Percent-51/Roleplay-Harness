/** New opt-in build-only source. All shared callers remain unchanged on disk. */
export function projectStHistoryToolSources(input={}){
  const names=['bindingBody','playBody','runtimeBody','scriptBody','openaiBody','toolBody'],bodies=Object.fromEntries(names.map(name=>[name,input[name]])),edits=[];
  if(names.some(name=>typeof bodies[name]!=='string'))throw new TypeError('ST_HISTORY_COMPLETE_SOURCES');
  const moduleUrl=input.moduleUrl??'/scripts/history-tool/browser.mjs';
  const edit=(file,before,after)=>{if(bodies[file].split(before).length!==2)throw Object.assign(new Error('ST_HISTORY_SOURCE_DRIFT:'+file+':'+before.slice(0,70)),{code:'ST_HISTORY_SOURCE_DRIFT'});bodies[file]=bodies[file].replace(before,after);edits.push({file,before,after});};
  edit('playBody','task = Promise.resolve().then(() => finish(record, () => action ? native.action(request) : native.send(request), input.requestId, request.actionId));',
    `const historyController = native.historyTool ? new AbortController() : null;
      const historyAcceptance = historyController && Object.freeze({ record, run, requestId: input.requestId, workId: active.workId, sessionId: active.sessionId, signal: historyController.signal,
        assertCurrent() { if (run?.runId !== record.runId || run.requestId !== input.requestId || !task || journal(readNative())[input.requestId] !== record || record.state !== 'accepted') throw fail('ST_HISTORY_ACCEPTANCE', '原persist后record/run已改变'); } });
      if (historyController) run.historyController = historyController;
      const invokeNative = () => action ? native.action(request, historyAcceptance) : native.send(request, historyAcceptance);
      task = Promise.resolve().then(() => finish(record, invokeNative, input.requestId, request.actionId));`);
  edit('playBody','try { await native.cancel(); }','try { current.historyController?.abort(); await native.cancel(); }');
  edit('bindingBody','composer, renderer, readIdentity, isGroupCancellation, errors = st?.worldRuntimeExecution?.errors }) {','composer, renderer, readIdentity, isGroupCancellation, historyTool = null, errors = st?.worldRuntimeExecution?.errors }) {');
  edit('bindingBody','open: locate,','open: locate,\n    historyTool,');
  edit('bindingBody','async send({ text }) {','async send({ text }, acceptedHistory) {');
  edit('bindingBody','return observeOperation(async () => { composer.set(text); await st.sendTextareaMessage(); });',
    'return observeOperation(() => { const task = async () => { composer.set(text); await st.sendTextareaMessage(); }; return historyTool ? historyTool.withOperation(acceptedHistory, task) : task(); });');
  edit('bindingBody','async action(input) {','async action(input, acceptedHistory) {');
  edit('bindingBody','return observeOperation(() => renderer.action(input));','return observeOperation(() => historyTool ? historyTool.withOperation(acceptedHistory, () => renderer.action(input)) : renderer.action(input));');
  edit('runtimeBody','managed, installMemory = null, helperIntegration = null, fetchImpl', 'managed, installMemory = null, historyTool = null, helperIntegration = null, fetchImpl');
  edit('runtimeBody','const native = bindSt119Execution({ st, getContext, renderer, readIdentity,','const native = bindSt119Execution({ st, getContext, renderer, readIdentity, historyTool,');
  // A constructor-only installation seam; a public configuration cannot create this client.
  edit('runtimeBody','const detached = await renderer.detach();','if (historyTool) { historyTool.beginRetire(); await historyTool.flush(); }\n      const detached = await renderer.detach();');
  edit('runtimeBody','stopped = true;\n      retireHelperMessageBinding();','if (historyTool) await historyTool.retire();\n      stopped = true;\n      retireHelperMessageBinding();');
  edit('scriptBody','let [prompt, counts] = await prepareOpenAIMessages({','let [prompt, counts] = await prepareOpenAIMessages({\n                historySignal: signal ?? abortController?.signal,');
  edit('openaiBody','    messageExamples,\n}, dryRun) {','    messageExamples,\n    historySignal,\n}, dryRun) {');
  edit('openaiBody','const userSettings = promptManager.serviceSettings;','const userSettings = promptManager.serviceSettings;\n    const historyPrepared = !dryRun && stHistoryTool()?.hasOperation() ? Object.freeze({type, signal: historySignal, messages}) : null;\n    if (historyPrepared) await stHistoryTool().beforePacking(historyPrepared, async () => (await createGenerationParameters(oai_settings, getChatCompletionModel(oai_settings), type, messages, {})).generate_data);');
  edit('openaiBody','return [chat, promptManager.tokenHandler.counts];','if (historyPrepared) stHistoryPreparedMessages.set(chat, historyPrepared);\n    return [chat, promptManager.tokenHandler.counts];');
  edit('openaiBody','    const model = getChatCompletionModel(oai_settings);\n    const { generate_data, stream, canMultiSwipe }', '    const model = getChatCompletionModel(oai_settings);\n    const history = stHistoryTool();\n    const historyPrepared = history?.hasOperation() ? stHistoryPreparedMessages.get(messages) : null;\n    const { generate_data, stream, canMultiSwipe }');
  edit('openaiBody',`    const response = await fetch(generate_url, {
        method: 'POST',
        body: JSON.stringify(generate_data),
        headers: getRequestHeaders(),
        signal: signal,
    });`, `    const originalStart = (historyHeaders = {}) => fetch(generate_url, {
        method: 'POST', body: JSON.stringify(generate_data), headers: {...getRequestHeaders(), ...historyHeaders}, signal,
    });
    const response = await (history?.hasOperation() ? history.dispatch(historyPrepared, generate_data, originalStart) : originalStart());`);
  edit('openaiBody','ToolManager.parseToolCalls(toolCalls, parsed, state.toolSignatures);','ToolManager.parseToolCalls(toolCalls, parsed, state.toolSignatures);\n                if (history?.hasOperation()) history.associate(response, toolCalls);');
  edit('openaiBody','const data = await response.json();\n\n        checkQuotaError(data);','const data = await response.json();\n        if (history?.hasOperation()) history.associate(response, data);\n\n        checkQuotaError(data);');
  edit('scriptBody','await ToolManager.invokeFunctionTools(streamingProcessor.toolCalls, {\n                    reasoningText: streamingProcessor.reasoningHandler.reasoning,\n                });','await (stHistoryTool()?.hasOperation() ? stHistoryTool().invokeTools(ToolManager, streamingProcessor.toolCalls, { reasoningText: streamingProcessor.reasoningHandler.reasoning }) : ToolManager.invokeFunctionTools(streamingProcessor.toolCalls, { reasoningText: streamingProcessor.reasoningHandler.reasoning }));');
  edit('scriptBody','await ToolManager.invokeFunctionTools(data, { reasoningText: reasoning });','await (stHistoryTool()?.hasOperation() ? stHistoryTool().invokeTools(ToolManager, data, { reasoningText: reasoning }) : ToolManager.invokeFunctionTools(data, { reasoningText: reasoning }));');
  edit('toolBody','const toolResult = await ToolManager.invokeFunctionTool(name, parameters);','const task = () => ToolManager.invokeFunctionTool(name, parameters);\n            const toolResult = await (stHistoryTool()?.hasOperation() ? stHistoryTool().invokeCall(data, toolCall, task, encodeStHistoryBundle) : task());');
  const saveAnchor='await ToolManager.saveFunctionToolInvocations(invocationResult.invocations);';
  if(bodies.scriptBody.split(saveAnchor).length!==3)throw Object.assign(new Error('原stream/nonstream save锚应各一'),{code:'ST_HISTORY_SOURCE_DRIFT'});
  bodies.scriptBody=bodies.scriptBody.replaceAll(saveAnchor,saveAnchor+'\n                if (stHistoryTool()?.hasOperation()) await stHistoryTool().saved(invocationResult.invocations);');
  edits.push({file:'scriptBody',before:saveAnchor,after:saveAnchor+'\n                if (stHistoryTool()?.hasOperation()) await stHistoryTool().saved(invocationResult.invocations);',count:2});
  const imports=`import { stHistoryTool } from ${JSON.stringify(moduleUrl)};\n`;
  for(const name of ['scriptBody','openaiBody','toolBody'])bodies[name]=imports+bodies[name];
  bodies.openaiBody='const stHistoryPreparedMessages = new WeakMap();\n'+bodies.openaiBody+`\nexport async function encodeStHistoryBundle(call, reasoning, content) {
    const includeSignature = isReasoningSignatureSupported();
    const mode = interleaved_reasoning_providers.includes(oai_settings.chat_completion_source) ? getEffectiveToolReasoningMode() : tool_reasoning_modes.DISABLED;
    const includeReasoning = mode !== tool_reasoning_modes.DISABLED;
    const invocation = {id:call.id,name:call.function.name,parameters:typeof call.function.arguments==='string'?call.function.arguments:JSON.stringify(call.function.arguments),signature:call.signature??null,reasoning};
    const assistant = await Message.createAsync('assistant', undefined, 'history-'+call.id);
    await assistant.setToolCalls([invocation], includeSignature, includeReasoning);
    return [{role:'assistant',content:assistant.content,...(assistant.tool_calls&&{tool_calls:assistant.tool_calls}),...(assistant.reasoning&&{reasoning:assistant.reasoning})},{role:'tool',tool_call_id:call.id,content}];
}\n`;
  bodies.toolBody=`import { encodeStHistoryBundle } from './openai.js';\n`+bodies.toolBody;
  return {...bodies,edits,requiresTrustedClient:true,sourceInstalled:false,capabilityEnabled:false};
}



