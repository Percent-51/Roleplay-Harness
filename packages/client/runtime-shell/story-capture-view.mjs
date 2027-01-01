const issue = (code, message) => Object.assign(new Error(message), { code });
const hasText = value => typeof value === 'string' && value.trim().length > 0;
const revision = value => hasText(value) || Number.isSafeInteger(value) && value >= 0;
const adaptationContexts = new WeakMap();
/** Finite result recognition, not admission or project authority. */
export function parseStoryCaptureAdaptationResult(value) {
  if (!value || !hasText(value.projectId)) return null;
  if (value.kind === 'proposal') return value.proposal?.binding?.projectId === value.projectId ? value : null;
  if (value.kind === 'question') return hasText(value.question?.id) && hasText(value.question?.text) ? value : null;
  return value.kind === 'cancelled' ? value : null;
}
/** Local delivery witness from the original released view, never from JSON. */
export const storyCaptureAdaptationContext = value => value && typeof value === 'object' ? adaptationContexts.get(value) : undefined;
export function storyCaptureScopeKey(scope) {
  return scope && hasText(scope.workId) && hasText(scope.sessionId) && revision(scope.revision)
    ? JSON.stringify([scope.workId, scope.sessionId, scope.revision]) : null;
}
const draftKey = scope => scope && JSON.stringify([scope.workId, scope.sessionId]);
export function storyCaptureRowText(row) {
  if (typeof row?.selectedSwipe?.value === 'string') return row.selectedSwipe.value;
  if (typeof row?.sourceText === 'string') return row.sourceText;
  return typeof row?.text === 'string' ? row.text : '';
}
export function createStoryCaptureView({ service, drafts = new Map(), onPendingChanged = () => {}, onAdapted, onContinued, onError = () => {} } = {}) {
  if (typeof service?.capture !== 'function') throw new TypeError('Original story capture service required');
  let scope = null, key = null, live = true, generation = 0, active = null;
  const listeners = new Set();
  let state = Object.freeze({ scope: null, fromTurn: '1', throughTurn: '1', authorInput: '', playerText: '', capture: null,
    phase: 'idle', error: null, notice: null, requestId:null, canAdapt: typeof service.adapt === 'function', canContinue: typeof service.continue === 'function' });
  const publish = patch => { state = Object.freeze({ ...state, ...patch }); if (live) for (const listener of listeners) listener(); };
  const preserve = () => { if (scope) drafts.set(draftKey(scope), { fromTurn: state.fromTurn, throughTurn: state.throughTurn,
    authorInput: state.authorInput, playerText: state.playerText }); };
  const locked = () => active !== null;
  const report = error => { onError(error); return error; };
  const current = identity => live && key === identity.key && generation === identity.generation;
  const needsSettlement = error => !(error?.accepted === false && error?.released === true);
  function finish(record) { if (active === record) {
    active = null; onPendingChanged(false);
    if(live&&!current(record))publish({phase:'idle',requestId:null,error:null,notice:'原范围的执行与释放已核实。当前输入保持。'});
  } }
  function validateCapture(value, expected, range) {
    const preview = value?.preview;
    if (!hasText(value?.handle) || preview?.format !== 'dsh-story-draft-capture@1' || preview.workId !== expected.workId ||
      preview.sessionId !== expected.sessionId || !hasText(preview.revision) || preview.range?.fromTurn !== range.fromTurn ||
      preview.range?.throughTurn !== range.throughTurn || !Array.isArray(preview.rows) || !Array.isArray(preview.gaps) ||
      !Array.isArray(preview.problems) || typeof preview.complete !== 'boolean') {
      throw issue('DSHT_STORY_CAPTURE_RESPONSE', '剧情范围回执与当前作品、存档或所选轮次不符。');
    }
    return value;
  }
  const pendingFor = value => value && ['adapt','continue'].includes(value.kind) && hasText(value.handle) &&
    hasText(value.scope?.workId)&&hasText(value.scope?.sessionId);
  function adoptPending() {
    if(active||typeof service.getPending!=='function')return;
    const pending=service.getPending();
    if(!pendingFor(pending))return;
    active={key,generation,kind:pending.kind,handle:pending.handle,input:'',scope:pending.scope,error:pending.error??null,requestId:hasText(pending.requestId)?pending.requestId:null};
    publish({phase:pending.state==='pending'?'pending':'unknown',error:active.error,requestId:active.requestId});onPendingChanged(true);
  }
  const view = {
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    getSnapshot: () => state,
    setScope(next) {
      const nextKey = storyCaptureScopeKey(next);
      if (nextKey === key) return;
      preserve(); generation++; scope = nextKey ? { workId: next.workId, sessionId: next.sessionId, revision: next.revision } : null; key = nextKey;
      const stored = scope && drafts.get(draftKey(scope));
      publish({ scope, ...(stored ?? { fromTurn: '1', throughTurn: '1', authorInput: '', playerText: '' }),
        capture: null, phase: active ? 'unknown' : 'idle', error: active?.error ?? null, requestId:active?.requestId??null, notice: null });
      adoptPending();
    },
    edit(field, value) {
      if (!['fromTurn', 'throughTurn', 'authorInput', 'playerText'].includes(field) || typeof value !== 'string' || locked()) return;
      if ((field === 'fromTurn' || field === 'throughTurn') && value !== state[field]) generation++;
      publish({ [field]: value, ...(['fromTurn', 'throughTurn'].includes(field) ? { capture: null, phase: 'idle' } : {}), notice: null }); preserve();
    },
    async capture() {
      if (!key || locked() || state.phase === 'reading') return false;
      const fromTurn = Number(state.fromTurn), throughTurn = Number(state.throughTurn);
      if (!Number.isSafeInteger(fromTurn) || fromTurn < 1 || !Number.isSafeInteger(throughTurn) || throughTurn < fromTurn) {
        publish({ error: issue('DSHT_STORY_CAPTURE_INPUT_INVALID', '请填写有效起止轮次，结束轮次不能小于开始轮次。') }); return false;
      }
      const identity = { key, generation }, expected = { ...scope }, range = { fromTurn, throughTurn };
      publish({ phase: 'reading', error: null, notice: null, capture: null });
      try {
        const result = validateCapture(await service.capture({ workId: expected.workId, sessionId: expected.sessionId, ...range }), expected, range);
        if (!current(identity)) return false;
        publish({ phase: 'idle', capture: result }); return true;
      } catch (error) { if (current(identity)) publish({ phase: 'idle', error: report(error) }); return false; }
    },
    async execute(kind) {
      if (!['adapt', 'continue'].includes(kind) || typeof service[kind] !== 'function' || locked() || !key ||
        !state.capture || !state.capture.preview.complete || state.phase === 'reading') return false;
      const field = kind === 'adapt' ? 'authorInput' : 'playerText', value = state[field];
      if (!hasText(value)) return false;
      const record = { key, generation, kind, handle: state.capture.handle, input: value, scope:{...scope},error: null, requestId: null };
      active = record; onPendingChanged(true); publish({ phase: 'pending', error: null, requestId:null, notice: null });
      try {
        return await consumeControl(record, await service[kind]({ handle: record.handle, [field]: value }));
      } catch (error) {
        record.error = error;
        if (hasText(error?.requestId)) record.requestId = error.requestId;
        if (!needsSettlement(error)) finish(record);
        if (current(record)) publish({ phase: active === record ? 'unknown' : 'idle', error: report(error), requestId:record.requestId });
        else report(error);
        return false;
      }
    },
    async control(method = 'read') {
      const record = active;
      if (!record || method==='stop'&&!hasText(record.requestId) || !['read','stop'].includes(method) || typeof service[method] !== 'function' || state.phase === 'checking') return false;
      const display = current(record); if (display) publish({ phase: 'checking' });
      try {
        return await consumeControl(record, await service[method]({ handle: record.handle, ...(hasText(record.requestId)?{requestId: record.requestId}:{}) }));
      } catch (error) { if (display && current(record)) publish({ phase: 'unknown', error: report(error) }); else report(error); return false; }
    },
    activate() { live = true;adoptPending(); },
    syncPending:adoptPending,
    dispose() { preserve(); live = false; generation++; listeners.clear(); },
  };
  async function consumeControl(record, result) {
    if (!hasText(result?.requestId) || !['pending','unknown','terminal'].includes(result.state) || typeof result.released !== 'boolean' ||
        result.completionKind !== (record.kind==='adapt'?'author-disposable':'player-persistent') ||
        record.requestId !== null && result.requestId !== record.requestId) {
      const error = issue('DSHT_STORY_CONTROL_RESPONSE', '本次执行回执缺少准确请求身份或释放终态。');
      error.unknown = true; record.error = error;
      if (current(record)) publish({ phase:'unknown', error:report(error),requestId:record.requestId });
      return false;
    }
    record.requestId = result.requestId;
    record.error = result.error ?? record.error;
    if (result.state !== 'terminal' || result.released !== true) {
      if (current(record)) publish({ phase: result.state === 'pending' ? 'pending' : 'unknown', error:record.error,requestId:record.requestId });
      return false;
    }
    if(!result.error&&record.error?.unknown===true)record.error=null;
    const adaptation = record.kind === 'adapt' && !result.error ? parseStoryCaptureAdaptationResult(result.result) : null;
    if (record.kind === 'adapt' && !result.error && !adaptation) {
      record.error = issue('DSHT_STORY_CAPTURE_RESULT_INVALID', '本次改编结果缺少原项目或问题身份，请读取原作者项目，不要重复生成。');
    }
    finish(record);
    if (current(record)) {
      publish({ phase:'idle',capture:null,error:record.error,requestId:null,notice:record.error
        ? '本次执行与释放已核实。原输入保留；如需继续，请明确读取新的剧情范围。'
        : record.kind !== 'adapt' ? '本次剧情续写已完成，原存档入口保持。'
          : adaptation.kind === 'question' ? '作者有一个问题，请在工坊继续制作。'
            : adaptation.kind === 'cancelled' ? '本次改编已取消，原输入与存档保留。'
              : '新草稿已生成。请在作者工坊核对字段差异，再决定是否确认。' });
      if (!record.error && result.result !== undefined && record.scope?.workId===scope?.workId&&record.scope?.sessionId===scope?.sessionId) {
        if (record.kind === 'adapt') {
          adaptationContexts.set(adaptation, Object.freeze({ service, scopeKey: record.key }));
          await onAdapted?.(adaptation);
        } else await onContinued?.(result.result);
      }
    }
    return true;
  }
  return view;
}
