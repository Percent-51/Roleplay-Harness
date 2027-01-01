const fields = ['workspaceId', 'runtimeId', 'workId', 'sessionId', 'branchId'];
export const memoryV2Error = (code, message) => Object.assign(new Error(message), { code });

/** Workspace namespaces v1's four dimensions; do not change the v1 database key. */
export function memoryV2ScopeKey(scope) {
  if (!scope || Object.keys(scope).sort().join(',') !== [...fields].sort().join(',')
    || fields.some(key => typeof scope[key] !== 'string' || !scope[key].trim())) {
    throw memoryV2Error('MEMORY_V2_SCOPE', '必须明确工作空间、底座、作品、存档及分支');
  }
  return JSON.stringify(fields.map(key => scope[key]));
}

export function memoryV2SourceKey(ref) {
  if (!ref || typeof ref.sourceId !== 'string' || !ref.sourceId.trim()
    || !Number.isSafeInteger(ref.revision) || ref.revision < 0) {
    throw memoryV2Error('MEMORY_V2_SOURCE', '原话必须绑定准确来源ID与修订');
  }
  const scope = Object.fromEntries(fields.map(key => [key, ref[key]]));
  return JSON.stringify([memoryV2ScopeKey(scope), ref.sourceId, ref.revision]);
}

export function checkSourceBinding(row, scope, code = 'MEMORY_ARCHIVE_ACCESS') {
  const ref = row.ref;
  if (fields.some(field => row[field] !== undefined && row[field] !== scope[field] || ref && ref[field] !== scope[field]) ||
    ref && (ref.sourceId !== row.sourceId || row.revision !== undefined && row.revision !== ref.revision))
    throw memoryV2Error(code, '来源不属于当前五维范围或与原消息身份不符');
  const revision = ref ? ref.revision : row.revision === undefined ? 0 : row.revision;
  if (!Number.isSafeInteger(revision) || revision < 0) throw memoryV2Error(code, '来源修订须为非负整数');
  return revision;
}
