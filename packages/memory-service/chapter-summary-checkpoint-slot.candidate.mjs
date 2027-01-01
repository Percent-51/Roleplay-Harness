import { memoryError, scopeKey } from './index.mjs';
import { assertChapterSummaryCheckpoint } from './chapter-summary-navigation.candidate.mjs';

const prefix = 'roleplay_harness_memory_summary@1:';
const progressPrefix = 'roleplay_harness_memory_summary_progress@1:';
const format = 'memory-chapter-summary-publication@1';
const progressFormat = 'memory-chapter-summary-build-progress@1';
const progressKey = key => progressPrefix + key.slice(prefix.length);
const archiveStamp = value => typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value);
const revisionNumber = value => Number.isSafeInteger(value) && value >= 0;
const invalid = () => memoryError('MEMORY_CHAPTER_SUMMARY_PUBLICATION', '章节摘要没有可信的原档发布记录');
const stale = () => memoryError('MEMORY_CHAPTER_CHANGED', '生成期间原已保存档案发生变化，不发布旧摘要');

/** withOwner(scope, operation) owns the same native queue as saves and
 * consent. It supplies current { scope, readArchiveRevision, consentRevision,
 * enabled } while operation is inside that queue. No model call runs there. */
export function createChapterSummaryCheckpointSlot({ store, recordStore, withOwner }) {
  const nativeStore = recordStore === undefined && typeof store?.get === 'function' && typeof store?.transact === 'function';
  const keyedStore = store === undefined && ['get', 'replace', 'remove'].every(key => typeof recordStore?.[key] === 'function');
  if ((!nativeStore && !keyedStore) || typeof withOwner !== 'function') {
    throw memoryError('MEMORY_CONTROL_BINDING', '摘要发布需要原档队列及同端现有存储');
  }
  const records = keyedStore ? recordStore : {
    get: key => store.get(key),
    replace: (key, record) => store.transact(current => { current[key] = record; }),
    remove: key => store.transact(current => { delete current[key]; }),
  };
  const underOwner = (scope, operation) => {
    const identity = Object.freeze({ ...scope });
    const key = scopeKey(identity);
    return withOwner(identity, state => {
      if (!state || typeof state.enabled !== 'boolean' || !revisionNumber(state.consentRevision)
        || (state.enabled && (!state.consentRevision || typeof state.readArchiveRevision !== 'function'))) throw invalid();
      if (scopeKey(state.scope) !== key) throw memoryError('MEMORY_SCOPE', '摘要发布队列不属于当前存档');
      return operation(prefix + key, Object.freeze({ ...state }), identity);
    });
  };
  const admission = (state, consentRevision) => {
    if (!state.enabled || state.consentRevision !== consentRevision) {
      throw memoryError('MEMORY_CONTROL_CHANGED', '章节摘要授权已改变，不读取或发布旧检查点');
    }
  };
  const readRecord = (value, identity, expectedFormat = format) => {
    if (!value || Object.keys(value).sort().join(',') !== 'archiveRevision,checkpoint,consentRevision,format'
      || value.format !== expectedFormat || !archiveStamp(value.archiveRevision) || !revisionNumber(value.consentRevision) || !value.consentRevision) throw invalid();
    assertChapterSummaryCheckpoint(value.checkpoint, identity, value.consentRevision);
    if (value.checkpoint.treeDigest !== value.archiveRevision) throw invalid();
    return value;
  };
  const currentArchive = async state => {
    const value = await state.readArchiveRevision();
    if (!archiveStamp(value)) throw invalid();
    return value;
  };
  const isCurrent = async (record, state) => state.enabled && record.consentRevision === state.consentRevision
    && record.archiveRevision === await currentArchive(state);
  const load = async (key, identity, expectedFormat) => {
    const value = await records.get(key);
    return value === undefined ? null : readRecord(value, identity, expectedFormat);
  };
  return Object.freeze({
    inspectBuild(scope) {
      return underOwner(scope, async (key, state, identity) => {
        if (!state.enabled) return null;
        const archiveRevision = await currentArchive(state), record = await load(key, identity);
        return { archiveRevision, consentRevision: state.consentRevision,
          current: record?.consentRevision === state.consentRevision && record.archiveRevision === archiveRevision };
      });
    },
    readCheckpoint(scope, consentRevision, { archiveRevision } = {}) {
      if (archiveRevision !== undefined && !archiveStamp(archiveRevision)) throw invalid();
      return underOwner(scope, async (key, state, identity) => {
        admission(state, consentRevision);
        const record = await load(key, identity);
        if (archiveRevision !== undefined && record?.archiveRevision !== archiveRevision) return null;
        return record && await isCurrent(record, state) ? structuredClone(record.checkpoint) : null;
      });
    },
    /** An older archive under this very consent may seed an explicit update.
     * It is never returned by readCheckpoint for use in Send. */
    startBuild(scope, consentRevision, { includeBuildProgress = false } = {}) {
      if (typeof includeBuildProgress !== 'boolean') throw invalid();
      return underOwner(scope, async (key, state, identity) => {
        admission(state, consentRevision);
        const record = await load(key, identity);
        const archiveRevision = await currentArchive(state);
        const progress = includeBuildProgress ? await load(progressKey(key), identity, progressFormat) : null;
        return { archiveRevision, consentRevision: state.consentRevision,
          ...(record?.consentRevision === consentRevision && { checkpoint: structuredClone(record.checkpoint) }),
          ...(progress?.consentRevision === consentRevision && { progressCheckpoint: structuredClone(progress.checkpoint) }) };
      });
    },
    saveBuildProgress(scope, { checkpoint, archiveRevision }) {
      const copy = structuredClone(checkpoint);
      return underOwner(scope, async (key, state, identity) => {
        admission(state, copy?.consentRevision);
        assertChapterSummaryCheckpoint(copy, identity, state.consentRevision);
        if (copy.treeDigest !== archiveRevision || archiveRevision !== await currentArchive(state)) throw stale();
        const published = await load(key, identity);
        if (published && await isCurrent(published, state)
          && copy.batches.every(row => published.checkpoint.batches.some(saved => saved.inputDigest === row.inputDigest))) {
          return { saved: false, archiveRevision, consentRevision: state.consentRevision };
        }
        const previous = await load(progressKey(key), identity, progressFormat);
        const batches = new Map();
        if (previous?.consentRevision === state.consentRevision) {
          for (const row of previous.checkpoint.batches) batches.set(row.inputDigest, row);
        }
        // Keep the first validated response for an exact input. A concurrent
        // older build must not overwrite batches saved while it was waiting.
        for (const row of copy.batches) if (!batches.has(row.inputDigest)) batches.set(row.inputDigest, row);
        copy.batches = [...batches.values()];
        await records.replace(progressKey(key), { format: progressFormat, archiveRevision, consentRevision: state.consentRevision, checkpoint: copy });
        return { saved: true, archiveRevision, consentRevision: state.consentRevision };
      });
    },
    publish(scope, { checkpoint, archiveRevision }, { clearBuildProgress = false } = {}) {
      if (typeof clearBuildProgress !== 'boolean') throw invalid();
      const copy = structuredClone(checkpoint);
      return underOwner(scope, async (key, state, identity) => {
        admission(state, copy?.consentRevision);
        assertChapterSummaryCheckpoint(copy, identity, state.consentRevision);
        if (copy.treeDigest !== archiveRevision || archiveRevision !== await currentArchive(state)) throw stale();
        await records.replace(key, { format, archiveRevision, consentRevision: state.consentRevision, checkpoint: copy });
        if (clearBuildProgress) await records.remove(progressKey(key));
        return { published: true, archiveRevision, consentRevision: state.consentRevision };
      });
    },
    clearRetired(scope, { includeBuildProgress = false } = {}) {
      if (typeof includeBuildProgress !== 'boolean') throw invalid();
      return underOwner(scope, async (key, state, identity) => {
        const record = await load(key, identity);
        let removed = false;
        if (record && !await isCurrent(record, state)) {
          await records.remove(key);
          removed = true;
        }
        if (includeBuildProgress) {
          const progress = await load(progressKey(key), identity, progressFormat);
          if (progress && !await isCurrent(progress, state)) {
            await records.remove(progressKey(key));
            removed = true;
          }
        }
        return { removed };
      });
    },
  });
}
