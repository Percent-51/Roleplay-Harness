const imported = ['stPackingAssociateArray', 'stPackingContext', 'stPackingBindRow', 'stPackingInherit',
    'stPackingMark', 'stPackingOmitTail', 'stPackingRetain', 'stPackingBudget', 'stPackingComplete'];
function replaceOnce(body, before, after, name, edits) {
    const at = body.indexOf(before);
    if (at < 0 || body.indexOf(before, at + before.length) !== -1) throw new Error(`ST_PACKING_ANCHOR:${name}`);
    edits.push({ name, before, after });
    return body.slice(0, at) + after + body.slice(at + before.length);
}
export function projectStNativePackingEvidence({ enabled = false, openaiBody, promptManagerBody,
    moduleSpecifier = '/scripts/context-evidence/native-packing-context.mjs' } = {}) {
    if (typeof openaiBody !== 'string' || typeof promptManagerBody !== 'string') throw new TypeError('ST_PACKING_SOURCE_REQUIRED');
    if (enabled !== true) return { openaiBody, promptManagerBody, edits: [], sourceInstalled: false, capabilityEnabled: false };
    if (typeof moduleSpecifier !== 'string' || !moduleSpecifier.startsWith('/') || /[\r\n?#]/.test(moduleSpecifier))
        throw new TypeError('ST_PACKING_MODULE_URL_REQUIRED');
    const edits = [];
    const edit = (before, after, name) => { openaiBody = replaceOnce(openaiBody, before, after, name, edits); };
    edit('function setOpenAIMessages(chat) {', 'function setOpenAIMessages(chat, packingEvidence) {', 'conversion-context');
    edit('function setOpenAIMessages(chat, packingEvidence) {\n    let j = 0;\n    // clean openai msgs\n    const messages = [];', 'function setOpenAIMessages(chat, packingEvidence) {\n    let j = 0;\n    // clean openai msgs\n    const messages = [];\n    stPackingAssociateArray(messages, packingEvidence);', 'conversion-array');
    edit('if (chat[j].extra?.[IGNORE_SYMBOL]) {\n            j++;',
        'if (chat[j].extra?.[IGNORE_SYMBOL]) {\n            stPackingBindRow(packingEvidence, chat[j], chat[j], j);\n            stPackingMark(packingEvidence, \'ignore-symbol\', chat[j]);\n            j++;', 'ignore');
    const assigned = "messages[i] = { 'role': role, 'content': content, name: name, 'media': media, 'mediaDisplay': mediaDisplay, 'mediaIndex': mediaIndex, 'invocations': invocations, 'signature': signature, 'reasoning': reasoning };";
    edit(assigned, `${assigned}\n        stPackingBindRow(packingEvidence, messages[i], chat[j], j);\n        stPackingAssociateArray(messages, packingEvidence);`, 'conversion-source');
    edit("async function populateChatHistory(messages, prompts, chatCompletion, type = null, cyclePrompt = null) {",
        "async function populateChatHistory(messages, prompts, chatCompletion, type = null, cyclePrompt = null) {\n    const packingEvidence = stPackingContext(messages);", 'history-context');
    edit("const continueMessage = messages.splice(continueMessageIndex, 1)[0];",
        "const continueMessage = messages.splice(continueMessageIndex, 1)[0];\n            stPackingMark(packingEvidence, 'continue-nudge', continueMessage);", 'continue-nudge');
    edit("let previousAssistantReasoning = '';", "let previousAssistantReasoning = '';\n            let packingReasoningSource = null;\n            let packingBorrowedReasoning = false;", 'tool-reasoning-state');
    edit("previousAssistantReasoning = String(candidate.reasoning ?? '');",
        "previousAssistantReasoning = String(candidate.reasoning ?? '');\n                            if (previousAssistantReasoning) packingReasoningSource = candidate;", 'active-reasoning-source');
    edit('previousAssistantReasoning = candidateReasoning;',
        'previousAssistantReasoning = candidateReasoning;\n                            packingReasoningSource = candidate;', 'broad-reasoning-source');
    edit('clone.reasoning = previousAssistantReasoning;',
        'clone.reasoning = previousAssistantReasoning;\n                    packingBorrowedReasoning = true;', 'borrowed-reasoning');
    edit("chatCompletion.insertAtStart(toolCallMessage, 'chatHistory');\n            } else {\n                break;",
        "chatCompletion.insertAtStart(toolCallMessage, 'chatHistory');\n                stPackingRetain(packingEvidence, chatPrompt, [toolCallMessage, ...toolResultMessages], packingBorrowedReasoning ? packingReasoningSource : null);\n            } else {\n                stPackingOmitTail(packingEvidence, chatPool, index, 'tool-bundle', {tokens: toolCallMessage.tokens + toolResultMessages.reduce((sum, result) => sum + result.tokens, 0)});\n                break;", 'tool-gate');
    edit("chatCompletion.insertAtStart(chatMessage, 'chatHistory');\n        } else {\n            break;",
        "chatCompletion.insertAtStart(chatMessage, 'chatHistory');\n            if (chatMessage.content || chatMessage.tool_calls) stPackingRetain(packingEvidence, chatPrompt, [chatMessage]);\n            else stPackingMark(packingEvidence, 'empty-not-inserted', chatPrompt, {tokens: chatMessage.tokens});\n        } else {\n            stPackingOmitTail(packingEvidence, chatPool, index, 'message', chatMessage);\n            break;", 'message-gate');
    edit("const chatMessage = messages.shift();\n        const isAssistantRole", "const chatMessage = messages.shift();\n        stPackingMark(stPackingContext(messages), 'continue-prefill', chatMessage);\n        const isAssistantRole", 'continue-prefill');
    edit('messages = await populationInjectionPrompts(absolutePrompts, messages);',
        'const packingEvidenceBeforeInjection = stPackingContext(messages);\n    messages = await populationInjectionPrompts(absolutePrompts, messages);\n    stPackingAssociateArray(messages, packingEvidenceBeforeInjection);', 'injection-array');
    edit('chatCompletion.setTokenBudget(userSettings.openai_max_context, userSettings.openai_max_tokens);',
        'chatCompletion.setTokenBudget(userSettings.openai_max_context, userSettings.openai_max_tokens);\n    stPackingBudget(stPackingContext(messages), userSettings.openai_max_context, userSettings.openai_max_tokens, chatCompletion.tokenBudget);', 'budget');
    edit('await populateChatCompletion(prompts, chatCompletion, { bias, quietPrompt, quietImage, type, cyclePrompt, messages, messageExamples });',
        'await populateChatCompletion(prompts, chatCompletion, { bias, quietPrompt, quietImage, type, cyclePrompt, messages, messageExamples });\n        stPackingComplete(stPackingContext(messages));', 'complete');
    edit('} catch (error) {\n        if (error instanceof TokenBudgetExceededError)',
        '} catch (error) {\n        stPackingComplete(stPackingContext(messages), error);\n        if (error instanceof TokenBudgetExceededError)', 'partial');
    edit('return Message.createAsync(prompt.role, prompt.content, prompt.identifier);',
        'return Message.createAsync(prompt.role, prompt.content, prompt.identifier).then(message => stPackingInherit(message, prompt));', 'native-message-inherit');
    openaiBody = `import { ${imported.join(', ')} } from ${JSON.stringify(moduleSpecifier)};\n` + openaiBody;
    // Prompt's constructor loses extra fields by design; preserve provenance outside it.
    const promptEdits = [];
    promptManagerBody = replaceOnce(promptManagerBody,
        'constructor({ identifier, role, content, name, system_prompt, position, injection_depth, injection_position, forbid_overrides, extension, injection_order, injection_trigger } = {}) {',
        'constructor(packingOriginal = {}) {\n        const { identifier, role, content, name, system_prompt, position, injection_depth, injection_position, forbid_overrides, extension, injection_order, injection_trigger } = packingOriginal;\n        stPackingInherit(this, packingOriginal);', 'prompt-inherit', promptEdits);
    promptManagerBody = `import { stPackingInherit } from ${JSON.stringify(moduleSpecifier)};\n` + promptManagerBody;
    return { openaiBody, promptManagerBody, edits: [...edits.map(edit => ({ file: 'openai', ...edit })), ...promptEdits.map(edit => ({ file: 'PromptManager', ...edit }))],
        moduleSpecifier, sourceInstalled: false, capabilityEnabled: false };
}

