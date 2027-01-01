import { projectStGroupProductRowIdentity } from './message-identity.mjs';
// Fixed ST 1.19.0 browser boundary. Importing this module alone loads no stock UI.
// Dedicated-document initialization and renderer installation are required first.
export function bindSt119Execution({ st, getContext, locate, saveAndVerify, detach,
  composer, renderer, readIdentity, fork, isGroupCancellation, errors = st?.worldRuntimeExecution?.errors }) {
  for (const name of ['sendTextareaMessage', 'stopGeneration', 'isGenerating']) {
    if (typeof st?.[name] !== 'function') throw new Error(`ST 1.19.0 execution export missing: ${name}`);
  }
  if (!composer || !renderer || !errors || !getContext || !locate || !saveAndVerify || !detach) {
    throw new Error('Dedicated ST execution document, native renderer and public error channel are required');
  }
  let errorMark, cancelled = false, cancellationSignals = [];
  const busy = () => st.isGenerating() || !!st.worldRuntimeExecution?.busy?.();
  async function observeOperation(operation) {
    // Each accepted Send OR work action observes only its own faults and Stop.
    // Keep the native fault channel/history intact; advance this binding's mark.
    errorMark = errors.mark(); cancelled = false; cancellationSignals = [];
    let result;
    try { result = await operation(); }
    catch (error) {
      const ownAbort = cancelled && cancellationSignals.some(signal => signal.aborted &&
        (error === signal.reason || error?.name === 'AbortError' || isGroupCancellation?.(error)));
      if (!ownAbort) throw error;
    }
    const error = errors.since(errorMark);
    if (error) throw error; // Original streaming paths may otherwise swallow it.
    return result;
  }
  return {
    open: locate,
    ...(st.worldRuntimeNativeRowIdentity && { ensureMessageIdentity: (message, uuid) => st.worldRuntimeNativeRowIdentity.ensure(message, uuid) }),
    read() {
      const context = getContext(), processor = st.streamingProcessor;
      const nativeIdentity = readIdentity ? readIdentity(context) :
        { workId: context.characters[context.characterId]?.avatar, sessionId: context.chatId };
      return { ...nativeIdentity,
        chat: context.chat, metadata: context.chatMetadata,
        messageIdentity: message => projectStGroupProductRowIdentity(message, globalThis.location?.href),
        busy: busy() || !!(processor && !processor.isFinished && !processor.isStopped),
        ...(renderer.messageMutation && { messageMutation: renderer.messageMutation() }),
        cancelled, error: errors.since(errorMark), surface: renderer.surface(), actions: renderer.actions(),
        ...(renderer.messageSurface && { messageSurface: (message, options) => renderer.messageSurface(message, options) }) };
    },
    async send({ text }) {
      if (busy()) throw Object.assign(new Error('ST native generation, command or save is already active'), { code: 'ST_PLAY_BUSY' });
      if (st.worldRuntimeExecution?.editing?.() || (st.swipeState !== undefined && st.swipeState !== 'none')) {
        throw Object.assign(new Error('Confirm the native swipe/edit before sending'), { code: 'ST_PLAY_NATIVE_EDIT_ACTIVE' });
      }
      const mutation = renderer.messageMutation?.();
      if (mutation?.editor || mutation?.confirmation || mutation?.running)
        throw Object.assign(new Error('Finish the issued original message edit or confirmation before sending'), { code: 'ST_PLAY_NATIVE_EDIT_ACTIVE' });
      if (st.online_status === 'no_connection' && !text.trimStart().startsWith('/')) {
        throw Object.assign(new Error('ST native online_status is no_connection'), { code: 'ST_NO_CONNECTION' });
      }
      // Generate itself reads this exact native composer, runs processCommands,
      // sends user once, builds WI/regex/macros/interceptors, then saves replies.
      // Do not use sendMessageAsUser + Generate, which duplicates/native-empty-sends.
      return observeOperation(async () => { composer.set(text); await st.sendTextareaMessage(); });
    },
    async cancel() {
      // stopGeneration returns whether a processor/controller existed. Actual
      // termination is checked after the Send Promise by the session controller.
      const processor = st.streamingProcessor;
      const signals = [processor?.abortController?.signal, st.worldRuntimeExecution?.abortSignal()]
        .filter(signal => signal && !signal.aborted);
      st.stopGeneration();
      // Read the actual fixed-source lexical controller through the projected
      // module, not stopGeneration's truthy result or an early ENDED event.
      // Keep a verified request true if Stop is clicked again before Send settles.
      cancellationSignals.push(...signals.filter(signal => signal.aborted));
      cancelled ||= cancellationSignals.length > 0;
    },
    async action(input) {
      if (busy()) throw Object.assign(new Error('ST native generation, command or save is already active'), { code: 'ST_PLAY_BUSY' });
      return observeOperation(() => renderer.action(input));
    },
    supportsAction: input => renderer.supportsAction?.(input) === true,
    ...(fork && { fork: input => observeOperation(() => fork(input)) }),
    saveAndVerify,
    detach,
  };
}
