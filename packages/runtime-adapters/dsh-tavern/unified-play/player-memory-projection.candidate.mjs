import assert from 'node:assert/strict';

function project(source, changes) {
  let value = source;
  for (const { before, after } of changes) {
    assert.equal(value.split(before).length - 1, 1, '原完整接缝须唯一');
    assert.ok(!value.includes(after), '不能重复投影');
    value = value.replace(before, after);
  }
  let reversed = value;
  for (const { before, after } of [...changes].reverse()) reversed = reversed.replace(after, before);
  assert.equal(reversed, source, '原操作/保存主体须全文可逆');
  return { source: value, changes };
}
export function projectPlayerMemoryModules(input) {
  return {
    adapter: project(input.adapter, [
      { before: "import { runtimeError } from '../adapter.mjs';", after: "import { runtimeError } from '../adapter.mjs';\nimport { createPlayerMemoryControl } from './player-memory-control.candidate.mjs';" },
      { before: 'export function createPlayAdapter({ runtime, renderer, journal, assertLegacyIdle = async () => {} }) {', after: 'export function createPlayAdapter({ runtime, renderer, journal, memoryControlReady = false, assertLegacyIdle = async () => {} }) {' },
      { before: '  let active = null, operating = false;', after: '  let active = null, operating = false;\n  const memoryControl = memoryControlReady === true ? createPlayerMemoryControl({ runtime }) : null;' },
      { before: '    return snapshot;\n  }\n  async function saveBinding', after: '    await memoryControl?.publish({ current, native, view, rendered, snapshot });\n    return snapshot;\n  }\n  async function saveBinding' },
      { before: "    playStatus: async () => ({ runtimeId: 'dsh-tavern', unifiedPlay: supported() }),", after: "    playStatus: async () => ({ runtimeId: 'dsh-tavern', unifiedPlay: supported() }),\n    withMemoryControl: (input, action) => exclusive(async () => {\n      requireSupport();\n      if (!memoryControl) throw runtimeError('MEMORY_CONTROL_BINDING', '尚未启用原玩家记忆控制接线');\n      const current = await binding(input);\n      return memoryControl.run(input, current, () => {\n        if (active !== current || current.closed) throw runtimeError('MEMORY_CONTROL_CHANGED', '原玩家绑定已改变或关闭');\n      }, action);\n    })," },
    ]),
    index: project(input.index, [
      { before: "from './adapter-story-explicit-resume.candidate.mjs';", after: "from './adapter-story-memory-control.candidate.mjs';" },
      { before: 'const play = createPlayAdapter({ runtime, renderer, journal, async assertLegacyIdle()', after: 'const play = createPlayAdapter({ runtime, renderer, journal, memoryControlReady: options.nativeMemoryControlReady === true, async assertLegacyIdle()' },
      { before: "key.startsWith('play')", after: "key.startsWith('play') || key === 'withMemoryControl'" },
      { before: "    'playOpen', 'playSubmit', 'playAction', 'playCancel', 'playClose'])", after: "    'playOpen', 'playSubmit', 'playAction', 'playCancel', 'playClose', 'withMemoryControl'])" },
    ]),
    renderer: project(input.renderer, [
      { before: 'return { revision: JSON.stringify([result.revision, result.ready, draft, status.execution, stagePreference]), readiness:', after: 'return { memoryRenderRevision: result.revision, memoryRenderState: { ready: result.ready, draft, execution: status.execution ?? null, cardStagePreference: status.cardStagePreference ?? null },\n        revision: JSON.stringify([result.revision, result.ready, draft, status.execution, stagePreference]), readiness:' },
    ]),
    plugin: project(input.plugin, [
      { before: "from './render-bridge-body-editor-drain-r2.candidate.mjs';", after: "from './render-bridge-memory-view.candidate.mjs';\nimport { createNativePlayerMemoryPublications } from './native-player-memory-publication.candidate.mjs';" },
      { before: "'agents', 'tavernSessionSignals'];", after: "'agents', 'tavernSessionSignals', 'roleplayHarnessNativeMemoryHost'];" },
      { before: '  const render = createRenderBridge({ timeoutMs: config.timeoutMs });', after: "  const render = createRenderBridge({ timeoutMs: config.timeoutMs });\n  const memoryViews = createNativePlayerMemoryPublications({ render, sessions: ctx.get('sessions'), getHost: () => ctx.get('roleplayHarnessNativeMemoryHost') });" },
      { before: "'cardStagePreference', 'setCardStagePreference']);", after: "'cardStagePreference', 'setCardStagePreference', 'publishMemoryView', 'memoryControl']);" },
      { before: "        if (['readNative', 'submitNative'].includes(renderMethod)) {", after: "        if (['publishMemoryView', 'memoryControl'].includes(renderMethod)) {\n          if (size > 8 * 1024 * 1024 || renderMethod === 'memoryControl' && size > 16384) throw runtimeError('DSHT_BODY_LIMIT', '记忆控制请求超过原限制');\n          value = await memoryViews[renderMethod === 'publishMemoryView' ? 'publish' : 'operate'](args);\n        } else if (['readNative', 'submitNative'].includes(renderMethod)) {" },
      { before: "        if (renderMethod === 'detach' && value.status === 'closed') await signals.release(args.ticket);", after: "        if (renderMethod === 'detach' && value.status === 'closed') { memoryViews.release(args.ticket); await signals.release(args.ticket); }" },
    ]),
    final: project(input.final, [
      { before: "from './index-unified-explicit-resume.candidate.mjs';", after: "from './index-unified-memory-control.candidate.mjs';" },
      { before: "from './renderer-body-editor.candidate.mjs';", after: "from './renderer-memory-control.candidate.mjs';" },
      { before: 'export function createFinalWriterPermanentStoryDshTavernAdapter(options = {}) {', after: "export function createFinalWriterPermanentStoryDshTavernAdapter(options = {}) {\n  if (options.nativeMemoryControlReady !== true) throw new TypeError('DSHT_PLAYER_MEMORY_COLD_REQUIRED');" },
    ]),
  };
}
