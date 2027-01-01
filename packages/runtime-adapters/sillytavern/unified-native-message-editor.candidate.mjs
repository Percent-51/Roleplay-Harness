export const ST_NATIVE_MESSAGE_EDITOR_REVISION = 'native-original-message-editor-r1';
const fail = message => { throw Object.assign(new Error(message), { code: 'ST_UNIFIED_SOURCE_DRIFT' }); };
function once(source, before, after) {
  if (typeof source !== 'string' || source.split(before).length !== 2) fail('Fixed native message editor source anchor missing or repeated');
  return source.replace(before, after);
}

export function projectStNativeMessageEditorChatSourceCandidate(source) {
  if (!source?.includes('trackTransientView') || source.includes('scheduleOriginalSave')) fail('Message editor requires the frozen clipboard/input observer');
  return once(source, '    observeScheduledSave(operation, schedule) {', `    reconcileOriginalMutation(event) {
        if (!event || !worldRuntimeWorkEventTasks.has(event.originalEvent ?? event)) return;
        return worldRuntimeNativeDirectGate?.reconcileOriginalMutation(event);
    },
    scheduleOriginalSave(event, operation) {
        const tasks = event && worldRuntimeWorkEventTasks.get(event.originalEvent ?? event);
        if (!tasks) return operation(); // Existing native callers retain their schedule/void contract.
        const previous = worldRuntimeScheduledTaskSink;
        worldRuntimeScheduledTaskSink = tasks;
        try { return operation(); }
        finally { worldRuntimeScheduledTaskSink = previous; }
    },
    observeScheduledSave(operation, schedule) {`);
}

export function projectStNativeMessageEditorScriptSourceCandidate(source) {
  if (!source?.includes('worldRuntimeWorkEvents.trackTransientView') || source.includes('worldRuntimeEditorTrack')) fail('Message editor requires the complete frozen clipboard script');
  let projected = source;
  for (const selector of ['.mes_edit', '.mes_edit_cancel', '.mes_edit_up', '.mes_edit_down', '.mes_edit_copy', '.mes_edit_delete']) {
    const signature = selector === '.mes_edit_delete' ? 'event, customData' : '';
    const prefix = `    $(document).on('click', '${selector}', async function (${signature}) {`;
    const start = projected.indexOf(prefix), end = projected.indexOf('\n    });', start) + '\n    });'.length;
    if (start < 0 || end < prefix.length) fail('Original editor callback missing: ' + selector);
    const block = projected.slice(start, end), body = block.slice(prefix.length, -'\n    });'.length);
    const track = selector === '.mes_edit' ? `        const worldRuntimeEditorTrack = this_edit_mes_id >= 0 ? 'track' : 'trackTransientView';\n        return worldRuntimeWorkEvents[worldRuntimeEditorTrack](event, async () => {`
      : '        return worldRuntimeWorkEvents.track(event, async () => {';
    projected = once(projected, block, `    $(document).on('click', '${selector}', function (${selector === '.mes_edit_delete' ? signature : 'event'}) {\n${track}${body}\n        });\n    });`);
  }
  const deletion = 'export async function deleteMessage(id, swipeDeletionIndex = undefined, askConfirmation = false, deleteToolCalls = true) {';
  const start = projected.indexOf(deletion), end = projected.indexOf('\n}', start) + 2;
  if (start < 0 || end < deletion.length) fail('Complete original deleteMessage missing');
  const original = projected.slice(start, end);
  const changed = once(once(original, deletion, deletion.replace('deleteToolCalls = true)', 'deleteToolCalls = true, worldRuntimeDeleteEvent = null)')),
    '    saveChatDebounced();', '    if (worldRuntimeDeleteEvent) await worldRuntimeWorkEvents.reconcileOriginalMutation(worldRuntimeDeleteEvent);\n    worldRuntimeWorkEvents.scheduleOriginalSave(worldRuntimeDeleteEvent, () => saveChatDebounced());');
  projected = once(projected, original, changed);
  projected = once(projected,
    '        await deleteMessage(Number(this_edit_mes_id), canDeleteSwipe ? selectedSwipe : undefined, power_user.confirm_message_delete && fromSlashCommand !== true);',
    '        await deleteMessage(Number(this_edit_mes_id), canDeleteSwipe ? selectedSwipe : undefined, power_user.confirm_message_delete && fromSlashCommand !== true, true, event);');
  const moveStart = projected.indexOf('async function messageEditMove(sourceId, targetId) {');
  const moveEnd = projected.indexOf('\n}', moveStart) + 2;
  if (moveStart < 0 || moveEnd < 2) fail('Complete original messageEditMove missing');
  const move = projected.slice(moveStart, moveEnd);
  projected = once(projected, move, once(once(move,
    'async function messageEditMove(sourceId, targetId) {',
    'async function messageEditMove(sourceId, targetId, worldRuntimeMoveEvent = null) {'),
    '    await saveChatConditional();', '    if (worldRuntimeMoveEvent) await worldRuntimeWorkEvents.reconcileOriginalMutation(worldRuntimeMoveEvent);\n    await saveChatConditional();'));
  const call = '        await messageEditMove(this_edit_mes_id, targetId);';
  if (projected.split(call).length !== 3) fail('Both fixed native move callbacks are required');
  projected = projected.replaceAll(call, '        await messageEditMove(this_edit_mes_id, targetId, event);');
  const copyStart = projected.indexOf("    $(document).on('click', '.mes_edit_copy', function (event) {");
  const copyEnd = projected.indexOf('\n    });', copyStart) + '\n    });'.length;
  if (copyStart < 0 || copyEnd < 2) fail('Complete projected message copy callback missing');
  const copy = projected.slice(copyStart, copyEnd);
  return once(projected, copy, once(copy, '        await saveChatConditional();',
    '        await worldRuntimeWorkEvents.reconcileOriginalMutation(event);\n        await saveChatConditional();'));
}

export function projectStNativeMessageEditorGateSourceCandidate(source) {
  if (!source?.includes('native-original-clipboard-view-r1') || source.includes(ST_NATIVE_MESSAGE_EDITOR_REVISION)) fail('Message editor requires the frozen clipboard gate');
  let projected = once(source, 'native-original-clipboard-view-r1', ST_NATIVE_MESSAGE_EDITOR_REVISION);
  projected = once(projected, ',.mes_edit_done\';', ',.mes_edit_done,.mes_edit,.mes_edit_cancel,.mes_edit_up,.mes_edit_down,.mes_edit_copy,.mes_edit_delete\';');
  projected = once(projected,
    "if(originalEvent.type!=='pointerup'||!originalEvent.target?.closest?.('.code-copy,.mes_reasoning_copy,.mes_copy'))",
    "if(!(originalEvent.type==='pointerup'&&originalEvent.target?.closest?.('.code-copy,.mes_reasoning_copy,.mes_copy'))&&!(originalEvent.type==='click'&&originalEvent.target?.closest?.('.mes_edit')))");
  projected = once(projected, 'isNativeTarget,onError,\n  uuid=', 'isNativeTarget,onError,onNativeEditSettled=null,\n  uuid=');
  projected = once(projected, '    captureTransient(event,operation){', `    reconcileOriginalMutation(event){
      const record=byEvent.get(event.originalEvent??event);
      if(!record?.started||!active.has(record.eventId))
        throw fail('ST_PLAY_RENDER_ACTION_STALE','Original native mutation has no accepted active Event');
      return onNativeEditSettled?.();
    },
    captureTransient(event,operation){`);
  return once(projected, '        return workEvents.executeOriginal(record.event,record.operations);', `        let value, originalError, failed=false;
        try { value=await workEvents.executeOriginal(record.event,record.operations); }
        catch(error) { failed=true; originalError=error; }
        try { if(onNativeEditSettled)await onNativeEditSettled(); }
        catch(recovery) {
          if(!failed)throw recovery;
          if(originalError && (typeof originalError==='object'||typeof originalError==='function'))
            originalError.nativeViewRecoveryError={code:recovery?.code,message:recovery?.message};
          // The original public journal deliberately projects code/message only.
          // Keep the independent view fault visible through the existing error channel.
          onError(recovery);
        }
        if(failed)throw originalError;
        return value;`);
}

export function projectStNativeMessageEditorPresentationSourceCandidate(source) {
  if (!source?.includes("'native-content-presentation-r1'") || source.includes('reconcileNativeSelection')) fail('Message editor requires the unchanged original presentation renderer');
  return once(source, '    executionPresentation(){', `    async reconcileNativeSelection(){
      if(!presentation)return;
      const context=current();
      if(!context.chat.some(message=>message.extra?.[ST_PLAY_MESSAGE_ID]===presentation.messageId)){
        const hidden=await portal.hide();
        if(hidden?.status!=='hidden')throw fail('ST_PLAY_RENDER_PORTAL_UNCONFIRMED','Original deleted-message view could not be hidden');
        presentation=null;detachedSelection=null;
        return;
      }
      const shown=await portal.show({...binding,messageId:presentation.messageId});
      if(shown?.status!=='shown'||!same(shown,binding)||shown.messageId!==presentation.messageId)
        throw fail('ST_PLAY_RENDER_PORTAL_UNCONFIRMED','Original native selection was not restored after its message action');
    },
    executionPresentation(){`);
}

export function projectStNativeMessageEditorBootstrapSourceCandidate(source) {
  if (!source?.includes('const renderer=createStNativeContentPresentationRendererCandidate') || source.includes('onNativeEditSettled')) fail('Message editor requires the original single native bootstrap');
  return once(source, 'onError:error=>console.error(', 'onNativeEditSettled:()=>renderer.reconcileNativeSelection(),onError:error=>console.error(');
}
