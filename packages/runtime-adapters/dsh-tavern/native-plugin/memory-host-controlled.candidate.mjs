import { createRequire } from 'node:module';
import { join, isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { memoryError, openMemoryService } from '../../../memory-service/index.mjs';
import { createDeferredMemoryService } from '../../../memory-service/deferred-service.candidate.mjs';
import { createMemoryScopePolicy } from '../../../memory-service/scope-coverage.candidate.mjs';
import * as admittedPlugin from '../../../memory-service/dsh-tavern/plugin-completion-admission-r2.candidate.mjs';
import { installNativeMemoryHost } from './memory-host-final-writer-r2.candidate.mjs';
import { createNativeMemoryRunControl } from './memory-native-run-control.candidate.mjs';
import { createNativeCurrentSourcesReader } from './memory-native-current-sources.candidate.mjs';
import { createDshPreparedMemoryPacketPort } from '../../../memory-service/dsh-tavern/prepared-packet-port.candidate.mjs';
import { createHistoryConsentBridge, retainHistoryHost } from '../../../memory-service/dsh-tavern/native-history-caller.mjs';

/** Explicit controlled installation only. Fixed-enabled r8 remains unchanged. */
export async function installControlledNativeMemoryHost(ctx, config, dependencies = {}) {
  if (config?.memory?.enabled !== true) return installNativeMemoryHost(ctx, config);
  const { runtimeRoot, readConsent, writeConsent, loadCurrentSources, withCurrentChat } = dependencies;
  const historyMode = dependencies.historyMode === undefined ? false : dependencies.historyMode;
  if (typeof historyMode !== 'boolean' || (historyMode && (typeof dependencies.readPreparationSourcesWithProof !== 'function'
    || !['bindMemoryResources', 'memoryDatabaseFactory', 'withIdleSave', 'isIdleSave', 'notifySaved']
      .every(key => typeof dependencies.historyCaller?.[key] === 'function')
    || typeof dependencies.assertMemoryConsentActivity !== 'function')))
    throw memoryError('MEMORY_CONTROL_BINDING', '历史模式需要原child可信caller、activity及完整来源proof');
  if (typeof runtimeRoot !== 'string' || !isAbsolute(runtimeRoot)) throw memoryError('MEMORY_CONTROL_BINDING', '受控安装需要同CLI的准确runtimeRoot');
  if (typeof readConsent !== 'function' || typeof writeConsent !== 'function') throw memoryError('MEMORY_CONTROL_BINDING', '受控安装需要原宿主持久授权接口');
  const require = createRequire(join(runtimeRoot, 'package.json'));
  const nativeLlm = await import(pathToFileURL(require.resolve('@deepseek-ai/dsh-llm')).href);
  if (nativeLlm.NATIVE_MEMORY_DISPATCH_VERSION !== 2) throw memoryError('MEMORY_CONTROL_BINDING', '受控host需要同原runtime完整LLM最终fetch派发投影v2');
  const persistencePolicy = Object.hasOwn(dependencies, 'memoryScopeCoverage') ? createMemoryScopePolicy(dependencies.memoryScopeCoverage) : null;
  if (persistencePolicy && dependencies.pluginOptions?.open !== undefined)
    throw memoryError('MEMORY_CONTROL_BINDING', '新范围分流须使用同宿主唯一延迟owner，不接受另一个open服务');
  let nativeStorage, memoryService, memoryOwner;
  const write = persistencePolicy ? (scope, change, assertion) => {
    assertion?.assertCurrent?.();
    if (change.next.enabled) memoryOwner.ensureAvailable();
    assertion?.assertCurrent?.();
    return writeConsent(scope, change, assertion);
  } : writeConsent;
  if (persistencePolicy && writeConsent.nativeMemoryGuardedWriteVersion === 1)
    Object.defineProperty(write, 'nativeMemoryGuardedWriteVersion', { value: 1 });
  const currentSources = loadCurrentSources === undefined ? createNativeCurrentSourcesReader({ ctx, bindings: config.memory.bindings,
    storage: () => nativeStorage, service: () => memoryService }) : loadCurrentSources;
  const packetPort = historyMode ? createDshPreparedMemoryPacketPort({ historyMode: true,
    service: () => memoryService, loadCurrentSources: currentSources,
    locateMemoryPurpose: dependencies.locateMemoryPurpose,
    locateMemoryChapter: dependencies.locateMemoryChapter ?? dependencies.historyCaller.locateMemoryChapter,
    readMemoryChapterSummary: dependencies.readMemoryChapterSummary ?? dependencies.historyCaller.readMemoryChapterSummary,
    selectMemoryOverflowEvidence: dependencies.selectMemoryOverflowEvidence,
    readMemoryRecallRoutes: dependencies.readMemoryRecallRoutes }) : undefined;
  const gate = createNativeMemoryRunControl({ ctx, bindings: config.memory.bindings,
    readConsent, writeConsent: write, loadCurrentSources: currentSources, isAgentLoopRequest: nativeLlm.isAgentLoopRequest,
    ...(historyMode && { historyMode, historyCaller: dependencies.historyCaller, packetPort, withCurrentChat,
      readPreparationSourcesWithProof: (scope, context) => dependencies.readPreparationSourcesWithProof(scope,
        { ...context, storage: nativeStorage, service: memoryService }) }) });
  const consent = historyMode ? createHistoryConsentBridge({ ctx, bindings: config.memory.bindings, gate, withCurrentChat,
    assertMemoryConsentActivity: dependencies.assertMemoryConsentActivity }) : null;
  const controlledPlugin = {
    inject: admittedPlugin.inject,
    apply(originalCtx, memory, options) {
      nativeStorage = options.storageFactory(); // The original installer-owned object.
      // r2 uses exactly get/on/effect. Forward each operation to the SAME native
      // Context; only its two request hook callbacks receive the run gate.
      const facade = {
        get: name => originalCtx.get(name), effect: callback => originalCtx.effect(historyMode ? () => {
          const dispose = callback();
          return async () => {
            consent.beginClosing(); gate.historyExtensions.beginClosing();
            await gate.historyExtensions.drain();
            await dependencies.historyCaller.drain();
            return dispose?.();
          };
        } : callback),
        on(event, callback, hookOptions) {
          const handler = event === 'agent/pre-step' ? gate.wrapPreStep(callback)
            : event === 'llm/stream' ? gate.wrapMemoryStream(callback)
            : historyMode && event === 'agent/status'
              ? (payload, next) => dependencies.historyCaller.withIdleSave(payload, () => callback(payload, next)) : callback;
          return originalCtx.on(event, handler, hookOptions);
        },
      };
      return admittedPlugin.apply(facade, memory, { ...options,
        ...(historyMode && { historyMode: true, preparePacket: packetPort.prepare,
          prepareEnhancedPacket: gate.wrapEnhancedPreparation(packetPort.prepareEnhanced) }),
        onBinding(binding) {
          gate.serializeBinding(binding);
          if (historyMode) {
            const sync = binding.sync;
            binding.sync = async session => {
              const notify = dependencies.historyCaller.isIdleSave(session);
              const result = await sync(session);
              if (notify) dependencies.historyCaller.notifySaved(session);
              return result;
            };
          }
          return options.onBinding(binding);
        },
      });
    },
  };
  const host = await installNativeMemoryHost(ctx, config, { ...dependencies,
    loadPlugin: async () => controlledPlugin,
    pluginOptions: { ...dependencies.pluginOptions, admitFreshCompletion: gate.admitFreshCompletion,
      ...(persistencePolicy ? { requiresPersistence: async scope => persistencePolicy.requiresPersistence(scope, await readConsent(scope)) } : {}),
      open(options) {
        if (persistencePolicy) {
          memoryOwner = createDeferredMemoryService({ ...options,
            ...(dependencies.memoryDatabaseFactory === undefined ? {} : { databaseFactory: dependencies.memoryDatabaseFactory }),
            ...(historyMode && { databaseFactory: dependencies.historyCaller.memoryDatabaseFactory }) });
          memoryService = memoryOwner.service;
        } else memoryService = (dependencies.pluginOptions?.open ?? openMemoryService)({ ...options,
          ...(historyMode && { databaseFactory: dependencies.historyCaller.memoryDatabaseFactory }) });
        if (historyMode) dependencies.historyCaller.bindMemoryResources({ service: memoryService,
          withOwner: gate.historyExtensions.withOwner });
        return memoryService;
      } },
  });
  gate.installDispatchHooks();
  function withMemoryControl(input, assertDocument, action, published = null) {
    if (!input || Array.isArray(input) || Object.keys(input).sort().join(',') !== 'sessionId,workId'
      || typeof assertDocument !== 'function' || typeof action !== 'function')
      throw memoryError('MEMORY_CONTROL_BINDING', '玩家控制须由原play文档提供准确作品/Session与可信租约');
    const session = ctx.get('sessions').get(input.sessionId), row = config.memory.bindings.find(value => value.scope.sessionId === input.sessionId);
    if (!session || !row || row.scope.workId !== input.workId)
      throw memoryError('MEMORY_BINDING', '原玩家控制没有同ctx的准确活Session');
    if (typeof withCurrentChat !== 'function')
      throw memoryError('MEMORY_CONTROL_BINDING', '原玩家控制需要同ready port的原Chat事务租约');
    const events = session.snapshotEvents();
    if (published !== null && (!published || Object.keys(published).sort().join(',') !== 'chatRevision,events,session'
      || published.session !== session || !Array.isArray(published.events) || !isDeepStrictEqual(published.events, events)
      || !Number.isSafeInteger(published.chatRevision) || published.chatRevision < 0))
      throw memoryError('MEMORY_CONTROL_CHANGED', '原玩家已发布Session/事件见证不再是当前版本');
    const check = () => {
      assertDocument();
      if (ctx.get('sessions').get(input.sessionId) !== session || !isDeepStrictEqual(session.snapshotEvents(), events))
        throw memoryError('MEMORY_BINDING', '原Session或当前视图事件见证已改变');
    };
    // The original Chat store owns this queue, including native writes and
    // removal. Its no-op updater holds the exact current Chat until every
    // issued control method and the durable profileData CAS have drained.
    const withChatLease = run => withCurrentChat(row.chatId, async chat => {
      check();
      if (!chat || chat.sessionId !== row.scope.sessionId || chat.cardPath !== row.scope.workId
        || chat.timeline?.branchId !== row.scope.branchId || !['story', 'script'].includes(chat.mode))
        throw memoryError('MEMORY_NATIVE_IDENTITY', '原玩家控制的Chat作品/Session/分支与当前绑定不符');
      if (chat.macroState?.userName !== row.playerName || chat.cardName !== row.narratorName)
        throw memoryError('MEMORY_NATIVE_IDENTITY', '原玩家控制的玩家/人物身份与当前绑定不符');
      if (published !== null && chat._storageRevision !== published.chatRevision)
        throw memoryError('MEMORY_CONTROL_CHANGED', '原Chat提交修订已改变，请重新读取后选择');
      return run();
    });
    return gate.withMemoryControl(row.scope, check, action, { withLease: withChatLease });
  }
  const result = Object.freeze({ ...host,
    ...(historyMode && { async drain() { await gate.historyExtensions.drain(); return host.drain(); },
      async prepareShutdown() { await gate.historyExtensions.drain(); return host.prepareShutdown(); } }),
    stampNativeRequest: gate.stampNativeRequest, beginNativeDispatch: gate.beginNativeDispatch,
    memoryControl: gate.memoryControl, withMemoryControl, nativeMemoryPublishedViewVersion: 1 });
  return historyMode ? retainHistoryHost(result, { caller: dependencies.historyCaller,
    extensions: gate.historyExtensions, consent }) : result;
}
