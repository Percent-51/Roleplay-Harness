import * as runtime from './official-frame-runtime.mjs';
import { createWorkSurfaceCall } from './surface-client.mjs';
import { mountCardStageSurface } from './card-stage-client.mjs';
import { parse } from './acorn.mjs';
import { createSessionPatchReader } from './session-patch-client.mjs';

const root = document.getElementById('work');
const identity = { ...JSON.parse(document.getElementById('identity').textContent), documentId: crypto.randomUUID() };
const call = createWorkSurfaceCall({ sessionPatch: { window, install: createSessionPatchReader({ window, parse }) } });
// Chromium/Edge supplies the actual embedding origin independently of URL or
// card content. Other hosts must provide an equally authoritative binding.
const parentOrigin = location.ancestorOrigins?.[0];
mountCardStageSurface({ window, root, runtime, call, identity, parentOrigin }).catch(async error => {
  root.textContent = `${error.code || 'DSHT_CARD_STAGE'}: ${error.message}`;
  try { await call('render:fail', { ...identity, error: { code: error.code || 'DSHT_CARD_STAGE', message: error.message } }); } catch (_) {}
});
