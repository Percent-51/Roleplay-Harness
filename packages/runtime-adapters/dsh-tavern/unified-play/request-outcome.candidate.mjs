import { runtimeError } from '../adapter.mjs';

const valid = value => typeof value === 'string' && value.length > 0;
const matches = (message, id) => ['user', 'retry', 'human'].includes(message?.source?.kind) && message.source.rpcId === id;

/** Exact native admission/turn proof, over the original SDK readSession and Inbox.
 * No latest-turn inference, Agent activation, storage mutation or request ledger. */
export function projectDshRequestOutcome({ sessionId, requestId, log, queue = [], pendingInput = [] }) {
  if (!valid(sessionId) || !valid(requestId)) throw runtimeError('DSHT_INPUT', '请求恢复需要准确sessionId与requestId');
  if (log?.session?.id !== sessionId) throw runtimeError('DSHT_VIEW_IDENTITY', '请求查询日志与原会话不同');
  if (!Array.isArray(log.events) || !Number.isSafeInteger(log.inheritedEventCount) || log.inheritedEventCount < 0 || log.inheritedEventCount > log.events.length) {
    throw runtimeError('DSHT_NATIVE_REPLY', '请求查询需要原生完整日志与继承边界');
  }
  const unknown = { requestId, state: 'unknown' };
  const queued = [...queue, ...pendingInput].filter(message => matches(message, requestId));
  // The SDK has already validated the full raw log. Keep raw placement, not
  // current surface: replacement/compaction does not erase past admission.
  const events = log.events.slice(log.inheritedEventCount);
  const inputs = events.filter(event => event.type === 'user/message' && matches(event.data, requestId));
  if (inputs.length > 1 || queued.length > 1 || inputs.length && queued.length) return unknown;
  if (!inputs.length) return queued.length ? { requestId, state: 'accepted' } : unknown;
  const input = inputs[0];
  let start = null;
  for (const event of events) {
    if (event === input) break;
    if (event.type === 'turn/start') start = event;
    if (event.type === 'turn/end') start = null;
  }
  if (!start) return { requestId, state: 'accepted' };
  const end = events.find(event => event.seq > input.seq && event.type === 'turn/end' && event.data.turn === start.data.turn);
  const accepted = { requestId, state: 'accepted', runId: String(start.seq) };
  if (!end) return accepted;
  const reason = end.data.reason;
  const outcome = reason?.kind === 'completed' ? 'completed' : reason?.kind === 'aborted' ? 'cancelled'
    : ['error', 'blocked', 'max-tokens', 'interrupted'].includes(reason?.kind) ? 'failed' : null;
  if (!outcome) return accepted;
  const result = { ...accepted, state: 'terminal', outcome };
  if (outcome === 'failed') {
    const failure = reason.error ?? reason;
    result.error = { code: failure.code || 'DSHT_TURN_FAILED',
      message: failure.message || String(reason.kind), retryable: false };
  }
  return result;
}

/** The outer journal can prove acceptance, never the absence of native work. */
export function combineDshRequestOutcome({ requestId, native, receipt }) {
  if (native?.requestId !== requestId || !['accepted', 'terminal', 'unknown'].includes(native.state)) {
    throw runtimeError('DSHT_NATIVE_REPLY', '原请求查询身份或状态不符');
  }
  if (native.state === 'unknown' && receipt?.accepted === true) return { requestId, state: 'accepted' };
  return native;
}
