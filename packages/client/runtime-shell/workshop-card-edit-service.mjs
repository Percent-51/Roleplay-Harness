export function createWorkshopCardEditHttpService({ fetch: request = globalThis.fetch } = {}) {
  return service(request, '/api/workshop-card-edit', ['read', 'propose', 'cancel', 'confirm']);
}
export function createWorkshopCardAllInquiryHttpService({ fetch: request = globalThis.fetch } = {}) {
  return service(request, '/api/workshop-card-edit/all-inquiry', ['read', 'proposeBatch', 'decideItem']);
}
export function createWorkshopCardAutomaticHttpService({ fetch: request = globalThis.fetch } = {}) {
  return service(request, '/api/workshop-card-edit/automatic', ['read', 'apply', 'confirm', 'reject', 'undoLast', 'startPlay']);
}
function service(request, endpoint, methods) {
  if (typeof request !== 'function') throw new TypeError('需要工坊受认证连接的 fetch。');
  const call = async (method, input) => {
    const response = await request(`${endpoint}/${method}`, { method: 'POST',
      headers: { 'content-type': 'application/json' }, body: JSON.stringify(input) });
    const result = await response.json();
    if (!response.ok || result.ok !== true) throw Object.assign(new Error(result.error?.message ?? '工坊未完成操作。'), { code: result.error?.code });
    return result.value;
  };
  return Object.freeze(Object.fromEntries(methods.map(method => [method, input => call(method, input)])));
}
