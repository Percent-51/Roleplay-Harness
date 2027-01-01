import assert from 'node:assert/strict';

/** Add a native-only current Document witness to the full original bridge.
 * All original method bodies and private state stay in this single closure. */
export function addRenderMemoryView(source) {
  const changes = [
    { before: "import { runtimeError } from '../adapter.mjs';", after: "import { runtimeError } from '../adapter.mjs';\nimport { createRenderMemoryViews } from './render-memory-view.candidate.mjs';" },
    { before: '  return {\n    issue({ workId, sessionId }) {', after: '  const memoryViews = createRenderMemoryViews({ entries, current });\n  return memoryViews.wrap({\n    captureMemoryView(input) { return memoryViews.capture(input); },\n    issue({ workId, sessionId }) {' },
    { before: "    detach: ({ ticket }) => command(ticket, 'detach'),\n  };\n}", after: "    detach: ({ ticket }) => command(ticket, 'detach'),\n  });\n}" },
  ];
  let projected = source;
  for (const { before, after } of changes) {
    assert.equal(projected.split(before).length - 1, 1, '原render完整桥接接缝须唯一');
    assert.ok(!projected.includes(after), '不重复加入原Document见证');
    projected = projected.replace(before, after);
  }
  let reversed = projected;
  for (const { before, after } of [...changes].reverse()) reversed = reversed.replace(after, before);
  assert.equal(reversed, source, '新桥接候选须全文逆转等原当前bridge');
  return { source: projected, changes };
}
