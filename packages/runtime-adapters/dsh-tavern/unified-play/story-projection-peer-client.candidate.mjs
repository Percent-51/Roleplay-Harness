import { mountStoryProjection } from './story-projection-client.candidate.mjs';

/** Actual original frame components bind to this message realm, not the hidden
 * execution document. This is still the execution's single native runtime. */
export function mountStoryPeerProjection(input) {
  const frames = input.runtime.createStoryFrameRenderer({window:input.window});
  let publication, error;
  try { publication = mountStoryProjection({...input, report:value=>{error=value;input.report(value);}}); }
  catch (error) { frames.dispose(); throw error; }
  return {
    update(props) { return publication.update({...props, frameComponent:frames.Component}); },
    async prepare() { await frames.flushRuntime(); publication.dispose(); frames.dispose(); },
    dispose() { publication.dispose(); frames.dispose(); },
    subscribe:frames.subscribe,
    getSnapshot:()=>({...publication.getSnapshot(),...frames.getSnapshot(),ready:!error&&frames.getSnapshot().ready,error}),
  };
}
