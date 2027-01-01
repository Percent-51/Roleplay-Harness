export const ST_NATIVE_CLIPBOARD_REVISION = 'native-original-clipboard-view-r1';
const fail = message => { throw Object.assign(new Error(message), { code: 'ST_UNIFIED_SOURCE_DRIFT' }); };
function once(source, before, after) {
  if (typeof source !== 'string' || source.split(before).length !== 2) fail('Fixed native clipboard source anchor missing or repeated');
  return source.replace(before, after);
}

export function projectStNativeClipboardChatSourceCandidate(source) {
  if (!source?.includes('worldRuntimeScheduledTaskSink') || source.includes('trackTransientView')) fail('Clipboard requires the single native edit input observer');
  return once(source, '    trackSynchronousView(event, operation) {', `    trackTransientView(event, operation) {
        const tasks = worldRuntimeWorkEventTasks.get(event.originalEvent ?? event) ?? worldRuntimeNestedTriggeredTasks;
        if (tasks) return worldRuntimeWorkEvents.track(event, operation);
        if (worldRuntimeNativeDirectGate?.accepts(event)) {
            if (typeof worldRuntimeNativeDirectGate.captureTransient !== 'function')
                throw Object.assign(new Error('Original clipboard activation adapter is unavailable'), { code: 'ST_PLAY_BINDING_REQUIRED' });
            return worldRuntimeNativeDirectGate.captureTransient(event, operation);
        }
        return operation();
    },
    trackSynchronousView(event, operation) {`);
}

export function projectStNativeClipboardScriptSourceCandidate(source) {
  if (!source?.includes('worldRuntimeWorkEvents.observeScheduledSave') || source.includes('worldRuntimeWorkEvents.trackTransientView')) fail('Clipboard requires the complete native edit input script');
  const code = `        copyButton.addEventListener('pointerup', function (event) {
            return worldRuntimeWorkEvents.track(event, async () => {`;
  let projected = once(source, code, code.replace('worldRuntimeWorkEvents.track(', 'worldRuntimeWorkEvents.trackTransientView('));
  const start = `    $(document).on('pointerup', '.mes_copy', async function () {`;
  const index = projected.indexOf(start), end = projected.indexOf('\n    });', index) + '\n    });'.length;
  if (index < 0 || end < start.length) fail('Fixed original message-copy callback missing');
  const block = projected.slice(index, end), body = block.slice(start.length, -'\n    });'.length);
  return once(projected, block, `    $(document).on('pointerup', '.mes_copy', function (event) {
        return worldRuntimeWorkEvents.trackTransientView(event, async () => {${body}
        });
    });`);
}

export function projectStNativeClipboardReasoningSourceCandidate(source) {
  if (!source?.includes('worldRuntimeReasoningInputTrack') || source.includes('worldRuntimeWorkEvents.trackTransientView')) fail('Clipboard requires the complete native reasoning input source');
  const before = `    $(document).on('pointerup', '.mes_reasoning_copy', function (event) {
        return worldRuntimeWorkEvents.track(event, async () => {`;
  return once(source, before, before.replace('worldRuntimeWorkEvents.track(', 'worldRuntimeWorkEvents.trackTransientView('));
}

export function projectStNativeClipboardGateSourceCandidate(source) {
  if (!source?.includes('native-edit-input-batches-r2') || source.includes(ST_NATIVE_CLIPBOARD_REVISION)) fail('Clipboard requires the complete native edit input gate');
  let projected = once(source, 'native-edit-input-batches-r2', ST_NATIVE_CLIPBOARD_REVISION);
  // The canonical Group caller already carries binding/matcher in the same state.
  const registry = projected.includes('const byEvent=new WeakMap(),active=new Map();let disposed=false,binding=null,matchesContext=null;')
    ? 'const byEvent=new WeakMap(),active=new Map();let disposed=false,binding=null,matchesContext=null;'
    : 'const byEvent=new WeakMap(),active=new Map();let disposed=false;';
  projected = once(projected, registry, registry.replace('active=new Map();', 'active=new Map(),transient=new Set();'));
  projected = once(projected,
    "if(!(event.type==='click'&&event.target?.closest?.(CLICK))&&!(event.type==='input'&&event.target?.matches?.('.reasoning_edit_textarea,#curEditTextarea')))",
    "if(!(event.type==='click'&&event.target?.closest?.(CLICK))&&!(event.type==='input'&&event.target?.matches?.('.reasoning_edit_textarea,#curEditTextarea'))&&!(event.type==='pointerup'&&event.target?.closest?.('.code-copy,.mes_reasoning_copy,.mes_copy')))");
  projected = once(projected, '    capture(event,operation){', `    captureTransient(event,operation){
      const originalEvent=event.originalEvent??event;
      if(originalEvent.type!=='pointerup'||!originalEvent.target?.closest?.('.code-copy,.mes_reasoning_copy,.mes_copy'))
        return report(Promise.reject(fail('ST_PLAY_NATIVE_DIRECT_ACTION_UNSUPPORTED','This pointer event is not an original copy control')));
      let target;try{target=locate(originalEvent);}catch(error){return report(Promise.reject(error));}
      let record=byEvent.get(originalEvent);
      if(record&&!transient.has(record))return record.promise;
      if(!record){
        record={...target,event:originalEvent,tasks:[]};transient.add(record);byEvent.set(originalEvent,record);
        // Wait in a microtask only AFTER every original copy operation starts
        // in its synchronous PointerEvent. No clipboard activation is delayed.
        record.promise=Promise.resolve().then(async()=>{
          const results=await workEvents.drainOriginalTasks(record.tasks);
          for(const result of results)if(result.status==='rejected')throw result.reason;
          return{status:'completed'};
        }).finally(()=>transient.delete(record));
        report(record.promise);
      }
      try{record.tasks.push(Promise.resolve(operation()));}
      catch(error){record.tasks.push(Promise.reject(error));}
      return record.promise;
    },
    capture(event,operation){`);
  projected = once(projected, '      async detach(){', `      async detach(){
        if(transient.size)throw fail('ST_PLAY_BUSY','Original native clipboard/view work has not finished');`);
  projected = once(projected, 'get pending(){return active.size;}', 'get pending(){return active.size+transient.size;}');
  return once(projected, 'dispose(){if(active.size)', 'dispose(){if(active.size||transient.size)');
}
