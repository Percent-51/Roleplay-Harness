import { randomUUID } from 'node:crypto';
import { EDITOR_REMOTE, EditorRemoteInput, parseEditorRemoteResult, EDITOR_PUBLIC_ERRORS, WRITE_OPERATIONS } from './editor-remote-contract.mjs';
const fail = code => { throw Object.assign(new Error(EDITOR_PUBLIC_ERRORS[code]), { code }); };
function publicError(error) {
  const code = error?.code;
  if (['EDITOR_FORBIDDEN', 'SESSION_CLOSED', 'PROJECT_NOT_OPEN'].includes(code)) return 'EDITOR_FORBIDDEN';
  if (['CHECKPOINT_STALE', 'BASE_STALE', 'PROPOSAL_STALE', 'SESSION_MISMATCH', 'PROJECT_MISMATCH', 'EDITOR_IDENTITY'].includes(code)) return 'EDITOR_STALE';
  if (['PORT_UNSUPPORTED', 'PROJECT_DOMAIN_UNSUPPORTED'].includes(code)) return 'EDITOR_UNAVAILABLE';
  if (code === 'EDITOR_REFERENCE') return 'EDITOR_REFERENCE';
  if (code === 'EDITOR_AG_ASSOCIATION') return 'EDITOR_ASSOCIATION';
  if (['EDITOR_VALUE', 'EDITOR_ITEM_ID', 'EDITOR_ITEM_MISSING', 'EDITOR_REQUIRED', 'EDITOR_READ_ONLY', 'EDITOR_OPERATION', 'EDITOR_WIRE_INVALID',
    'EDITOR_AG_PERSON', 'EDITOR_AG_WORLD', 'EDITOR_AG_INITIAL', 'EDITOR_AG_PUBLIC'].includes(code)) return 'EDITOR_INPUT_INVALID';
  return 'EDITOR_ACTION_FAILED';
}
function safeState(value) {
  return { ...value, uncertainty: value.uncertainty ? { pending: true } : null,
    lastFailure: value.lastFailure ? { code: publicError(value.lastFailure), message: EDITOR_PUBLIC_ERRORS[publicError(value.lastFailure)] } : null };
}
// Grants only retain existing, lifetime-checked projectPort facades; never a second store/session.
export function createTemplateEditorQuery({ projectPort, authorize, openProject = null }) {
  if (typeof projectPort?.getTemplateEditorClient !== 'function' || typeof authorize !== 'function') throw new TypeError('template editor requires existing projectPort and author authorization');
  if (openProject !== null && typeof openProject !== 'function') throw new TypeError('openProject must be a trusted function');
  const grants = new Map(); let disposed = false;
  const allowed = projectId => !disposed && authorize({ projectId }) === true;
  return Object.freeze({
    async templateEditor(input) {
      const request = EditorRemoteInput.parse(input); let grantId = request.grantId ?? null; let port; let completed = false;
      const base = { contract: EDITOR_REMOTE, operation: request.operation, requestId: request.requestId, projectId: request.projectId };
      try {
        if (!allowed(request.projectId)) fail('EDITOR_FORBIDDEN');
        if (request.operation === 'open') {
          const selection = { projectId: request.projectId, expected: request.expected, authorize: () => allowed(request.projectId) };
          try { port = await projectPort.getTemplateEditorClient(selection); }
          catch (error) {
            if (error?.code !== 'PROJECT_NOT_OPEN' || openProject === null) throw error;
            // Only a trusted application owner may open the same original project.
            await openProject({ ...selection });
            port = await projectPort.getTemplateEditorClient(selection);
          }
          const value = safeState(await port.getState()); grantId = randomUUID();
          const response = parseEditorRemoteResult({ ...base, status: 'ok', grantId, value }, request);
          grants.set(grantId, { projectId: request.projectId, port }); return response;
        }
        const entry = grants.get(grantId);
        if (!entry || entry.projectId !== request.projectId) fail('EDITOR_FORBIDDEN');
        port = entry.port;
        // Even describe/release are tied to the original active project lifetime.
        await port.getState(); let value;
        if (request.operation === 'release') { grants.delete(grantId); value = { released: true }; }
        else if (request.operation === 'state') value = safeState(await port.getState());
        else if (request.operation === 'describe') value = await port.describe();
        else if (request.operation === 'read') value = await port.read(request.input);
        else if (request.operation === 'propose') value = await port.propose(request.input);
        else if (request.operation === 'revise') value = await port.revise(request.input.binding, request.input.operations);
        else if (request.operation === 'reject') value = safeState(await port.reject(request.input.binding, request.input.reason));
        else {
          const result = request.operation === 'confirm' ? await port.confirm(request.input) : await port.reconcile();
          value = { status: result.status, state: safeState(result.state) };
        }
        completed = true;
        return parseEditorRemoteResult({ ...base, status: 'ok', grantId, value }, request);
      } catch (error) {
        let unknown = false;
        if (port && WRITE_OPERATIONS.includes(request.operation)) {
          try { unknown = completed || (await port.getState()).status === 'commit_unknown'; }
          catch { unknown = error?.commitStatus === 'unknown'; }
        }
        const code = unknown ? 'EDITOR_WRITE_UNKNOWN' : publicError(error);
        const location = code === 'EDITOR_INPUT_INVALID' && typeof error?.detail?.location === 'string' ? error.detail.location : null;
        return parseEditorRemoteResult({ ...base, status: 'error', grantId, outcome: unknown ? 'unknown' : 'refused',
          error: { code, message: EDITOR_PUBLIC_ERRORS[code], ...(location ? { location } : {}) } }, request);
      }
    },
    dispose() { disposed = true; grants.clear(); }
  });
}
