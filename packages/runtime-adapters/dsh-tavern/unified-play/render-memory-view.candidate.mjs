import { runtimeError } from '../adapter.mjs';

/** Lives inside the one native render bridge. Epochs describe its actual
 * publication changes, not another session state or a browser-supplied lease. */
export function createRenderMemoryViews({ entries, current }) {
  const states = new WeakMap();
  const signature = entry => JSON.stringify({
    revision: entry.revision, prepared: entry.prepared, reconciling: entry.reconciling,
    command: entry.command, draft: entry.draft, openingCommand: entry.openingCommand,
    openingSelection: entry.openingSelection, openingAbandoned: entry.openingAbandoned,
    cardStagePreference: entry.cardStagePreference, surfaces: [...entry.surfaces],
  });
  function observeEntry(entry) {
    const value = signature(entry), before = states.get(entry);
    const state = before?.signature === value ? before : {
      signature: value, epoch: before ? before.epoch + 1 : 0,
    };
    states.set(entry, state);
    return state;
  }
  const mutating = new Set(['update', 'reconcile', 'attach', 'cardStagePreference', 'setCardStagePreference',
    'queueOpening', 'openingSelection', 'selectOpening', 'clearOpening', 'abandonOpening', 'executionState',
    'draft', 'clearDraft', 'ready', 'fail', 'acknowledge', 'openBodyEditor', 'executionExit',
    'beforeSubmit', 'freezeOpening', 'resumeOpening', 'prepareClose', 'resume', 'detach']);
  function requireReady(entry) {
    if (entry.command || entry.prepared || entry.reconciling || entry.openingCommand || entry.surfaces.has('@native-opening'))
      throw runtimeError('DSHT_BUSY', '原作品正在开局、保存或转换，不能控制记忆');
    const execution = entry.surfaces.get('@native-execution');
    if (!execution || execution.value.kind !== 'execution' || execution.value.content?.sessionId !== entry.sessionId
      || execution.execution?.state !== 'idle' || !entry.surfaces.size
      || [...entry.surfaces.values()].some(surface => !surface.documentId || !surface.version || !surface.ready || surface.error || surface.commandError || surface.restoreCommand))
      throw runtimeError('DSHT_NOT_READY', '原作品执行文档尚未全部就绪，不能控制记忆');
  }
  return {
    capture(input) {
      if (!input || Array.isArray(input) || Object.keys(input).sort().join(',') !== 'renderRevision,sessionId,ticket,workId'
        || !['ticket', 'workId', 'sessionId', 'renderRevision'].every(key => typeof input[key] === 'string' && input[key]))
        throw runtimeError('DSHT_INPUT', '记忆见证需要准确原作品、票据与render修订');
      const entry = current(input.ticket);
      if (entry.workId !== input.workId || entry.sessionId !== input.sessionId)
        throw runtimeError('DSHT_VIEW_IDENTITY', '记忆见证与原作品/Session不符');
      if (String(entry.revision) !== input.renderRevision)
        throw runtimeError('MEMORY_CONTROL_CHANGED', '作品显示修订已改变，请重新读取后选择');
      requireReady(entry);
      const ticket = input.ticket;
      const captured = observeEntry(entry);
      let invalidated = false;
      const identity = Object.freeze({ workId: entry.workId, sessionId: entry.sessionId });
      return Object.freeze({ identity, assertCurrent() {
        // An old closure cannot become valid after fail→ready or change→undo.
        if (invalidated) throw runtimeError('MEMORY_CONTROL_CHANGED', '原作品记忆见证已失效，请重新读取后选择');
        try {
          if (current(ticket) !== entry || observeEntry(entry).epoch !== captured.epoch)
            throw runtimeError('MEMORY_CONTROL_CHANGED', '原作品文档或显示状态已改变，请重新读取后选择');
          requireReady(entry);
        } catch (error) { invalidated = true; throw error; }
      } });
    },
    wrap(bridge) {
      return Object.fromEntries(Object.entries(bridge).map(([name, method]) => [name, function (...args) {
        // Ordinary frame polls are read-only and retain their original cost.
        // No witness: no epoch or serialization work. Once a witness exists,
        // observe only this mutation's entry, never other mounted works.
        const entry = mutating.has(name) ? entries.get(args[0]?.ticket) : undefined;
        const observe = () => { if (entry && states.has(entry)) observeEntry(entry); };
        observe();
        let result;
        try { result = Reflect.apply(method, bridge, args); } finally { observe(); }
        if (result && typeof result.then === 'function') return result.then(value => {
          observe(); return value;
        }, error => { observe(); throw error; });
        return result;
      }]));
    },
  };
}
