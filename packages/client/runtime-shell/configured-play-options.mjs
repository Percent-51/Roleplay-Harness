import { createConfiguredYunyangResourceOptions } from './yunyang-resource-boot.product-0.1-resource-boot.mjs';
import { createConfiguredAuthorProgramUiOptions } from './author-program-ui-page.mjs';
import { createRuntimeHttpService } from './transport.mjs';
import { createUnifiedPlayHttpService } from './play-transport.mjs';
import { resolveRuntimeIds } from './runtime-registry.mjs';
import { createConfiguredCooperativeReasoningService } from './cooperative-reasoning-transport.mjs';
import { createConfiguredCooperativePlayService, composeCooperativeServices } from './cooperative-play-service.mjs';
import { createConfiguredMemoryControlService } from './memory-control-transport.mjs';
import { createConfiguredLocalRuntimeCatalogService } from './local-runtime-catalog.mjs';
import { createConfiguredNativeEditingOptions } from './native-editing-remote.mjs';
import { createConfiguredNormalModelApplicationOptions } from './model-default-application-configured.mjs';
import { createStoryCaptureRemote } from './story-capture-remote.mjs';
import { createConfiguredNativeAssetWorkbench } from './asset-workbench-remote.mjs';

/** 同一host能力装配供原React注册与新视图使用；不创建controller、请求或DOM。 */
export function createConfiguredUnifiedPlayOptions({
  libraryBoot = globalThis.__RPH_MULTI_RUNTIME__,
  playBoot = globalThis.__RPH_UNIFIED_PLAY__,
  reasoningBoot = globalThis.__RPH_COOPERATIVE_REASONING__,
  cooperativePlayBoot = globalThis.__RPH_COOPERATIVE_PLAY__,
  memoryBoot = globalThis.__RPH_MEMORY_CONTROL__,
  localRuntimeCatalogBoot = globalThis.__RPH_LOCAL_RUNTIME_CATALOG__,
  cooperativeWorkUiBoot = globalThis.__RPH_COOPERATIVE_WORK_UI__,
  nativeEditingBoot = globalThis.__RPH_NATIVE_EDITING__,
  nativeOperationsEnabled = false,
  modelDefaultApplicationBoot = globalThis.__RPH_MODEL_DEFAULT_APPLICATION__,
  memoryTransparencyBoot = globalThis.__RPH_MEMORY_TRANSPARENCY__,
  nativeAssetsBoot = globalThis.__RPH_NATIVE_ASSETS__,
  storyCaptureBoot = globalThis.__RPH_STORY_CAPTURE__,
  originalCardWorkshop,
  conversationAgents,
  modelSlotConfiguration,
  modelUsage,
  customUi,
  onDiagnostic = error => console.error('multi-runtime:', error),
  fetchImpl = globalThis.fetch,
} = {}) {
  const http = { fetchImpl };
  const cooperativeService = createConfiguredCooperativePlayService(cooperativePlayBoot, http);
  if (playBoot === undefined && !cooperativeService) return null;
  if ((playBoot !== undefined && (playBoot?.enabled !== true || playBoot.endpoint !== '/api/multi-runtime-play'))
    || (libraryBoot !== undefined && (libraryBoot?.enabled !== true || libraryBoot.endpoint !== '/api/multi-runtime'))
    || (playBoot !== undefined && libraryBoot === undefined)) {
    throw new TypeError('Invalid unified play host boot capability');
  }
  const libraryIds = libraryBoot === undefined ? [] : [...resolveRuntimeIds(libraryBoot.runtimeIds)];
  const playRuntimeIds = playBoot === undefined ? [] : [...resolveRuntimeIds(playBoot.runtimeIds)];
  if (playRuntimeIds.some(id => !libraryIds.includes(id))) throw new TypeError('Unified play runtimes must be available to the library');
  const cooperativeReasoningService = createConfiguredCooperativeReasoningService(reasoningBoot, http);
  const memoryControlService = createConfiguredMemoryControlService(memoryBoot, http);
  const localRuntimeCatalogService = createConfiguredLocalRuntimeCatalogService(localRuntimeCatalogBoot, http);
  let services = { libraryService: createRuntimeHttpService(http), playService: createUnifiedPlayHttpService(http) };
  if (cooperativeService) {
    services = composeCooperativeServices({ ...services, cooperativeService });
    libraryIds.push('cooperative-rp-runtime'); playRuntimeIds.push('cooperative-rp-runtime');
  }
  return {
    ...(originalCardWorkshop === undefined ? {} : { originalCardWorkshop }),
    ...(conversationAgents === undefined ? {} : { conversationAgents }),
    ...(modelSlotConfiguration === undefined ? {} : { modelSlotConfiguration }),
    ...(modelUsage === undefined ? {} : { modelUsage }),
    ...(customUi === undefined ? {} : { customUi }),
    ...createConfiguredYunyangResourceOptions({ boot: cooperativeWorkUiBoot, fetchImpl }),
    ...createConfiguredAuthorProgramUiOptions({ boot: cooperativeWorkUiBoot?.authorProgramUi, fetchImpl }),
    ...createConfiguredNativeEditingOptions({ boot: nativeEditingBoot, fetchImpl, operationCatalogEnabled: nativeOperationsEnabled }),
    ...createConfiguredNormalModelApplicationOptions({ boot: modelDefaultApplicationBoot, fetchImpl }),
    ...(storyCaptureBoot===undefined?{}:{storyDraftCapture:createStoryCaptureRemote({...storyCaptureBoot,request:fetchImpl})}),
    ...createConfiguredNativeAssetWorkbench({boot:nativeAssetsBoot,fetchImpl}),
    ...(memoryTransparencyBoot===undefined||memoryTransparencyBoot===null?{}:{memoryTransparencyDiscovery:{boot:memoryTransparencyBoot,fetchImpl}}),
    runtimeIds: libraryIds,
    playRuntimeIds,
    ...services,
    ...(cooperativeService ? { runtimeProfile: 'cooperative-fixed' } : {}),
    ...(cooperativeReasoningService ? { cooperativeReasoningService } : {}),
    ...(memoryControlService ? { memoryControlService } : {}),
    ...(localRuntimeCatalogService ? { localRuntimeCatalogService } : {}),
    onDiagnostic,
  };
}
