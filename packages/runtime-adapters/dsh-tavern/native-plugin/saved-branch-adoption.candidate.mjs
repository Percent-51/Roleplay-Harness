import { isDeepStrictEqual } from 'node:util';

const field = 'roleplayHarnessTimelineMigration';
const kind = 'adopt-saved-native-branch';
const assert = (ok, message) => { if (!ok) throw Object.assign(Error(message), { code: 'DSHT_LEGACY_TIMELINE_CONFLICT' }); };

/** Explicit cold adoption of a branch already saved by the original native
 * timeline. Never rewrites timeline, body, Session, or an existing binding. */
export function createSavedNativeBranchAdoption({ identity, nativeBranchId, readChat, updateChat, retireOldScope, withMaintenance }) {
  const fixed = structuredClone(identity);
  for (const key of ['chatId', 'sessionId', 'workId', 'branchId', 'playerName', 'narratorName'])
    assert(typeof fixed?.[key] === 'string' && fixed[key].length > 0, '需要准确旧绑定身份');
  assert(Number.isSafeInteger(fixed.revision) && fixed.revision >= 0, '需要准确当前Chat revision');
  assert(typeof nativeBranchId === 'string' && nativeBranchId.trim().length > 0 && nativeBranchId !== fixed.branchId,
    '需要已保存且不同于旧binding的准确原branch');
  function base(chat) {
    assert(chat && chat.id === fixed.chatId && chat.sessionId === fixed.sessionId && chat.cardPath === fixed.workId &&
      ['story', 'script'].includes(chat.mode) && chat.macroState?.userName === fixed.playerName && chat.cardName === fixed.narratorName &&
      chat.timeline?.schemaVersion === 1 && chat.timeline.branchId === nativeBranchId, '当前原Chat/分支不属于准确接纳请求');
  }
  function receipt(chat, operationId) {
    base(chat); const value = chat[field];
    assert(value?.version === 1 && value.kind === kind && value.operationId === operationId &&
      isDeepStrictEqual(value.identity, fixed) && value.beforeRevision === fixed.revision && value.savedRevision === fixed.revision + 1 &&
      chat._storageRevision === value.savedRevision && value.newBranchId === nativeBranchId, '已保存branch接纳见证缺失、异属或提交后对象变化');
    return value;
  }
  return Object.freeze({ async migrate(input) {
    assert(input?.mode === kind && input.nativeBranchId === nativeBranchId && isDeepStrictEqual(input.identity, fixed), '显式接纳请求不属于固定原对象');
    assert(typeof input.operationId === 'string' && input.operationId.trim().length > 0, '需要明确operationId');
    return withMaintenance(fixed.sessionId, async () => {
      let chat = await readChat(fixed.chatId); base(chat);
      if (chat[field]) receipt(chat, input.operationId);
      else {
        await updateChat(fixed.chatId, current => {
          base(current);
          assert(!current[field] && current._storageRevision === fixed.revision, '当前原revision已变化，不能接纳陈旧请求');
          return { ...current, [field]: { version: 1, kind, operationId: input.operationId, identity: structuredClone(fixed),
            beforeRevision: fixed.revision, savedRevision: fixed.revision + 1, newBranchId: nativeBranchId } };
        }, { source: 'conversation.saved-native-branch-adoption' });
        chat = await readChat(fixed.chatId);
      }
      const saved = receipt(chat, input.operationId);
      const oldScope = { runtimeId: 'dsh-tavern', workId: fixed.workId, sessionId: fixed.sessionId, branchId: fixed.branchId };
      await retireOldScope(oldScope);
      return { phase: 'native-saved-old-scope-retired', bindingReady: false,
        scope: { ...oldScope, branchId: nativeBranchId }, receipt: structuredClone(saved) };
    });
  } });
}
