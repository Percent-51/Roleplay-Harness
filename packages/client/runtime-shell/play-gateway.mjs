import { validateStGroupProductRowIdentity } from '../../runtime-adapters/sillytavern/group-product-cumulative-identity.mjs';
// world-runtime-group-product-cumulative-v1
import { SUPPORTED_RUNTIME_IDS } from './runtime-registry.mjs';
import { nativeViewUrl } from './view-policy.mjs';
import { validateCooperativeWorkUiDeclaration } from './cooperative-work-ui-declaration.mjs';
import { validateCooperativeVisualUi } from './cooperative-visual-ui.mjs';
import { validateOriginalUi } from './original-card-ui.mjs';
import { openingDisplayTemplate } from './at-display-window.mjs';
import { validateAgentTavernPresentation } from './agent-tavern-presentation.mjs';
import { readPlayMethods, readForkOrder, supportsPlayMethod, PLAY_READING_METHODS } from './play-capabilities.mjs';
import { validateForkResult, validateCloseReceipt } from './saved-play-operation.mjs';
import { settlementTurnId, validateSettlementDiagnostic, validateStateUpdateFailure } from './settlement-diagnostic.mjs';
import { validatePlayArchiveBinding } from './play-archive-binding.mjs';
import { supportsMessageQuote, validateMessageQuote, quoteFailure } from '../../compatibility/message-quote.mjs';
import { validateMediaAttachment } from '../../media-plugins/attachment.mjs';
import { lwnRecoveryFork, lwnScope } from './lwn-play.mjs';

export const PLAY_METHODS = Object.freeze(['playStatus', 'playOpen', 'playRead', 'playSubmit', 'playCancel', 'playAction', 'playClose', 'playCloseOutcome', 'playFork', 'playExport']);
const operations = PLAY_METHODS.filter(name => !['playStatus', 'playCloseOutcome', 'playFork', 'playExport'].includes(name));
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const id = value => typeof value === 'string' && value.length > 0;
function fail(code, message, statusCode = 400) {
  throw Object.assign(new Error(message), { code, publicMessage: message, statusCode, retryable: false });
}
const invalid = () => fail('INVALID_RUNTIME_REPLY', '运行系统快照与当前作品或会话不一致。', 502);
function frame(value) {
  if (!object(value) || value.kind !== 'frame' || !id(value.url) || typeof value.title !== 'string') invalid();
  try { nativeViewUrl(value.url); } catch { invalid(); }
  return { kind: 'frame', url: value.url, title: value.title };
}
function publicIssue(value) {
  if (!object(value) || !id(value.code) || typeof value.message !== 'string' || typeof value.retryable !== 'boolean') invalid();
  return { code: value.code, message: value.message, retryable: value.retryable };
}
function queriedOutcome(value, requestId, source) {
  if (!object(value) || value.requestId !== requestId
    || !['not-accepted', 'accepted', 'terminal', 'unknown'].includes(value.state)
    || Object.keys(value).some(key => !['requestId', 'state', 'runId', 'outcome', 'error', 'result'].includes(key))
    || (Object.hasOwn(value, 'runId') && (!id(value.runId) || !value.runId.trim()))
    || (value.state === 'terminal' ? !['completed', 'failed', 'cancelled'].includes(value.outcome) : Object.hasOwn(value, 'outcome'))) invalid();
  if (Object.hasOwn(value, 'error') && (!object(value.error)
    || Object.keys(value.error).some(key => !['code', 'message', 'retryable'].includes(key)))) invalid();
  if (Object.hasOwn(value, 'result') && (value.state !== 'terminal' || value.outcome !== 'completed'
    || !object(value.result) || Object.keys(value.result).sort().join('|') !== ['runtimeId','workId','sourceSessionId','sessionId','branchId','requiresRestart','checkpointIncluded'].sort().join('|'))) invalid();
  return { requestId, state: value.state,
    ...(Object.hasOwn(value, 'runId') ? { runId: value.runId } : {}),
    ...(value.state === 'terminal' ? { outcome: value.outcome } : {}),
    ...(Object.hasOwn(value, 'error') ? { error: publicIssue(value.error) } : {}),
    ...(Object.hasOwn(value, 'result') ? { result: validateForkResult(value.result, source) } : {}) };
}

const memoryScopeFields = ['workspaceId', 'runtimeId', 'workId', 'sessionId', 'branchId'];

/** 公开五维原值投影；范围不是grant，缺省不推断workspace或branch。 */
export function validatePlayMemoryScope(value, snapshot) {
  if (!object(value) || Object.keys(value).length !== memoryScopeFields.length
    || !memoryScopeFields.every(key => Object.hasOwn(value, key) && id(value[key]) && value[key].trim())
    || !['runtimeId', 'workId', 'sessionId'].every(key => value[key] === snapshot?.[key])) invalid();
  return Object.fromEntries(memoryScopeFields.map(key => [key, value[key]]));
}

function translatedParts(row, state) {
  const { sourceText, view, parts } = state;
  if (state.status !== 'translated' || !['translated', 'bilingual'].includes(view) || !id(state.targetLanguage)
    || !Array.isArray(parts) || !parts.length || (!state.sourceHadDisplayText && sourceText !== row.text)) invalid();
  let cursor = 0, translated = '';
  const result = parts.map(part => {
    if (!object(part)) invalid();
    const { start, end, text } = part;
    if (!Number.isSafeInteger(start) || start < cursor || !Number.isSafeInteger(end) || end <= start
      || end > sourceText.length || typeof text !== 'string') invalid();
    translated += sourceText.slice(cursor, start) + text;
    cursor = end;
    return { start, end, text };
  });
  translated += sourceText.slice(cursor);
  if (row.displayText !== (view === 'bilingual' ? sourceText + '\n\n' + translated : translated)) invalid();
  return result;
}

/** 纯投影；浏览器controller亦复核身份，不把消息或内部配置转存为新会话。 */
export function validatePlaySnapshot(value, expected, { requestOutcomeQuery = false } = {}) {
  if (!object(value) || value.runtimeId !== expected.runtimeId || value.workId !== expected.workId
    || !id(value.sessionId) || (expected.sessionId !== undefined && value.sessionId !== expected.sessionId)
    || !id(value.revision) || !Array.isArray(value.messages) || !Array.isArray(value.actions)) invalid();
  const messageIds = new Set(), actionIds = new Set();
  const messages = value.messages.map((row, index) => {
    if (!object(row) || !id(row.messageId) || messageIds.has(row.messageId)
      || !['user', 'assistant', 'system'].includes(row.role) || typeof row.text !== 'string') invalid();
    if (row.openingTemplateId !== undefined && index !== 0) invalid();
    messageIds.add(row.messageId);
    const savedFiles = value.runtimeId === 'dsh-tavern' && row.role === 'user' && Object.hasOwn(row, 'attachments');
    let attachments;
    if (savedFiles) {
      if (!Array.isArray(row.attachments)) invalid();
      attachments = row.attachments.map(file => {
        if (!object(file) || typeof file.name !== 'string' || !file.name.trim()
          || /[/\\:\x00-\x1f]/u.test(file.name) || !Number.isSafeInteger(file.bytes) || file.bytes < 0
          || Object.keys(file).some(key => key !== 'name' && key !== 'bytes')) invalid();
        return { name: file.name, bytes: file.bytes };
      });
    }
    return { messageId: row.messageId, role: row.role, text: row.text,
      ...(['agent-tavern', 'agent-tavern-runtime'].includes(value.runtimeId) && row.settlement !== undefined ? {
        settlement: (() => {
          const settlement = validateStateUpdateFailure(row.settlement, invalid);
          if (row.role !== 'assistant' || settlement.turnId !== row.messageId) invalid();
          return settlement;
        })(),
      } : {}),
      ...(row.displayText !== undefined ? { displayText: (() => {
        if (typeof row.displayText !== 'string' || row.role !== 'assistant') invalid();
        return row.displayText;
      })() } : {}),
      ...(row.translation !== undefined ? { translation: (() => {
        const state = row.translation;
        if (!object(state) || row.role !== 'assistant' || !['disabled', 'unchanged', 'translated', 'error'].includes(state.status)
          || typeof state.sourceText !== 'string' || typeof state.sourceHadDisplayText !== 'boolean'
          || state.error !== undefined && (!object(state.error) || !id(state.error.code) || typeof state.error.message !== 'string')) invalid();
        return { status: state.status, sourceText: state.sourceText, sourceHadDisplayText: state.sourceHadDisplayText,
          ...(state.parts !== undefined ? { parts: translatedParts(row, state) } : {}),
          ...(state.error ? { error: { code: state.error.code, message: state.error.message } } : {}),
          ...(state.targetLanguage !== undefined ? { targetLanguage: state.targetLanguage } : {}),
          ...(state.view !== undefined ? { view: state.view } : {}) };
      })() } : {}),
      ...(['cooperative-rp-runtime','agent-tavern','agent-tavern-runtime','sillytavern'].includes(value.runtimeId)&&row.revisions!==undefined?{revisions:(()=>{
        if(!Array.isArray(row.revisions)||row.revisions.some(revision=>!object(revision)||!id(revision.requestId)||
          !['edit','regenerate','continue'].includes(revision.operation)||typeof revision.text!=='string'))invalid();
        return row.revisions.map(({requestId,operation,text})=>({requestId,operation,text}));
      })()}:{}),
      ...(value.runtimeId === 'sillytavern' && (row.swipeId !== undefined || row.swipeCount !== undefined) ? (() => {
        if (!Number.isSafeInteger(row.swipeId) || row.swipeId < 0 || !Number.isSafeInteger(row.swipeCount) || row.swipeCount < 1 || row.swipeId >= row.swipeCount) invalid();
        return { swipeId: row.swipeId, swipeCount: row.swipeCount };
      })() : {}),
      ...(value.runtimeId === 'sillytavern' && row.variableUpdate !== undefined ? {
        variableUpdate: (() => {
          const vu = row.variableUpdate;
          if (!object(vu) || !['applied', 'missing', 'failed'].includes(vu.status)
            || !Number.isSafeInteger(vu.changes) || vu.changes < 0
            || (vu.issues !== undefined && (!Array.isArray(vu.issues) || vu.issues.some(item => typeof item !== 'string')))
            || (vu.saveState !== undefined && vu.saveState !== 'saved')) invalid();
          let repair;
          if (vu.repair !== undefined) {
            if (!object(vu.repair) || !id(vu.repair.operationId) || typeof vu.repair.source !== 'string'
              || !['current', 'settlement', 'legacy'].includes(vu.repair.baseline)) invalid();
            repair = { operationId: vu.repair.operationId, source: vu.repair.source, baseline: vu.repair.baseline };
          }
          return {
            status: vu.status,
            changes: vu.changes,
            ...(vu.issues !== undefined ? { issues: [...vu.issues] } : {}),
            ...(vu.saveState !== undefined ? { saveState: vu.saveState } : {}),
            ...(repair !== undefined ? { repair } : {}),
          };
        })(),
      } : {}),
      ...(row.hiddenFromContext !== undefined ? { hiddenFromContext: row.hiddenFromContext === true } : {}),
      ...(row.turnId !== undefined ? { turnId: String(row.turnId) } : {}),
      ...(Number.isSafeInteger(row.turnNumber) ? { turnNumber: row.turnNumber } : {}),
      ...(savedFiles ? { attachments } : {}),
      ...(row.mediaAttachments !== undefined ? { mediaAttachments: (() => {
        if (!Array.isArray(row.mediaAttachments)) invalid();
        return row.mediaAttachments.map(validateMediaAttachment);
      })() } : {}),
      ...(value.runtimeId === 'sillytavern' ? validateStGroupProductRowIdentity(row, value.execution?.url ?? value.surface?.url ?? undefined, invalid) : {}),
      ...(row.surface !== undefined && row.surface !== null ? { surface: frame(row.surface) } : {}) };
  });
  const actions = value.actions.map(row => {
    if (!object(row) || !id(row.actionId) || actionIds.has(row.actionId) || typeof row.label !== 'string') invalid();
    actionIds.add(row.actionId);
    const result = { actionId: row.actionId, label: row.label };
    if (value.runtimeId === 'sillytavern' && row.actionId.startsWith('st-qr:')) {
      if (!(row.icon === null || id(row.icon)) || typeof row.showLabel !== 'boolean'
        || !['global', 'chat', 'character'].includes(row.scope)) invalid();
      Object.assign(result, { icon: row.icon, showLabel: row.showLabel, scope: row.scope });
    }
    return result;
  });
  const generation = value.generation;
  if (!object(generation) || !['idle', 'running', 'cancelling', 'cancelled', 'error'].includes(generation.state)
    || (generation.runId !== null && !id(generation.runId))
    || (['running', 'cancelling'].includes(generation.state) && !id(generation.runId))) invalid();
  const result = { runtimeId: value.runtimeId, workId: value.workId, sessionId: value.sessionId,
    revision: value.revision, messages, actions,
    generation: { state: generation.state, runId: generation.runId,
      ...(generation.error !== undefined ? { error: publicIssue(generation.error) } : {}) },
    surface: value.surface === null ? null : frame(value.surface) };
  const lwPackage = value.runtimeId === 'cooperative-rp-runtime' && value.protocol === 'lw-work/v1';
  if (lwPackage) {
    if (!id(value.opening?.id) || !Number.isSafeInteger(value.turnCount) || value.turnCount < 0) invalid();
    Object.assign(result, { protocol: value.protocol, opening: { id: value.opening.id }, turnCount: value.turnCount });
    if (value.narrationMode !== undefined) {
      if (!['limited', 'dramatic'].includes(value.narrationMode)) invalid();
      result.narrationMode = value.narrationMode;
    }
    if (value.lwLastSubmission !== undefined && value.lwLastSubmission !== null) {
      if (!object(value.lwLastSubmission)) invalid();
      result.lwLastSubmission = structuredClone(value.lwLastSubmission);
    }
  }
  if (value.runtimeId === 'cooperative-rp-runtime' && (lwPackage || value.lwRecovery || value.lwChronicler)) {
    if (!id(value.branchId)) invalid();
    result.branchId = value.branchId;
    if (value.lwSuggestions) {
      const { turnId, status, choices } = value.lwSuggestions;
      if (!id(turnId) || turnId !== result.messages.at(-1)?.turnId || !['pending', 'ready', 'failed'].includes(status)
        || !Array.isArray(choices) || choices.length !== (status === 'ready' ? 4 : 0) || !choices.every(id)) invalid();
      result.lwSuggestions = { turnId, status, choices: [...choices] };
    }
    const recovery = value.lwRecovery, receipt = value.lwChronicler;
    if (recovery) {
      const { id: recoveryId, turnNumber, stage, code, completed } = recovery;
      if (!id(recoveryId) || !Number.isSafeInteger(turnNumber) || turnNumber < 1 || !id(stage) || !id(code)
        || !object(completed) || !Object.values(completed).every(n => Number.isSafeInteger(n) && n >= 0)) invalid();
      result.lwRecovery = { id: recoveryId, turnNumber, stage, code, completed: { ...completed } };
    }
    if (receipt) {
      const { turnId, turnNumber, messageId, status } = receipt;
      if (!id(turnId) || !Number.isSafeInteger(turnNumber) || turnNumber < 1 || !messageIds.has(messageId)
        || !['pending', 'failed', 'settled', 'unknown'].includes(status)) invalid();
      result.lwChronicler = { turnId, turnNumber, messageId, status };
    }
  }
  if (value.cardSourceFamily !== undefined) result.cardSourceFamily = value.cardSourceFamily;
  if (value.inventoryProposal !== undefined) {
    const offer = value.inventoryProposal;
    if (!object(offer) || !id(offer.id) || !id(offer.title) || !Array.isArray(offer.changes) || !offer.changes.length || !offer.changes.every(id)) invalid();
    result.inventoryProposal = { id: offer.id, title: offer.title, changes: [...offer.changes] };
  }
  for (const field of ['inventoryApplied', 'inventoryCancelled']) if (value[field] !== undefined) {
    if (!id(value[field])) invalid();
    result[field] = value[field];
  }
  if (value.commandReceipt !== undefined) {
    const receipt = value.commandReceipt;
    if (!object(receipt) || typeof receipt.pipe !== 'string' || typeof receipt.trace !== 'string' ||
      typeof receipt.generated !== 'boolean' || typeof receipt.appended !== 'boolean' ||
      (Object.hasOwn(receipt, 'draftText') && (typeof receipt.draftText !== 'string' || receipt.generated || receipt.appended))) invalid();
    result.commandReceipt = { ...receipt };
  }
  if (value.commandNotification !== undefined) result.commandNotification = { ...value.commandNotification };
  if (Object.hasOwn(value, 'quoteReply')) {
    if (typeof value.quoteReply !== 'boolean') invalid();
    result.quoteReply = supportsMessageQuote(value.runtimeId) && value.quoteReply;
  }
  if (value.displayRules !== undefined) {
    if (!Array.isArray(value.displayRules)) invalid();
    result.displayRules = value.displayRules.map(rule => {
      if (!object(rule)) invalid(); const output = {};
      for (const key of ['id','findRegex','find_regex','pattern','regex','flags','replaceString','replace_string','replacement','replace','scope','target'])
        if (Object.hasOwn(rule, key)) { if (typeof rule[key] !== 'string') invalid(); output[key] = rule[key]; }
      for (const key of ['disabled','enabled','promptOnly','runOnEdit'])
        if (Object.hasOwn(rule, key)) { if (typeof rule[key] !== 'boolean') invalid(); output[key] = rule[key]; }
      for (const key of ['minDepth','maxDepth','substituteRegex'])
        if (Object.hasOwn(rule, key)) { if (rule[key] !== null && !Number.isSafeInteger(rule[key])) invalid(); output[key] = rule[key]; }
      for (const key of ['placement','trimStrings'])
        if (Object.hasOwn(rule,key)) {
          if (!Array.isArray(rule[key]) || rule[key].some(item => key === 'placement' ? !Number.isSafeInteger(item) : typeof item !== 'string')) invalid();
          output[key] = [...rule[key]];
        }
      if (Object.hasOwn(rule, 'cleanRoomUi')) {
        const marker = rule.cleanRoomUi;
        if (!object(marker) || marker.renderMode !== 'passive-static-fallback' || !id(marker.surfaceId)
          || marker.preferDynamicSurface !== true || marker.staticFallbackOnlyWhenUnbound !== true) invalid();
        output.cleanRoomUi = { surfaceId: marker.surfaceId, renderMode: marker.renderMode,
          preferDynamicSurface: true, staticFallbackOnlyWhenUnbound: true };
      }
      return output;
    });
  }
  if (Object.hasOwn(value, 'displayDiagnostics')) {
    if (!Array.isArray(value.displayDiagnostics)) invalid();
    result.displayDiagnostics = value.displayDiagnostics.map(row => {
      if (!object(row) || !id(row.code) || typeof row.message !== 'string') invalid();
      if (Object.keys(row).some(key => !['code', 'message', 'placeholder', 'ruleIds'].includes(key))) invalid();
      if (row.ruleIds !== undefined && (!Array.isArray(row.ruleIds) || row.ruleIds.some(ruleId => !id(ruleId)))) invalid();
      if (row.placeholder !== undefined && typeof row.placeholder !== 'string') invalid();
      return { code: row.code, message: row.message,
        ...(row.placeholder !== undefined ? { placeholder: row.placeholder } : {}),
        ...(row.ruleIds !== undefined ? { ruleIds: [...row.ruleIds] } : {}) };
    });
  }
  if (Object.hasOwn(value, 'memoryScope')) {
    result.memoryScope = validatePlayMemoryScope(value.memoryScope, value);
  }
  if (value.runtimeId === 'agent-tavern' && expected.waitForSettlementTurnId !== undefined &&
    expected.branchId !== undefined && expected.branchId !== result.memoryScope?.branchId) invalid();
  if (value.protocol === 'lwn/v1') {
    if (!Number.isSafeInteger(value.turnCount) || value.turnCount < 0
      || (expected.branchId !== undefined && expected.branchId !== value.branchId)) invalid();
    Object.assign(result, { protocol: value.protocol, branchId: value.branchId, turnCount: value.turnCount });
    if (Object.hasOwn(value, 'historyBinding')) {
      const binding = value.historyBinding;
      if (!object(binding) || Object.keys(binding).length !== 2 || !id(binding.bindingId) || !binding.bindingId.trim()
        || !result.memoryScope || Object.hasOwn(value, 'archiveBinding')) invalid();
      const scope = validatePlayMemoryScope(binding.scope, value);
      if (memoryScopeFields.some(key => scope[key] !== result.memoryScope[key])) invalid();
      result.historyBinding = { bindingId: binding.bindingId, scope };
    }
    try {
      if (value.interruptedRequest !== undefined) {
        const { interruptedRequestId, turnNumber } = lwnRecoveryFork(value);
        result.interruptedRequest = { requestId: interruptedRequestId, text: value.interruptedRequest.text, turnNumber };
      } else lwnScope(value);
    } catch (error) {
      if (error.code !== 'PLAY_SCOPE_INVALID') throw error;
      invalid();
    }
    if (value.failedDraft !== undefined) {
      const draft = value.failedDraft;
      if (result.interruptedRequest || generation.state !== 'idle' || !object(draft)
        || !id(draft.requestId) || !draft.requestId.trim() || typeof draft.text !== 'string' || !draft.text.trim()
        || draft.turnNumber !== result.turnCount || expected.requestId !== undefined && expected.requestId !== draft.requestId
        || value.requestOutcome && (value.requestOutcome.requestId !== draft.requestId
          || value.requestOutcome.state !== 'terminal' || value.requestOutcome.outcome !== 'failed'
          || value.requestEvidence?.committed !== false)) invalid();
      result.failedDraft = { requestId: draft.requestId, text: draft.text, turnNumber: draft.turnNumber };
    }
    if (value.partialReply !== undefined) {
      const outcome = value.requestOutcome;
      if (value.partialReply !== true || result.failedDraft || !id(outcome?.requestId) || !outcome.requestId.trim()
        || expected.requestId !== undefined && outcome.requestId !== expected.requestId || outcome.state !== 'terminal'
        || outcome.outcome !== 'completed' || value.requestEvidence?.committed !== true) invalid();
      result.partialReply = true;
    }
  }
  if (Object.hasOwn(value, 'cardUiIdentity')) {
    const card = value.cardUiIdentity, keys = ['workspaceId', 'runtimeId', 'workId', 'cardRevision'];
    if (!object(card) || Object.keys(card).length !== keys.length || !keys.every(key => id(card[key]) && card[key].trim())
      || !result.memoryScope || ['workspaceId', 'runtimeId', 'workId'].some(key => card[key] !== result.memoryScope[key])) invalid();
    result.cardUiIdentity = Object.fromEntries(keys.map(key => [key, card[key]]));
  }
  if (['agent-tavern', 'agent-tavern-runtime'].includes(value.runtimeId) && Object.hasOwn(value, 'temporaryNarrative')) {
    const draft = value.temporaryNarrative;
    if (!object(draft) || Object.keys(draft).sort().join(',') !== 'runId,scope,sequence,state,text' ||
      !['running', 'cancelled', 'error'].includes(draft.state) || draft.state !== generation.state ||
      !id(draft.runId) || draft.runId !== generation.runId || typeof draft.text !== 'string' ||
      !Number.isSafeInteger(draft.sequence) || draft.sequence < 0 || draft.state !== 'running' && draft.text !== '' ||
      !result.memoryScope || !object(draft.scope) || !memoryScopeFields.every(key => draft.scope[key] === result.memoryScope[key])) invalid();
    result.temporaryNarrative = { scope: validatePlayMemoryScope(draft.scope, value), runId: draft.runId,
      state: draft.state, text: draft.text, sequence: draft.sequence };
  }
  if (Object.hasOwn(value, 'archiveBinding')) {
    try { result.archiveBinding = validatePlayArchiveBinding(value.archiveBinding, result); } catch { invalid(); }
  }
  if (value.runtimeId === 'social-chat-runtime' && value.socialChat !== undefined) {
    if (!object(value.socialChat) || Object.keys(value.socialChat).length !== 1 || !id(value.socialChat.roomId)) invalid();
    result.socialChat = { roomId: value.socialChat.roomId };
  }
  if (Object.hasOwn(value, 'visualUi')) {
    try { result.visualUi = validateCooperativeVisualUi(value.visualUi, result); } catch { invalid(); }
  }
  if (Object.hasOwn(value, 'originalUi')) result.originalUi = validateOriginalUi(value.originalUi, result);
  if (value.messages[0]?.openingTemplateId !== undefined) {
    messages[0].openingTemplateId = value.messages[0].openingTemplateId;
    if (value.stShellState?.displayOnly || !openingDisplayTemplate(result)) invalid();
  }
  if (Object.hasOwn(value, 'helperReadState')) {
    const projection = value.helperReadState;
    // The reader renders /comment as system. Helper preserves ST's hidden assistant row, distinct from narrator.
    const readerRole = row => row.role === 'assistant' && row.is_hidden === true && row.extra?.type === 'comment' ? 'system' : row.role;
    if (value.runtimeId !== 'agent-tavern' || !object(projection) || !object(projection.character) || !object(projection.chat) ||
      !object(projection.scripts) || !Array.isArray(projection.messages) || projection.messages.length !== result.messages.length ||
      projection.messages.some((row, index) => !object(row) || row.messageId !== result.messages[index].messageId ||
        readerRole(row) !== result.messages[index].role || row.text !== result.messages[index].text || typeof row.name !== 'string' ||
        typeof row.is_hidden !== 'boolean' || !object(row.data) || !object(row.extra))) invalid();
    result.helperReadState = structuredClone(projection);
  }
  if (Object.hasOwn(value, 'agentTavern')) result.agentTavern = validateAgentTavernPresentation(value.agentTavern, result);
  if (['agent-tavern', 'agent-tavern-runtime'].includes(value.runtimeId) && Object.hasOwn(value, 'settlement'))
    result.settlement = validateSettlementDiagnostic(value.settlement, invalid);
  if (value.messageMutation !== undefined) {
    const control = value.messageMutation;
    if (!object(control) || !Array.isArray(control.targets) || typeof control.running !== 'boolean') invalid();
    const kinds = ['edit', 'delete', 'regenerate', 'retry', 'retry-stage', 'swipe', 'continue'];
    const targets = control.targets.map(row => {
      if (!object(row) || !messageIds.has(row.messageId) || !Array.isArray(row.kinds) || row.kinds.some(kind => !kinds.includes(kind))) invalid();
      return { messageId: row.messageId, kinds: [...row.kinds] };
    });
    let editor = null, confirmation = null;
    if (control.editor !== null) {
      const row = control.editor;
      if (!object(row) || !messageIds.has(row.messageId) || !id(row.editId) || typeof row.text !== 'string') invalid();
      editor = { messageId: row.messageId, editId: row.editId, text: row.text };
    }
    if (control.confirmation !== null) {
      const row = control.confirmation;
      if (!object(row) || !messageIds.has(row.messageId) || !id(row.confirmationId) || typeof row.label !== 'string' || !kinds.includes(row.kind)) invalid();
      confirmation = { messageId: row.messageId, confirmationId: row.confirmationId, label: row.label, kind: row.kind };
    }
    result.messageMutation = { targets, editor, confirmation, running: control.running };
  }
  if (value.runtimeId === 'agent-tavern' && Object.hasOwn(value, 'settlementPendingTurnId')) {
    if (!id(value.settlementPendingTurnId) || settlementTurnId(result) !== value.settlementPendingTurnId || result.settlement) invalid();
    result.settlementPendingTurnId = value.settlementPendingTurnId;
  }
  if (value.runtimeId === 'agent-tavern' && Object.hasOwn(value, 'optionsPendingTurnId')) {
    if (!id(value.optionsPendingTurnId) || value.optionsPendingTurnId !== result.settlementPendingTurnId) invalid();
    result.optionsPendingTurnId = value.optionsPendingTurnId;
  }
  if (value.runtimeId === 'agent-tavern' && value.guides !== undefined) {
    if (!Array.isArray(value.guides) || !Number.isSafeInteger(value.guideRevision) || value.guideRevision < 0
      || value.guides.some(row => !object(row) || !id(row.id) || typeof row.text !== 'string' || typeof row.enabled !== 'boolean'
        || !['all', 'narrative', 'settlement', 'options'].includes(row.scope))) invalid();
    result.guides = value.guides.map(({ id, text, enabled, scope }) => ({ id, text, enabled, scope }));
    result.guideRevision = value.guideRevision;
  }
  if (value.savedOperationBranch !== undefined) result.savedOperationBranch = validateForkResult(value.savedOperationBranch, result);
  if (value.savedOperationRecovery !== undefined) {
    const recovery = value.savedOperationRecovery;
    if (!object(recovery) || !id(recovery.code) || typeof recovery.message !== 'string') invalid();
    result.savedOperationRecovery = { code: recovery.code, message: recovery.message, fork: validateForkResult(recovery.fork, result) };
  }
  if (value.runtimeId === 'cooperative-rp-runtime' && Object.hasOwn(value, 'workUi')) {
    result.workUi = validateCooperativeWorkUiDeclaration(value.workUi, value);
  }
  if (requestOutcomeQuery) {
    if (!id(expected.requestId) || !expected.requestId.trim()) invalid();
    result.requestOutcome = queriedOutcome(value.requestOutcome, expected.requestId, expected);
  }
  if (value.requestEvidence !== undefined && value.requestEvidence !== null) {
    if (!object(value.requestEvidence)) invalid();
    result.requestEvidence = structuredClone(value.requestEvidence);
  }
  if (value.cardCapabilities !== undefined && value.cardCapabilities !== null) {
    if (!object(value.cardCapabilities)) invalid();
    result.cardCapabilities = structuredClone(value.cardCapabilities);
  }
  if (value.rollPoolReceipts !== undefined) {
    if (!Array.isArray(value.rollPoolReceipts)) invalid();
    result.rollPoolReceipts = structuredClone(value.rollPoolReceipts);
  }
  if (value.pendingAcceptance !== undefined) {
    const pending = value.pendingAcceptance;
    if (!object(pending) || !id(pending.requestId) || !pending.requestId.trim()
      || Object.keys(pending).some(key => key !== 'requestId')) invalid();
    result.pendingAcceptance = { requestId: pending.requestId };
  }
  if (value.runtimeId === 'sillytavern' && value.quickReplyDraftUpdate !== undefined && value.quickReplyDraftUpdate !== null) {
    const update = value.quickReplyDraftUpdate;
    if (!object(update) || !id(update.requestId) || !id(update.runId) || !id(update.actionId)
      || !update.actionId.startsWith('st-qr:') || typeof update.text !== 'string'
      || Object.keys(update).some(key => !['requestId', 'runId', 'actionId', 'text'].includes(key))
      || result.pendingAcceptance || generation.state !== 'idle' || generation.runId !== update.runId) invalid();
    result.quickReplyDraftUpdate = { requestId: update.requestId, runId: update.runId, actionId: update.actionId, text: update.text };
  }
  if (value.unresolvedRequests !== undefined) {
    if (!Array.isArray(value.unresolvedRequests)) invalid();
    result.unresolvedRequests = value.unresolvedRequests.map(row => {
      if (!object(row) || !id(row.requestId) || !id(row.runId)) invalid();
      return { requestId: row.requestId, runId: row.runId, error: publicIssue(row.error) };
    });
  }
  if (value.readiness !== undefined) {
    if (!['mounting', 'ready'].includes(value.readiness)) invalid();
    result.readiness = value.readiness;
  }
  if (value.runtimeId === 'dsh-tavern' && value.memoryControl !== undefined) {
    const control = value.memoryControl;
    if (!object(control) || !['ready', 'unavailable'].includes(control.state)) invalid();
    if (control.state === 'ready') {
      if (control.error !== undefined) invalid();
      result.memoryControl = { state: 'ready' };
    } else {
      publicIssue(control.error);
      result.memoryControl = { state: 'unavailable', error: {
        code: 'MEMORY_CONTROL_UNAVAILABLE', message: '当前会话的记忆暂不可用。', retryable: false,
      } };
    }
  }
  if (value.execution !== undefined && value.execution !== null) result.execution = frame(value.execution);
  if (value.pendingAction !== undefined && value.pendingAction !== null) {
    if (!object(value.pendingAction) || typeof value.pendingAction.text !== 'string') invalid();
    result.pendingAction = { text: value.pendingAction.text };
  }
  if (value.inputUpdate !== undefined && value.inputUpdate !== null) {
    const update = value.inputUpdate;
    if (!object(update) || !id(update.id) || typeof update.text !== 'string' || typeof update.focus !== 'boolean'
      || !messageIds.has(update.messageId)
      || Object.keys(update).some(key => !['id', 'text', 'focus', 'messageId'].includes(key))) invalid();
    result.inputUpdate = { id: update.id, text: update.text, focus: update.focus, messageId: update.messageId };
  }
  if (value.analysis !== undefined) {
    if (!object(value.analysis) || !['idle', 'running', 'error'].includes(value.analysis.state)) invalid();
    result.analysis = { state: value.analysis.state };
  }
  if (value.layers !== undefined) {
    if (!Array.isArray(value.layers)) invalid();
    const layerIds = new Set(), placements = new Set();
    result.layers = value.layers.map(row => {
      if (!object(row) || !id(row.layerId) || layerIds.has(row.layerId)
        || !['backdrop', 'hud', 'takeover'].includes(row.placement) || placements.has(row.placement)) invalid();
      if (row.hudWidth !== undefined && (row.placement !== 'hud' || !Number.isFinite(row.hudWidth) || row.hudWidth <= 0)) invalid();
      if (row.placement === 'takeover' ? !id(row.exitActionId) || !actionIds.has(row.exitActionId) : row.exitActionId !== undefined) invalid();
      layerIds.add(row.layerId); placements.add(row.placement);
      return { layerId: row.layerId, placement: row.placement, surface: frame(row.surface),
        ...(row.hudWidth !== undefined ? { hudWidth: row.hudWidth } : {}),
        ...(row.placement === 'takeover' ? { exitActionId: row.exitActionId } : {}) };
    });
  }
  if (value.executionPresentation !== undefined && value.executionPresentation !== null) {
    const presentation = value.executionPresentation;
    if (!object(presentation) || !result.execution || !actionIds.has(presentation.exitActionId)) invalid();
    if (presentation.kind === 'message') {
      if (!messageIds.has(presentation.messageId)
        || Object.keys(presentation).some(key => !['kind', 'messageId', 'exitActionId'].includes(key))) invalid();
    } else if (presentation.kind === 'takeover') {
      if (Object.keys(presentation).some(key => !['kind', 'exitActionId'].includes(key))) invalid();
    } else invalid();
    // fragment不参与HTTP资源身份；只比较，不重写原ticket或frame的src。
    const resourceUrl = value => { const url = new URL(value); url.hash = ''; return url.href; };
    const executionUrl = resourceUrl(result.execution.url);
    const displayedFrames = [result.surface, ...messages.map(row => row.surface), ...(result.layers ?? []).map(row => row.surface)];
    if (displayedFrames.some(surface => surface && resourceUrl(surface.url) === executionUrl)) invalid();
    result.executionPresentation = { kind: presentation.kind,
      ...(presentation.kind === 'message' ? { messageId: presentation.messageId } : {}), exitActionId: presentation.exitActionId };
  }
  return result;
}
function releaseCloseRequest(value, input) {
  const keys=(row,expected)=>object(row)&&Object.keys(row).sort().join('|')===expected.slice().sort().join('|');
  if(!keys(value,['owner','requestId','target'])||!keys(value.owner,['scopeId','generation','pid'])
    ||!id(value.requestId)||!id(value.owner.scopeId)||!id(value.owner.generation)
    ||!Number.isSafeInteger(value.owner.pid)||value.owner.pid<=0
    ||!keys(value.target,['kind','runtimeId','workId','sessionId'])
    ||value.target.kind!=='play'||value.target.runtimeId!=='dsh-tavern'
    ||value.target.workId!==input.workId||value.target.sessionId!==input.sessionId)
    fail('INVALID_RUNTIME_INPUT','关闭需要完整同owner/原作品/Session/request身份。');
  return {owner:{...value.owner},requestId:value.requestId,target:{...value.target}};
}
function releaseCloseOutcome(value, input, owner) {
  if(!object(value)||!['unknown','pending','succeeded','failed'].includes(value.state)
    ||typeof value.settled!=='boolean'||!object(value.confirmed))invalid();
  const request=releaseCloseRequest({owner:value.owner,requestId:value.requestId,target:value.target},input);
  if(request.requestId!==input.closeRequest.requestId
    ||!['scopeId','generation','pid'].every(k=>request.owner[k]===input.closeRequest.owner[k]&&request.owner[k]===owner[k]))invalid();
  const terminal=['succeeded','failed'].includes(value.state);
  if(value.settled!==terminal||Object.keys(value.confirmed).some(k=>!['saved','detached','bindingReleased'].includes(k)||value.confirmed[k]!==true))invalid();
  if(value.state==='succeeded'&&(value.result?.status!=='closed'||!['saved','detached','bindingReleased'].every(k=>value.confirmed[k]===true)))invalid();
  if(value.state==='failed'&&!object(value.error))invalid();
  return structuredClone(value);
}
function inputFor(method, input, registry) {
  if (!object(input)) fail('INVALID_RUNTIME_INPUT', '运行请求必须是对象。');
  if (!SUPPORTED_RUNTIME_IDS.includes(input.runtimeId) && !registry.has(input.runtimeId)) fail('UNKNOWN_RUNTIME', '未知运行系统。', 404);
  const fields = ['runtimeId'];
  if(input.runtimeId==='dsh-tavern'&&['playClose','playCloseOutcome'].includes(method)){fields.push('closeRequest');if(method==='playClose')fields.push('unmountedRecovery');}
  if (method !== 'playStatus') fields.push('workId');
  if (!['playStatus', 'playOpen'].includes(method)) fields.push('sessionId');
  if (method === 'playOpen') fields.push('intent', 'sessionId');
  if (method === 'playOpen' && input.runtimeId === 'agent-tavern')
    fields.push(...['openingMode', 'openingIndex'].filter(key => Object.hasOwn(input, key)));
  if (['playSubmit', 'playAction'].includes(method)) fields.push('requestId');
  if (method === 'playRead' && Object.hasOwn(input, 'requestId')) fields.push('requestId');
  if (input.runtimeId === 'cooperative-rp-runtime') {
    if (method === 'playRead' && Object.hasOwn(input, 'waitForLwOptionsTurnId')) fields.push('waitForLwOptionsTurnId');
    if (method === 'playRead' && Object.hasOwn(input, 'waitForLwChroniclerTurnId')) fields.push('waitForLwChroniclerTurnId');
    if (method === 'playSubmit' && Object.hasOwn(input, 'lwRecoveryId')) fields.push('lwRecoveryId');
    if (method === 'playSubmit' && Object.hasOwn(input, 'lwRetryTarget')) {
      const target = input.lwRetryTarget;
      if (!object(target) || Object.keys(target).length !== 6 || target.workId !== input.workId || target.sessionId !== input.sessionId
        || !id(target.branchId) || !id(target.openingId) || !Number.isSafeInteger(target.turnCount) || target.turnCount < 0
        || (target.turnCount ? !id(target.turnId) : target.turnId !== null)) fail('INVALID_RUNTIME_INPUT', '请指定所见的开局、分支和楼层。');
      fields.push('lwRetryTarget');
    }
  }
  if (method === 'playRead' && input.runtimeId === 'agent-tavern' && Object.hasOwn(input, 'waitForSettlementTurnId')) {
    fields.push('waitForSettlementTurnId');
    if (Object.hasOwn(input, 'branchId')) {
      if (!id(input.branchId) || !input.branchId.trim()) fail('INVALID_RUNTIME_INPUT', '读取结算必须指定原分支。');
      fields.push('branchId');
    }
  }
  if (method === 'playSubmit') { fields.push('text'); if (Object.hasOwn(input, 'gesture')) fields.push('gesture'); if (Object.hasOwn(input, 'options')) fields.push('options'); }
  if ((method === 'playSubmit' || method === 'playAction' && input.runtimeId === 'agent-tavern' && input.actionId === 'message:retry-stage')
    && Object.hasOwn(input, 'modelSelection')) fields.push('modelSelection');
  if (method === 'playSubmit' && Object.hasOwn(input, 'quote')) fields.push('quote');
  if (['playFork', 'playExport'].includes(method)) fields.push('scope');
  if (method === 'playFork') { fields.push('revision', 'requestId'); if (Object.hasOwn(input, 'anchor')) fields.push('anchor'); }
  if (method === 'playExport' && Object.hasOwn(input, 'sessionIds')) fields.push('sessionIds');
  if (method === 'playCancel') fields.push('runId');
  if (method === 'playAction') fields.push('actionId', 'payload');
  if (method === 'playAction' && input.runtimeId==='cooperative-rp-runtime' && Object.hasOwn(input,'options')) fields.push('options');
  if (Object.keys(input).some(key => !fields.includes(key))) fail('INVALID_RUNTIME_INPUT', '运行请求包含不支持的字段。');
  for (const key of fields.filter(key => !['intent', 'text', 'payload', 'sessionId', 'closeRequest', 'unmountedRecovery', 'scope', 'sessionIds', 'modelSelection', 'options', 'anchor', 'quote', 'openingMode', 'openingIndex', 'lwRetryTarget'].includes(key))) {
    if (!id(input[key])) fail('INVALID_RUNTIME_INPUT', '运行请求缺少准确身份。');
  }
  if (method === 'playOpen') {
    if (!['new', 'resume'].includes(input.intent) || (input.intent === 'resume' ? !id(input.sessionId) : Object.hasOwn(input, 'sessionId'))) {
      fail('INVALID_RUNTIME_INPUT', '继续必须指定原会话；新开不能携带会话身份。');
    }
    if (Object.hasOwn(input, 'openingMode') || Object.hasOwn(input, 'openingIndex')) {
      if (input.intent !== 'new') fail('INVALID_RUNTIME_INPUT', '继续原会话不能重新选择开场。');
      if (input.openingMode !== undefined && !['single', 'group'].includes(input.openingMode) ||
        input.openingIndex !== undefined && (!Number.isSafeInteger(input.openingIndex) || input.openingIndex < 0))
        fail('INVALID_RUNTIME_INPUT', '开场模式需要single或group，开场索引需要非负整数。');
    }
  } else if (method !== 'playStatus' && !id(input.sessionId)) fail('INVALID_RUNTIME_INPUT', '必须指定原会话。');
  if (method === 'playSubmit' && typeof input.text !== 'string') fail('INVALID_RUNTIME_INPUT', '发送内容必须为字符串。');
  if (method === 'playSubmit' && Object.hasOwn(input, 'gesture') && !['click', 'enter'].includes(input.gesture)) {
    fail('INVALID_RUNTIME_INPUT', '发送手势必须为click或enter。');
  }
  if (method === 'playRead' && Object.hasOwn(input, 'requestId') && !input.requestId.trim()) {
    fail('INVALID_RUNTIME_INPUT', '查询必须指定原请求身份。');
  }
  // 与HTTP一致的JSON边界，拒绝直接调用方传函数、循环或非有限数；不执行action脚本。
  function json(value) {
    if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (Array.isArray(value)) return value.map(json);
    if (object(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value))) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, json(v)]));
    fail('INVALID_RUNTIME_INPUT', '行动参数必须是JSON值。');
  }
  const result = Object.fromEntries(fields.filter(key => Object.hasOwn(input, key)).map(key => [key, input[key]]));
  if (input.lwRetryTarget) result.lwRetryTarget = { ...input.lwRetryTarget };
  if (Object.hasOwn(input, 'quote')) {
    if (!supportsMessageQuote(input.runtimeId)) throw quoteFailure('QUOTE_UNSUPPORTED', '当前运行系统尚未接入引用回复。');
    result.quote = validateMessageQuote(input.quote);
  }
  if (Object.hasOwn(input, 'options')) {
    if (input.runtimeId !== 'cooperative-rp-runtime' || !object(input.options)
      || Object.keys(input.options).join('|') !== 'mode' || !['auto','fast','standard','deep','low','medium','high'].includes(input.options.mode))
      fail('INVALID_RUNTIME_INPUT', '当轮档位必须来自已支持的运行流程。');
    result.options = { mode: input.options.mode };
  }
  if (Object.hasOwn(input, 'modelSelection')) {
    const selected = input.modelSelection;
    if (!object(selected) || Object.keys(selected).sort().join('|') !== 'model|provider' || !id(selected.provider) || !id(selected.model))
      fail('INVALID_RUNTIME_INPUT', '下轮模型必须来自已配置目录。');
    result.modelSelection = { provider: selected.provider, model: selected.model };
  }
  if (['playFork', 'playExport'].includes(method)) result.scope = validatePlayMemoryScope(input.scope, input);
  if (method === 'playFork' && Object.hasOwn(input, 'anchor')) {
    if (!object(input.anchor) || Object.keys(input.anchor).join('|') !== 'messageId' || !id(input.anchor.messageId)) fail('INVALID_RUNTIME_INPUT', '分叉必须指定准确消息。');
    result.anchor = { messageId: input.anchor.messageId };
  }
  if (method === 'playExport' && Object.hasOwn(input, 'sessionIds')) {
    if (!Array.isArray(input.sessionIds) || !input.sessionIds.length || input.sessionIds.some(value => !id(value))) fail('INVALID_RUNTIME_INPUT', '导出必须选择原存档。');
    result.sessionIds = [...input.sessionIds];
  }
  if (method === 'playAction') {
    try { result.payload = json(input.payload); } catch (error) {
      if (error.code === 'INVALID_RUNTIME_INPUT') throw error;
      fail('INVALID_RUNTIME_INPUT', '行动参数必须是无循环JSON值。');
    }
  }
  if(Object.hasOwn(input,'closeRequest'))result.closeRequest=releaseCloseRequest(input.closeRequest,input);
  if(Object.hasOwn(input,'unmountedRecovery')&&(input.unmountedRecovery!==true||!result.closeRequest))fail('INVALID_RUNTIME_INPUT','明确未挂载关闭需要同请求定位。');
  if(method==='playCloseOutcome'&&!result.closeRequest)fail('INVALID_RUNTIME_INPUT','查询需要原关闭请求。');
  return result;
}
export function createUnifiedPlayGateway({ adapters } = {}) {
  if (!Array.isArray(adapters) && !object(adapters)) throw new TypeError('adapters are required');
  const registry = new Map();
  for (const [runtimeId, adapter] of Array.isArray(adapters) ? adapters.map(row => [row?.runtimeId, row]) : Object.entries(adapters)) {
    if ((!SUPPORTED_RUNTIME_IDS.includes(runtimeId) && runtimeId !== 'cooperative-rp-runtime') || adapter?.runtimeId !== runtimeId || registry.has(runtimeId)
      || typeof adapter.getStatus !== 'function') throw new TypeError('Unique approved adapters with getStatus required');
    registry.set(runtimeId, adapter);
  }
  return Object.freeze(Object.fromEntries(PLAY_METHODS.map(method => [method, async supplied => {
    const input = inputFor(method, supplied, registry), adapter = registry.get(input.runtimeId);
    if (!adapter) fail('RUNTIME_UNAVAILABLE', '运行系统尚未接入。', 503);
    const status = await adapter.getStatus();
    if (!status || status.runtimeId !== input.runtimeId) invalid();
    const playMethods = readPlayMethods(status);
    const unifiedPlay = status.unifiedPlay === true && (playMethods === undefined ? operations : PLAY_READING_METHODS)
      .every(name => supportsPlayMethod(status, name, adapter));
    if (method === 'playStatus') return { runtimeId: input.runtimeId, unifiedPlay,
      ...(status.forkOrder === undefined ? {} : { forkOrder: readForkOrder(status) }),
      ...(playMethods === undefined ? {} : { playMethods: playMethods.filter(name => typeof adapter[name] === 'function') }),
      ...(unifiedPlay && status.chatFork !== false && supportsPlayMethod(status, 'playFork', adapter) ? { chatFork: true } : {}),
      ...(unifiedPlay && status.archiveExport !== false && supportsPlayMethod(status, 'playExport', adapter) ? { archiveExport: true } : {}),
      ...(status.nextTurnModelSelection !== undefined ? { nextTurnModelSelection: unifiedPlay && supportsPlayMethod(status, 'playSubmit', adapter) && status.nextTurnModelSelection === true } : {}),
      ...(status.turnModeSelection === true && supportsPlayMethod(status, 'playSubmit', adapter) ? { turnModeSelection: true } : {}),
      ...(unifiedPlay && status.requestOutcomeQuery === true ? { requestOutcomeQuery: true } : {}),
      ...(unifiedPlay&&input.runtimeId==='dsh-tavern'&&status.closeOutcomeQuery===true&&typeof adapter.playCloseOutcome==='function'?{closeOutcomeQuery:true,closeOwner:status.closeOwner}:{}) };
    if (!unifiedPlay) fail('UNIFIED_PLAY_UNSUPPORTED', '此运行系统尚未接入统一游玩。', 501);
    if (!supportsPlayMethod(status, method, adapter)) fail('PLAY_OPERATION_UNSUPPORTED', '此运行系统尚未接入该操作。', 501);
    if (input.options !== undefined && status.turnModeSelection !== true) fail('PLAY_OPERATION_UNSUPPORTED', '当前底座未接入当轮档位。', 501);
    if (['playFork', 'playExport'].includes(method)) {
      if (typeof adapter[method] !== 'function') fail('PLAY_OPERATION_UNSUPPORTED', '此运行系统尚未接入该存档操作。', 501);
      const { runtimeId, ...nativeInput } = input;
      const value = await adapter[method](nativeInput);
      if (method === 'playFork') {
        return { ...validateForkResult(value, input), requiresRestart: value.requiresRestart === true, checkpointIncluded: value.checkpointIncluded === true };
      }
      if (!object(value) || value.format !== 'unified-play-archive@1' || value.work?.runtimeId !== runtimeId || value.work?.workId !== input.workId
        || !Array.isArray(value.sessions) || !value.sessions.length
        || value.sessions.some(row => row.scope?.workId !== input.workId || row.scope?.runtimeId !== runtimeId || row.scope?.workspaceId !== input.scope.workspaceId)) invalid();
      return value;
    }
    if (method === 'playSubmit' && input.modelSelection !== undefined && status.nextTurnModelSelection !== true)
      fail('MODEL_SELECTION_UNAVAILABLE', '当前底座未接入下轮选模；请选择继承主模型。', 501);
    if(method==='playCloseOutcome'||Object.hasOwn(input,'closeRequest')){
      if(input.runtimeId!=='dsh-tavern'||status.closeOutcomeQuery!==true||typeof adapter.playCloseOutcome!=='function')fail('DSHT_CLOSE_UNSUPPORTED','原关闭结果未接入。',501);
      if(!['scopeId','generation','pid'].every(k=>input.closeRequest.owner[k]===status.closeOwner?.[k]))fail('DSHT_CLOSE_OWNER_CHANGED','关闭不属于当前原owner。',409);
      if(method==='playCloseOutcome'){const {runtimeId,...nativeInput}=input;return releaseCloseOutcome(await adapter.playCloseOutcome(nativeInput),input,status.closeOwner);}
    }
    const requestOutcomeQuery = method === 'playRead' && Object.hasOwn(input, 'requestId');
    if (requestOutcomeQuery && status.requestOutcomeQuery !== true) {
      fail('REQUEST_OUTCOME_QUERY_UNSUPPORTED', '此运行系统尚未接入原请求结果查询。', 501);
    }
    const { runtimeId, ...nativeInput } = input;
    if (method === 'playSubmit' && input.quote !== undefined) {
      const source = validatePlaySnapshot(await adapter.playRead({ workId: input.workId, sessionId: input.sessionId }), input);
      if (source.quoteReply !== true) throw quoteFailure('QUOTE_UNSUPPORTED', '当前宿主尚未接入引用回复。');
      nativeInput.quote = validateMessageQuote(input.quote, source.messages);
    }
    const value = await adapter[method](nativeInput);
    if (method === 'playClose') {
      return validateCloseReceipt(value, input);
    }
    return validatePlaySnapshot(value, input, { requestOutcomeQuery: requestOutcomeQuery ||
      (method === 'playSubmit' && value?.requestOutcome !== undefined) });
  }])));
}

export { releaseCloseRequest, releaseCloseOutcome };
