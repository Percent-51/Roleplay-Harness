import * as runtime from './official-script-runtime.mjs';
import { mountWorkExecution } from './execution-client.mjs';
import { createWorkSurfaceCall } from './surface-client.mjs';
import { parse } from './acorn.mjs';
import { createSessionPatchReader } from './session-patch-client.mjs';

const root = document.getElementById('work');
const identity = JSON.parse(document.getElementById('identity').textContent);
const call = createWorkSurfaceCall({ sessionPatch: { window, install: createSessionPatchReader({ window, parse }) } });
const documentIdentity = { ...identity, documentId: crypto.randomUUID() };
mountWorkExecution({ window, root, runtime, call, identity: documentIdentity }).catch(async error => {
  root.textContent = `${error.code || 'DSHT_SCRIPT'}: ${error.message}`;
  try { await call('render:fail', { ...documentIdentity, error: { code: error.code || 'DSHT_SCRIPT', message: error.message } }); } catch (_) {}
});
