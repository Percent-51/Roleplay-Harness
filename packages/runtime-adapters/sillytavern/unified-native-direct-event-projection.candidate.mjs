const fail=message=>{throw Object.assign(new Error(message),{code:'ST_UNIFIED_SOURCE_DRIFT'});};
function once(source,before,after){
  if(typeof source!=='string'||source.split(before).length!==2)fail('ST native direct-event source anchor missing or repeated: '+before.split('\n')[0]);
  return source.replace(before,after);
}

/** Explicit candidate over the already projected, single canonical chats.js.
 * No native callback interception exists until its owner installs the gate. */
export function projectStNativeDirectEventSourceCandidate(source){
  if(typeof source!=='string'||source.includes('worldRuntimeNativeDirectGate'))fail('ST native direct-event source is missing or already projected');
  let projected=once(source,'const worldRuntimeWorkEventTasks = new WeakMap();',
    'const worldRuntimeWorkEventTasks = new WeakMap();\nlet worldRuntimeNativeDirectGate = null;');
  projected=once(projected,'export const worldRuntimeWorkEvents = Object.freeze({',`export const worldRuntimeWorkEvents = Object.freeze({
    installNativeGate(gate) {
        if (!gate || typeof gate.accepts !== 'function' || typeof gate.capture !== 'function')
            throw Object.assign(new Error('Native work gate requires its local capture boundary'), { code: 'ST_PLAY_BINDING_REQUIRED' });
        if (worldRuntimeNativeDirectGate)
            throw Object.assign(new Error('Original native work observer already has a direct gate'), { code: 'ST_PLAY_BUSY' });
        worldRuntimeNativeDirectGate = gate;
        return () => { if (worldRuntimeNativeDirectGate === gate) worldRuntimeNativeDirectGate = null; };
    },`);
  projected=once(projected,`    track(event, operation) {
        const tasks = worldRuntimeWorkEventTasks.get(event.originalEvent ?? event);`,
    `    track(event, operation) {
        const tasks = worldRuntimeWorkEventTasks.get(event.originalEvent ?? event);
        if (!tasks && worldRuntimeNativeDirectGate?.accepts(event))
            return worldRuntimeNativeDirectGate.capture(event, operation);`);
  const start='    async dispatch(target, event) {\n',end='    },\n});';
  if(projected.split(start).length!==2||!projected.trimEnd().endsWith(end))fail('ST native direct-event dispatch settlement shape changed');
  const body=projected.slice(projected.indexOf(start)+start.length,projected.lastIndexOf(end));
  const original='            target.dispatchEvent(event);';
  const execute=once(body,original,'            for (const operation of operations) worldRuntimeWorkEvents.track(event, operation);');
  return once(projected,start,'    async executeOriginal(event, operations) {\n        const target = event.target;\n'+execute+'    },\n'+start);
}
