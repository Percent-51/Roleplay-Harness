import { memoryError, scopeKey } from './index.mjs';
import { createChapterNavigation } from './chapter-navigation.candidate.mjs';
import { createChapterSummaryBuilder, readChapterSummaryArchiveRevision } from './chapter-summary-navigation.candidate.mjs';
import { createChapterSummaryCheckpointSlot } from './chapter-summary-checkpoint-slot.candidate.mjs';
import { createColdChapterSummaryReader } from './chapter-summary-cold-reader.candidate.mjs';

const audience = 'public-narrative';
const changed = () => memoryError('MEMORY_CONTROL_CHANGED', '章节摘要的原档授权已改变');
const archiveChanged = () => memoryError('MEMORY_CHAPTER_CHANGED', '生成前原档已经变化，请从新档案显式准备摘要');
const requireModel = callModel => {
  if (typeof callModel !== 'function') throw memoryError('MEMORY_CONTROL_BINDING', '后台建档需要本次获准的模型入口');
};
const checkScope = (scope, actual) => {
  if (scopeKey(actual) !== scopeKey(scope)) throw memoryError('MEMORY_SCOPE', '章节摘要的原档见证不属于当前范围');
};

/** Trusted, per-host wiring. withOwner provides native status and checked
 * public sources under the same short queue as save/consent. It never waits for
 * a model. Only readMemoryChapterSummary belongs in the player send path. */
export function createChapterSummaryOwnerPort({ service, withOwner, store, recordStore, maxCalls, maxInputChars, maxOutputTokens,
  includeSparseLeaves = false, resumeInterruptedBuilds = false }) {
  if (typeof withOwner !== 'function' || typeof service?.pendingRepairs !== 'function'
    || !Number.isSafeInteger(maxCalls) || maxCalls < 1 || typeof resumeInterruptedBuilds !== 'boolean') {
    throw memoryError('MEMORY_CONTROL_BINDING', '章节摘要需要原档 owner、同端记忆服务及明确请求预算');
  }
  const budgets = { maxCalls, maxInputChars, maxOutputTokens };
  const refreshing = new Set();
  const statusFor = async (scope, owner) => {
    const status = await owner.status();
    checkScope(scope, status.scope);
    if (typeof status.enabled !== 'boolean' || !Number.isSafeInteger(status.revision) || status.revision < 0
      || status.audience !== (status.enabled ? audience : null) || (status.enabled && status.revision === 0)) {
      throw memoryError('MEMORY_CONTROL_RECORD', '章节摘要的原档授权记录无效');
    }
    return status;
  };
  const requireRevision = async (scope, owner, revision) => {
    const status = await statusFor(scope, owner);
    if (!status.enabled || status.revision !== revision) throw changed();
    return status;
  };
  const readItems = async (scope, owner, revision) => {
    const sources = await owner.sources();
    checkScope(scope, sources.scope);
    if (sources.consentRevision !== revision) throw changed();
    return sources.items;
  };
  const directoryFor = (scope, loadCurrentSources) => createChapterNavigation({ service, scope, audience, loadCurrentSources });
  const slot = createChapterSummaryCheckpointSlot({ store, recordStore, withOwner: (scope, operation) => withOwner(scope, async owner => {
    const status = await statusFor(scope, owner);
    return operation({ scope: status.scope, enabled: status.enabled, consentRevision: status.revision,
      async readArchiveRevision() {
        return readChapterSummaryArchiveRevision(await directoryFor(scope, () => readItems(scope, owner, status.revision)));
      } });
  }) });
  const currentAdmission = (scope, revision) => withOwner(scope, owner => requireRevision(scope, owner, revision));
  const openAdmission = async scope => {
    const status = await withOwner(scope, owner => statusFor(scope, owner));
    if (!status.enabled) throw changed();
    return { scope: status.scope, consentRevision: status.revision,
      assertCurrent: () => currentAdmission(scope, status.revision) };
  };
  const startBuild = (identity, consentRevision) => slot.startBuild(identity, consentRevision, { includeBuildProgress: resumeInterruptedBuilds });
  const publish = (identity, receipt) => slot.publish(identity, receipt, { clearBuildProgress: resumeInterruptedBuilds });
  async function publicationMatches(identity, consentRevision, { archiveRevision, checkpoint }) {
    if (!checkpoint || checkpoint.treeDigest !== archiveRevision) return false;
    const directory = await directoryFor(identity, () => withOwner(identity, async owner => {
      await requireRevision(identity, owner, consentRevision);
      return readItems(identity, owner, consentRevision);
    }));
    if (archiveRevision !== await readChapterSummaryArchiveRevision(directory)) throw archiveChanged();
    const builder = createChapterSummaryBuilder({ scope: identity, checkpointRevision: consentRevision,
      assertAdmission: () => currentAdmission(identity, consentRevision), ...budgets });
    let matches = true;
    try { await builder.build(directory, { checkpoint, reuseOnly: true }); }
    catch (error) {
      if (error.code !== 'MEMORY_CHAPTER_CHANGED') throw error;
      matches = false;
    }
    await directory.assertCurrent();
    await currentAdmission(identity, consentRevision);
    return matches;
  }
  async function buildFor(identity, consentRevision, { archiveRevision, checkpoint, progressCheckpoint }, callModel) {
    const directory = await directoryFor(identity, () => withOwner(identity, async owner => {
      await requireRevision(identity, owner, consentRevision);
      return readItems(identity, owner, consentRevision);
    }));
    if (archiveRevision !== await readChapterSummaryArchiveRevision(directory)) throw archiveChanged();
    const builder = createChapterSummaryBuilder({ scope: identity, checkpointRevision: consentRevision,
      assertAdmission: () => currentAdmission(identity, consentRevision), callModel, ...budgets });
    const index = await builder.build(directory, { checkpoint: progressCheckpoint ?? checkpoint,
      ...(resumeInterruptedBuilds && { onCheckpoint: checkpoint => slot.saveBuildProgress(identity, { archiveRevision, checkpoint }) }) });
    return { archiveRevision, checkpoint: await index.checkpoint() };
  }
  return Object.freeze({
    readMemoryChapterSummary: createColdChapterSummaryReader({ openAdmission,
      readCheckpoint: slot.readCheckpoint, matchSendSnapshot: true, includeSparseLeaves, ...budgets }),
    async build(scope, { callModel }) {
      requireModel(callModel);
      const identity = Object.freeze({ ...scope });
      const { consentRevision } = await openAdmission(identity);
      return buildFor(identity, consentRevision, await startBuild(identity, consentRevision), callModel);
    },
    async prepareRefresh(scope) {
      const identity = Object.freeze({ ...scope });
      const prepared = await slot.inspectBuild(identity);
      if (prepared === null) return { kind: 'disabled' };
      const { archiveRevision, consentRevision, current } = prepared;
      if (current && await publicationMatches(identity, consentRevision, await startBuild(identity, consentRevision))) return { kind: 'current' };
      let started = false;
      return Object.freeze({ kind: 'ready', async run({ callModel }) {
        requireModel(callModel);
        if (started) throw memoryError('MEMORY_CHAPTER_SUMMARY_REFRESH_USED', '后台建档只允许按这份原档准备运行一次');
        started = true;
        const key = JSON.stringify([scopeKey(identity), consentRevision, archiveRevision]);
        const duplicate = refreshing.has(key);
        if (!duplicate) refreshing.add(key);
        try {
          const snapshot = await startBuild(identity, consentRevision);
          if (snapshot.archiveRevision !== archiveRevision) throw archiveChanged();
          if (await publicationMatches(identity, consentRevision, snapshot)) return { kind: 'current' };
          if (duplicate) return { kind: 'running' };
          const receipt = await buildFor(identity, consentRevision, snapshot, callModel);
          return { kind: 'published', ...await publish(identity, receipt) };
        } finally { if (!duplicate) refreshing.delete(key); }
      } });
    },
    publish,
    clearRetired: scope => slot.clearRetired(scope, { includeBuildProgress: resumeInterruptedBuilds }),
    readCheckpoint: slot.readCheckpoint,
  });
}
