import { isDeepStrictEqual } from 'node:util';
import { join, dirname, resolve, isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';
import { installNativeMemoryHost } from './memory-host-final-writer-r2.candidate.mjs';

const fail = message => Object.assign(Error(message), { code: 'DSHT_LEGACY_TIMELINE_CONFLICT' });
const installations = new WeakMap();
const fields = (value, keys) => value && !Array.isArray(value) &&
  Object.keys(value).sort().join(',') === [...keys].sort().join(',');

async function recoverOldBinding(ctx, plugin, config, storage, options) {
  const services = [];
  let primary, cleanup, completed = false;
  const defaultOpen = options.open ? null : (await import('../../../memory-service/index.mjs')).openMemoryService;
  const open = (...args) => {
    const service = (options.open || defaultOpen)(...args);
    const entry = { service, closed: false };
    services.push(entry);
    entry.close = strict => {
      try { service.close(); entry.closed = true; }
      catch (error) { cleanup = error; if (strict) throw error; }
    };
    return Object.defineProperty(Object.create(service), 'close', { value: () => entry.close(false) });
  };
  const scope = ctx.plugin({ inject: plugin.inject, async apply(child) {
    try {
      await plugin.apply(child, config, { ...options, open, storageFactory: () => storage,
        onBinding() { /* Temporary old-scope recovery, never publish a host. */ } });
      completed = true;
    } catch (error) { primary = error; }
  } });
  try { await scope; } catch (error) { primary ??= error; }
  finally {
    try { await scope.dispose(); } catch (error) { cleanup ??= error; }
    if (!cleanup) for (const entry of services) if (!entry.closed) {
      entry.close(false); if (cleanup) break;
    }
  }
  const error = primary || cleanup;
  if (error) {
    if (cleanup) {
      if (cleanup !== error) error.nativeMemoryMigrationCleanupError = cleanup;
      error.retryNativeMemoryMigrationCleanup = () => {
        for (const entry of services) if (!entry.closed) entry.close(true);
      };
    }
    throw error;
  }
  if (!completed) throw fail('旧binding临时恢复没有完成');
}

/** Explicit cold initialization only, after original authenticated migration
 * persisted its witness. Does not write Chat or operate any existing host. */
export async function installMigratedNativeMemoryHost(ctx, config, transition, dependencies = {}) {
  if (typeof transition?.operationId !== 'string' || transition.operationId.trim().length === 0)
    throw fail('冷迁移初始化需要明确非空字符串operationId');
  const prior = installations.get(ctx);
  if (prior) throw prior.error ?? fail('同ctx迁移初始化已在途或完成，不能装第二binding');
  installations.set(ctx, { status: 'installing' });
  try {
    const result = await installCold(ctx, config, transition, dependencies);
    installations.set(ctx, { status: 'complete' });
    return result;
  } catch (error) {
    if (error.retryNativeMemoryMigrationCleanup) {
      const retry = error.retryNativeMemoryMigrationCleanup;
      installations.set(ctx, { status: 'cleanup-required', error });
      error.retryNativeMemoryMigrationCleanup = async () => {
        await retry();
        if (installations.get(ctx)?.error === error) installations.delete(ctx);
      };
    } else installations.delete(ctx);
    throw error;
  }
}

async function installCold(ctx, config, transition, dependencies) {
  const row = config?.memory?.bindings?.[0], identity = transition?.identity;
  if (!fields(config?.memory, ['enabled', 'audience', 'sourceRoot', 'dataRoot', 'path', 'bindings']) ||
      config?.memory?.enabled !== true || !Array.isArray(config.memory.bindings) || config.memory.bindings.length !== 1 || !identity ||
      !fields(row, ['scope', 'chatId', 'playerName', 'narratorName']) ||
      !fields(row.scope, ['runtimeId', 'workId', 'sessionId', 'branchId']) ||
      row.chatId !== identity.chatId || row.scope.runtimeId !== 'dsh-tavern' ||
      row.scope.workId !== identity.workId || row.scope.sessionId !== identity.sessionId ||
      row.scope.branchId !== identity.branchId || row.playerName !== identity.playerName || row.narratorName !== identity.narratorName)
    throw fail('冷迁移初始化须明确唯一准确旧绑定及迁移请求');
  if (config.memory.audience !== 'public-narrative' || typeof config.workspaceRoot !== 'string' ||
      !isAbsolute(config.workspaceRoot) || typeof config.memory.sourceRoot !== 'string' || !isAbsolute(config.memory.sourceRoot) ||
      typeof config.memory.dataRoot !== 'string' || typeof config.memory.path !== 'string' ||
      resolve(config.memory.dataRoot) !== join(dirname(resolve(config.workspaceRoot)), 'home/profile-data/tavern/data') ||
      resolve(config.memory.path) !== join(dirname(resolve(config.workspaceRoot)), 'control/memory.sqlite'))
    throw fail('冷迁移撤权只能使用同准确实例原dataRoot和memory.sqlite');
  if (ctx.get('roleplayHarnessNativeMemoryHost')) throw fail('同ctx已经发布原memory host，禁止热迁移');
  if (ctx.get('sessions')?.get(identity.sessionId) || ctx.get('agents')?.get(identity.sessionId))
    throw fail('原Session或Agent已加载，不能在活对象安装冷迁移过渡');
  const storage = dependencies.storageFactory ? dependencies.storageFactory() :
    (await import(pathToFileURL(join(config.memory.sourceRoot, 'tavern-plugin/lib/domain/native-conversation-storage.js')).href))
      .createNativeConversationStorage({ dataRoot: config.memory.dataRoot });
  let expected;
  const guardedStorage = { async read(chatId) {
    if (chatId !== row.chatId) throw fail('临时撤权只可读取准确迁移Chat');
    const current = await storage.read(chatId);
    if (!expected || !isDeepStrictEqual(current?.chat, expected)) throw fail('原迁移Chat在撤权或安装前已改变');
    return current;
  } };
  const current = await storage.read(row.chatId), chat = current?.chat, receipt = chat?.roleplayHarnessTimelineMigration;
  if (!chat || chat.id !== identity.chatId || chat.sessionId !== identity.sessionId || chat.cardPath !== identity.workId ||
      !['story', 'script'].includes(chat.mode) || chat.macroState?.userName !== identity.playerName || chat.cardName !== identity.narratorName ||
      !receipt || receipt.version !== 1 || receipt.operationId !== transition.operationId || !isDeepStrictEqual(receipt.identity, identity) ||
      !Number.isSafeInteger(identity.revision) || identity.revision < 0 || receipt.beforeRevision !== identity.revision ||
      receipt.savedRevision !== identity.revision + 1 || !Number.isSafeInteger(chat._storageRevision) || chat._storageRevision < receipt.savedRevision ||
      chat.timeline?.schemaVersion !== 1 || typeof receipt.newBranchId !== 'string' || !receipt.newBranchId ||
      receipt.newBranchId === identity.branchId || chat.timeline.branchId !== receipt.newBranchId)
    throw fail('原迁移见证缺失或当前Chat/作品/分支不属该次迁移');
  // Later legitimate saves may advance Chat revision. Keep the exact durable
  // migration witness and branch; never accept a different branch or identity.
  expected = structuredClone(chat);
  const migrated = { scope: { ...row.scope, branchId: receipt.newBranchId }, receipt };
  const plugin = await (dependencies.loadPlugin || (() => import('../../../memory-service/dsh-tavern/plugin.mjs')))();
  await recoverOldBinding(ctx, plugin, config.memory, guardedStorage, dependencies.pluginOptions ?? {});
  await guardedStorage.read(row.chatId);
  const effectiveConfig = { ...config, memory: { ...config.memory,
    bindings: [{ ...row, scope: { ...migrated.scope } }] } };
  let host, installError;
  // Own any partially installed hooks in a child scope. A failed permanent
  // install must be disposed before an explicit retry can open the DB again.
  const permanent = ctx.plugin({ inject: ['sessions', 'agents', 'llm'], async apply(child) {
    try {
      host = await (dependencies.installPermanent || installNativeMemoryHost)(child, effectiveConfig,
        // Future legitimate mutations use native identity checks, not the frozen startup Chat.
        { ...dependencies, storageFactory: () => storage });
    } catch (error) { installError = error; }
  } });
  try { await permanent; } catch (error) { installError ??= error; }
  if (!host || installError) {
    const error = installError || fail('准确新binding没有返回host');
    try { await permanent.dispose(); }
    catch (cleanup) {
      error.nativeMemoryMigrationCleanupError = cleanup;
      error.retryNativeMemoryMigrationCleanup = () => permanent.dispose();
    }
    throw error;
  }
  return { host, scope: migrated.scope, receipt: migrated.receipt };
}
