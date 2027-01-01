import * as runtime from './official-frame-runtime.mjs';
import { mountWorkSurface, createWorkSurfaceCall } from './surface-client.mjs';
import { createMarkdownRoot } from './markdown/official-markdown-runtime.mjs';
import { parse } from './acorn.mjs';
import { createSessionPatchReader } from './session-patch-client.mjs';

const root = document.getElementById('work');
const identity = JSON.parse(document.getElementById('identity').textContent);
const call = createWorkSurfaceCall({ sessionId: identity.sessionId,
  sessionPatch: { window, install: createSessionPatchReader({ window, parse }) } });
const documentIdentity = { ...identity, documentId: crypto.randomUUID() };
mountWorkSurface({ window, root, runtime, createMarkdownRoot, call, identity: documentIdentity }).catch(async error => {
  root.textContent = `${error.code || 'DSHT_RENDER'}: ${error.message}`;
  try { await call('render:fail', { ...documentIdentity, error: { code: error.code || 'DSHT_RENDER', message: error.message } }); } catch (_) {}
});
