import { readFile } from 'node:fs/promises';
import { loadWork } from '../../../work.mjs';
import { createWorkUiReadProjection } from '../../../work-ui-read-projection.mjs';
import { createAssemblyWork } from '../program-starter/entry.mjs';
import { createAssemblyPrograms } from '../program-starter/programs.mjs';
import { observeSharedOpening } from '../program-starter/opening-view.mjs';

const editions = JSON.parse(await readFile(new URL('./catalog.json', import.meta.url), 'utf8'));

async function loadTactileMapParameters(edition) {
  const rules = editions[edition];
  if (!rules) throw new Error(`未知作者版本：${edition}`);
  const work = await loadWork(new URL(`./work.${edition}.json`, import.meta.url));
  const actorId = work.characters[0].id;
  return { work, actorId,
    catalog: rules.recipes, initialParts: rules.initialParts, programVersion: rules.programVersion,
    observeReceipt: observeSharedOpening(work, actorId) };
}

// 只给受信宿主Work与能力；不创建Runtime、存储、backend或UI客户端。
export async function loadTactileMapEntry({ edition }) {
  const { work, actorId, catalog, initialParts, programVersion, observeReceipt } = await loadTactileMapParameters(edition);
  const workPrograms = createAssemblyPrograms({ programId: `${work.id}.assembly`, version: programVersion,
    playerId: work.play.playerEntityId, actorId, catalog, initialParts, observeReceipt });
  return { work, workPrograms };
}

// 原游玩装配保同一参数合同，旧版目录、Work与程序版本一起保留。
export async function openTactileMapWork({ edition, backend, instanceId, dataRoot }) {
  const parameters = await loadTactileMapParameters(edition), { work, actorId } = parameters;
  const game = createAssemblyWork({ ...parameters, backend, instanceId, dataRoot });
  const display = createWorkUiReadProjection({ client: game.client, viewId: 'inventory', project: data => ({
    剩余连接块: data.parts, 触觉节点: data.components, 节点目录: data.recipes,
  }) });
  return { ...game, display, work, actorId };
}
