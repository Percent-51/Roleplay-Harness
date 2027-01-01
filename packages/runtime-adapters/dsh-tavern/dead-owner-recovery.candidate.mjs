import * as fs from 'node:fs/promises';
import { constants } from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const run = promisify(execFile);
function refusal(code, message) { return Object.assign(new Error(message), { code }); }

export async function probeDeadNativeOwner({ instanceRoot, ownerPid, port }) {
  if (process.platform !== 'win32') throw refusal('DSHT_RECOVERY_PLATFORM', 'This probe requires Windows');
  const script = fileURLToPath(new URL('./dead-owner-probe.candidate.ps1', import.meta.url));
  const { stdout } = await run('pwsh.exe', ['-NoProfile', '-NonInteractive', '-File', script,
    '-InstanceRoot', instanceRoot, '-OwnerProcessId', String(ownerPid), '-Port', String(port)],
  { windowsHide: true, timeout: 15000, maxBuffer: 1024 * 1024 });
  return JSON.parse(stdout);
}

/** Archive exactly one dead lease. Never starts an instance, claims a new lease,
 * deletes old evidence, or overwrites a lease acquired after the move. */
export async function archiveDeadNativeOwner({ instanceRoot, expectedLockText, authorization },
  { probe = probeDeadNativeOwner, io = fs, newEpoch = randomUUID } = {}) {
  const requestedRoot = resolve(instanceRoot);
  const expected = JSON.parse(expectedLockText);
  if (!authorization || authorization.operation !== 'archive-dead-native-owner' ||
      authorization.instanceRoot !== requestedRoot || expected.instanceRoot !== requestedRoot ||
      authorization.leaseId !== expected.leaseId || authorization.ownerPid !== expected.ownerPid ||
      authorization.port !== expected.port || !Number.isSafeInteger(expected.ownerPid) || expected.ownerPid < 1 ||
      !Number.isSafeInteger(expected.port) || expected.port < 1024 || expected.port > 65535 ||
      typeof expected.leaseId !== 'string' || !expected.leaseId || !expected.sourceRoot)
    throw refusal('DSHT_RECOVERY_AUTHORIZATION', 'Exact root and old lease authorization is required');
  const root = await io.realpath(requestedRoot), control = join(root, 'control');
  if (root !== requestedRoot || await io.realpath(control) !== control ||
      (await io.lstat(root)).isSymbolicLink() || (await io.lstat(control)).isSymbolicLink())
    throw refusal('DSHT_RECOVERY_PATH', 'Recovery root/control must be the exact non-reparse directory');
  const lock = join(control, 'native-owner.lock'), gate = join(control, 'native-owner-recovery.lock');
  const epoch = newEpoch();
  if (!/^[a-zA-Z0-9-]{1,80}$/.test(epoch)) throw refusal('DSHT_RECOVERY_EPOCH', 'Invalid recovery epoch');
  const gateText = JSON.stringify({ epoch, ownerPid: process.pid, instanceRoot: root });
  let gateHandle, directory, archived = false, phase = 'acquire-gate', primary;
  async function exactLease() {
    const stat = await io.lstat(lock);
    if (!stat.isFile() || stat.isSymbolicLink() || await io.readFile(lock, 'utf8') !== expectedLockText)
      throw refusal('DSHT_RECOVERY_LEASE_CHANGED', 'Original lease no longer matches the complete preimage');
  }
  async function absent() {
    const evidence = await probe({ instanceRoot: root, ownerPid: expected.ownerPid, port: expected.port });
    if (evidence?.complete !== true || evidence.instanceRoot !== root || evidence.ownerPid !== expected.ownerPid ||
        evidence.port !== expected.port || !Array.isArray(evidence.ownerProcesses) ||
        !Array.isArray(evidence.rootProcesses) || !Array.isArray(evidence.listeners))
      throw refusal('DSHT_RECOVERY_PROBE_INCOMPLETE', 'Process/root/port evidence is incomplete');
    if (evidence.ownerProcesses.length || evidence.rootProcesses.length || evidence.listeners.length)
      throw refusal('DSHT_RECOVERY_STILL_LIVE', 'Old PID, original root, or original port is still occupied');
    return evidence;
  }
  try {
    gateHandle = await io.open(gate, 'wx');
    await gateHandle.writeFile(gateText);
    phase = 'first-preflight'; await exactLease(); const first = await absent();
    const parent = join(control, 'native-recovery');
    await io.mkdir(parent, { recursive: true });
    if (await io.realpath(parent) !== parent || (await io.lstat(parent)).isSymbolicLink())
      throw refusal('DSHT_RECOVERY_PATH', 'Archive parent must remain within this exact control directory');
    directory = join(parent, epoch);
    await io.mkdir(directory); // Exclusive epoch directory, no prior archive overwritten.
    await io.writeFile(join(directory, 'lease.before.json'), expectedLockText, { flag: 'wx' });
    await io.writeFile(join(directory, 'preflight-first.json'), JSON.stringify(first, null, 2), { flag: 'wx' });
    phase = 'second-preflight'; await exactLease(); const second = await absent(); await exactLease();
    await io.writeFile(join(directory, 'preflight-second.json'), JSON.stringify(second, null, 2), { flag: 'wx' });
    phase = 'archive';
    const archive = join(directory, 'lease.archived.json');
    await io.rename(lock, archive); archived = true;
    if (await io.readFile(archive, 'utf8') !== expectedLockText) {
      // A non-cooperating external writer changed the lease during the move.
      // Preserve it and restore only if the old path is still unclaimed.
      try { await io.copyFile(archive, lock, constants.COPYFILE_EXCL); }
      catch (error) { throw Object.assign(refusal('DSHT_RECOVERY_ARCHIVE_CONFLICT', 'Moved lease changed; original path was not overwritten'), { restoreError: error }); }
      throw refusal('DSHT_RECOVERY_ARCHIVE_CHANGED', 'Moved lease changed; exclusively restored, archive preserved');
    }
    phase = 'receipt';
    const receipt = { epoch, state: 'archived-awaiting-new-epoch-start', instanceRoot: root,
      oldLease: expected, archive, preimage: join(directory, 'lease.before.json'),
      normalOldShutdownProven: false, newLeaseClaimed: false, instanceStarted: false };
    await io.writeFile(join(directory, 'RECEIPT.json'), JSON.stringify(receipt, null, 2), { flag: 'wx' });
    return receipt;
  } catch (error) {
    primary = error;
    error.recovery = { phase, directory, archived, oldShutdownProven: false, instanceStarted: false };
    throw error;
  } finally {
    if (gateHandle) {
      try {
        await gateHandle.close();
        if (await io.readFile(gate, 'utf8') !== gateText)
          throw refusal('DSHT_RECOVERY_GATE_CHANGED', 'Recovery gate changed; leave it untouched');
        await io.unlink(gate); // Only this operation's own gate, never the native lease.
      } catch (error) {
        if (primary) primary.recoveryGateError = error;
        else throw error;
      }
    }
  }
}
