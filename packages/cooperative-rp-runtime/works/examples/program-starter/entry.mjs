import { createRuntime, createPersistentRuntime } from '../../../runtime.mjs';
import { createAssemblyPrograms } from './programs.mjs';
import { createAssemblyUi } from './ui.mjs';

// 宿主传准确Work、已准入backend和实例；不在作品中配密钥或另造连接。
export function createAssemblyWork({ work, backend, actorId, instanceId, dataRoot, catalog, initialParts, programVersion = '2', observeReceipt, productIdentity }) {
  const workPrograms = createAssemblyPrograms({ programId: `${work.id}.assembly`, version: programVersion,
    playerId: work.play.playerEntityId, actorId, catalog, initialParts, observeReceipt, productIdentity });
  const options = { work, backend, instanceId, workPrograms };
  const runtime = dataRoot === undefined ? createRuntime(options) : createPersistentRuntime({ ...options, dataRoot, requestState: true });
  return { runtime, workPrograms, ...createAssemblyUi(runtime.createWorkSurface('assembly-panel')) };
}
