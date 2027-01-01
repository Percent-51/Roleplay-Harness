const marker = 'ST_HELPER_MESSAGE_SETTLEMENT';
const drift = message => Object.assign(new Error(message), { code: 'ST_HELPER_MESSAGE_SOURCE_DRIFT' });
function one(source, before, after) {
  if (typeof source !== 'string' || source.split(before).length !== 2) throw drift('Helper settlement source anchor missing or repeated');
  return source.replace(before, after);
}

/** Same installed controller. No imports back into the running native bridge. */
export function projectStHelperMessageSettlementRuntimeSourceCandidate(source) {
  if (source?.includes(marker) || !source?.includes('export function getStHelperMessageBinding()')) {
    throw drift('Exact message-runtime postimage is required once');
  }
  const singleSave = "      if (!identity) throw fail('ST_PLAY_IDENTITY', 'ST browser runtime is not bound');\n      const memory = memoryInstallation && await memoryInstallation;";
  const groupSave = singleSave.replace('\n      const memory', '\n      if (groupScope) return groupVerifier(groupScope)();\n      const memory');
  const singleClose = `      const result = await play.playClose(command);
      identity = null;
      return result;`;
  const groupClose = singleClose.replace('identity = null;', 'identity = null; groupScope = null;');
  const groupController = '  let identity = null, stopped = false, polling = null, memoryInstallation = null, groupScope = null;\n';
  const group = source.includes(groupController);
  const groupOnly = [groupSave, groupClose,
    '      if (!groupScope) commitHelperMessageBinding();',
    '    if (groupScope) return null;\n',
    '  function matchesGroup(context, scope) {\n',
    '  function groupVerifier(scope) {\n',
    '  function attachRenderer(input) {\n',
    '  function assertGroupCommand(command) {\n',
    '      if (groupScope) return groupVerifier(groupScope)();\n',
    '    async openGroupFromNative(command, { openGroup, persistPointer }) {\n',
    '      if (command.group || groupScope) {\n',
    '      identity = null; groupScope = null;\n',
    'export async function openStUnifiedGroupFromNative(command, native) {\n',
  ];
  if (!group && groupOnly.some(anchor => source.includes(anchor))) {
    throw drift('Helper settlement source mixes known group-only and single-only anchors');
  }
  if (group) {
    // 精确已知 message-runtime 后像；群保存仍先走原 verifier，不套单人 flush。
    one(source, groupController, groupController);
    const commit = '      if (!groupScope) commitHelperMessageBinding();';
    one(source, commit, commit);
    if (source.includes(singleSave) || source.includes(singleClose) ||
        source.includes('  let identity = null, stopped = false, polling = null, memoryInstallation = null;\n')) {
      throw drift('Helper settlement source mixes single-only and group anchors');
    }
  }
  const savePrefix = group ? groupSave : singleSave;
  const close = group ? groupClose : singleClose;
  let output = one(source, 'const stHelperMessageSubscribers = new Set();', `const stHelperMessageSubscribers = new Set();
/* ${marker}:registry:begin */
let stHelperMessageWrites = null, stHelperMessagePause = null, stHelperWorldbookFlush = null;
export function registerStHelperMessageWrites(settle, pause) {
  if (typeof settle !== 'function' || typeof pause !== 'function' || stHelperMessageWrites) throw new TypeError('Original Helper message write settler and pause gate must register once');
  stHelperMessageWrites = settle; stHelperMessagePause = pause;
}
export function pauseStHelperMessageWrites() {
  return stHelperMessagePause ? stHelperMessagePause() : () => {};
}
export function registerStHelperWorldbookFlush(flush) {
  if (typeof flush !== 'function' || stHelperWorldbookFlush) throw new TypeError('Original native worldbook flush must register once');
  stHelperWorldbookFlush = flush;
}
export async function settleStHelperMessageWrites() {
  if (stHelperMessageWrites) await stHelperMessageWrites();
}
/* ${marker}:registry:end */`);
  output = one(output, savePrefix, `${savePrefix.slice(0, savePrefix.indexOf('\n      const memory'))}
      /* ${marker}:wait:begin */
      const resumeHelperWrites = pauseStHelperMessageWrites();
      try {
      await settleStHelperMessageWrites();
      /* ${marker}:wait:end */
      const memory = memoryInstallation && await memoryInstallation;`);
  output = one(output, '      return saved;\n    },', `      /* ${marker}:flush:begin */
      if (stHelperMessageWrites) {
        if (!stHelperWorldbookFlush) throw fail('ST_HELPER_WORLD_FLUSH_REQUIRED', 'Original native worldbook flush is not registered');
        await stHelperWorldbookFlush();
      }
      /* ${marker}:flush:end */
      return saved;
      } finally { resumeHelperWrites(); }
    },`);
  return one(output, close, `      /* ${marker}:runtime-close:begin */
      const resumeHelperWrites = ${group ? 'groupScope ? () => {} : ' : ''}pauseStHelperMessageWrites();
      try {
${close}
      } finally { resumeHelperWrites(); }
      /* ${marker}:runtime-close:end */`);
}

/** The already projected canonical bridge owns the real cache/disk check. */
export function projectStHelperMessageSettlementBridgeSourceCandidate(source) {
  if (source?.includes(marker) || !source?.includes('closeStUnifiedFromNative')) throw drift('Original unified-close bridge postimage is required once');
  const declaration = 'async function flushNativeWorlds() {';
  let output = one(source, declaration, `/* ${marker}:bridge:begin */
registerStHelperWorldbookFlush(flushNativeWorlds);
/* ${marker}:bridge:end */
${declaration}`);
  const close = "  if (command.operation === 'close') {\n    identity(command);\n    await assertStUnifiedNativeClose(command);";
  output = one(output, close, `${close}
    /* ${marker}:close-wait:begin */
    const resumeHelperWrites = pauseStHelperMessageWrites();
    try {
    await settleStHelperMessageWrites();
    /* ${marker}:close-wait:end */`);
  const end = `    return { ...evidence, workId: command.workId, sessionId: command.sessionId, closed: true };
  }
  throw new Error('Unknown managed ST command');`;
  output = one(output, end, end.replace('\n  }', '\n    } finally { resumeHelperWrites(); }\n  }'));
  return `import { registerStHelperWorldbookFlush, settleStHelperMessageWrites, pauseStHelperMessageWrites } from '/__managed/unified-execution/unified-browser-runtime.mjs';\n${output}`;
}
