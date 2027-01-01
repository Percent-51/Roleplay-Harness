export function createWorkshopCardCreateHttpService({ fetch: request = globalThis.fetch } = {}) {
  const methods = ['generate', 'fill', 'saveDraft', 'loadDraft', 'publish', 'publicationOutcome', 'listDrafts', 'preparePublication', 'listPublished', 'readPublished', 'newVersion', 'loadImportedDraft', 'publicationCapabilities', 'setAvailability', 'startPublishedGame'];
  return Object.freeze(Object.fromEntries(methods.map(method => [method, async input => {
    let response;
    try {
      response = await request(`/api/workshop-card-create/${method}`, { method: 'POST', credentials: 'same-origin', cache: 'no-store',
        headers: { 'content-type': 'application/json' }, body: JSON.stringify(input) });
    } catch (cause) { throw Object.assign(new Error(cause.message), { code: 'WORKSHOP_CREATE_TRANSPORT', unknown: ['publish', 'setAvailability', 'startPublishedGame'].includes(method) }); }
    let body;
    try { body = await response.json(); }
    catch { throw Object.assign(new Error('工坊回执无法读取。'), { code: 'WORKSHOP_CREATE_REPLY', unknown: method === 'publish' }); }
    if (!response.ok || body.ok !== true) throw Object.assign(new Error(body.error?.message ?? '工坊没有完成操作。'),
      { code: body.error?.code, fields: body.error?.fields, unknown: method === 'publish' && response.status >= 500 });
    return body.value;
  }])));
}
