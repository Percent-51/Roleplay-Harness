export const failure = (code, message, details = {}) => Object.assign(new Error(message), { code, ...details });
export const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
export const clone = value => structuredClone(value);
export function requireText(value, name) {
  if (typeof value !== 'string' || !value.trim()) throw failure('INPUT_INVALID', `${name}需要非空文本`);
  return value;
}
export function identifier(value, name = 'ID') {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$/.test(value) ||
    /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(value)) throw failure('INPUT_INVALID', `${name}需要安全单段标识`);
  return value;
}
export function jsonData(value, seen = new Set()) {
  if (value === null || ['string', 'boolean'].includes(typeof value) || typeof value === 'number' && Number.isFinite(value)) return;
  if (!value || typeof value !== 'object' || seen.has(value) || !Array.isArray(value) &&
    ![Object.prototype, null].includes(Object.getPrototypeOf(value))) throw failure('INPUT_INVALID', '需要无循环的纯 JSON 数据');
  seen.add(value);
  for (const [key, item] of Object.entries(value)) {
    if (['__proto__', 'constructor', 'prototype'].includes(key)) throw failure('INPUT_INVALID', 'JSON 含保留字段');
    jsonData(item, seen);
  }
  seen.delete(value);
}
export function freeze(value) {
  if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
}
export function sameFence(session, fence) {
  return session.sessionId === fence.sessionId && session.branchId === fence.branchId && session.revision === fence.revision;
}
export const fenceOf = session => ({ sessionId: session.sessionId, branchId: session.branchId, revision: session.revision });
