const drift = message => Object.assign(new Error(message), { code: 'ST_UNIFIED_SOURCE_DRIFT' });
function once(source, before, after) {
  if (typeof source !== 'string' || source.split(before).length !== 2) throw drift(`Automatic Quick Reply source anchor missing or repeated: ${before}`);
  return source.replace(before, () => after);
}

/** Explicit opt-in at the original /script.js URL, after the execution projection.
 * Exposes the exact original Send-button mutex, not another Generate entry point.
 * No initialization, callback execution or model IO is performed by this projector.
 */
export function projectSt119QuickReplyAutoSendScriptCandidate(source) {
  const marker = 'worldRuntimeQuickReplyAutoSend';
  if (typeof source !== 'string' || source.includes(marker)) throw drift('Automatic Quick Reply script is already projected or absent');
  const mutex = `    const userInputGenerateMutex = new SimpleMutex(sendTextareaMessage);
    $('#send_but').on('click', async function () {
        await userInputGenerateMutex.update();
    });`;
  let output = once(source, mutex, `    const userInputGenerateMutex = new SimpleMutex(sendTextareaMessage);
    worldRuntimeQuickReplyAutoSend = () => userInputGenerateMutex.update();
    worldRuntimeQuickReplyAutoBusy = () => userInputGenerateMutex.isBusy;
    $('#send_but').on('click', async function () {
        await userInputGenerateMutex.update();
    });`);
  output = once(output,
    '    busy() { return isGenerating() || isChatSaving || isExecutingCommandsFromChatInput || Popup.util.isPopupOpen(); },',
    '    busy() { return isGenerating() || isChatSaving || isExecutingCommandsFromChatInput || Popup.util.isPopupOpen() || worldRuntimeQuickReplyAutoBusy(); },');
  return once(output, 'export const worldRuntimeExecution = Object.freeze({', `let worldRuntimeQuickReplyAutoSend;
let worldRuntimeQuickReplyAutoBusy = () => false;
export const worldRuntimeExecution = Object.freeze({
    autoQuickReplySend() {
        if (!worldRuntimeQuickReplyAutoSend) throw Object.assign(new Error('Original Send mutex is not initialized'), { code: 'ST_UNIFIED_DOCUMENT_DEPENDENCY' });
        return worldRuntimeQuickReplyAutoSend();
    },`);
}

/** Original or existing manual-projected QuickReplySet, served at its native URL.
 * Native click dispatch never awaited the async listener. Keep this branch equally
 * non-awaited: before-generation and nested original events retain their order.
 */
export function projectSt119QuickReplyAutoSendSetCandidate(source) {
  if (typeof source !== 'string' || source.includes('worldRuntimeExecution.autoQuickReplySend')) throw drift('Automatic Quick Reply Set is already projected or absent');
  let output = once(source, "import { getRequestHeaders, substituteParams } from '../../../../script.js';",
    "import { getRequestHeaders, substituteParams, worldRuntimeExecution } from '../../../../script.js';");
  return once(output, "document.querySelector('#send_but').click();",
    "(options.isAutoExecute ? worldRuntimeExecution.autoQuickReplySend() : document.querySelector('#send_but').click());");
}

/** Auto opt-in must make the accepted parent Send occupy the same native mutex.
 * Original export, all identity/edit/online/error checks, and default modules stay
 * unchanged. Both existing endpoints ignore the native Send return value.
 */
export function projectSt119QuickReplyAutoSendBindingCandidate(source) {
  if (typeof source !== 'string' || !source.includes('export function bindSt119Execution(') || source.includes('st.worldRuntimeExecution.autoQuickReplySend()')) {
    throw drift('Automatic Quick Reply binding is absent or already projected');
  }
  return once(source, 'composer.set(text); await st.sendTextareaMessage();',
    'composer.set(text); await st.worldRuntimeExecution.autoQuickReplySend();');
}

export function projectSt119QuickReplyAutoSendPlayerCandidate(source) {
  if (typeof source !== 'string' || !source.includes('export function wrapSt119QuickReplyPlayerRendererCandidate(') || source.includes('st.worldRuntimeExecution.autoQuickReplySend()')) {
    throw drift('Automatic Quick Reply player is absent or already projected');
  }
  return once(source, 'await st.sendTextareaMessage();', 'await st.worldRuntimeExecution.autoQuickReplySend();');
}
