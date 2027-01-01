// Fixed-source observations only. Never installed into the vendor files or v1.
function drift(message) {
  throw Object.assign(new Error(message), { code: 'ST_UNIFIED_SOURCE_DRIFT' });
}
function replaceOnce(source, before, after) {
  const index = source.indexOf(before);
  if (index < 0 || source.indexOf(before, index + before.length) >= 0) {
    drift('ST 1.19.0 native work-event anchor missing or repeated: ' + before.split('\n')[0]);
  }
  return source.slice(0, index) + after + source.slice(index + before.length);
}

const FILE_BODY = method => `        const messageBlock = $(this).closest('.mes');
        const messageId = Number(messageBlock.attr('mesid'));
        const fileBlock = $(this).closest('.mes_file_container');
        const fileIndex = Number(fileBlock.attr('data-index'));
        await ${method};`;
const MEDIA_BODY = (destructure, expression) => `        const { ${destructure} } = getMediaContainerInfo.call(this);
        ${expression};`;
const SCRIPT_CHAT_IMPORT = "import { appendFileContent, hasPendingFileAttachment, populateFileAttachment, decodeStyleTags, encodeStyleTags, isExternalMediaAllowed, preserveNeutralChat, restoreNeutralChat, formatCreatorNotes, initChatUtilities, addDOMPurifyHooks } from './scripts/chats.js';";
const REASONING_SCRIPT_IMPORT = "import { chat, closeMessageEditor, event_types, eventSource, main_api, messageFormatting, saveChatConditional, saveChatDebounced, saveSettingsDebounced, substituteParams, syncMesToSwipe, updateMessageBlock } from '../script.js';";
const HANDLERS = [
  ['$(document)', '.mes_file_delete', FILE_BODY('deleteMessageFile(messageBlock, messageId, fileIndex)')],
  ['$(document)', '.mes_file_open', FILE_BODY('viewMessageFile(messageId, fileIndex)')],
  ['chatElement', '.mes_img', MEDIA_BODY('messageId, mediaIndex', 'expandMessageMedia(messageId, mediaIndex)')],
  ['chatElement', '.mes_media_enlarge', MEDIA_BODY('messageId, mediaIndex', 'expandMessageMedia(messageId, mediaIndex).click()')],
  ['chatElement', '.mes_media_delete', MEDIA_BODY('messageId, mediaIndex, messageBlock', 'await deleteMessageMedia(messageId, mediaIndex, messageBlock)')],
  ['chatElement', '.mes_media_list', MEDIA_BODY('messageId, messageBlock', 'await switchMessageMediaDisplay(messageId, messageBlock, MEDIA_DISPLAY.GALLERY)')],
  ['chatElement', '.mes_media_gallery', MEDIA_BODY('messageId, messageBlock', 'await switchMessageMediaDisplay(messageId, messageBlock, MEDIA_DISPLAY.LIST)')],
  ['chatElement', '.mes_img_swipe_left', MEDIA_BODY('messageId, messageBlock', 'await onImageSwiped(messageId, messageBlock, SWIPE_DIRECTION.LEFT)')],
  ['chatElement', '.mes_img_swipe_right', MEDIA_BODY('messageId, messageBlock', 'await onImageSwiped(messageId, messageBlock, SWIPE_DIRECTION.RIGHT)')],
];

// This export lives in the original /scripts/chats.js module identity. Only the
// explicit managed dispatch awaits observed callbacks; ordinary native events
// still invoke their original operations at the original time.
const OBSERVER = `
// world-runtime-contract: observe exact native work events, not global tasks.
const worldRuntimeWorkEventTasks = new WeakMap();
export const worldRuntimeWorkEvents = Object.freeze({
    track(event, operation) {
        const tasks = worldRuntimeWorkEventTasks.get(event.originalEvent ?? event);
        let result;
        try { result = operation(); }
        catch (error) {
            // DOM dispatch reports synchronous listener errors instead of
            // throwing them to its caller. Keep the original error on this
            // managed Event; ordinary unobserved native listeners still throw.
            if (!tasks) throw error;
            tasks.push(Promise.reject(error));
            return;
        }
        if (tasks) tasks.push(Promise.resolve(result));
        return result;
    },
    async dispatch(target, event) {
        const tasks = [];
        const previousPopups = new Set(Popup.util.popups);
        worldRuntimeWorkEventTasks.set(event, tasks);
        try {
            target.dispatchEvent(event);
            const results = await Promise.allSettled(tasks);
            // Image expansion and file display intentionally do not return
            // Popup.show(). Keep their newly opened original dialogs in-flight
            // until original onClose/animation removes them, not just click ACK.
            const dialogs = Popup.util.popups.filter(popup => !previousPopups.has(popup)).map(popup => popup.dlg);
            if (dialogs.some(dialog => document.body.contains(dialog))) {
                await new Promise(resolve => {
                    const observer = new MutationObserver(() => {
                        if (dialogs.every(dialog => !document.body.contains(dialog))) { observer.disconnect(); resolve(); }
                    });
                    observer.observe(document.body, { childList: true, subtree: true });
                });
            }
            for (const result of results) if (result.status === 'rejected') throw result.reason;
        } finally { worldRuntimeWorkEventTasks.delete(event); }
    },
});
`;

export function projectSt119ChatWorkSource(source) {
  if (typeof source !== 'string' || source.includes('worldRuntimeWorkEvents')) drift('ST native chat work source is missing or already projected');
  let projected = source;
  for (const [receiver, selector, body] of HANDLERS) {
    const start = `    ${receiver}.on('click', '${selector}', `;
    projected = replaceOnce(projected, `${start}async function () {\n${body}\n    });`,
      `${start}function (event) {\n        return worldRuntimeWorkEvents.track(event, async () => {\n${body}\n        });\n    });`);
  }
  return projected + OBSERVER;
}

export function projectSt119CopyEventsSource(source) {
  if (typeof source !== 'string' || source.includes('worldRuntimeWorkEvents')) drift('ST native copy source is missing or already projected');
  const before = `        copyButton.addEventListener('pointerup', async function () {
            const text = codeBlocks.get(i).textContent;
            await copyText(text);
            toastr.info(t\`Copied!\`, '', { timeOut: 2000 });
        });`;
  const after = `        copyButton.addEventListener('pointerup', function (event) {
            return worldRuntimeWorkEvents.track(event, async () => {
            const text = codeBlocks.get(i).textContent;
            await copyText(text);
            toastr.info(t\`Copied!\`, '', { timeOut: 2000 });
            });
        });`;
  // Extending the existing edge preserves the stock SCC traversal order. A new
  // leading chats.js import changes evaluation of the native slash-command cycle.
  return replaceOnce(replaceOnce(source, before, after), SCRIPT_CHAT_IMPORT,
    SCRIPT_CHAT_IMPORT.replace('import { ', 'import { worldRuntimeWorkEvents, ') + '\nexport { worldRuntimeWorkEvents };');
}

const REASONING_HANDLERS = [
  ['click', '.mes_reasoning_details', false, 'e'],
  ['click', '.mes_reasoning_header', false, 'e'],
  ['click', '.mes_reasoning_copy', false, 'e', true],
  ['click', '.mes_reasoning_edit', false, 'e'],
  ['click', '.mes_reasoning_close_all', false, 'e'],
  ['click', '.mes_reasoning_edit_done', true, 'e'],
  ['click', '.mes_reasoning_edit_cancel', false, 'e'],
  ['click', '.mes_reasoning_delete', true, 'e'],
  ['pointerup', '.mes_reasoning_copy', true, ''],
  ['input', '.reasoning_edit_textarea', false, ''],
];

export function projectSt119ReasoningWorkSource(source) {
  if (typeof source !== 'string' || source.includes('worldRuntimeWorkEvents')) drift('ST native reasoning source is missing or already projected');
  let projected = source;
  for (const [type, selector, asynchronous, argument, arrow] of REASONING_HANDLERS) {
    const start = `    $(document).on('${type}', '${selector}', ${arrow ? `(${argument}) =>` : `${asynchronous ? 'async ' : ''}function (${argument})`} {\n`;
    const index = projected.indexOf(start);
    if (index < 0 || projected.indexOf(start, index + start.length) >= 0) drift('ST native reasoning event anchor missing or repeated: ' + selector);
    const end = projected.indexOf('\n    });', index + start.length);
    if (end < 0) drift('ST native reasoning event end is missing: ' + selector);
    const body = projected.slice(index + start.length, end);
    const event = argument || 'event';
    projected = replaceOnce(projected, projected.slice(index, end + '\n    });'.length),
      `    $(document).on('${type}', '${selector}', function (${event}) {\n` +
      `        return worldRuntimeWorkEvents.track(${event}, ${asynchronous ? 'async ' : ''}() => {\n${body}\n        });\n    });`);
  }
  return replaceOnce(projected, REASONING_SCRIPT_IMPORT,
    REASONING_SCRIPT_IMPORT.replace('import { ', 'import { worldRuntimeWorkEvents, '));
}
