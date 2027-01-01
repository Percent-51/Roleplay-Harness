// 只改变JSON对象键的发送顺序；不增加可读范围、不删字段、不改变数组时序。
// 单一role/payload入口保持可JSON.parse，便于既有后端和回放继续消费。
const PRIORITY = ['role','payload','work','instructions','principles','presentation',
  'id','name','profile','actor','entities','materials','schedule'];
const ranks = new Map(PRIORITY.map((key,index)=>[key,index]));

function ordered(value) {
  if (Array.isArray(value)) return value.map(ordered);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(Object.keys(value).sort((a,b)=>
    (ranks.get(a)??PRIORITY.length)-(ranks.get(b)??PRIORITY.length) || (a<b?-1:a>b?1:0)
  ).map(key=>[key,ordered(value[key])]));
}

export function modelMessage(role, payload, { indexedHistoryFirst = false, retrievalProfile } = {}) {
  const envelope = ordered({ role, payload });
  if (indexedHistoryFirst && (role === 'host' || role === 'adjudicate') &&
      Array.isArray(payload.materialIndex) && payload.materialIndex.length) {
    // 相同的旧材料索引排在本轮会变的说明、原文和任务之前；不重用任何资料或执行结果。
    const { work, materialIndex, ...active } = envelope.payload;
    envelope.payload = { ...(work === undefined ? {} : { work }), materialIndex, ...active };
  }
  if (indexedHistoryFirst && role === 'adjudicate' && payload.principles && payload.entityCatalog) {
    // Keep the current authorized directory ahead of per-turn history; never share it across roles.
    const { principles, entityCatalog, ...active } = envelope.payload;
    envelope.payload = { principles, entityCatalog, ...active };
  }
  if ((indexedHistoryFirst || retrievalProfile) && Array.isArray(payload.queryReplies)) {
    // 首问、补查及校验返工共用布局；返工回执不截断未变的工单和既有查阅结果。
    const { version, queryReplies, repair, ...stable } = envelope.payload;
    envelope.payload = { ...stable, version, queryReplies, ...(repair === undefined ? {} : { repair }) };
  }
  return JSON.stringify(envelope);
}
