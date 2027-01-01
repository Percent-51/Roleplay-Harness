import { isDeepStrictEqual } from 'node:util';

const fail = (code, message) => Object.assign(Error(message), { code });
const handshakes = new Set(['getSessionPatchStatus', 'getSessionPatchClient', 'confirmSessionPatch']);
const prepare = 'prepareNativeTimelineReopen', commit = 'commitNativeTimelineReopen';
export function createPersistedBranchReopenCoordinator({ transition, initialize }) {
  const fixed = structuredClone(transition), id = fixed?.identity;
  const conflict = message => fail('DSHT_PERSISTED_REOPEN_CONFLICT', message);
  if (fixed?.mode !== 'reopen-persisted-native-branch' ||
      !['adopt-saved-native-branch', 'legacy-timeline-migration'].includes(fixed.witnessKind) ||
      typeof fixed.operationId !== 'string' || !fixed.operationId.trim() ||
      typeof fixed.nativeBranchId !== 'string' || !fixed.nativeBranchId.trim() ||
      !id || !Number.isSafeInteger(id.revision) || id.revision < 0 ||
      ['chatId', 'sessionId', 'workId', 'branchId', 'playerName', 'narratorName'].some(key => typeof id[key] !== 'string' || !id[key]) ||
      fixed.nativeBranchId === id.branchId)
    throw conflict('普通冷重开需要准确原迁移身份、operation和持久新branch');
  let native, prepared, pending, complete, state = 'awaiting-native';
  function unoccupied() {
    if (!native) throw fail('DSHT_COLD_MIGRATION_PENDING', '原tavern冷重开闭包尚未准备');
    if (native.hasLoadedSession(id.sessionId)) throw fail('DSHT_BUSY', '原Session或Agent已加载，不能冷重开绑定');
  }
  async function read() {
    unoccupied();
    const chat = await native.readChat(id.chatId), activity = await native.activity(chat);
    unoccupied();
    if (activity?.busy || ['pending', 'running'].includes(activity?.phase) || activity?.queued)
      throw fail('DSHT_BUSY', '原后台或编辑队列未结束，不能冷重开');
    const witness = chat?.roleplayHarnessTimelineMigration;
    if (!chat || chat.id !== id.chatId || chat.sessionId !== id.sessionId || chat.cardPath !== id.workId ||
        !['story', 'script'].includes(chat.mode) || chat.macroState?.userName !== id.playerName || chat.cardName !== id.narratorName ||
        !witness || witness.version !== 1 || witness.operationId !== fixed.operationId || !isDeepStrictEqual(witness.identity, id) ||
        witness.beforeRevision !== id.revision || witness.savedRevision !== id.revision + 1 ||
        witness.newBranchId !== fixed.nativeBranchId || chat.timeline?.schemaVersion !== 1 || chat.timeline.branchId !== fixed.nativeBranchId ||
        !Number.isSafeInteger(chat._storageRevision) || chat._storageRevision < witness.savedRevision ||
        (fixed.witnessKind === 'adopt-saved-native-branch' ? witness.kind !== fixed.witnessKind : witness.kind !== undefined))
      throw conflict('持久见证或当前Chat身份/branch/revision不属于本次普通重开');
    return chat;
  }
  return Object.freeze({
    get state() { return state; },
    bindNative(operations) {
      if (native) throw conflict('冷重开不能替换原tavern闭包');
      native = operations; state = 'awaiting-commit';
    },
    assertAgentAdmission() {
      if (state !== 'ready') throw fail('DSHT_COLD_MIGRATION_PENDING', '原持久见证冷重开尚未就绪');
    },
    async dispatch(method, args, authority, serverTemplate, original) {
      if (method !== prepare && method !== commit) {
        if (state === 'ready' || handshakes.has(method)) return original();
        throw fail('DSHT_COLD_MIGRATION_PENDING', '先完成持久见证冷重开，再打开原作品');
      }
      if (serverTemplate || typeof authority?.origin !== 'string' || !authority.origin)
        throw fail('DSHT_AUTH', '冷重开只接受原认证同源页面');
      const { _sessionPatchPage, ...request } = args || {};
      if (!isDeepStrictEqual(request, fixed)) throw conflict('请求不属于准确原持久见证冷重开');
      if (complete) return structuredClone(complete);
      if (pending) throw fail('DSHT_BUSY', '原持久见证冷重开仍在途');
      if (!native?.replacementAllowed()) throw fail('DSHT_SESSION_PATCH', '当前page尚未完成原补丁握手');
      if (method === prepare) {
        prepared = structuredClone(await read());
        return { reopen: { phase: 'prepared', identity: structuredClone(id), currentRevision: prepared._storageRevision,
          nativeBranchId: fixed.nativeBranchId, operationId: fixed.operationId } };
      }
      if (!prepared) throw conflict('请先明确prepare普通冷重开');
      state = 'committing';
      const task = (async () => {
        const current = await read();
        if (!isDeepStrictEqual(current, prepared)) throw conflict('prepare后当前原Chat已改变，请重新prepare');
        const host = await initialize(fixed);
        if (!host) throw fail('DSHT_COLD_MIGRATION_PENDING', '准确新host未发布，不能开放业务');
        complete = { reopen: { phase: 'ready', bindingReady: true, identity: structuredClone(id),
          nativeBranchId: fixed.nativeBranchId, currentRevision: current._storageRevision, operationId: fixed.operationId } };
        state = 'ready'; return structuredClone(complete);
      })();
      pending = task;
      try { return await task; }
      catch (error) { state = 'awaiting-commit'; throw error; }
      finally { if (pending === task) pending = undefined; }
    },
  });
}
