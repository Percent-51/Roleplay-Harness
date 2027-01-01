// Browser-only field view. Native objects and persistence stay with native-editing@1.
import { assertNativeCardOperation } from './native-card-operation-model.mjs';
export const nativeCardFields = Object.freeze({
  name: { label: '名称' }, description: { label: '人设' }, personality: { label: '性格' },
  first_mes: { label: '开场白' }, mes_example: { label: '对话示例' }, creator_notes: { label: '作者备注' },
  scenario: { label: '场景' }, alternateGreetings: { label: '备选开场', json: true },
  worldbook: { label: '世界书', json: true }, regex: { label: '正则', json: true },
  stateSchema: { label: '变量初始化与 schema', json: true }, guide: { label: 'Guide 引导规则', json: true },
  ui: { label: 'UI 模板（HTML / CSS / 变量绑定）', json: true }, uiTemplates: { label: '原生 UI 模板', json: true },
  tavernHelper: { label: '酒馆助手 · 变量与脚本', json: true }, customUi: { label: '原卡声明式 UI', json: true },
  legacyHelperScripts: { label: '原助手脚本', json: true }, legacyHelperVariables: { label: '原助手变量', json: true },
});
const failure = (code, message) => Object.assign(new Error(message), { code });
export function sameNativeEditingValue(a, b) {
  if (Object.is(a, b)) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every(key => Object.hasOwn(b, key) && sameNativeEditingValue(a[key], b[key]));
}
export const nativeEditingScopeKey = scope => JSON.stringify(['instanceId', 'runtimeId', 'kind', 'workId', 'sessionId'].map(key => scope?.[key]));
export function formatNativeCardValue(field) {
  if (!field?.present) return '（原卡未设置）';
  if (field.value === '') return '（空文本）';
  return typeof field.value === 'string' ? field.value : JSON.stringify(field.value, null, 2);
}
export const nativeCardInputValue = field => !field.present ? '' : typeof field.value === 'string' ? field.value : JSON.stringify(field.value, null, 2);
export function nativeCardChanges(dto, drafts) {
  const fields = new Map(dto.fields.map(field => [field.id, field]));
  const changes = [];
  for (const [id, draft] of Object.entries(drafts)) {
    const field = fields.get(id), definition = nativeCardFields[id];
    if (!field?.writable || !definition) throw failure('NATIVE_EDIT_FIELD', '此字段没有当前可写权限');
    if (draft.deleted) { if (field.present) changes.push({ id, delete: true }); continue; }
    let value = draft.text;
    if (definition.json) {
      try { value = JSON.parse(value); }
      catch { throw failure('NATIVE_EDIT_TYPE', `${definition.label}须为完整有效 JSON，输入尚未保存`); }
      if (!value || typeof value !== 'object' || (field.present && Array.isArray(field.value) !== Array.isArray(value))) {
        throw failure('NATIVE_EDIT_TYPE', `${definition.label}须保持原数组或对象结构`);
      }
    }
    if (!field.present || !sameNativeEditingValue(field.value, value)) changes.push({ id, value });
  }
  return changes;
}
export function nativeCardDiffs(before, changes) {
  return changes.map(change => ({ id: change.id, label: nativeCardFields[change.id].label,
    before: formatNativeCardValue(before.fields.find(field => field.id === change.id)),
    after: formatNativeCardValue(change.delete ? { present: false } : { present: true, value: change.value }) }));
}
export function nativeCardReadDiffs(before, after) {
  return after.fields.filter(field => nativeCardFields[field.id]).flatMap(field => {
    const old = before.fields.find(value => value.id === field.id) ?? { present: false };
    return old.present === field.present && sameNativeEditingValue(old.value, field.value) ? []
      : [{ id: field.id, label: nativeCardFields[field.id].label, before: formatNativeCardValue(old), after: formatNativeCardValue(field) }];
  });
}

/** One mount/scope, one in-flight operation. No version or save owner is created. */
export function createNativeCardEditorView({ service, operationsService, scope, onSaved, onError, isWriteBlocked }) {
  const key = nativeEditingScopeKey(scope), frozenScope = Object.freeze({ ...scope });
  let active = true, sequence = 0;
  let state = { phase: 'loading', dto: null, drafts: {}, error: null, errorPresent: false, previewError: null, previewErrorPresent: false, saved: false, savedResult: null, recoveryRequired: false, currentDto: null, operationsCatalog: null, operationDraft: null, operationResult: null, operationErrors: [], operationNeedsReview: false, operationRecoveryChecked: false };
  const listeners = new Set();
  const update = patch => { state = { ...state, ...patch }; for (const listener of listeners) listener(); };
  const current = token => active && token === sequence;
  const notifyError = error => { try { onError?.(error); } catch { /* A private ledger callback cannot replace the native Error. */ } };
  const checkDto = dto => {
    if (dto?.contract !== 'native-editing@1' || nativeEditingScopeKey(dto.scope) !== key || !Array.isArray(dto.fields) || typeof dto.revision !== 'string') {
      throw failure('NATIVE_EDIT_SCOPE', '原编辑服务未返回同卡有效字段，请核对连接');
    }
    return dto;
  };
  const busy = () => ['loading', 'reading', 'saving', 'operations-reading', 'operating'].includes(state.phase);
  const writeBlocked = () => busy() || isWriteBlocked?.() === true;
  const read = async (preserve = false) => {
    if (!active || (preserve && busy())) return;
    const token = ++sequence;
    update({ phase: preserve ? 'reading' : 'loading', previewError: null, previewErrorPresent: false, currentDto: null, ...(preserve ? { recoveryRequired: true } : {}) });
    try {
      if (!service || typeof service.read !== 'function' || typeof service.save !== 'function') throw failure('NATIVE_EDIT_UNAVAILABLE', '原生字段编辑尚未连接');
      if (scope?.kind !== 'card') throw failure('NATIVE_EDIT_SCOPE', '卡字段编辑须提供准确作品范围');
      const dto = checkDto(await service.read(frozenScope));
      if (!current(token)) return;
      if (preserve && state.dto) update({ phase: 'ready', currentDto: dto, recoveryRequired: true });
      else { draftHistory = []; creationDraft = false; update({ phase: 'ready', dto, drafts: {}, currentDto: null, recoveryRequired: false, error: null, errorPresent: false, saved: false }); }
    } catch (error) {
      if (!current(token)) return;
      update({ phase: 'ready', error, errorPresent: true }); notifyError(error);
    }
  };
  const checkCatalog = catalog => {
    if (catalog?.contract !== 'native-operation-catalog@1' || nativeEditingScopeKey(catalog.scope) !== key || typeof catalog.revision !== 'string' || !Array.isArray(catalog.targets))
      throw failure('NATIVE_OPERATION_SCOPE', '原操作目录不属于当前卡');
    return catalog;
  };
  const hasOperations = () => typeof operationsService?.readOperations === 'function' && typeof operationsService?.operate === 'function';
  let draftHistory = [], draftVersion = 0, creationDraft = false;
  const recordDraft = label => { draftHistory = [...draftHistory, { id: ++draftVersion, label, drafts: structuredClone(state.drafts), creationDraft }]; };
  const assertDraftReady = () => {
    if (!active || writeBlocked() || !state.dto || state.recoveryRequired || state.operationNeedsReview) throw failure('AGENT_DRAFT_BUSY', '当前草稿尚未读取或正在核对/保存，请稍后再修改');
  };
  const validateDraftChanges = proposal => {
    assertDraftReady();
    const drafts = { ...state.drafts };
    for (const change of proposal.changes) {
      const field = state.dto.fields.find(row => row.id === change.id);
      if (!field?.writable || !nativeCardFields[change.id]) throw failure('NATIVE_EDIT_FIELD', '此字段没有当前可写权限');
      drafts[change.id] = change.delete ? { deleted: true, text: nativeCardInputValue(field) }
        : { deleted: false, text: typeof change.value === 'string' ? change.value : JSON.stringify(change.value, null, 2) };
    }
    nativeCardChanges(state.dto, drafts);
    return drafts;
  };
  const recordOperationError = (error, kind) => { update({operationErrors:[...state.operationErrors,{error,kind}]}); notifyError(error); };
  const readOperations = async (verify = false) => {
    if (!active || writeBlocked() || !hasOperations()) return;
    const token = ++sequence; update({phase:'operations-reading',operationDraft:null});
    try {
      const dto = verify ? checkDto(await service.read(frozenScope)) : null;
      if (!current(token)) return;
      const catalog = checkCatalog(await operationsService.readOperations(frozenScope));
      if (!current(token)) return;
      update({phase:'ready',operationsCatalog:catalog,...(verify?{currentDto:dto,recoveryRequired:true,operationRecoveryChecked:true}:{})});
    } catch(error) { if(current(token)){update({phase:'ready'});recordOperationError(error,'read');} }
  };
  const view = {
    getSnapshot: () => state,
    isCurrent: () => active,
    readCard() {
      assertDraftReady();
      const fields = Object.fromEntries(state.dto.fields.filter(row => row.present).map(row => [row.id, structuredClone(row.value)]));
      for (const change of nativeCardChanges(state.dto, state.drafts)) { if (change.delete) delete fields[change.id]; else fields[change.id] = structuredClone(change.value); }
      return { scope: frozenScope, revision: state.dto.revision, fields, draftOnly: true, creationDraft };
    },
    validateChanges: validateDraftChanges,
    applyChanges(proposal) {
      const drafts = validateDraftChanges(proposal);
      if (!draftHistory.length) recordDraft('修改前输入');
      update({ drafts, saved: false }); recordDraft(proposal.summary); return { draftVersion };
    },
    createDraft(proposal) {
      const drafts = validateDraftChanges(proposal);
      if (!draftHistory.length) recordDraft('新建前输入');
      creationDraft = true;
      update({ drafts, saved: false }); recordDraft(`新建草稿：${proposal.summary}`); return { draftVersion, publicationRequired: true };
    },
    readHistory: () => draftHistory.map(row => ({ id: row.id, label: row.label })),
    rollbackDraft(id) {
      assertDraftReady(); const row = draftHistory.find(value => value.id === id);
      if (!row) throw failure('AGENT_DRAFT_VERSION_MISSING', '所选草稿记录不存在');
      creationDraft = row.creationDraft; update({ drafts: structuredClone(row.drafts), saved: false }); recordDraft(`恢复：${row.label}`);
    },
    isCreationDraft: () => creationDraft,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    load: () => read(false),
    hasOperations,
    loadOperations: () => readOperations(false),
    verifyOperation: () => readOperations(true),
    proposeOperation(operation) {
      if (!active || writeBlocked() || state.recoveryRequired || state.operationNeedsReview || !hasOperations()) return;
      try { assertNativeCardOperation(state.operationsCatalog,operation,{confirmed:true}); update({operationDraft:structuredClone(operation)}); }
      catch(error){ recordOperationError(error,'input'); }
    },
    cancelOperationDraft() { if(active&&!writeBlocked())update({operationDraft:null}); },
    async confirmOperation({confirmed=false}={}) {
      if(!active||writeBlocked()||state.recoveryRequired||state.operationNeedsReview||!state.operationDraft||!hasOperations())return;
      const operation=state.operationDraft;
      try { assertNativeCardOperation(state.operationsCatalog,operation,{confirmed}); }
      catch(error){recordOperationError(error,'input');return;}
      const catalog=state.operationsCatalog, previous=state.dto, token=++sequence;
      update({phase:'operating',operationResult:null,previewError:null,previewErrorPresent:false});
      let result,dto;
      try {
        result=await operationsService.operate({scope:frozenScope,revision:catalog.revision,operation:structuredClone(operation)});
        dto=checkDto(result.current);
      } catch(error){
        if(current(token)){update({phase:'ready',operationNeedsReview:true,operationRecoveryChecked:false,operationsCatalog:null,recoveryRequired:true});recordOperationError(error,'operate');}return;
      }
      if(!current(token))return;
      // An operation read-back is a candidate baseline, not permission to erase unsaved fields.
      update({phase:'ready',currentDto:dto,recoveryRequired:true,operationsCatalog:null,operationResult:result,operationDraft:null});
      try { await onSaved?.({dto,previous,changes:[],diffs:nativeCardReadDiffs(previous,dto),operation:result}); }
      catch(error){if(current(token)){update({previewError:error,previewErrorPresent:true});notifyError(error);}}
    },
    reread: () => read(!!state.dto),
    edit(id, text) {
      if (!active || writeBlocked() || !state.dto?.fields.some(field => field.id === id && field.writable) || !nativeCardFields[id]) return;
      update({ drafts: { ...state.drafts, [id]: { text, deleted: false } }, saved: false });
    },
    remove(id, deleted) {
      const field = state.dto?.fields.find(value => value.id === id);
      if (!active || writeBlocked() || !field?.writable || !nativeCardFields[id]) return;
      update({ drafts: { ...state.drafts, [id]: { text: state.drafts[id]?.text ?? nativeCardInputValue(field), deleted } }, saved: false });
    },
    adoptCurrent() {
      if (!active || writeBlocked() || !state.currentDto) return;
      update({ dto: state.currentDto, currentDto: null, recoveryRequired: false, error: null, errorPresent: false, saved: false, ...(state.operationRecoveryChecked ? {operationNeedsReview:false,operationRecoveryChecked:false,operationDraft:null} : {}) });
    },
    discard() {
      if (!active || writeBlocked() || !state.dto) return;
      // A failed save still requires an explicit fresh read; discarding text does not release that gate.
      creationDraft = false; update({ drafts: {}, saved: false });
    },
    async save() {
      if (!active || writeBlocked() || !state.dto || state.recoveryRequired || state.operationNeedsReview) return;
      if (creationDraft) { update({ error: failure('AGENT_DRAFT_PUBLICATION_REQUIRED', '这是独立新建草稿，不能保存覆盖所选原卡；请使用原新作发布入口'), errorPresent: true }); return; }
      let changes;
      try { changes = nativeCardChanges(state.dto, state.drafts); }
      catch (error) { update({ error, errorPresent: true }); notifyError(error); return; }
      if (!changes.length) return;
      const previous = state.dto, token = ++sequence;
      update({ phase: 'saving', error: null, errorPresent: false, previewError: null, previewErrorPresent: false, saved: false, operationsCatalog:null,operationDraft:null });
      let dto;
      try { dto = checkDto(await service.save({ scope: previous.scope, revision: previous.revision, changes })); }
      catch (error) {
        if (!current(token)) return;
        update({ phase: 'ready', error, errorPresent: true, recoveryRequired: true, currentDto: null }); notifyError(error); return;
      }
      if (!current(token)) return;
      draftHistory = []; creationDraft = false;
      update({ phase: 'ready', dto, drafts: {}, saved: true, savedResult: { dto, previous, changes, diffs: nativeCardDiffs(previous, changes) }, currentDto: null });
      try { await onSaved?.({ dto, previous, changes, diffs: nativeCardDiffs(previous, changes) }); }
      catch (error) { if (current(token)) { update({ previewError: error, previewErrorPresent: true }); notifyError(error); } }
    },
    activate() { active = true; },
    dispose() { active = false; ++sequence; },
  };
  return Object.freeze(view);
}

