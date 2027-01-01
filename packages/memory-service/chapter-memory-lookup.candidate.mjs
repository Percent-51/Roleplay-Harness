import { memoryError, scopeKey } from './index.mjs';
import { createChapterNavigation, selectChapterLocation } from './chapter-navigation.candidate.mjs';
import { recallByAnchorLookback } from './recall-anchor-lookback.candidate.mjs';
import { appendLookbackMemoryPacket } from './recall-lookback-packet.candidate.mjs';

const empty = () => ({ items: [], usedChars: 0 });

/** Direct controlled consumer: navigate compact pages, read the selected
 * chapter, then use its verified anchor to retrieve the current full group.
 * The native sender owns the final save/consent lease and synchronous dispatch. */
export function createChapterMemoryLookup({ service, scope, control, reconcileNative, locate,
  chapterSize = 16, fanout = 8, excerptChars = 80, chapterMaxChars = 20000, summaryIndex, includeBoundary = false,
  selectOverflowEvidence, reviewAnchorIdentity }) {
  scopeKey(scope);
  const identity = Object.freeze({ ...scope });
  return Object.freeze({
    async prepare({ messages, query, limit = 6, maxChars = 5000 }) {
      let directory, selection, navigationStamp;
      const prepared = await control.prepare({ messages, build: async currentScope => {
        if (scopeKey(currentScope) !== scopeKey(identity)) throw memoryError('MEMORY_SCOPE', '章节消费与原授权必须属于同一存档');
        if (typeof query !== 'string' || !query.trim()) throw memoryError('MEMORY_INPUT', '章节回查需要明确问题');
        if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50 || !Number.isSafeInteger(maxChars) || maxChars < 1) {
          throw memoryError('MEMORY_BUDGET', '回查条数或原文预算无效');
        }
        if (typeof locate !== 'function') throw memoryError('MEMORY_MODEL_LOCATOR', '缺少当前获准的章节定位接口');
        navigationStamp = (await control.status()).revision;
        await control.assertAdmission(navigationStamp);
        directory = await createChapterNavigation({ service, scope: identity, audience: 'public-narrative',
          reconcileNative, query, chapterSize, fanout, excerptChars, includeBoundary });
        if (summaryIndex !== undefined) directory = await summaryIndex.attach(directory);
        let nodeId = 'root';
        selection = empty();
        for (;;) {
          await control.assertAdmission(navigationStamp);
          const page = await directory.readPage({ nodeId, maxChars: chapterMaxChars });
          // Directory entries are navigation hints; only a full chapter can
          // supply a revision-bound anchor. No excerpts enter the final packet.
          if (page.kind === 'directory' && !page.entries.length) break;
          await control.assertAdmission(navigationStamp);
          const choice = await locate(structuredClone({ ...page, query }));
          await control.assertAdmission(navigationStamp);
          await directory.assertCurrent();
          const location = selectChapterLocation(page, choice);
          if (page.kind === 'directory') {
            if (location.nodeId === null) break;
            nodeId = location.nodeId;
            continue;
          }
          if (location.anchor === null) break;
          selection = await recallByAnchorLookback({ service, scope: identity, query, audience: 'public-narrative',
            reconcileNative, anchors: [location.anchor], limit, maxChars, contextRefs: location.contextRefs ?? [],
            ...(reviewAnchorIdentity !== undefined && { identityReview: { select: reviewAnchorIdentity,
              assertAdmission: () => control.assertAdmission(navigationStamp) } }),
            ...(selectOverflowEvidence !== undefined && { overflowReview: { select: selectOverflowEvidence,
              assertAdmission: () => control.assertAdmission(navigationStamp) } }) });
          await control.assertAdmission(navigationStamp);
          await directory.assertCurrent();
          break;
        }
        return appendLookbackMemoryPacket(messages, selection);
      } });
      const items = structuredClone(selection?.items ?? []);
      return Object.freeze({ ...prepared, items, usedChars: selection?.usedChars ?? 0,
        async assertCurrent() {
          // Reject a revoked run before doing any further archive reads.
          await control.assertDispatch(prepared.consentRevision);
          if (directory) await directory.assertCurrent();
          if (selection?.assertCurrent) await selection.assertCurrent();
          await control.assertDispatch(prepared.consentRevision);
        },
      });
    },
  });
}
