import { readFile } from 'node:fs/promises';

export const MEMORY_V2_SOURCE_SUPPLY = 'memory-v2-source-supply@1';
const names = Object.freeze(['index.mjs', 'scope.mjs', 'trigger.mjs', 'budget.mjs', 'anchor-index.mjs',
  'speech-act-keys.mjs', 'packet.mjs', 'selection.mjs', 'estimator.mjs', 'controls.mjs', 'transparency.mjs', 'engine.mjs', 'native-port.mjs', 'public-controller.mjs']);
const targetRoot = 'product/packages/memory-service/v2';

/** Fixed, return-only source supply. The product owner explicitly wires native/UI consumers. */
export async function supplyMemoryV2Source({ read = readFile } = {}) {
  const moduleSources = await Promise.all(names.map(async name => {
    const source = await read(new URL('../v2/' + name, import.meta.url), 'utf8');
    if (typeof source !== 'string') throw Object.assign(new Error('记忆源码供应必须返回完整UTF8文本'), { code: 'MEMORY_V2_SOURCE_SUPPLY' });
    return { path: targetRoot + '/' + name, source, origin: MEMORY_V2_SOURCE_SUPPLY };
  }));
  return { contract: MEMORY_V2_SOURCE_SUPPLY, entry: targetRoot + '/index.mjs', moduleSources,
    externalPackages: [], executionRegistrations: [], scopedPackageRegistrations: [], resources: [],
    defaultOffUnchanged: true, runtimeHooks: 0, modelRequests: 0, nativeModulesExecuted: 0,
    writeMode: 'return-only', consumerContract: 'host-bound workspace control/CAS; original native leases/source proof; explicit accurate or identity-bound estimated mode + UTF8 content hard limit; authenticated UI handlers only' };
}

/** Explicit native-tool supply; the ordinary 14-module engine supply remains unchanged. */
export async function supplyMemoryContextSourceLookup({ read = readFile } = {}) {
  const supply = await supplyMemoryV2Source({ read });
  const source = await read(new URL('../context-source-lookup.mjs', import.meta.url), 'utf8');
  if (typeof source !== 'string') throw Object.assign(new Error('来源lookup供应需要完整UTF8文本'), { code: 'MEMORY_V2_SOURCE_SUPPLY' });
  const entry = 'product/packages/memory-service/context-source-lookup.mjs';
  return { ...supply, entry, moduleSources: [...supply.moduleSources, { path: entry, source, origin: MEMORY_V2_SOURCE_SUPPLY }],
    consumerContract: 'host-private current-source lease lookup; original function-tool envelope/token/cumulative budget remains native caller-owned; capability false until same-request consumer binds' };
}

/** Explicit 0.2 archive entry and its current complete dependency supply; old 14-source API stays intact. */
export async function supplyMemoryArchiveSource({ read = readFile } = {}) {
  const supply = await supplyMemoryV2Source({ read });
  const additions = await Promise.all(['index.mjs', 'content-receipts.mjs', 'v2/archive.mjs', 'v2/embeddings.mjs', 'v2/sliding-archive.mjs', 'v2/work-recall.mjs',
    'v2/cjk-bm25.mjs', 'personal/index.mjs', 'v2/people-roster.mjs', 'v2/archive-ranker.mjs'].map(async name => {
    const source = await read(new URL('../' + name, import.meta.url), 'utf8');
    if (typeof source !== 'string') throw Object.assign(new Error('统一档案供应需要完整UTF8文本'), { code: 'MEMORY_V2_SOURCE_SUPPLY' });
    return { path: 'product/packages/memory-service/' + name, source, origin: MEMORY_V2_SOURCE_SUPPLY };
  }));
  const sqlite = await read(new URL('../../storage-port/sqlite-file.mjs', import.meta.url), 'utf8');
  if (typeof sqlite !== 'string') throw Object.assign(new Error('档案供应缺少 SQLite 路径适配器'), { code: 'MEMORY_V2_SOURCE_SUPPLY' });
  const dependencies = supply.moduleSources.filter(row => row.path !== supply.entry);
  return { ...supply, entry: 'product/packages/memory-service/index.mjs', moduleSources: [...dependencies, ...additions,
    { path: 'product/packages/storage-port/sqlite-file.mjs', source: sqlite, origin: MEMORY_V2_SOURCE_SUPPLY }],
    consumerContract: '0.2 explicit openArchive on current memory database; host-bound five-dimensional scope/current player-or-actor/Cycle; browser exposes only player CRUD and authorized perspectives; original world ledger never writable' };
}
