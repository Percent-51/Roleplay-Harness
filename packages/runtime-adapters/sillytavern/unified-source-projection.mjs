import { projectStStreamingInitializationCleanup } from './streaming-initialization-cleanup-projection.mjs';
// Additive ST 1.19.0 candidate: no IO, route installation, or native startup.
// Serve the result AS /script.js in a dedicated instance, never at a second URL:
// stock modules import ../script.js and must share its single module identity.
const READY = 'jQuery(async function () {';
const INITIALIZE = '    await firstLoadInit();';
const LIBRARY_UI_INIT = '    initBulkEdit();';
const STREAM_CATCH = `        } catch (err) {
            // in the case of a self-inflicted abort, we have already cleaned up
            if (!this.isFinished) {
                console.error(err);`;

function drift(message) {
  throw Object.assign(new Error(message), { code: 'ST_UNIFIED_SOURCE_DRIFT' });
}
function unique(source, text) {
  const index = source.indexOf(text);
  if (index < 0 || source.indexOf(text, index + text.length) !== -1) drift(`ST 1.19.0 source anchor missing or repeated: ${text}`);
  return index;
}

/**
 * Project the fixed source already supplied by the managed instance owner.
 * The caller must preserve upstream license/NOTICE and original module URL.
 * This does not provide a DOM or attest that initialization is ready for use.
 */
export function projectSt119ExecutionSource(source) {
  if (typeof source !== 'string') drift('ST 1.19.0 JavaScript source is required');
  unique(source, 'let abortController = new AbortController();');
  unique(source, 'async function firstLoadInit() {');
  unique(source, 'export async function sendTextareaMessage() {');
  const start = unique(source, READY);
  if (unique(source, LIBRARY_UI_INIT) >= start) drift('ST character-library initializer moved outside firstLoadInit');
  unique(source.slice(start), INITIALIZE);
  // Fixed 1.19.0 ends in this ready closure. Requiring the exact terminal shape
  // prevents accidentally cutting subsequent code or matching a nested closure.
  const trimmed = source.trimEnd();
  if (!trimmed.endsWith('\n});') || start >= trimmed.length - 4) drift('ST ready closure is no longer the terminal block');
  if (unique(source, STREAM_CATCH) >= start) drift('ST streaming catch moved inside the ready closure');
  if (source.includes('worldRuntimeExecution')) drift('ST source is already projected or uses the reserved export');
  const before = source.slice(0, start).replace(LIBRARY_UI_INIT,
    '    // Dedicated execution has no stock character-library selection/menu DOM.\n' +
    '    // Keep native character data and generation; omit only its UI initializer.').replace(STREAM_CATCH,
    STREAM_CATCH.replace('                console.error(err);',
      '                worldRuntimeFault = { revision: ++worldRuntimeFaultRevision, error: err };\n                console.error(err);'));
  const body = trimmed.slice(start + READY.length, -4);
  return projectStStreamingInitializationCleanup(`${before}
// world-runtime-contract: explicit dedicated-document startup. Upstream body below.
let worldRuntimeInitialization;
let worldRuntimeFaultRevision = 0;
let worldRuntimeFault = null;
const worldRuntimeInitialize = async function () {${body}
};
export const worldRuntimeExecution = Object.freeze({
    initialize() {
        // Assign before running the original body, including synchronous failures.
        // A failed/partly initialized document is not silently initialized again.
        return worldRuntimeInitialization ??= Promise.resolve().then(() => worldRuntimeInitialize.call(document));
    },
    abortSignal() { return abortController?.signal ?? null; },
    busy() { return isGenerating() || isChatSaving || isExecutingCommandsFromChatInput || Popup.util.isPopupOpen(); },
    editing() { return this_edit_mes_id >= 0 || swipeState !== SWIPE_STATE.NONE; },
    errors: Object.freeze({
        mark() { return worldRuntimeFaultRevision; },
        since(mark) { return worldRuntimeFault && worldRuntimeFault.revision > mark ? worldRuntimeFault.error : null; },
    }),
});
`);
}
