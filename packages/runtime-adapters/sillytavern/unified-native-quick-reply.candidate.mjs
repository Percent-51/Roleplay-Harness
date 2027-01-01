const fail = (code, message) => Object.assign(new Error(message), { code });
function replaceOne(source, text, replacement) {
  if (typeof source !== 'string' || source.split(text).length !== 2) {
    throw fail('ST_UNIFIED_SOURCE_DRIFT', 'Fixed ST Quick Reply execution anchor missing or repeated');
  }
  return source.replace(text, replacement);
}

/** Serve only at the native QuickReplySet.js URL in a managed execution realm. */
export function projectSt119QuickReplySetSourceCandidate(source) {
  const declared = 'export class QuickReplySet {';
  if (typeof source === 'string' && source.includes('worldRuntimeQuickReplySends')) {
    throw fail('ST_UNIFIED_SOURCE_DRIFT', 'ST Quick Reply execution source is already projected');
  }
  let projected = replaceOne(source, declared, `const worldRuntimeQuickReplySends = new WeakMap();
export async function executeWorldRuntimeManualQuickReply(set, qr, send, onCommandError) {
    if (!(set instanceof QuickReplySet) || !set.qrList.includes(qr) || qr.isHidden || typeof qr.onExecute !== 'function') {
        throw Object.assign(new Error('Original Quick Reply is no longer offered'), { code: 'ST_PLAY_QUICK_REPLY_STALE' });
    }
    // Native QuickReplySet invokes the slash executor directly, not through
    // processCommands (which opts the ordinary player input into this wait).
    const executionOptions = { worldRuntimeTrackDeferredRegeneration: true, worldRuntimeCommandError: onCommandError };
    worldRuntimeQuickReplySends.set(executionOptions, { set, qr, send, started: false });
    try { return await qr.execute({}, false, false, executionOptions); }
    finally { worldRuntimeQuickReplySends.delete(executionOptions); }
}

${declared}`);
  projected = replaceOne(projected, '        const execOptions = options.executionOptions;', `        const execOptions = options.executionOptions;
        const worldRuntimeManual = worldRuntimeQuickReplySends.get(execOptions);
        if (worldRuntimeManual) {
            if (worldRuntimeManual.started || worldRuntimeManual.set !== this || worldRuntimeManual.qr !== qr || options.isAutoExecute || options.isEditor || options.isRun) {
                throw Object.assign(new Error('Original Quick Reply callback changed'), { code: 'ST_PLAY_QUICK_REPLY_STALE' });
            }
            worldRuntimeManual.started = true;
        }`);
  return replaceOne(projected, "            document.querySelector('#send_but').click();", `            if (worldRuntimeManual) await worldRuntimeManual.send();
            else document.querySelector('#send_but').click();`);
}

const stale = () => fail('ST_PLAY_QUICK_REPLY_STALE', 'Refresh the current original Quick Reply buttons before choosing one');
const same = (a, b) => !!(a && b && a.workId === b.workId && a.sessionId === b.sessionId);

/** Private input-island seam. Invoke execute inside the existing durable playAction,
 * never from a DOM observer or twice for a retry. No QR source leaves this realm. */
export function createSt119ManualQuickRepliesCandidate({ document, getContext, readSettings, executeOriginal,
  send, uuid = () => globalThis.crypto.randomUUID() }) {
  let offered = new Map();
  function read(identity) {
    const context = getContext();
    if (!identity?.workId || !identity?.sessionId || context.groupId ||
        !same(identity, { workId: context.characters?.[context.characterId]?.avatar, sessionId: context.chatId })) {
      throw fail('ST_PLAY_NATIVE_IDENTITY', 'Quick Reply requires the current original single-character chat');
    }
    const settings = readSettings();
    if (!settings?.isEnabled) return [];
    const root = document.getElementById(settings.isPopout ? 'qr--popout' : 'qr--bar');
    if (!root) return [];
    const byNode = new Map();
    for (const [scope, config] of [['global', settings.config], ['chat', settings.chatConfig], ['character', settings.charConfig]]) {
      for (const link of config?.setList ?? []) {
        if (!link.isVisible) continue;
        const { set } = link;
        for (const qr of set.qrList) {
          if (qr.isHidden || !qr.message || typeof qr.onExecute !== 'function' || !qr.dom) continue;
          byNode.set(qr.dom, { set, qr, scope }); // Same set rendered again: original last occurrence owns its DOM.
        }
      }
    }
    return [...root.querySelectorAll('.qr--button')].flatMap(node => {
      const entry = byNode.get(node);
      if (!entry) return [];
      const { qr, set, scope } = entry;
      return [{ ...entry, context: context.chatMetadata, workId: identity.workId, sessionId: identity.sessionId,
        version: JSON.stringify([scope, set.name, set.disableSend, set.placeBeforeInput, set.injectInput,
          qr.id, qr.label, qr.icon, qr.showLabel, qr.message, qr.title]), callback: qr.onExecute }];
    });
  }
  const matches = (a, b) => same(a, b) && a.context === b.context && a.set === b.set && a.qr === b.qr &&
    a.callback === b.callback && a.version === b.version;

  return {
    buttons(identity) {
      const current = read(identity), previous = [...offered.values()];
      offered = new Map(current.map(entry => {
        const id = previous.find(value => matches(value, entry))?.actionId ?? `st-qr:${uuid()}`;
        return [id, { ...entry, actionId: id }];
      }));
      return [...offered.values()].map(({ actionId, qr, scope }) => ({ actionId, label: qr.label, icon: qr.icon ?? null,
        showLabel: !qr.icon || qr.showLabel, scope }));
    },
    async execute(identity, { actionId, draft }) {
      const entry = offered.get(actionId);
      if (!entry || !read(identity).some(current => matches(current, entry))) throw stale();
      if (typeof draft !== 'string') throw fail('ST_PLAY_INVALID_INPUT', 'The current player draft must be text');
      const composer = document.getElementById('send_textarea');
      if (!composer) throw fail('ST_UNIFIED_DOCUMENT_DEPENDENCY', 'Native ST composer is absent');
      composer.value = draft;
      let commandError;
      const pipe = await executeOriginal(entry.set, entry.qr, async () => {
        if (!read(identity).some(current => matches(current, entry))) throw stale();
        await send();
      }, error => { commandError ??= error; });
      if (commandError) throw commandError;
      read(identity); // Never return a draft from another original chat after an awaited command.
      if (getContext().chatMetadata !== entry.context) throw stale();
      return { draft: composer.value, pipe };
    },
  };
}
