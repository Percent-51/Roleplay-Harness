const drift=message=>{throw Object.assign(new Error(message),{code:'ST_UNIFIED_SOURCE_DRIFT'});};
function once(source,before,after){if(typeof source!=='string'||source.split(before).length!==2)drift('Native content snapshot anchor missing or repeated: '+before.split('\n')[0]);return source.replace(before,after);}

/** Pure explicit-content projection. Original/default sources are never written.
 * Missing optional capability keeps the old DTO exactly, including omitted keys. */
export function projectStNativeContentSnapshotSourcesCandidate({bindingSource,playSource,rendererSource}){
  if([bindingSource,playSource,rendererSource].some(source=>typeof source!=='string'||source.includes('worldRuntimeNativeContentSnapshot')))
    drift('Native content snapshot source is missing or already projected');
  const binding=once(bindingSource,
    '        ...(renderer.messageSurface && { messageSurface: (message, options) => renderer.messageSurface(message, options) }) };',
    '        // worldRuntimeNativeContentSnapshot: optional original portal state.\n        ...(renderer.executionPresentation && { executionPresentation: renderer.executionPresentation() }),\n        ...(renderer.messageSurface && { messageSurface: (message, options) => renderer.messageSurface(message, options) }) };');
  const play=once(playSource,'      generation, surface: state.surface ?? null, actions: state.actions ?? [],',
    '      // worldRuntimeNativeContentSnapshot: present only after original portal confirmation.\n      ...(state.executionPresentation != null && { executionPresentation: state.executionPresentation }),\n      generation, surface: state.surface ?? null, actions: state.actions ?? [],');
  const renderer=once(rendererSource,
    "      catch (error) { if (!nativeBusy || error.code !== 'ST_PLAY_RENDER_NATIVE_DOM_PENDING') throw error; }",
    "      // worldRuntimeNativeContentSnapshot: keep the explicit portal-required diagnostic surface and its native view action.\n      catch (error) { if (error.code !== 'ST_PLAY_RENDER_PORTAL_REQUIRED' && (!nativeBusy || error.code !== 'ST_PLAY_RENDER_NATIVE_DOM_PENDING')) throw error; }");
  return{bindingSource:binding,playSource:play,rendererSource:renderer};
}
