function once(source, before, after) {
  if (typeof source !== 'string' || source.split(before).length !== 2) {
    throw Object.assign(new Error(`ST Quick Reply player source anchor missing or repeated: ${before.split('\n')[0]}`), { code: 'ST_UNIFIED_SOURCE_DRIFT' });
  }
  return source.replace(before, () => after);
}

export const ST_QUICK_REPLY_INDEX_URL = '/scripts/extensions/quick-reply/index.js';
const managed = '/__managed/unified-execution/';
const playerName = 'unified-native-quick-reply-player.mjs';
const qrName = 'unified-native-quick-reply.mjs';
export const ST_QUICK_REPLY_PLAYER_PATHS = Object.freeze([managed + playerName, managed + qrName]);

export function projectStQuickReplyScopeSourceCandidate(source) {
  const nativeImport = "import { QuickReplySet } from './src/QuickReplySet.js';";
  let output = once(source, nativeImport, nativeImport.replace('QuickReplySet }', 'QuickReplySet, executeWorldRuntimeManualQuickReply }'));
  output = once(output, 'let isReady = false;', `let isReady = false;
let worldRuntimeQuickReplyScope = null;
let worldRuntimeQuickReplyChange = 0;`);
  const ui = '    buttons = new ButtonUi(settings);';
  output = once(output, ui, `    // The original popout appends directly to body, outside the execution DOM's inert root.
    const worldRuntimeQuickReplyStyle = document.createElement('style');
    worldRuntimeQuickReplyStyle.textContent = '#qr--popout { display: none !important; }';
    document.head.append(worldRuntimeQuickReplyStyle);
${ui}`);
  const create = '    quickReplyApi = new QuickReplyApi(settings, manager);';
  output = once(output, create, `${create}
    Object.defineProperty(quickReplyApi, 'worldRuntimeManualExecution', { value: Object.freeze({
        read(context) {
            const scope = worldRuntimeQuickReplyScope;
            return isReady && scope && !selected_group && !context.groupId && scope.chatIdx === context.chatId &&
                scope.avatar === context.characters?.[context.characterId]?.avatar && scope.metadata === context.chatMetadata
                ? settings : null;
        },
        execute: executeWorldRuntimeManualQuickReply,
    }) });`);
  // Do not publish an intermediate config while the native extension is still
  // handling a prior chat's settings or startup event queue.
  const chatChanged = 'const onChatChanged = async (chatIdx) => {';
  output = once(output, chatChanged, `${chatChanged}
    worldRuntimeQuickReplyScope = null;
    const transition = ++worldRuntimeQuickReplyChange;
    const nextScope = chatIdx && !selected_group
        ? { chatIdx, avatar: characters[this_chid]?.avatar, metadata: chat_metadata } : null;`);
  const refresh = '    buttons.refresh();\n\n    await autoExec.handleChatChanged();';
  return once(output, refresh, `    buttons.refresh();

    await autoExec.handleChatChanged();
    if (transition === worldRuntimeQuickReplyChange) worldRuntimeQuickReplyScope = nextScope;`);
}

export function projectStQuickReplyBootstrapCandidate(source) {
  const install = 'runtime=installStUnifiedBrowserRuntime({st,getContext,renderer,document,managed:window.__managedDocument});';
  return `import {wrapSt119QuickReplyPlayerRendererCandidate} from '${managed}${playerName}';\n` + once(source, install,
    `const quickReplyRenderer=wrapSt119QuickReplyPlayerRendererCandidate({renderer,st,document,getContext,getQuickReplyApi:()=>window.quickReplyApi});
runtime=installStUnifiedBrowserRuntime({st,getContext,renderer:quickReplyRenderer,document,managed:window.__managedDocument});`);
}

export function projectStQuickReplyNativeBindingCandidate(source) {
  const observe = '    try { await operation(); }';
  source = once(source, observe, '    let result;\n    try { result = await operation(); }');
  const errorGuard = '    if (error) throw error; // Original streaming paths may otherwise swallow it.';
  return once(source, errorGuard, `${errorGuard}\n    return result;`);
}

export function projectStQuickReplyPlayReceiptCandidate(source) {
  const field = 'lastProjection = null, revision = uuid();';
  source = once(source, field, `${field}\n  let quickReplyDraftUpdate = null;`);
  const snapshot = '      generation, surface: state.surface ?? null, actions: state.actions ?? [],';
  source = once(source, snapshot, `      ...(quickReplyDraftUpdate && quickReplyDraftUpdate.runId === run?.runId && generation.state === 'idle' && { quickReplyDraftUpdate }),\n${snapshot}`);
  const accepts = '!(native.supportsAction?.(request) || readNative().actions?.some(item => item.actionId === input.actionId))';
  source = once(source, accepts, `!(input.actionId.startsWith('st-qr:') ? native.supportsAction?.(request)
          : native.supportsAction?.(request) || readNative().actions?.some(item => item.actionId === input.actionId))`);
  source = once(source, '  async function finish(record, operation) {', '  async function finish(record, operation, requestId, actionId) {');
  source = once(source, '      await operation();', '      const result = await operation();');
  const durable = '      savingTerminal = true;\n      await persist();';
  source = once(source, durable, `${durable}
      if (actionId?.startsWith('st-qr:') && run.state === 'idle' && !run.cancelRequested &&
          typeof result?.quickReplyDraft === 'string') {
        quickReplyDraftUpdate = { requestId, runId: run.runId, actionId, text: result.quickReplyDraft };
      }`);
  const dispatch = 'task = Promise.resolve().then(() => finish(record, () => action ? native.action(request) : native.send(request)));';
  source = once(source, dispatch, `quickReplyDraftUpdate = null;
      task = Promise.resolve().then(() => finish(record, () => action ? native.action(request) : native.send(request), input.requestId, request.actionId));`);
  const close = '      active = null; run = null; lastProjection = null;';
  return once(source, close, `${close}\n      quickReplyDraftUpdate = null;`);
}

export function projectStQuickReplyRuntimeCandidate(moduleSources, bootstrapSource, { player, manual }) {
  return { moduleSources: { ...moduleSources,
    'unified-native-binding.mjs': projectStQuickReplyNativeBindingCandidate(moduleSources['unified-native-binding.mjs']),
    'unified-play.mjs': projectStQuickReplyPlayReceiptCandidate(moduleSources['unified-play.mjs']),
    [playerName]: once(player, `'./${qrName.replace('.mjs', '.candidate.mjs')}'`, `'./${qrName}'`), [qrName]: manual,
  }, bootstrapSource: projectStQuickReplyBootstrapCandidate(bootstrapSource) };
}
