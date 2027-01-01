import { isDeepStrictEqual as equal } from 'node:util';
import { applyMvuOperations, applyMvuSubmission, assertStJson, declaresMvuSubmit, parseStVariableUpdate, stError } from '../st-shell-semantics.mjs';
import { hideProtocolBlocksOnly } from '../play-display-regex.mjs';
import { hasVisibleAuthorContent } from '../html-author-panels.mjs';
import { editStState } from './state-edit.mjs';
import { buildMvuData, validateMvuState } from './mvu-protocol.mjs';
import { MVU_DELIVERY_V2 } from './mvu-delivery.mjs';
import { scanUpdateMarkup } from './mvu-update-markup.mjs';
import { hasClassicStMvuCore, runMvuSubscribers } from './mvu-helpers.mjs';
import { applySessionUpdates } from './session-template-updates.mjs';
import { parseLegacyWorkshopUpdate } from './legacy-workshop-card/index.mjs';
import { validateLegacyWorkshopValue } from './legacy-workshop-card/variables.mjs';

const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const exact = (obj, keys) => record(obj) && Object.keys(obj).length === keys.length && keys.every(key => Object.hasOwn(obj, key));
const invalid = () => { throw stError('ST_VARIABLE_REPAIR_INPUT', '需要完整的变量补丁、操作编号和当前楼层标识'); };
const textId = value => typeof value === 'string' && value.trim() && value.length <= 256;

export function repairTarget(snapshot, input, undo) {
  const row = snapshot.messages.at(-1);
  const keys = ['messageId', 'swipeId', 'expectedRevision', ...(undo ? ['undoToken'] : ['operationId', 'patch'])];
  if (!exact(input, keys) || !textId(input.messageId) || !Number.isSafeInteger(input.swipeId) || input.swipeId < 0 ||
      !Number.isSafeInteger(input.expectedRevision) || !textId(undo ? input.undoToken : input.operationId)) invalid();
  const active = row && (row.swipe_id ?? 0) === input.swipeId &&
    (row.swipes ? row.swipes[input.swipeId] === row.content : input.swipeId === 0);
  const settled = record(row?.settlementCheckpoint?.state) || record(snapshot.state) &&
    (record(row?.data?.stat_data) || snapshot.messages.at(-2)?.role === 'user');
  if (snapshot.revision !== input.expectedRevision || snapshot.revision < 1 || !active || !settled ||
      row.id !== input.messageId || row.role !== 'assistant' || row.id === 'opening' || row.is_hidden === true ||
      !hasVisibleAuthorContent(hideProtocolBlocksOnly(row.content))) {
    if (undo) throw staleUndo();
    if (snapshot.revision !== input.expectedRevision) throw stError('PLAY_ACTION_STALE', '存档版本已改变');
    throw stError('ST_VARIABLE_REPAIR_TARGET', '只能修复最新已提交助手楼的活动候选');
  }
  return row;
}
export const staleUndo = () => stError('ST_VARIABLE_UNDO_STALE', '撤销已失效，请重新读取当前楼层');

export function checkRepairPatch(patch, row, compiled, script = false) {
  if (patch?.kind === 'manual' || script && patch?.kind === 'script') {
    if (!exact(patch, ['kind', 'edits']) || !Array.isArray(patch.edits) || !patch.edits.length || patch.edits.length > 128) invalid();
    const paths = new Set();
    for (const edit of patch.edits) {
      if (!exact(edit, ['path', 'value']) || !Array.isArray(edit.path) || !edit.path.length || edit.path.length > 64 ||
          edit.path.some(key => typeof key !== 'string') || !script && paths.has(JSON.stringify(edit.path))) invalid();
      paths.add(JSON.stringify(edit.path));
    }
  } else if (patch?.kind === 'block') {
    if (!exact(patch, ['kind', 'text']) || typeof patch.text !== 'string' || !patch.text.trim() || patch.text.length > 65536) invalid();
    if (compiled.mvuSubmitUpdate) throw stError('ST_MVU_DENIED', '声明变量工具的作品不能改用普通块补交');
  } else if (patch?.kind === 'submit') {
    if (![1, 2].includes(patch.version) || !exact(patch, ['kind', 'version', patch.version === 1 ? 'tool_calls' : 'operations'])) invalid();
    if (!compiled.mvuSubmitUpdate?.enabled || patch.version !== (compiled.mvuSubmitUpdate.version ?? 1))
      throw stError('ST_MVU_DENIED', '未签发当前版本的变量提交权限');
  } else invalid();
  if (row.settlementCheckpoint !== undefined && !record(row.settlementCheckpoint?.state)) invalid();
  if (!row.settlementCheckpoint && (patch.kind !== 'manual' || row.variableRepairLog?.some(x => x.swipeId === (row.swipe_id ?? 0))))
    throw stError('ST_VARIABLE_REPAIR_BASELINE', '旧楼没有入楼基线，只允许一次手动绝对值修补');
}

// Capture only fields this transaction can replace, including their absence.
const sessionKeys = ['state', 'cardVariableDomains', 'mvuPromptFeeds'];
const rowKeys = ['data', 'variables', 'swipe_id', 'swipe_info', 'historyCheckpoint', 'variableChanges',
  'variableUpdate', 'variableEvidence', 'templateIssue'];
function copyFields(to, from, keys) {
  for (const key of keys) {
    if (Object.hasOwn(from, key)) to[key] = structuredClone(from[key]);
    else delete to[key];
  }
  return to;
}
export function captureVariables(snapshot) {
  return { session: copyFields({}, snapshot, sessionKeys), row: copyFields({}, snapshot.messages.at(-1), rowKeys) };
}
export function restoreVariables(candidate, before) {
  copyFields(candidate, before.session, sessionKeys);
  copyFields(candidate.messages.at(-1), before.row, rowKeys);
}

const toolEvidence = row => row.protocolId === 'mvu_submit_update' || row.protocolId === MVU_DELIVERY_V2;
export function needsRepairGrant(compiled, row, swipeId) {
  return compiled.mvuSubmitUpdate || row.variableSubmissions?.[swipeId] || row.variableEvidence?.some(toolEvidence);
}
export function verifyRepairGrant(compiled, issued, book) {
  const grant = compiled.mvuSubmitUpdate;
  if (!grant?.enabled || issued?.version !== (grant.version ?? 1) ||
      !book.entries.some(entry => entry.id === issued.entryId && !entry.sourceBook && declaresMvuSubmit(entry)))
    throw stError('ST_MVU_DENIED', '本候选未实际签发工具，或原作声明与当前授权不一致');
}

function validateFields(compiled, before, next) {
  assertStJson(next);
  const type = value => value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
  function check(old, value, schema) {
    if (equal(old, value)) return;
    if (schema?.readonly === true || schema?.readOnly === true || schema?.immutable === true || schema?.update === '固定不变')
      throw stError('ST_STATE_EDIT_READONLY', '作者声明该变量固定不变');
    if (old !== undefined && value !== undefined && type(old) !== type(value))
      throw stError('ST_STATE_EDIT_TYPE', '修补不得改变原有字段类型');
    if (value !== undefined && ['integer', 'number', 'boolean', 'string', 'object', 'array', 'null'].includes(schema?.type))
      validateLegacyWorkshopValue(schema, value);
    if (typeof value === 'string' && (schema?.minLength !== undefined || schema?.maxLength !== undefined)) {
      const length = [...value].length;
      if (length < schema.minLength || length > schema.maxLength) throw stError('ST_MVU_SCHEMA_VALIDATION', '字符串长度不符合声明');
    }
    if (Array.isArray(value) && (value.length < schema?.minItems || value.length > schema?.maxItems))
      throw stError('ST_MVU_SCHEMA_VALIDATION', '数组长度不符合声明');
    if (record(old) || record(value)) {
      const fields = schema?.properties ?? schema?.fieldDefinitions ?? schema;
      if (record(value) && Array.isArray(schema?.required) && schema.required.some(key => !Object.hasOwn(value, key)))
        throw stError('ST_MVU_SCHEMA_VALIDATION', '变量修补缺少必需字段');
      for (const key of new Set([...Object.keys(old ?? {}), ...Object.keys(value ?? {})])) {
        if (schema?.additionalProperties === false && !Object.hasOwn(fields, key) && Object.hasOwn(value ?? {}, key))
          throw stError('ST_MVU_SCHEMA_VALIDATION', '变量修补不符合字段声明');
        check(old?.[key], value?.[key], fields?.[key]);
      }
    } else if ((Array.isArray(value) || Array.isArray(old)) && schema?.items) {
      for (let i = 0; i < Math.max(old?.length ?? 0, value?.length ?? 0); i++) check(old?.[i], value?.[i], schema.items);
    }
  }
  if (!record(next) || Object.keys(next).some(key => !Object.hasOwn(before, key)))
    throw stError('ST_VARIABLE_PATH', '修补不能新建未初始化的顶层域');
  check(before, next, compiled.variableSchema);
  for (const template of compiled.legacy?.templates ?? (compiled.sessionUpdates ? [compiled.sessionUpdates] : [])) {
    const from = compiled.legacy ? before[template.id] : before, to = compiled.legacy ? next[template.id] : next;
    for (const field of template.fields ?? []) check(from?.[field.field], to?.[field.field], field);
  }
}

// Unlike a complete story reply, this channel accepts exactly one envelope.
// The normal parser may ignore surrounding prose or select the first nested patch.
function checkEnvelope(text, compiled) {
  if (compiled.legacy) return; // The author parser supplies authoritative spans.
  const { dialect } = compiled;
  if (dialect && text.startsWith(dialect.marker)) {
    const end = text.indexOf(dialect.endMarker, dialect.marker.length);
    if (end < 0) throw stError('ST_VARIABLE_INCOMPLETE', '卡片状态更新块未完整结束');
    if (end + dialect.endMarker.length !== text.length) invalid();
    return;
  }
  if (compiled.sessionUpdates && /^<ui_template_updates\b/i.test(text)) {
    const end = /<\/ui_template_updates\s*>/i.exec(text);
    if (!end || end.index + end[0].length !== text.length) invalid();
    return;
  }
  const { tokens, visible } = scanUpdateMarkup(text);
  const first = tokens[0], last = tokens.at(-1);
  if (!first || first.start !== 0 || first.closing) invalid();
  if (!last.closing || first.name !== last.name) throw stError('ST_VARIABLE_INCOMPLETE', '变量更新块未完整结束');
  const tag = token => text.slice(token.start, token.end).match(/^<\/?\s*([\w]+)/)[1].toLowerCase();
  if (tag(first) !== tag(last) || last.end !== text.length) invalid();
  if (tokens.length === 2) return;
  const [, open, close] = tokens;
  if (tokens.length !== 4 || first.name !== 'update' || open.name !== 'patch' || open.closing ||
      close.name !== 'patch' || !close.closing || tag(open) !== tag(close) ||
      visible.slice(first.end, open.start).trim() || visible.slice(close.end, last.start).trim()) invalid();
}

function strictBlock(text, compiled, state) {
  if (compiled.legacy) {
    const parsed = parseLegacyWorkshopUpdate(compiled.legacy, text, state);
    if (parsed.blocks.length !== 1 || parsed.blocks[0].start !== 0 || parsed.blocks[0].end !== text.length) invalid();
    return { state: parsed.candidate, changes: parsed.updates.length, evidence: parsed.blocks };
  }
  const update = parseStVariableUpdate(text, state, compiled.dialect, { ...compiled.mvu, tolerant: false });
  return applySessionUpdates(compiled.sessionUpdates, text, update);
}

export async function applyRepair(candidate, input, { compiled, mvuRuntime, submittedIds, deliveredRequests }) {
  const { patch, operationId, swipeId } = input, row = candidate.messages.at(-1);
  const current = candidate.state, checkpoint = row.settlementCheckpoint;
  const before = checkpoint?.state ?? current;
  const registration = candidate.mvuProtocol?.registration, initialized = row.data?.initialized_lorebooks ?? {};
  if (compiled.mvuProtocol?.enabled) {
    if (checkpoint && !equal(checkpoint.mvuProtocol, candidate.mvuProtocol))
      throw stError('ST_MVU_SCHEMA_VERSION', '本楼结算后已迁移 schema，不能按旧版本重算');
    validateMvuState(before, registration);
  }
  let update;
  if (patch.kind === 'manual' || patch.kind === 'script') {
    let state = patch.kind === 'script' ? before : current;
    for (const edit of patch.edits) {
      const next = editStState(state, edit);
      if (patch.kind === 'script') {
        validateFields(compiled, state, next);
        if (compiled.mvuProtocol?.enabled) validateMvuState(next, registration);
      }
      state = next;
    }
    if (patch.kind === 'script' && equal(state, before)) invalid();
    if (compiled.mvuProtocol?.enabled) {
      const prepared = await mvuRuntime.prepare({ before: current, state, registration, initialized });
      if (!equal(prepared.state, state) || !equal(prepared.data.initialized_lorebooks, initialized))
        throw stError('ST_MVU_EVENT_PAYLOAD', '手动修补不允许额外改写变量或初始化来源');
    }
    update = { state, changes: patch.edits.length };
  } else if (patch.kind === 'block') {
    const text = patch.text.trim();
    checkEnvelope(text, compiled);
    update = compiled.mvuProtocol?.enabled ? await mvuRuntime.prepare({ before, state: before, registration, initialized,
      text, plan: compiled.mvu, dialect: compiled.dialect, parse: true }) : strictBlock(text, compiled, before);
    if (update.data && !equal(update.data.initialized_lorebooks, initialized))
      throw stError('ST_MVU_EVENT_PAYLOAD', '修补不得改变初始化来源');
    if (update.templateIssue || update.errors?.length || !update.changes && !update.submitted) invalid();
  } else if (patch.version === 1) {
    update = applyMvuSubmission(patch.tool_calls, submittedIds, before, row.content);
  } else {
    if (deliveredRequests.has(operationId)) throw stError('ST_MVU_TOOL_REPLAY', '该请求已经提交');
    const { operations } = patch;
    if (JSON.stringify({ operations }).length > 65536) invalid();
    update = { state: applyMvuOperations(operations, before), changes: operations.filter(op => op.op !== 'test').length,
      evidence: [{ protocolId: MVU_DELIVERY_V2, requestId: operationId, operations }] };
  }
  if (compiled.mvuProtocol?.enabled) validateMvuState(update.state, registration);
  const baseline = patch.kind === 'manual' ? current : before;
  validateFields(compiled, baseline, update.state);
  candidate.state = update.state;
  const data = compiled.mvuProtocol?.enabled ? buildMvuData(before, update.state, registration, initialized) : { stat_data: structuredClone(update.state) };
  row.data = { ...row.data, ...data };
  if (compiled.mvu?.core) {
    const classic = !compiled.mvuProtocol?.enabled && patch.kind !== 'submit' && hasClassicStMvuCore(compiled);
    candidate.mvuPromptFeeds = runMvuSubscribers(compiled.mvu, candidate.state, {
      data: row.data, before: candidate.messages.slice(0, -1).findLast(message => message.data)?.data,
      beforeState: classic ? baseline : undefined,
    });
  }
  const prior = row.variableEvidence?.filter(toolEvidence) ?? [];
  const evidence = [...prior, ...(update.evidence ?? [])];
  if (evidence.length) row.variableEvidence = evidence; else delete row.variableEvidence;
  delete row.templateIssue;
  row.variableChanges = update.changes;
  row.variableUpdate = { status: 'applied', changes: update.changes, repair: { operationId, source: patch.kind,
    baseline: !checkpoint ? 'legacy' : patch.kind === 'manual' ? 'current' : 'settlement' } };
  // A reversed operation is still spent. Do not persist the token or before-image.
  const receipt = { operationId, swipeId };
  if (patch.kind === 'submit') {
    receipt.version = patch.version;
    if (patch.version === 1) receipt.callId = patch.tool_calls[0].id;
  }
  (row.variableRepairLog ??= []).push(receipt);
  return receipt;
}
