const controllers = new WeakMap();
const copyDraft = draft => ({ ...draft });
const titleOf = preview => `${preview.作品} · ${preview.新版本 ?? preview.版本}`;
const exactKeys = (value, keys) => value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const validOutcome = (value, confirmationId, workId) => exactKeys(value, value?.state === 'published'
  ? ['confirmationId', 'state', 'target'] : ['confirmationId', 'state']) && value.confirmationId === confirmationId
  && (value.state === 'unknown' || value.state === 'published'
    && exactKeys(value.target, ['runtimeId', 'workId', 'sessionId', 'intent'])
    && value.target.runtimeId === 'cooperative-rp-runtime' && value.target.workId === workId
    && typeof value.target.sessionId === 'string' && value.target.sessionId.length > 0
    && value.target.sessionId.trim() === value.target.sessionId && value.target.intent === 'resume');

export function getCooperativeAuthorController(service, { workId = '', onPublished = async () => {} } = {}) {
  let scoped = controllers.get(service);
  if (!scoped) controllers.set(service, scoped = new Map());
  if (!scoped.has(workId)) scoped.set(workId, createCooperativeAuthorController({ service, workId, onPublished }));
  return scoped.get(workId);
}

export function createCooperativeAuthorController({ service, workId = '', onPublished = async () => {} }) {
  const listeners = new Set();
  let revision = 0;
  let state = { draft: { purpose: workId ? 'revise' : 'new', mode: workId ? 'patch' : 'full', workId,
    version: '', baseVersion: '', source: '' }, operation: null, confirmation: null, published: null,
    publicationUnknown: false, error: null, notice: '' };
  const publish = patch => { state = { ...state, ...patch }; for (const listener of listeners) listener(); };
  const inputOf = draft => ({ mode: draft.mode, source: draft.source, workId: draft.workId, version: draft.version,
    ...(draft.purpose === 'revise' ? { baseVersion: draft.baseVersion } : {}) });
  const canRecoverPublication = () => service.capabilities?.publicationOutcomeQuery === true
    && typeof service.publicationOutcome === 'function';
  async function acceptPublication(approved, target) {
    publish({ published: { target, confirmationId: approved.confirmationId,
      preview: approved.preview, draft: approved.draft, title: titleOf(approved.preview) },
      confirmation: null, publicationUnknown: false, error: null,
      notice: '已发布新版，原档未切换。可明确试玩已发布版本。' });
    try { await onPublished(); }
    catch { publish({ notice: '新版已经发布，作品库刷新未完成；请用原刷新按钮重读目录后试玩。' }); }
    return true;
  }
  async function recoverPublication() {
    if (state.operation || !state.publicationUnknown || !state.confirmation) return false;
    if (!canRecoverPublication()) {
      publish({ error: { code: 'COOPERATIVE_AUTHOR_PUBLICATION_QUERY_UNAVAILABLE', message: '原只读发布查询尚未接入' },
        notice: '原只读发布查询尚未接入；确认与稿件保留，不再次发布。' });
      return false;
    }
    const approved = state.confirmation, token = revision;
    const confirmationId = approved.confirmationId, workId = approved.draft.workId;
    const current = () => revision === token && state.confirmation === approved
      && approved.confirmationId === confirmationId && approved.draft.workId === workId;
    publish({ operation: 'publication-outcome', error: null, notice: '' });
    try {
      const result = await service.publicationOutcome({ confirmationId, workId });
      if (!current()) return false;
      if (!result.ok) { publish({ error: result.error }); return false; }
      if (!validOutcome(result.value, confirmationId, workId)) {
        publish({ error: { code: 'COOPERATIVE_AUTHOR_RESULT_INVALID', message: '只读发布查询未返回同确认的准确结果，确认与稿件保留。' } });
        return false;
      }
      if (result.value.state === 'unknown') {
        publish({ notice: '此次发布仍未确认，确认与稿件保留；不会再次发布。' });
        return false;
      }
      return await acceptPublication(approved, result.value.target);
    } catch (error) {
      if (current()) publish({ error });
      return false;
    } finally { publish({ operation: null }); }
  }
  return Object.freeze({
    getSnapshot: () => state,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    canRecoverPublication,
    recoverPublication,
    setDraft(field, value) {
      if (state.publicationUnknown || ['publish', 'publication-outcome', 'trial'].includes(state.operation)) return false;
      if (!Object.hasOwn(state.draft, field) || typeof value !== 'string') return false;
      const draft = { ...state.draft };
      if (field === 'purpose') {
        if (!['new', 'revise'].includes(value) || (value === 'revise' && !workId)) return false;
        Object.assign(draft, { purpose: value, workId: value === 'revise' ? workId : '', mode: value === 'revise' ? 'patch' : 'full', baseVersion: '' });
      } else {
        if ((field === 'workId' && draft.purpose === 'revise') || (field === 'mode' && !['full', 'patch'].includes(value))) return false;
        draft[field] = value;
      }
      if (JSON.stringify(draft) === JSON.stringify(state.draft)) return true;
      revision++;
      publish({ draft, confirmation: null, error: null, notice: '' });
      return true;
    },
    async preview() {
      if (state.operation || state.publicationUnknown) return false;
      const draft = copyDraft(state.draft), token = ++revision;
      publish({ operation: 'preview', confirmation: null, error: null, notice: '' });
      try {
        const result = await service.preview(inputOf(draft));
        if (token !== revision) return false;
        if (!result.ok) { publish({ error: result.error }); return false; }
        publish({ confirmation: { ...result.value, draft }, notice: '预览已就绪，请核对后确认发布。' });
        return true;
      } finally { publish({ operation: null }); }
    },
    async publishConfirmed() {
      if (state.operation || !state.confirmation) return false;
      if (state.publicationUnknown) return recoverPublication();
      const approved = state.confirmation;
      publish({ operation: 'publish', error: null, notice: '' });
      try {
        const result = await service.publish({ confirmationId: approved.confirmationId, workId: approved.draft.workId });
        if (!result.ok) {
          const stale = ['COOPERATIVE_AUTHOR_CONFIRMATION_STALE', 'COOPERATIVE_AUTHOR_CONFIRMATION_CHANGED'].includes(result.error.code);
          publish({ error: result.error, publicationUnknown: !stale && result.error.unknown === true,
            ...(stale ? { confirmation: null } : {}) }); return false;
        }
        return await acceptPublication(approved, result.value);
      } finally { publish({ operation: null }); }
    },
    async startTrial(onTrial) {
      if (state.operation || state.publicationUnknown || !state.published) return false;
      const receipt = state.published;
      publish({ operation: 'trial', error: null });
      try { return await onTrial({ ...receipt.target, title: receipt.title, source: 'cooperative-publication' }); }
      finally { publish({ operation: null }); }
    },
  });
}
