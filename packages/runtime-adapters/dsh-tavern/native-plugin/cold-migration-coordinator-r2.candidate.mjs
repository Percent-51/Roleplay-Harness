import { isDeepStrictEqual } from 'node:util';
import { createColdLegacyTimelineMigration } from './legacy-timeline-migration.candidate.mjs';
import { createSavedNativeBranchAdoption } from './saved-branch-adoption.candidate.mjs';

const fail = (code, message) => Object.assign(Error(message), { code });
const handshake = new Set(['getSessionPatchStatus', 'getSessionPatchClient', 'confirmSessionPatch']);
const prepareMethod = 'prepareLegacyTimelineMigration', commitMethod = 'commitLegacyTimelineMigration';

export function createColdMigrationCoordinator({ transition, initialize }) {
  const fixed = structuredClone(transition); let native, prepared = false, pending, completed, state = 'awaiting-native';
  const adopting = fixed.mode === 'adopt-saved-native-branch';
  if (fixed.mode !== undefined && !adopting) throw fail('DSHT_LEGACY_TIMELINE_CONFLICT', '未知冷迁移mode');
  if (adopting && (typeof fixed.nativeBranchId !== 'string' || !fixed.nativeBranchId.trim() || fixed.nativeBranchId === fixed.identity?.branchId))
    throw fail('DSHT_LEGACY_TIMELINE_CONFLICT', '已保存branch接纳需要准确新分支');
  function exact(input) {
    if (!isDeepStrictEqual(input?.identity, fixed.identity) || input?.operationId !== fixed.operationId || input?.mode !== fixed.mode || input?.nativeBranchId !== fixed.nativeBranchId)
      throw fail('DSHT_LEGACY_TIMELINE_CONFLICT', '冷迁移请求不属于本次固定准确对象');
  }
  function unoccupied() {
    if (!native) throw fail('DSHT_COLD_MIGRATION_PENDING', '原tavern迁移闭包尚未准备');
    if (native.hasLoadedSession(fixed.identity.sessionId))
      throw fail('DSHT_BUSY', '原Session或Agent已加载，不能冷迁移');
  }
  async function idle() {
    unoccupied();
    const chat = await native.readChat(fixed.identity.chatId);
    const activity = await native.activity(chat);
    unoccupied();
    if (activity?.busy || ['pending', 'running'].includes(activity?.phase) || activity?.queued)
      throw fail('DSHT_BUSY', '原后台任务或编辑队列尚未结束，不能冷迁移');
    return chat;
  }
  function verifyPrepared(chat) {
    const id = fixed.identity;
    if (!chat || chat.id !== id.chatId || chat.sessionId !== id.sessionId || chat.cardPath !== id.workId ||
        !['story', 'script'].includes(chat.mode) || chat.macroState?.userName !== id.playerName || chat.cardName !== id.narratorName)
      throw fail('DSHT_LEGACY_TIMELINE_CONFLICT', '原迁移对象身份已变化');
    const receipt = chat.roleplayHarnessTimelineMigration;
    if (receipt) {
      if (receipt.version !== 1 || receipt.operationId !== fixed.operationId || !isDeepStrictEqual(receipt.identity, id) || (adopting && receipt.kind !== fixed.mode) ||
          chat._storageRevision !== receipt.savedRevision || receipt.beforeRevision !== id.revision ||
          receipt.savedRevision !== id.revision + 1 || chat.timeline?.schemaVersion !== 1 || chat.timeline.branchId !== receipt.newBranchId)
        throw fail('DSHT_LEGACY_TIMELINE_CONFLICT', '持久见证不属于准确待恢复提交');
    } else if (chat._storageRevision !== id.revision || chat.timeline?.branchId !== (adopting ? fixed.nativeBranchId : id.branchId) || (adopting ? chat.timeline?.schemaVersion !== 1 : Number(chat.timeline?.schemaVersion) === 1))
      throw fail('DSHT_LEGACY_TIMELINE_CONFLICT', '旧branch或revision不再属于本次迁移');
  }
  return Object.freeze({
    get state() { return state; },
    bindNative(operations) {
      if (native) throw fail('DSHT_LEGACY_TIMELINE_CONFLICT', '不能替换已绑定的原tavern迁移闭包');
      native = operations; state = 'awaiting-commit';
    },
    assertAgentAdmission() {
      if (state !== 'ready') throw fail('DSHT_COLD_MIGRATION_PENDING', '冷迁移尚未就绪，原Agent创建或恢复已拒绝');
    },
    async dispatch(method, args, authority, serverTemplate, runOriginal) {
      if (method !== prepareMethod && method !== commitMethod) {
        if (state === 'ready' || handshake.has(method)) return runOriginal();
        throw fail('DSHT_COLD_MIGRATION_PENDING', '先完成明确的保数据冷迁移，再打开原作品');
      }
      if (serverTemplate || typeof authority?.origin !== 'string' || !authority.origin)
        throw fail('DSHT_AUTH', '冷迁移只接受原认证同源页面操作');
      exact(args);
      if (completed) return structuredClone(completed);
      if (pending) throw fail('DSHT_BUSY', '本次冷迁移提交仍在途');
      if (!native?.replacementAllowed()) throw fail('DSHT_SESSION_PATCH', '当前页面尚未完成原会话补丁握手');
      if (method === prepareMethod) {
        const chat = await idle(); verifyPrepared(chat); prepared = true;
        return { migration: { phase: 'prepared', identity: structuredClone(fixed.identity), operationId: fixed.operationId } };
      }
      if (!prepared) throw fail('DSHT_LEGACY_TIMELINE_CONFLICT', '先明确prepare再提交迁移');
      state = 'committing';
      const task = (async () => {
        const chat = await idle(); verifyPrepared(chat);
        let installed;
        const createMigration = adopting ? createSavedNativeBranchAdoption : createColdLegacyTimelineMigration;
        const migration = createMigration({ identity: fixed.identity, nativeBranchId: fixed.nativeBranchId,
          readChat: native.readChat, updateChat: native.updateChat, createStoryTimeline: native.createStoryTimeline,
          withMaintenance: async (_id, work) => { unoccupied(); return work(); },
          retireOldScope: async () => { unoccupied(); installed = await initialize(fixed); },
        });
        const result = await migration.migrate(fixed);
        if (!installed) throw fail('DSHT_COLD_MIGRATION_PENDING', '准确新host未安装，不能开放业务');
        completed = { migration: { ...result, bindingReady: true } }; state = 'ready';
        return structuredClone(completed);
      })();
      pending = task;
      try { return await task; }
      catch (error) { state = 'awaiting-commit'; throw error; }
      finally { if (pending === task) pending = undefined; }
    },
  });
}
