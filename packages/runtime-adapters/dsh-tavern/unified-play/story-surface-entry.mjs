import { createBootstrapSurfaceCall } from './bootstrap-surface-call.mjs';
import { mountStorySurface } from './story-surface-client.mjs';
import { parse } from './acorn.mjs';
import { createSessionPatchReader } from './session-patch-client.mjs';
const root = document.getElementById('work');
const identity = { ...JSON.parse(document.getElementById('identity').textContent), documentId: crypto.randomUUID() };
const call = createBootstrapSurfaceCall({ sessionPatch: { window, install: createSessionPatchReader({ window, parse }) } });
mountStorySurface({ window, root, call, identity }).catch(async error => {
  root.textContent = `${error.code || 'DSHT_STORY'}: ${error.message}`;
  try { await call('render:fail', { ...identity, error: { code: error.code || 'DSHT_STORY', message: error.message } }); } catch {}
});
