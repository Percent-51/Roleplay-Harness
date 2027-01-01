// SPDX-License-Identifier: AGPL-3.0
// Shared ST Shell "Repair Latest Assistant Variables + One-Click Undo" state & helpers (v17 + v27).
// Strictly keeps undoToken in memory only; never writes undoToken to localStorage or saves.
import { stVariableIssue } from './st-variable-feedback.mjs';

const MAX_MANUAL_EDITS = 128;
const MAX_PATH_SEGMENTS = 64;
const MAX_BLOCK_CHARS = 65536;

export const ST_VARIABLE_REPAIR_ERROR_MESSAGES = Object.freeze({
  PLAY_SCOPE_INVALID: '变量目标与当前会话或分支不一致，请重新读取当前存档',
  PLAY_ACTION_STALE: '当前存档修订已更新，请重新打开修复面板以核对最新变量状态',
  ST_VARIABLE_REPAIR_TARGET: '目标不是可修复的最新有效助手楼层或当前候选，请刷新后核对',
  ST_VARIABLE_REPAIR_INPUT: '数值修改格式有误或已过期，请重新打开面板确认后再试',
  ST_VARIABLE_REPAIR_BASELINE: '旧档缺少本楼结算前快照，仅支持按当前值直接修改一次',
  ST_VARIABLE_REPAIR_REPLAY: '这次数值修改已经提交过了，请以当前存档显示为准，无需重复操作',
  ST_MVU_TOOL_REPLAY: '这次变量更新已经提交过了，无需重复操作',
  ST_VARIABLE_UNDO_STALE: '这次数值修改的撤销已过期或存档有新进展，无法再撤销',
  ST_CAPABILITY_DENIED: '当前角色卡未开启这项数值修改权限',
  ST_MVU_DENIED: '当前不能提交数值更新，请核对作品版本和授权',
  ST_SESSION_BUSY: '正在生成或编辑回复，请等结束后再修改状态数值',
  ST_SESSION_RETIRED: '当前存档连接已刷新，请重新打开该存档核对状态',
  ST_SAVE_STALE: '存档刚刚被其他操作更新了，请先刷新核对后再试',
  ST_COMMIT_UNCONFIRMED: '暂未确认这次数值修改是否已保存，请先刷新存档核对，不要重复提交',
  ST_STATE_EDIT_PATH: '只能修改当前状态中已存在的项目',
  ST_STATE_EDIT_CONTAINER: '不能直接覆盖整组数据，请展开后修改其中的具体数值',
  ST_STATE_EDIT_TYPE: '输入值的类型须与原项一致（数字、开关、文字不可混填）',
  ST_STATE_EDIT_READONLY: '这项数值为只读字段，不能手动修改',
  ST_VARIABLE_INCOMPLETE: '更新块内容不完整，请补全完整的起止标签后再提交',
  ST_VARIABLE_PARSE: '更新块格式无法解析，请检查语法后再提交',
  ST_VARIABLE_PATH: '要改的数值项与当前存档不匹配，请重新打开面板，核对已有数值项',
  ST_VARIABLE_TEST: '更新块里的条件检查未通过，本次修改已全部退回',
  ST_MVU_TOOL_INVALID: '状态更新格式有误，本次修改未生效',
  ST_MVU_DELIVERY_INVALID: '结构化修改格式有误，本次修改未生效',
  ST_MVU_SCHEMA_REQUIRED: '当前角色卡要求启用数值校验规则后才能修改',
  ST_MVU_SCHEMA_VERSION: '卡片数值规则版本不匹配，未能保存',
  ST_MVU_SCHEMA_VALIDATION: '修改后的数值未通过角色卡校验规则，本次修改已全部退回',
  ST_MVU_EVENT_PAYLOAD: '状态事件格式校验未通过，未能保存',
  ST_MVU_MESSAGE_PAYLOAD: '楼层状态格式校验未通过，未能保存'
});

export function formatStVariableRepairError(error) {
  const code = String(error?.code || '').trim();
  const rawMessage = String(error?.message || '').trim();
  if (error?.unknown || error?.saveState === 'unknown') return ST_VARIABLE_REPAIR_ERROR_MESSAGES.ST_COMMIT_UNCONFIRMED;
  const mapped = ST_VARIABLE_REPAIR_ERROR_MESSAGES[code];
  const reason = stVariableIssue(code);
  if (mapped) {
    if (reason) return mapped;
    if (rawMessage && rawMessage !== mapped && !/^操作未完成|^宿主操作失败/.test(rawMessage)) {
      return `${mapped}（${rawMessage}）`;
    }
    return mapped;
  }
  if (reason) return reason + '。请核对当前数值后再修改。';
  if (rawMessage) return code ? `${rawMessage}（${code}）` : rawMessage;
  return code ? `变量修复失败（${code}）` : '变量修复失败，请核对当前状态';
}

export function isLostReceiptError(error) {
  const code = String(error?.code || '').toUpperCase();
  if (error?.unknown === true || error?.saveState === 'unknown') return true;
  if (error?.aborted || code === 'REQUEST_ABORTED' || error?.name === 'AbortError') return false;
  return (
    code === 'RPH_02_NO_RECEIPT' ||
    code === 'REQUEST_OUTCOME_UNKNOWN' ||
    code === 'ST_COMMIT_UNCONFIRMED' ||
    code === 'TIMEOUT' ||
    code === 'NETWORK_ERROR'
  );
}

export function stRepairScopeKey(scope) {
  if (!scope || typeof scope !== 'object') return '';
  const { runtimeId, workId, sessionId, branchId } = scope;
  if (!runtimeId || !workId || !sessionId || !branchId) return '';
  return JSON.stringify([runtimeId, workId, sessionId, branchId]);
}

export function getStRepairRoute(snapshot) {
  const ms = snapshot?.memoryScope;
  if (!ms || typeof ms !== 'object') return null;
  const { runtimeId, workId, sessionId, branchId } = ms;
  if (runtimeId !== 'sillytavern' || !workId || !sessionId || !branchId) return null;
  return { runtimeId, workId, sessionId, branchId };
}

function hasOwnNonEmptyKeys(obj) {
  return Boolean(obj && typeof obj === 'object' && !Array.isArray(obj) && Object.keys(obj).length > 0);
}

export function hasStCardVariables(snapshot) {
  if (!snapshot || snapshot.runtimeId !== 'sillytavern') return false;
  const stSnap = snapshot.stShellState?.snapshot;
  if (hasOwnNonEmptyKeys(stSnap?.state) || hasOwnNonEmptyKeys(snapshot.state)) return true;
  const domains = stSnap?.variableDomains || stSnap?.cardVariableDomains;
  if (domains && typeof domains === 'object') {
    if (hasOwnNonEmptyKeys(domains.chat) || hasOwnNonEmptyKeys(domains.character) || hasOwnNonEmptyKeys(domains.script)) {
      return true;
    }
    if (Array.isArray(domains.messages)) {
      const latestDomain = domains.messages.at(-1);
      if (hasOwnNonEmptyKeys(latestDomain?.stat_data) || hasOwnNonEmptyKeys(latestDomain)) {
        const keys = Object.keys(latestDomain || {}).filter(k => k !== 'stat_data' || hasOwnNonEmptyKeys(latestDomain.stat_data));
        if (keys.length > 0) return true;
      }
    }
  }
  const latest = Array.isArray(snapshot.messages) ? snapshot.messages.at(-1) : null;
  if (latest?.variableUpdate && (latest.variableUpdate.status === 'applied' || latest.variableUpdate.status === 'failed')) {
    return true;
  }
  const mvuState = snapshot.cardCapabilities?.states?.['mvu.submit_update'];
  if (mvuState === 'allowed' || mvuState === 'needsApproval') return true;
  return false;
}

export function getStRepairTarget(snapshot, { capabilityEnabled = false, busy = false } = {}) {
  if (!capabilityEnabled || busy) return null;
  if (!snapshot || snapshot.runtimeId !== 'sillytavern') return null;
  if (snapshot.generation && snapshot.generation.state && snapshot.generation.state !== 'idle') return null;
  if (snapshot.messageMutation?.running || snapshot.messageMutation?.editor || snapshot.messageMutation?.confirmation) return null;
  const target = snapshot.stShellState?.variableRepair;
  if (!target || typeof target !== 'object') return null;
  if (
    typeof target.messageId !== 'string' || !target.messageId ||
    !Number.isSafeInteger(target.swipeId) || target.swipeId < 0 ||
    !Number.isSafeInteger(target.expectedRevision) || target.expectedRevision < 0 ||
    typeof target.operationId !== 'string' || !target.operationId
  ) {
    return null;
  }
  const stSnap = snapshot.stShellState?.snapshot;
  const hasStateEnvelope = Boolean(
    (stSnap && Object.hasOwn(stSnap, 'state')) ||
    Object.hasOwn(snapshot, 'state') ||
    snapshot.stShellState?.compiled ||
    snapshot.cardCapabilities
  );
  if (hasStateEnvelope && !hasStCardVariables(snapshot)) return null;
  const route = getStRepairRoute(snapshot);
  if (!route) return null;
  const latest = Array.isArray(snapshot.messages) ? snapshot.messages.at(-1) : null;
  if (!latest || latest.role !== 'assistant' || String(latest.messageId) !== target.messageId) return null;
  return {
    route,
    target: {
      messageId: target.messageId,
      swipeId: target.swipeId,
      expectedRevision: target.expectedRevision,
      operationId: target.operationId
    }
  };
}

export function getNumericStSnapshotRevision(snapshot) {
  const num = snapshot?.stShellState?.snapshot?.revision;
  if (Number.isSafeInteger(num) && num >= 0) return num;
  const targetRev = snapshot?.stShellState?.variableRepair?.expectedRevision;
  if (Number.isSafeInteger(targetRev) && targetRev >= 0) return targetRev;
  return null;
}

export function flattenEditableLeaves(stateObj, maxItems = MAX_MANUAL_EDITS) {
  const leaves = [];
  if (!stateObj || typeof stateObj !== 'object' || Array.isArray(stateObj)) return leaves;
  const walk = (node, prefix) => {
    if (leaves.length >= maxItems || prefix.length >= MAX_PATH_SEGMENTS) return;
    if (!node || typeof node !== 'object' || Array.isArray(node)) return;
    for (const [key, val] of Object.entries(node)) {
      if (leaves.length >= maxItems) break;
      if (key.startsWith('$') || (prefix.length === 0 && key.startsWith('_'))) continue;
      const nextPath = [...prefix, key];
      if (val === null || val === undefined) continue;
      const t = typeof val;
      if (t === 'number' && Number.isFinite(val)) {
        leaves.push({ path: nextPath, keyLabel: nextPath.join(' / '), type: 'number', value: val });
      } else if (t === 'boolean') {
        leaves.push({ path: nextPath, keyLabel: nextPath.join(' / '), type: 'boolean', value: val });
      } else if (t === 'string') {
        leaves.push({ path: nextPath, keyLabel: nextPath.join(' / '), type: 'string', value: val });
      } else if (t === 'object' && !Array.isArray(val)) {
        walk(val, nextPath);
      }
    }
  };
  walk(stateObj, []);
  return leaves;
}

export function buildManualRepairPatch(originalLeaves, draftValuesByIndex) {
  const edits = [];
  const seen = new Set();
  for (let i = 0; i < originalLeaves.length; i += 1) {
    const leaf = originalLeaves[i];
    if (!Object.hasOwn(draftValuesByIndex, i)) continue;
    const raw = draftValuesByIndex[i];
    let parsed;
    if (leaf.type === 'number') {
      const trimmed = String(raw ?? '').trim();
      if (!trimmed) throw Object.assign(new Error(`字段「${leaf.keyLabel}」须填写有效数字`), { code: 'ST_STATE_EDIT_TYPE' });
      const n = Number(trimmed);
      if (!Number.isFinite(n)) throw Object.assign(new Error(`字段「${leaf.keyLabel}」须为有限数字`), { code: 'ST_STATE_EDIT_TYPE' });
      parsed = n;
    } else if (leaf.type === 'boolean') {
      if (typeof raw === 'boolean') parsed = raw;
      else if (raw === 'true') parsed = true;
      else if (raw === 'false') parsed = false;
      else throw Object.assign(new Error(`字段「${leaf.keyLabel}」须为布尔值`), { code: 'ST_STATE_EDIT_TYPE' });
    } else {
      parsed = String(raw ?? '');
    }
    if (Object.is(parsed, leaf.value)) continue;
    const pathKey = JSON.stringify(leaf.path);
    if (seen.has(pathKey)) continue;
    seen.add(pathKey);
    edits.push({ path: [...leaf.path], value: parsed });
  }
  if (!edits.length) {
    throw Object.assign(new Error('请先修改至少一项变量值再提交'), { code: 'ST_VARIABLE_REPAIR_INPUT' });
  }
  if (edits.length > MAX_MANUAL_EDITS) {
    throw Object.assign(new Error(`单次最多修改 ${MAX_MANUAL_EDITS} 项变量`), { code: 'ST_VARIABLE_REPAIR_INPUT' });
  }
  return { kind: 'manual', edits };
}

export function buildBlockRepairPatch(text) {
  const raw = String(text ?? '').trim();
  if (!raw) {
    throw Object.assign(new Error('请粘贴完整的变量更新块内容'), { code: 'ST_VARIABLE_INCOMPLETE' });
  }
  if (raw.length > MAX_BLOCK_CHARS) {
    throw Object.assign(new Error(`更新块长度不能超过 ${MAX_BLOCK_CHARS} 字符`), { code: 'ST_VARIABLE_REPAIR_INPUT' });
  }
  return { kind: 'block', text: raw };
}

export function buildSubmitRepairPatch(version, rawJson) {
  const text = String(rawJson ?? '').trim();
  if (!text) {
    throw Object.assign(new Error('请填写合法的 JSON 补丁内容'), { code: 'ST_VARIABLE_REPAIR_INPUT' });
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw Object.assign(new Error('JSON 格式无效，请检查引号与括号'), { code: 'ST_VARIABLE_REPAIR_INPUT' });
  }
  if (Number(version) === 1) {
    const toolCalls = Array.isArray(parsed) ? parsed : parsed?.tool_calls;
    if (!Array.isArray(toolCalls) || !toolCalls.length) {
      throw Object.assign(new Error('v1 提交须提供非空 tool_calls 数组'), { code: 'ST_MVU_TOOL_INVALID' });
    }
    return { kind: 'submit', version: 1, tool_calls: toolCalls };
  }
  const operations = Array.isArray(parsed) ? parsed : parsed?.operations;
  if (!Array.isArray(operations) || !operations.length) {
    throw Object.assign(new Error('v2 提交须提供非空 operations 数组'), { code: 'ST_MVU_DELIVERY_INVALID' });
  }
  return { kind: 'submit', version: 2, operations };
}

export function createStVariableUndoStore() {
  // Strictly in-memory store; NEVER persisted to localStorage, sessionStorage, or save files.
  let entry = null;

  function clear() {
    entry = null;
  }

  function recordFromReceipt(route, receipt) {
    if (!route || !receipt || typeof receipt !== 'object') {
      entry = null;
      return null;
    }
    const scopeKey = stRepairScopeKey(route);
    if (
      !scopeKey ||
      typeof receipt.undoToken !== 'string' || !receipt.undoToken ||
      typeof receipt.messageId !== 'string' || !receipt.messageId ||
      !Number.isSafeInteger(receipt.swipeId) || receipt.swipeId < 0 ||
      !Number.isSafeInteger(receipt.revision) || receipt.revision < 0
    ) {
      entry = null;
      return null;
    }
    entry = Object.freeze({
      scopeKey,
      route: { ...route },
      messageId: receipt.messageId,
      swipeId: receipt.swipeId,
      revision: receipt.revision,
      undoToken: receipt.undoToken,
      operationId: String(receipt.operationId || ''),
      changes: Number(receipt.variableUpdate?.changes || 0)
    });
    return entry;
  }

  function reconcileWithSnapshot(snapshot) {
    if (!entry) return null;
    const route = getStRepairRoute(snapshot);
    const scopeKey = stRepairScopeKey(route);
    if (!scopeKey || scopeKey !== entry.scopeKey) {
      entry = null;
      return null;
    }
    const numRev = getNumericStSnapshotRevision(snapshot);
    if (numRev === null || numRev !== entry.revision) {
      entry = null;
      return null;
    }
    const latest = Array.isArray(snapshot?.messages) ? snapshot.messages.at(-1) : null;
    const latestSwipeId = Number.isSafeInteger(latest?.swipeId) ? latest.swipeId : 0;
    if (!latest || latest.role !== 'assistant' || String(latest.messageId) !== entry.messageId || latestSwipeId !== entry.swipeId) {
      entry = null;
      return null;
    }
    if (snapshot?.generation?.state && snapshot.generation.state !== 'idle') {
      entry = null;
      return null;
    }
    return entry;
  }

  function getActiveForMessage(snapshot, messageId, { busy = false } = {}) {
    if (busy || !entry) return null;
    if (!reconcileWithSnapshot(snapshot)) return null;
    if (String(messageId) !== entry.messageId) return null;
    return entry;
  }

  return Object.freeze({
    clear,
    recordFromReceipt,
    reconcileWithSnapshot,
    getActiveForMessage,
    peek: () => entry
  });
}

export async function reconcileLostStVariableRepair({ readSnapshot, route, target }) {
  const latestSnap = await readSnapshot(route);
  const binding = getStRepairRoute(latestSnap);
  if (!binding || stRepairScopeKey(binding) !== stRepairScopeKey(route) ||
      Object.entries(binding).some(([key, value]) => latestSnap[key] !== undefined && latestSnap[key] !== value)) {
    return { snapshot: null, applied: false, samePendingOp: false,
      notice: '没能核对原存档和分支。请回到原档确认数值，不要重复提交。' };
  }
  const latest = Array.isArray(latestSnap?.messages) ? latestSnap.messages.at(-1) : null;
  const revision = getNumericStSnapshotRevision(latestSnap);
  const sameTarget = latest?.role === 'assistant' && latest.messageId === target.messageId &&
    (latest.swipeId ?? 0) === target.swipeId;
  const update = latest?.variableUpdate;
  const applied = Boolean(
    sameTarget && revision !== null && revision > target.expectedRevision && update?.status === 'applied' &&
    update.saveState === 'saved' && update.repair?.operationId === target.operationId
  );
  const nextTarget = latestSnap?.stShellState?.variableRepair || null;
  const samePendingOp = Boolean(
    sameTarget && revision === target.expectedRevision && nextTarget &&
    nextTarget.messageId === target.messageId && nextTarget.swipeId === target.swipeId &&
    nextTarget.operationId === target.operationId && nextTarget.expectedRevision === target.expectedRevision
  );
  return {
    snapshot: latestSnap,
    applied,
    samePendingOp,
    notice: applied
      ? '已核实：这次状态数值修改已保存到存档（因未收到确认回执，暂不提供一键撤销）'
      : samePendingOp
        ? '暂时没查到这次修改。请保留输入，稍后核对原档，不要重复提交。'
        : '已刷新当前存档，请核对最新状态数值后再决定是否修改'
  };
}

export function formatStVariableUpdateBadge(variableUpdate) {
  if (!variableUpdate || typeof variableUpdate !== 'object') return null;
  const changes = Number(variableUpdate.changes || 0);
  const repair = variableUpdate.repair && typeof variableUpdate.repair === 'object' ? variableUpdate.repair : null;
  const baselineLabel = repair?.baseline === 'settlement'
    ? '整楼重算'
    : repair?.baseline === 'legacy'
      ? '旧档手动纠偏'
      : repair?.baseline === 'current'
        ? '手动修复'
        : '';
  if (variableUpdate.status === 'failed') {
    const issues = new Set();
    if (Array.isArray(variableUpdate.issues)) {
      for (const item of variableUpdate.issues) {
        const reason = stVariableIssue(typeof item === 'string' ? item : item?.code);
        if (reason) issues.add(reason);
      }
    }
    const partial = changes > 0 ? '，已执行 ' + changes + ' 次改动' : '';
    const details = issues.size ? [...issues].join('；') : '部分数值未能更新';
    return {
      kind: 'failed',
      text: '正文已保存' + partial + '。' + details + '。请核对当前数值；若本楼有“仅修变量”，可单独修正，不用重发正文。'
    };
  }
  if (variableUpdate.status === 'applied') {
    if (repair) {
      return {
        kind: 'applied',
        repaired: true,
        text: `变量已修复（${baselineLabel || '已应用'}${changes > 0 ? ` · ${changes} 项` : ''}）`
      };
    }
    if (changes > 0) {
      return {
        kind: 'applied',
        repaired: false,
        text: `变量已更新（${changes} 项）`
      };
    }
  }
  return null;
}
