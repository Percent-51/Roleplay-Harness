import { validateMessageQuote } from './message-quote.mjs';
import { normalizeModelHabits } from '../agent-tavern-runtime/model-habits.mjs';
import { createSessionStore, hasBranchActionSubmission, rebuildPublishedProvisional, SAVE_FORMAT } from '../agent-tavern-runtime/store.mjs';
import { normalizePack, packForSession } from '../agent-tavern-runtime/pack.mjs';
import { identifier } from '../agent-tavern-runtime/protocol.mjs';
import { rebuildAgentProvisional, settingEnabled } from '../publication-guard/setting.mjs';
import { memoryV2ScopeKey, memoryV2SourceKey } from '../memory-service/v2/scope.mjs';
import { isDeepStrictEqual } from 'node:util';
import { validateWork } from '../cooperative-rp-runtime/work.mjs';
import { packageBinding } from '../cooperative-rp-runtime/engine/committed-snapshot.mjs';
import { validateStChat, stWorkIdentityFields, stTransferRequests } from './portable-st-native.mjs';
import { importedOverlayDefaults } from './external-chat-migration/swipe-overlay.mjs';
import { inspectAuthorSyntax } from './portable-author-syntax.mjs';
import { markStPatchSyntax, markAtPatchSyntax, patchSyntax } from './portable-st-patch.mjs';
import { cardTemplateSources } from './clean-room-card-mapper.mjs';
import { parsePanelSlash } from './st-compat/panel-slash-commands.mjs';

export const PORTABLE_GAME_SESSION_FORMAT = 'portable-game-session/v1';
const dimensions = ['workspaceId', 'runtimeId', 'workId', 'sessionId', 'branchId'];
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const exact = (value, fields) => object(value) && Object.keys(value).length === fields.length && fields.every(key => Object.hasOwn(value, key));
const fail = message => Object.assign(new Error(message), { code: 'BACKUP_STRUCTURE' });
const field = (fields, path) => fields.add(JSON.stringify(path));

function agentPack(card) {
  if (card?.format === 'agent-tavern-pack/v1') return normalizePack(card);
  if (card?.packFormat === 'agent-tavern-card/v1') {
    // Match the native carrier header here: importing its initialized header
    // would create pack -> CHARX -> backup -> carrier -> pack initialization cycles.
    if (!exact(card, ['rphRuntime', 'displayName', 'schemaVersion', 'packFormat', 'pack']) ||
      card.rphRuntime !== 'agent-tavern' || card.displayName !== 'Agent-Tavern（Agent 酒馆）' || card.schemaVersion !== 'agent-tavern-pack/v1')
      throw fail('Agent 保存需要完整原作品卡绑定');
    return normalizePack(card.pack);
  }
  throw fail('Agent 保存需要原作品包绑定');
}
function agentSave(save, pack) {
  // Reuse the original reader and its errors without creating a filesystem writer.
  const reader = createSessionStore({ directory: '.', pack, fs: {
    mkdirSync() {}, readFileSync() { return JSON.stringify(save); },
  } });
  reader.read(save.sessionId);
  if (save.parent !== undefined) {
    if (!exact(save.parent, ['sessionId', 'branchId', 'turnId'])) throw fail('Agent 分叉来源必须是原三字段');
    identifier(save.parent.sessionId); identifier(save.parent.branchId);
    if (save.parent.turnId !== null) identifier(save.parent.turnId);
  }
  if (save.parentSessionId !== undefined && save.parentSessionId !== save.parent?.sessionId)
    throw fail('Agent 分叉父会话与来源不一致');
}
function scopeMatchesSave(scope, save) {
  memoryV2ScopeKey(scope);
  if (scope.runtimeId !== 'agent-tavern' || scope.workId !== save.packId ||
    ['workspaceId', 'sessionId', 'branchId'].some(key => scope[key] !== save[key]))
    throw fail('游戏保存与五维作用域不一致');
}
const text = value => typeof value === 'string' && value.trim().length > 0;
const revision = value => Number.isSafeInteger(value) && value >= 0 || typeof value === 'string' && /^(?:0|[1-9][0-9]*)$/.test(value) && Number.isSafeInteger(Number(value));
const turnTokenCounts = ['inputTokens', 'outputTokens', 'totalTokens', 'reasoningTokens', 'cacheReadTokens', 'cacheWriteTokens'];

function checkStagePayload(payload) {
  if (!object(payload) || !text(payload.messageId) || !['settlement', 'options'].includes(payload.stage) ||
      Object.keys(payload).some(key => !['messageId', 'stage', 'guidance', 'expectedRevision'].includes(key)) ||
      Object.hasOwn(payload, 'guidance') && typeof payload.guidance !== 'string' ||
      Object.hasOwn(payload, 'expectedRevision') && (typeof payload.expectedRevision !== 'string' || !revision(payload.expectedRevision)))
    throw fail('补算或建议的原请求与保存的阶段不一致');
}
const retiredTurnId = value => text(value) && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(value);

function indexRetiredSubmissions(save, turn, turns) {
  if (turn.retiredSubmissions === undefined) return;
  if (!Array.isArray(turn.retiredSubmissions) || !turn.retiredSubmissions.length ||
      turn.actionSubmission?.actionId !== 'message:confirm')
    throw fail('退役答楼必须由本支实际确认重生成的替换楼保留');
  for (const proof of turn.retiredSubmissions) {
    if (!exact(proof, ['requestId', 'turnId', 'inheritedTurnId', 'replacementTurnId']))
      throw fail('退役答楼凭据结构无效');
    const { requestId, turnId, inheritedTurnId, replacementTurnId } = proof;
    if (!text(requestId) || !retiredTurnId(turnId) || replacementTurnId !== turn.id ||
        !text(inheritedTurnId) || turns.byRequest.get(requestId)?.id !== inheritedTurnId ||
        save.hostRequests[requestId]?.turnId !== turnId || turns.retired.has(requestId) || turns.retiredIds.has(turnId))
      throw fail('退役答楼凭据与本支原号、继承答楼或替换楼不一致');
    turns.retired.set(requestId, proof);
    turns.retiredIds.add(turnId);
  }
}

function checkReceipt(record, requestId, save, turns, actorIds) {
  const { binding, state, outcome, error, turnId, actorReceipt } = record;
  const send = binding.method === 'send';
  const generates = send || binding.method === 'action' && ['message:confirm', 'original-ui:command'].includes(binding.actionId);
  const keys = ['binding', 'state'];
  if (state === 'accepted') {
    if (binding.method === 'action' && binding.actionId === 'message:retry-stage') {
      // A stage has its own review state. It never owns the original send or turn.
      checkStagePayload(binding.payload);
      if (save.pendingSubmission === requestId) throw fail('阶段核对不能代替未决正文发送');
      if (record.reviewed === true) keys.push('reviewed');
    }
    if (send && record.trackSubmission === true) {
      keys.push('trackSubmission');
      if (record.priorTurnId !== undefined) {
        const prior = turns.byId.get(record.priorTurnId);
        if (record.reviewed || !text(record.priorTurnId) || prior?.submitRequestId !== requestId || record.priorTurnId === turnId)
          throw fail('受理前的同号楼与发送请求不一致');
        keys.push('priorTurnId');
      }
      const { acceptedTurnCount: count, acceptedRevision: start } = record;
      if (count !== undefined || start !== undefined) {
        if (!save.parent || record.reviewed || record.priorTurnId !== undefined ||
            !Number.isSafeInteger(count) || count < 0 || !Number.isSafeInteger(save.forkTurn) || count >= save.forkTurn ||
            !Number.isSafeInteger(start) || start < 0 || start > save.revision ||
            save.turns.length < count || save.turns.length > count + 1 ||
            save.turns[count - 1]?.submitRequestId === requestId ||
            save.turns.some((turn, i) => i < count && turn.revision > start))
          throw fail('分支发送的受理位置与原答楼不一致');
        const appended = save.turns[count];
        if (appended && (appended.submitRequestId !== requestId || appended.revision <= start))
          throw fail('分支发送后新增的答楼与受理请求不一致');
        keys.push('acceptedTurnCount', 'acceptedRevision');
      }
      if (record.reviewed === true && save.pendingSubmission !== requestId) keys.push('reviewed');
      else if (save.pendingSubmission !== requestId) throw fail('未决发送与请求编号不一致');
    }
  } else if (state === 'terminal' && ['completed', 'failed', 'cancelled'].includes(outcome)) {
    keys.push('outcome');
    if (outcome === 'completed') {
      if (binding.method === 'fork') keys.push('result');
      if (generates && actorReceipt !== undefined) {
        const actors = actorReceipt?.actors;
        if (!turnId || !exact(actorReceipt, ['turnId', 'actors']) || actorReceipt.turnId !== turnId ||
            !exact(actors, ['executed', 'count', 'targets']) || actors.executed !== true ||
            !Number.isSafeInteger(actors.count) || actors.count < 1 || !Array.isArray(actors.targets) ||
            actors.targets.length !== 1 || !actorIds.has(actors.targets[0])) throw fail('演员回执与本楼或作品不一致');
        keys.push('actorReceipt');
      }
    } else {
      keys.push('error');
      const errorKeys = ['code', 'message', 'retryable'];
      if (send && typeof error?.modelInvoked === 'boolean' && ['saved', 'not-committed', 'unknown'].includes(error.saveState) &&
          (!turnId || error.saveState === 'saved')) errorKeys.push('modelInvoked', 'saveState');
      if (!exact(error, errorKeys) || !text(error.code) || typeof error.message !== 'string' || error.retryable !== false)
        throw fail('原失败请求回执结构无效');
    }
  } else throw fail('原请求状态无效');
  if (turnId !== undefined && generates && (state === 'terminal' || keys.includes('reviewed'))) {
    // Regeneration can retire the old suffix. Surviving floors must match their original request.
    const live = turns.byId.get(turnId), submitted = turns.byRequest.get(requestId);
    const retired = turns.retired.get(requestId);
    if (retired) {
      if (live || retired.turnId !== turnId || retired.inheritedTurnId !== submitted?.id)
        throw fail('退役答楼不能改指本支仍在的答楼');
    } else if (live || submitted) {
      if (!text(turnId) || !live || live !== submitted) throw fail('宿主回执楼层与发送请求不一致');
    } else if (!turns.regenerated || !retiredTurnId(turnId) || turns.retiredIds.has(turnId)) {
      throw fail('原请求回执缺少对应楼层');
    }
    keys.push('turnId');
  }
  if (!exact(record, keys)) throw fail('原请求接纳或终态回执结构无效');
}
function hostIdentityFields(save, base, pack, selected = new Map()) {
  const fields = new Set();
  if (save.closeReceipt !== undefined) {
    const receipt = save.closeReceipt;
    if (!exact(receipt, ['requestedRevision', 'confirmedRevision']) || typeof receipt.requestedRevision !== 'string' ||
      !revision(receipt.requestedRevision) || !Number.isSafeInteger(receipt.confirmedRevision) || receipt.confirmedRevision < 0 ||
      Number(receipt.requestedRevision) > receipt.confirmedRevision || receipt.confirmedRevision > save.revision)
      throw fail('原关闭回执与保存修订不一致');
    for (const key of ['requestedRevision', 'confirmedRevision']) field(fields, [...base, 'closeReceipt', key]);
  }
  if (save.pendingInput) field(fields, [...base, 'pendingInput', 'turnId']);
  // A turn's native counters are not credentials. Do not exempt a key by name
  // elsewhere, or infer a value for missing provider usage.
  for (const [index, turn] of save.turns.entries()) {
    if (turn.actionSubmission !== undefined && !hasBranchActionSubmission(save, turn))
      throw fail('本支动作凭据与实际答楼、原请求或分支不一致');
    const record = save.hostRequests?.[turn.submitRequestId];
    if (turn.submitRequestId && record?.state === 'terminal' && record.outcome === 'completed' && record.turnId === turn.id &&
        record.binding?.method === 'send' && record.binding.text === turn.input && /^\s*\//.test(turn.input)) {
      field(fields, [...base, 'turns', String(index), 'input', '@sentText']);
      field(fields, [...base, 'hostRequests', turn.submitRequestId, 'binding', 'text', '@sentText']);
    }
    if (!object(turn.usage)) continue;
    for (const key of turnTokenCounts) {
      const count = turn.usage[key];
      if (count === null || Number.isSafeInteger(count) && count >= 0)
        field(fields, [...base, 'turns', String(index), 'usage', key]);
    }
  }
  if (save.hostRequests === undefined) {
    if (save.turns.some(turn => turn.retiredSubmissions !== undefined)) throw fail('退役答楼缺少原宿主请求账');
    return fields;
  }
  if (!object(save.hostRequests)) throw fail('原宿主请求账必须是请求ID对象');
  const actorIds = new Set(pack.characters.map(actor => actor.id));
  const turns = { byId: new Map(), byRequest: new Map(), retired: new Map(), retiredIds: new Set(), regenerated: false };
  for (const turn of save.turns) {
    indexRetiredSubmissions(save, turn, turns);
    turns.byId.set(turn.id, turn);
    if (turn.submitRequestId) turns.byRequest.set(turn.submitRequestId, turn);
    if (turn.revisions?.some(row => row.operation === 'regenerate')) turns.regenerated = true;
  }
  for (const [requestId, record] of Object.entries(save.hostRequests)) {
    const binding = record?.binding, at = [...base, 'hostRequests', requestId];
    if (!text(requestId) || !object(record) || !object(binding) || !['send', 'action', 'fork'].includes(binding.method) ||
      binding.workId !== save.packId || binding.sessionId !== save.sessionId)
      throw fail('原宿主请求绑定与所属保存不一致');
    const options = ['modelSelection', 'branchId', 'temperature', 'settlementModelSelection', 'antiModelHabits'];
    const extra = binding.method === 'send' ? ['text', 'gesture', 'quote', 'attachments', ...options] :
      binding.method === 'action' ? ['actionId', 'payload', ...options] : ['scope', 'revision', 'anchor', 'branchId'];
    if (Object.keys(binding).some(key => !['method', 'workId', 'sessionId', ...extra].includes(key)))
      throw fail('原宿主请求绑定包含未登记输入');
    if (binding.branchId !== undefined) {
      if (binding.branchId !== save.branchId) throw fail('原请求分支不一致');
      field(fields, [...at, 'binding', 'branchId']);
    }
    for (const selection of [binding.modelSelection, binding.settlementModelSelection]) {
      if (selection !== undefined && (!exact(selection, ['provider', 'model']) || !text(selection.provider) || !text(selection.model)))
        throw fail('原请求模型选择结构无效');
    }
    if (binding.temperature !== undefined && !(Number.isFinite(binding.temperature) && binding.temperature >= 0 && binding.temperature <= 5))
      throw fail('原请求采样参数无效');
    try {
      if (binding.antiModelHabits !== undefined) normalizeModelHabits(binding.antiModelHabits);
      if (binding.quote !== undefined) validateMessageQuote(binding.quote);
    } catch { throw fail('原请求引用或写作选项无效'); }
    if (binding.attachments !== undefined && (!Array.isArray(binding.attachments) || !binding.attachments.length ||
        binding.attachments.some(item => !exact(item, ['mimeType', 'byteLength', 'contentDigest']) ||
          !['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(item.mimeType) ||
          !Number.isSafeInteger(item.byteLength) || item.byteLength < 1 || typeof item.contentDigest !== 'string' ||
          !/^[0-9a-f]{64}$/.test(item.contentDigest)))) throw fail('原附件摘要无效');
    checkReceipt(record, requestId, save, turns, actorIds);
    const completed = record.state === 'terminal' && record.outcome === 'completed';
    if (binding.method === 'send') {
      if (typeof binding.text !== 'string' || binding.gesture !== undefined && !['click', 'enter'].includes(binding.gesture))
        throw fail('原发送请求结构无效');
    } else if (binding.method === 'action') {
      if (!text(binding.actionId) || !Object.hasOwn(binding, 'payload')) throw fail('原动作请求结构无效');
      if (completed) {
        if (binding.actionId === 'message:retry-stage') {
          checkStagePayload(binding.payload);
        } else if (binding.actionId === 'original-ui:command') {
          if (!exact(binding.payload, ['templateId', 'command', 'expectedRevision']) || !text(binding.payload.templateId) ||
            typeof binding.payload.command !== 'string' || !Number.isSafeInteger(binding.payload.expectedRevision) || binding.payload.expectedRevision < 0)
            throw fail('原面板命令与宿主输入合同不一致');
        } else if (binding.actionId === 'original-ui:adopt-opening') {
          if (!exact(binding.payload, ['proposalId', 'expectedRevision']) || !text(binding.payload.proposalId) ||
              !Number.isSafeInteger(binding.payload.expectedRevision) || binding.payload.expectedRevision < 0)
            throw fail('原面板建档确认与宿主输入合同不一致');
        } else {
          const payloads = { 'message:edit': ['messageId'], 'message:save-edit': ['editId', 'text'],
            'message:cancel-edit': ['editId'], 'message:regenerate': ['messageId'], 'message:retry': ['messageId'],
            'message:confirm': ['confirmationId'], 'message:cancel': ['confirmationId'] };
          const keys = payloads[binding.actionId];
          if (!keys || !exact(binding.payload, keys) || keys.some(key => !text(binding.payload[key])))
            throw fail('原已完成动作与宿主输入合同不一致');
        }
      }
    } else {
      scopeMatchesSave(binding.scope, save);
      if (!revision(binding.revision) || binding.anchor !== undefined &&
        (!exact(binding.anchor, ['messageId']) || !text(binding.anchor.messageId))) throw fail('原分叉请求结构无效');
      for (const key of dimensions) field(fields, [...at, 'binding', 'scope', key]);
      if (completed) {
        const result = record.result;
        if (!exact(result, ['runtimeId', 'workId', 'sourceSessionId', 'sessionId', 'branchId', 'requiresRestart', 'checkpointIncluded']) ||
          result.runtimeId !== 'agent-tavern' || result.workId !== save.packId || result.sourceSessionId !== save.sessionId ||
          result.sessionId === save.sessionId || result.branchId === save.branchId || result.requiresRestart !== false || result.checkpointIncluded !== true)
          throw fail('原分叉结果与请求源身份不一致');
        identifier(result.sessionId); identifier(result.branchId);
        const target = selected.get(result.sessionId);
        if (target && (target.branchId !== result.branchId || target.workspaceId !== save.workspaceId || target.packId !== save.packId ||
          target.parent?.sessionId !== save.sessionId || target.parent.branchId !== save.branchId ||
          binding.anchor && target.branchAnchor?.messageId !== binding.anchor.messageId)) throw fail('分叉回执与选定目标保存不一致');
        for (const key of ['runtimeId', 'workId', 'sourceSessionId', 'sessionId', 'branchId']) field(fields, [...at, 'result', key]);
      }
    }
    for (const key of ['workId', 'sessionId']) field(fields, [...at, 'binding', key]);
  }
  return fields;
}

/** Exact native save envelope; format labels alone never confer trust. */
export function createPortableGameSession({ scope, nativeSave, pack, workPrograms } = {}) {
  if (scope?.runtimeId === 'sillytavern') {
    validateStChat(nativeSave, scope);
    return structuredClone({ format: PORTABLE_GAME_SESSION_FORMAT, scope, nativeSave });
  }
  if (scope?.runtimeId === 'cooperative-rp-runtime') {
    livingIdentityFields(nativeSave, [], workPrograms);
    if (!sameJson(scope, nativeSave.scope)) throw fail('Living typed作用域与原保存不一致');
    return structuredClone({ format: PORTABLE_GAME_SESSION_FORMAT, scope, nativeSave });
  }
  if (nativeSave?.format !== SAVE_FORMAT) throw fail('尚未接纳此原生游戏保存结构');
  const normalized = normalizePack(pack);
  agentSave(nativeSave, normalized);
  scopeMatchesSave(scope, nativeSave);
  hostIdentityFields(nativeSave, [], normalized);
  return structuredClone({ format: PORTABLE_GAME_SESSION_FORMAT, scope, nativeSave });
}

export function memoryIdentityFields(snapshot, prefix = []) {
  const fields = new Set();
  for (const table of ['memory_archive_entries', 'memory_archive_edits']) {
    for (const [index, row] of (snapshot?.tables?.[table] ?? []).entries()) {
      let values;
      try { values = JSON.parse(row.scope); } catch { continue; }
      if (!Array.isArray(values) || values.length !== 5 || values.some(value => typeof value !== 'string' || !value.trim())) continue;
      const scope = Object.fromEntries(dimensions.map((key, n) => [key, values[n]]));
      const base = [...prefix, 'tables', table, String(index)];
      field(fields, [...base, 'scope']); field(fields, [...base, 'id']);
      const payload = row.payload;
      if (table === 'memory_archive_entries' && payload?.id === row.id &&
        ['entity_registry', 'relationship_impression', 'story_diary', 'player_note'].includes(payload.kind) &&
        text(payload.sourceId) && text(payload.text) && text(payload.originalText) && Array.isArray(payload.knownBy) &&
        payload.knownBy.every(text) && Number.isSafeInteger(payload.revision) && payload.revision >= 0 &&
        ['source', 'player'].includes(payload.origin) && ['normal', 'suppressed'].includes(payload.status)) {
        for (const key of ['id', 'sourceId', 'sourceMessageId', 'entityId', 'actorId', 'roomId'])
          if (payload[key] !== undefined) field(fields, [...base, 'payload', key]);
      }
      const ref = row.payload?.ref;
      if (exact(ref, [...dimensions, 'sourceId', 'revision'])) {
        memoryV2SourceKey(ref);
        if (dimensions.some(key => ref[key] !== scope[key])) throw fail('记忆来源与行作用域不一致');
        for (const key of [...dimensions, 'sourceId', 'revision']) field(fields, [...base, 'payload', 'ref', key]);
      }
    }
  }
  return fields;
}

// Only fields consumed as a display rule can carry inline author code. This
// does not grant trust to arbitrary HTML in notes, metadata or session text.
function markStDisplayRules(card, fields, path) {
  const data = card?.data;
  if (!object(data) || !text(data.name)) return;
  for (const [container, base] of [[data, [...path, 'data']], [data.extensions, [...path, 'data', 'extensions']]]) {
    const rules = container?.regex_scripts;
    if (!Array.isArray(rules)) continue;
    for (const [index, rule] of rules.entries()) {
      if (!text(rule?.findRegex) || typeof rule.replaceString !== 'string') continue;
      field(fields, [...base, 'regex_scripts', String(index), 'replaceString', '@authorHtml']);
    }
  }
}

function markRetainedTemplates(draft, original, fields, path) {
  if (!object(original) || !Array.isArray(draft.agentAdaptationItems)) return;
  const copies = new Map();
  for (const [index, item] of draft.agentAdaptationItems.entries()) {
    if (item?.kind !== 'ui-script' || item.original?.encoding !== 'base64-json') continue;
    const bytes = item.original.data;
    if (!copies.has(bytes)) copies.set(bytes, []);
    copies.get(bytes).push([...path, 'agentAdaptationItems', String(index), 'original', 'data']);
  }
  if (!copies.size) return;
  for (const { template, path: address } of cardTemplateSources(original)) {
    if (!object(template)) continue;
    const matches = copies.get(Buffer.from(JSON.stringify(template)).toString('base64'));
    if (!matches) continue;
    const key = ['htmlTemplate', 'html', 'content'].find(name => Object.hasOwn(template, name));
    if (key === undefined || typeof template[key] !== 'string') continue;
    field(fields, [...path, 'unmappedOriginal', 'data', 'card', ...address, key, '@authorHtml']);
    for (const at of matches) field(fields, [...at, key, '@authorHtml']);
    matches.length = 0; // Identical originals still qualify, but their copies are already marked.
  }
}

function markImportScripts(draft, fields) {
  const path = ['preferences', 'importDraft'];
  markStDisplayRules(draft.originalCard, fields, [...path, 'originalCard']);
  const original = draft.unmappedOriginal;
  if (original?.encoding !== 'base64-json' || typeof original.data !== 'string') return;
  let decoded;
  try { decoded = JSON.parse(Buffer.from(original.data, 'base64').toString('utf8')); }
  catch { return; } // Unrecognized carriers keep the ordinary text policy.
  const at = [...path, 'unmappedOriginal', 'data'];
  markStDisplayRules(decoded?.card, fields, [...at, 'card']);
  markRetainedTemplates(draft, decoded?.card, fields, path);
  if (Array.isArray(decoded?.extraPngPayloads)) {
    for (const [n, card] of decoded.extraPngPayloads.entries())
      markStDisplayRules(card, fields, [...at, 'extraPngPayloads', String(n)]);
  }
}

function markAuthorScripts(card, fields, path = ['card']) {
  const carrier = card.packFormat === 'agent-tavern-card/v1';
  const base = carrier ? [...path, 'pack'] : path;
  const pack = carrier ? card.pack : card;
  for (const [index] of (pack.ui?.author_templates ?? []).entries()) {
    const row = [...base, 'ui', 'author_templates', String(index)];
    field(fields, [...row, 'html', '@authorHtml']);
    field(fields, [...row, 'script', '@authorScript']);
  }
  for (const [index, rule] of (pack.displayRules ?? []).entries()) {
    if (!text(rule?.findRegex) || typeof rule.replaceString !== 'string') continue;
    const row = [...base, 'displayRules', String(index)];
    field(fields, [...row, 'replaceString', '@authorHtml']);
    if (rule.replacement === rule.replaceString) field(fields, [...row, 'replacement', '@authorHtml']);
  }
  for (const [index, item] of (pack.adaptation ?? []).entries()) {
    if (!['ui-script', 'ui-binding', 'custom-ui-script', 'custom-ui-unsafe'].includes(item.kind) || item.original?.encoding !== 'base64-json') continue;
    const row = [...base, 'adaptation', String(index), 'original', 'data'];
    for (const key of ['htmlTemplate', 'html', 'template', 'content']) field(fields, [...row, key, '@authorHtml']);
    for (const key of ['jsTemplate', 'script', 'javascript']) field(fields, [...row, key, '@authorScript']);
  }
}

export function authorScriptSyntax(value, location, fields, sensitiveKey) {
  if (!fields.size || !value) return;
  if (fields.has(JSON.stringify([...location, '@sentText'])) && /^\s*\/(?:comment|sys|send)\s+/i.test(value)) {
    // A literal command in player input is not a path. This exception is for
    // the prefix alone, never its arguments or an arbitrary stored message.
    try {
      const { commands } = parsePanelSlash(value);
      if (commands.length === 1) return { slashes: new Set([value.indexOf('/')]), keys: new Set(), parsed: [] };
    } catch { return; } // Unknown syntax gets no exception.
    return;
  }
  const html = fields.has(JSON.stringify([...location, '@authorHtml']));
  if (!html && !fields.has(JSON.stringify([...location, '@authorScript']))) return patchSyntax(value, location, fields, sensitiveKey);
  return inspectAuthorSyntax(value, html, sensitiveKey);
}

// Only new, multi-branch imports have a host-issued tree. A leaf may have
// been deleted, but a present child must still have its own direct parent.
function stBranchIndex(work) {
  const sessions = new Map(), members = new Map(), roots = new Map();
  for (const session of work.sessions) {
    if (session?.scope?.runtimeId !== 'sillytavern') continue;
    const { scope, nativeSave: save } = session;
    const chat = save?.records?.[0]?.chat_metadata, entry = chat?.rph_st_import;
    if (scope.workId === work.id) {
      if (sessions.has(save?.sessionId)) throw fail('ST 分支会话号重复');
      sessions.set(save?.sessionId, session);
    }
    if (entry === undefined) continue;
    if (session.format !== PORTABLE_GAME_SESSION_FORMAT || scope.workId !== work.id || !object(chat.rph_st_shell) ||
        !exact(entry, ['group', 'target', 'parent', 'children']) || entry.target !== save.sessionId ||
        !text(entry.group) || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(entry.group) ||
        !Array.isArray(entry.children) || new Set(entry.children).size !== entry.children.length)
      throw fail('ST 迁入分支记录无效');
    try {
      identifier(entry.target);
      if (entry.parent !== null) identifier(entry.parent);
      for (const child of entry.children) identifier(child);
    } catch { throw fail('ST 迁入分支档号无效'); }
    if (entry.parent === null) {
      if (roots.has(entry.group)) throw fail('ST 同批迁入有多个根档');
      roots.set(entry.group, entry);
    }
    members.set(entry.target, entry);
  }
  // Walk down only confirmed edges. A second root, disconnected cycle or
  // child pointing at a different source cannot complete this traversal.
  const pending = [...roots.values()], seen = new Set();
  while (pending.length) {
    const row = pending.pop();
    if (seen.has(row.target)) throw fail('ST 迁入分支关系重复');
    seen.add(row.target);
    for (const id of row.children) {
      if (!sessions.has(id)) continue;
      const child = members.get(id);
      if (child?.parent !== row.target || child.group !== row.group ||
          sessions.get(id).scope.workspaceId !== sessions.get(row.target).scope.workspaceId)
        throw fail('ST 迁入分支与同批父档不一致');
      pending.push(child);
    }
  }
  if (seen.size !== members.size) throw fail('ST 迁入分支缺少同批父档或存在循环');
  return { sessions, cuts: new Map() };
}

// Only the shell's verified branch header may mirror a parent ID. Treating it
// as a credential would also scrub the same ID out of the fork receipt.
function stBranchIdentity(header, metadata, sessionId) {
  const summary = header.rph_branch;
  const { rph_st_import: imported, main_chat } = header.chat_metadata;
  const parent = imported ? imported.parent ?? undefined : metadata.forkOrigin?.sourceSessionId;
  if (imported && (metadata.forkOrigin !== undefined || metadata.parentSessionId !== parent ||
      summary?.forkTurn !== null || main_chat !== undefined && main_chat !== parent))
    throw fail('ST 迁入分支与本档来源不一致');
  if (summary !== undefined) {
    if (!exact(summary, ['revision', 'turnCount', 'parentSessionId', 'forkTurn', 'forkSwipeId']) ||
        summary.revision !== metadata.revision || !Number.isSafeInteger(summary.turnCount) || summary.turnCount < 0 ||
        ![summary.forkTurn, summary.forkSwipeId].every(n => n === null || Number.isSafeInteger(n) && n >= 0) ||
        summary.parentSessionId !== (parent ?? null) || summary.forkSwipeId !== (metadata.forkOrigin?.swipeId ?? null))
      throw fail('ST 分支摘要与原始分叉来源不一致');
  }
  if (metadata.parentSessionId !== undefined && metadata.parentSessionId !== parent ||
      parent !== undefined && (!text(parent) || parent === sessionId)) throw fail('ST 分叉父会话无效');
}

// Only a shell-issued marker can describe how to restore a selected swipe.
// Its inputs must survive cleaning unchanged, not bypass the content scan.
function stSwipeDependencies(session, workId) {
  const { records, sessionId } = session.nativeSave, chat = records[0].chat_metadata;
  const proof = chat.rph_st_swipe;
  if (proof === undefined) return [];
  const invalid = () => fail('ST 迁入候选与本档来源不一致');
  const at = (row, index) => index > 0 && row.extra?.world_runtime_message_id === proof?.messageId;
  const floor = records.findIndex(at);
  if (!text(proof?.messageId) || floor < 1 || floor !== records.findLastIndex(at)) throw invalid();
  const paths = [['0', 'chat_metadata', 'rph_st_swipe']];
  if (proof.invalid === true && proof.version === 1 && exact(proof, ['version', 'invalid', 'messageId'])) return paths;
  const { source, base, count, missing, selected, overlay } = proof, { extra } = records[floor];
  if (!Array.isArray(missing)) throw invalid();
  const independent = missing.length === 0;
  const keys = ['version', 'work', 'target', 'messageId', 'floor', 'count', 'missing', 'selected', 'revision', 'source'];
  if (!independent) keys.push('base');
  if (overlay !== undefined) keys.push('overlay');
  if (!exact(proof, keys) ||
      proof.version !== 1 || proof.work !== workId || proof.work !== session.scope.workId || proof.target !== sessionId ||
      proof.revision !== chat.rph_st_shell.revision || proof.floor !== floor || floor !== records.length - 1 ||
      !Array.isArray(extra.swipes) || count !== extra.swipes.length || count < 2 || selected !== extra.swipe_id ||
      !Number.isSafeInteger(selected) || selected < 0 || selected >= count || extra.swipes[selected] !== records[floor].mes ||
      missing.some((n, i) =>
        !Number.isSafeInteger(n) || n < 0 || n >= count || i > 0 && n <= missing[i - 1])) throw invalid();
  const binding = chat.rph_st_card_sync;
  if (binding === undefined) {
    if (!exact(source, ['origin']) || !text(source.origin)) throw invalid();
  } else if (!exact(source, ['version']) || !text(source.version) || source.version !== binding?.version ||
      binding.bookSource !== 'definition-' + source.version) throw invalid();
  if (!independent && base?.kind !== 'shared') {
    const lastState = records.findLastIndex((row, i) => i > 0 && i < floor && row.extra?.data?.stat_data != null);
    if (lastState !== (base?.kind === 'message' ? base.floor : -1)) throw invalid();
  }
  if (independent) {
    if (!Array.isArray(extra.variables)) throw invalid();
  } else if (base?.kind === 'message') {
    const previous = records[base.floor]?.extra;
    if (!exact(base, ['kind', 'floor']) || !Number.isSafeInteger(base.floor) || base.floor < 1 || base.floor >= floor ||
        !object(previous?.stat_data) || !sameJson(previous.stat_data, previous.data?.stat_data)) throw invalid();
    paths.push([String(base.floor), 'extra', 'stat_data'], [String(base.floor), 'extra', 'data', 'stat_data']);
  } else if (!exact(base, ['kind', 'state']) || !['shared', 'chat-metadata', 'target-initial'].includes(base.kind) ||
      !object(base.state)) throw invalid();
  if (overlay !== undefined) {
    // Cleaned JSON may have null prototypes. Check the same slot sources as
    // a cold switch, without copying the candidate text or the whole history.
    const { variables, swipe_info, swipes, swipe_id } = extra;
    const saved = structuredClone({ variables, swipe_info, overlay });
    importedOverlayDefaults({ swipes, swipe_id, variables: saved.variables, swipe_info: saved.swipe_info }, saved.overlay, invalid);
  }
  if (independent || overlay !== undefined) {
    const { variables, swipe_info } = extra;
    const active = variables[selected], fallback = base?.kind === 'message' ? records[base.floor].extra.stat_data : base?.state;
    if (!object(active) || !sameJson(active, extra.data) || !sameJson(active.stat_data ?? undefined, extra.stat_data) ||
        !sameJson(active.stat_data ?? fallback, chat.rph_st_shell.state)) throw invalid();
    if (base?.kind === 'shared') {
      const absent = new Set(missing);
      for (let i = 0; i < count; i++) {
        const value = variables[i]?.stat_data, slot = swipe_info[i];
        const original = Object.hasOwn(slot.variables ?? {}, 'stat_data') ? slot.variables.stat_data : slot.extra?.stat_data;
        if (absent.has(i) ? !sameJson(value, i === selected ? fallback : original) : !object(value)) throw invalid();
      }
    }
  }
  if (base?.kind !== 'shared') {
    const absent = new Set(missing);
    for (let i = 0; i < count; i++) {
      const value = extra.variables?.[i]?.stat_data;
      if (absent.has(i) ? value != null : !object(value)) throw invalid();
    }
  }
  paths.push(['0', 'chat_metadata', 'rph_st_shell', 'state']);
  for (const key of ['data', 'stat_data', 'variables', 'swipe_info']) paths.push([String(floor), 'extra', key]);
  return paths;
}

// Single-session transfers have already checked the scope and both records
// surfaces. Only a complete imported root can stand alone under a new ID.
export function isIndependentStImportRoot(session) {
  const { records, sessionId } = session.nativeSave;
  const chat = records[0].chat_metadata, entry = chat.rph_st_import;
  if (entry?.parent !== null || !entry.children?.length) return false;
  try {
    stBranchIndex({ id: session.scope.workId, sessions: [session] });
    stBranchIdentity(records[0], chat.rph_st_shell, sessionId);
    stProvisionalSlots(session);
  } catch (error) {
    if (error.code === 'BACKUP_STRUCTURE') return false;
    throw error;
  }
  return records.every(row => {
    const point = row.extra?.settlementCheckpoint;
    return point?.parentSessionId === undefined && point?.forkOrigin === undefined;
  });
}

// A local child can keep an imported checkpoint only within its saved cut.
// Index each such child once; the live parent may have been edited since.
function stRowPositions(records) {
  const ids = new Map();
  for (let i = 1; i < records.length; i++) {
    const id = records[i].extra?.world_runtime_message_id;
    if (!text(id) || ids.has(id)) throw fail('ST 继承楼的原号缺失或重复');
    ids.set(id, i);
  }
  return ids;
}

function inheritedRows(child, sessions, cuts) {
  if (cuts.has(child)) return cuts.get(child);
  const { records } = child.nativeSave;
  const origin = records[0].chat_metadata.rph_st_shell.forkOrigin;
  if (!revision(origin.revision)) throw fail('ST 继承楼缺少原分叉版本');
  const ids = stRowPositions(records), cut = ids.get(origin.messageId);
  if (cut) {
    for (const [id, position] of ids) if (position > cut) ids.delete(id);
  } else {
    // Tail deletion can remove the anchor from the child. Only the actual
    // parent at the cut revision can still attest to the earlier rows.
    const source = sessions.get(origin.sourceSessionId)?.nativeSave?.records;
    if (source?.[0]?.chat_metadata?.rph_st_shell?.revision !== Number(origin.revision))
      throw fail('ST 截尾后缺少分叉当时的父档');
    const original = stRowPositions(source), end = original.get(origin.messageId);
    if (!end) throw fail('ST 继承楼缺少原分叉点');
    for (const [id, position] of ids) {
      const at = original.get(id), point = source[at]?.extra?.settlementCheckpoint;
      if (!at || at > end || !point || point.forkOrigin !== undefined ||
          point.parentSessionId !== records[position].extra.settlementCheckpoint?.parentSessionId) ids.delete(id);
    }
  }
  cuts.set(child, ids);
  return ids;
}

// A cut can retain whole turns played on an earlier branch. Only the verified
// origin for this session or a reachable ancestor can explain a duplicated ID.
function verifyStCheckpoints(session, { sessions, cuts }) {
  const save = session.nativeSave;
  const children = [];
  let lineage, importedParent;
  for (const record of save.records.slice(1)) {
    const checkpoint = record.extra?.settlementCheckpoint;
    if (checkpoint?.parentSessionId === undefined) continue;
    if (!lineage) {
      lineage = new Map();
      let id = save.sessionId;
      while (sessions.has(id)) {
        const ancestor = sessions.get(id);
        const chat = ancestor.nativeSave?.records?.[0]?.chat_metadata;
        if (chat?.rph_st_import) {
          // Imported histories are independent. A local cut can retain the
          // imported branch's own checkpoint, not the history of its parent.
          if (sessions.get(save.sessionId) !== session || ancestor.scope.workspaceId !== session.scope.workspaceId ||
              children.some(child => child.scope.workspaceId !== session.scope.workspaceId))
            throw fail('ST 迁入来源与本档归属不一致');
          importedParent = chat.rph_st_import.parent;
          break;
        }
        const origin = chat?.rph_st_shell?.forkOrigin;
        if (!origin) break;
        const parent = origin.sourceSessionId;
        if (!text(parent) || parent === save.sessionId || lineage.has(parent)) throw fail('ST 分叉来源不一致');
        lineage.set(parent, origin);
        children.push(ancestor);
        id = parent;
      }
    }
    if (importedParent && checkpoint.parentSessionId === importedParent && checkpoint.forkOrigin === undefined) {
      const id = record.extra.world_runtime_message_id;
      if (children.some(child => !inheritedRows(child, sessions, cuts).has(id))) throw fail('ST 楼层不在迁入后各次分叉的继承范围内');
    } else if (!lineage.has(checkpoint.parentSessionId) || !isDeepStrictEqual(lineage.get(checkpoint.parentSessionId), checkpoint.forkOrigin))
      throw fail('ST 楼层检查点与分叉来源不一致');
  }
}

const stDiscoveryFields = ['kind', 'name', 'detail', 'id', 'status', 'scope', 'cycle', 'parentId', 'origin',
  'sourceMessageId', 'firstSeenTurn', 'lastSeenTurn', 'retained'];

// Both callers have verified the native JSONL against records. Enumerate only
// the shell-owned points; message.extra, variables and arbitrary JSON are data.
export function stProvisionalSlots({ scope, nativeSave }) {
  const { records } = nativeSave, shell = records[0].chat_metadata.rph_st_shell;
  const cycle = shell.cycle ?? 1, sources = new Map(), slots = [];
  for (let i = 1; i < records.length; i++) {
    const record = records[i], id = record.extra?.world_runtime_message_id;
    const assistant = record.is_user === false && (record.extra?.role === undefined
      ? record.is_system === false : record.extra.role === 'assistant' && record.extra.is_hidden === record.is_system);
    sources.set(id, assistant && !sources.has(id) ? i : null);
  }
  function inspect(point, limit, path) {
    const items = point?.provisionalEntities;
    if (items === undefined || Array.isArray(items) && !items.length) return;
    if (!Array.isArray(items) || !object(point.state) || (point.cycle ?? 1) !== cycle ||
        !Number.isSafeInteger(cycle) || cycle < 1) throw fail('ST 临时发现的检查点或世次无效');
    const ids = new Set();
    for (const [index, item] of items.entries()) {
      const source = sources.get(item?.sourceMessageId);
      if (!exact(item, stDiscoveryFields) || item.status !== 'provisional' || item.origin !== 'improvised' ||
          !['person', 'place'].includes(item.kind) || !text(item.name) || !text(item.detail) || item.parentId !== null ||
          item.cycle !== cycle || !exact(item.scope, dimensions) || dimensions.some(key => item.scope[key] !== scope[key]) ||
          !text(item.id) || !text(item.sourceMessageId) || !source || source > limit ||
          !Number.isSafeInteger(item.firstSeenTurn) || item.firstSeenTurn < 0 || !Number.isSafeInteger(item.lastSeenTurn) ||
          item.lastSeenTurn < item.firstSeenTurn || item.retained !== (item.lastSeenTurn > item.firstSeenTurn))
        throw fail('ST 临时发现与会话或原助手楼不一致');
      const prefix = 'provisional:' + item.sourceMessageId + ':';
      const number = Number(item.id.slice(prefix.length));
      if (!Number.isSafeInteger(number) || number <= 0 || item.id !== prefix + number || ids.has(item.id))
        throw fail('ST 临时发现编号无效或重复');
      ids.add(item.id);
      slots.push({ item, path: [...path, 'provisionalEntities', String(index), 'scope'] });
    }
  }
  inspect(shell, records.length - 1, ['0', 'chat_metadata', 'rph_st_shell']);
  for (let i = 1; i < records.length; i++) {
    const extra = records[i].extra, path = [String(i), 'extra'];
    inspect(extra?.settlementCheckpoint, i - 1, [...path, 'settlementCheckpoint']);
    inspect(extra?.historyCheckpoint, i, [...path, 'historyCheckpoint']);
    if (!Array.isArray(extra?.swipe_info)) continue;
    const count = Array.isArray(extra.swipes) ? extra.swipes.length : 1;
    for (const [slot, info] of extra.swipe_info.entries()) {
      if (slot >= count) break;
      inspect(info?.extra?.historyCheckpoint, i, [...path, 'swipe_info', String(slot), 'extra', 'historyCheckpoint']);
    }
  }
  return slots;
}

// A work backup can contain sessions opened before and after an author update.
// The current card remains the only default. Never infer a version by ordering.
function retainedAgentPacks(work, fields) {
  const index = work.atDefinitions;
  if (!exact(index, ['format', 'workId', 'versions']) || index.format !== 'at-definitions/v1' ||
      index.workId !== work.id || !Array.isArray(index.versions) || !index.versions.length ||
      work.stDefinitions !== undefined || work.stSource !== undefined ||
      work.preferences?.runtimeId !== undefined && work.preferences.runtimeId !== 'agent-tavern')
    throw fail('AT 作品版本清单无效');
  const current = agentPack(work.card);
  if (current.id !== work.id) throw fail('AT 当前版本不属于原作品');
  const packs = new Map([[current.version, current]]);
  for (const [i, pack] of index.versions.entries()) {
    if (pack?.format !== 'agent-tavern-pack/v1' || pack.id !== work.id || packs.has(pack.version))
      throw fail('AT 存档版本重复或不属于原作品');
    const checked = agentPack(pack);
    if (checked.version !== pack.version) throw fail('AT 存档版本无效');
    packs.set(checked.version, checked);
    markAuthorScripts(pack, fields, ['atDefinitions', 'versions', String(i)]);
  }
  const selected = new Set(), used = new Set([current.version]), scopes = new Set();
  for (const session of work.sessions) {
    const save = session?.nativeSave;
    if (session?.format !== PORTABLE_GAME_SESSION_FORMAT || session.scope?.runtimeId !== 'agent-tavern' ||
        session.scope.workId !== work.id || !packs.has(save?.packVersion) || selected.has(save.sessionId))
      throw fail('AT 存档与作品版本清单不一致');
    used.add(save.packVersion);
    selected.add(save.sessionId);
    scopes.add(memoryV2ScopeKey(session.scope));
  }
  if (used.size !== packs.size) throw fail('AT 备份含未绑定的作品旧版');
  for (const rows of Object.values(work.memorySnapshot?.tables ?? {})) {
    if (rows.some(row => !scopes.has(row.scope))) throw fail('AT 记忆不属于选定的存档和分支');
  }
  return packs;
}

// Times describe the selected files. They never provide a path or select a different save.
function checkSessionTimes(work, fields) {
  const times = work.sessionTimes;
  if (!Array.isArray(times) || !times.length || times.length !== work.sessions.length)
    throw fail('存档时间清单不完整');
  const ids = new Set();
  for (const [i, row] of times.entries()) {
    const { scope, format } = work.sessions[i] ?? {};
    if (format !== PORTABLE_GAME_SESSION_FORMAT || scope?.workId !== work.id ||
        scope.runtimeId !== (work.stDefinitions ? 'sillytavern' : 'agent-tavern') ||
        !exact(row, ['id', 'updatedAt']) || !text(row.id) || row.id !== scope.sessionId || ids.has(row.id) ||
        typeof row.updatedAt !== 'string' || row.updatedAt.length !== 24 || !(Date.parse(row.updatedAt) >= 0) ||
        new Date(row.updatedAt).toISOString() !== row.updatedAt) throw fail('存档时间与会话不一致');
    ids.add(row.id);
    field(fields, ['sessionTimes', String(i), 'id']);
    field(fields, ['sessionTimes', String(i), 'updatedAt', '@sessionTimeKey']);
  }
}

export function workIdentityFields(work) {
  if (work.nativeWork !== undefined && (work.stSource !== undefined || work.stDefinitions !== undefined))
    throw fail('外接 ST 与内置 ST 版本不能混用');
  if (work.nativeWork !== undefined && (work.atDefinitions !== undefined || work.sessionTimes !== undefined))
    throw fail('外接 ST 作品不能附带内置存档元数据');
  if (work.nativeWork !== undefined) {
    const fields = stWorkIdentityFields(work);
    markStDisplayRules(work.card, fields, ['card']);
    return fields;
  }
  const fields = memoryIdentityFields(work.memorySnapshot, ['memorySnapshot']);
  if (work.sessionTimes !== undefined) checkSessionTimes(work, fields);
  const importedSt = /^import-[a-f0-9-]{36}\.png$/.test(work.id) && work.preferences?.importDraft;
  if (importedSt || work.preferences?.runtimeId === 'agent-tavern' && work.preferences.importDraft)
    markImportScripts(work.preferences.importDraft, fields);
  if (importedSt || work.stDefinitions || work.sessions.some(row => row?.scope?.runtimeId === 'sillytavern'))
    markStDisplayRules(work.card, fields, ['card']);
  if (!work.sessions.length && work.preferences?.runtimeId === 'agent-tavern') {
    if (agentPack(work.card).id !== work.id) throw fail('未开局的 AT 作品与登记不一致');
    markAuthorScripts(work.card, fields);
  }
  const packs = work.atDefinitions === undefined ? undefined : retainedAgentPacks(work, fields);
  const { stDefinitions: definitions, stSource: source } = work;
  if (definitions !== undefined || source !== undefined) {
    if (!object(source) || !text(source.png) || !source.png.endsWith('.png') ||
        Object.keys(source).some(k => !['png', 'cover', 'published'].includes(k)) ||
        definitions?.format !== 'st-definitions/v1' || definitions.workId !== work.id ||
        !Array.isArray(definitions.bindings) || definitions.bindings.length !== work.sessions.length ||
        !Array.isArray(definitions.versions)) throw fail('ST 作品来源或版本清单无效');
    markStDisplayRules(source.published?.card, fields, ['stSource', 'published', 'card']);
    for (const [index, row] of definitions.versions.entries())
      markStDisplayRules(row?.card, fields, ['stDefinitions', 'versions', String(index), 'card']);
    for (const [index, row] of definitions.bindings.entries()) {
      const save = work.sessions[index];
      if (!object(row) || save?.format !== PORTABLE_GAME_SESSION_FORMAT || save.scope?.runtimeId !== 'sillytavern' ||
          save.scope.workId !== work.id || row?.sessionId !== save.scope.sessionId || row.branchId !== save.scope.branchId)
        throw fail('ST 版本清单与会话不一致');
      field(fields, ['stDefinitions', 'bindings', String(index), 'sessionId']);
    }
  }
  const stSessions = stBranchIndex(work);
  const saves = [], selected = new Map();
  for (const [index, session] of work.sessions.entries()) {
    let save = session, base = ['sessions', String(index)];
    if (session?.format === PORTABLE_GAME_SESSION_FORMAT) {
      if (!exact(session, ['format', 'scope', 'nativeSave'])) throw fail('typed 游戏保存条目结构无效');
      save = session.nativeSave;
      if (session.scope?.runtimeId === 'sillytavern' && save?.records?.[0]?.chat_metadata?.rph_st_shell) {
        validateStChat(save, session.scope);
        if (!definitions && save.records[0].chat_metadata.rph_st_card_sync !== undefined)
          throw fail('存档已有作品绑定但缺少版本清单，请从原库重新导出');
        const metadata = save.records[0].chat_metadata.rph_st_shell;
        if (!Number.isSafeInteger(metadata.revision) || metadata.revision < 0 || !object(metadata.state)) throw fail('ST 默认会话保存无效');
        stBranchIdentity(save.records[0], metadata, save.sessionId);
        verifyStCheckpoints(session, stSessions);
        const discoveries = stProvisionalSlots(session);
        if (discoveries.length && session.scope.workId !== work.id) throw fail('ST 临时发现与作品归属不一致');
        const ledger = stTransferRequests(session);
        const swipe = stSwipeDependencies(session, work.id);
        for (const key of dimensions) field(fields, [...base, 'scope', key]);
        for (const key of ['runtimeId', 'workId', 'sessionId']) field(fields, [...base, 'nativeSave', key]);
        field(fields, [...base, 'nativeSave', 'jsonl', '@jsonl']);
        const path = [...base, 'nativeSave'];
        const sameWork = session.scope.workId === work.id;
        for (const [row, record] of save.records.entries()) if (row)
          markStPatchSyntax(fields, path, row, record, sameWork, metadata.mvuProtocol);
        for (const surface of ['records', 'jsonl']) {
          const header = [...base, 'nativeSave', surface, '0'];
          const chat = save.records[0].chat_metadata;
          for (const dependency of swipe) field(fields, [...path, surface, ...dependency]);
          if (chat.rph_st_import) {
            field(fields, [...header, 'chat_metadata', 'rph_st_import']);
            if (chat.main_chat !== undefined) field(fields, [...header, 'chat_metadata', 'main_chat']);
          }
          for (const { path } of discoveries) field(fields, [...base, 'nativeSave', surface, ...path, 'sessionId']);
          if (ledger) {
            const at = [...header, 'chat_metadata', 'rph_st_requests'];
            for (const key of dimensions) field(fields, [...at, 'scope', key]);
            for (const key of ['completed', 'inherited']) field(fields, [...at, key]);
          }
          if (save.records[0].rph_branch) field(fields, [...header, 'rph_branch', 'parentSessionId']);
          if (metadata.parentSessionId !== undefined) field(fields, [...header, 'chat_metadata', 'rph_st_shell', 'parentSessionId']);
          for (const [index, record] of save.records.entries()) {
            if (record.extra?.world_runtime_message_id) field(fields, [...base, 'nativeSave', surface, String(index), 'extra', 'world_runtime_message_id']);
            if (record.extra?.settlementCheckpoint?.parentSessionId !== undefined)
              field(fields, [...base, 'nativeSave', surface, String(index), 'extra', 'settlementCheckpoint', 'parentSessionId']);
            if (record.extra?.settlementCheckpoint?.forkOrigin) for (const key of ['sourceSessionId', 'requestId', 'revision', 'messageId'])
              field(fields, [...base, 'nativeSave', surface, String(index), 'extra', 'settlementCheckpoint', 'forkOrigin', key]);
          }
          if (metadata.forkOrigin) for (const key of ['sourceSessionId', 'requestId', 'revision', 'messageId'])
            field(fields, [...base, 'nativeSave', surface, '0', 'chat_metadata', 'rph_st_shell', 'forkOrigin', key]);
        }
        continue;
      }
      if (session.scope?.runtimeId === 'cooperative-rp-runtime') {
        if (!sameJson(session.scope, save?.scope) || !sameJson(validateWork(work.card.work ?? work.card), save?.surface?.work))
          throw fail('Living保存与作品/作用域不一致');
        for (const key of Object.keys(session.scope)) field(fields, [...base, 'scope', key]);
        workFields(work.card.work ?? work.card, work.card.work ? ['card', 'work'] : ['card'], fields);
        for (const name of livingIdentityFields(save, [...base, 'nativeSave'])) fields.add(name);
        continue;
      }
      if (save?.format !== SAVE_FORMAT) throw fail('尚未接纳此原生游戏保存结构');
      scopeMatchesSave(session.scope, save);
      for (const key of dimensions) field(fields, [...base, 'scope', key]);
      base = [...base, 'nativeSave'];
    } else if (save?.format !== SAVE_FORMAT) continue;
    const pack = packs ? packs.get(save.packVersion) : agentPack(work.card);
    agentSave(save, pack);
    markAtPatchSyntax(fields, base, save, packForSession(pack, save));
    const discoveries = save.provisionalEntities;
    if (discoveries?.length) {
      // Compare the untouched group, never a filtered or repaired copy. Older
      // AT backups recorded even the non-narrative regions of each reply.
      if (!Array.isArray(discoveries) || !settingEnabled(pack) ||
          !(sameJson(discoveries, rebuildPublishedProvisional(pack, save)) ||
            sameJson(discoveries, rebuildAgentProvisional(pack, save))))
        throw fail('AT 临时人物或地点与原作品版本、分支或来源楼不一致');
      for (const index of discoveries.keys()) for (const key of dimensions)
        field(fields, [...base, 'provisionalEntities', String(index), 'scope', key]);
    }
    saves.push({ save, base, pack }); selected.set(save.sessionId, save);
    for (const key of ['workspaceId', 'packId', 'packVersion', 'sessionId', 'branchId']) field(fields, [...base, key]);
    if (save.parent !== undefined) for (const key of ['sessionId', 'branchId', 'turnId']) field(fields, [...base, 'parent', key]);
    if (save.parentSessionId !== undefined) field(fields, [...base, 'parentSessionId']);
  }
  if (saves.length) markAuthorScripts(work.card, fields);
  for (const { save, base, pack } of saves) for (const name of hostIdentityFields(save, base, pack, selected)) fields.add(name);
  if (saves.length) for (const [index, branch] of work.branches.entries()) {
    if (!object(branch) || !Object.hasOwn(branch, 'scope')) continue;
    const save = selected.get(branch.scope?.sessionId);
    if (!exact(branch, ['scope', 'parent']) || !save ||
      !isDeepStrictEqual(structuredClone(branch.parent), structuredClone(save.parent ?? null))) throw fail('选定分支身份或parent与原保存不一致');
    scopeMatchesSave(branch.scope, save);
    for (const key of dimensions) field(fields, ['branches', String(index), 'scope', key]);
    if (branch.parent) for (const key of ['sessionId', 'branchId', 'turnId']) field(fields, ['branches', String(index), 'parent', key]);
  }
  return fields;
}

const sameJson = (a, b) => isDeepStrictEqual(structuredClone(a), structuredClone(b));
const parsed = value => typeof value === 'string' ? JSON.parse(value) : value;
function livingScope(scope, save) {
  if (!exact(scope, dimensions) && !exact(scope, dimensions.filter(key => key !== 'workspaceId')) ||
    Object.values(scope).some(value => !text(value)) || scope.runtimeId !== 'cooperative-rp-runtime' ||
    scope.workId !== save.surface.work.id || scope.sessionId !== save.instanceId) throw fail('Living原作用域与实例不一致');
}
function workFields(work, base, fields) {
  validateWork(work);
  for (const key of ['id', 'version']) field(fields, [...base, key]);
  for (const key of ['entities', 'characters', 'facts', 'schedule']) for (const [index, row] of (work[key] ?? []).entries()) {
    if (text(row.id)) field(fields, [...base, key, String(index), 'id']);
  }
}
function recordFields(records, base, fields, expectedWork) {
  for (const [index, record] of records.entries()) {
    const at = [...base, String(index)];
    if (record.kind === 'cooperative.snapshot@1') {
      if (!sameJson(record.state?.work, expectedWork)) throw fail('Living提交快照Work不一致');
      workFields(record.state.work, [...at, 'state', 'work'], fields);
      for (const [n, material] of (record.state.records ?? []).entries()) {
        if (!text(material.id) || !text(material.text) || !Array.isArray(material.sourceIds) || !Array.isArray(material.knownBy))
          throw fail('Living原Materials结构无效');
        field(fields, [...at, 'state', 'records', String(n), 'id']);
      }
      if (record.evidence?.tokenUsage !== undefined) {
        const usage = record.evidence.tokenUsage;
        if (!object(usage) || Object.values(usage).some(value => typeof value !== 'number' || !Number.isFinite(value) || value < 0))
          throw fail('Living原token用量必须是非负计数');
        field(fields, [...at, 'evidence', 'tokenUsage']);
      }
      for (const key of ['directoryItems', 'directoryBytes']) if (record.evidence?.route?.budget?.[key] !== undefined) {
        if (!Number.isSafeInteger(record.evidence.route.budget[key]) || record.evidence.route.budget[key] < 0)
          throw fail('Living目录预算必须是非负整数');
        field(fields, [...at, 'evidence', 'route', 'budget', key]);
      }
    } else if (record.kind === 'cooperative.branch-origin@1' && record.sourceScope) {
      const source = { ...record.sourceScope };
      if ((!exact(source, dimensions) && !exact(source, dimensions.filter(key => key !== 'workspaceId'))) ||
        source.runtimeId !== 'cooperative-rp-runtime' || source.workId !== expectedWork.id || source.sessionId !== record.sourceInstanceId)
        throw fail('Living prefix来源scope无效');
      for (const key of Object.keys(source)) field(fields, [...at, 'sourceScope', key]);
    }
  }
}
export function livingIdentityFields(save, base = [], workPrograms) {
  const fields = new Set();
  if (!exact(save, ['instanceId', 'version', 'scope', 'surface', 'diagnostics', 'dependencies']) ||
    !exact(save.surface, ['work', 'packageBinding', 'executionBinding', 'store', 'records', 'conversation', 'requestJournal', 'requestJournalDiagnostics', 'knowledge']))
    throw fail('Living原保存面结构无效');
  const surface = save.surface, work = validateWork(surface.work), store = surface.store;
  livingScope(save.scope, save);
  const declared = surface.packageBinding;
  const binding = packageBinding(work, workPrograms ?? (parsed(declared.packageDigest).workProgram ? { binding: parsed(declared.packageDigest).workProgram } : undefined));
  if (!sameJson(binding, declared) || !exact(store, ['kind', 'schemaVersion', 'instanceId', 'tables']) ||
    store.kind !== 'sqlite' || store.schemaVersion !== 3 || store.instanceId !== save.instanceId ||
    !exact(store.tables, ['meta', 'requests', 'commits', 'checkpoints'])) throw fail('Living原schema或包绑定无效');
  validateTableRows(store.tables, nativeSchema);
  const meta = Object.fromEntries(store.tables.meta.map(row => [row.key, row.value]));
  if (meta.instance_id !== save.instanceId || meta.schema_version !== '3' || meta.package_id !== binding.packageId ||
    meta.package_digest !== binding.packageDigest || meta.state_mode !== 'records') throw fail('Living原实例meta绑定无效');
  const commits = store.tables.commits;
  if (!Number.isSafeInteger(save.version) || save.version < 1 || commits.length !== save.version ||
    commits.some((row, index) => row.version !== index + 1) || !Array.isArray(surface.records) || !Array.isArray(surface.conversation))
    throw fail('Living原提交prefix/head无效');
  const records = commits.flatMap(row => parsed(row.world_records_json ?? '[]'));
  const conversation = commits.filter(row => row.has_turn === 1).map(row => parsed(row.turn_json));
  if (!sameJson(records, surface.records) || !sameJson(conversation, surface.conversation)) throw fail('Living原SQL与records/conversation不一致');
  for (const key of Object.keys(save.scope)) field(fields, [...base, 'scope', key]);
  workFields(work, [...base, 'surface', 'work'], fields);
  recordFields(records, [...base, 'surface', 'records'], fields, work);
  for (const [index, row] of commits.entries()) {
    recordFields(parsed(row.world_records_json ?? '[]'), [...base, 'surface', 'store', 'tables', 'commits', String(index), 'world_records_json'], fields, work);
    const proposal = parsed(row.proposal_json);
    if (proposal?.worldRecords) {
      const provenance = meta.copied_prefix ? parsed(meta.copied_prefix) : null;
      const copied = provenance?.result?.requestMap?.find(item => item.version === row.version && item.requestId === row.request_id);
      const original = copied ? proposal.worldRecords.map(record => record.kind === 'cooperative.snapshot@1' && record.requestId === copied.sourceRequestId
        ? { ...record, requestId: row.request_id } : record) : proposal.worldRecords;
      if (!sameJson(original, parsed(row.world_records_json ?? '[]'))) throw fail('Living原proposal记录与提交不一致');
      recordFields(proposal.worldRecords, [...base, 'surface', 'store', 'tables', 'commits', String(index), 'proposal_json', 'worldRecords'], fields, work);
    }
    const receipt = parsed(row.receipt_json);
    if (receipt.instanceId !== save.instanceId || receipt.requestId !== row.request_id || receipt.version !== row.version)
      throw fail('Living原提交回执身份无效');
  }
  for (const [index, diagnosis] of save.diagnostics.entries()) if (diagnosis.fence?.scope) {
    if (!sameJson(diagnosis.fence.scope, save.scope)) throw fail('Living保存诊断来源scope不一致');
    for (const key of Object.keys(save.scope)) field(fields, [...base, 'diagnostics', String(index), 'fence', 'scope', key]);
  }
  const knowledge = surface.knowledge;
  if (knowledge) {
    if (!exact(knowledge, ['scope', 'native', 'snapshot', 'redactions', 'portableError']) || !sameJson(knowledge.scope, save.scope) ||
      knowledge.native?.kind !== 'sqlite' || !object(knowledge.native.tables)) throw fail('Living原知识保存面无效');
    for (const key of Object.keys(save.scope)) field(fields, [...base, 'surface', 'knowledge', 'scope', key]);
    const nativeSnapshot = { tables: {} };
    for (const table of ['memory_archive_entries', 'memory_archive_edits']) nativeSnapshot.tables[table] =
      (knowledge.native.tables[table] ?? []).map(row => ({ ...row, payload: parsed(row.payload) }));
    const five = exact(save.scope, dimensions) ? memoryV2ScopeKey(save.scope) : null;
    const four = JSON.stringify(dimensions.filter(key => key !== 'workspaceId').map(key => save.scope[key]));
    for (const rows of Object.values(knowledge.native.tables)) for (const row of rows) if (row.scope !== undefined &&
      row.scope !== five && row.scope !== four) throw fail('Living原知识行不属于保存作用域');
    for (const name of memoryIdentityFields(nativeSnapshot, [...base, 'surface', 'knowledge', 'native'])) fields.add(name);
    if (knowledge.snapshot) for (const name of memoryIdentityFields(knowledge.snapshot, [...base, 'surface', 'knowledge', 'snapshot'])) fields.add(name);
  }
  return fields;
}

// Restoration uses only caller-owned empty target connections. These are the
// original native table/column contracts, not source SQL supplied by a ZIP.
const nativeSchema = {
  meta: 'key TEXT PRIMARY KEY,value TEXT NOT NULL',
  requests: "request_id TEXT PRIMARY KEY,input_digest TEXT NOT NULL,proposal_digest TEXT NOT NULL,payload_digest TEXT NOT NULL,execution_digest TEXT NOT NULL,state TEXT NOT NULL CHECK(state IN ('pending','completed')),created_at INTEGER NOT NULL,completed_at INTEGER",
  commits: 'version INTEGER PRIMARY KEY,request_id TEXT NOT NULL UNIQUE,input_digest TEXT NOT NULL,proposal_digest TEXT NOT NULL,input_text TEXT NOT NULL,proposal_json TEXT NOT NULL,payload_digest TEXT NOT NULL,execution_digest TEXT NOT NULL,execution_json TEXT NOT NULL,has_turn INTEGER NOT NULL CHECK(has_turn IN (0,1)),turn_json TEXT NOT NULL,text TEXT NOT NULL,receipt_json TEXT NOT NULL,world_records_json TEXT,committed_at INTEGER NOT NULL',
  checkpoints: 'version INTEGER PRIMARY KEY,created_at INTEGER NOT NULL,state_json TEXT',
};
const knowledgeSchema = {
  schema_version: 'version INTEGER NOT NULL',
  sources: 'scope TEXT NOT NULL,source_id TEXT NOT NULL,revision INTEGER NOT NULL,payload TEXT NOT NULL,active INTEGER NOT NULL,inactive_reason TEXT,PRIMARY KEY(scope,source_id,revision)',
  completions: 'scope TEXT NOT NULL,assistant_id TEXT NOT NULL,PRIMARY KEY(scope,assistant_id)',
  suspended_completions: 'scope TEXT NOT NULL,assistant_id TEXT NOT NULL,PRIMARY KEY(scope,assistant_id)',
  repair_intents: 'id INTEGER PRIMARY KEY AUTOINCREMENT,scope TEXT NOT NULL,payload TEXT NOT NULL,status TEXT NOT NULL,error_code TEXT,created_at TEXT NOT NULL,resolved_at TEXT',
  memory_archive_entries: 'scope TEXT NOT NULL,id TEXT NOT NULL,payload TEXT NOT NULL,PRIMARY KEY(scope,id)',
  memory_archive_edits: 'scope TEXT NOT NULL,id TEXT NOT NULL,payload TEXT NOT NULL,PRIMARY KEY(scope,id)',
};
function validateTableRows(tables, schema) {
  for (const [table, rows] of Object.entries(tables)) {
    if (!Object.hasOwn(schema, table) || !Array.isArray(rows)) throw fail('尚未接纳此native知识表结构');
    const columns = [...schema[table].matchAll(/(?:^|,)([a-z_]+)\s+(?:TEXT|INTEGER)/g)].map(match => match[1]);
    if (rows.some(row => !exact(row, columns))) throw fail('native逻辑保存行不覆盖原schema列');
  }
}
function restoreTables(db, tables, schema, indexes = []) {
  db.exec('BEGIN IMMEDIATE');
  try {
    if (db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all().length)
      throw Object.assign(new Error('目标native数据库非空，拒绝覆写'), { code: 'BACKUP_CONFLICT' });
    for (const [table, rows] of Object.entries(tables)) {
      if (!Object.hasOwn(schema, table) || !Array.isArray(rows)) throw fail('尚未接纳此native知识表结构');
      db.exec(`CREATE TABLE ${table}(${schema[table]})`);
      const columns = db.prepare(`PRAGMA table_info(${table})`).all().map(row => row.name);
      const insert = db.prepare(`INSERT INTO ${table}(${columns.join(',')}) VALUES(${columns.map(() => '?').join(',')})`);
      for (const row of rows) {
        if (!exact(row, columns)) throw fail('native逻辑保存行不覆盖原schema列');
        insert.run(...columns.map(key => row[key]));
      }
    }
    for (const sql of indexes) db.exec(sql);
    db.exec('COMMIT');
  } catch (error) { db.exec('ROLLBACK'); throw error; }
}
export function restorePortableLivingSession(session, { storeDb, journalDb, knowledgeDb } = {}) {
  if (session?.format !== PORTABLE_GAME_SESSION_FORMAT || session.scope?.runtimeId !== 'cooperative-rp-runtime') throw fail('需要已识别Living typed保存');
  const save = session.nativeSave;
  livingIdentityFields(save);
  if (!sameJson(session.scope, save.scope)) throw fail('Living typed作用域不一致');
  if (!storeDb || save.surface.requestJournal !== null && !journalDb || save.surface.knowledge && !knowledgeDb)
    throw fail('恢复须提供完整保存面对应的新空连接');
  // Check every target before the first write, so conflicts cannot partially
  // restore another database in this operation.
  const targets = [storeDb, ...(journalDb ? [journalDb] : []), ...(knowledgeDb ? [knowledgeDb] : [])];
  if (new Set(targets).size !== targets.length) throw fail('native各库需要独占连接');
  for (const db of targets) if (db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all().length)
    throw Object.assign(new Error('目标native数据库非空，拒绝覆写'), { code: 'BACKUP_CONFLICT' });
  if (save.surface.knowledge && Object.keys(save.surface.knowledge.native.tables).some(table => !Object.hasOwn(knowledgeSchema, table)))
    throw fail('尚未接纳此native知识表结构');
  if (save.surface.knowledge) validateTableRows(save.surface.knowledge.native.tables, knowledgeSchema);
  restoreTables(storeDb, save.surface.store.tables, nativeSchema, ['CREATE INDEX commits_by_request ON commits(request_id)']);
  if (save.surface.requestJournal !== null) {
    const journal = save.surface.requestJournal;
    restoreTables(journalDb, { binding: [{ instance_id: save.instanceId, work_id: save.surface.work.id, work_version: save.surface.work.version, ordinal: journal.length }],
      requests: journal.map((row, index) => ({ request_id: row.requestId, input_json: JSON.stringify(row.input), status: row.status,
        attempt: row.attempt, ordinal: index + 1, accepted_at: row.acceptedAt, updated_at: row.updatedAt, base_version: row.baseVersion,
        error_json: row.error ? JSON.stringify(row.error) : null })) }, {
      binding: 'instance_id TEXT NOT NULL,work_id TEXT NOT NULL,work_version TEXT NOT NULL,ordinal INTEGER NOT NULL',
      requests: "request_id TEXT PRIMARY KEY,input_json TEXT NOT NULL,status TEXT NOT NULL CHECK(status IN ('accepted','failed','cancelled')),attempt INTEGER NOT NULL,ordinal INTEGER NOT NULL,accepted_at INTEGER NOT NULL,updated_at INTEGER NOT NULL,base_version INTEGER NOT NULL,error_json TEXT",
    }, ['PRAGMA user_version=1']);
  }
  if (save.surface.knowledge) restoreTables(knowledgeDb, save.surface.knowledge.native.tables, knowledgeSchema,
    Object.hasOwn(save.surface.knowledge.native.tables, 'repair_intents') ? ['CREATE INDEX repair_by_scope ON repair_intents(scope,status,id)'] : []);
  return { instanceId: save.instanceId, version: save.version, nativeRestored: true, installedContinuation: false };
}
