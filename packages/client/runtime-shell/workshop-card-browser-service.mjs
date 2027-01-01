import { createWorkshopCardAdoption } from './workshop-edit-card-service.mjs';
import { cardFieldPath } from './workshop-card-browser-model.mjs';
import { createSourceDraft } from '../../desktop-product/workshop-card-source-model.mjs';

export function createWorkshopCardBrowserService({ originalCardWorkshop, workshop }) {
  const scope = work => ({ runtimeId: work.runtimeId, workId: work.workId });
  const blocks = originalCardWorkshop.cardBlocks;
  const read = async work => {
    const blockList = blocks ? await blocks.listBlocks(work.workId) : undefined;
    return { ...await originalCardWorkshop.readContents({ scope: scope(work) }), ...(blockList ? { blockList } : {}) };
  };
  const adopt = workshop?.adoptCard ? createWorkshopCardAdoption(workshop) : null;
  return Object.freeze({ read,
    adoptionRuntimeChoices: workshop?.adoptionRuntimeChoices,
    async save(work, expectedRevision, changes, selected) {
      if (!blocks || selected?.block !== 'templates') return originalCardWorkshop.saveContents({ scope: scope(work), expectedRevision, changes });
      const detail = await this.readUi(work, selected.id);
      const result = await blocks.writeBlock(work.workId, detail.block.id, {
        changes: changes.map(change => ({ path: cardFieldPath(change.path), value: change.value })),
      }, expectedRevision);
      return { ...await read(work), saved: result.saved };
    },
    ...(blocks ? { async readUi(work, path) {
      const listed = await blocks.listBlocks(work.workId), block = listed.blocks.find(row => row.type === 'ui' && row.path === path);
      if (!block) throw Object.assign(new Error('该 UI 块已不存在，请重新读取。'), { code: 'WORKSHOP_COPY_BLOCK_NOT_FOUND' });
      return blocks.readBlock(work.workId, block.id);
    } } : {}),
    ...(typeof originalCardWorkshop.previewCard === 'function' ? { previewUi(card, changes) {
      const draft = createSourceDraft(card);
      for (const change of changes) draft.replaceSection({ path: change.path, value: change.value });
      return originalCardWorkshop.previewCard({ card: draft.snapshot().card, kind: 'ui' });
    } } : {}),
    addWorldbook: (work, expectedRevision, path) => originalCardWorkshop.saveContents({ scope: scope(work), expectedRevision, changes: [], appendWorldbook: { path } }),
    undo: (work, expectedRevision) => originalCardWorkshop.undoContents({ scope: scope(work), expectedRevision }),
    ...(adopt ? { adopt: async (work, targetRuntimeId = 'sillytavern', expectedRevision) => adopt({ kind: 'working-copy', ...scope(work) },
      expectedRevision ?? (await read(work)).revision, targetRuntimeId) } : {}),
  });
}
