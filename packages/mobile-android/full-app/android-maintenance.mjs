// Private pipe between the Android Activity and its own Node process. No renderer API.
import { join, isAbsolute } from 'node:path';
import { createInterface } from 'node:readline';
import { lstatSync, readFileSync, writeFileSync } from 'node:fs';
import { quarantineDamagedCredentials } from './local-credential-store.mjs';
import { androidPublication } from '../../archive-transfer/maintenance-receipt.mjs';
import { bindArchiveMaintenance02 } from '../../desktop-product/rph-0.2-archive-maintenance.mjs';
import { requireThat, sessionImportTarget } from '../../archive-transfer/bundle.mjs';

function directory(root, id) {
  requireThat(isAbsolute(root) && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id), 'PATH');
  const dir = join(root, 'transfer-' + id);
  requireThat(lstatSync(dir).isDirectory(), 'PATH');
  return dir;
}

// Only a successful shutdown can release the current instance's binding.
export async function releaseArchive(root, id, active) {
  const dir = directory(root, id);
  let target;
  try { target = active.maintenanceTarget(); }
  catch { /* With no trustworthy binding only whole-library commands are allowed. */ }
  await active.close();
  const session = ['sillytavern', 'agent-tavern'].includes(target?.runtimeId) ? target : null;
  writeFileSync(join(dir, 'closed.json'), JSON.stringify({ session }), { flag: 'wx', mode: 0o600 });
}

const allowed = new Set(['backupLibrary', 'restoreLibrary', 'exportSession', 'importSession',
  'rollbackSnapshot', 'prepareSafeMode', 'clearSafeMode']);

async function run([root, id, method, mode, snapshotId, ...rest], decide) {
  requireThat(allowed.has(method) && (mode === 'closed' || mode === 'recovery') && !rest.length, 'DENIED');
  requireThat(method === 'rollbackSnapshot' ? /^[a-f0-9-]{36}$/.test(snapshotId) : snapshotId === undefined, 'INPUT');
  const dir = directory(root, id), dataRoot = join(root, 'RoleplayHarness02');
  const file = join(dir, 'archive.rphx');
  const single = method.endsWith('Session'), importing = method === 'importSession';
  let session;
  if (mode === 'closed') {
    const handoff = join(dir, 'closed.json');
    requireThat(lstatSync(handoff).isFile(), 'DENIED');
    if (single) session = JSON.parse(readFileSync(handoff, 'utf8')).session;
  }
  if (single) requireThat(session && ['sillytavern', 'agent-tavern'].includes(session.runtimeId), 'WORK');
  if (importing) session = sessionImportTarget(dataRoot, file, session);
  const invoke = bindArchiveMaintenance02({ dataRoot, workspaceId: 'desktop02', file, session,
    quarantineDamagedCredentials,
    onPublication: androidPublication(root, dir, id, method, snapshotId),
    methods: importing ? ['preflightSession', method] : [method] });
  if (importing) {
    const { preflightId, branches, conflict, choices, stageCoverage, stageDatabases, stImportCopy } = await invoke({ method: 'preflightSession', input: {} });
    const answer = await decide({ workId: session.workId, sessionId: session.sessionId,
      branches: branches.length, conflict, choices, ...(stageCoverage && { stageCoverage, stageDatabases }),
      ...(stImportCopy && { stImportCopy }) });
    requireThat(conflict ? choices.includes(answer) : answer === 'accept', 'CANCELLED');
    return invoke({ method, input: { preflightId, confirm: true, ...(conflict && { strategy: answer }) } });
  }
  const input = method === 'prepareSafeMode' ? { force: true } :
    ['backupLibrary', 'exportSession'].includes(method) ? {} : { confirm: true, ...(snapshotId && { snapshotId }) };
  return invoke({ method, input });
}

export async function androidMaintenance(args) {
  const send = data => process.stdout.write(JSON.stringify(data) + '\n');
  try {
    const result = await run(args, async plan => {
      const input = createInterface({ input: process.stdin });
      try {
        send({ plan });
        for await (const answer of input) return answer;
      } finally { input.close(); process.stdin.pause(); }
    });
    // No paths or work contents on stdout, even for a successful repair.
    const { bytes, files, snapshotId, retainedUnreadableSt } = result;
    send({ ok: true, bytes, files, snapshotId, retainedUnreadableSt });
  } catch (error) {
    send({ ok: false, code: /^TRANSFER_[A-Z_]{1,40}$/.test(error?.code) ? error.code : 'TRANSFER_FAILED' });
    process.exitCode = 1;
  }
}
