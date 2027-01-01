import { registerHooks } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const prefix = 'tavern-plugin/packages/dsh-tavern-stage/lib/domain/';
export const DIRECTOR_TASK_SOURCE_FILES = Object.freeze(['stage-director.js', 'stage-asset-pack-director.js', 'stage-streaming-pack.js'].map(name => prefix + name));
const helper = new URL('./native-director-task.candidate.mjs', import.meta.url).href;
const fail = () => Object.assign(new Error('原导演任务冷接头与准确前像不符'), { code: 'DSHT_NATIVE_DIRECTOR_TASK_SOURCE' });
function once(source, before, after) {
  if (source.split(before).length !== 2) throw fail();
  return source.replace(before, after);
}
export function transformNativeDirectorTaskSource(file, source) {
  if (!DIRECTOR_TASK_SOURCE_FILES.includes(file) || source.includes('nativeDirectorTaskDenied')) throw fail();
  const imported = `import { attachNativeDirectorJob, attachNativeDirectorPreparation, nativeDirectorTaskDenied } from ${JSON.stringify(helper)}\n`;
  if (file.endsWith('/stage-director.js')) {
    source = once(source, '            return deps.runAgent({...request,sessionId:chat.sessionId,turn})', `            const nativePack = job.pack
            return deps.runAgent(attachNativeDirectorJob({...request,sessionId:chat.sessionId,turn}, fresh => {
              if (disposed || job.stopped || streams.get(id) !== job || job.pack !== nativePack || !current() ||
                (fresh && (fresh.id !== chat.id || fresh.sessionId !== chat.sessionId || fresh.cardPath !== chat.cardPath ||
                fresh.timeline?.branchId !== job.branchId))) throw nativeDirectorTaskDenied()
              const body = fresh?.timeline.operations?.[operation.id]
              if (fresh && (!body || body.turn !== turn || !['running','foreground-completed','completed'].includes(body.status))) throw nativeDirectorTaskDenied()
            }))`);
    source = once(source, '          runAgent:request => deps.runAgent({...request, sessionId:chat.sessionId,turn}),', `          runAgent:request => deps.runAgent(attachNativeDirectorJob({...request, sessionId:chat.sessionId,turn}, fresh => {
            job.controller.signal.throwIfAborted()
            if (disposed || job.stopped || jobs.get(id) !== job || !job.fence || !getCurrentBinding() ||
              (fresh && (fresh.id !== basis.id || fresh.sessionId !== basis.sessionId || fresh.cardPath !== basis.cardPath ||
              proseFence(fresh,turn) !== job.fence))) throw nativeDirectorTaskDenied()
          })),`);
    return imported + source;
  }
  const compareImport = "import { assertAssetPackTaskCurrent as nativeAssertAssetPackTaskCurrent } from './stage-asset-pack-catalogue.js'\n";
  if (file.endsWith('/stage-asset-pack-director.js')) {
    source = once(source, '    try { await runAgent({ ...transaction.request,', `    const nativePreparedRunAgent = request => runAgent(attachNativeDirectorPreparation(request, () => {
      signal.throwIfAborted()
      nativeAssertAssetPackTaskCurrent(prepared.binding, getCurrentBinding())
    }))
    try { await nativePreparedRunAgent({ ...transaction.request,`);
  } else {
    source = once(source, "      try { if (!imageFailure) await runAgent({...wire,", `      const nativePreparedRunAgent = request => runAgent(attachNativeDirectorPreparation(request, fresh => {
        signal.throwIfAborted()
        nativeAssertAssetPackTaskCurrent(prepared.binding, current() && kernel.snapshot().epoch === epoch ? binding : null)
        if ((fresh && (fresh.sessionId !== identity.sessionId || fresh.timeline?.branchId !== identity.branchId ||
          fresh.timeline?.operations?.[identity.bodyOperationId]?.turn !== identity.nativeTurn)) ||
          (thread && conversation?.token !== thread)) throw nativeDirectorTaskDenied()
      }))
      try { if (!imageFailure) await nativePreparedRunAgent({...wire,`);
  }
  return imported + compareImport + source;
}

/** Install before the first original stage-domain import. Does not replace the
 * existing native module/settlement hooks or mutate upstream files. */
export function installNativeDirectorTaskSource(sourceRoot, observed = () => {}) {
  const targets = new Map(DIRECTOR_TASK_SOURCE_FILES.map(file => [pathToFileURL(resolve(sourceRoot, file)).href, file]));
  return registerHooks({ load(url, context, nextLoad) {
    const result = nextLoad(url, context), file = targets.get(url);
    if (!file) return result;
    if (result.format !== 'module' || result.source == null) throw fail();
    const text = Buffer.isBuffer(result.source) ? result.source.toString('utf8') : String(result.source);
    const source = transformNativeDirectorTaskSource(file, text);
    observed({ file });
    return { ...result, source };
  } });
}
