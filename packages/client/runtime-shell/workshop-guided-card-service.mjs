import { createWorkshopCardAdoption } from './workshop-edit-card-service.mjs';

/** 通用新卡消费自己的 revision 合同，不借用另一套作者项目的五字段 checkpoint。 */
export function createWorkshopGuidedCardService({ workshop }) {
  const adoptCard = createWorkshopCardAdoption(workshop);
  const unwrap = async reply => {
    const result = await reply;
    if (result?.ok !== true) throw Object.assign(new Error(result?.error?.message ?? '制作助手未完成操作。'), result?.error);
    return result.value;
  };
  const read = projectId => unwrap(workshop.authorWorkbenchGetState({ projectId }));
  return Object.freeze({
    adoptionRuntimeChoices: workshop.adoptionRuntimeChoices,
    create: () => unwrap(workshop.createGuidedBlankWork({ runtimeId: 'sillytavern' })),
    read,
    submit: ({ projectId, text, modelSelection }) => unwrap(workshop.submitOpeningGuide({ projectId, text, ...(modelSelection ? { modelSelection } : {}) })),
    confirm: ({ projectId, sessionId, binding, requestId }) => unwrap(workshop.confirmGuidedCard({ projectId, sessionId, binding, requestId })),
    reject: ({ projectId, binding, reason }) => unwrap(workshop.rejectAuthorWorkbench({ projectId, binding, reason })),
    close: ({ projectId, checkpoint }) => unwrap(workshop.closeAuthorWorkbench({ projectId, checkpoint })),
    async adopt(projectId, targetRuntimeId = 'sillytavern', expectedRevision) {
      const revision = expectedRevision ?? (await read(projectId)).state.version;
      return adoptCard({ kind: 'project', projectId }, revision, targetRuntimeId);
    },
  });
}
