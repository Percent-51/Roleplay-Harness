import assert from 'node:assert/strict';

const helperImport = "import { projectDshRequestOutcome, combineDshRequestOutcome } from './request-outcome.candidate.mjs';\n";
const uncertain = "    if (existing) throw runtimeError('DSHT_REQUEST_UNKNOWN', '原发送结果未确认，请查询同一次请求，不重新执行');\n";
const query = `      if (Object.hasOwn(input, 'requestId')) {
        if (!valid(input.requestId)) throw runtimeError('DSHT_INPUT', '请求恢复需要准确requestId');
        if (input.runtimeId !== undefined && input.runtimeId !== 'dsh-tavern') throw runtimeError('DSHT_VIEW_IDENTITY', '请求与原运行端不同');
        if (typeof runtime.requestOutcome !== 'function') throw runtimeError('DSHT_REQUEST_QUERY_UNSUPPORTED', '原端尚未供请求结果查询');
        return exclusive(async () => {
          const snapshot = await read(current);
          const receipt = await journal.readRequest(current, input.requestId);
          const native = await runtime.requestOutcome({ workId: current.workId, sessionId: current.sessionId, requestId: input.requestId });
          return { ...snapshot, requestOutcome: combineDshRequestOutcome({ requestId: input.requestId, native, receipt }) };
        });
      }
`;
const portQuery = `    async requestOutcome({ sessionId, requestId }) {
      requireId(sessionId); requireId(requestId);
      if (typeof sessionQuery?.readSession !== 'function') throw runtimeError('DSHT_REQUEST_QUERY_UNSUPPORTED', '原SDK完整日志查询尚未接入');
      const log = await sessionQuery.readSession(sessionId);
      const state = stateFor(sessionId);
      return projectDshRequestOutcome({ sessionId, requestId, log, queue: state.queue, pendingInput: state.pendingInput });
    },
`;

/** Pure additive seams on the owner's actual cumulative sources; no installation. */
export function addDshRequestOutcomeSource(kind, original) {
  const seams = [];
  const replace = (before, after, count = 1) => {
    assert.equal(original.split(before).length - 1, count, `${kind}: accurate original seam`);
    seams.push({ before, after, count }); original = original.split(before).join(after);
  };
  const input = original;
  if (kind === 'adapter') {
    replace("import { runtimeError } from '../adapter.mjs';\n", "import { runtimeError } from '../adapter.mjs';\n" + helperImport);
    replace("    playStatus: async () => ({ runtimeId: 'dsh-tavern', unifiedPlay: supported() }),", "    playStatus: async () => ({ runtimeId: 'dsh-tavern', unifiedPlay: supported(), requestOutcomeQuery: typeof runtime.requestOutcome === 'function' }),");
    replace('    playRead: async input => {\n      requireSupport(); const current = await binding(input);\n', '    playRead: async input => {\n      requireSupport(); const current = await binding(input);\n' + query);
    replace('    if (existing?.accepted) return read(current);\n', '    if (existing?.accepted) return read(current);\n' + uncertain, 2);
    replace('      if (receipt?.accepted) {\n        const previous = JSON.parse(receipt.signature);', '      if (receipt) {\n        const previous = JSON.parse(receipt.signature);');
    replace("        return read(current);\n      }\n      // Renderer owns the allowed action set", "        if (!receipt.accepted) throw runtimeError('DSHT_REQUEST_UNKNOWN', '原发送结果未确认，请查询同一次请求，不重新执行');\n        return read(current);\n      }\n      // Renderer owns the allowed action set");
  } else if (kind === 'port') {
    replace("import { runtimeError } from '../adapter.mjs';\n", "import { runtimeError } from '../adapter.mjs';\n" + helperImport);
    replace('workspaceRoot, getMemoryHost, readAssistantStream', 'workspaceRoot, getMemoryHost, sessionQuery, readAssistantStream');
    replace('    async submit({ sessionId, requestId, text }) {', portQuery + '    async submit({ sessionId, requestId, text }) {');
  } else if (kind === 'transport') {
    replace("    read: input => call('read', input),", "    read: input => call('read', input),\n    requestOutcome: input => call('requestOutcome', input),");
  } else if (kind === 'plugin') {
    replace("    ['workspaceRoot', config?.workspaceRoot],", "    ['workspaceRoot', config?.workspaceRoot],\n    ['sessionQuery', ctx.get('sessionQuery')],");
    replace("const methods = new Set(['create', 'read', 'activate', 'submit', 'continue', 'cancel', 'flush']);", "const methods = new Set(['create', 'read', 'activate', 'submit', 'continue', 'cancel', 'flush', 'requestOutcome']);");
  } else throw new TypeError(`Unknown DSH request outcome source kind: ${kind}`);
  let restored = original;
  for (const { before, after, count } of [...seams].reverse()) {
    assert.equal(restored.split(after).length - 1, count, `${kind}: unique inverse seam`);
    restored = restored.split(after).join(before);
  }
  assert.equal(restored, input, `${kind}: complete inverse source`);
  return { source: original, seams };
}
