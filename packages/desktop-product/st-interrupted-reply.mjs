import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { checkedPath, leaf } from './rph-0.2-real-host-files.mjs';
import { createAtomicJsonFile, hostError } from './batch1-02-host-support.mjs';

// Not a .json session: enumeration, branching and portable export must never ingest a draft.
export const interruptedFile = (root, id) => checkedPath(join(root, leaf(id) + '.reply'));

export async function openInterruptedReplies(root, scope, submissions) {
  const disk = createAtomicJsonFile({ file: await interruptedFile(root, scope.sessionId) });
  const stored = await disk.read();
  const validId = id => typeof id === 'string' && id.length > 0;
  const validReply = reply => reply === undefined || (validId(reply?.requestId) && typeof reply.text === 'string' &&
    typeof reply.draft === 'string' && typeof reply.hasAttachments === 'boolean' && Number.isSafeInteger(reply.baseRevision) &&
    [undefined, 'failed', 'cancelled'].includes(reply.outcome));
  if (stored !== undefined && (!isDeepStrictEqual(stored?.scope, scope) || !Array.isArray(stored.blocked) ||
      !stored.blocked.every(validId) || !validReply(stored.latest) || !validReply(stored.pending) || stored.pending?.outcome))
    throw hostError('ST_RECOVERY_SCOPE', '未完成回复与当前存档不匹配');
  const blocked = new Set(stored?.blocked);
  // A blocked ID alone can also mean the process exited before a terminal result.
  // Keep only confirmed outcomes when a newer request replaces the recoverable text.
  const outcomes = new Map();
  if (stored?.outcomes !== undefined) {
    if (!Array.isArray(stored.outcomes)) throw hostError('ST_RECOVERY_SCOPE', '中断回执格式无效');
    for (const receipt of stored.outcomes) {
      if (!Array.isArray(receipt) || receipt.length !== 2 || !blocked.has(receipt[0]) ||
          outcomes.has(receipt[0]) || !['failed', 'cancelled'].includes(receipt[1]))
        throw hostError('ST_RECOVERY_SCOPE', '中断回执与原请求不匹配');
      outcomes.set(receipt[0], receipt[1]);
    }
  }
  if (stored?.latest) {
    const { requestId, outcome } = stored.latest;
    if (outcomes.has(requestId) && outcomes.get(requestId) !== outcome)
      throw hostError('ST_RECOVERY_SCOPE', '中断回执与最近一次结果不一致');
    blocked.add(requestId);
    if (outcome) outcomes.set(requestId, outcome);
  }
  if (stored?.pending && outcomes.has(stored.pending.requestId))
    throw hostError('ST_RECOVERY_SCOPE', '同一请求不能同时为在途和已中断');
  let latest = stored?.pending ?? stored?.latest;
  if (latest && submissions.has(latest.requestId)) latest = undefined;
  if (latest) blocked.add(latest.requestId);
  const persist = pending => disk.change(() => ({ value: { scope, blocked: [...blocked], outcomes: [...outcomes], latest, pending } }));
  return {
    get requestId() { return latest?.requestId; },
    query(requestId) {
      if (!latest || latest.requestId !== requestId) {
        const outcome = outcomes.get(requestId);
        if (outcome) return { requestOutcome: { requestId, state: 'terminal', outcome } };
        return;
      }
      const { outcome, draft, text, baseRevision, hasAttachments } = latest;
      return { requestOutcome: outcome ? { requestId, state: 'terminal', outcome } : { requestId, state: 'unknown' },
        requestEvidence: { ...(outcome && { committed: false }), interruptedReply: { draft, text, baseRevision, hasAttachments } } };
    },
    // An action has no player draft. Reserve its number without replacing a
    // previous interrupted send. Only the session save can prove completion.
    async beginAction(requestId) {
      if (blocked.has(requestId)) throw hostError('ST_REQUEST_INTERRUPTED', '原请求已中断，请按原请求核对，不能重复提交');
      blocked.add(requestId);
      try { await persist(); }
      catch { throw hostError('ST_RECOVERY_UNAVAILABLE', '无法登记本次请求，未调用模型'); }
      return async status => {
        if (status === 'saved') blocked.delete(requestId);
        else if (status === 'failed' || status === 'cancelled') outcomes.set(requestId, status);
        await persist();
      };
    },
    async begin(turn, input, baseRevision, onDiagnostic) {
      const { requestId } = turn;
      if (blocked.has(requestId)) throw hostError('ST_REQUEST_INTERRUPTED', '原请求已中断，请按原请求核对，不能重复提交');
      const draft = { requestId, baseRevision, draft: input.text, hasAttachments: Boolean(input.attachments?.length) };
      const snapshot = () => ({ ...draft, text: turn.narrative });
      try { await persist(snapshot()); }
      catch { throw hostError('ST_RECOVERY_UNAVAILABLE', '无法登记本次请求，未调用模型'); }
      let last = -Infinity, writing, finished = false;
      return {
        progress() {
          if (finished || writing || Date.now() - last < 1000) return;
          last = Date.now();
          // The final write below supersedes any failed in-flight preview.
          writing = persist(snapshot()).catch(() => {
            onDiagnostic?.({ kind: 'interruptedReply', status: 'failed', code: 'ST_RECOVERY_CHECKPOINT' });
          }).finally(() => { writing = undefined; });
        },
        async finish(status) {
          finished = true;
          await writing;
          if (status === 'saved') latest = undefined;
          else if (status !== 'rejected') {
            blocked.add(requestId);
            latest = { ...snapshot(), ...(status !== 'unknown' && { outcome: status }) };
            if (latest.outcome) outcomes.set(requestId, latest.outcome);
          }
          await persist(undefined);
        },
      };
    },
  };
}
