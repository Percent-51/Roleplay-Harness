/** 未决开档按原runtime/work身份查询；旧supplied controller可只提供singleton。 */
export function uncertainOpenForWork(snapshot, work) {
  if (!work) return null;
  const records = Array.isArray(snapshot.uncertainOpens) ? snapshot.uncertainOpens
    : snapshot.uncertainOpen ? [snapshot.uncertainOpen] : [];
  return records.find(record => record.runtimeId === work.runtimeId && record.workId === work.workId) ?? null;
}
