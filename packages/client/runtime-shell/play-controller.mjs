import { createRuntimeShellController } from './controller.mjs';
import { validatePlaySnapshot, releaseCloseRequest, releaseCloseOutcome } from './play-gateway.mjs';
import { readDshResumeRecovery, readDshOpenFailure, readDshOpenCleanupError } from './play-transport.mjs';
import { nativeViewUrl } from './view-policy.mjs';
import { resolveRuntimeIds } from './runtime-registry.mjs';
import { uncertainOpenForWork } from './uncertain-open-work.mjs';
import { readPlayMethods, readForkOrder } from './play-capabilities.mjs';
import { messageActionId, validateForkResult, validateCloseReceipt, uncertainOperationError } from './saved-play-operation.mjs';
import { supportsMessageQuote, validateMessageQuote, quoteFailure } from '../../compatibility/message-quote.mjs';

const identity = snapshot => ({ runtimeId: snapshot.runtimeId, workId: snapshot.workId, sessionId: snapshot.sessionId });
const draftKey = snapshot => snapshot.memoryScope ? JSON.stringify(['scoped', ...['workspaceId', 'runtimeId', 'workId', 'sessionId', 'branchId'].map(key => snapshot.memoryScope[key])])
  : JSON.stringify([snapshot.runtimeId, snapshot.workId, snapshot.sessionId]);
const busy = snapshot => Boolean(snapshot?.pendingAcceptance) || ['running', 'cancelling'].includes(snapshot?.generation.state) || snapshot?.analysis?.state === 'running';
const invalid = () => Object.assign(new Error('回执未确认当前会话。'), { code: 'INVALID_RUNTIME_REPLY', publicMessage: '回执未确认当前会话，请读取状态后再操作。' });
const validModelSelection = value => value === null || Boolean(value && typeof value.provider === 'string' && value.provider
  && typeof value.model === 'string' && value.model);
const validReading = position => position && Number.isFinite(position.top) && position.top >= 0 && typeof position.follow === 'boolean'
  && (position.anchor === undefined || (position.anchor && typeof position.anchor.messageId === 'string' && position.anchor.messageId.length > 0
    && Number.isFinite(position.anchor.offset)));
const copyReading = position => ({ top: position.top, follow: position.follow,
  ...(position.anchor === undefined ? {} : { anchor: { messageId: position.anchor.messageId, offset: position.anchor.offset } }) });

/** 目录沿旧controller；游玩使用独立service，不把新前提施加于旧v1。 */
export function createUnifiedPlayController({ libraryService, playService, runtimeIds, playRuntimeIds, runtimeProfile, storage, onDiagnostic = () => {},
  requestId = () => globalThis.crypto.randomUUID() } = {}) {
  const libraryIds = resolveRuntimeIds(runtimeIds, runtimeProfile), playIds = resolveRuntimeIds(playRuntimeIds ?? libraryIds, runtimeProfile);
  if (playIds.some(id => !libraryIds.includes(id))) throw new TypeError('Unified play runtimes must be available to the library');
  const library = createRuntimeShellController({ service: libraryService, runtimeIds: libraryIds, runtimeProfile, storage, onDiagnostic });
  const listeners = new Set(), drafts = new Map(), draftVersions = new Map(), consumedInputs = new Map(), readingPositions = new Map();
  const modelSelections = new Map();
  const turnModes = new Map();
  const viewFailures = new Map(), unreadViews = new Set();
  let disposed = false, epoch = 0, writeEpoch = 0, readToken = 0, readOwner = null;
  let inFlightRead = null;
  let inFlightMutation = null, inFlightCancellation = null, ephemeralEpoch = 0;
  let quickReplyAction = null;
  let uncertainSubmission = null;
  let savedOperation = null, lastCloseReceipt = null;
  let pendingClose = null, errorRequestSequence = 0;
  let state = { ...library.getSnapshot(), play: null, playOperation: null, playError: null, errorRequestSequence, stale: false,
    resumeRecovery: null, closeRecovery: null, closeRecoveryResult: null, closeRecoveryError: null, closeRecoveryBusy: null, closeOutcomeCapabilities: {},
    sendRecovery: null, sendRecoveryResult: null, sendRecoveryBusy: null, requestOutcomeCapabilities: {},
    operationRecovery: null, operationRecoveryResult: null, operationRecoveryBusy: false, forkOrderCapabilities: {}, lastCloseReceipt: null,
    draft: '', modelSelection: null, turnMode: 'auto', turnModeCapabilities: {}, nextTurnModelCapabilities: {}, archiveExportCapabilities: {}, chatForkCapabilities: {}, playMethodCapabilities: {}, draftFocus: null, viewStateNotice: null, openRecoveryNotice: null, uncertainOpen: null, uncertainOpens: Object.freeze([]), playRuntimeIds: playIds, capabilities: {}, capabilityErrors: {} };
  // 新版本键只保存公开身份，不修改旧v1快捷记录或原生存档。
  let unifiedLast = null;
  try {
    const text = storage?.getItem('multi-runtime:unified-last@1');
    if (text) {
      const last = JSON.parse(text);
      if (state.runtimeIds.includes(last?.runtimeId) && typeof last.workId === 'string' && typeof last.sessionId === 'string') unifiedLast = last;
    }
  } catch { state.notice = '无法读取快捷续玩位置，请从已有会话继续。'; }
  if (unifiedLast) state.last = unifiedLast;
  const publish = patch => {
    if (disposed) return;
    state = { ...state, ...patch };
    for (const listener of listeners) listener();
  };
  const unsubscribe = library.subscribe(() => publish({ ...library.getSnapshot(), ...(unifiedLast ? { last: unifiedLast } : {}) }));
  const beginErrorRequest = () => { const sequence = ++errorRequestSequence; publish({ errorRequestSequence: sequence }); return sequence; };
  const report = (error, operation, runtimeId, requestSequence) => {
    try { onDiagnostic({ error, operation, runtimeId }); } catch { /* 观察者不改变结果。 */ }
    return { code: error?.code ?? 'RUNTIME_REQUEST_FAILED', operation, runtimeId,
      message: error?.publicMessage ?? '运行请求失败，请读取当前状态后再操作。', retryable: error?.retryable === true,
      ...(requestSequence === undefined ? {} : { requestSequence }) };
  };
  const call = (method, input, requestSequence) => {
    const methods = state.playMethodCapabilities[input.runtimeId];
    const port = method === 'playStatus' || !playService?.getRuntimeService ? playService : playService.getRuntimeService(input.runtimeId);
    if (!playService || !port && methods === undefined)
      throw Object.assign(new Error('统一游玩尚未接入。'), { code: 'UNIFIED_PLAY_UNSUPPORTED', publicMessage: '统一游玩尚未接入。' });
    if ((method !== 'playStatus' && methods && !methods.includes(method)) || typeof port?.[method] !== 'function')
      throw Object.assign(new Error('当前运行系统未提供此操作。'), { code: 'PLAY_OPERATION_UNSUPPORTED', publicMessage: '当前运行系统未提供此操作。' });
    return port[method](input, Object.freeze({ requestSequence }));
  };
  const methodAvailable = (method, runtimeId) => !state.playMethodCapabilities[runtimeId] || state.playMethodCapabilities[runtimeId].includes(method);
  const openRecoveryKey = 'multi-runtime:unified-open-recovery@1';
  const uncertainOpens = new Map();
  let unreadOpenRecovery = false;
  const openWorkKey = input => JSON.stringify([input.runtimeId, input.workId]);
  const openRecoveryIdentity = input => {
    if (!playIds.includes(input?.runtimeId) || typeof input.workId !== 'string' || !input.workId
      || !['new', 'resume'].includes(input.intent) || (input.intent === 'resume' && (typeof input.sessionId !== 'string' || !input.sessionId))) {
      throw Object.assign(new Error('Invalid unified open recovery identity'), { code: 'INVALID_OPEN_RECOVERY' });
    }
    return Object.freeze({ runtimeId: input.runtimeId, workId: input.workId, intent: input.intent,
      ...(input.intent === 'resume' ? { sessionId: input.sessionId } : {}) });
  };
  try {
    const text = storage?.getItem(openRecoveryKey);
    if (text) {
      const input = JSON.parse(text);
      if (input !== null) {
        const head = openRecoveryIdentity(input);
        if (Object.hasOwn(input, 'additionalOpens') && !Array.isArray(input.additionalOpens)) {
          throw Object.assign(new Error('Invalid unified open recovery collection'), { code: 'INVALID_OPEN_RECOVERY' });
        }
        const records = [head, ...(input.additionalOpens ?? []).map(openRecoveryIdentity)];
        if (new Set(records.map(openWorkKey)).size !== records.length) {
          throw Object.assign(new Error('Duplicate unified open recovery work'), { code: 'INVALID_OPEN_RECOVERY' });
        }
        for (const record of records) uncertainOpens.set(openWorkKey(record), record);
        state.uncertainOpen = head;
        state.uncertainOpens = Object.freeze(records);
      }
    }
  } catch (error) {
    unreadOpenRecovery = true;
    state.openRecoveryNotice = '上次打开的恢复记录未确认，请先从真实会话目录找回原会话。';
    report(error, 'readOpenRecovery', null);
  }
  function rememberUncertainOpen(input, resolved = false) {
    if (disposed) return;
    const key = openWorkKey(input);
    if (resolved) { if (!uncertainOpens.delete(key)) return; }
    else { if (uncertainOpens.has(key)) return; uncertainOpens.set(key, openRecoveryIdentity(input)); }
    const records = Object.freeze([...uncertainOpens.values()]), head = records[0] ?? null;
    publish({ uncertainOpen: head, uncertainOpens: records });
    if (unreadOpenRecovery) {
      publish({ openRecoveryNotice: '上次打开的恢复记录未确认，原记录未改动；新开档的待确认状态仅保留在当前页面，请先从真实会话目录确认原会话。' });
      return;
    }
    if (!storage) return;
    try { storage.setItem(openRecoveryKey, JSON.stringify(records.length > 1 ? { ...head, additionalOpens: records.slice(1) } : head)); publish({ openRecoveryNotice: null }); }
    catch (error) {
      publish({ openRecoveryNotice: '打开恢复状态仅保留在当前页面；重新打开页面前，请先从真实会话目录确认原会话。' });
      report(error, 'writeOpenRecovery', input?.runtimeId ?? null);
    }
  }
  const viewKey = snapshot => `multi-runtime:unified-view@1:${draftKey(snapshot)}`;
  const viewFailure = (error, operation, snapshot) => {
    const notice = '草稿和阅读位置仅保留在当前页面，浏览器视图状态未保存。';
    viewFailures.set(draftKey(snapshot), notice);
    if (!state.play || draftKey(state.play) === draftKey(snapshot)) publish({ viewStateNotice: notice });
    report(error, operation, snapshot.runtimeId);
  };
  function loadView(snapshot) {
    if (disposed) return;
    const key = draftKey(snapshot);
    if (drafts.has(key)) return;
    drafts.set(key, ''); consumedInputs.set(key, new Set());
    if (!storage) return;
    try {
      const text = storage.getItem(viewKey(snapshot));
      if (text == null) return;
      const value = JSON.parse(text), reading = value?.reading;
      if (!value || typeof value.draft !== 'string' || !Array.isArray(value.consumedInputIds)
        || value.consumedInputIds.some(id => typeof id !== 'string' || !id)
        || (value.modelSelection !== undefined && !validModelSelection(value.modelSelection))
        || (reading !== null && !validReading(reading))) {
        throw Object.assign(new Error('Invalid saved unified view state'), { code: 'INVALID_VIEW_STATE' });
      }
      drafts.set(key, value.draft); consumedInputs.set(key, new Set(value.consumedInputIds));
      if (value.modelSelection) modelSelections.set(key, { provider: value.modelSelection.provider, model: value.modelSelection.model });
      if (reading) readingPositions.set(key, copyReading(reading));
    } catch (error) { unreadViews.add(key); viewFailure(error, 'readViewState', snapshot); }
  }
  function saveView(snapshot, explicit = false) {
    if (disposed || !storage) return;
    const key = draftKey(snapshot);
    if (unreadViews.has(key) && !explicit) return;
    try {
      storage.setItem(viewKey(snapshot), JSON.stringify({ draft: drafts.get(key) ?? '', reading: readingPositions.get(key) ?? null,
        consumedInputIds: [...(consumedInputs.get(key) ?? [])], modelSelection: modelSelections.get(key) ?? null }));
      unreadViews.delete(key); viewFailures.delete(key);
      if (state.play && draftKey(state.play) === key && state.viewStateNotice) publish({ viewStateNotice: null });
    } catch (error) { viewFailure(error, 'writeViewState', snapshot); }
  }
  const accept = (value, expected, { preserveError = false, draftVersion, preserveDraft = false, quickReplyRequest, requestOutcomeQuery = false, requestSequence } = {}) => {
    const snapshot = validatePlaySnapshot(value, expected, { requestOutcomeQuery });
    loadView(snapshot);
    const key = draftKey(snapshot), update = requestOutcomeQuery ? null : snapshot.inputUpdate;
    const previousFocus = state.draftFocus;
    let focus = state.play && draftKey(state.play) === key
      && snapshot.messages.some(message => message.messageId === previousFocus?.messageId) ? previousFocus : null;
    // 只绑定本次明确 action 响应；poll 和冷读没有接纳权限。
    if (quickReplyRequest && !snapshot.pendingAcceptance && snapshot.generation.runId
      && ['running', 'idle'].includes(snapshot.generation.state)) {
      quickReplyAction = { ...quickReplyRequest, runId: snapshot.generation.runId };
    }
    if (update) {
      let consumed = consumedInputs.get(key);
      if (!consumed) consumedInputs.set(key, consumed = new Set());
      if (!consumed.has(update.id)) {
        // 在途read遇到玩家新编辑也消费ID，不能下一poll再复活旧填写。
        consumed.add(update.id);
        if (unreadViews.has(key)) {
          // 未读出消费历史时，不能把快照里仍存在的旧命令填写到草稿。
          viewFailures.set(key, '原草稿和填写记录未读出，卡片未代填。手动输入仍可用；未保存的改动仅保留在当前页面。');
        } else if (!preserveDraft && (draftVersion === undefined || (draftVersions.get(key) ?? 0) === draftVersion)) {
          drafts.set(key, update.text);
          const version = (draftVersions.get(key) ?? 0) + 1;
          draftVersions.set(key, version);
          focus = update.focus ? { key, id: update.id, version, messageId: update.messageId } : null;
        }
        saveView(snapshot);
      }
    }
    if (quickReplyAction && !requestOutcomeQuery) {
      const pending = quickReplyAction, receipt = snapshot.quickReplyDraftUpdate;
      if (pending.binding !== epoch || pending.key !== key || snapshot.generation.runId !== pending.runId) {
        quickReplyAction = null;
      } else if (!snapshot.pendingAcceptance && !['running', 'cancelling'].includes(snapshot.generation.state)) {
        // 终态一旦见到即消费；后来编辑过也不能在下一 poll 复活旧稿。
        quickReplyAction = null;
        if (snapshot.generation.state === 'idle' && receipt?.requestId === pending.requestId
          && receipt.actionId === pending.actionId && receipt.runId === pending.runId
          && !unreadViews.has(key) && !preserveDraft && (draftVersions.get(key) ?? 0) === pending.draftVersion) {
          drafts.set(key, receipt.text);
          draftVersions.set(key, pending.draftVersion + 1);
          focus = null;
          saveView(snapshot, true);
        }
      }
    }
    const sameGenerationError = state.play && draftKey(state.play) === key && state.play.generation.runId === snapshot.generation.runId
      && state.play.generation.error?.code === snapshot.generation.error?.code && state.play.generation.error?.message === snapshot.generation.error?.message;
    publish({ play: snapshot, generationErrorRequestSequence: preserveError && sameGenerationError ? state.generationErrorRequestSequence : requestSequence,
      stale: false, resumeRecovery: null, playError: preserveError ? state.playError : null, viewStateNotice: viewFailures.get(key) ?? null,
      draft: drafts.get(key) ?? '', modelSelection: modelSelections.get(key) ?? null, turnMode: turnModes.get(key) ?? 'auto', draftFocus: focus });
    return snapshot;
  };
  function remember(snapshot) {
    unifiedLast = identity(snapshot);
    publish({ last: unifiedLast });
    try { storage?.setItem('multi-runtime:unified-last@1', JSON.stringify(unifiedLast)); }
    catch (error) { publish({ notice: '无法记录快捷续玩位置；原生会话仍保留。' }); report(error, 'writeLast', snapshot.runtimeId); }
  }
  let capabilityEpoch = 0;
  async function refresh() {
    if (disposed) return;
    const revision = ++capabilityEpoch;
    // 每个目标独立从待确认回到真值；不能拿上一次的 true 先关当前档。
    const pending = { ...state.capabilities };
    const pendingQueries = { ...state.requestOutcomeCapabilities };
    for (const runtimeId of playIds) { delete pending[runtimeId]; delete pendingQueries[runtimeId]; }
    publish({ capabilities: pending, requestOutcomeCapabilities: pendingQueries });
    await Promise.all([library.refresh(), ...playIds.map(async runtimeId => {
      const errorSequence = beginErrorRequest();
      try {
        const result = await call('playStatus', { runtimeId }, errorSequence);
        if (disposed || revision !== capabilityEpoch) return;
        if (result?.runtimeId !== runtimeId || typeof result.unifiedPlay !== 'boolean') throw invalid();
        const methods = readPlayMethods(result);
        const recovered = state.playError?.operation === 'playStatus' && state.playError.runtimeId === runtimeId;
        const { [runtimeId]: priorError, ...rest } = state.capabilityErrors;
        publish({ capabilities: { ...state.capabilities, [runtimeId]: result.unifiedPlay },
          playMethodCapabilities: { ...state.playMethodCapabilities, [runtimeId]: methods },
          nextTurnModelCapabilities: { ...state.nextTurnModelCapabilities, [runtimeId]: result.nextTurnModelSelection === undefined ? undefined
            : result.nextTurnModelSelection === true && (!methods || methods.includes('playSubmit')) },
          turnModeCapabilities: { ...state.turnModeCapabilities, [runtimeId]: result.turnModeSelection === true && (!methods || methods.includes('playSubmit')) },
          archiveExportCapabilities: { ...state.archiveExportCapabilities, [runtimeId]: result.archiveExport === true && (!methods || methods.includes('playExport')) },
          chatForkCapabilities: { ...state.chatForkCapabilities, [runtimeId]: result.chatFork === true && (!methods || methods.includes('playFork')) },
          forkOrderCapabilities: { ...state.forkOrderCapabilities, [runtimeId]: readForkOrder(result) },
          requestOutcomeCapabilities: { ...state.requestOutcomeCapabilities, [runtimeId]: result.unifiedPlay && result.requestOutcomeQuery === true },
          closeOutcomeCapabilities: { ...state.closeOutcomeCapabilities, [runtimeId]: result.unifiedPlay && runtimeId === 'dsh-tavern'
            && result.closeOutcomeQuery === true && typeof playService?.playCloseOutcome === 'function' ? structuredClone(result.closeOwner) : null },
          ...(priorError ? { capabilityErrors: rest } : {}), ...(recovered ? { playError: null } : {}) });
      } catch (error) {
        if (disposed || revision !== capabilityEpoch) return;
        const issue = report(error, 'playStatus', runtimeId, errorSequence);
        publish({ capabilities: { ...state.capabilities, [runtimeId]: false },
          archiveExportCapabilities: { ...state.archiveExportCapabilities, [runtimeId]: false },
          chatForkCapabilities: { ...state.chatForkCapabilities, [runtimeId]: false },
          requestOutcomeCapabilities: { ...state.requestOutcomeCapabilities, [runtimeId]: false },
          capabilityErrors: { ...state.capabilityErrors, [runtimeId]: issue },
          // 保旧调用者的能力错误投影，但不覆盖当前会话的操作错误。
          ...(!state.playError || state.playError.operation === 'playStatus' ? { playError: issue } : {}) });
      }
    })]);
  }
  async function closeInternal(requestSequence) {
    if (!state.play) return true;
    if (pendingClose && (state.closeRecoveryBusy || pendingClose.outcome?.state !== 'succeeded')) return false;
    ++writeEpoch; ++readToken;
    const active = state.play, binding = epoch;
    if (state.resumeRecovery) publish({ resumeRecovery: null });
    let tracked = pendingClose;
    if (!tracked && active.runtimeId === 'dsh-tavern' && state.closeOutcomeCapabilities[active.runtimeId]) {
      const request = releaseCloseRequest({ owner: state.closeOutcomeCapabilities[active.runtimeId], requestId: requestId(),
        target: { kind: 'play', ...identity(active) } }, identity(active));
      const recovery = Object.freeze({ request: Object.freeze({ ...request, owner: Object.freeze(request.owner), target: Object.freeze(request.target) }) });
      tracked = { recovery, binding, key: draftKey(active), outcome: null };
      pendingClose = tracked;
    }
    let result;
    try {
      result = await call('playClose', { ...identity(active), ...(tracked ? { closeRequest: tracked.recovery.request } : {}) }, requestSequence);
      if (disposed || binding !== epoch || draftKey(state.play ?? {}) !== draftKey(active)) return false;
      result = validateCloseReceipt(result, active);
    } catch (error) {
      if (tracked && pendingClose === tracked && !disposed && binding === epoch) {
        tracked.outcome = null;
        publish({ stale: true, closeRecovery: tracked.recovery, closeRecoveryResult: null, closeRecoveryError: null });
      }
      throw error;
    }
    pendingClose = null;
    lastCloseReceipt = { ...identity(active), ...result };
    publish({ closeRecovery: null, closeRecoveryResult: null, closeRecoveryError: null, closeRecoveryBusy: null });
    ++epoch; ++writeEpoch; ++readToken;
    quickReplyAction = null;
    uncertainSubmission = null;
    publish({ play: null, draft: '', draftFocus: null, stale: false, sendRecovery: null, sendRecoveryResult: null, sendRecoveryBusy: null, lastCloseReceipt });
    return true;
  }
  async function recoverClose(recovery) {
    const tracked = pendingClose, active = state.play;
    if (disposed || !tracked || recovery !== tracked.recovery || recovery !== state.closeRecovery || !active
      || state.playOperation || state.closeRecoveryBusy || tracked.binding !== epoch || tracked.key !== draftKey(active)) return false;
    const binding = epoch, mutation = ++writeEpoch; ++readToken;
    tracked.outcome = null;
    publish({ closeRecoveryBusy: recovery, closeRecoveryResult: null, closeRecoveryError: null });
    try {
      const input = { ...identity(active), closeRequest: recovery.request };
      const value = await call('playCloseOutcome', input);
      if (disposed || pendingClose !== tracked || epoch !== binding || writeEpoch !== mutation) return false;
      const outcome = releaseCloseOutcome(value, input, recovery.request.owner);
      tracked.outcome = outcome;
      publish({ closeRecoveryResult: outcome, ...(outcome.state === 'failed' ? { closeRecoveryError: {
        code: outcome.error.code ?? 'DSHT_CLOSE_FAILED', message: outcome.error.message ?? '原保存退出失败。' } } : {}) });
      return true;
    } catch (error) {
      if (!disposed && pendingClose === tracked && epoch === binding && writeEpoch === mutation)
        publish({ closeRecoveryError: report(error, 'playCloseOutcome', active.runtimeId) });
      return false;
    } finally { if (state.closeRecoveryBusy === recovery) publish({ closeRecoveryBusy: null }); }
  }
  async function open(intent, sessionId) {
    const work = state.selected;
    if (disposed || pendingClose || savedOperation || state.playOperation || state.operation || state.manager || state.play?.pendingAcceptance || !work) return false;
    if (runtimeProfile === 'cooperative-fixed' && work.runtimeId === 'cooperative-rp-runtime' && intent !== 'resume') return false;
    if (intent === 'edit') {
      const errorSequence = beginErrorRequest();
      publish({ playOperation: 'playClose', playError: null });
      try { if (!await closeInternal(errorSequence)) return false; return await library.open('edit'); }
      catch (error) { publish({ playError: report(error, 'playClose', state.play?.runtimeId ?? work.runtimeId, errorSequence) }); return false; }
      finally { publish({ playOperation: null }); }
    }
    if (!['new', 'resume'].includes(intent)) throw new TypeError('new/resume required');
    if (intent === 'new' && state.catalog[work.runtimeId]?.runtime?.canCreate === false) return false;
    if (intent === 'new' && uncertainOpenForWork(state, work)) return false;
    if (intent === 'resume' && !state.sessions.some(row => row.sessionId === sessionId)) return false;
    if (state.active || state.capabilities[work.runtimeId] !== true) {
      const requestSequence = beginErrorRequest();
      publish({ playError: { code: state.active ? 'EDITOR_ACTIVE' : 'UNIFIED_PLAY_UNSUPPORTED', runtimeId: work.runtimeId,
        operation: 'playOpen', requestSequence, message: state.active ? '请先保存并关闭高级编辑器。' : '此运行系统尚未接入统一游玩。' } });
      return false;
    }
    const errorSequence = beginErrorRequest();
    publish({ playOperation: 'playOpen', playError: null });
    let issued = false;
    const input = { runtimeId: work.runtimeId, workId: work.workId, intent, ...(intent === 'resume' ? { sessionId } : {}) };
    try {
      if (!await closeInternal(errorSequence)) return false; ++epoch; ++writeEpoch;
      issued = true;
      const result = await call('playOpen', input, errorSequence);
      const opened = accept(result, input, { requestSequence: errorSequence });
      remember(opened);
      rememberUncertainOpen(input, true);
      return true;
    } catch (error) {
      // 不自动重复新开。网络／非法回执后先从真实会话目录找回准确session。
      const openFailure = issued && readDshOpenFailure('playOpen', input, error);
      const cleanupError = issued && readDshOpenCleanupError('playOpen', input, error);
      const uncertain = issued && !openFailure && !['INVALID_RUNTIME_INPUT', 'UNIFIED_PLAY_UNSUPPORTED', 'RUNTIME_UNAVAILABLE'].includes(error?.code);
      if (uncertain) rememberUncertainOpen(input);
      publish({ playError: { ...report(error, issued ? 'playOpen' : 'playClose', issued ? work.runtimeId : state.play?.runtimeId ?? work.runtimeId, errorSequence),
        ...(openFailure ? { openFailure } : {}), ...(cleanupError ? { cleanupError } : {}) } });
      return false;
    } finally { publish({ playOperation: null }); }
  }
  async function readInFlight() {
    const active = state.play, operation = state.playOperation;
    const result = () => ({ inFlight: Boolean(state.playOperation), temporaryNarrative: state.play?.temporaryNarrative ?? null });
    if (!active || disposed || pendingClose) return result();
    if (inFlightRead) return inFlightRead;
    const binding = epoch, mutation = writeEpoch, projection = ephemeralEpoch, key = draftKey(active);
    const current = () => !disposed && !pendingClose && binding === epoch && mutation === writeEpoch &&
      projection === ephemeralEpoch && state.playOperation === operation && state.play && draftKey(state.play) === key;
    // Only ephemeral fields are consumed: no accept(), draft filling, view persistence or settlement.
    const pending = Promise.resolve().then(() => call('playRead', identity(active))).then(value => {
      const snapshot = validatePlaySnapshot(value, identity(active));
      if (!current() || draftKey(snapshot) !== key) return result();
      const previous = state.play.temporaryNarrative, next = snapshot.temporaryNarrative;
      if (previous && next && previous.runId === next.runId && next.sequence < previous.sequence) return result();
      if (previous?.state === 'cancelled' && next?.runId === previous.runId && next.state === 'running') return result();
      const play = { ...state.play, generation: snapshot.generation };
      if (next) play.temporaryNarrative = next;
      else delete play.temporaryNarrative;
      publish({ play });
      return result();
    }).catch(error => {
      if (current()) report(error, 'playRead', active.runtimeId);
      return result();
    }).finally(() => { if (inFlightRead === pending) inFlightRead = null; });
    inFlightRead = pending; return pending;
  }
  function cancelInFlight() {
    const active = state.play, owner = inFlightMutation, runId = active?.generation.runId;
    if (disposed || pendingClose || savedOperation || !active || !owner || owner.method !== state.playOperation
      || !['agent-tavern','agent-tavern-runtime'].includes(active.runtimeId)
      || !['playSubmit','playAction'].includes(owner.method) || !methodAvailable('playCancel', active.runtimeId)
      || active.generation.state !== 'running' || !runId || owner.requestId !== runId
      || owner.binding !== epoch || owner.mutation !== writeEpoch || owner.key !== draftKey(active)) return false;
    if (inFlightCancellation?.owner === owner) return inFlightCancellation.promise;
    const current = () => !disposed && !pendingClose && owner.binding === epoch && owner.mutation === writeEpoch
      && (inFlightMutation === owner && state.playOperation === owner.method || !inFlightMutation && !state.playOperation) && state.play
      && draftKey(state.play) === owner.key && state.play.generation.runId === runId;
    const errorSequence = beginErrorRequest();
    ++ephemeralEpoch;
    const pending = Promise.resolve().then(() => call('playCancel', { ...identity(active), runId }, errorSequence)).then(value => {
      const snapshot = validatePlaySnapshot(value, identity(active));
      if (!current()) return false;
      if (draftKey(snapshot) !== owner.key || snapshot.generation.runId !== runId || snapshot.generation.state !== 'cancelled'
        || snapshot.temporaryNarrative?.runId !== runId || snapshot.temporaryNarrative.state !== 'cancelled') throw invalid();
      // Cancel does not accept the save or replace the original submit/action owner.
      ++ephemeralEpoch;
      publish({ play: { ...state.play, generation: snapshot.generation, temporaryNarrative: snapshot.temporaryNarrative } });
      return true;
    }).catch(error => {
      if (current()) publish({ playError: report(error, 'playCancel', active.runtimeId, errorSequence) });
      return false;
    }).finally(() => { if (inFlightCancellation?.promise === pending) inFlightCancellation = null; });
    inFlightCancellation = { owner, promise: pending }; return pending;
  }
  async function read({ background = false, recovery } = {}) {
    if (disposed || pendingClose || !state.play) return false;
    if (state.playOperation) return recovery === undefined && ['agent-tavern','agent-tavern-runtime'].includes(state.play.runtimeId)
      && ['playSubmit','playAction'].includes(state.playOperation) ? readInFlight() : false;
    const query = recovery !== undefined;
    if (savedOperation && background) return false;
    const submission = query ? uncertainSubmission : null;
    if (query && (background || !submission || recovery !== state.sendRecovery || submission.recovery !== recovery
      || submission.binding !== epoch || submission.key !== draftKey(state.play)
      || state.requestOutcomeCapabilities[state.play.runtimeId] !== true)) return false;
    // 明确恢复可取代当前的后台读回；旧回执由 readToken 拒绝。
    if (readOwner?.binding === epoch && readOwner.mutation === writeEpoch
      && (background || !readOwner.background)) return false;
    const owner = { binding: epoch, mutation: writeEpoch, background };
    readOwner = owner;
    const errorSequence = beginErrorRequest();
    const active = state.play, binding = epoch, mutation = writeEpoch, token = ++readToken;
    const draftVersion = draftVersions.get(draftKey(active)) ?? 0;
    const queryCapabilityEpoch = capabilityEpoch;
    const input = { ...identity(active), ...(query ? { requestId: recovery.requestId } : {}) };
    if (query) publish({ sendRecoveryBusy: recovery });
    try {
      const result = await call('playRead', input, errorSequence);
      if (disposed || binding !== epoch || mutation !== writeEpoch || token !== readToken) return false;
      if (query && (uncertainSubmission !== submission || state.sendRecovery !== recovery
        || capabilityEpoch !== queryCapabilityEpoch || state.requestOutcomeCapabilities[active.runtimeId] !== true)) return false;
      const snapshot = accept(result, input, { preserveError: background, draftVersion, requestSequence: errorSequence,
        ...(query ? { requestOutcomeQuery: true, preserveDraft: true } : {}) });
      if (query) {
        const outcome = snapshot.requestOutcome;
        // 只清这次未确认发送的原稿；后来改过再改回也不能清。
        if ((outcome.state === 'accepted' || (outcome.state === 'terminal' && outcome.outcome === 'completed'))
          && !unreadViews.has(submission.key) && drafts.get(submission.key) === submission.text
          && (draftVersions.get(submission.key) ?? 0) === submission.draftVersion) {
          drafts.set(submission.key, ''); draftVersions.set(submission.key, submission.draftVersion + 1);
          saveView(active, true); publish({ draft: '', draftFocus: null });
        }
        const resolved = ['terminal', 'not-accepted'].includes(outcome.state);
        if (resolved) uncertainSubmission = null;
        publish({ sendRecoveryResult: outcome, ...(resolved ? { sendRecovery: null } : {}) });
      }
      return true;
    } catch (error) {
      if (!disposed && binding === epoch && mutation === writeEpoch && token === readToken) {
        if (query && (uncertainSubmission !== submission || state.sendRecovery !== recovery || capabilityEpoch !== queryCapabilityEpoch
          || state.requestOutcomeCapabilities[active.runtimeId] !== true)) return false;
        const readError = report(error, query ? 'recoverSubmission' : 'playRead', active.runtimeId, errorSequence);
        // 目录能力兼容值不拥有当前档的读回恢复。
        const preserveOperationError = background && state.playError && state.playError.operation !== 'playStatus';
        const readRecovery = readDshResumeRecovery('playRead', input, error?.recovery);
        // 同一读资格保按钮的事件绑定；资格失效后，旧控件不能操作再次出现的资格。
        const resumeRecovery = readRecovery ? state.resumeRecovery ?? Object.freeze(readRecovery) : null;
        publish({ stale: true, resumeRecovery, playError: preserveOperationError ? state.playError : readError });
      }
      return false;
    } finally {
      if (readOwner === owner) readOwner = null;
      if (query && state.sendRecoveryBusy === recovery) publish({ sendRecoveryBusy: null });
    }
  }
  async function resumeCurrent(recovery) {
    const active = state.play;
    if (disposed || pendingClose || !active || !state.stale || state.playOperation || state.operation || state.manager || state.active
      || !recovery || recovery !== state.resumeRecovery) return false;
    const expected = identity(active), key = draftKey(active), binding = epoch;
    const errorSequence = beginErrorRequest();
    const draftVersion = draftVersions.get(key) ?? 0;
    ++writeEpoch; ++readToken;
    publish({ playOperation: 'resumeCurrent', resumeRecovery: null });
    try {
      const value = await call('playOpen', { ...expected, intent: 'resume' }, errorSequence);
      if (disposed || binding !== epoch) return false;
      accept(value, expected, { draftVersion, preserveDraft: Boolean(state.draft), requestSequence: errorSequence });
      return true;
    } catch (error) {
      if (!disposed && binding === epoch) publish({ playError: report(error, 'resumeCurrent', active.runtimeId, errorSequence) });
      return false;
    } finally { publish({ playOperation: null }); }
  }
  async function mutate(method, extra, { quickReply = false } = {}) {
    const active = state.play;
    if (disposed || pendingClose || savedOperation || !active || state.playOperation || active.pendingAcceptance || !methodAvailable(method, active.runtimeId)) return false;
    // 准备动作可解除mounting；取消已有run不等待新frame，普通输入仍等ready。
    if (active.readiness === 'mounting' && method !== 'playAction' && method !== 'playCancel') return false;
    if (method !== 'playCancel' && (busy(active) || state.stale)) return false;
    const binding = epoch;
    const errorSequence = beginErrorRequest();
    const draftVersion = draftVersions.get(draftKey(active)) ?? 0;
    quickReplyAction = null;
    if (method === 'playSubmit') {
      uncertainSubmission = null;
      publish({ sendRecovery: null, sendRecoveryResult: null, sendRecoveryBusy: null });
    }
    ++writeEpoch; ++readToken;
    const owner = { method, requestId: extra.requestId, binding, mutation: writeEpoch, key: draftKey(active) };
    inFlightMutation = owner;
    publish({ playOperation: method, playError: null, resumeRecovery: null });
    try {
      const value = await call(method, { ...identity(active), ...extra }, errorSequence);
      if (disposed || binding !== epoch) return false;
      accept(value, identity(active), { draftVersion, requestSequence: errorSequence, ...(quickReply ? { quickReplyRequest: {
        key: draftKey(active), binding, draftVersion, requestId: extra.requestId, actionId: extra.actionId,
      } } : {}) });
      return true;
    } catch (error) {
      if (!disposed && binding === epoch) {
        if (method === 'playSubmit') {
          const recovery = Object.freeze({ ...identity(active), requestId: extra.requestId });
          uncertainSubmission = { recovery, binding, key: draftKey(active), draftVersion, text: extra.text };
          publish({ sendRecovery: recovery, sendRecoveryResult: null });
        } else if (method === 'playAction' && uncertainOperationError(error)) {
          savedOperation = { kind: 'action', source: active, input: { ...identity(active), ...extra }, sourceClosed: false };
          exposeOperation(savedOperation, 'query');
        }
        publish({ stale: true, playError: report(error, method, active.runtimeId, errorSequence) });
      }
      return false;
    } finally { if (inFlightMutation === owner) inFlightMutation = null; publish({ playOperation: null }); }
  }
  async function submit({ gesture, respond, quote } = {}) {
    if (gesture !== undefined && !['click', 'enter'].includes(gesture)) throw new TypeError('gesture must be click or enter');
    if (respond !== undefined && (typeof respond !== 'boolean' || state.play?.runtimeId !== 'social-chat-runtime')) throw new TypeError('respond is an explicit social-chat choice');
    if (gesture !== undefined && uncertainSubmission) return false;
    const active = state.play;
    const usePendingInput = !state.draft.trim() && ['agent-tavern', 'agent-tavern-runtime', 'cooperative-rp-runtime'].includes(active?.runtimeId);
    const text = usePendingInput ? active.pendingAction?.text ?? state.draft : state.draft;
    if (!active || (!text.trim() && !active.pendingAction?.text)) return false;
    let quoted;
    if (quote !== undefined) {
      try {
        if (!supportsMessageQuote(active.runtimeId) || active.quoteReply !== true)
          throw quoteFailure('QUOTE_UNSUPPORTED', '当前运行系统尚未接入引用回复，请取消引用后发送。');
        quoted = validateMessageQuote(quote, active.messages);
      } catch (error) { publish({ playError: report(error, 'playSubmit', active.runtimeId, beginErrorRequest()) }); return false; }
    }
    const key = draftKey(active), sentDraft = state.draft, sentVersion = draftVersions.get(key) ?? 0;
    const sent = await mutate('playSubmit', { text, requestId: requestId(), ...(gesture === undefined ? {} : { gesture }),
      ...(quoted === undefined ? {} : { quote: quoted }),
      ...(active.socialChat ? { roomId: active.socialChat.roomId, expectedRevision: active.revision, respond: respond === true } : {}),
      ...(state.turnModeCapabilities[active.runtimeId] === true ? { options: { mode: state.turnMode } } : {}),
      ...(state.modelSelection ? { modelSelection: { ...state.modelSelection } } : {}) });
    // 在途时用户新写的草稿不被旧发送成功清空。
    if (sent && drafts.get(key) === sentDraft && (draftVersions.get(key) ?? 0) === sentVersion) {
      drafts.set(key, ''); saveView(active, true); publish({ draft: '', draftFocus: null });
    }
    return sent;
  }
  async function close() {
    if (disposed || savedOperation || state.playOperation || !state.play || !methodAvailable('playClose', state.play.runtimeId) || state.play.pendingAcceptance
      || state.play.messageMutation?.editor || state.play.messageMutation?.confirmation
      || (pendingClose && (state.closeRecoveryBusy || pendingClose.outcome?.state !== 'succeeded'))) return false;
    const runtimeId = state.play.runtimeId;
    const errorSequence = beginErrorRequest();
    publish({ playOperation: 'playClose', playError: null });
    let directoryRead;
    try {
      if (!await closeInternal(errorSequence)) return false;
      if (state.selected) directoryRead = library.select(state.selected);
    } catch (error) { publish({ playError: report(error, 'playClose', runtimeId, errorSequence) }); return false; }
    finally { publish({ playOperation: null }); }
    // 原保存已经确认；会话目录读回不再锁住作品库。
    await directoryRead;
    return true;
  }
  function exposeOperation(operation, phase) {
    operation.recovery = Object.freeze({ kind: operation.kind, ...identity(operation.source), phase,
      ...(operation.input.requestId ? { requestId: operation.input.requestId } : {}),
      ...(operation.input.anchor ? { anchor: Object.freeze({ ...operation.input.anchor }) } : {}),
      ...(operation.target ? { target: Object.freeze({ ...operation.target }) } : {}) });
    publish({ operationRecovery: operation.recovery });
  }
  async function enterFork(operation, sequence) {
    if (!operation.sourceClosed) {
      exposeOperation(operation, 'close');
      if (!await closeInternal(sequence)) return false;
      operation.sourceClosed = true;
    }
    exposeOperation(operation, 'resume');
    await library.select({ runtimeId: operation.source.runtimeId, workId: operation.source.workId });
    // The target remains retained if directory refresh or open fails; retry never issues fork again.
    savedOperation = null;
    publish({ operationRecovery: null, playOperation: null });
    const opened = await open('resume', operation.target.sessionId);
    if (!opened) { savedOperation = operation; exposeOperation(operation, 'resume'); }
    return opened;
  }
  async function fork(anchor) {
    const active = state.play;
    if (!active?.memoryScope || !state.chatForkCapabilities[active.runtimeId] || disposed || pendingClose || savedOperation
      || state.playOperation || state.stale || busy(active) || uncertainSubmission || active.messageMutation?.editor || active.messageMutation?.confirmation) return false;
    if (anchor !== undefined && (!anchor || Object.keys(anchor).join('|') !== 'messageId'
      || !active.messages.some(row => row.messageId === anchor.messageId))) return false;
    const operation = { kind: 'fork', source: active, sourceClosed: false, target: null,
      input: { ...identity(active), scope: { ...active.memoryScope }, revision: active.revision, requestId: requestId(), ...(anchor ? { anchor: { ...anchor } } : {}) } };
    const sequence = beginErrorRequest();
    publish({ playOperation: 'playFork', playError: null, operationRecoveryResult: null });
    let issued = false;
    try {
      if (state.forkOrderCapabilities[active.runtimeId] !== 'before-close') {
        if (!await closeInternal(sequence)) return false;
        operation.sourceClosed = true;
        operation.input.revision = lastCloseReceipt?.revision ?? active.revision;
      }
      issued = true;
      operation.target = validateForkResult(await call('playFork', operation.input, sequence), active);
      savedOperation = operation;
      return await enterFork(operation, sequence);
    } catch (error) {
      if (operation.target || issued && uncertainOperationError(error)) {
        savedOperation = operation; exposeOperation(operation, operation.target ? operation.sourceClosed ? 'resume' : 'close' : 'query');
      }
      publish({ playError: report(error, operation.target ? 'playClose' : 'playFork', active.runtimeId, sequence) }); return false;
    } finally { publish({ playOperation: null }); }
  }
  async function recoverOperation(recovery) {
    const operation = savedOperation;
    if (disposed || !operation || recovery !== operation.recovery || recovery !== state.operationRecovery || state.playOperation || state.operationRecoveryBusy) return false;
    const sequence = beginErrorRequest();
    publish({ operationRecoveryBusy: true, playOperation: 'recoverOperation' });
    try {
      if (operation.target) return await enterFork(operation, sequence);
      if (state.requestOutcomeCapabilities[operation.source.runtimeId] !== true) return false;
      const input = { ...identity(operation.source), requestId: operation.input.requestId };
      const value = await call('playRead', input, sequence);
      const snapshot = validatePlaySnapshot(value, input, { requestOutcomeQuery: true });
      if (disposed || savedOperation !== operation) return false;
      publish({ operationRecoveryResult: snapshot.requestOutcome });
      if (operation.kind === 'action') {
        accept(snapshot, input, { requestOutcomeQuery: true, preserveDraft: true, requestSequence: sequence });
        if (['terminal', 'not-accepted'].includes(snapshot.requestOutcome.state)) {
          savedOperation = null; publish({ operationRecovery: null });
          if (snapshot.requestOutcome.state === 'terminal' && snapshot.requestOutcome.outcome !== 'completed') {
            const issue = snapshot.requestOutcome.error;
            publish({ playError: { code: issue?.code ?? 'PLAY_ACTION_' + snapshot.requestOutcome.outcome.toUpperCase(),
              message: issue?.message ?? (snapshot.requestOutcome.outcome === 'cancelled' ? '原消息操作已取消。' : '原消息操作失败。'),
              retryable: issue?.retryable === true, runtimeId: operation.source.runtimeId, operation: 'playAction', requestSequence: sequence } });
          }
        }
      } else if (snapshot.requestOutcome.state === 'not-accepted' || snapshot.requestOutcome.state === 'terminal' && snapshot.requestOutcome.outcome !== 'completed') {
        savedOperation = null; publish({ operationRecovery: null });
        if (snapshot.requestOutcome.error) publish({ playError: { ...snapshot.requestOutcome.error, runtimeId: operation.source.runtimeId,
          operation: 'playFork', requestSequence: sequence } });
      } else if (snapshot.requestOutcome.result) {
        operation.target = validateForkResult(snapshot.requestOutcome.result, operation.source);
        return await enterFork(operation, sequence);
      }
      return true;
    } catch (error) { publish({ playError: report(error, 'recoverOperation', operation.source.runtimeId, sequence) }); return false; }
    finally { publish({ playOperation: null, operationRecoveryBusy: false }); }
  }
  async function enterSavedOperation(target, expected) {
    const active = state.play;
    if (!active || active !== expected || savedOperation || state.playOperation || busy(active) || state.stale) return false;
    const branch = active.savedOperationBranch ?? active.savedOperationRecovery?.fork;
    if (!branch || branch !== target) return false;
    const operation = { kind: 'fork', source: active, sourceClosed: false, target: validateForkResult(branch, active), input: {} };
    savedOperation = operation;
    publish({ playOperation: 'playClose' });
    try { return await enterFork(operation, beginErrorRequest()); }
    catch (error) { exposeOperation(operation, operation.sourceClosed ? 'resume' : 'close'); publish({ playError: report(error, 'playClose', active.runtimeId) }); return false; }
    finally { publish({ playOperation: null }); }
  }
  let releaseTurnResonance;
  const controller = {
    getSnapshot: () => state,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    refresh, open, read,
    // 作品界面独立动作可建立呈现因果，不创建/读取/保存任何业务数据。
    beginErrorRequest,
    recoverSubmission(recovery) { return recovery && recovery === state.sendRecovery ? read({ recovery }) : false; },
    resumeCurrent, submit, close, recoverClose, fork, recoverOperation, enterSavedOperation,
    setModelSelection(selection) {
      if (!state.play || disposed) return false;
      if (selection !== null && state.nextTurnModelCapabilities[state.play.runtimeId] === false) return false;
      if (selection !== null && (!selection || typeof selection.provider !== 'string' || !selection.provider
        || typeof selection.model !== 'string' || !selection.model)) return false;
      const selected = selection === null ? null : { provider: selection.provider, model: selection.model };
      modelSelections.set(draftKey(state.play), selected); saveView(state.play, true); publish({ modelSelection: selected }); return true;
    },
    setTurnMode(mode) {
      if (!state.play || disposed || state.turnModeCapabilities[state.play.runtimeId] !== true || !['auto','fast','standard','deep'].includes(mode)) return false;
      turnModes.set(draftKey(state.play), mode); publish({ turnMode: mode }); return true;
    },
    async exportArchive(sessionIds) {
      const active = state.play;
      if (!active?.memoryScope || !state.archiveExportCapabilities[active.runtimeId] || disposed || pendingClose || savedOperation
        || state.playOperation || state.stale || busy(active)) return false;
      const closeBeforeExport = active.runtimeId === 'sillytavern';
      if (closeBeforeExport && (uncertainSubmission || active.messageMutation?.editor || active.messageMutation?.confirmation)) return false;
      let binding = epoch;
      const sequence = beginErrorRequest();
      let phase = 'playExport';
      publish({ playOperation: 'playExport', playError: null });
      try {
        if (closeBeforeExport) {
          phase = 'playClose';
          saveView(active);
          if (!await closeInternal(sequence)) return false;
          binding = epoch;
          phase = 'playExport';
        }
        const result = await call('playExport', { ...identity(active), scope: { ...active.memoryScope },
          ...(sessionIds === undefined ? {} : { sessionIds }) }, sequence);
        if (binding !== epoch || disposed) return false;
        return result;
      } catch (error) { publish({ playError: report(error, phase, active.runtimeId, sequence) }); return false; }
      finally { publish({ playOperation: null }); }
    },
    select: work => pendingClose || savedOperation || state.playOperation || state.play?.pendingAcceptance ? false : library.select(work),
    setDraft(text) {
      if (!disposed && state.play && typeof text === 'string') {
        const key = draftKey(state.play);
        drafts.set(key, text); draftVersions.set(key, (draftVersions.get(key) ?? 0) + 1);
        saveView(state.play, true);
        publish({ draft: text, draftFocus: null });
      }
    },
    getReadingPosition(snapshot) {
      const position = readingPositions.get(draftKey(snapshot));
      return position ? copyReading(position) : null;
    },
    setReadingPosition(position) {
      if (disposed || !state.play || !validReading(position)) return false;
      readingPositions.set(draftKey(state.play), copyReading(position));
      // Scrolling must not replace a draft or input history we could not read.
      saveView(state.play); return true;
    },
    cancel() {
      if (!state.play || state.play.generation.state !== 'running') return false;
      if (state.playOperation) return cancelInFlight();
      return mutate('playCancel', { runId: state.play.generation.runId });
    },
    action(actionId, payload = null) {
      if (!state.play?.actions.some(action => action.actionId === actionId)) return false;
      const quickReply = state.play.runtimeId === 'sillytavern' && actionId.startsWith('st-qr:');
      return mutate('playAction', { actionId, payload: quickReply && payload === null ? { draft: state.draft } : payload,
        requestId: requestId() }, { quickReply });
    },
    messageAction(operation, payload, expected) {
      const current = state.play;
      if (!current || !expected || !['runtimeId', 'workId', 'sessionId', 'revision'].every(key => current[key] === expected[key])
        || JSON.stringify(current.memoryScope) !== JSON.stringify(expected.memoryScope)) return false;
      const actionId = messageActionId(current, operation);
      if (!actionId) return false;
      return mutate('playAction', { actionId, payload, requestId: requestId(),
        ...(current.runtimeId==='cooperative-rp-runtime'&&operation==='confirm'&&state.turnModeCapabilities[current.runtimeId]
          ?{options:{mode:state.turnMode}}:{}) });
    },
    async openManager(runtimeId) {
      if (disposed || pendingClose || savedOperation || state.playOperation || state.operation || state.manager || state.play?.pendingAcceptance) return false;
      const runtime = state.catalog[runtimeId]?.runtime;
      if (runtime?.state !== 'ready' || (!runtime.nativeHomeUrl && runtime.managerOpenRequired !== true)) return false;
      const errorSequence = beginErrorRequest();
      // 沿旧管理语义：目标地址无效时不能先关闭当前作品。
      if (runtime.managerOpenRequired !== true) {
        try { nativeViewUrl(runtime.nativeHomeUrl, typeof location === 'undefined' ? null : location.origin); }
        catch (error) {
          publish({ playError: report(Object.assign(error, { code: 'NATIVE_ORIGIN_REJECTED', publicMessage: error.message }), 'openManager', runtimeId, errorSequence) });
          return false;
        }
      }
      publish({ playOperation: 'playClose', playError: null });
      try { if (!await closeInternal(errorSequence)) return false; return await library.openManager(runtimeId); }
      catch (error) { publish({ playError: report(error, 'playClose', state.play?.runtimeId ?? runtimeId, errorSequence) }); return false; }
      finally { publish({ playOperation: null }); }
    },
    library,
    dispose() { releaseTurnResonance?.(); disposed = true; quickReplyAction = null; uncertainSubmission = null; savedOperation = null; pendingClose = null; ++epoch; ++writeEpoch; listeners.clear(); unsubscribe(); library.dispose(); },
  };
  if (typeof playService?.bindTurnResonanceConsumer === 'function') releaseTurnResonance = playService.bindTurnResonanceConsumer(controller);
  return controller;
}
