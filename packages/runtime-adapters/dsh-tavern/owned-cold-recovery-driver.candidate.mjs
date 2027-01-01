const fail = (code, message) => Object.assign(Error(message), { code });
/** Owns one explicitly configured service/adapter/page closure. Does not archive
 * leases, construct a new root, load secrets, or expose arbitrary RPC. */
export function createOwnedColdRecoveryDriver({ instanceRoot, transition, assistantTarget, authorization },
  { service, adapter, nativeRpc, play, installPageReader, assertStopped, record }) {
  if (!instanceRoot || !transition?.identity || !service || !adapter || !nativeRpc || !play ||
      !installPageReader || !assertStopped || !record) throw new TypeError('Exact owned recovery dependencies required');
  const fixed = structuredClone(transition), target = assistantTarget && structuredClone(assistantTarget);
  const reopening = fixed.mode === 'reopen-persisted-native-branch';
  const prepare = reopening ? 'prepareNativeTimelineReopen' : 'prepareLegacyTimelineMigration';
  const commit = reopening ? 'commitNativeTimelineReopen' : 'commitLegacyTimelineMigration';
  let phase = 'not-started', active, started = false, startAttempted = false, ready = false, pageReady = false, closed = false;
  let stopRequested = false, stopFlushed = false, adapterStopped = false;
  const successful = new Map();
  function authorize() {
    if (authorization?.operation !== 'start-exact-cold-recovery' || authorization.instanceRoot !== instanceRoot ||
        authorization.humanApproved !== true || typeof authorization.evidence !== 'string' || !authorization.evidence.trim())
      throw fail('DSHT_RECOVERY_AUTHORIZATION', '本次准确root的人类冷启动许可缺失');
  }
  const state = () => ({ phase, started, startAttempted, pageReady, ready, closed, stopRequested, stopFlushed, adapterStopped, instanceRoot,
    sessionId: fixed.identity.sessionId, operationId: fixed.operationId });
  return Object.freeze({
    snapshot: state,
    async execute(command) {
      if (!command || typeof command.requestId !== 'string' || !command.requestId.trim() ||
          !['snapshot', 'start', 'prepare', 'commit', 'synchronize-assistant', 'stop'].includes(command.method) ||
          Object.keys(command).some(key => !['method', 'requestId'].includes(key)))
        throw fail('DSHT_RECOVERY_COMMAND', '需要唯一requestId及固定恢复命令');
      const prior = successful.get(command.requestId);
      if (prior) {
        if (prior.method !== command.method) throw fail('DSHT_RECOVERY_COMMAND', '已完成requestId不能用于另一个命令');
        return structuredClone(prior.result);
      }
      if (active) throw fail('DSHT_BUSY', '本恢复driver已有在途命令');
      if (command.method === 'snapshot') return state();
      if (closed) throw fail('DSHT_RECOVERY_CLOSED', '本epoch已正常关闭，不得循环启动');
      if (stopRequested && (ready || adapterStopped) && command.method !== 'stop') throw fail('DSHT_RECOVERY_STOP_PENDING', '正常收尾已开始，仅允许明确stop续接尚未完成的阶段');
      active = command.requestId;
      try {
        await record({ kind: 'command', method: command.method, requestId: command.requestId, ...state() });
        let result;
        if (command.method === 'start') {
          authorize();
          if (!started) {
            if (startAttempted) throw fail('DSHT_RECOVERY_START_RETAINED', '上次start未确认完成，先保原对象明确stop，不循环start或新epoch');
            startAttempted = true; phase = 'starting'; await service.start(); started = true;
          }
          phase = 'installing-page-reader'; await installPageReader(); pageReady = true; phase = 'awaiting-prepare'; result = state();
        } else if (command.method === 'stop') {
          authorize();
          // The final adapter owns startup failure versus received-URL policy.
          // If a URL was received but commit did not publish a host, a gate
          // refusal is retained rather than bypassed through bare service.stop.
          stopRequested = true; phase = 'stopping';
          if (ready && !stopFlushed) {
            await play('flush', { sessionId: fixed.identity.sessionId });
            stopFlushed = true;
          }
          if (!adapterStopped) { await adapter.stop(); adapterStopped = true; }
          phase = 'verifying-stopped'; await assertStopped();
          closed = true; phase = 'closed'; result = state();
        } else {
          if (!started || !pageReady) throw fail('DSHT_COLD_MIGRATION_PENDING', '先启动准确本epoch并完成原page握手');
          if (command.method === 'prepare' || command.method === 'commit') {
            phase = command.method === 'prepare' ? 'preparing' : 'committing';
            result = await nativeRpc(command.method === 'prepare' ? prepare : commit, fixed);
            if (command.method === 'commit') {
              const response = reopening ? result?.reopen : result?.migration;
              if (response?.bindingReady !== true) throw fail('DSHT_RECOVERY_REPLY', '原冷接头未确证bindingReady');
              ready = true; phase = 'ready';
            } else phase = 'prepared';
          } else {
            if (!ready || !target) throw fail('DSHT_COLD_MIGRATION_PENDING', '原binding未ready或未配置准确assistant同步目标');
            const id = fixed.identity.sessionId;
            phase = 'activating-original-session'; await play('activate', { sessionId: id });
            const { edit } = await nativeRpc('getBodyEdit', { sessionId: id, role: 'assistant' });
            if (!edit || edit.turn !== target.turn || typeof edit.token !== 'string')
              throw fail('DSHT_RECOVERY_IDENTITY', '原末轮edit不属于准确恢复目标');
            phase = 'synchronizing-assistant';
            result = await nativeRpc('synchronizeAssistantReply', { sessionId: id, role: 'assistant', turn: target.turn,
              seq: target.nativeAnchor.reply, inputSeq: target.nativeAnchor.input, text: target.committedText, token: edit.token });
            if (result?.synchronized !== true) throw fail('DSHT_RECOVERY_REPLY', '原assistant同步未提供成功回执');
            phase = 'ready';
          }
        }
        const saved = structuredClone(result);
        await record({ kind: 'success', method: command.method, requestId: command.requestId, state: state(), result: saved });
        successful.set(command.requestId, { method: command.method, result: saved });
        return structuredClone(saved);
      } catch (error) {
        // Preserve object identity even when diagnostics fail.
        try { await record({ kind: 'error', method: command.method, requestId: command.requestId, state: state(),
          error: { name: error.name, code: error.code, message: error.message } }); }
        catch (recordError) { error.recoveryRecordError = recordError; }
        throw error;
      } finally { active = undefined; }
    },
  });
}
