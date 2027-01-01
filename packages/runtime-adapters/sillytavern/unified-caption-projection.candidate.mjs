// Explicit cold candidate only. Fixed upstream URLs, no vendor writes.
const fail = message => { throw Object.assign(new Error(message), { code: 'ST_UNIFIED_SOURCE_DRIFT' }); };
function once(source, before, after) {
  if (typeof source !== 'string' || source.split(before).length !== 2) fail('ST 1.19.0 caption anchor missing or repeated: ' + before.split('\n')[0]);
  return source.replace(before, after);
}
const IMPORT = "import { appendMediaToMessage, chat_metadata, eventSource, event_types, getRequestHeaders, saveChatConditional, saveSettingsDebounced, substituteParams } from '../../../script.js';";
const START = "    $(document).on('click', '.mes_img_caption', async function () {\n";
const CATCH = "        } catch (e) {\n            console.error('Message image recaption failed', e);";

export function projectSt119CaptionWorkSource(source) {
  if (typeof source !== 'string' || source.includes('worldRuntimeWorkEvents')) fail('Caption source is missing or already projected');
  const start = source.indexOf(START), end = source.indexOf('\n    });', start);
  if (start < 0 || end < 0 || source.indexOf(START, start + START.length) >= 0) fail('Caption callback anchor missing or repeated');
  const body = source.slice(start + START.length, end);
  const observed = once(once(body, 'await captionExistingMessage(data, mediaIndex);',
    'await captionExistingMessage(data, mediaIndex, event);'), CATCH,
    "        } catch (e) {\n            worldRuntimeWorkEvents.capture(event, e);\n            console.error('Message image recaption failed', e);");
  const callback = "    $(document).on('click', '.mes_img_caption', function (event) {\n" +
    '        return worldRuntimeWorkEvents.track(event, async () => {\n' + observed + '\n        });\n    });\n    worldRuntimeWorkEvents.registerCaption();';
  let projected = once(once(source, source.slice(start, end + '\n    });'.length), callback), IMPORT,
    IMPORT.replace('import { ', 'import { worldRuntimeWorkEvents, '));
  projected = once(projected, 'async function captionExistingMessage(message, mediaIndex) {',
    'async function captionExistingMessage(message, mediaIndex, worldRuntimeWorkEvent) {');
  projected = once(projected, 'const caption = await getCaptionForFile(file, null, true);',
    'const caption = await getCaptionForFile(file, null, true, worldRuntimeWorkEvent);');
  projected = once(projected, 'async function getCaptionForFile(file, prompt, quiet) {',
    'async function getCaptionForFile(file, prompt, quiet, worldRuntimeWorkEvent) {');
  return once(projected, "    } catch (error) {\n        const errorMessage = error.message || 'Unknown error';",
    "    } catch (error) {\n        if (worldRuntimeWorkEvent) worldRuntimeWorkEvents.capture(worldRuntimeWorkEvent, error);\n        const errorMessage = error.message || 'Unknown error';");
}

/** Capture swallowed faults only for the exact managed Event. Ordinary ST
 * listeners retain their original console/toast behavior and return value. */
export function addStCaptionErrorCapture(projectedChats) {
  let source = once(projectedChats, 'const worldRuntimeWorkEventTasks = new WeakMap();',
    'const worldRuntimeWorkEventTasks = new WeakMap();\nconst worldRuntimeWorkEventFaults = new WeakMap();\nlet worldRuntimeCaptionRegistered = false;');
  source = once(source, '    async dispatch(target, event) {', `    capture(event, error) {
        const faults = worldRuntimeWorkEventFaults.get(event.originalEvent ?? event);
        if (faults) faults.push(error);
    },
    registerCaption() { worldRuntimeCaptionRegistered = true; },
    async dispatch(target, event) {
        if (target.closest?.('.mes_img_caption') && !worldRuntimeCaptionRegistered) {
            throw Object.assign(new Error('Original Caption extension has not installed its callback; enable it in the native manager first'), { code: 'ST_PLAY_CAPTION_UNAVAILABLE' });
        }`);
  source = once(source, '        worldRuntimeWorkEventTasks.set(event, tasks);',
    '        worldRuntimeWorkEventTasks.set(event, tasks);\n        const faults = [];\n        worldRuntimeWorkEventFaults.set(event, faults);');
  source = once(source, "            for (const result of results) if (result.status === 'rejected') throw result.reason;",
    "            for (const result of results) if (result.status === 'rejected') throw result.reason;\n            if (faults.length) throw faults[0];");
  return once(source, '        } finally { worldRuntimeWorkEventTasks.delete(event); }',
    '        } finally { worldRuntimeWorkEventTasks.delete(event); worldRuntimeWorkEventFaults.delete(event); }');
}

/** Only supplied by the explicit caption entry after installing both original
 * callback tracking and fault capture. Default disk renderer stays unchanged. */
export function enableStCaptionRendererSource(renderer) {
  let source = once(renderer, `  if (target.closest?.('.mes_img_caption')) {
    throw fail('ST_PLAY_CAPTION_UNSUPPORTED', 'Native caption generation is not adapted; no caption request was executed');
  }
`, '');
  return once(source, `    if (event.target.closest?.('.mes_img_caption')) {
      event.preventDefault?.();
      error(fail('ST_PLAY_CAPTION_UNSUPPORTED', 'Native caption generation is not adapted; no caption request was executed'), 'action');
      resize(); return;
    }
`, '');
}

/** Candidate-only task receipt: run.state changes before terminal persistence.
 * Await the actual accepted action task, keeping its request/run binding. */
export function addStCaptionActionSettlement(playSource) {
  if (typeof playSource !== 'string' || playSource.includes('awaitActionSettlement')) fail('ST play source is missing or already has action settlement');
  return once(playSource, '    playAction: input => submit(input, true),', `    playAction: input => submit(input, true),
    async awaitActionSettlement(input) {
      check(input);
      const record = journal(readNative())[input.requestId];
      if (!record || record.runId !== run?.runId) throw fail('ST_PLAY_RUN_IDENTITY', 'Settlement must target the current accepted native action');
      const acceptedTask = task;
      if (acceptedTask) await acceptedTask;
      return snapshot();
    },`);
}

export function awaitStCaptionActionSettlement(browserRuntimeSource) {
  const before = `    let snapshot = await play.playAction(input);
    const runId = snapshot.generation.runId;
    // Explicit surface events are queued by the renderer; wait for this exact
    // accepted action's native operation and terminal save, never send it again.
    while (snapshot.generation.runId === runId && ['running', 'cancelling'].includes(snapshot.generation.state)) {
      await delay(10); snapshot = await play.playRead(identity);
    }`;
  return once(browserRuntimeSource, before, `    await play.playAction(input);
    // The actual task includes original operation AND terminal journal save.
    const snapshot = await play.awaitActionSettlement(input);`);
}
