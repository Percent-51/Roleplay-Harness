import { createPortableStWork, exportPortableBackup } from '../../compatibility/charx-and-portable-backup.mjs';
import { readStFixedRuntimeDependency } from './fixed-runtime-dependency.mjs';
const fail = (code, message) => Object.assign(new Error(message), { code, retryable: false });

export async function exportStSavedWork({ native, input, workspaceId, fixedExecutionSource, distributionRoot }) {
  const scope = { workspaceId, runtimeId: 'sillytavern', workId: input.workId, sessionId: input.sessionId, branchId: input.sessionId };
  if (!workspaceId || !input.scope || Object.keys(scope).some(key => input.scope[key] !== scope[key]))
    throw fail('ST_PLAY_IDENTITY', 'Export does not match the original host-issued native save scope');
  const saved = await native.readSavedWork(input);
  if (saved.dependencies.length) throw fail('ST_PLAY_EXPORT_DEPENDENCY', 'Complete native save has uncollected references: ' +
    saved.dependencies.map(row => row.path ?? row.url ?? row.scriptId ?? row.code).join(', '));
  const runtimeDependency = await readStFixedRuntimeDependency({ fixedExecutionSource, distributionRoot });
  const work = createPortableStWork({ nativeWork: saved, workspaceId, runtimeDependency });
  const portable = exportPortableBackup({ scope: 'work', works: [work] });
  return { format: 'unified-play-archive@1', work: { runtimeId: 'sillytavern', workId: input.workId, card: saved.card.json },
    sessions: work.sessions.map(session => ({ scope: session.scope, save: session.nativeSave })),
    checkpointIncluded: true, runtimeDependency,
    download: { filename: input.workId.replace(/\.png$/i, '') + '-save.zip', mimeType: 'application/zip', encoding: 'base64',
      base64: portable.bytes.toString('base64'), manifest: portable.manifest } };
}
