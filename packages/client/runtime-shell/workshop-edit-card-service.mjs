/** 已有卡使用原 Agent 会话、工作副本与正式导入；不创建新卡引导项目。 */
export function createWorkshopEditCardService({ agents, workshop }) {
  const sessions = new Map();
  const adoptCard = createWorkshopCardAdoption(workshop);
  const session = async work => {
    if (!sessions.has(work.workId)) sessions.set(work.workId, agents.open({ kind: 'workshop', runtimeId: 'sillytavern', workId: work.workId }));
    return (await sessions.get(work.workId)).sessionId;
  };
  const read = async work => {
    const sessionId = await session(work);
    return { ...await agents.readEditState({ sessionId }), sessionId };
  };
  return Object.freeze({
    adoptionRuntimeChoices: workshop.adoptionRuntimeChoices,
    read,
    async setPermission(work, permission) {
      await agents.setPermission({ sessionId: await session(work), permission }); return read(work);
    },
    async submit(work, { text, messages, modelSelection }) {
      const reply = await agents.run({ sessionId: await session(work), requestId: crypto.randomUUID(),
        messages: [...messages, { role: 'user', text }], ...(modelSelection ? { modelSelection } : {}) });
      return { ...await read(work), text: reply.text };
    },
    async decide(work, proposalId, accept) {
      await agents[accept ? 'approve' : 'reject']({ sessionId: await session(work), proposalId }); return read(work);
    },
    async undo(work, expectedRevision) {
      await agents.undoEdit({ sessionId: await session(work), expectedRevision }); return read(work);
    },
    async adopt(work, targetRuntimeId = 'sillytavern', expectedRevision) {
      const revision = expectedRevision ?? (await read(work)).revision;
      return adoptCard({ kind: 'edit-card', sessionId: await session(work) }, revision, targetRuntimeId);
    },
    async close() { await Promise.all([...sessions.values()].map(async value => agents.close({ sessionId: (await value).sessionId }))); },
  });
}

/** The client sends source identity and selection; the host owns adoption. */
export function createWorkshopCardAdoption(workshop) {
  return async (source, expectedRevision, targetRuntimeId) => {
    const reply = await workshop.adoptCard({ source, targetRuntimeId, expectedRevision });
    if (reply?.ok !== true) throw Object.assign(new Error(reply?.error?.message ?? '采用失败'), reply?.error);
    return reply.value;
  };
}
