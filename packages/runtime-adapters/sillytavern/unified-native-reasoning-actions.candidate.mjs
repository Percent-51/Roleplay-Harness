export const ST_NATIVE_REASONING_ACTIONS_REVISION = 'native-direct-reasoning-completions-r3';
const fail = message => { throw Object.assign(new Error(message), { code: 'ST_UNIFIED_SOURCE_DRIFT' }); };
function once(source, before, after) {
  if (typeof source !== 'string' || source.split(before).length !== 2) fail('Fixed ST reasoning action source anchor missing or repeated');
  return source.replace(before, after);
}

/** Fixed stock visibility is a dependency of both original :visible triggers.
 * Native messageEdit's inline display remains the owner when an editor opens. */
export function addStNativeReasoningActionStyleCandidate(html) {
  if (!html?.includes('id="world-runtime-native-reasoning-view-style"') ||
      html.includes('world-runtime-native-reasoning-action-style')) {
    fail('Reasoning completion visibility requires the admitted synchronous-view document');
  }
  return once(html, '</head>', '<style id="world-runtime-native-reasoning-action-style">' +
    '#world-runtime-native-content-stage .mes_edit_buttons{display:none}</style></head>');
}

/** Observe only the synchronous dispatch span of fixed original jQuery triggers.
 * Restore it before awaiting tasks so unrelated user Events keep their identity. */
export function projectStNativeReasoningActionChatSourceCandidate(source) {
  if (!source?.includes('trackSynchronousView') || source.includes('worldRuntimeNestedTriggeredTasks')) {
    fail('Reasoning actions require the single synchronous-view/direct observer');
  }
  let projected = once(source, 'let worldRuntimeNativeDirectGate = null;',
    'let worldRuntimeNativeDirectGate = null;\nlet worldRuntimeNestedTriggeredTasks = null;');
  const tasks = 'const tasks = worldRuntimeWorkEventTasks.get(event.originalEvent ?? event);';
  if (projected.split(tasks).length !== 3) fail('Both original Event collectors are required');
  projected = projected.replaceAll(tasks, 'const tasks = worldRuntimeWorkEventTasks.get(event.originalEvent ?? event) ?? worldRuntimeNestedTriggeredTasks;');
  return once(projected, '    trackSynchronousView(event, operation) {', `    async dispatchTriggered(operation) {
        const tasks = [], previous = worldRuntimeNestedTriggeredTasks;
        let originalError;
        worldRuntimeNestedTriggeredTasks = tasks;
        try { operation(); }
        catch (error) { originalError = error; }
        finally { worldRuntimeNestedTriggeredTasks = previous; }
        const results = await Promise.allSettled(tasks);
        if (originalError) throw originalError;
        for (const result of results) if (result.status === 'rejected') throw result.reason;
    },
    trackSynchronousView(event, operation) {`);
}

export function projectStNativeReasoningActionScriptSourceCandidate(source) {
  if (!source?.includes('worldRuntimeWorkEvents') || source.includes('worldRuntimeWorkEvents.dispatchTriggered')) {
    fail('Reasoning actions require the preserved original script/chats import edge');
  }
  let projected = once(source, `    $(document).on('click', '.mes_edit_done', async function () {
        await messageEditDone($(this));
    });`, `    $(document).on('click', '.mes_edit_done', function (event) {
        return worldRuntimeWorkEvents.track(event, async () => {
        await messageEditDone($(this));
        });
    });`);
  const trigger = `    const reasoningEditDone = mesBlock.find('.mes_reasoning_edit_done:visible');
    if (reasoningEditDone.length > 0) {
        reasoningEditDone.trigger('click');
    }`;
  return once(projected, trigger, trigger.replace("reasoningEditDone.trigger('click');",
    "await worldRuntimeWorkEvents.dispatchTriggered(() => reasoningEditDone.trigger('click'));"));
}

export function projectStNativeReasoningActionReasoningSourceCandidate(source) {
  if (!source?.includes('trackSynchronousView') || source.includes('worldRuntimeWorkEvents.dispatchTriggered')) {
    fail('Reasoning actions require the fixed synchronous-view reasoning callbacks');
  }
  return once(source, "        messageBlock.find('.mes_edit_done:visible').trigger('click');",
    "        await worldRuntimeWorkEvents.dispatchTriggered(() => messageBlock.find('.mes_edit_done:visible').trigger('click'));");
}

export function projectStNativeReasoningActionGateSourceCandidate(source) {
  if (source?.includes(ST_NATIVE_REASONING_ACTIONS_REVISION)) fail('Reasoning direct gate has already been projected');
  const click = "const CLICK='.mes_file_delete,.mes_file_open,.mes_img,.mes_media_enlarge,.mes_media_delete,.mes_media_list,.mes_media_gallery,.mes_img_swipe_left,.mes_img_swipe_right,.mes_img_caption';";
  let projected = once(source, click, click.replace("';", ",.mes_reasoning_edit_done,.mes_reasoning_delete,.mes_edit_done';"));
  return once(projected, "'native-direct-observed-actions-r1'", JSON.stringify(ST_NATIVE_REASONING_ACTIONS_REVISION));
}
