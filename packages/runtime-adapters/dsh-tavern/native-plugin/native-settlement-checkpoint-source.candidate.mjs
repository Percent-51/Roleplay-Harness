import { registerHooks } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const SETTLEMENT_CHECKPOINT_SOURCE_FILES = Object.freeze([
  'tavern-plugin/lib/domain/background-task-coordinator.js',
  'tavern-plugin/lib/domain/story-timeline.js',
]);
export const SETTLEMENT_CHECKPOINT_EDITS = Object.freeze({
  [SETTLEMENT_CHECKPOINT_SOURCE_FILES[0]]: Object.freeze([
    Object.freeze([
      '        const boundary = Number(trace && (trace.traceBoundary ?? trace.boundary))',
      '        const reportedBoundary = trace && (trace.traceBoundary ?? trace.boundary)\n        const boundary = reportedBoundary == null ? null : Number(reportedBoundary)',
    ]),
  ]),
  [SETTLEMENT_CHECKPOINT_SOURCE_FILES[1]]: Object.freeze([
    Object.freeze([
      '    const nextParticipant = {',
      `    // No worker ran, so an unknown receipt cannot replace this session's known history boundary.
    const checkpoint = operation.role === 'settlement' && !ranSession && previousParticipant.sessionId === participant.sessionId
      && !Number.isSafeInteger(participant.boundary) ? previousParticipant : participant
    const nextParticipant = {`,
    ]),
    Object.freeze([
      `      syncedRevision: participant.identityOnly || !ranSession ? null : chat.timeline.revision,
      boundary: Number.isSafeInteger(participant.boundary) ? participant.boundary : null,
      ...(participant.formatVersion ? { formatVersion: participant.formatVersion } : {}),`,
      `      syncedRevision: participant.identityOnly || !ranSession ? null : chat.timeline.revision,
      boundary: Number.isSafeInteger(checkpoint.boundary) ? checkpoint.boundary : null,
      ...(checkpoint.formatVersion ? { formatVersion: checkpoint.formatVersion } : {}),`,
    ]),
  ]),
});

/** Preserve a known checkpoint only for the same session when this task ran no worker. */
export function transformNativeSettlementCheckpointSource(file, source) {
  const edits = SETTLEMENT_CHECKPOINT_EDITS[file];
  if (!edits) throw new TypeError('不是原后台历史边界接头目标');
  if (typeof source !== 'string') throw new TypeError('原后台历史边界接头需要文本源码');
  let result = source;
  for (const [before, after] of edits) {
    if (result.includes(after) || result.split(before).length !== 2) {
      throw Object.assign(new Error('原后台历史边界接头与准确前像不符或已叠装'), { code: 'DSHT_NATIVE_SETTLEMENT_CHECKPOINT_SOURCE' });
    }
    result = result.replace(before, after);
  }
  return result;
}

/** Opt-in cold hook on original URLs; does not write a distribution or install itself. */
export function installNativeSettlementCheckpointSource(sourceRoot, observed = () => {}) {
  const targets = new Map(SETTLEMENT_CHECKPOINT_SOURCE_FILES.map(file => [pathToFileURL(resolve(sourceRoot, file)).href, file]));
  return registerHooks({ load(url, context, nextLoad) {
    const result = nextLoad(url, context), file = targets.get(url);
    if (!file) return result;
    if (result.format !== 'module' || result.source == null) throw new Error('原后台历史边界接头需要冷 ESM 源码');
    const source = transformNativeSettlementCheckpointSource(file,
      Buffer.isBuffer(result.source) ? result.source.toString('utf8') : String(result.source));
    observed({ file }); return { ...result, source };
  } });
}
