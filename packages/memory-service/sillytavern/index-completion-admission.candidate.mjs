import { isDeepStrictEqual } from 'node:util';
import { readCurrentMemorySources } from '../current-sources.mjs';
import { appendMemoryPacket, memoryError, scopeKey } from '../index.mjs';
import { createRepairCoordinator } from '../repair.mjs';

export function nativeScope(snapshot) {
  if (snapshot.groupId) throw memoryError('ST_MEMORY_GROUP_UNSUPPORTED', '当前接头仅支持单角色原生会话');
  const scope = { runtimeId: 'sillytavern', workId: snapshot.workId, sessionId: snapshot.sessionId,
    branchId: snapshot.metadata?.integrity };
  scopeKey(scope);
  if (!Array.isArray(snapshot.chat)) throw memoryError('ST_MEMORY_SNAPSHOT', '缺少原生chat数组');
  return scope;
}

export function sourceIdentity(message, index) {
  return JSON.stringify([index, message.send_date ?? null, message.swipe_id ?? 0]);
}
export function completionIdentity(message, index, sourceId = sourceIdentity(message, index)) {
  return JSON.stringify([sourceId, message.name, message.mes]);
}
const eligibleMessage = message => !message.is_system && !message.is_user && !message.extra?.tool_invocations && !!message.mes?.trim();
const legacyLocation = (message, index) => ({ sourceId: sourceIdentity(message, index) });
const PUBLIC_PROJECTION = 'st-native-public-narrative@1';
export function retainedCompletionIds(snapshot, locate = legacyLocation) {
  return [...new Set(snapshot.chat.flatMap((message, index) => {
    if (message.is_system || message.is_user) return [];
    const variants = [message];
    for (const [swipeId, text] of (message.swipes ?? []).entries()) {
      if (swipeId === (message.swipe_id ?? 0) || typeof text !== 'string') continue;
      const info = message.swipe_info?.[swipeId];
      if (!info) continue;
      variants.push({ ...message, mes: text, swipe_id: swipeId, send_date: info.send_date, extra: info.extra });
    }
    return variants.filter(eligibleMessage).map(value => completionIdentity(value, index, locate(value, index).sourceId));
  }))];
}
export function currentSources(snapshot, confirmed, audience, locate = legacyLocation) {
  const ids = new Set(confirmed);
  return snapshot.chat.flatMap((message, index) => {
    if (!eligibleMessage(message)) return [];
    const location = locate(message, index);
    if (!ids.has(completionIdentity(message, index, location.sourceId))) return [];
    return [{ sourceId: location.sourceId, text: message.mes, speaker: message.name,
      kind: 'narrative', audience, order: index,
      provenance: { native: 'SillyTavern-1.19.0', avatar: snapshot.workId, chatId: snapshot.sessionId,
        integrity: snapshot.metadata.integrity, messageIndex: index, sendDate: message.send_date ?? null,
        swipeId: message.swipe_id ?? 0,
        ...(location.nativeMessageId && { nativeMessageId: location.nativeMessageId }) } }];
  });
}

const NATIVE_ID = 'world_runtime_message_id';
const nativeId = message => {
  if (!Object.hasOwn(message.extra ?? {}, NATIVE_ID)) return null;
  const id = message.extra[NATIVE_ID];
  if (typeof id !== 'string' || !id.trim()) throw memoryError('ST_MEMORY_NATIVE_IDENTITY', '原生稳定消息ID无效');
  return id;
};
const locatorKey = (id, date, swipe) => JSON.stringify([id, date ?? null, swipe ?? 0]);

/** Maps references, never grants qualifications. Anchors are trusted host input
 * from the accepted historical native image, not browser-provided ID guesses. */
function createSourceLocator({ snapshot, scope, service, pending, sourceAnchors, completedIndex = null }) {
  const seen = new Set();
  for (const message of snapshot.chat) {
    const id = nativeId(message);
    if (!id) continue;
    if (seen.has(id)) throw memoryError('ST_MEMORY_NATIVE_IDENTITY_COLLISION', '当前原生消息的稳定ID重复');
    seen.add(id);
  }
  const history = service.history(scope), byLocation = new Map(), bySource = new Map(), boundNativeIds = new Set();
  const knownSources = [...history, ...pending.flatMap(intent => intent.sources)];
  const legacy = new Set(knownSources.filter(row => !row.provenance.nativeMessageId).map(row => row.sourceId));
  function add(sourceId, id, date, swipe) {
    const key = locatorKey(id, date, swipe);
    if ((byLocation.has(key) && byLocation.get(key) !== sourceId) ||
        (bySource.has(sourceId) && bySource.get(sourceId) !== key)) {
      throw memoryError('ST_MEMORY_IDENTITY_CONFLICT', '原生稳定身份与来源引用的绑定冲突');
    }
    byLocation.set(key, sourceId); bySource.set(sourceId, key); boundNativeIds.add(id);
  }
  for (const source of knownSources) {
    const provenance = source.provenance;
    if (provenance.nativeMessageId) add(source.sourceId, provenance.nativeMessageId, provenance.sendDate, provenance.swipeId);
  }
  if (service.repairIdentityBindingVersion === 1) {
    for (const intent of service.repairHistory(scope)) {
      for (const binding of intent.identityBindings ?? []) {
        const identity = JSON.parse(binding.identity);
        if (!Array.isArray(identity) || identity.length !== 3 || typeof identity[0] !== 'string' || !identity[0].trim()) {
          throw memoryError('ST_MEMORY_IDENTITY_BINDING', '持久来源定位不是有效ST身份');
        }
        add(binding.sourceId, ...identity);
      }
    }
  }
  const identityBindings = [];
  for (const anchor of sourceAnchors) {
    if (scopeKey(anchor.scope) !== scopeKey(scope)) continue;
    const ref = anchor.originalRef;
    const source = ref && history.find(row => JSON.stringify(row.ref) === JSON.stringify(ref));
    if (!source || source.sourceId !== anchor.sourceId ||
        source.provenance.messageIndex !== anchor.originalIndex ||
        source.provenance.sendDate !== anchor.sendDate || source.provenance.swipeId !== anchor.swipeId ||
        JSON.stringify([source.sourceId, source.speaker, source.text]) !== anchor.completedId ||
        source.sourceId !== JSON.stringify([anchor.originalIndex, anchor.sendDate ?? null, anchor.swipeId ?? 0]) ||
        typeof anchor.nativeMessageId !== 'string' || !anchor.nativeMessageId.trim()) {
      throw memoryError('ST_MEMORY_IDENTITY_ANCHOR', '历史原生来源anchor与准确库内原ref/payload不符');
    }
    add(source.sourceId, anchor.nativeMessageId, anchor.sendDate, anchor.swipeId);
    identityBindings.push({ sourceId: source.sourceId, identity: locatorKey(anchor.nativeMessageId, anchor.sendDate, anchor.swipeId) });
  }
  for (const [index, message] of snapshot.chat.entries()) {
    if (message.is_user || message.is_system) continue;
    const id = nativeId(message);
    const variants = (message.swipes ?? []).flatMap((text, swipeId) => {
      const info = message.swipe_info?.[swipeId];
      return info && typeof text === 'string' && text.trim() && !info.extra?.tool_invocations
        ? [{ id: nativeId({ extra: info.extra }) }] : [];
    });
    // Only identities used by this memory binding, or the actual new completion,
    // need its row-ownership contract. Untouched off-history is not backfilled
    // or rejected merely because old native swipes predate stable IDs.
    if (index !== completedIndex && !boundNativeIds.has(id) && !variants.some(row => boundNativeIds.has(row.id))) continue;
    if (variants.some(row => (id || row.id) && id !== row.id)) {
      throw memoryError('ST_MEMORY_SWIPE_IDENTITY_UNBOUND', '原生swipe身份缺少同一消息的持久归属见证');
    }
  }
  const locate = (message, index) => {
    const id = nativeId(message), legacyId = sourceIdentity(message, index);
    const unboundLegacyId = JSON.stringify(['st-legacy@1', legacyId]);
    // A bound reference cannot become positional again when its ID disappears.
    // A genuinely new no-ID completion may use a distinct legacy key; merely
    // replacing the message without a receipt cannot inherit the old key.
    if (!id) return { sourceId: bySource.has(legacyId) ? unboundLegacyId : legacyId };
    const key = locatorKey(id, message.send_date, message.swipe_id);
    if (byLocation.has(key)) return { sourceId: byLocation.get(key), nativeMessageId: id };
    // Unmigrated legacy usage retains its contract. Merely adding a native ID
    // does not bind an old reference to it or grant a new completion.
    if (legacy.has(legacyId) && !bySource.has(legacyId)) return { sourceId: legacyId };
    if (legacy.has(unboundLegacyId) && !bySource.has(unboundLegacyId)) return { sourceId: unboundLegacyId };
    return { sourceId: JSON.stringify(['st-message@1', id, message.send_date ?? null, message.swipe_id ?? 0]), nativeMessageId: id };
  };
  locate.identityBindings = identityBindings.length ? identityBindings : null;
  return locate;
}

/** readSaved must read the owning native store, never trust a browser claim of save success. */
export function createSillyTavernMemory({ enabled = false, service, readSaved, audience = 'unknown', sourceAnchors = [], admitCompletion,
  projectPublicNarrative, capturePublicNarrative, captureSavedRead, captureHistoryRead, historyMode = false } = {}) {
  if (!enabled) return { enabled: false, async saved() {}, async reconcile() {}, async prepare({ messages }) { return messages; } };
  if (typeof historyMode !== 'boolean') throw memoryError('ST_MEMORY_BINDING', 'historyMode 须由可信构造阶段明确选择');
  if (historyMode && typeof capturePublicNarrative !== 'function') throw memoryError('ST_MEMORY_PUBLIC_PROJECTION_UNAVAILABLE', '历史模式需要原公开来源证明');
  if (!['unknown', 'public-narrative'].includes(audience) || typeof readSaved !== 'function') {
    throw memoryError('ST_MEMORY_BINDING', '需要明确受众与原生读回接口');
  }
  if (admitCompletion !== undefined && typeof admitCompletion !== 'function') {
    throw memoryError('ST_MEMORY_COMPLETION_ADMISSION', '完成准入需要可信的原轮授权回调');
  }
  const projectionUnavailable = () => memoryError('ST_MEMORY_PUBLIC_PROJECTION_UNAVAILABLE', '缺少准确原盘的公开叙事投影');
  if (projectPublicNarrative !== undefined && (audience !== 'public-narrative' || typeof projectPublicNarrative !== 'function')) throw projectionUnavailable();
  if (capturePublicNarrative !== undefined && (audience !== 'public-narrative' || typeof capturePublicNarrative !== 'function'
    || projectPublicNarrative !== undefined)) throw projectionUnavailable();
  if (historyMode && captureSavedRead !== undefined && typeof captureSavedRead !== 'function') throw projectionUnavailable();
  const projectsPublic = !!(projectPublicNarrative || capturePublicNarrative);
  if (!Array.isArray(sourceAnchors)) throw memoryError('ST_MEMORY_IDENTITY_ANCHOR', 'sourceAnchors须为明确历史绑定数组');
  const anchorKeys = new Set();
  for (const anchor of sourceAnchors) {
    if (!anchor || !anchor.scope) throw memoryError('ST_MEMORY_IDENTITY_ANCHOR', '来源anchor须明确完整scope');
    scopeKey(anchor.scope);
    const ref = anchor.originalRef;
    if (!ref || ['runtimeId', 'workId', 'sessionId', 'branchId'].some(key => ref[key] !== anchor.scope[key]) ||
        ref.sourceId !== anchor.sourceId) throw memoryError('ST_MEMORY_IDENTITY_ANCHOR', '来源anchor与原ref的scope不符');
    const key = JSON.stringify([scopeKey(anchor.scope), anchor.sourceId]);
    if (anchorKeys.has(key)) throw memoryError('ST_MEMORY_IDENTITY_ANCHOR_DUPLICATE', '同scope来源anchor重复');
    anchorKeys.add(key);
  }
  if (sourceAnchors.length && service?.repairIdentityBindingVersion !== 1) {
    throw memoryError('ST_MEMORY_IDENTITY_PERSISTENCE', '历史anchor需要支持持久来源定位的core，旧core不接受隐式降级');
  }
  const repair = createRepairCoordinator({ service });
  const locate = (snapshot, scope, completedIndex = null) => createSourceLocator({ snapshot, scope, service,
    pending: repair.pending(scope), sourceAnchors, completedIndex });
  function captureProjection(scope) {
    scopeKey(scope);
    if (scope.runtimeId !== 'sillytavern') throw memoryError('ST_MEMORY_IDENTITY', '只能核对 ST 原生来源');
    const identity = Object.freeze({ ...scope });
    const proof = capturePublicNarrative(identity);
    if (proof?.then) { void Promise.resolve(proof).catch(() => {}); throw projectionUnavailable(); }
    if (typeof proof?.projectSavedChat !== 'function' || typeof proof?.assertCurrent !== 'function') throw projectionUnavailable();
    const assertCurrent = () => {
      const result = proof.assertCurrent();
      if (result?.then) { void Promise.resolve(result).catch(() => {}); throw projectionUnavailable(); }
    };
    assertCurrent();
    let assertSavedCurrent;
    return { scope: identity, assertCurrent, projectSavedChat: chat => proof.projectSavedChat(chat),
      async readCurrentRecords() {
        if (!historyMode || !captureSavedRead) return readSaved(identity);
        const captured = await captureSavedRead(identity);
        if (!Array.isArray(captured?.records) || typeof captured?.assertCurrent !== 'function' || assertSavedCurrent) throw projectionUnavailable();
        assertSavedCurrent = captured.assertCurrent;
        return captured.records;
      },
      assertRelease() {
        assertCurrent();
        if (!historyMode || !captureSavedRead) return;
        if (!assertSavedCurrent) throw projectionUnavailable();
        const result = assertSavedCurrent();
        if (result?.then) { void Promise.resolve(result).catch(() => {}); throw projectionUnavailable(); }
      },
    };
  }
  async function projectionFor(snapshot, scope, proof) {
    if (!projectsPublic) return undefined;
    const chat = structuredClone(snapshot.chat);
    proof?.assertCurrent();
    const output = proof ? await proof.projectSavedChat(chat)
      : await projectPublicNarrative(Object.freeze({ scope: Object.freeze({ ...scope }), chat }));
    proof?.assertCurrent();
    if (!Array.isArray(output) || output.length !== snapshot.chat.length) throw projectionUnavailable();
    // Reject an incomplete result or one that tries to make non-story roles public.
    return Array.from(output, (text, index) => {
      if (text !== null && (typeof text !== 'string' || snapshot.chat[index].is_user || snapshot.chat[index].is_system)) throw projectionUnavailable();
      return text;
    });
  }
  const publicSources = (sources, projected) => sources.flatMap(source => {
    const text = projected[source.order];
    return text?.trim() ? [{ ...source, text, provenance: { ...source.provenance, publicProjection: PUBLIC_PROJECTION } }] : [];
  });
  function sourcesFor(snapshot, scope, ids, locations, projected) {
    if (!projectsPublic) return currentSources(snapshot, ids, audience, locations);
    if (projected !== undefined) return publicSources(currentSources(snapshot, ids, audience, locations), projected);
    // Native save and its repair path do not invoke projection. They keep only
    // previously stored rows whose *existing* native completion still matches;
    // it cannot create a raw public source or carry text onto a new completion.
    const approved = new Set(service.confirmedIds(scope));
    const current = new Map(currentSources(snapshot, [...ids].filter(id => approved.has(id)), audience, locations)
      .map(source => [source.sourceId, source]));
    return service.history(scope).flatMap(({ ref, active, inactiveReason, ...prior }) => {
      const source = current.get(ref.sourceId);
      if (!active || !source) return [];
      const { publicProjection, ...provenance } = prior.provenance;
      return publicProjection === PUBLIC_PROJECTION && isDeepStrictEqual({ ...prior, text: source.text, provenance }, source) ? [prior] : [];
    });
  }
  async function readCurrentSnapshot(scope, proof) {
    const key = scopeKey(scope);
    if (scope.runtimeId !== 'sillytavern') throw memoryError('ST_MEMORY_IDENTITY', '只能核对 ST 原生来源');
    const records = await (proof ? proof.readCurrentRecords() : readSaved(scope));
    const snapshot = { workId: scope.workId, sessionId: scope.sessionId,
      metadata: records[0]?.chat_metadata, chat: records.slice(1) };
    if (scopeKey(nativeScope(snapshot)) !== key) throw memoryError('ST_MEMORY_SAVE_MISMATCH', '原生分支身份已改变');
    return snapshot;
  }
  async function verified(snapshot) {
    const scope = nativeScope(snapshot);
    const records = await readSaved(scope);
    if (!Array.isArray(records) || JSON.stringify(records[0]?.chat_metadata) !== JSON.stringify(snapshot.metadata) ||
        JSON.stringify(records.slice(1)) !== JSON.stringify(snapshot.chat)) {
      throw memoryError('ST_MEMORY_SAVE_MISMATCH', '原生JSONL读回与保存快照不一致');
    }
    return scope;
  }
  async function verifiedRetired(snapshot) {
    const scope = nativeScope(snapshot);
    try { await readSaved(scope); }
    catch (error) {
      if (error.code === 'ENOENT') return scope;
      throw error;
    }
    throw memoryError('ST_MEMORY_RETIRE_NOT_CONFIRMED', '原生会话仍存在，不能确认删除或改名');
  }
  async function recover(snapshot, scope, locations, projected) {
    const pending = repair.pending(scope);
    if (!pending.length) return;
    const eligible = new Set(retainedCompletionIds(snapshot, locations));
    const ids = new Set(service.confirmedIds(scope));
    const completed = new Set();
    for (const intent of pending) {
      if (intent.retainedAssistantIds) {
        const retained = new Set(intent.retainedAssistantIds);
        for (const id of ids) if (!retained.has(id)) { ids.delete(id); completed.delete(id); }
      }
      if (intent.completedAssistantId && eligible.has(intent.completedAssistantId)) {
        ids.add(intent.completedAssistantId); completed.add(intent.completedAssistantId);
      }
    }
    for (const id of ids) if (!eligible.has(id)) { ids.delete(id); completed.delete(id); }
    await repair.resolve(scope, sourcesFor(snapshot, scope, ids, locations, projected), {
      completedAssistantIds: [...completed], repairIds: pending.map(p => p.repairId), retainedAssistantIds: [...ids],
    });
  }
  async function publishSaved(saved, scope, projected, proof) {
    proof?.assertRelease();
    const beforeRecoveryLocations = locate(saved, scope);
    if (beforeRecoveryLocations.identityBindings || repair.pending(scope).length) {
      // Preserve verified deletions and locator bindings before resolving older repairs.
      service.stageRepair(scope, sourcesFor(saved, scope, service.confirmedIds(scope), beforeRecoveryLocations, projected), {
        retainedAssistantIds: retainedCompletionIds(saved, beforeRecoveryLocations),
        identityBindings: beforeRecoveryLocations.identityBindings,
      });
    }
    await recover(saved, scope, beforeRecoveryLocations, projected);
    proof?.assertRelease();
    const locations = locate(saved, scope);
    await repair.synchronize(scope, sourcesFor(saved, scope, service.confirmedIds(scope), locations, projected), {
      retainedAssistantIds: retainedCompletionIds(saved, locations), identityBindings: locations.identityBindings,
    });
    proof?.assertCurrent();
    return locations;
  }
  // Historical IDs map current saved rows, never grant completion eligibility.
  async function completedHistory(saved, scope, proof) {
    if (typeof captureHistoryRead !== 'function') throw memoryError('ST_MEMORY_HISTORY_PROOF_UNAVAILABLE', '当前ST原档缺已完成历史稿与未终态流片的owner证明');
    const history = await captureHistoryRead(Object.freeze({ ...scope }), { chat: structuredClone(saved.chat) });
    if (scopeKey(history?.scope) !== scopeKey(scope) || !Array.isArray(history.completedTexts)
      || history.completedTexts.length !== saved.chat.length || typeof history.assertCurrent !== 'function')
      throw memoryError('ST_MEMORY_HISTORY_PROOF_UNAVAILABLE', '历史取用缺完整原owner稿件证明');
    const release = proof.assertRelease;
    proof.assertRelease = () => {
      release();
      const result = history.assertCurrent();
      if (result?.then) { void Promise.resolve(result).catch(() => {}); throw memoryError('ST_MEMORY_HISTORY_PROOF_UNAVAILABLE', '历史稿件证明须同步核验'); }
    };
    proof.assertRelease();
    const chat = saved.chat.map((message, index) => {
      const completed = history.completedTexts[index];
      if (completed === null) return { ...message, mes: '' };
      if (!completed || Object.keys(completed).sort().join(',') !== 'revision,text'
        || typeof completed.revision !== 'string' || !completed.revision.trim()
        || typeof completed.text !== 'string' || !completed.text.trim()
        || !eligibleMessage(message) || !message.mes.startsWith(completed.text))
        throw memoryError('ST_MEMORY_HISTORY_PROOF_UNAVAILABLE', '完成历史必须对应当前原消息的完整稿或已完成前缀');
      return { ...message, mes: completed.text };
    });
    return { ...saved, chat };
  }
  function historyRows(snapshot, scope, locations, projected) {
    return publicSources(currentSources(snapshot, retainedCompletionIds(snapshot, locations), audience, locations), projected);
  }
  async function publishHistory(saved, scope, projected, proof) {
    // Resolve actual existing save/identity obligations on their original contract.
    await publishSaved(saved, scope, projected, proof);
    proof.assertRelease();
    const locations = locate(saved, scope);
    await repair.synchronize(scope, historyRows(saved, scope, locations, projected), {
      retainedAssistantIds: retainedCompletionIds(saved, locations), identityBindings: locations.identityBindings,
    });
    proof.assertRelease();
    return locations;
  }
  async function readHistorySources(scope, proof) {
    const saved = await completedHistory(await readCurrentSnapshot(scope, proof), scope, proof);
    await publishHistory(saved, scope, await projectionFor(saved, scope, proof), proof);
    return service.history(scope).filter(row => row.active && row.audience === audience);
  }
  async function readHistoryDispatchSources(scope, proof, requireCompleteProjection = false) {
    const saved = await completedHistory(await readCurrentSnapshot(scope, proof), scope, proof);
    if (repair.pending(scope).length) throw memoryError('MEMORY_REPAIR_REQUIRED', '该范围记忆同步未完成，不能派发历史来源');
    const projected = await projectionFor(saved, scope, proof);
    proof.assertRelease();
    const current = new Map(historyRows(saved, scope, locate(saved, scope), projected).map(row => [row.sourceId, row]));
    const represented = service.history(scope).filter(({ ref, active, inactiveReason, ...row }) =>
      active && row.audience === audience && isDeepStrictEqual(current.get(ref.sourceId), row));
    if (requireCompleteProjection && represented.length !== current.size)
      throw memoryError('MEMORY_CHAPTER_CHANGED', '当前公开历史有尚未准备的新来源，请重新定位章节');
    return represented;
  }
  async function prepareHistoryNavigation({ snapshot }, scope, proof) {
    const records = await proof.readCurrentRecords();
    if (records[0]?.chat_metadata?.integrity !== scope.branchId) throw memoryError('ST_MEMORY_SAVE_MISMATCH', '历史取用的原生分支身份已改变');
    locate(snapshot, scope);
    const original = { ...snapshot, metadata: records[0].chat_metadata, chat: records.slice(1) };
    const saved = await completedHistory(original, scope, proof);
    const projected = await projectionFor(saved, scope, proof);
    const savedLocations = await publishHistory(saved, scope, projected, proof);
    const locations = locate(snapshot, scope);
    const savedRaw = new Map(currentSources(original, retainedCompletionIds(original, savedLocations), audience, savedLocations)
      .map(row => [row.sourceId, row]));
    const available = currentSources(snapshot, retainedCompletionIds(snapshot, locations), audience, locations)
      .filter(row => isDeepStrictEqual(savedRaw.get(row.sourceId), row));
    const availableIds = new Set(available.map(row => row.sourceId));
    proof.assertRelease();
    // Live unsaved content only narrows this request; never writes historical facts.
    return { items: service.history(scope).filter(row => row.active && row.audience === audience && availableIds.has(row.sourceId)),
      excludedSourceIds: [...savedRaw.keys()].filter(id => !availableIds.has(id)) };
  }
  function readPublicSources(scope, proof) {
    return readCurrentMemorySources({ service, scope, async reconcileNative(current) {
      const saved = await readCurrentSnapshot(current);
      await publishSaved(saved, current, await projectionFor(saved, current, proof), proof);
    } });
  }
  /** Last-send view, under the native owner's existing save/consent queue. */
  async function readDispatchSources(scope, proof, requireCompleteProjection = false) {
    const snapshot = await readCurrentSnapshot(scope);
    if (repair.pending(scope).length) throw memoryError('MEMORY_REPAIR_REQUIRED', '该范围记忆同步未完成，不能派发已准备来源');
    const projected = await projectionFor(snapshot, scope, proof);
    proof?.assertCurrent();
    const native = new Map(sourcesFor(snapshot, scope, service.confirmedIds(scope), locate(snapshot, scope), projected)
      .map(source => [source.sourceId, source]));
    const represented = service.history(scope).filter(({ ref, active, inactiveReason, ...source }) =>
      active && source.audience === 'public-narrative' && isDeepStrictEqual(native.get(ref.sourceId), source));
    // Native saves record completion eligibility before a later public read
    // publishes projection. A complete chapter witness cannot omit those new
    // projected events merely because SQLite has no prepared reference yet.
    if (requireCompleteProjection && represented.length !== native.size) {
      throw memoryError('MEMORY_CHAPTER_CHANGED', '当前公开原档有尚未准备的新来源，请重新定位章节');
    }
    return represented;
  }
  async function prepare({ snapshot, messages, query }, scope, proof, navigationOnly = false) {
    if (historyMode) {
      const navigation = await prepareHistoryNavigation({ snapshot }, scope, proof);
      if (navigationOnly) return { navigation };
      const available = new Set(navigation.items.map(row => row.sourceId));
      const result = service.search(scope, { query, audience });
      const items = result.items.filter(row => available.has(row.sourceId));
      return { messages: appendMemoryPacket(messages, { items }),
        items: items.map(({ ref, kind, speaker, text, provenance }) => ({ ref, kind, speaker, text, provenance })) };
    }
    const records = await (proof ? proof.readCurrentRecords() : readSaved(scope));
    if (records[0]?.chat_metadata?.integrity !== scope.branchId) throw memoryError('ST_MEMORY_SAVE_MISMATCH', '原生分支身份已改变');
    // Validate the live identity before any repair/sync can change the DB.
    locate(snapshot, scope);
    const saved = { ...snapshot, metadata: records[0].chat_metadata, chat: records.slice(1) };
    const projected = await projectionFor(saved, scope, proof);
    const savedLocations = await publishSaved(saved, scope, projected, proof);
    proof?.assertCurrent();
    const locations = locate(snapshot, scope), ids = service.confirmedIds(scope);
    const live = currentSources(snapshot, ids, audience, locations);
    // An unsaved browser snapshot can remove a stale location, never pick the
    // projection of another row or supply its own text to the owner projector.
    const savedRaw = projected === undefined ? null : new Map(currentSources(saved, ids, audience, savedLocations).map(source => [source.sourceId, source]));
    const available = savedRaw ? publicSources(live.filter(source => isDeepStrictEqual(source, savedRaw.get(source.sourceId))), projected) : live;
    service.reconcileCurrent(scope, available, { retainedAssistantIds: retainedCompletionIds(snapshot, locations) });
    if (navigationOnly) {
      const availableIds = new Set(available.map(source => source.sourceId));
      return { navigation: { items: service.history(scope).filter(row => row.active && row.audience === 'public-narrative'),
        excludedSourceIds: savedRaw ? [...savedRaw.keys()].filter(id => !availableIds.has(id)) : [] } };
    }
    if (audience !== 'public-narrative') return { messages, items: [] };
    const result = service.search(scope, { query, audience });
    return { messages: appendMemoryPacket(messages, result),
      items: result.items.map(({ ref, kind, speaker, text, provenance }) => ({ ref, kind, speaker, text, provenance })) };
  }
  return {
    enabled: true,
    ...(historyMode ? {
      async checkPublicNarrativeLeased(scope) {
        const proof = captureProjection(scope);
        await projectionFor(await completedHistory(await readCurrentSnapshot(proof.scope, proof), proof.scope, proof), proof.scope, proof);
        proof.assertRelease();
        return { assertCurrent: proof.assertRelease };
      },
      async readPublicSourcesLeased(scope) {
        const proof = captureProjection(scope);
        const items = await readHistorySources(proof.scope, proof);
        proof.assertRelease();
        return { items, assertCurrent: proof.assertRelease };
      },
      async readHistoryContentSourcesLeased(scope) {
        const proof = captureProjection(scope);
        const saved = await completedHistory(await readCurrentSnapshot(proof.scope, proof), proof.scope, proof);
        const locations = locate(saved, proof.scope);
        const projected = await projectionFor(saved, proof.scope, proof);
        proof.assertRelease();
        return { sources: historyRows(saved, proof.scope, locations, projected),
          retainedAssistantIds: retainedCompletionIds(saved, locations), identityBindings: locations.identityBindings,
          assertCurrent: proof.assertRelease };
      },
      async prepareLeased(input) {
        const scope = nativeScope(input.snapshot), proof = captureProjection(scope);
        const { messages, items } = await prepare(input, proof.scope, proof);
        proof.assertRelease();
        return { messages, items, assertCurrent: proof.assertRelease };
      },
      async prepareNavigationSourcesLeased(input) {
        const scope = nativeScope(input.snapshot), proof = captureProjection(scope);
        const navigation = await prepareHistoryNavigation(input, proof.scope, proof);
        proof.assertRelease();
        return { ...navigation, assertCurrent: proof.assertRelease };
      },
      async readDispatchSourcesLeased(scope) {
        const proof = captureProjection(scope);
        const items = await readHistoryDispatchSources(proof.scope, proof);
        proof.assertRelease();
        return { items, assertCurrent: proof.assertRelease };
      },
      async readCompleteDispatchSourcesLeased(scope) {
        const proof = captureProjection(scope);
        const items = await readHistoryDispatchSources(proof.scope, proof, true);
        proof.assertRelease();
        return { items, assertCurrent: proof.assertRelease };
      },
    } : capturePublicNarrative ? {
      async checkPublicNarrativeLeased(scope) {
        const proof = captureProjection(scope);
        await projectionFor(await readCurrentSnapshot(proof.scope), proof.scope, proof);
        proof.assertCurrent();
        return { assertCurrent: proof.assertCurrent };
      },
      async readPublicSourcesLeased(scope) {
        const proof = captureProjection(scope);
        const items = await readPublicSources(proof.scope, proof);
        proof.assertCurrent();
        return { items, assertCurrent: proof.assertCurrent };
      },
      async prepareLeased(input) {
        const scope = nativeScope(input.snapshot), proof = captureProjection(scope);
        const { messages, items } = await prepare(input, proof.scope, proof);
        proof.assertCurrent();
        return { messages, items, assertCurrent: proof.assertCurrent };
      },
      async prepareNavigationSourcesLeased(input) {
        const scope = nativeScope(input.snapshot), proof = captureProjection(scope);
        const { navigation } = await prepare(input, proof.scope, proof, true);
        proof.assertCurrent();
        return { ...navigation, assertCurrent: proof.assertCurrent };
      },
      async readDispatchSourcesLeased(scope) {
        const proof = captureProjection(scope);
        const items = await readDispatchSources(proof.scope, proof);
        proof.assertCurrent();
        return { items, assertCurrent: proof.assertCurrent };
      },
      async readCompleteDispatchSourcesLeased(scope) {
        const proof = captureProjection(scope);
        const items = await readDispatchSources(proof.scope, proof, true);
        proof.assertCurrent();
        return { items, assertCurrent: proof.assertCurrent };
      },
    } : {
      ...(projectPublicNarrative && { readPublicSources: scope => readPublicSources(scope) }),
      readDispatchSources: scope => readDispatchSources(scope),
      async prepare(input, capturePreparedSources) {
        const result = await prepare(input, nativeScope(input.snapshot));
        capturePreparedSources?.(result.items);
        return result.messages;
      },
    }),
    /** The native host may issue a save receipt without touching memory only
     * after it has proved that this exact scope has no persistent obligation. */
    async verifyNativeSaved({ snapshot }) { await verified(snapshot); },
    async beforeRetire({ workId, sessionId }) {
      const records = await readSaved({ runtimeId: 'sillytavern', workId, sessionId });
      const snapshot = { workId, sessionId, metadata: records[0]?.chat_metadata, chat: records.slice(1) };
      nativeScope(snapshot);
      return snapshot;
    },
    /** Native-only receipt for the witnessed old chat after a delete/rename.
     * The native host still owns the document and exact target's policy. */
    async verifyNativeRetired({ snapshot }) { await verifiedRetired(snapshot); },
    async retired({ snapshot }) {
      const scope = await verifiedRetired(snapshot);
      const staged = service.stageRepair(scope, [], { retainedAssistantIds: [] });
      try { return service.retireScope(scope); }
      catch (retirementError) {
        if (staged.repairId !== null) {
          try { service.recordRepairFailure(scope, staged.repairId, retirementError); }
          catch (recordError) { retirementError.repairDiagnosticError = recordError; }
        }
        throw retirementError;
      }
    },
    async saved({ snapshot, completed = null }) {
      const scope = await verified(snapshot);
      const locations = locate(snapshot, scope, completed?.index ?? null);
      let completedAssistantId = null;
      if (completed) {
        if (!completed.scope || ['runtimeId', 'workId', 'sessionId', 'branchId'].some(key => completed.scope[key] !== scope[key])) {
          throw memoryError('ST_MEMORY_COMPLETION_MISMATCH', '正常完成凭据不匹配已保存原生scope');
        }
        const message = snapshot.chat[completed.index];
        if (!message || message.is_user || message.is_system || completed.identity !== completionIdentity(message, completed.index)) {
          throw memoryError('ST_MEMORY_COMPLETION_MISMATCH', '正常完成凭据不匹配已保存原生消息');
        }
        // Only an explicitly supplied, native-verified completion needs this new authorization gate.
        // Existing durable sources/repair remain on their original save lifecycle.
        const verifiedCompletionId = completionIdentity(message, completed.index, locations(message, completed.index).sourceId);
        const admitted = admitCompletion ? await admitCompletion(Object.freeze({
          scope: Object.freeze({ ...scope }), index: completed.index, identity: completed.identity,
        })) : true;
        if (typeof admitted !== 'boolean') throw memoryError('ST_MEMORY_COMPLETION_ADMISSION', '完成准入回调必须明确返回boolean');
        if (admitted) completedAssistantId = verifiedCompletionId;
      }
      if (repair.pending(scope).length) {
        // Record this verified save before attempting older repairs; a failed recovery must not lose a new deletion.
        service.stageRepair(scope, sourcesFor(snapshot, scope, [...service.confirmedIds(scope), ...(completedAssistantId ? [completedAssistantId] : [])], locations), {
          completedAssistantId, retainedAssistantIds: retainedCompletionIds(snapshot, locations), identityBindings: locations.identityBindings,
        });
        await recover(snapshot, scope, locations);
      }
      const ids = [...service.confirmedIds(scope), ...(completedAssistantId ? [completedAssistantId] : [])];
      return repair.synchronize(scope, sourcesFor(snapshot, scope, ids, locations), { completedAssistantId, retainedAssistantIds: retainedCompletionIds(snapshot, locations),
        identityBindings: locations.identityBindings });
    },
    async reconcile({ snapshot }) {
      const scope = nativeScope(snapshot);
      const locations = locate(snapshot, scope);
      return service.reconcileCurrent(scope, sourcesFor(snapshot, scope, service.confirmedIds(scope), locations), { retainedAssistantIds: retainedCompletionIds(snapshot, locations) });
    },
  };
}
