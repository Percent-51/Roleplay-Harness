import { appendMemoryPacket, memoryError, scopeKey } from '../index.mjs';
import { createRepairCoordinator } from '../repair-identity.candidate.mjs';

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
export function createSillyTavernMemory({ enabled = false, service, readSaved, audience = 'unknown', sourceAnchors = [] } = {}) {
  if (!enabled) return { enabled: false, async saved() {}, async reconcile() {}, async prepare({ messages }) { return messages; } };
  if (!['unknown', 'public-narrative'].includes(audience) || typeof readSaved !== 'function') {
    throw memoryError('ST_MEMORY_BINDING', '需要明确受众与原生读回接口');
  }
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
  async function verified(snapshot) {
    const scope = nativeScope(snapshot);
    const records = await readSaved(scope);
    if (!Array.isArray(records) || JSON.stringify(records[0]?.chat_metadata) !== JSON.stringify(snapshot.metadata) ||
        JSON.stringify(records.slice(1)) !== JSON.stringify(snapshot.chat)) {
      throw memoryError('ST_MEMORY_SAVE_MISMATCH', '原生JSONL读回与保存快照不一致');
    }
    return scope;
  }
  async function recover(snapshot, scope, locations = locate(snapshot, scope)) {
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
    await repair.resolve(scope, currentSources(snapshot, ids, audience, locations), {
      completedAssistantIds: [...completed], repairIds: pending.map(p => p.repairId), retainedAssistantIds: [...ids],
    });
  }
  return {
    enabled: true,
    async beforeRetire({ workId, sessionId }) {
      const records = await readSaved({ runtimeId: 'sillytavern', workId, sessionId });
      const snapshot = { workId, sessionId, metadata: records[0]?.chat_metadata, chat: records.slice(1) };
      nativeScope(snapshot);
      return snapshot;
    },
    async retired({ snapshot }) {
      const scope = nativeScope(snapshot);
      try { await readSaved(scope); }
      catch (error) {
        if (error.code === 'ENOENT') {
          const staged = service.stageRepair(scope, [], { retainedAssistantIds: [] });
          try { return service.retireScope(scope); }
          catch (retirementError) {
            if (staged.repairId !== null) {
              try { service.recordRepairFailure(scope, staged.repairId, retirementError); }
              catch (recordError) { retirementError.repairDiagnosticError = recordError; }
            }
            throw retirementError;
          }
        }
        throw error;
      }
      throw memoryError('ST_MEMORY_RETIRE_NOT_CONFIRMED', '原生会话仍存在，不能确认删除或改名');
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
        completedAssistantId = completionIdentity(message, completed.index, locations(message, completed.index).sourceId);
      }
      if (repair.pending(scope).length) {
        // Record this verified save before attempting older repairs; a failed recovery must not lose a new deletion.
        service.stageRepair(scope, currentSources(snapshot, [...service.confirmedIds(scope), ...(completedAssistantId ? [completedAssistantId] : [])], audience, locations), {
          completedAssistantId, retainedAssistantIds: retainedCompletionIds(snapshot, locations), identityBindings: locations.identityBindings,
        });
        await recover(snapshot, scope, locations);
      }
      const ids = [...service.confirmedIds(scope), ...(completedAssistantId ? [completedAssistantId] : [])];
      return repair.synchronize(scope, currentSources(snapshot, ids, audience, locations), { completedAssistantId, retainedAssistantIds: retainedCompletionIds(snapshot, locations),
        identityBindings: locations.identityBindings });
    },
    async reconcile({ snapshot }) {
      const scope = nativeScope(snapshot);
      const locations = locate(snapshot, scope);
      return service.reconcileCurrent(scope, currentSources(snapshot, service.confirmedIds(scope), audience, locations), { retainedAssistantIds: retainedCompletionIds(snapshot, locations) });
    },
    async prepare({ snapshot, messages, query }) {
      const scope = nativeScope(snapshot);
      const records = await readSaved(scope);
      if (records[0]?.chat_metadata?.integrity !== scope.branchId) throw memoryError('ST_MEMORY_SAVE_MISMATCH', '原生分支身份已改变');
      // Validate the live identity before any repair/sync can change the DB.
      locate(snapshot, scope);
      const saved = { ...snapshot, metadata: records[0].chat_metadata, chat: records.slice(1) };
      const beforeRecoveryLocations = locate(saved, scope);
      if (beforeRecoveryLocations.identityBindings || repair.pending(scope).length) {
        // Current deletion facts and a first hidden locator must survive even
        // if an older source repair fails. Stage only the native-store image.
        service.stageRepair(scope, currentSources(saved, service.confirmedIds(scope), audience, beforeRecoveryLocations), {
          retainedAssistantIds: retainedCompletionIds(saved, beforeRecoveryLocations),
          identityBindings: beforeRecoveryLocations.identityBindings,
        });
      }
      await recover(saved, scope, beforeRecoveryLocations);
      const savedLocations = locate(saved, scope);
      // Persist location-only changes from the actual native store. This does
      // not grant completions or project an unsaved browser edit into memory.
      await repair.synchronize(scope, currentSources(saved, service.confirmedIds(scope), audience, savedLocations), {
        retainedAssistantIds: retainedCompletionIds(saved, savedLocations),
        identityBindings: savedLocations.identityBindings,
      });
      const locations = locate(snapshot, scope);
      service.reconcileCurrent(scope, currentSources(snapshot, service.confirmedIds(scope), audience, locations), { retainedAssistantIds: retainedCompletionIds(snapshot, locations) });
      if (audience !== 'public-narrative') return messages;
      return appendMemoryPacket(messages, service.search(scope, { query, audience }));
    },
  };
}
