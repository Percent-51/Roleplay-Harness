/** 单次演员分派：默认串行，显式有界并发；只调用注入的call，不持模型/工具/提交能力。 */

function invalid(message, cause) {
  return Object.assign(new TypeError(`actor dispatch: ${message}`,
    cause === undefined ? undefined : { cause }), { code: 'ACTOR_DISPATCH_INVALID' });
}
function reason(code, message) {
  return Object.assign(new Error(`actor dispatch: ${message}`), { code });
}

/** cause和failures保原对象，不在调用方Error上附账；冻结Error也能原样保留。 */
export class ActorDispatchError extends Error {
  constructor(report) {
    const primary = report.failures[0].error;
    super('actor dispatch failed; all started calls have settled', { cause: primary });
    this.name = 'ActorDispatchError';
    this.code = 'ACTOR_DISPATCH_FAILED';
    this.primaryError = primary;
    this.failures = report.failures;
    this.report = report;
  }
}

function prepare(options) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) throw invalid('options required');
  const { cast, call, isCurrent, concurrency = 1 } = options;
  if (!Array.isArray(cast) || typeof call !== 'function' || typeof isCurrent !== 'function' ||
      !Number.isSafeInteger(concurrency) || concurrency < 1) {
    throw invalid('cast array, call, synchronous isCurrent and positive safe integer concurrency required');
  }
  const ids = new Set();
  const selected = [];
  for (const actor of cast) {
    if (!actor || typeof actor !== 'object' || typeof actor.actorId !== 'string' ||
        actor.actorId.trim() === '' || ids.has(actor.actorId) || !Array.isArray(actor.messages)) {
      throw invalid('each actor requires unique nonempty actorId and a messages array');
    }
    ids.add(actor.actorId);
    selected.push({ actorId: actor.actorId, messages: actor.messages });
  }
  // 在任何call前快照整个批次；每actor分别clone，避免共享数组和排队期间的调用方突变。
  const prepared = selected.map(actor => {
    try { return { actorId: actor.actorId, messages: structuredClone(actor.messages) }; }
    catch (cause) { throw invalid(`messages cannot be cloned for ${actor.actorId}`, cause); }
  });
  return { cast: prepared, call, isCurrent, concurrency };
}

/**
 * @param {{cast: {actorId: string, messages: object[]}[],
 * call: (actorId: string, messages: object[]) => Promise<{callId: string, text: string, execution: 'model'|'program'}>,
 * isCurrent: (context: {phase: string, index: number|null, actorId: string|null}) => boolean,
 * concurrency?: number}} options
 * @returns {Promise<object>} 只在全部成功且最终有效时返回cast顺序results，否则收齐后抛ActorDispatchError。
 */
export async function dispatchActors(options) {
  const { cast, call, isCurrent, concurrency } = prepare(options);
  const report = {
    contract: 'ag-actor-dispatch@1', status: 'running', concurrency,
    limit: Math.min(concurrency, cast.length), invalidated: false,
    startedCount: 0, settledCount: 0, results: [], failures: [], events: [],
    settled: cast.map((actor, index) => ({
      index, actorId: actor.actorId, state: 'not-started', startOrder: null, settleOrder: null,
      callId: null, output: null, error: null, eligible: false, delivered: false
    }))
  };
  const active = new Map(), callIds = new Set();
  let next = 0, stopped = false;
  const event = (type, value = {}) => report.events.push({ seq: report.events.length + 1, type, ...value });
  function stop(kind, error, index = null) {
    report.failures.push({ kind, index, actorId: index === null ? null : cast[index].actorId, error });
    stopped = true;
    event('stop', { kind, index });
  }
  function current(phase, index = null) {
    let value;
    try {
      value = isCurrent(Object.freeze({ phase, index, actorId: index === null ? null : cast[index].actorId }));
      if (typeof value !== 'boolean') {
        // 不等待异步资格；若误传Promise，也观察其拒绝，防止脱离本批的unhandled rejection。
        if (value && typeof value.then === 'function') Promise.resolve(value).catch(() => {});
        throw reason('ACTOR_DISPATCH_CURRENCY_INVALID', 'isCurrent must synchronously return boolean');
      }
    } catch (error) {
      event('check', { phase, index, current: null });
      stop('currency-error', error, index);
      return false;
    }
    event('check', { phase, index, current: value });
    if (!value && !report.invalidated) {
      report.invalidated = true;
      stop('stale', reason('ACTOR_DISPATCH_STALE', `eligibility lost at ${phase}`), index);
    }
    return value && !report.invalidated;
  }
  function settle(index, fulfilled, value) {
    const row = report.settled[index];
    row.settleOrder = ++report.settledCount;
    if (fulfilled) {
      try {
        // API公开返回只有这三项；保原callId，不猜失败调用ID或重命名返回值。
        const output = { callId: value?.callId, text: value?.text, execution: value?.execution };
        if (typeof output.callId !== 'string' || output.callId.trim() === '' ||
            typeof output.text !== 'string' || !['model', 'program'].includes(output.execution) ||
            callIds.has(output.callId)) {
          throw reason('ACTOR_DISPATCH_CALL_INVALID', `invalid or duplicate call response for ${row.actorId}`);
        }
        callIds.add(output.callId);
        row.state = 'fulfilled'; row.callId = output.callId; row.output = output;
      } catch (error) {
        row.state = 'rejected'; row.error = error; stop('call-result', error, index);
      }
    } else {
      row.state = 'rejected'; row.error = value; stop('call', value, index);
    }
    row.eligible = current('settled', index) && row.state === 'fulfilled';
    event('settle', { index, actorId: row.actorId, state: row.state, callId: row.callId,
      settleOrder: row.settleOrder, eligible: row.eligible });
    active.delete(index);
  }
  function start(index) {
    const row = report.settled[index];
    row.startOrder = ++report.startedCount;
    event('start', { index, actorId: row.actorId, startOrder: row.startOrder });
    let pending;
    try { pending = call(row.actorId, cast[index].messages); }
    catch (error) { settle(index, false, error); return; }
    const observed = Promise.resolve(pending).then(
      value => settle(index, true, value),
      error => settle(index, false, error)
    );
    active.set(index, observed);
  }

  current('initial');
  while (true) {
    while (!stopped && next < cast.length && active.size < report.limit) {
      if (!current('before-start', next)) break;
      start(next++);
    }
    if (active.size === 0) break;
    // 所有pending都已挂成功/失败观察器；失败也先等收齐在途，不提前释放调用方生命周期。
    await Promise.race(active.values());
  }
  current('before-delivery');
  report.status = report.failures.length ? 'failed' : 'succeeded';
  if (report.status === 'succeeded') {
    report.results = report.settled.map(row => {
      row.delivered = true;
      return { index: row.index, actorId: row.actorId, ...row.output };
    });
  }
  event('finish', { status: report.status, started: report.startedCount, settled: report.settledCount });
  if (report.status === 'failed') throw new ActorDispatchError(report);
  return report;
}
