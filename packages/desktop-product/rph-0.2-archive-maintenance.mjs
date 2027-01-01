import { bindLanMaintenance } from './lan-maintenance.mjs';
import { statSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { isAbsolute } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import * as archive from '../archive-transfer/index.mjs';
import { desktopPublication } from '../archive-transfer/maintenance-receipt.mjs';
import { fileHash, guard, requireThat } from '../archive-transfer/bundle.mjs';
import { fields } from './batch1-02-host-support.mjs';

const inputs = new Map([
  ['exportSession', []], ['preflightSession', []], ['importSession', ['preflightId', 'confirm', 'strategy']],
  ['backupLibrary', []], ['restoreLibrary', ['confirm']], ['rollbackSnapshot', ['snapshotId', 'confirm']],
  ['clearStageObjects', ['confirm']],
  ['prepareSafeMode', ['force', 'pluginFailure']], ['clearSafeMode', ['confirm']],
]);

// The native picker binds the source, destination and work. HTTP has no path or adapter arguments.
export function bindArchiveMaintenance02({ dataRoot, file, session, methods, lan, workspaceId, onPublication,
  desktopReceipt, quarantineDamagedCredentials }) {
  requireThat(typeof dataRoot === 'string' && isAbsolute(dataRoot) && Array.isArray(methods) && methods.length, 'INPUT');
  if (lan !== undefined) return bindLanMaintenance({ dataRoot, methods, lan });
  requireThat(methods.every(m => inputs.has(m)), 'INPUT');
  const enabled = new Set(methods);
  if (methods.some(m => m.endsWith('Session') || m.endsWith('Library'))) requireThat(typeof file === 'string' && isAbsolute(file), 'PATH');
  if (methods.some(m => m.endsWith('Session'))) {
    fields(session, ['runtimeId', 'workspaceId', 'workId', 'sessionId', 'openingId', 'packageRevision', 'openings', 'cardRevision', 'pack']);
    requireThat(['sillytavern', 'agent-tavern', 'cooperative-rp-runtime'].includes(session.runtimeId), 'RUNTIME');
  }
  if (enabled.has('clearStageObjects')) requireThat(session?.runtimeId === 'sillytavern', 'WORK');
  const target = { ...structuredClone(session), dataRoot, file };
  let plan, busy = false;
  return async body => {
    fields(body, ['method', 'input']);
    const { method, input } = body;
    requireThat(enabled.has(method), 'DENIED');
    fields(input, inputs.get(method));
    requireThat(!busy, 'BUSY');
    busy = true;
    try {
      if (inputs.get(method).includes('confirm')) requireThat(input.confirm === true, 'CONFIRM');
      if (method === 'preflightSession') {
        plan = undefined;
        const report = await archive.preflightSession(target);
        guard(JSON.stringify(report));
        plan = { id: randomUUID(), expires: Date.now() + 300000, report, digest: fileHash(file) };
        return { ...report, preflightId: plan.id };
      }
      if (method === 'importSession') {
        const prior = plan;
        plan = undefined;
        requireThat(prior && prior.id === input.preflightId && prior.expires > Date.now(), 'STALE');
        const report = await archive.preflightSession(target);
        requireThat(isDeepStrictEqual(report, prior.report) && fileHash(file) === prior.digest, 'STALE');
        requireThat(report.conflict ? report.choices.includes(input.strategy) : input.strategy === undefined, 'CONFLICT');
        return await archive.importSession({ ...target, strategy: input.strategy,
          onPublication: desktopReceipt ? desktopPublication(dataRoot, method) : onPublication });
      }
      plan = undefined;
      if (method === 'clearStageObjects') {
        const { runtimeId, workId, workspaceId } = target;
        return await archive.clearStageObjects({ dataRoot, runtimeId, workId, workspaceId, confirm: true });
      }
      if (method === 'prepareSafeMode') {
        requireThat(Object.values(input).every(value => typeof value === 'boolean'), 'INPUT');
        const { safeMode, reasons, quarantined } = await archive.prepareSafeMode({ dataRoot, ...input, workspaceId,
          quarantineDamagedCredentials });
        return { safeMode, reasons, quarantinedCount: quarantined.length };
      }
      if (method === 'exportSession' || method === 'backupLibrary') {
        const { kind, files } = await archive[method](method === 'exportSession' ? target : { dataRoot, file, workspaceId });
        return { kind, files: files.length, bytes: statSync(file).size };
      }
      const publishing = method === 'restoreLibrary' || method === 'rollbackSnapshot';
      return await archive[method]({ dataRoot, file, workspaceId, ...input,
        onPublication: desktopReceipt && publishing ? desktopPublication(dataRoot, method, input.snapshotId) : onPublication });
    } finally { busy = false; }
  };
}
