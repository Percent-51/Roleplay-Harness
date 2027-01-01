import { exact, fail, sameBinding, validateSelectionBinding, validateConfirmedSelection, YUNYANG_SELECTION_BINDING } from './yunyang-composed-grants.product-0.1.mjs';

/** No guessed endpoint: the authenticated existing host supplies these methods. */
export function createYunyangSelectionHttpPort({ fetchImpl = globalThis.fetch } = {}) {
  return Object.fromEntries(['selectionRead', 'selectionPreview', 'selectionConfirm', 'selectionReadRequest', 'selectionResourceRead', 'sessionResourceRead'].map(method => [method, async input => {
    const response = await fetchImpl('/api/cooperative-work-ui', { method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ method, input }) });
    let reply; try { reply = await response.json(); } catch (cause) { throw Object.assign(new Error('无法读取原问卷回执。', { cause }), { code: 'INVALID_HTTP_REPLY' }); }
    if (!response.ok || reply?.ok !== true) {
      if (['selectionResourceRead', 'sessionResourceRead'].includes(method)) throw Object.assign(new Error(reply?.error?.message ?? `原资源请求失败（HTTP ${response.status}）。`), { code: reply?.error?.code ?? 'RUNTIME_HTTP_ERROR', unknown: reply?.error?.unknown === true, commitStatus: reply?.error?.commitStatus, retryable: reply?.error?.retryable === true });
      fail(reply?.error?.code ?? 'RUNTIME_HTTP_ERROR', reply?.error?.message ?? `原问卷请求失败（HTTP ${response.status}）。`);
    }
    return reply.value;
  }]));
}
export function createYunyangSelectionService({ capability, port = createYunyangSelectionHttpPort() }) {
  if (capability?.enabled !== true || !['selectionRead', 'selectionPreview', 'selectionConfirm'].every(key => typeof port?.[key] === 'function')) return undefined;
  const binding = validateSelectionBinding(capability.binding);
  return Object.freeze({ binding, selectionRead: input => port.selectionRead(input),
    selectionPreview: input => port.selectionPreview(input), selectionConfirm: input => port.selectionConfirm(input),
    ...(typeof port.selectionReadRequest === 'function' && {
      selectionReadRequest: input => port.selectionReadRequest(input),
    }) });
}
export function createYunyangSelectionController({ service, makeId = () => crypto.randomUUID(), onConfirmed = async () => {} }) {
  let state = { form: null, answers: [], preview: null, confirmation: null, confirmed: null, unknown: false, busy: false, error: null };
  const listeners = new Set(), publish = patch => { state = { ...state, ...patch }; for (const fn of listeners) fn(state); };
  const binding = YUNYANG_SELECTION_BINDING;
  function ready() { if (!service) fail('YUNYANG_SELECTION_UNAVAILABLE', '原完整云养问卷尚未接入'); }
  function answersValid(answers) { return state.form && answers.length === 16 && answers.every((value, index) => Number.isInteger(value) && value >= 0 && value < state.form.questions[index].options.length); }
  async function accept(value) { const confirmed = validateConfirmedSelection(value, state.confirmation.requestId); publish({ confirmed, unknown: false, error: null });
    try { await onConfirmed(confirmed); } catch (error) { publish({ error }); } return true; }
  async function observe(operation) {
    if (state.busy) return false;
    publish({ busy: true, error: null });
    try { return await operation(); } catch (error) { publish({ error }); return false; } finally { publish({ busy: false }); }
  }
  return {
    getSnapshot: () => state, subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    canRecover: () => typeof service?.selectionReadRequest === 'function',
    async read() { if (state.unknown || state.confirmation) return false; return observe(async () => {
      ready(); const value = await service.selectionRead({ binding });
      if (!exact(value, ['binding', 'questions', 'pages', 'availableCandidateIds']) || JSON.stringify(value.availableCandidateIds) !== '["C11"]' || !sameBinding(value.binding, binding) || !Array.isArray(value.questions)
        || value.questions.length !== 16 || !Array.isArray(value.pages) || !value.questions.every(row => typeof row.id === 'string'
          && typeof row.title === 'string' && Array.isArray(row.options) && row.options.length && row.options.every(item => typeof item === 'string'))
        || new Set(value.questions.map(row => row.id)).size !== 16) fail('YUNYANG_SELECTION_RESULT', '须为原16题/选项与页面。');
      publish({ form: structuredClone(value), answers: Array(16).fill(null), preview: null }); return true;
    }); },
    setAnswer(index, value) {
      if (state.busy || state.confirmation || !state.form || !Number.isInteger(index) || index < 0 || index >= 16
        || !Number.isInteger(value) || value < 0 || value >= state.form.questions[index].options.length) return false;
      const answers = [...state.answers]; answers[index] = value; publish({ answers, preview: null, error: null }); return true;
    },
    async preview() { if (state.confirmation || !answersValid(state.answers)) return false; return observe(async () => {
      ready(); const answers = [...state.answers], value = await service.selectionPreview({ binding, answers });
      if (!exact(value, ['binding', 'answers', 'candidates', 'data']) || !sameBinding(value.binding, binding)
        || JSON.stringify(value.answers) !== JSON.stringify(answers) || !Array.isArray(value.candidates) || value.candidates.length !== 3
        || value.candidates.some(row => typeof row?.id !== 'string') || new Set(value.candidates.map(row => row.id)).size !== 3)
        fail('YUNYANG_SELECTION_RESULT', '须为原同答案的三候选推荐。');
      publish({ preview: structuredClone(value) }); return true;
    }); },
    async confirm(candidateId) {
      if (state.busy || state.confirmation || candidateId !== 'C11' || !state.preview?.candidates.some(row => row.id === candidateId)) return false;
      return observe(async () => {
        ready(); const confirmation = { binding: structuredClone(binding), answers: [...state.preview.answers], candidateId, requestId: makeId() };
        publish({ confirmation });
        // Once creation dispatch starts, any missing/invalid reply remains unknown.
        try { const value = await service.selectionConfirm(structuredClone(confirmation));
          if (exact(value, ['binding', 'requestId', 'status']) && sameBinding(value.binding, binding) && value.requestId === confirmation.requestId && value.status === 'unknown') { publish({ unknown: true }); return false; }
          return await accept(value); }
        catch (error) { publish({ unknown: true }); throw error; }
      });
    },
    async recover() {
      if (!state.unknown || !state.confirmation) return false;
      return observe(async () => {
        if (typeof service?.selectionReadRequest !== 'function') fail('YUNYANG_SELECTION_QUERY_UNAVAILABLE', '原创建确认只读查询尚未接入');
        const confirmation = state.confirmation, value = await service.selectionReadRequest({ binding, requestId: confirmation.requestId });
        if (state.confirmation !== confirmation || !sameBinding(value?.binding, binding) || value.requestId !== confirmation.requestId) fail('YUNYANG_SELECTION_RESULT', '查询不属于原创建确认。');
        if (exact(value, ['binding', 'requestId', 'status']) && value.status === 'unknown') return false;
        return accept(value);
      });
    },
  };
}
