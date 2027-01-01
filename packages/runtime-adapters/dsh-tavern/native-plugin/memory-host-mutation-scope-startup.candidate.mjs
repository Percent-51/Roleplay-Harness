import { installNativeMemoryHost as installDeletionHost } from './memory-host-deletion-startup.candidate.mjs';

/** Native callers invoke this only after their own mutation/Surface save.
 * It neither resumes an Agent nor replaces native persistence or the edit queue. */
export async function installNativeMemoryHost(ctx, config, dependencies = {}) {
  const host = await installDeletionHost(ctx, config, dependencies);
  if (!host) return null;
  return withNativeMutationCompletion(host, ctx.get('sessions'));
}

export function withNativeMutationCompletion(host, sessions) {
  const completions = new Map();
  function afterNativeSave(session) {
    const pending = Promise.resolve().then(() => host.afterNativeSave(session));
    completions.set(session.id, pending);
    return pending;
  }
  function afterMutation(sessionId) {
    if (!host.scope({ id: sessionId })) return Promise.resolve(null);
    const session = sessions.get(sessionId);
    if (session) return afterNativeSave(session);
    const pending = Promise.resolve().then(() => {
      throw Object.assign(Error('已绑定记忆的原Session尚未加载，请沿原恢复入口加载后明确保存'), { code: 'DSHT_MEMORY_SESSION_UNLOADED' });
    });
    completions.set(sessionId, pending);
    return pending;
  }
  async function drain() {
    const [base, completed] = await Promise.all([
      Promise.allSettled([host.drain()]), Promise.allSettled([...completions.values()]),
    ]);
    const failure = [...base, ...completed].find(outcome => outcome.status === 'rejected');
    if (failure) throw failure.reason;
    return base[0].value;
  }
  return Object.freeze({
    ...host, afterNativeSave, afterMutation, drain,
    async finalize(session, { save, detach }) {
      await save(session); await afterNativeSave(session); // This is one Session, not whole-host drain.
      return detach();
    },
  });
}
