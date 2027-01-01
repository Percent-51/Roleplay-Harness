import { randomUUID } from 'node:crypto';
import { isAbsolute } from 'node:path';
import { fields, required } from './batch1-02-host-support.mjs';
import { guard, requireThat } from '../archive-transfer/bundle.mjs';
import { acquireOffline } from '../archive-transfer/transaction.mjs';
import { startLanSync, connectLanSync, readInvite, fingerprint, listLanReceipts, rollbackLanSnapshot } from '../archive-transfer/lan-sync/index.mjs';
import { address, check } from '../archive-transfer/lan-sync/wire.mjs';

const inputs = new Map([
  ['lanStart', ['confirm']], ['lanInspect', ['host', 'port', 'publicKey']],
  ['lanPair', ['inviteId', 'fingerprint', 'code', 'confirm']], ['lanStatus', []], ['lanPlan', []],
  ['lanSync', ['id', 'direction', 'strategy', 'confirm']], ['lanApprove', ['approvalId', 'confirm']],
  ['lanStop', []], ['lanReceipts', []], ['lanRollback', ['snapshotId', 'confirm']],
]);
const sameSlot = (a, b) => a.runtimeId === b.runtimeId && a.workId === b.workId && a.sessionId === b.sessionId;

// The maintenance bearer is local. No file path, archive selector, key material
// or callback is taken from either HTTP request body or the paired device.
export function bindLanMaintenance({ dataRoot, methods, lan }) {
  requireThat(methods.every(method => inputs.has(method)), 'INPUT');
  fields(lan, ['sessions', 'scratch', 'host', 'port', 'timeoutMs', 'codeTtlMs', 'sessionTtlMs']);
  const settings = structuredClone(lan);
  const { sessions, scratch } = settings;
  requireThat(typeof scratch === 'string' && isAbsolute(scratch) && Array.isArray(sessions) &&
    sessions.length > 0 && sessions.length <= 64, 'INPUT');
  for (const slot of sessions) {
    fields(slot, ['runtimeId', 'workspaceId', 'workId', 'sessionId', 'openingId', 'packageRevision', 'openings', 'cardRevision', 'pack']);
    for (const key of ['workspaceId', 'workId', 'sessionId']) required(slot[key], key);
    requireThat(['sillytavern', 'agent-tavern', 'cooperative-rp-runtime'].includes(slot.runtimeId), 'RUNTIME');
  }
  const allowed = new Set(methods);
  let lease, node, invitation, pending, planned = false, syncing = false, task, stopping, closed = false;
  function decide(accepted) {
    if (!pending) return;
    pending.resolve(accepted);
    pending = undefined;
  }
  function approve(preview, signal) {
    if (closed || stopping || signal.aborted || !allowed.has('lanApprove')) return false;
    const request = { approvalId: randomUUID(), ...preview };
    guard(JSON.stringify(request));
    const { promise, resolve } = Promise.withResolvers();
    const cancel = () => { if (pending?.request === request) decide(false); };
    pending = { request, resolve };
    signal.addEventListener('abort', cancel, { once: true });
    return promise.finally(() => signal.removeEventListener('abort', cancel));
  }
  function status() {
    const state = node?.status() ?? (invitation ? 'verifying' : 'idle');
    if (state === 'expired') decide(false);
    return { state: pending ? 'awaitingApproval' : syncing ? 'syncing' : planned && state === 'connected' ? 'planned' : state,
      pending: pending?.request ?? null };
  }
  async function receipts() {
    const all = await listLanReceipts({ dataRoot, lease });
    return all.filter(row => sessions.some(slot => sameSlot(slot, row)));
  }
  async function run(method, input) {
    lease ??= acquireOffline(dataRoot);
    const options = { ...settings, dataRoot, lease };
    switch (method) {
      case 'lanStart': {
        check(!node && !invitation, 'LAN_STATE');
        check(input.confirm === true, 'LAN_CONFIRM');
        node = await startLanSync({ ...options, approve });
        const { invite, code, expiresAt } = node;
        return { invite, fingerprint: fingerprint(invite), code, expiresAt };
      }
      case 'lanInspect': {
        check(!node, 'LAN_STATE');
        invitation = undefined;
        address(input.host, input.port);
        const invite = input.publicKey === undefined ? await readInvite(input) : input;
        const pin = fingerprint(invite);
        invitation = { invite, pin, id: randomUUID() };
        return { inviteId: invitation.id, fingerprint: pin };
      }
      case 'lanPair':
        check(!node && invitation && invitation.id === input.inviteId, 'LAN_STALE');
        check(input.confirm === true && input.fingerprint === invitation.pin, 'LAN_CONFIRM');
        node = await connectLanSync({ ...options, invite: invitation.invite, code: input.code });
        invitation = undefined;
        return status();
      case 'lanPlan': {
        check(node?.plan, 'LAN_STATE');
        planned = false;
        const rows = await node.plan();
        planned = true;
        return rows;
      }
      case 'lanSync':
        check(node?.sync && planned, 'LAN_STALE');
        planned = false;
        check(input.confirm === true, 'LAN_CONFIRM');
        syncing = true;
        try { return await node.sync(input); }
        finally { syncing = false; }
      case 'lanReceipts': return receipts();
      case 'lanRollback':
        check(!node && !invitation, 'LAN_STATE');
        requireThat(input.confirm === true, 'CONFIRM');
        requireThat(input.snapshotId && (await receipts()).some(r => r.snapshotId === input.snapshotId), 'SNAPSHOT');
        return rollbackLanSnapshot({ dataRoot, lease, snapshotId: input.snapshotId, confirm: true });
    }
  }
  function stop() {
    if (stopping) return stopping;
    decide(false);
    stopping = (async () => {
      const current = node;
      await current?.close();
      // Opening/pairing may have finished after close was requested.
      await task?.catch(() => {});
      if (node !== current) await node?.close();
      node = invitation = undefined;
      planned = false;
      return status();
    })().finally(() => { stopping = undefined; });
    return stopping;
  }
  async function invoke(body) {
    fields(body, ['method', 'input']);
    const { method, input } = body;
    requireThat(!closed && allowed.has(method), 'DENIED');
    fields(input, inputs.get(method));
    if (method === 'lanStop') return stop();
    check(!stopping, 'LAN_BUSY');
    if (method === 'lanStatus') return status();
    if (method === 'lanApprove') {
      check(node?.status() === 'paired' && pending && input.approvalId === pending.request.approvalId, 'LAN_STALE');
      check(typeof input.confirm === 'boolean', 'LAN_CONFIRM');
      decide(input.confirm);
      return { accepted: input.confirm };
    }
    check(!task, 'LAN_BUSY');
    task = run(method, input);
    try { return await task; } finally { task = undefined; }
  }
  invoke.close = async () => {
    closed = true;
    await stop();
    lease?.close();
  };
  return invoke;
}
