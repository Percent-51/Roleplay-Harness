import { isDeepStrictEqual } from 'node:util';

const FIELD = 'roleplayHarnessTimelineMigration';
const failure = (code, message) => Object.assign(new Error(message), { code });
const assert = (condition, message) => {
  if (!condition) throw failure('DSHT_LEGACY_TIMELINE_CONFLICT', message);
};
const business = chat => {
  const { timeline, _storageRevision, updatedAt, [FIELD]: migration, ...rest } = chat;
  return rest;
};

/** Cold, uninstalled transition only. Original realm supplies its authenticated
 * caller, exclusive maintenance gate and ChatWrites.update. Never use against
 * a running driver that did not install this boundary before startup. */
export function createColdLegacyTimelineMigration({ identity, readChat, updateChat, createStoryTimeline,
  retireOldScope, withMaintenance }) {
  const fixed = structuredClone(identity);
  for (const key of ['chatId', 'sessionId', 'workId', 'branchId', 'playerName', 'narratorName'])
    assert(typeof fixed[key] === 'string' && fixed[key].length > 0, '需要准确旧对象身份');
  assert(Number.isSafeInteger(fixed.revision) && fixed.revision >= 0, '需要准确原revision');
  const oldScope = Object.freeze({ runtimeId: 'dsh-tavern', workId: fixed.workId,
    sessionId: fixed.sessionId, branchId: fixed.branchId });
  function verifyBase(chat) {
    assert(chat && chat.id === fixed.chatId && chat.sessionId === fixed.sessionId && chat.cardPath === fixed.workId &&
      ['story', 'script'].includes(chat.mode) && chat.macroState?.userName === fixed.playerName &&
      chat.cardName === fixed.narratorName, 'Chat/Session/作品/模式或发言人已改变');
  }
  function verifyReceipt(chat, operationId) {
    verifyBase(chat);
    const receipt = chat[FIELD];
    assert(receipt && receipt.version === 1 && receipt.operationId === operationId &&
      isDeepStrictEqual(receipt.identity, fixed) && receipt.beforeRevision === fixed.revision &&
      receipt.savedRevision === fixed.revision + 1 && chat._storageRevision === receipt.savedRevision &&
      chat.timeline?.schemaVersion === 1 && receipt.newBranchId === chat.timeline.branchId &&
      receipt.newBranchId !== fixed.branchId, '持久迁移见证缺失、异属或迁移后对象又改变');
    return receipt;
  }
  return Object.freeze({
    async migrate(input) {
      assert(isDeepStrictEqual(input?.identity, fixed), '显式请求不属于固定准确旧对象');
      assert(typeof input.operationId === 'string' && input.operationId.trim().length > 0, '需要明确operationId');
      return withMaintenance(fixed.sessionId, async () => {
        let current = await readChat(fixed.chatId); verifyBase(current);
        if (current[FIELD]) verifyReceipt(current, input.operationId);
        else {
          await updateChat(fixed.chatId, chat => {
            verifyBase(chat);
            assert(!chat[FIELD] && chat._storageRevision === fixed.revision &&
              chat.timeline?.branchId === fixed.branchId && Number(chat.timeline?.schemaVersion) !== 1,
            '原timeline/revision已改变，不能用陈旧请求迁移');
            const prepared = createStoryTimeline().apply({ chat, intent: { kind: 'ensure' } }).chat;
            assert(isDeepStrictEqual(business(prepared), business(chat)), '原timeline迁移意外改变业务字段');
            assert(prepared.timeline?.schemaVersion === 1 && prepared.timeline.branchId &&
              prepared.timeline.branchId !== fixed.branchId, '原timeline未产生准确新分支');
            return { ...prepared, [FIELD]: { version: 1, operationId: input.operationId,
              identity: structuredClone(fixed), beforeRevision: fixed.revision,
              savedRevision: fixed.revision + 1, newBranchId: prepared.timeline.branchId } };
          }, { source: 'conversation.timeline-migration' });
          current = await readChat(fixed.chatId);
        }
        const receipt = verifyReceipt(current, input.operationId);
        await retireOldScope(oldScope);
        // No automatic installation/config mutation: old packet/queue disposal
        // and unique new binding ownership belong to the cold entry integration.
        return { phase: 'native-saved-old-scope-retired', bindingReady: false,
          scope: { ...oldScope, branchId: receipt.newBranchId }, receipt: structuredClone(receipt) };
      });
    },
  });
}
