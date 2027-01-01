import { memoryV2ScopeKey } from '../memory-service/v2/scope.mjs';
import { createOriginalCardWorkshopHost } from './batch1-02-original-card-host.mjs';
import { createModelSlotConfigurationHost, createModelUsageHost } from './batch1-02-model-host.mjs';
import { dependency, fields, hostError, synchronousProof } from './batch1-02-host-support.mjs';
import { isDeepStrictEqual } from 'node:util';
import { createConversationAgentsHost, createNextTurnModelOverride } from './batch1-02-agent-bridge.mjs';

export { createOriginalCardWorkshopHost, createModelSlotConfigurationHost, createModelUsageHost,
  createConversationAgentsHost, createNextTurnModelOverride };

const viewFields = ['view', 'actorId', 'cycle'];
export function createArchiveHostBridge({ memoryService, scope, assertAccess, readContext,
  readCurrentScene, knowledgeBudget, semanticSearch, onDiagnostic } = {}) {
  dependency(memoryService?.openArchive, '原记忆档案服务'); dependency(assertAccess, '当前档案访问证明'); dependency(readContext, '当前知情上下文');
  if (readCurrentScene !== undefined) dependency(readCurrentScene, '当前现场读取器');
  const bindingKey = memoryV2ScopeKey(scope), identity = Object.freeze(structuredClone(scope));
  let retired = false;
  const assertCurrent = () => {
    if (retired) throw hostError('HOST_02_RETIRED', '档案宿主绑定已撤销');
    synchronousProof(() => assertAccess(identity), 'HOST_02_ACCESS', '当前会话未授权档案访问', onDiagnostic);
  };
  const archive = memoryService.openArchive({ scope: identity, assertAccess: assertCurrent,
    readContext: () => synchronousProof(() => readContext(identity), 'HOST_02_CONTEXT', '当前档案上下文读取失败', onDiagnostic),
    ...(knowledgeBudget === undefined ? {} : { knowledgeBudget }), ...(semanticSearch === undefined ? {} : { semanticSearch }) });
  const options = (input = {}, extra = []) => { fields(input, [...viewFields, ...extra]); return input; };
  // Only player presentation edits and authorized read methods cross this boundary; no sync or state writer.
  const service = Object.freeze({
    list: (input = {}) => archive.list(options(input, ['kind', 'query', 'includeSuppressed', 'limit', 'offset'])),
    create(input, view = {}) { fields(input, ['kind', 'title', 'text', 'pinned']); return archive.create(input, options(view)); },
    update(id, patch, view = {}) { fields(patch, ['title', 'text', 'pinned', 'status']); return archive.update(id, patch, options(view)); },
    suppress: (id, view = {}) => archive.suppress(id, options(view)),
    restore: (id, view = {}) => archive.restore(id, options(view)),
    async search(input = {}) {
      options(input, ['query', 'purpose', 'route', 'signal']);
      const result = await archive.search(input);
      assertCurrent(); input.signal?.throwIfAborted();
      if (result.items.length) {
        const view = Object.fromEntries(viewFields.filter(key => input[key] !== undefined).map(key => [key, input[key]]));
        const current = archive.readByIds({ ids: result.items.map(row => row.id), signal: input.signal }, view);
        if (!isDeepStrictEqual(current.items, result.items)) throw hostError('HOST_02_CONTEXT', '检索期间记忆已改变，请重新查询');
      }
      return result;
    },
    currentContext(view = {}) {
      options(view); assertCurrent();
      if (!readCurrentScene) throw hostError('HOST_02_BINDING', '宿主尚未供应真实当前现场');
      const scene = synchronousProof(() => readCurrentScene(identity), 'HOST_02_CONTEXT', '当前现场读取失败', onDiagnostic);
      fields(scene, ['locationId', 'presentActorIds', 'coreRuleIds']);
      return archive.currentContext(scene, view);
    },
    directory: (view = {}) => archive.directory(options(view)),
    readByIds(input, view = {}) { fields(input, ['ids', 'signal']); return archive.readByIds(input, options(view)); },
  });
  return Object.freeze({
    browserBinding: Object.freeze({ service, scope: identity, bindingKey }),
    sync(entries) { assertCurrent(); return archive.sync(entries); },
    ingestSources(sources) { assertCurrent(); return archive.ingestSources(sources); },
    ingestMaterials(input) { assertCurrent(); return archive.ingestMaterials(input); },
    retire() { retired = true; },
  });
}

/** Node issuer only: omitted services stay absent, and existing entry/boot/stop contracts are untouched. */
export function createBatch1_02HostBridge(config = {}) {
  fields(config, ['originalCardWorkshop', 'modelSlotConfiguration', 'modelUsage', 'archive', 'conversationAgents', 'nextTurnModelOverride']);
  let retired = false, usageDraining = false;
  const active = () => { if (retired) throw hostError('HOST_02_RETIRED', '宿主服务绑定已撤销'); };
  const bound = options => {
    dependency(options?.assertAccess, '服务授权');
    return { ...options, assertAccess: (...args) => { active(); return options.assertAccess(...args); } };
  };
  const original = config.originalCardWorkshop === undefined ? undefined : createOriginalCardWorkshopHost(bound(config.originalCardWorkshop));
  const slots = config.modelSlotConfiguration === undefined ? undefined : createModelSlotConfigurationHost(bound(config.modelSlotConfiguration));
  if (config.modelUsage !== undefined) dependency(config.modelUsage?.assertAccess, '用量授权');
  const usage = config.modelUsage === undefined ? undefined : createModelUsageHost({ ...config.modelUsage,
    assertAccess: (...args) => {
      // Public issuance is already retired; only the trusted Node recorder remains usable while accepted Agent receipts drain.
      if (!usageDraining) active();
      return config.modelUsage.assertAccess(...args);
    },
  });
  const archive = config.archive === undefined ? undefined : createArchiveHostBridge(bound(config.archive));
  // Agent retirement must be able to close owned handles after public access has been revoked.
  const agents = config.conversationAgents === undefined ? undefined : createConversationAgentsHost({
    ...config.conversationAgents, ...(config.conversationAgents.modelUsage || !usage ? {} : { modelUsage: usage }),
    ...(config.conversationAgents.readSlotConfiguration || !slots ? {} : { readSlotConfiguration: () => slots.read() }),
  });
  const nextModel = config.nextTurnModelOverride === undefined ? undefined : createNextTurnModelOverride(bound(config.nextTurnModelOverride));
  return Object.freeze({
    ...(original ? { originalCardWorkshop: original.service } : {}),
    ...(slots ? { modelSlotConfiguration: slots } : {}),
    ...(usage ? { modelUsage: usage } : {}), ...(archive ? { archive } : {}),
    ...(agents ? { conversationAgents: agents.service, agentOwner: agents } : {}),
    ...(nextModel ? { nextTurnModelOverride: nextModel } : {}),
    async readBrowserServices(input = {}) {
      active(); fields(input, ['usageScope', 'roundId']);
      const modelSlotConfiguration = slots ? { ...await slots.read(), saveOverrides: slots.saveOverrides } : undefined;
      let measured;
      if (usage) {
        const query = { scope: input.usageScope, ...(input.roundId === undefined ? {} : { roundId: input.roundId }) };
        try { measured = await usage.query(query); }
        catch (error) {
          if (error.code !== 'MODEL_USAGE_STORAGE') throw error;
          // A damaged local log cannot prevent opening the library or checking a prior turn.
          active();
          measured = { ...query, storageUnavailable: true };
        }
      }
      return {
        ...(original ? { originalCardWorkshop: original.service } : {}),
        ...(modelSlotConfiguration ? { modelSlotConfiguration } : {}),
        ...(measured ? { modelUsage: { scope: measured.scope, ...(measured.roundId === undefined ? {} : { roundId: measured.roundId }),
          ...(measured.storageUnavailable && { storageUnavailable: true }),
          ...(measured.historyIncomplete && { historyIncomplete: true }),
          ...(measured.records === undefined ? {} : { records: measured.records }) } } : {}),
        ...(archive ? { archive: archive.browserBinding } : {}),
        ...(agents ? { conversationAgents: agents.service } : {}),
      };
    },
    retire() {
      retired = true; original?.retire(); archive?.retire(); nextModel?.retire();
      if (!agents) return;
      usageDraining = true;
      return agents.retire().finally(() => { usageDraining = false; });
    },
  });
}
