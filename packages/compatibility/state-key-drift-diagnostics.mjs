/** 只投影已保存的减少记录，不重跑结算、不改状态。 */
export function projectStateKeyDriftDiagnostics({ session }) {
  const turn = session?.turns?.at(-1), record = turn?.stateKeyDrift;
  if (!record?.domains?.length) return undefined;
  return { turnId: turn.id, turnNumber: record.turnNumber, message: record.message,
    domains: record.domains.map(row => ({ field: row.field, mode: row.mode, beforeKeys: row.beforeKeys, afterKeys: row.afterKeys,
      ...(row.proposalKeys === undefined ? {} : { proposalKeys: row.proposalKeys }),
      lostKeys: row.lostKeys.map(key => ({ key: key.key, reason: key.reason })) })) };
}
