import work from './work.json' with { type: 'json' };
import catalog from './catalog.json' with { type: 'json' };
import { createAssemblyWork } from '../program-starter/entry.mjs';
import { createAssemblyPrograms } from '../program-starter/programs.mjs';
import { observeSharedOpening } from '../program-starter/opening-view.mjs';

function parameters() {
  const actorId = work.characters[0].id;
  return { work: structuredClone(work), actorId, catalog: structuredClone(catalog.recipes),
    initialParts: catalog.initialParts, programVersion: catalog.programVersion,
    observeReceipt: observeSharedOpening(work, actorId),
    productIdentity: { id: 'assembly-products', version: '1' } };
}

export function loadTactileMapEntry() {
  const p = parameters();
  return { work: p.work, workPrograms: createAssemblyPrograms({ ...p, version: p.programVersion,
    programId: `${p.work.id}.assembly`, playerId: p.work.play.playerEntityId }) };
}

// 明确新版本/新实例；原两版保持原绑定，不热换已有保存面。
export function openTactileMapWork({ backend, instanceId, dataRoot }) {
  const p = parameters();
  return { ...createAssemblyWork({ ...p, backend, instanceId, dataRoot }), work: p.work, actorId: p.actorId };
}
