import * as fs from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { archiveDeadNativeOwner, probeDeadNativeOwner } from './dead-owner-recovery.candidate.mjs';

const fail = (code, message) => Object.assign(new Error(message), { code });
const cleanupErrors = new WeakMap();
export const readNativeRecoveryCleanupErrors = error => [...(cleanupErrors.get(error) ?? [])];

/** Explicit stopped-state maintenance only; no startup fallback and no new native lease. */
export async function recoverStoppedNativeLease({ instanceRoot, leaseId, ownerPid, oldSourceRoot,
  newSourceRoot, newRuntimeRoot, expectedLockText, expectedMarkerText, verifiedPreimage },
{ assertVerifiedStoppedPreimage, probe = probeDeadNativeOwner, io = fs, newEpoch = randomUUID } = {}) {
  const root = resolve(instanceRoot), control = join(root, 'control');
  const lease = JSON.parse(expectedLockText), marker = JSON.parse(expectedMarkerText);
  if (typeof assertVerifiedStoppedPreimage !== 'function' || !verifiedPreimage ||
      !Number.isSafeInteger(ownerPid) || ownerPid < 1 || !leaseId ||
      lease.leaseId !== leaseId || lease.ownerPid !== ownerPid ||
      lease.instanceRoot !== root || marker.instanceRoot !== root ||
      lease.sourceRoot !== oldSourceRoot || marker.sourceRoot !== oldSourceRoot ||
      marker.port !== lease.port || !Number.isSafeInteger(lease.port) ||
      ![oldSourceRoot, newSourceRoot, newRuntimeRoot].every(p => typeof p === 'string' && resolve(p) === p))
    throw fail('DSHT_RECOVERY_IDENTITY', 'Exact lease, marker, old/new roots and trusted verified preimage required');
  for (const p of [root, control]) {
    if (await io.realpath(p) !== p || (await io.lstat(p)).isSymbolicLink())
      throw fail('DSHT_RECOVERY_PATH', 'Exact non-reparse instance/control required');
  }
  const lock = join(control, 'native-owner.lock'), markerFile = join(control, 'managed-instance.json');
  async function exact(file, body) {
    const stat = await io.lstat(file);
    if (!stat.isFile() || stat.isSymbolicLink() || await io.readFile(file, 'utf8') !== body)
      throw fail('DSHT_RECOVERY_PREIMAGE_CHANGED', 'Lease or managed-instance complete preimage changed');
  }
  async function absent() {
    const r = await probe({ instanceRoot: root, ownerPid, port: lease.port });
    if (r?.complete !== true || r.instanceRoot !== root || r.ownerPid !== ownerPid || r.port !== lease.port ||
        !['ownerProcesses', 'rootProcesses', 'listeners'].every(k => Array.isArray(r[k])))
      throw fail('DSHT_RECOVERY_PROBE_INCOMPLETE', 'Complete current native owner/root/port probe required');
    if (r.ownerProcesses.length || r.rootProcesses.length || r.listeners.length)
      throw fail('DSHT_RECOVERY_STILL_LIVE', 'Owner PID, data-root process or original listener remains live');
  }
  await exact(lock, expectedLockText); await exact(markerFile, expectedMarkerText);
  // Before any recovery write; caller performs full source/snapshot and SQLite proof.
  if (await assertVerifiedStoppedPreimage(verifiedPreimage) !== true)
    throw fail('DSHT_RECOVERY_PREIMAGE', 'Trusted stopped-state preimage validation refused');
  await absent(); await exact(lock, expectedLockText); await exact(markerFile, expectedMarkerText);
  const epoch = newEpoch();
  if (!/^[a-zA-Z0-9-]{1,80}$/.test(epoch)) throw fail('DSHT_RECOVERY_EPOCH', 'Invalid epoch');
  const gate = join(control, 'managed-instance-recovery.lock');
  const gateBody = JSON.stringify({ epoch, ownerPid: process.pid, instanceRoot: root });
  const after = JSON.stringify({ ...marker, sourceRoot: newSourceRoot, runtimeRoot: newRuntimeRoot });
  let handle, directory, markerUpdated = false, archived = false, primary, phase = 'gate';
  async function durable(file, body) {
    const h = await io.open(file, 'wx');
    try { await h.writeFile(body); await h.sync(); } finally { await h.close(); }
  }
  async function replaceMarker(body, suffix) {
    const temp = join(directory, 'marker-' + suffix + '.pending');
    await durable(temp, body); await io.rename(temp, markerFile);
  }
  try {
    handle = await io.open(gate, 'wx'); await handle.writeFile(gateBody); await handle.sync();
    await absent(); await exact(lock, expectedLockText); await exact(markerFile, expectedMarkerText);
    const parent = join(control, 'native-version-recovery'); await io.mkdir(parent, { recursive: true });
    if (await io.realpath(parent) !== parent || (await io.lstat(parent)).isSymbolicLink())
      throw fail('DSHT_RECOVERY_PATH', 'Archive parent changed');
    directory = join(parent, epoch); await io.mkdir(directory);
    await durable(join(directory, 'lease.before.json'), expectedLockText);
    await durable(join(directory, 'marker.before.json'), expectedMarkerText);
    await durable(join(directory, 'marker.after.json'), after);
    await durable(join(directory, 'PREIMAGE.json'), JSON.stringify(verifiedPreimage, null, 2));
    phase = 'marker'; await exact(lock, expectedLockText); await exact(markerFile, expectedMarkerText);
    await replaceMarker(after, 'upgrade'); markerUpdated = true;
    await exact(markerFile, after);
    phase = 'lease-archive';
    const retirement = await archiveDeadNativeOwner({ instanceRoot: root, expectedLockText,
      authorization: { operation: 'archive-dead-native-owner', instanceRoot: root, leaseId, ownerPid, port: lease.port } },
    { probe, io });
    archived = true;
    await exact(markerFile, after);
    const receipt = { contract: 'dsh-stopped-native-version-recovery/v1', epoch, instanceRoot: root,
      oldLease: lease, oldMarker: marker, newMarker: JSON.parse(after), verifiedPreimage,
      retirement, markerUpdated: true, leaseArchived: true, normalOldShutdownProven: false,
      instanceStarted: false, directory };
    phase = 'receipt'; await durable(join(directory, 'RECEIPT.json'), JSON.stringify(receipt, null, 2));
    return receipt;
  } catch (error) {
    primary = error;
    if (markerUpdated && !archived) {
      try { await exact(lock, expectedLockText); await exact(markerFile, after); await replaceMarker(expectedMarkerText, 'rollback'); }
      catch (rollback) { cleanupErrors.set(error, [rollback]); }
    }
    if (directory) {
      try { await durable(join(directory, 'FAILURE.json'), JSON.stringify({ phase, markerUpdated, archived,
        error: { name: error?.name, code: error?.code, message: error?.message } }, null, 2)); }
      catch (secondary) { cleanupErrors.set(error, [...(cleanupErrors.get(error) ?? []), secondary]); }
    }
    throw error;
  } finally {
    if (handle) {
      try { await handle.close(); if (await io.readFile(gate, 'utf8') !== gateBody) throw fail('DSHT_RECOVERY_GATE_CHANGED', 'Own gate changed'); await io.unlink(gate); }
      catch (error) { if (primary) cleanupErrors.set(primary, [...(cleanupErrors.get(primary) ?? []), error]); else throw error; }
    }
  }
}
