const fail = (code, message) => Object.assign(new Error(message), { code });
const keys = ['runtimeId', 'workId', 'sessionId'];
const same = (a, b) => keys.every(key => a[key] === b[key]);
const terminalFailure = value => value?.state === 'terminal' && ['failed', 'cancelled'].includes(value.outcome);

/** User-confirmed new action only. No upstream resume cursor, replay or second transcript. */
export function createExplicitStreamContinuation({ read, submit, newRequestId }) {
  if ([read, submit, newRequestId].some(value => typeof value !== 'function')) throw new TypeError('read/submit/newRequestId required');
  const issued = new WeakMap();
  const inFlight = new Map();
  const submitted = new Map();
  const requestIds = new Set();
  const scopeKey = binding => JSON.stringify(keys.map(key => binding[key]));
  const checkBinding = binding => {
    if (!binding || !['rph', 'sillytavern'].includes(binding.runtimeId)
      || keys.some(key => typeof binding[key] !== 'string' || !binding[key].trim())) throw fail('STREAM_RECOVERY_SCOPE', '请选择准确作品和存档');
    return Object.freeze(Object.fromEntries(keys.map(key => [key, binding[key]])));
  };
  async function readOriginal(binding, requestId) {
    const snapshot = await read({ ...binding, requestId });
    if (!snapshot || !same(snapshot, binding) || typeof snapshot.revision !== 'string'
      || snapshot.requestOutcome?.requestId !== requestId) throw fail('STREAM_RECOVERY_RECEIPT', '原请求读回身份不一致');
    return snapshot;
  }
  return Object.freeze({
    async inspect(input) {
      const binding = checkBinding(input);
      const requestId = input.requestId;
      if (typeof requestId !== 'string' || !requestId.trim()) throw fail('STREAM_RECOVERY_REQUEST', '需要原请求ID');
      const snapshot = await readOriginal(binding, requestId);
      const outcome = snapshot.requestOutcome;
      const kind = terminalFailure(outcome) ? 'continue-new' : outcome.state === 'terminal' && outcome.outcome === 'completed'
        ? 'completed' : 'check-original';
      const plan = Object.freeze({ contract: 'explicit-stream-continuation@1', kind, binding,
        originalRequestId: requestId, revision: snapshot.revision,
        originalOutcome: outcome.outcome ?? null,
        label: kind === 'continue-new' ? '保留现场，发起新的继续行动' : kind === 'completed' ? '原请求已完成' : '先核对原请求结果' });
      issued.set(plan, { binding, used: false });
      return plan;
    },
    async continueNew(plan, { text, gesture = 'click' } = {}) {
      const record = issued.get(plan);
      if (!record || record.used || plan.kind !== 'continue-new') throw fail('STREAM_RECOVERY_PLAN', '请重新核对这次中断');
      if (typeof text !== 'string' || !text.trim() || !['click', 'enter'].includes(gesture)) throw fail('STREAM_RECOVERY_INPUT', '请明确输入新的继续行动');
      const key = scopeKey(record.binding);
      if (inFlight.has(key)) throw fail('STREAM_RECOVERY_PENDING', '本存档的继续行动仍待结果');
      // Reserve before reads: two simultaneous clicks cannot both admit a submit.
      const operation = {}; inFlight.set(key, operation);
      try {
        const priorRequest = submitted.get(key);
        if (priorRequest) {
          const prior = await readOriginal(record.binding, priorRequest);
          if (!['terminal', 'not-accepted'].includes(prior.requestOutcome.state)) {
            throw fail('STREAM_RECOVERY_PENDING', '上一次继续行动结果尚未确认，不再次提交');
          }
          submitted.delete(key);
        }
        const snapshot = await readOriginal(record.binding, plan.originalRequestId);
        if (snapshot.revision !== plan.revision || !terminalFailure(snapshot.requestOutcome)
          || snapshot.requestOutcome.outcome !== plan.originalOutcome
          || (snapshot.readiness !== undefined && snapshot.readiness !== 'ready')
          || ['running', 'cancelling'].includes(snapshot.generation?.state) || snapshot.analysis?.state === 'running') {
          throw fail('STREAM_RECOVERY_CHANGED', '现场已变化，请先读回当前状态');
        }
        const requestId = newRequestId();
        const requestKey = JSON.stringify([key, requestId]);
        if (typeof requestId !== 'string' || !requestId.trim() || requestId !== requestId.trim()
          || requestId === plan.originalRequestId || requestIds.has(requestKey)) {
          throw fail('STREAM_RECOVERY_NEW_REQUEST', '继续行动必须使用新的请求身份');
        }
        record.used = true;
        requestIds.add(requestKey);
        submitted.set(key, requestId);
        // submit is the existing product caller; it owns accept/save/error and draft meaning.
        return await submit({ ...record.binding, text, gesture, requestId });
      } finally {
        if (inFlight.get(key) === operation) inFlight.delete(key);
      }
    },
  });
}
