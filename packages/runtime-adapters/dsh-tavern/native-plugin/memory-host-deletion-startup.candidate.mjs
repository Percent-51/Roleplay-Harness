import { installNativeMemoryHost as installBaseHost } from './memory-host-startup-repair.candidate.mjs';

/** Uninstalled completion hook for the native Chat deletion boundary.
 * Core owns revocation/repair; native callers still own every cleanup operation. */
export async function installNativeMemoryHost(ctx, config, dependencies = {}) {
  const host = await installBaseHost(ctx, config, dependencies);
  if (!host) return null;
  return withConfirmedChatDeletion(host);
}

export function withConfirmedChatDeletion(host) {
  // Keep the latest explicit confirmation for each Chat, including storage-read
  // errors that occur before the original binding's per-Session queue begins.
  const confirmations = new Map();
  function confirm(chatId, allowExisting = false) {
    const previous = confirmations.get(chatId);
    const pending = Promise.resolve().then(() => host.deleted(chatId)).catch(failure => {
      // Registry removal deletes storage before updating index/links. When it
      // fails, absence still revokes; a confirmed existing Chat does not.
      if (allowExisting && failure?.code === 'DSHT_MEMORY_DELETE_NOT_CONFIRMED') {
        if (confirmations.get(chatId) === pending) {
          if (previous) confirmations.set(chatId, previous);
          else confirmations.delete(chatId);
        }
        return null;
      }
      throw failure;
    });
    confirmations.set(chatId, pending);
    return pending;
  }
  const deleted = chatId => confirm(chatId);
  async function drain() {
    const [base, deletion] = await Promise.all([
      Promise.allSettled([host.drain()]),
      Promise.allSettled([...confirmations.values()]),
    ]);
    const failure = [...base, ...deletion].find(outcome => outcome.status === 'rejected');
    if (failure) throw failure.reason;
    return base[0].value;
  }
  return Object.freeze({
    ...host, deleted, drain,
    async confirmedChatDeletion(chatId, { remove, cleanup }) {
      let result;
      try { result = await remove(); }
      catch (nativeFailure) {
        // Preserve the native failure and its original no-cleanup path. The
        // actual storage may already be gone even though index/links failed.
        try { await confirm(chatId, true); } catch { /* retained by drain */ }
        throw nativeFailure;
      }
      let memoryFailure;
      if (result?.deleted === true) {
        try { await deleted(chatId); }
        catch (failure) { memoryFailure = failure; }
      }
      // A memory fault must not skip the original native cleanup. If cleanup
      // also fails its Error remains primary; drain still retains memoryFailure.
      const completed = await cleanup(result);
      if (memoryFailure) throw memoryFailure;
      return completed;
    },
    async finalize(session, { save, detach }) {
      await save(session);
      await host.afterNativeSave(session);
      await drain();
      return detach();
    },
  });
}
