import assert from 'node:assert/strict';
import { readFile, writeFile, realpath, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { probeDeadNativeOwner } from './dead-owner-recovery.candidate.mjs';
import { createOwnedColdRecoveryDriver } from './owned-cold-recovery-driver.candidate.mjs';
import { createNativeApi } from './native-api.mjs';
import { createSessionPatchReader } from './unified-play/session-patch-client.mjs';
import { prepareNativeMutationGraph } from './native-plugin/native-mutation-graph-r3.candidate.mjs';
import { prepareFinalAgentLoopOverride } from './native-plugin/final-agent-loop-resolve.candidate.mjs';
import { createManagedDshTavernService as createMigrationService } from './managed-service-migration-cold-r2.candidate.mjs';
import { createManagedDshTavernService as createReopenService } from './managed-service-reopen-cold.candidate.mjs';
import { assertFreePort } from './managed-service.mjs';
import { withFinalNativeShutdown } from './final-shutdown-startup-service.candidate.mjs';

const error = (code, message) => Object.assign(Error(message), { code });
/** Build a controller before starting anything. Root descriptors and overlay are
 * generated lazily only after exact human authority and no-lease checks. */
export async function createOwnedColdRecoveryHarness({ request, graph, authorization, mode, record, recordDirectory, fixture }) {
  if (!['adopt', 'reopen'].includes(mode) || !request?.scope || !graph?.agent || typeof record !== 'function')
    throw new TypeError('Explicit request, graph, mode, authorization and recorder required');
  const root = resolve(request.scope.instanceRoot), source = resolve(request.scope.sourceRoot), runtime = resolve(request.scope.runtimeRoot);
  if (authorization?.operation !== 'start-exact-cold-recovery' || authorization.humanApproved !== true ||
      authorization.instanceRoot !== root || typeof authorization.evidence !== 'string' || !authorization.evidence.trim())
    throw error('DSHT_RECOVERY_AUTHORIZATION', '尚无本次准确root的人类冷启动许可；本入口未写原root');
  if (fixture !== undefined && (request.fixtureOnly !== true || request.originalRootRecovery !== false || authorization.fixtureOnly !== true ||
      !fixture || Object.keys(fixture).some(key => key !== 'additionalProfilePatch') ||
      typeof fixture.additionalProfilePatch !== 'string'))
    throw error('DSHT_RECOVERY_AUTHORIZATION', 'Node检验接头仅限明确自有新fixture，不作用原恢复请求');
  if (await realpath(root) !== root || await realpath(join(root, 'control')) !== join(root, 'control'))
    throw error('DSHT_RECOVERY_PATH', '原root/control必须是准确非重定向路径');
  const prepared = JSON.parse(await readFile(join(root, 'control/PREPARED.json'), 'utf8'));
  for (const [key, value] of Object.entries({ instanceRoot: root, sourceRoot: source, runtimeRoot: runtime, port: request.scope.port }))
    assert.equal(prepared[key], value, '原PREPARED准确身份不得改变：' + key);
  assert.equal(graph.sourceRoot, source); assert.equal(graph.inputs.length, 5);
  const domain = name => import(pathToFileURL(join(source, 'tavern-plugin/lib/domain', name)).href);
  const { createNativeConversationStorage } = await domain('native-conversation-storage.js');
  const dataRoot = join(root, 'home/profile-data/tavern/data');
  const storage = createNativeConversationStorage({ dataRoot });
  const chat = (await storage.read(request.transition.identity.chatId))?.chat;
  const originalIdentity = request.transition.identity;
  let transition;
  if (mode === 'adopt') transition = structuredClone(request.transition);
  else {
    const witness = chat?.roleplayHarnessTimelineMigration;
    if (!witness || witness.version !== 1 || !isDeepStrictEqual(witness.identity, originalIdentity) ||
        witness.operationId !== request.transition.operationId || witness.newBranchId !== request.transition.nativeBranchId)
      throw error('DSHT_PERSISTED_REOPEN_CONFLICT', '普通重开必须读取准确原持久见证，不可从请求补见证');
    transition = { mode: 'reopen-persisted-native-branch', witnessKind: witness.kind === undefined ? 'legacy-timeline-migration' : witness.kind,
      identity: structuredClone(witness.identity), operationId: witness.operationId, nativeBranchId: witness.newBranchId };
  }
  let nativeService, page;
  async function constructAndStart() {
    if (nativeService) return nativeService.start();
    const lock = join(root, 'control/native-owner.lock');
    try { await stat(lock); throw error('DSHT_DATA_LOCKED', '准确原锁尚未合法归档或新owner已取得，不能启动'); }
    catch (failure) { if (failure.code !== 'ENOENT') throw failure; }
    const probe = await probeDeadNativeOwner({ instanceRoot: root, ownerPid: request.scope.oldLease.ownerPid, port: request.scope.port });
    if (probe.complete !== true || probe.ownerProcesses.length || probe.rootProcesses.length || probe.listeners.length)
      throw error('DSHT_RECOVERY_STILL_LIVE', '准确旧owner/root/port当前不是完整空闲，保原现场，不启动');
    await assertFreePort(request.scope.port);
    const descriptors = await prepareNativeMutationGraph({ instanceRoot: root, sourceRoot: source, inputs: graph.inputs });
    const agent = await prepareFinalAgentLoopOverride({ instanceRoot: root, runtimeRoot: runtime,
      reviewedOriginalPath: graph.agent.baselinePath, reviewedProjectionPath: graph.agent.projectionPath });
    const config = { sourceRoot: source, runtimeRoot: runtime, workspaceRoot: join(root, 'workspace'),
      resourceWorkspaceRoot: join(dataRoot, 'resources'), memoryTimelineMigration: transition,
      memory: { enabled: true, audience: 'public-narrative', sourceRoot: source, dataRoot, path: join(root, 'control/memory.sqlite'),
        bindings: [{ scope: { runtimeId: 'dsh-tavern', workId: originalIdentity.workId, sessionId: originalIdentity.sessionId, branchId: originalIdentity.branchId },
          chatId: originalIdentity.chatId, playerName: originalIdentity.playerName, narratorName: originalIdentity.narratorName }] } };
    const overlay = join(root, 'control', 'owned-cold-recovery-' + randomUUID() + '.patch.yml');
    const storyConfig = { sourceRoot: source, workspaceRoot: join(root, 'workspace'),
      frozenGalRoot: resolve('analysis/multi-runtime-20261115/dsh-tavern/unified-play-1615/gal-permanent-story-0947/assets-story-presentation-r4') };
    await writeFile(overlay, '- insert:\n    - id: roleplay-harness-unified-play\n      name: ' +
      JSON.stringify(new URL('./unified-play/native-plugin-story-presentation.candidate.mjs', import.meta.url).href) +
      '\n      config: ' + JSON.stringify(storyConfig) + '\n' +
      (fixture ? await readFile(resolve(fixture.additionalProfilePatch), 'utf8') : ''), { flag: 'wx' });
    const create = mode === 'reopen' ? createReopenService : createMigrationService;
    nativeService = create({ sourceRoot: source, runtimeRoot: runtime, instanceRoot: root, port: request.scope.port,
      nativeColdMigrationConfig: config, nativeProfilePatch: overlay, nativeMutationGraphOverride: descriptors.descriptorPath,
      nativeFinalAgentLoopOverride: agent.descriptorPath });
    await record({ kind: 'prepared-owned-descriptors', instanceRoot: root, descriptorPath: descriptors.descriptorPath, agentDescriptorPath: agent.descriptorPath, overlay });
    await nativeService.start();
  }
  const service = { start: constructAndStart,
    stop: async () => { if (nativeService) await nativeService.stop(); },
    getStatus: async () => nativeService ? nativeService.getStatus() : { state: 'stopped' },
    get webUrl() { return nativeService?.webUrl ?? null; } };
  const api = createNativeApi({ service });
  const playApi = createNativeApi({ service, request: (url, options) => {
    const target = new URL(url); if (target.pathname === '/api/roleplay-harness-native') target.pathname = '/api/roleplay-harness-play';
    return fetch(target, options);
  } });
  const nativeRpc = (method, args = {}) => api.rpc(method, { ...args, _sessionPatchPage: page });
  const adapter = withFinalNativeShutdown(service, { api, receipt: async saved => {
    await writeFile(join(root, 'control', 'native-final-save-' + randomUUID() + '.json'), JSON.stringify({ at: new Date().toISOString(), ...saved }), { flag: 'wx' });
    await record({ kind: 'final-native-save-receipt', saved });
  } });
  async function readOriginalRecords() {
    const require = createRequire(join(runtime, 'package.json'));
    const native = name => import(pathToFileURL(require.resolve('@deepseek-ai/' + name)).href);
    const [{ Context }, { SessionStore }, jsonl, { prepareExpandedPatch }] = await Promise.all([
      native('cordis'), native('dsh-session'), native('dsh-session-persistence-jsonl'), domain('host-session-patch.js') ]);
    const ctx = new Context(), patch = await prepareExpandedPatch(runtime); let handle;
    try {
      await ctx.plugin(SessionStore); await ctx.plugin(jsonl, { root: join(root, 'home/profile-data/tavern/sessions') });
      patch.patchPersistence(ctx.sessionPersistence); handle = await ctx.sessionPersistence.open(originalIdentity.sessionId, 'read');
      const saved = await handle.read();
      return { opening: { records: saved.events.map(event => ({ type: 'event', event })) } };
    } finally { await handle?.close(); await ctx.fiber.dispose(); patch.dispose(); }
  }
  let install;
  const controller = createOwnedColdRecoveryDriver({ instanceRoot: root, transition, assistantTarget: request.assistantTarget, authorization }, {
    service, adapter, nativeRpc, play: (method, input) => playApi.bridge({ method, input }), record,
    async installPageReader() {
      page ??= randomUUID().replaceAll('-', '');
      const require = createRequire(join(source, 'tavern-plugin/package.json')), { parse } = require('acorn');
      install ??= createSessionPatchReader({ window: {}, parse,
        load: text => import('data:text/javascript;base64,' + Buffer.from(text).toString('base64')) });
      // The original readonly disk records validate the exact reader without
      // opening an Agent or invoking gated business RPC before commit.
      try { await install({ rpc: nativeRpc, readNative: readOriginalRecords }); }
      catch (failure) { install = undefined; throw failure; }
    },
    async assertStopped() {
      await assertFreePort(request.scope.port);
      try { await stat(join(root, 'control/native-owner.lock')); throw error('DSHT_RECOVERY_LEASE_RETAINED', '正常stop后仍有owner锁，不能签closed'); }
      catch (failure) { if (failure.code !== 'ENOENT') throw failure; }
    },
  });
  return { controller, transition, recordDirectory, originalRootStarted: () => Boolean(nativeService?.webUrl),
    ...(fixture ? { fixturePort: Object.freeze({ nativeRpc, play: (method, input) => playApi.bridge({ method, input }) }) } : {}) };
}
