const labels = { name: '作品 / 角色名称', player: '玩家身份', description: '人物描述', personality: '性格特征', scenario: '场景设定', first_mes: '开场正文' };
const issue = message => Object.assign(new Error(message), { code: 'AUTHOR_DRAFT_TIMELINE_INVALID' });
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
export function authorDraftTimelineScope(timeline) {
  const checkpoint = timeline?.checkpoint;
  return JSON.stringify([timeline?.projectId, timeline?.sourceId, timeline?.profileSha256, timeline?.sourceArchiveDigest,
    checkpoint?.projectId, checkpoint?.sequence, checkpoint?.version, checkpoint?.headSha256, checkpoint?.candidateSha256]);
}
export function authorDraftEntryLabel(entry) {
  if (entry.kind === 'source') return 'v0 · 原始文档';
  if (entry.kind === 'confirmed') return `v${entry.version} · 已确认`;
  const status = { pending: '待确认', inactive: '未激活', superseded: '已被新提案替代', rejected: '已拒绝', revised: '已修订', confirmed: '已确认提案' }[entry.status] ?? '未确认提案';
  return `${entry.origin === 'model' ? '模型' : '手工'}提案 ${entry.ordinal ?? ''} · ${status}`;
}
export function authorDraftFieldValue(value) {
  if (value === null) return 'null';
  if (typeof value === 'boolean' || typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value === 'string') return value === '' ? '（空文本）' : value;
  throw issue('草稿字段不是当前支持的文本或标量类型。');
}
export function authorDraftTimelineView(timeline) {
  if (timeline?.format !== 'dsh-author-draft-timeline@1' || typeof timeline.projectId !== 'string'
    || !object(timeline.checkpoint) || timeline.checkpoint.projectId !== timeline.projectId
    || !Number.isSafeInteger(timeline.checkpoint.sequence) || timeline.checkpoint.sequence < 0
    || !Number.isSafeInteger(timeline.checkpoint.version) || timeline.checkpoint.version < 0
    || !Array.isArray(timeline.registry) || timeline.registry.length === 0 || !Array.isArray(timeline.versions) || timeline.versions.length === 0
    || !Array.isArray(timeline.proposals)) throw issue('草稿时间线未读完整，请刷新当前项目。');
  const ids = new Set(), fieldIds = new Set();
  const registry = timeline.registry.map(row => {
    if (!row || typeof row.fieldId !== 'string' || !row.fieldId.trim() || fieldIds.has(row.fieldId)
      || !['string', 'number', 'boolean', 'null'].includes(row.type)) throw issue('草稿字段声明不完整或重复。');
    fieldIds.add(row.fieldId); return { ...row, label: labels[row.fieldId] ?? row.fieldId };
  });
  const entry = (row, ordinal) => {
    if (!row || typeof row.id !== 'string' || ids.has(row.id) || !object(row.fields)
      || registry.some(field => !Object.hasOwn(row.fields, field.fieldId))) throw issue('草稿版本缺少完整字段。');
    ids.add(row.id); for (const field of registry) {
      const value = row.fields[field.fieldId]; authorDraftFieldValue(value);
      if ((value === null ? 'null' : typeof value) !== field.type) throw issue('草稿字段值与原声明类型不同。');
    }
    return { ...row, ordinal, label: authorDraftEntryLabel({ ...row, ordinal }) };
  };
  const versions = timeline.versions.map((row, index) => {
    if (row.version !== index || row.kind !== (index === 0 ? 'source' : 'confirmed')
      || index > 0 && row.status !== 'confirmed') throw issue('确认版本不是当前项目的连续确认链。');
    return entry(row);
  });
  if (versions.at(-1).version !== timeline.checkpoint.version) throw issue('确认版本与当前项目检查点不同，请刷新。');
  const proposals = timeline.proposals.map((row, index) => {
    if (row.kind !== 'proposal' || !['pending', 'inactive', 'superseded', 'rejected', 'revised', 'confirmed'].includes(row.status)
      || !Number.isSafeInteger(row.baseVersion) || row.baseVersion < 0 || row.baseVersion >= versions.length) throw issue('提案记录缺少原状态或基础版本。');
    return entry(row, index + 1);
  });
  return { registry, versions, proposals, entries: [...versions, ...proposals], current: versions.at(-1),
    defaultEntryId: versions.at(-2)?.id ?? versions.at(-1).id };
}
export function authorDraftEntryDifferences(view, entryId, baselineEntryId = view.current.id) {
  const selected = view.entries.find(row => row.id === entryId);
  const baseline = view.entries.find(row => row.id === baselineEntryId);
  if (!selected || !baseline) throw issue('所选草稿已不在当前项目，请重新选择。');
  return view.registry.flatMap(field => Object.is(baseline.fields[field.fieldId], selected.fields[field.fieldId]) ? []
    : [{ fieldId: field.fieldId, label: field.label, type: field.type, before: baseline.fields[field.fieldId], after: selected.fields[field.fieldId] }]);
}
