import * as openModule from './unified-native-group-open-service.candidate.mjs';
import * as bridgeModule from './unified-group-bridge.candidate.mjs';
import * as catalogModule from './unified-group-catalog.mjs';
import * as guardModule from './unified-group-proxy-guard.mjs';

const fail = (code, message) => Object.assign(new Error(message), { code });
const modules = new Map([
  ['unified-native-group-open-service.candidate.mjs', openModule], ['unified-group-bridge.candidate.mjs', bridgeModule],
  ['unified-group-catalog.mjs', catalogModule], ['unified-group-proxy-guard.mjs', guardModule],
].map(([name, value]) => [new URL('./' + name, import.meta.url).href, value]));
const fixedModule = url => {
  if (!modules.has(url)) throw fail('ST_UNIFIED_SOURCE_DRIFT', 'Group composition requires its exact statically supplied ST module');
  return modules.get(url);
};

/** 消费父完整 factory；不在已构造 adapter 外另造 Group 控制器。 */
export async function createStGroupProductCumulativeAdapter(options, { createNativeContentAdapter }) {
  if (options?.groupExecution?.enabled !== true || options.unifiedPlayEnabled !== true || options.nativeContent?.enabled !== true) {
    throw fail('ST_PLAY_BINDING_REQUIRED', 'Explicit groupExecution, unified ST and nativeContent are required');
  }
  if (options.memory?.enabled === true || options.groupMemory?.enabled === true) {
    throw fail('ST_PLAY_MEMORY_UNINSTALLED', 'ST group execution has no optional-memory composition');
  }
  if (typeof createNativeContentAdapter !== 'function') throw fail('ST_PLAY_BINDING_REQUIRED', 'Complete parent nativeContent factory is required');
  return createNativeContentAdapter(options);
}

/** 只在新冷构造读取固定原模块；原 adapter 发放 document lease。 */
export async function createStGroupProductComposition(options, { readStock, moduleBaseUrl,
  loadModule = fixedModule }) {
  if (options.groupExecution?.enabled !== true) return undefined;
  if (options.memory?.enabled === true || options.groupMemory?.enabled === true) {
    throw fail('ST_PLAY_MEMORY_UNINSTALLED', 'ST group execution has no optional-memory composition');
  }
  const [open, bridge, catalog, guard, groupSource, rossSource] = await Promise.all([
    ...['unified-native-group-open-service.candidate.mjs', 'unified-group-bridge.candidate.mjs',
      'unified-group-catalog.mjs', 'unified-group-proxy-guard.mjs'].map(name => loadModule(new URL('./' + name, moduleBaseUrl).href)),
    readStock('scripts/group-chats.js'), readStock('scripts/RossAscends-mods.js'),
  ]);
  return {
    wrap: factory => open.wrapSt119ManagedGroupOpenExecutionCandidate(factory, { groupSource, rossSource }),
    extendCloseBridge: bridge.extendSt119GroupBridge,
    groupResume: { createCatalog: catalog.createSt119GroupCatalog, createProxyGuard: guard.createSt119GroupProxyGuard },
  };
}
