export function createWorkshopCardImportHttpService({ fetch: request = globalThis.fetch } = {}) {
  return Object.freeze(Object.fromEntries(['importCard', 'save', 'open', 'listImports', 'edit'].map(method => [method, async input => {
    let response;
    try { response = await request(`/api/workshop-card-import/${method}`, { method: 'POST', credentials: 'same-origin', cache: 'no-store',
      headers: { 'content-type': 'application/json' }, body: JSON.stringify(input) }); }
    catch (cause) { throw Object.assign(new Error(cause.message), { code: 'WORKSHOP_IMPORT_TRANSPORT', unknown: method === 'save' || method === 'edit' }); }
    let body;
    try { body = await response.json(); }
    catch { throw Object.assign(new Error('导入回执无法读取。'), { code: 'WORKSHOP_IMPORT_REPLY', unknown: method === 'save' || method === 'edit' }); }
    if (!response.ok || body.ok !== true) throw Object.assign(new Error(body.error?.message ?? '导入未完成。'), { code: body.error?.code });
    return body.value;
  }])));
}
