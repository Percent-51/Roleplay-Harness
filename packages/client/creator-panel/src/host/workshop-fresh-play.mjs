import * as fs from 'node:fs/promises';
import { join, resolve, isAbsolute, toNamespacedPath } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createPersistentLivingWorldRuntime } from '../../../../cooperative-rp-runtime/runtime.mjs';
import { createCooperativeMemoryV2Bridge } from '../../../../cooperative-rp-runtime/memory-v2-bridge.mjs';
import { desktop02WorkshopPath } from '../../../../desktop-release/installer02/data-root.mjs';

/** Workshop-only fresh sessions, served by the existing native play host.
 * The trusted caller supplies a newly read Work; no browser card/path input.
 * Each session keeps its own immutable binding, including after card undo. */
export function createWorkshopFreshPlayHost({ dataRoot, installedDataRoot, workspaceId, backend, livingWorld, workProgramsFor = () => undefined, publicationRegistry } = {}) {
  if (typeof dataRoot !== 'string' || !isAbsolute(dataRoot) || installedDataRoot === undefined && /^c:/iu.test(dataRoot)
    || typeof workspaceId !== 'string' || !workspaceId.trim() || typeof backend?.invoke !== 'function'
    || typeof livingWorld?.registerFreshSession !== 'function'
    || typeof workProgramsFor !== 'function') throw new TypeError('需要 D/E 盘新局目录、工作区身份、原生模型后端与当前游玩宿主。');
  dataRoot = resolve(installedDataRoot === undefined ? dataRoot
    : desktop02WorkshopPath(dataRoot, installedDataRoot, 'WORKSHOP_PLAY_ROOT'));
  if (publicationRegistry !== undefined && typeof publicationRegistry.assertListed !== 'function') throw new TypeError('新开门禁须使用原作者登记');
  const creating = new Set();
  let closed = false;
  const check = () => { if (closed) throw Object.assign(new Error('工坊试玩宿主已关闭。'), { code: 'WORKSHOP_PLAY_CLOSED' }); };
  async function create({ work }) {
    publicationRegistry?.assertListed(work.id);
    // 数据库可打开时，SQLite 的 Windows journal 路径仍可能超过 MAX_PATH。
    // 原生状态库和记忆库共用同一物理目录的长路径表示。
    const sessionId = 'workshop-' + randomUUID(), directory = toNamespacedPath(join(dataRoot, 'native', 'cooperative', sessionId));
    await fs.mkdir(directory, { recursive: true });
    const scope = { workspaceId, runtimeId: 'cooperative-rp-runtime', workId: work.id, sessionId, branchId: 'main' };
    const knowledgePath = join(directory, 'memory-v2.sqlite');
    let runtime, memory;
    try {
      memory = createCooperativeMemoryV2Bridge({ path: knowledgePath, scope, work, readState: () => runtime.inspect().state });
      runtime = createPersistentLivingWorldRuntime({ work, backend, dataRoot: directory, instanceId: sessionId,
        requestState: true, workPrograms: workProgramsFor(work), knowledge: memory.knowledge });
      memory.openArchive().sync(memory.knowledge.projectCommitted(runtime.inspect().state));
      const row = { work, runtime, memory, scope, nativeRoot: directory, knowledgePath };
      // The existing product host adopts retirement/persistence ownership.
      // No second play host and no replacement of its startup-cached source.
      publicationRegistry?.assertListed(work.id);
      livingWorld.registerFreshSession(row);
      return { runtimeId: scope.runtimeId, workId: work.id, sessionId, title: work.title,
        intent: 'resume', source: 'cooperative-publication', requiresRestart: false };
    } catch (error) {
      try { await runtime?.close(); } catch (cleanupError) { error.cleanupError = cleanupError; }
      try { memory?.close(); } catch (cleanupError) { error.memoryCleanupError = cleanupError; }
      throw error;
    }
  }
  return Object.freeze({
    startFreshGame(input) {
      check(); const task = create(input); creating.add(task);
      void task.then(() => creating.delete(task), () => creating.delete(task)); return task;
    },
    async close() {
      closed = true; await Promise.allSettled([...creating]);
      // Registered runtime/memory resources belong to the existing product
      // owner. It closes them with its other sessions, never a parallel owner.
    },
  });
}
