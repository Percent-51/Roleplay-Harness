import { isDeepStrictEqual } from 'node:util';
import { memoryError, scopeKey } from '../../../memory-service/index.mjs';
import { projectSavedSession } from '../../../memory-service/dsh-tavern/index-completion-admission-r2.candidate.mjs';

/** A readonly view of existing admitted sources. The installer supplies its
 * SAME native storage and memory service, never another DB or binding. */
export function createNativeCurrentSourcesReader({ ctx, bindings, storage, service }) {
  return async scope => {
    const row = bindings.find(row => scopeKey(row.scope) === scopeKey(scope));
    if (!row) throw memoryError('MEMORY_BINDING', '来源读取不属于本host准确范围');
    const sessions = ctx.get('sessions'), live = sessions.get(scope.sessionId);
    const before = live?.snapshotEvents();
    const nativeStorage = storage();
    const saved = await nativeStorage.read(row.chatId);
    if (saved === null) return [];
    const chat = saved?.chat;
    if (!chat || chat.sessionId !== scope.sessionId || chat.cardPath !== scope.workId || chat.timeline?.branchId !== scope.branchId
      || !['story', 'script'].includes(chat.mode) || chat.macroState?.userName !== row.playerName || chat.cardName !== row.narratorName)
      throw memoryError('MEMORY_BINDING', '来源读取需要同原Chat/作品/分支及发言人');
    const snapshotId = saved.native?.view?.snapshotCursor?.snapshotId;
    if (typeof nativeStorage.readRevisionMetadata !== 'function' || typeof snapshotId !== 'string' || !snapshotId
      || !Number.isSafeInteger(saved.revision))
      throw memoryError('MEMORY_CONTROL_BINDING', '来源读取需要原native Chat head及当前提交修订接口');
    let session = live, snapshot, header, inheritedEventCount;
    if (!session) {
      const persistence = ctx.get('sessionPersistence');
      if (!persistence?.open) throw memoryError('MEMORY_CONTROL_BINDING', 'cold来源读取需要同原host持久化读者');
      const reader = await persistence.open(scope.sessionId, 'read');
      let primary;
      try { snapshot = await reader.read(); header = structuredClone(reader.header); inheritedEventCount = reader.inheritedEventCount; }
      catch (error) { primary = error; throw error; }
      finally {
        try { await reader.close(); }
        catch (cleanup) { if (primary) primary.nativeSourceReaderCleanupError = cleanup; else throw cleanup; }
      }
      // Keep the original cold Chat recheck after archive read/close.
      const latest = await nativeStorage.read(row.chatId);
      if (!isDeepStrictEqual(saved, latest) || sessions.get(scope.sessionId))
        throw memoryError('MEMORY_NATIVE_SOURCE_CHANGED', '原Chat或Session已在来源读取期间改变，请读取当前版本');
    }
    // A live Session cannot witness the independent Chat commit. Use the
    // SAME original storage's current-head API, after materialization/waits.
    const latest = await nativeStorage.readRevisionMetadata(row.chatId);
    if (latest?.revision !== saved.revision || latest?.stamp !== 'native:' + snapshotId)
      throw memoryError('MEMORY_NATIVE_SOURCE_CHANGED', '原Chat提交修订已在来源读取期间改变，请读取当前版本');
    // No asynchronous gap between this owner/events check and projection.
    if (live ? sessions.get(scope.sessionId) !== live || !isDeepStrictEqual(before, live.snapshotEvents()) : sessions.get(scope.sessionId))
      throw memoryError('MEMORY_NATIVE_SOURCE_CHANGED', '来源读取期间原Session已改变，请读取当前版本');
    if (!session) {
      session = sessions.prepare(scope.sessionId, { seed: snapshot.events, meta: header,
        inheritedEventCount, eventState: snapshot.eventState });
    }
    const current = projectSavedSession(session, { audience: 'public-narrative', playerName: row.playerName, narratorName: row.narratorName, chat });
    const memory = service();
    if (memory.pendingRepairs(scope).length) throw memoryError('MEMORY_REPAIR_REQUIRED', '当前范围记忆同步待修复，请先完成原保存恢复');
    const confirmed = new Set(memory.confirmedIds(scope)), currentById = new Map(current.sources.map(source => [source.sourceId, source]));
    return memory.history(scope).filter(item => {
      if (!item.active || item.audience !== 'public-narrative' || !confirmed.has(item.provenance?.completionId)) return false;
      const expected = currentById.get(item.sourceId);
      return expected && ['sourceId', 'text', 'speaker', 'kind', 'audience', 'order'].every(key => item[key] === expected[key])
        && isDeepStrictEqual(item.provenance, expected.provenance);
    }).sort((left, right) => left.order - right.order || left.sourceId.localeCompare(right.sourceId));
  };
}
