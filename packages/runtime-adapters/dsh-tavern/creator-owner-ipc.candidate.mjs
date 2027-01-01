import { randomUUID } from 'node:crypto';

const channel = 'dsh-creator-owner@1';
const recoveryChannel = 'dsh-creator-owner-recovery@1';
const allowed = new Set(['current-author-pending', 'stop-current-author', 'read-current-author', 'cancel-author', 'read-author-cancel', 'source', 'describe', 'apply', 'download', 'preview', 'author', 'revoke', 'status',
  'open-confirmed-guided', 'read-confirmed-guided', 'resume-unconfirmed-dialogue', 'read-failed-draft', 'read-applied-copy']);
const observational = new Set(['current-author-pending', 'stop-current-author', 'read-current-author', 'cancel-author', 'read-author-cancel', 'revoke', 'status', 'read-confirmed-guided']);
const error = (code, text) => Object.assign(new Error(text), { code });

/** Private parent-only recovery data. Preserve native wrapping causes and the
 * known allocated work identity; do not serialize arbitrary error properties. */
export function creatorOwnerErrorWire(cause) {
  return { code: cause?.code || 'DSHT_CREATOR_OWNER', message: cause?.message || '原生作者失败',
    ...(Object.hasOwn(cause ?? {}, 'candidateWorkId') ? { candidateWorkId: cause.candidateWorkId } : {}),
    ...(cause instanceof AggregateError ? { errors: cause.errors.map(creatorOwnerErrorWire) } : {}),
    ...(cause?.coldLeaseReleased === true ? { coldLeaseReleased: true } : {}),
    ...(cause?.authorFailure ? { authorFailure: cause.authorFailure } : {}),
    ...(cause?.authorColdFailure ? { authorColdFailure: cause.authorColdFailure } : {}),
    ...(cause?.authorResume ? { authorResume: cause.authorResume } : {}),
    ...(cause?.cause ? { cause: creatorOwnerErrorWire(cause.cause) } : {}) };
}
export function receivedCreatorOwnerError(wire) {
  const code = wire?.code || 'DSHT_CREATOR_OWNER', message = wire?.message || '原生作者失败';
  const result = Array.isArray(wire?.errors)
    ? Object.assign(new AggregateError(wire.errors.map(receivedCreatorOwnerError), message), { code })
    : error(code, message);
  if (Object.hasOwn(wire ?? {}, 'candidateWorkId')) result.candidateWorkId = wire.candidateWorkId;
  if (wire?.cause) result.cause = receivedCreatorOwnerError(wire.cause);
  if (wire?.coldLeaseReleased === true) result.coldLeaseReleased = true;
  if (wire?.authorFailure) result.authorFailure = wire.authorFailure;
  if (wire?.authorColdFailure) result.authorColdFailure = wire.authorColdFailure;
  if (wire?.authorResume) result.authorResume = wire.authorResume;
  return result;
}

/** Same-process terminal ledger. A recovery never invokes the domain again;
 * terminal is published only after dispatch has left its native reservations. */
export function connectCreatorOwnerIPCReceiver({ endpoint, dispatch, logger, dispatchNative }) {
  const records = new Map();
  let valid = true;
  const send = message => new Promise((resolve, reject) => {
    if (!endpoint.connected) return reject(error('DSHT_CREATOR_OWNER_DISCONNECTED', 'Parent IPC disconnected'));
    endpoint.send(message, cause => cause ? reject(cause) : resolve());
  });
  const receive = message => {
    if (!valid || typeof message?.id !== 'string') return;
    const id = message.id;
    if (message.channel === recoveryChannel) {
      const record = records.get(id);
      if (message.acknowledged === true) {
        if (record) { record.acknowledged = true; record.terminal = undefined; }
        return;
      }
      void send({ channel: recoveryChannel, id, state: !record || record.acknowledged ? 'unknown' : record.terminal ? 'terminal' : 'running',
        ...(record ? { operation: record.operation } : {}),
        ...(record?.terminal ? { terminal: record.terminal } : {}) }).catch(() => {});
      return;
    }
    if (message.channel !== channel || records.has(id)) return;
    const record = { operation: message.input?.operation };
    records.set(id, record);
    let answered = false, delivered;
    const deliver = value => {
      if (answered) return Promise.reject(new Error('Owner response already sent'));
      answered = true;
      delivered = { channel, id, ok: true, value };
      return send(delivered);
    };
    void (async () => {
      try {
        if (typeof dispatchNative === 'function') {
          await dispatchNative(message.input, message.nativeUser, dispatch, deliver);
        } else {
          await dispatch(message.input, deliver);
        }
        if (!record.acknowledged) record.terminal = delivered;
      } catch (cause) {
        const terminal = { channel, id, ok: false, error: creatorOwnerErrorWire(cause) };
        if (!record.acknowledged) record.terminal = terminal;
        if (!answered) {
          answered = true;
          await send(terminal).catch(() => {});
        } else logger?.warn('原生作者结果交付后发生错误：%s', cause.message);
      }
    })();
  };
  endpoint.on('message', receive);
  return () => { valid = false; endpoint.off('message', receive); records.clear(); };
}

/** Only the managed parent receives this ChildProcess capability. A timeout
 * does not erase an in-flight native operation or permit another dispatch. */
export function createCreatorOwnerIPC(child, { timeoutMs = 30000, authorWire, observeDescription, ownerIdentity } = {}) {
  const pending = new Map();
  let ready, closed = false;
  const terminalResult = (id, entry, message) => ({ requestId: id, operation: entry.operation,
    ok: message.ok === true, ...(message.ok ? { value: message.value } : { error: message.error }) });
  const settle = (id, entry, message) => {
    // Private request-local sink preserves late results after UNKNOWN. It must
    // return synchronously without throwing; old callers do not install one.
    if (entry.unconfirmed && entry.onUnconfirmedSettlement) entry.onUnconfirmedSettlement(terminalResult(id, entry, message));
    pending.delete(id); clearTimeout(entry.timer);
    if (message.ok) {
      const resolvedValue = typeof observeDescription === 'function'
        ? observeDescription(entry.input, message.value)
        : message.value;
      entry.resolve(resolvedValue);
    } else entry.reject(receivedCreatorOwnerError(message.error));
    if (entry.recovery) {
      clearTimeout(entry.recovery.timer);
      entry.recovery.resolve(terminalResult(id, entry, message));
      entry.recovery = undefined;
    }
    // A received terminal is enough to release cached raw/download payloads.
    // Keep the child ID tombstone so an ordinary duplicate never re-executes.
    if (ready?.recoverPending === true && child.connected) {
      try { child.send({ channel: recoveryChannel, id, acknowledged: true }, () => {}); } catch {}
    }
  };
  const failPending = cause => {
    closed = true;
    for (const entry of pending.values()) {
      clearTimeout(entry.timer); entry.reject(cause);
      if (entry.recovery) { clearTimeout(entry.recovery.timer); entry.recovery.reject(cause); }
    }
    pending.clear();
  };
  const receive = message => {
    if (message?.channel === 'dsh-creator-owner-ready@1') { ready = message.capabilities; return; }
    if (message?.channel === recoveryChannel) {
      const entry = pending.get(message.id), recovery = entry?.recovery;
      if (!recovery) return;
      if (message.state === 'terminal' && message.operation === entry.operation &&
          message.terminal?.channel === channel && message.terminal.id === message.id &&
          typeof message.terminal.ok === 'boolean') {
        settle(message.id, entry, message.terminal);
      } else {
        clearTimeout(recovery.timer); entry.recovery = undefined;
        recovery.reject(error(message.state === 'running' ? 'DSHT_CREATOR_OWNER_RECOVERY_RUNNING' :
          message.state === 'unknown' ? 'DSHT_CREATOR_OWNER_RECOVERY_UNKNOWN' : 'DSHT_CREATOR_OWNER_RECOVERY_SCOPE',
        '原请求尚无可用同代终态；保留派发，不重试'));
      }
      return;
    }
    if (message?.channel !== channel) return;
    const entry = pending.get(message.id);
    if (!entry) return;
    settle(message.id, entry, message);
  };
  child.on('message', receive);
  child.once('exit', () => failPending(error('DSHT_CREATOR_OWNER_EXIT', '原生owner已退出；核原盘，不重新派发')));
  child.once('disconnect', () => failPending(error('DSHT_CREATOR_OWNER_DISCONNECTED', '原生owner通道已断开；核原盘，不重新派发')));
  return Object.freeze({
    async waitReady() {
      const until = Date.now() + timeoutMs;
      while (!ready && !closed && Date.now() < until) await new Promise(resolve => setTimeout(resolve, 20));
      if (!ready) throw error('DSHT_CREATOR_OWNER_NOT_READY', '原生owner制作域尚未完成注册');
      return structuredClone(ready);
    },
    request(input, { onUnconfirmedSettlement } = {}) {
      if (!allowed.has(input?.operation)) throw error('DSHT_CREATOR_OWNER_METHOD', '不允许该父端作者指令');
      if (closed || !child.connected) throw error('DSHT_CREATOR_OWNER_DISCONNECTED', '原生owner通道不可用');
      if (!ready) throw error('DSHT_CREATOR_OWNER_NOT_READY', '原生owner制作域尚未完成注册');
      if (!observational.has(input.operation) && [...pending.values()].some(entry => !observational.has(entry.operation))) {
        throw error('DSHT_CREATOR_OWNER_PENDING', '上一原生指令仍在途；只可撤权或查询，不重新派发');
      }
      const id = randomUUID();
      const nativeUser = typeof authorWire === 'function' ? authorWire(input, id, ownerIdentity) : undefined;
      return new Promise((resolve, reject) => {
        const entry = { resolve, reject, input, operation: input.operation, onUnconfirmedSettlement };
        entry.timer = setTimeout(() => {
          entry.unconfirmed = true;
          reject(error('DSHT_CREATOR_OWNER_UNKNOWN', '未收到原生终态；保留派发，不重试'));
        }, timeoutMs);
        pending.set(id, entry);
        const payload = nativeUser !== undefined ? { channel, id, input, nativeUser } : { channel, id, input };
        child.send(payload, cause => {
          if (!cause) return;
          // send() may fail after native accepted bytes. Keep the pending entry
          // until actual reply/exit/disconnect establishes the channel terminal.
          entry.unconfirmed = true;
          reject(error('DSHT_CREATOR_OWNER_UNKNOWN', `父子IPC派发未确认：${cause.message}`));
        });
      });
    },
    recoverPending() {
      if (closed || !child.connected) throw error('DSHT_CREATOR_OWNER_DISCONNECTED', '原生owner通道不可用');
      if (ready?.recoverPending !== true) throw error('DSHT_CREATOR_OWNER_RECOVERY_UNAVAILABLE', '原生owner未接同代终态恢复');
      const candidates = [...pending].filter(([, entry]) => entry.unconfirmed);
      const row = candidates.find(([, entry]) => !observational.has(entry.operation)) ?? candidates[0];
      if (!row) throw error('DSHT_CREATOR_OWNER_RECOVERY_NOT_NEEDED', '没有未确认的原派发，不发恢复查询');
      const [id, entry] = row;
      if (entry.recovery) return entry.recovery.promise;
      let resolve, reject;
      const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
      const recovery = entry.recovery = { promise, resolve, reject };
      const unknown = cause => {
        if (entry.recovery !== recovery) return;
        clearTimeout(recovery.timer); entry.recovery = undefined;
        reject(error('DSHT_CREATOR_OWNER_RECOVERY_UNKNOWN', cause));
      };
      recovery.timer = setTimeout(() => unknown('未收到同代恢复终态；保留原派发'), timeoutMs);
      try {
        child.send({ channel: recoveryChannel, id }, cause => {
          if (cause) unknown(`终态查询未确认：${cause.message}`);
        });
      } catch (cause) { unknown(`终态查询未确认：${cause.message}`); }
      return promise;
    },
    get pendingCount() { return pending.size; },
    get capabilities() { return ready ? structuredClone(ready) : null; },
  });
}
