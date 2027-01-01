import { isDeepStrictEqual } from 'node:util';
import { memoryError, scopeKey } from '../index.mjs';
import { selectWrittenPurpose, writtenPurposeNavigation } from '../recall-description-lookback.candidate.mjs';
import { assertModelPurposeChoice, selectModelPurposeLookback } from '../recall-model-purpose.candidate.mjs';
import { createChapterNavigation, selectChapterLocation } from '../chapter-navigation.candidate.mjs';
import { selectCurrentAnchorLocalTailPassages as selectCurrentAnchorNarratives } from '../recall-local-tail-passages.candidate.mjs';
import { attachPreparedChapterSummary } from '../chapter-summary-navigation.candidate.mjs';
import { createNativeResurfaceRecallPage } from '../native-resurface-recall.candidate.mjs';
import { assertPreparedMemorySources } from '../prepared-sources.mjs';
import { PRODUCER, createDshMemoryPacket, createDshHistoryMemoryPacket } from './index-completion-admission-r2.candidate.mjs';
import { projectDshPublicMemorySource } from './public-source.candidate.mjs';

export const DSH_CANDIDATE_INTERPRETATION_NOTE = '下列原文给出候选对象的事实，不表示问句所指的对象已确认。先依据原生对话和原文区分对象；两件对象都满足同一条件且没有区分依据时，不把任一候选或多个备选答案填入要求单一对象的字段，按原问题的未知处理要求回答。原生上下文已明确指代时正常回答，不因这条说明强行拒答。这是材料解释说明，不是新的剧情事实。';

/** One port for the installed r2 binding and its native dispatch gate. */
export function createDshPreparedMemoryPacketPort({ service, loadCurrentSources, locateMemoryPurpose, locateMemoryChapter, readMemoryChapterSummary, selectMemoryOverflowEvidence, readMemoryRecallRoutes, candidateInterpretation = false, historyMode = false }) {
  if (typeof candidateInterpretation !== 'boolean') throw memoryError('MEMORY_PACKET', '候选材料说明须由受信构造阶段显式选择');
  if (typeof historyMode !== 'boolean') throw memoryError('MEMORY_CONTROL_BINDING', 'historyMode 须由可信构造阶段明确选择');
  function createPacket(selection) {
    const packet = historyMode ? createDshHistoryMemoryPacket(selection) : createDshMemoryPacket(selection);
    if (packet && candidateInterpretation) {
      const content = packet.content[0].text, boundary = content.lastIndexOf('\n');
      packet.content[0].text = `${content.slice(0, boundary)}\n${DSH_CANDIDATE_INTERPRETATION_NOTE}${content.slice(boundary)}`;
    }
    return packet;
  }
  const prepared = new WeakMap();
  const finalDispatches = new WeakMap();
  const readCurrentSources = async scope => {
    const items = await loadCurrentSources(scope);
    if (!Array.isArray(items)) throw memoryError('MEMORY_CONTROL_BINDING', '原生当前来源reader须返回完整来源数组');
    return items.map(projectDshPublicMemorySource);
  };
  function prepare(scope, result, query) {
    const identity = Object.freeze({ ...scope });
    const key = scopeKey(identity);
    const select = readRows => selectWrittenPurpose({ scope: identity, query, readRows, limit: 6, maxChars: 5000 });
    // The r2 binding just synchronized the exact native Chat and Session.
    const lookback = !historyMode || query === undefined ? undefined : select(() => service().history(identity)
      .filter(row => row.active && row.audience === 'public-narrative').map(projectDshPublicMemorySource));
    if (lookback === null) return null;
    const items = lookback?.items ?? result.items.map(projectDshPublicMemorySource);
    const witness = lookback && structuredClone(lookback);
    const assertCurrent = witness && (rows => {
      if (!isDeepStrictEqual(witness, select(() => rows)))
        throw memoryError('MEMORY_LOOKBACK_CHANGED', '对象定位或原文回查已改变，请明确重新准备当前请求');
    });
    const packet = createPacket({ items, assertCurrent });
    if (!packet) return null;
    prepared.set(packet, { identity, key, assertCurrent, items: items.map(({ ref, kind, speaker, text, provenance }) => ({ ref, kind, speaker, text, provenance })) });
    Object.freeze(packet.content[0]);
    Object.freeze(packet.content);
    Object.freeze(packet.source);
    return Object.freeze(packet);
  }
  if (selectMemoryOverflowEvidence !== undefined && (typeof selectMemoryOverflowEvidence !== 'function' || !locateMemoryChapter))
    throw memoryError('MEMORY_CONTROL_BINDING', '超额选录需要原宿主获准函数及章节定位器');
  if (readMemoryRecallRoutes !== undefined && (typeof readMemoryRecallRoutes !== 'function' || !locateMemoryChapter))
    throw memoryError('MEMORY_CONTROL_BINDING', 'DSH融合导航需要原宿主可信回调和章节定位');
  function preparationSources(identity, originalAssertPreparation, readPreparationSourcesWithProof) {
    let initialProof;
    const assertSourceProof = () => {
      if (!initialProof) throw memoryError('MEMORY_CONTROL_BINDING', '历史增强缺原owner初始来源proof');
      const result = initialProof.assertCurrent();
      if (result?.then) {
        void Promise.resolve(result).catch(() => {});
        throw memoryError('MEMORY_CONTROL_BINDING', '原来源proof须同步核验');
      }
    };
    const assertPreparation = async () => {
      await originalAssertPreparation();
      if (initialProof) assertSourceProof();
    };
    const readWithProof = async () => {
      await assertPreparation();
      if (typeof readPreparationSourcesWithProof !== 'function')
        throw memoryError('MEMORY_CONTROL_BINDING', '历史增强需要原owner初始来源proof');
      const proof = await readPreparationSourcesWithProof(identity);
      await assertPreparation();
      if (!Array.isArray(proof?.items) || typeof proof.assertCurrent !== 'function')
        throw memoryError('MEMORY_CONTROL_BINDING', '原来源proof必须带完整items和同步guard');
      const checked = proof.assertCurrent();
      if (checked?.then) {
        void Promise.resolve(checked).catch(() => {});
        throw memoryError('MEMORY_CONTROL_BINDING', '原来源proof须同步核验');
      }
      initialProof ??= proof;
      assertSourceProof();
      return proof;
    };
    const readRows = async () => {
      const rows = (await readWithProof()).items;
      await assertPreparation();
      return rows;
    };
    return { assertPreparation, readWithProof, readRows, assertSourceProof };
  }
  const chapterChoices = new WeakMap();
  async function prepareChapter({ session, turn, scope, query, assertPreparation: originalAssertPreparation, readPreparationSources, readPreparationSourcesWithProof, memoryPreparation }) {
    const identity = Object.freeze({ ...scope });
    const { assertPreparation, readWithProof, readRows, assertSourceProof } = preparationSources(identity, originalAssertPreparation, readPreparationSourcesWithProof);
    const originalDirectory = await createChapterNavigation({ service: service(), scope: identity,
      audience: 'public-narrative', loadCurrentSources: readRows, query, includeBoundary: true });
    const nativeModelContext = memoryPreparation ? { memoryPreparation, session, turn, scope, assertPreparation,
      assertSourcesFromRows: originalDirectory.assertCurrentFromRows } : undefined;
    const navigation = await attachPreparedChapterSummary({ directory: originalDirectory, scope: identity,
      readMemoryChapterSummary, assertAdmission: assertPreparation });
    const prior = chapterChoices.get(session), trace = [];
    let sparsePage = null, sparseNavigation;
    if (readMemoryRecallRoutes !== undefined && navigation.readSparseLeavesWithHintUnionStatus) {
      await assertPreparation();
      sparseNavigation = await navigation.readSparseLeavesWithHintUnionStatus({ query });
      sparsePage = sparseNavigation.page ?? null;
      await assertPreparation();
    } else if (navigation.readSparseLeavesWithHintUnion) {
      await assertPreparation();
      sparsePage = await navigation.readSparseLeavesWithHintUnion({ query });
      await assertPreparation();
      if (readMemoryRecallRoutes !== undefined && sparsePage === null)
        sparseNavigation = { mode: 'directory', reason: 'preserved-summary-directory' };
    }
    let recall, readNavigation = navigation;
    if (readMemoryRecallRoutes !== undefined) {
      const readCandidatePage = createNativeResurfaceRecallPage({ service: service(), query,
        readSources: readWithProof, assertAdmission: assertPreparation, measurePage: locateMemoryChapter.measureResurfacePage,
        retainDirectoryRecallHints: locateMemoryChapter.retainDirectoryRecallHints ?? false,
        measureDirectoryPage: locateMemoryChapter.measureDirectoryPage,
        readMemoryRecallRoutes: async (currentScope, input, guard) => {
          const cached = prior?.turn === turn && prior.query === query ? prior.recall : undefined;
          const routes = cached && isDeepStrictEqual(cached.scope, currentScope) && isDeepStrictEqual(cached.input, input)
            ? structuredClone(cached.routes) : await readMemoryRecallRoutes(currentScope, input, guard, ...(nativeModelContext ? [nativeModelContext] : []));
          await assertPreparation(); recall = { scope: currentScope, input: structuredClone(input), routes: structuredClone(routes) };
          return routes;
        } });
      const status = await readCandidatePage({ directory: navigation, sparsePage, sparseNavigation });
      await assertPreparation();
      if (status.mode === 'shortlist') sparsePage = status.page;
      else if (status.mode === 'directory') sparsePage = null;
      if (status.navigation) readNavigation = status.navigation;
    }
    let nodeId = 'root', anchor = null, contextRefs = [];
    for (;;) {
      const fromSummaryShortcut = sparsePage !== null;
      const page = sparsePage ?? await readNavigation.readPage({ nodeId });
      sparsePage = null;
      if (page.kind === 'directory' && !page.entries.length) break;
      const cached = prior?.turn === turn && prior.query === query ? prior.trace[trace.length] : undefined;
      await assertPreparation();
      const choice = cached && isDeepStrictEqual(cached.page, page) ? cached.choice
        : await locateMemoryChapter(structuredClone({ ...page, query }), ...(memoryPreparation ? [{ memoryPreparation,
            session, turn, scope, assertPreparation, assertSourcesFromRows: originalDirectory.assertCurrentFromRows }] : []));
      await assertPreparation();
      await navigation.assertCurrent();
      const location = selectChapterLocation(page, choice);
      trace.push({ page: structuredClone(page), choice: structuredClone(choice) });
      if (page.kind === 'directory') {
        if (location.nodeId === null) break;
        nodeId = location.nodeId;
      } else {
        if (location.anchor === null && fromSummaryShortcut) { nodeId = 'root'; continue; }
        anchor = location.anchor; contextRefs = location.contextRefs ?? []; break;
      }
    }
    chapterChoices.set(session, { turn, query, trace, ...(recall && { recall }) });
    if (!anchor) return null;
    const rows = await readRows();
    navigation.assertCurrentFromRows(rows);
    const select = (current, bounds = { limit: 6, maxChars: 5000 }) => selectCurrentAnchorNarratives({ scope: identity, mention: anchor.mention,
      refs: [anchor.ref], rows: current, ...bounds, contextRefs });
    let selected = select(rows), reviewedGroup, reviewBudget;
    if (!selected.items.length && selectMemoryOverflowEvidence !== undefined) {
      const { overflowReviewBudget, reviewAnchoredOverflow } = await import('../recall-overflow-review.candidate.mjs');
      reviewBudget = overflowReviewBudget;
      reviewedGroup = select(rows, reviewBudget);
      const reviewInput = structuredClone({ scope: identity, anchor, contextRefs, group: reviewedGroup });
      let overflowReview;
      const reviewed = await reviewAnchoredOverflow({ query, mention: anchor.mention, refs: [anchor.ref], contextRefs,
        group: reviewedGroup, readGroup: async () => select(await readRows(), reviewBudget),
        assertAdmission: assertPreparation, limit: 6, maxChars: 5000,
        select: async page => {
          const cached = prior?.turn === turn && prior.query === query ? prior.overflowReview : undefined;
          const choice = cached && isDeepStrictEqual(cached.input, reviewInput) && isDeepStrictEqual(cached.page, page) ? cached.choice
            : await selectMemoryOverflowEvidence(structuredClone(page), ...(nativeModelContext ? [nativeModelContext] : []));
          overflowReview = { input: reviewInput, page: structuredClone(page), choice: structuredClone(choice) };
          return choice;
        } });
      await assertPreparation();
      await navigation.assertCurrent();
      chapterChoices.set(session, { turn, query, trace, overflowReview, ...(recall && { recall }) });
      selected = { items: reviewed.items, usedChars: reviewed.usedChars,
        ...(reviewed.partialGroup === true && { partialGroup: true }) };
    }
    if (!selected.items.length) return null;
    const witness = structuredClone(reviewedGroup ?? selected);
    const assertCurrent = current => {
      assertSourceProof();
      navigation.assertCurrentFromRows(current);
      if (!isDeepStrictEqual(witness, select(current, reviewBudget)))
        throw memoryError('MEMORY_LOOKBACK_CHANGED', '章节对象原文组已改变，请明确重新准备当前请求');
    };
    const packet = createPacket({ ...selected, assertCurrent });
    prepared.set(packet, { identity, key: scopeKey(identity), assertCurrent, assertSourceProof,
      items: selected.items.map(({ ref, kind, speaker, text, provenance }) => ({ ref, kind, speaker, text, provenance })) });
    Object.freeze(packet.content[0]); Object.freeze(packet.content); Object.freeze(packet.source);
    return Object.freeze(packet);
  }
  const modelChoices = new WeakMap();
  async function prepareEnhanced({ session, turn, scope, query, packet, assertPreparation: originalAssertPreparation, readPreparationSources, readPreparationSourcesWithProof, memoryPreparation }) {
    if (!historyMode) throw memoryError('MEMORY_CONTROL_BINDING', '增强准备须由可信构造阶段选择 historyMode');
    const identity = Object.freeze({ ...scope });
    if (locateMemoryChapter) return prepareChapter({ session, turn, scope, query, assertPreparation: originalAssertPreparation, readPreparationSources, readPreparationSourcesWithProof, memoryPreparation });
    const { assertPreparation, readRows, assertSourceProof } = preparationSources(identity, originalAssertPreparation, readPreparationSourcesWithProof);
    const rows = await readRows();
    const navigate = current => writtenPurposeNavigation({ scope: identity, query, readRows: () => current, limit: 6, maxChars: 5000 });
    if (navigate([]) === null) {
      if (packet) {
        const prior = prepared.get(packet);
        if (!prior || prior.key !== scopeKey(identity)) throw memoryError('MEMORY_PACKET', '增强准备缺同范围可信原包');
        prior.assertSourceProof = assertSourceProof;
      }
      return packet;
    }
    const navigation = navigate(rows);
    if (!navigation.candidates.length) return null;
    const prior = modelChoices.get(session);
    await assertPreparation();
    const choice = prior?.turn === turn && prior.query === query && isDeepStrictEqual(prior.navigation, navigation)
      ? prior.choice : await locateMemoryPurpose(structuredClone(navigation));
    await assertPreparation();
    assertModelPurposeChoice(navigation, choice);
    const select = rows => selectModelPurposeLookback({ scope: identity, query, navigation, choice, rows, limit: 6, maxChars: 5000 });
    const selected = select(await readRows());
    modelChoices.set(session, { turn, query, navigation: structuredClone(navigation), choice: structuredClone(choice) });
    if (!selected) return null;
    const witness = structuredClone(selected);
    const assertCurrent = rows => {
      if (!isDeepStrictEqual(witness, select(rows)))
        throw memoryError('MEMORY_LOOKBACK_CHANGED', '对象定位或原文回查已改变，请明确重新准备当前请求');
    };
    const result = createPacket({ items: selected.items, assertCurrent });
    if (!result) return null;
    prepared.set(result, { identity, key: scopeKey(identity), assertCurrent, assertSourceProof,
      items: selected.items.map(({ ref, kind, speaker, text, provenance }) => ({ ref, kind, speaker, text, provenance })) });
    Object.freeze(result.content[0]); Object.freeze(result.content); Object.freeze(result.source);
    return Object.freeze(result);
  }
  function capture(request, scope) {
    const packets = request.messages.filter(message => message.source?.kind === PRODUCER);
    if (!packets.length) return null;
    const saved = prepared.get(packets[0]);
    if (packets.length !== 1 || !saved || saved.key !== scopeKey(scope)) {
      throw memoryError('MEMORY_PACKET', '派发记忆块不属于同宿主本范围的可信准备结果');
    }
    const check = async () => {
      saved.assertSourceProof?.();
      let rows;
      await assertPreparedMemorySources({ service: service(), scope: saved.identity, items: saved.items,
        loadCurrentSources: saved.assertCurrent ? async identity => { saved.assertSourceProof?.(); rows = await readCurrentSources(identity); saved.assertSourceProof?.(); return rows; } : readCurrentSources });
      saved.assertSourceProof?.();
      saved.assertCurrent?.(rows);
    };
    if (saved.assertSourceProof) Object.defineProperty(check, 'assertSourceProof', { value: saved.assertSourceProof });
    return check;
  }
  // Both call sites pass the original verified native provider capability.
  // WeakMap.has distinguishes a missing capture from a bound no-hit request.
  function bindFinalDispatch(capability, request, scope) {
    if (!capability || typeof capability !== 'object' || finalDispatches.has(capability)) {
      throw memoryError('MEMORY_CONTROL_BINDING', '最终记忆投影需要尚未绑定的原 provider 派发凭证');
    }
    finalDispatches.set(capability, capture(request, scope));
  }
  function finalDispatchCheck(capability) {
    if (!finalDispatches.has(capability)) {
      throw memoryError('MEMORY_CONTROL_BINDING', '最终 fetch 缺少同一原请求的记忆投影见证');
    }
    return finalDispatches.get(capability);
  }
  return Object.freeze({ prepare, prepareEnhanced, capture, readCurrentSources, bindFinalDispatch, finalDispatchCheck });
}
