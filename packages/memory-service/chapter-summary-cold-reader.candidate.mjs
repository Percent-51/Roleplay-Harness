import { memoryError, scopeKey } from './index.mjs';
import { createChapterSummaryBuilder, readChapterSummaryArchiveRevision } from './chapter-summary-navigation.candidate.mjs';

/** Read-only host port. The owner supplies the exact live authorization and
 * the checkpoint for its revision; the native send supplies its own directory. */
export function createColdChapterSummaryReader({ openAdmission, readCheckpoint, matchSendSnapshot = false,
  includeSparseLeaves = false, maxCalls, maxInputChars, maxOutputTokens }) {
  if (typeof openAdmission !== 'function' || typeof readCheckpoint !== 'function' || typeof matchSendSnapshot !== 'boolean'
    || typeof includeSparseLeaves !== 'boolean') {
    throw memoryError('MEMORY_CONTROL_BINDING', '冷读摘要需要原授权租约与已发布检查点的读取接口');
  }
  return async function readMemoryChapterSummary(scope) {
    const key = scopeKey(scope);
    const identity = Object.freeze({ ...scope });
    const lease = await openAdmission(identity);
    if (typeof lease?.assertCurrent !== 'function' || !Number.isSafeInteger(lease.consentRevision) || lease.consentRevision < 1) {
      throw memoryError('MEMORY_CONTROL_BINDING', '冷读摘要须绑定本轮可重验的原授权修订');
    }
    if (scopeKey(lease.scope) !== key) throw memoryError('MEMORY_SCOPE', '冷读摘要的原授权不属于当前档');
    const { consentRevision } = lease;
    const assertAdmission = () => lease.assertCurrent();
    await assertAdmission();
    const read = async (...options) => {
      const value = await readCheckpoint(identity, consentRevision, ...options);
      await assertAdmission();
      return structuredClone(value);
    };
    const restore = (directory, options, checkpoint) => {
      const builder = createChapterSummaryBuilder({ scope: identity, assertAdmission, checkpointRevision: consentRevision,
        maxCalls, maxInputChars, maxOutputTokens });
      return builder.restoreAttached(directory, checkpoint, includeSparseLeaves ? { ...options, includeSparseLeaves: true } : options);
    };
    if (!matchSendSnapshot) {
      const checkpoint = await read();
      return checkpoint === null ? null : Object.freeze({ attach: (directory, options) => restore(directory, options, checkpoint) });
    }
    return Object.freeze({ async attach(directory, options) {
      if (scopeKey(directory.scope) !== key) throw memoryError('MEMORY_SCOPE', '原发送目录不属于摘要读取的当前存档');
      await assertAdmission();
      const archiveRevision = await readChapterSummaryArchiveRevision(directory);
      await assertAdmission();
      const checkpoint = await read({ archiveRevision });
      return checkpoint === null ? directory : restore(directory, options, checkpoint);
    } });
  };
}
