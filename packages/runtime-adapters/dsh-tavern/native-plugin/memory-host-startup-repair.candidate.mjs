import { dirname, join, resolve, isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';

/** Only exact native null authorizes this temporary recovery scope. Its hooks
 * and database belong to the child fiber, never to the permanent parent. */
async function recoverMissingChats(ctx, memory, rows, storage, verify, plugin, options) {
  let applyFailure, cleanupFailure, completed = false;
  const defaultOpen = options.open ? null : (await import('../../../memory-service/index.mjs')).openMemoryService;
  const services = [];
  const guardedStorage = {
    async read(chatId) {
      const current = await storage.read(chatId);
      if (current === null) return null;
      const row = rows.find(item => item.chatId === chatId);
      verify(current?.chat, row);
      throw error('DSHT_MEMORY_BINDING_IDENTITY', '原Chat在启动恢复期间重现，不能据旧缺失回执撤权');
    },
  };
  function open(...args) {
    const service = (options.open || defaultOpen)(...args);
    const entry = { service, closed: false };
    services.push(entry);
    entry.close = (strict = false) => {
      try { service.close(); entry.closed = true; }
      // Preserve apply's primary Error even when its catch calls close.
      // The installer below always reports this recorded cleanup failure.
      catch (failure) { cleanupFailure = failure; if (strict) throw failure; }
    };
    return Object.defineProperty(Object.create(service), 'close', { value: entry.close });
  }
  const recovery = {
    inject: plugin.inject,
    async apply(child) {
      try {
        await plugin.apply(child, { ...memory, bindings: rows }, {
          ...options, open, storageFactory: () => guardedStorage,
          onBinding() { /* This is recovery only; no permanent host is published. */ },
        });
        completed = true;
      } catch (failure) { applyFailure = failure; }
    },
  };
  const scope = ctx.plugin(recovery);
  try { await scope; }
  catch (failure) { applyFailure ??= failure; }
  finally {
    try { await scope.dispose(); }
    catch (failure) { cleanupFailure ??= failure; }
    // The original effect may fail before close; call only unclosed services.
    // A close error is not silently retried or erased by a second close.
    if (!cleanupFailure) for (const entry of services) if (!entry.closed) {
      entry.close(); if (cleanupFailure) break;
    }
  }
  const failure = applyFailure || cleanupFailure;
  if (failure) {
    if (cleanupFailure) {
      if (cleanupFailure !== failure) failure.nativeMemoryRepairCleanupError = cleanupFailure;
      failure.retryNativeMemoryRepairCleanup = () => {
        for (const entry of services) if (!entry.closed) entry.close(true);
      };
    }
    throw failure;
  }
  if (!completed) throw error('DSHT_MEMORY_RECOVERY_SCOPE', '原记忆恢复插件未完成启动');
}

const error = (code, message) => Object.assign(new Error(message), { code });
const fields = (value, keys) => value && !Array.isArray(value) &&
  Object.keys(value).sort().join(',') === [...keys].sort().join(',');
const text = value => typeof value === 'string' && value.trim().length > 0;

/** Same native ctx and the existing plugin/binding. This uninstalled helper
 * does not declare the complete host contract: its real mutation/final-save
 * callers still have to be installed before version 1 may be exported. */
export async function installNativeMemoryHost(ctx, config, dependencies = {}) {
  // Off has no new context, root, source, import, DB or service precondition.
  const memory = config?.memory;
  if (memory === undefined) return null;
  if (memory?.enabled === false) {
    if (!fields(memory, ['enabled'])) throw error('DSHT_MEMORY_CONFIG', '关闭记忆只接受enabled:false');
    return null;
  }
  if (!fields(memory, ['enabled', 'audience', 'sourceRoot', 'dataRoot', 'path', 'bindings']) ||
      memory.enabled !== true || memory.audience !== 'public-narrative' ||
      !Array.isArray(memory.bindings) || memory.bindings.length === 0)
    throw error('DSHT_MEMORY_CONFIG', '需要准确同native bridge的public-narrative记忆配置');
  if (typeof config.workspaceRoot !== 'string' || typeof memory.sourceRoot !== 'string' ||
      typeof memory.dataRoot !== 'string' || typeof memory.path !== 'string' ||
      !isAbsolute(config.workspaceRoot) || !isAbsolute(memory.sourceRoot))
    throw error('DSHT_MEMORY_CONFIG', '需要已核受管理workspaceRoot和固定sourceRoot');
  const instanceRoot = dirname(resolve(config.workspaceRoot));
  if (resolve(memory.dataRoot) !== join(instanceRoot, 'home', 'profile-data', 'tavern', 'data') ||
      resolve(memory.path) !== join(instanceRoot, 'control', 'memory.sqlite'))
    throw error('DSHT_MEMORY_CONFIG', '记忆只使用同原生实例dataRoot和control/memory.sqlite');
  const rows = [], ids = new Set();
  for (const row of memory.bindings) {
    if (!fields(row, ['scope', 'chatId', 'playerName', 'narratorName']) ||
        !fields(row.scope, ['runtimeId', 'workId', 'sessionId', 'branchId']) ||
        row.scope.runtimeId !== 'dsh-tavern' ||
        !['workId', 'sessionId', 'branchId'].every(key => text(row.scope[key])) ||
        !['chatId', 'playerName', 'narratorName'].every(key => text(row[key])) || ids.has(row.scope.sessionId))
      throw error('DSHT_MEMORY_BINDING', '需要唯一准确Chat/Session/作品/分支与发言人绑定');
    ids.add(row.scope.sessionId);
    rows.push(Object.freeze({ ...row, scope: Object.freeze({ ...row.scope }) }));
  }
  const storage = dependencies.storageFactory ? dependencies.storageFactory() :
    (await import(pathToFileURL(join(memory.sourceRoot, 'tavern-plugin/lib/domain/native-conversation-storage.js')).href))
      .createNativeConversationStorage({ dataRoot: memory.dataRoot });
  const bySession = new Map(rows.map(row => [row.scope.sessionId, row]));
  const read = async row => (await storage.read(row.chatId))?.chat ?? null;
  function verify(chat, row) {
    if (!chat || chat.sessionId !== row.scope.sessionId || chat.cardPath !== row.scope.workId ||
        chat.timeline?.branchId !== row.scope.branchId || !['story', 'script'].includes(chat.mode))
      throw error('DSHT_MEMORY_BINDING_IDENTITY', '原Chat的Session/作品/分支或游玩模式与配置不符');
    if (chat.macroState?.userName !== row.playerName || chat.cardName !== row.narratorName)
      throw error('DSHT_MEMORY_BINDING_SPEAKER', '记忆发言人须与原Chat玩家宏及人物名完全一致');
  }
  // Existing identities/read errors still stop before any database opens.
  // Only the original storage's exact null denotes a confirmed missing Chat.
  const missing = [];
  for (const row of rows) {
    const current = await storage.read(row.chatId);
    if (current === null) missing.push(row);
    else verify(current?.chat, row);
  }
  if (missing.length) {
    const plugin = await (dependencies.loadPlugin || (() => import('../../../memory-service/dsh-tavern/plugin.mjs')))();
    await recoverMissingChats(ctx, memory, missing, storage, verify, plugin, dependencies.pluginOptions ?? {});
    verify(null, missing[0]); // Recovery does not make an absent Chat playable.
  }
  let binding;
  const plugin = await (dependencies.loadPlugin || (() => import('../../../memory-service/dsh-tavern/plugin.mjs')))();
  await plugin.apply(ctx, { ...memory, bindings: rows }, {
    ...(dependencies.pluginOptions ?? {}), storageFactory: () => storage,
    onBinding(received) {
      if (binding) throw error('DSHT_MEMORY_BINDING_DUPLICATE', '同native ctx不能装配第二个记忆binding');
      binding = received;
    },
  });
  if (!binding) throw error('DSHT_MEMORY_BINDING_MISSING', '原记忆插件没有交唯一binding');
  async function afterNativeSave(session) {
    const row = bySession.get(session?.id); if (!row) return null;
    const chat = await read(row);
    if (!chat) return binding.retire(session.id); // Original storage confirms absence, not an accepted delete request.
    try { verify(chat, row); }
    catch (failure) { await binding.retire(session.id); throw failure; }
    return binding.sync(session); // Its original flush/provenance/eligibility gate is retained.
  }
  async function deleted(chatId) {
    const row = rows.find(item => item.chatId === chatId); if (!row) return null;
    if (await read(row)) throw error('DSHT_MEMORY_DELETE_NOT_CONFIRMED', '原Chat仍存在，不能将删除请求当作记忆撤权完成');
    return binding.retire(row.scope.sessionId);
  }
  async function drain() {
    const outcomes = await binding.drain();
    const failure = outcomes.find(outcome => outcome.status === 'rejected');
    if (failure) throw failure.reason;
    return outcomes;
  }
  return Object.freeze({
    afterNativeSave, deleted, drain,
    scope: session => binding.scope(session),
    async finalize(session, { save, detach }) {
      await save(session); await afterNativeSave(session); await drain();
      return detach();
    },
  });
}
