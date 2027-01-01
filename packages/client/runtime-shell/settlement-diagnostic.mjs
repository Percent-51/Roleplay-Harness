const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = value => typeof value === 'string' && value.trim().length > 0;
const index = value => Number.isSafeInteger(value) && value >= 0 && value < 24;

// 原面板独立追加的 narrator、注释或玩家消息不拥有后台结算。
export function settlementTurnId(play) {
  const targets = play?.messageMutation?.targets;
  const stages = targets?.filter(row => row.kinds.includes('retry-stage'));
  const message = stages === undefined ? play?.messages?.at(-1)
    : stages.length === 1 ? play.messages.findLast(row => row.messageId === stages[0].messageId) : null;
  return message?.role === 'assistant' ? message.messageId : undefined;
}

// 正文先交付。只等所见楼层的一笔结算，不把迟到的快照应用到别的楼或存档。
export async function readAfterSettlement(play, read) {
  const { runtimeId, workId, sessionId, settlementPendingTurnId: turnId } = play;
  if (play.lwChronicler?.status === 'pending') {
    const id = play.lwChronicler.turnId;
    const result = await read({ runtimeId, workId, sessionId, waitForLwChroniclerTurnId: id });
    if (result?.sessionId !== sessionId || result.workId !== workId || result.runtimeId !== runtimeId ||
      result.branchId !== play.branchId || result.lwChronicler?.turnId !== id || result.lwChronicler.status === 'pending') return null;
    return result;
  }
  if (play.lwSuggestions?.status === 'pending') {
    const id = play.lwSuggestions.turnId;
    const result = await read({ runtimeId, workId, sessionId, waitForLwOptionsTurnId: id });
    return result?.sessionId === sessionId && result.workId === workId && result.runtimeId === runtimeId &&
      result.branchId === play.branchId && result.lwSuggestions?.turnId === id && result.lwSuggestions.status !== 'pending' ? result : null;
  }
  const scope = runtimeId === 'agent-tavern' ? play.memoryScope : undefined;
  const result = await read({ runtimeId, workId, sessionId, waitForSettlementTurnId: turnId,
    ...(scope?.branchId && { branchId: scope.branchId }) });
  if (result?.sessionId !== sessionId || result.workId !== workId || result.runtimeId !== runtimeId ||
    scope && (scope.branchId !== result.memoryScope?.branchId || scope.workspaceId !== result.memoryScope?.workspaceId) ||
    settlementTurnId(result) !== turnId || result.settlementPendingTurnId) return null;
  return result;
}

export function lwStageResult(snapshot) {
  const receipt = snapshot?.chronicler;
  if (snapshot?.ok !== false && receipt?.status === 'settled') {
    if (receipt.settlementMode === 'full') return '本楼场记已补齐，正文和前台账目未变。';
    if (receipt.settlementMode === 'notes_only') return '仅补记笔记和知情记录，未重新结算世界状态。';
  }
  throw new Error(snapshot?.error?.message || '场记未完成，正文已保留。请在原楼重跑场记。');
}

export function validateStateUpdateFailure(value, invalid) {
  if (!object(value) || !text(value.turnId) || value.status !== 'failed' || value.stateCommitted !== false ||
    value.affectsStateDelta !== true || !text(value.code) || !text(value.protocol) || !text(value.message) ||
    !Array.isArray(value.fields) || value.fields.some(key => !text(key))) invalid();
  return { turnId: value.turnId, status: 'failed', code: value.code, stateCommitted: false, affectsStateDelta: true,
    protocol: value.protocol, fields: [...value.fields], message: value.message };
}

/** Copy only the host's public observation; it is neither a request receipt nor a memory write. */
export function validateSettlementDiagnostic(value, invalid) {
  if (!object(value) || !text(value.turnId) || !['settled', 'failed'].includes(value.status)
    || typeof value.stateCommitted !== 'boolean'
    || (value.code !== undefined && !text(value.code))) invalid();
  const source = value.memoryExcerpts;
  if (!object(source) || !['none', 'registered', 'partial', 'failed'].includes(source.status)
    || !Number.isSafeInteger(source.registered) || source.registered < 0 || source.registered > 24
    || !Array.isArray(source.entries) || source.entries.length > 24
    || !Array.isArray(source.diagnostics) || source.diagnostics.length > 24) invalid();
  const references = row => {
    const result = {};
    for (const key of ['sourceId', 'sourceMessageId']) {
      if (row[key] !== undefined) { if (!text(row[key])) invalid(); result[key] = row[key]; }
    }
    return result;
  };
  const entries = source.entries.map(row => {
    if (!object(row) || !index(row.index) || !text(row.id)
      || !['entity_registry', 'relationship_impression'].includes(row.kind)
      || !text(row.sourceId) || !text(row.sourceMessageId)) invalid();
    return { index: row.index, id: row.id, kind: row.kind, ...references(row) };
  });
  const diagnostics = source.diagnostics.map(row => {
    if (!object(row) || !(row.index === null || index(row.index)) || !text(row.code)) invalid();
    return { index: row.index, code: row.code, ...references(row) };
  });
  return { turnId: value.turnId, status: value.status,
    ...(value.affectsStateDelta === true ? validateStateUpdateFailure(value, invalid) : {}),
    ...(value.code !== undefined ? { code: value.code } : {}), stateCommitted: value.stateCommitted,
    memoryExcerpts: { status: source.status, registered: source.registered, entries, diagnostics } };
}

/** 状态失败留在原楼；辅助记忆提示仍仅用于最近交付楼，不解除未知发送。 */
export function settlementNoteForMessage(play, messageId) {
  if (!['agent-tavern', 'agent-tavern-runtime'].includes(play?.runtimeId)) return null;
  const message = play.messages.find(row => row.messageId === messageId);
  const failure = message?.settlement ?? (play.settlement?.turnId === messageId ? play.settlement : null);
  if (message?.role === 'assistant' && failure?.affectsStateDelta === true && failure.status === 'failed' &&
    failure.stateCommitted === false) return failure;
  const value = play?.settlement;
  if (!['agent-tavern', 'agent-tavern-runtime'].includes(play?.runtimeId) || !value
    || value.status !== 'settled' || value.stateCommitted !== true
    || !['partial', 'failed'].includes(value.memoryExcerpts.status) || !value.memoryExcerpts.diagnostics.length
    || play.generation.state !== 'idle' || play.pendingAcceptance) return null;
  return settlementTurnId(play) === value.turnId && messageId === value.turnId ? value : null;
}
