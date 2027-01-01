/** Browser-only companion: serve as an ES module; do not import the Node adapter into the client graph. */
export async function createRph02RealHostBrowserProps({ instanceId, workshopEndpoint, cardImportEndpoint, ecosystemEndpoints, fetchImpl = globalThis.fetch } = {}) {
  if (typeof instanceId !== 'string' || !instanceId || workshopEndpoint !== '/api/rph-0.2/workshop' || typeof fetchImpl !== 'function')
    throw new TypeError('独立 0.2 工坊公开 bootstrap 无效');
  let pending = 0; const listeners = new Set();
  const notify = () => { for (const listener of listeners) listener(); };
  const invoke = async (method, input, headers = {}) => {
    pending++; notify();
    try {
      const response = await fetchImpl(workshopEndpoint, { method: 'POST', credentials: 'same-origin',
        headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify({ instanceId, method, input }) });
      const result = await response.json();
      if (typeof result?.ok !== 'boolean' || !response.ok && result.ok) throw new Error('工坊未交付有效回执');
      return result;
    } catch {
      return { ok: false, error: { code: 'CREATOR_TRANSPORT_FAILED', message: '工坊连接未完成，保留原输入并核对宿主', unknown: true } };
    } finally { pending--; notify(); }
  };
  const boot = await invoke('bootstrap', {}); if (!boot.ok) throw Object.assign(new Error(boot.error.message), boot.error);
  const service = {
    kind: 'http', capabilities: Object.freeze(boot.value.capabilities), supportsRuntime: id => boot.value.runtimeIds.includes(id),
    adoptionRuntimeChoices: Object.freeze(boot.value.adoptionRuntimeChoices ?? []),
    hasPendingCurrentAuthor: () => pending > 0,
    subscribeCurrentAuthor(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    hasLockedAuthorDialogue: () => false, hasUnresolvedAuthorMutation: () => false,
  };
  for (const method of ['createBlankWork', 'createGuidedBlankWork', 'listProjects', 'enterAuthorWorkbench', 'authorWorkbenchGetState',
    'readOpeningGuide', 'submitOpeningGuide', 'proposeAuthorWorkbench', 'reviseAuthorWorkbench', 'confirmAuthorWorkbench',
    'rejectAuthorWorkbench', 'closeAuthorWorkbench', 'setPermission', 'adoptCard', 'readCardAdoption', 'listCardAdoptions']) service[method] = input => invoke(method, input);
  service.confirmGuidedCard = async ({ sessionId, ...input }) => {
    const response = await fetchImpl('/desktop02-approval', { method: 'POST', credentials: 'same-origin',
      headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'agent-proposal', sessionId, proposalId: input.binding.proposalId }) });
    const approval = await response.json();
    if (!response.ok || approval.ok !== true) return approval;
    return invoke('confirmAuthorWorkbench', input, { 'x-desktop02-approval': approval.value.confirmation });
  };
  const cardImportService = cardImportEndpoint === '/api/rph-0.2/card-import' ? Object.freeze(Object.fromEntries(['import', 'read', 'cover'].map(method => [method,
    async input => {
      try {
        const response = await fetchImpl(cardImportEndpoint, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ instanceId, method, input }) });
        const result = await response.json();
        if (!response.ok && result.ok || typeof result.ok !== 'boolean') throw new Error('导入回执无法读取');
        return result;
      } catch { return { ok: false, error: { code: 'CARD_IMPORT_NO_RECEIPT', message: '采用回执未收到，请先核对作品库。', unknown: true } }; }
    }]))) : undefined;
  const ecosystemService = ecosystemEndpoints ? Object.freeze(Object.fromEntries(Object.entries({
    backupExport: '/api/rph-0.2/backup/export', backupRestore: '/api/rph-0.2/backup/restore',
    uiCapabilities: '/api/rph-0.2/ui-capabilities', socialChat: '/api/rph-0.2/social-chat',
  }).filter(([name, endpoint]) => ecosystemEndpoints[name] === endpoint).map(([name, endpoint]) => [name, async (method, input = {}) => {
    const response = await fetchImpl(endpoint, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ instanceId, method, input }) }); return response.json();
  }]))) : undefined;
  return Object.freeze({ creatorWorkbenchService: Object.freeze(service), ...(cardImportService ? { cardImportService } : {}),
    ...(cardImportService && boot.value.runtimeIds.includes('sillytavern') && boot.value.capabilities.openingGuide
      ? { guidedCardAuthoringEnabled: true } : {}),
    ...(ecosystemService ? { ecosystemService } : {}) });
}
