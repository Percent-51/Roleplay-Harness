export const ST_NATIVE_REASONING_INPUT_REVISION = 'native-edit-input-batches-r2';
const fail = message => { throw Object.assign(new Error(message), { code: 'ST_UNIFIED_SOURCE_DRIFT' }); };
function once(source, before, after) {
  if (typeof source !== 'string' || source.split(before).length !== 2) fail('Fixed native reasoning input anchor missing or repeated');
  return source.replace(before, after);
}

export function projectStNativeReasoningInputChatSourceCandidate(source) {
  if (!source?.includes('worldRuntimeNestedTriggeredTasks') || source.includes('worldRuntimeScheduledTaskSink')) fail('Input requires the single reasoning-completion observer');
  let projected = once(source, 'let worldRuntimeNestedTriggeredTasks = null;',
    'let worldRuntimeNestedTriggeredTasks = null;\nlet worldRuntimeScheduledTaskSink = null;\nconst worldRuntimeScheduledSaves = new Map();');
  projected = once(projected, '    async dispatchTriggered(operation) {', `    canJoinOriginal(event) {
        return worldRuntimeWorkEventTasks.has(event.originalEvent ?? event);
    },
    joinOriginal(event, operation) {
        if (!worldRuntimeWorkEvents.canJoinOriginal(event))
            throw Object.assign(new Error('Original input collection is already closed'), { code: 'ST_PLAY_RENDER_ACTION_STALE' });
        return worldRuntimeWorkEvents.track(event, operation);
    },
    observeScheduledSave(operation, schedule) {
        const tasks = worldRuntimeScheduledTaskSink;
        if (!tasks) return schedule(operation);
        let resolve, reject;
        const record = { started: false, promise: new Promise((a, b) => { resolve = a; reject = b; }) };
        record.resolve = resolve;
        const handle = schedule(() => {
            record.started = true;
            let result;
            try { result = operation(); }
            catch (error) { reject(error); worldRuntimeScheduledSaves.delete(handle); return; }
            Promise.resolve(result).then(resolve, reject).finally(() => worldRuntimeScheduledSaves.delete(handle));
            return result;
        });
        worldRuntimeScheduledSaves.set(handle, record);
        tasks.push(record.promise);
        return handle;
    },
    cancelScheduledSave(handle) {
        const record = worldRuntimeScheduledSaves.get(handle);
        if (record && !record.started) {
            worldRuntimeScheduledSaves.delete(handle);
            record.resolve();
        }
    },
    async drainOriginalTasks(tasks) {
        const results = [];
        let collected = 0;
        while (collected < tasks.length) {
            const batch = tasks.slice(collected);
            collected = tasks.length;
            results.push(...await Promise.allSettled(batch));
        }
        return results;
    },
    async dispatchTriggered(operation) {`);
  projected = once(projected, '        try { result = operation(); }\n        catch (error) {',
    `        const previousScheduledSink = worldRuntimeScheduledTaskSink;
        worldRuntimeScheduledTaskSink = tasks;
        try { result = operation(); }
        catch (error) {`);
  const trackTail = `            return;
        }
        if (tasks) tasks.push(Promise.resolve(result));`;
  projected = once(projected, trackTail, `            return;
        } finally { worldRuntimeScheduledTaskSink = previousScheduledSink; }
        if (tasks) tasks.push(Promise.resolve(result));`);
  const start = projected.indexOf('    async executeOriginal(event, operations) {');
  const end = projected.indexOf('    async dispatch(target, event) {', start);
  if (start < 0 || end < 0) fail('Original event execute boundary missing');
  const section = projected.slice(start, end);
  return once(projected, section, once(section, 'const results = await Promise.allSettled(tasks);',
    'const results = await worldRuntimeWorkEvents.drainOriginalTasks(tasks);'));
}

export function projectStNativeReasoningInputScriptSourceCandidate(source) {
  if (!source?.includes('worldRuntimeWorkEvents.dispatchTriggered') || source.includes('worldRuntimeWorkEvents.observeScheduledSave')) fail('Input requires the preserved completed original script');
  const start = source.indexOf('export function saveChatDebounced() {');
  const end = source.indexOf('\n}', start) + 2;
  if (start < 0 || end < 2) fail('Original saveChatDebounced missing');
  let body = source.slice(start, end);
  body = once(body, 'chatSaveTimeout = setTimeout(async () => {', 'chatSaveTimeout = worldRuntimeWorkEvents.observeScheduledSave(async () => {');
  body = once(body, '    }, DEFAULT_SAVE_EDIT_TIMEOUT);', '    }, callback => setTimeout(callback, DEFAULT_SAVE_EDIT_TIMEOUT));');
  let projected = once(once(source, source.slice(start, end), body), '        clearTimeout(chatSaveTimeout);\n        chatSaveTimeout = null;',
    '        clearTimeout(chatSaveTimeout);\n        worldRuntimeWorkEvents.cancelScheduledSave(chatSaveTimeout);\n        chatSaveTimeout = null;');
  const input = `    $(document).on('input', '#curEditTextarea', function () {
        if (power_user.auto_save_msg_edits === true) {
            messageEditAuto($(this));
        }
    });`;
  return once(projected, input, `    $(document).on('input', '#curEditTextarea', function (event) {
        const inputTrack = power_user.auto_save_msg_edits === true ? 'track' : 'trackSynchronousView';
        return worldRuntimeWorkEvents[inputTrack](event, () => {
        if (power_user.auto_save_msg_edits === true) {
            messageEditAuto($(this));
        }
        });
    });`);
}

export function projectStNativeReasoningInputReasoningSourceCandidate(source) {
  if (!source?.includes('worldRuntimeWorkEvents.dispatchTriggered') || source.includes('worldRuntimeReasoningInputTrack')) fail('Input requires the original completion reasoning source');
  const prefix = `    $(document).on('input', '.reasoning_edit_textarea', function (event) {
        return worldRuntimeWorkEvents.track(event, () => {`;
  return once(source, prefix, `    $(document).on('input', '.reasoning_edit_textarea', function (event) {
        const worldRuntimeReasoningInputTrack = power_user.auto_save_msg_edits ? 'track' : 'trackSynchronousView';
        return worldRuntimeWorkEvents[worldRuntimeReasoningInputTrack](event, () => {`);
}

export function projectStNativeReasoningInputGateSourceCandidate(source) {
  if (!source?.includes('native-direct-reasoning-completions-r3') || source.includes(ST_NATIVE_REASONING_INPUT_REVISION)) fail('Input requires the frozen r3 direct gate');
  let projected = once(source, 'native-direct-reasoning-completions-r3', ST_NATIVE_REASONING_INPUT_REVISION);
  projected = once(projected, "if(event.type!=='click'||!event.target?.closest?.(CLICK))",
    "if(!(event.type==='click'&&event.target?.closest?.(CLICK))&&!(event.type==='input'&&event.target?.matches?.('.reasoning_edit_textarea,#curEditTextarea')))");
  const anchor = '      const record={...target,event:originalEvent,eventId:uuid(),operations:[operation],sealed:false,started:false};';
  projected = once(projected, anchor, `      let priorInput = null;
      if (target.type === 'input') {
        priorInput = [...active.values()].findLast(record => record.type === 'input' &&
          record.row === target.row && record.workId === target.workId && record.sessionId === target.sessionId &&
          record.messageId === target.messageId);
        if (priorInput && !priorInput.sealed) {
          priorInput.operations.push(operation); byEvent.set(originalEvent, priorInput); return priorInput.promise;
        }
        if (priorInput?.started && workEvents.canJoinOriginal(priorInput.event)) {
          workEvents.joinOriginal(priorInput.event, operation); byEvent.set(originalEvent, priorInput); return priorInput.promise;
        }
      }
${anchor}`);
  return once(projected, '        await play.playAction(request);', `        if (priorInput) {
          // A new player input waits for the prior batch's terminal receipt.
          // The prior rejection was already reported and remains in its journal.
          await priorInput.promise.then(() => {}, () => {});
        }
        await play.playAction(request);`);
}
