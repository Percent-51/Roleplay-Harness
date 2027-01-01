import { isDeepStrictEqual } from 'node:util';
import { applyLedgerChanges } from '../work-package/ledger-and-ui.mjs';

const numeric = value => Number.isFinite(value) ||
  (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value)));

// 主持只辨认需要核对的物资，不接收余额或幕后字段，也没有改账权。
export function visibleCostFields(work) {
  return Object.fromEntries(Object.entries(work?.ledger?.fields ?? {})
    .filter(([, def]) => def.mode === 'hard' && def.type === 'number' && def.visibility !== 'world_only')
    .map(([key, def]) => [key, def.label]));
}

// 单张回执内同一键可能先减再设回原值，以首尾净额为准。
export function spentMaterial(changes, key) {
  const first = changes.find(c => c.key === key);
  return first && changes.findLast(c => c.key === key).after < first.before;
}

export function missingCosts(keys, verdict, changes, snapshot = {}) {
  if (!keys.length || !['succeed', 'partial'].includes(verdict?.outcome)) return [];
  return keys.filter(key => {
    const single = Object.hasOwn(verdict, 'ledgerChanges');
    const item = verdict.ledgerChanges?.[key];
    const delta = single ? item?.add : verdict.ledgerDelta?.[key];
    const unused = single ? delta === 0 && Object.keys(item).length === 1
      : numeric(delta) && Number(delta) === 0 && !Object.hasOwn(verdict.ledgerSet ?? {}, key);
    if (unused) return false;
    // 纠正前检查有没有报，交稿前只看实际扣到的账。
    if (changes) return !spentMaterial(changes, key);
    if (numeric(delta) && Number(delta) < 0) return false;
    const before = single ? snapshot[key] : verdict.ledgerBefore?.[key], after = single ? item?.set : verdict.ledgerSet?.[key];
    return !(numeric(before) && numeric(after) && Number(after) < Number(before));
  });
}

const legacyKeys = ['ledgerDelta', 'ledgerSet', 'ledgerBefore'];

// 同一处解读模型协议；不改变动作/面板、旧档及已执行回执的形状。
function readProposal(work, proposal, snapshot) {
  const rejected = [];
  const fields = name => {
    if (!Object.hasOwn(proposal, name)) return {};
    const value = proposal[name];
    if (value && typeof value === 'object' && !Array.isArray(value)) return { ...value };
    rejected.push({ op: name, code: 'LEDGER_MAP_INVALID', message: `${name} 须为字段对象` });
    return {};
  };
  if (!Object.hasOwn(proposal, 'ledgerChanges')) {
    return { delta: fields('ledgerDelta'), set: fields('ledgerSet'), starting: fields('ledgerBefore'), rejected };
  }
  const delta = Object.create(null), set = Object.create(null), starting = Object.create(null);
  if (legacyKeys.some(name => Object.hasOwn(proposal, name))) {
    rejected.push({ code: 'LEDGER_PROTOCOL_MIXED', message: '同一笔不能混用新旧硬账提案' });
  }
  for (const [key, item] of Object.entries(fields('ledgerChanges'))) {
    const ops = item && typeof item === 'object' && !Array.isArray(item) ? Object.keys(item) : [];
    if (ops.length !== 1 || !['add', 'set'].includes(ops[0])) {
      rejected.push({ key, code: 'LEDGER_OPERATION_INVALID', message: '每个字段只报一个 add 或 set' });
      continue;
    }
    const op = ops[0], value = item[op], def = work?.ledger?.fields?.[key];
    if (!def || !Object.hasOwn(snapshot, key)) {
      rejected.push({ key, op, code: 'UNKNOWN_LEDGER_FIELD', message: '字段不在本轮硬账快照中' });
      continue;
    }
    const valid = op === 'add' || def.type === 'number' ? Number.isFinite(value)
      : def.type === 'json' ? value !== null && typeof value === 'object' : typeof value === def.type;
    if (!valid) {
      rejected.push({ key, op, code: 'LEDGER_VALUE_INVALID', message: '变更值与硬账字段类型不符' });
      continue;
    }
    if (op === 'add') delta[key] = value;
    else set[key] = value;
    starting[key] = snapshot[key];
  }
  return { delta, set, starting, rejected };
}

export function validTerms(work, minute, dueMinute, resourceDelta) {
  if (dueMinute != null && (!Number.isSafeInteger(dueMinute) || dueMinute <= minute)) return false;
  if (!resourceDelta || typeof resourceDelta !== 'object' || Array.isArray(resourceDelta)) return false;
  return Object.entries(resourceDelta).every(([key, amount]) => {
    const field = work?.ledger?.fields?.[key];
    return field?.mode === 'hard' && field.type === 'number' && field.visibility !== 'world_only'
      && Number.isFinite(amount) && amount !== 0;
  });
}

export function ledgerProposalIssue(work, proposal, snapshot) {
  if (!proposal) return null;
  const { delta, set, rejected } = readProposal(work, proposal, snapshot);
  if (Object.hasOwn(proposal, 'ledgerChanges') && rejected.length) return rejected[0];
  const key = Object.keys(delta).find(k => Object.hasOwn(set, k));
  return key === undefined ? null : { key, message: '同键重复报了差值和终值' };
}

/** 已落盘的 UI 回执与刚执行的作品动作先行，剩下的判官提议是一笔事务。 */
export function applyArbiterLedger(work, ledger, proposal, settledUiFacts, currentReceipts = [], { unconfirmedTrade = false, deniedCosts = null, deniedActionFields = null, snapshot = ledger } = {}) {
  const { delta, set, starting, rejected } = readProposal(work, proposal, snapshot);
  const keys = new Set([...Object.keys(delta), ...Object.keys(set)]);
  for (const [key, value] of Object.entries(starting)) {
    const def = work.ledger.fields[key];
    if (def?.type === 'number' && numeric(value)) starting[key] = Number(value);
    if (!keys.has(key) && (!Object.hasOwn(ledger, key) || !isDeepStrictEqual(starting[key], ledger[key]))) {
      rejected.push({ key, op: 'before', code: 'LEDGER_BEFORE_MISMATCH', message: '提议前提与当前账本不符' });
    }
  }
  for (const key of keys) {
    const def = work.ledger.fields[key], op = Object.hasOwn(set, key) ? 'set' : 'delta';
    const hasBefore = Object.hasOwn(starting, key);
    if (def?.mode === 'ai') {
      rejected.push({ key, op, code: 'LEDGER_ANALYZER_REQUIRED', message: '分析字段须通过归属岗位的 aiStateUpdates 更新' });
      continue;
    } else if (op === 'set' && Object.hasOwn(delta, key)) {
      rejected.push({ key, op, code: 'LEDGER_OPERATION_CONFLICT', message: '同一字段不能同时报差值与终值' });
      continue;
    }
    const value = op === 'set' ? set[key] : delta[key];
    if ((def?.type === 'number' && !numeric(value)) ||
        (def?.type === 'boolean' && op === 'set' && typeof value !== 'boolean')) {
      rejected.push({ key, op, code: 'LEDGER_VALUE_INVALID', message: '变更值与硬账字段类型不符' });
      continue;
    }
    const changes = [];
    // 面板同一笔可以先 delta 后 set。按每张回执的净额核对，不能把中间步骤当成交付。
    for (const receipt of [...settledUiFacts, ...currentReceipts]) {
      const rows = receipt.changes.filter(c => c.key === key);
      if (rows.length) changes.push({ before: rows[0].before, after: rows.at(-1).after });
    }
    if (changes.length > 1) changes.push({ before: changes[0].before, after: changes.at(-1).after });
    const target = def?.type === 'number' ? Number(set[key]) : set[key];
    const echo = changes.some(({ before, after }) => (!hasBefore || isDeepStrictEqual(starting[key], before)
      || (Object.hasOwn(proposal, 'ledgerChanges') && isDeepStrictEqual(starting[key], after))) &&
      (op === 'set' ? isDeepStrictEqual(after, target)
        : Number.isFinite(before) && Number.isFinite(after) && after - before === Number(delta[key])));
    if (echo) {
      delete delta[key]; delete set[key];
      keys.delete(key);
    } else if (def?.actionOnly) {
      rejected.push({ key, op, code: 'LEDGER_ACTION_REQUIRED', message: '该字段只能由作品动作结算' });
    } else if (deniedActionFields?.has(key)) {
      rejected.push({ key, op, code: 'ACTION_NOT_APPROVED', message: '未批准即时扣付，不能另行改写动作涉及的账目' });
    } else if (deniedCosts?.[key] < 0 && (op === 'set' ? target < ledger[key] : Number(delta[key]) < 0)) {
      rejected.push({ key, op, code: 'ACTION_NOT_APPROVED', message: '未获批的应对动作不能由判官代扣材料' });
    } else if (unconfirmedTrade) {
      rejected.push({ key, op, code: 'TRADE_UNCONFIRMED', message: '当事人尚未接受玩家提出的交易条件' });
    } else if (op === 'set' && def?.type === 'number' && !hasBefore) {
      rejected.push({ key, op, code: 'LEDGER_BEFORE_REQUIRED', message: '数值绝对变更缺少起点' });
    } else if (hasBefore && !isDeepStrictEqual(starting[key], ledger[key])) {
      rejected.push({ key, op, code: 'LEDGER_BEFORE_MISMATCH', message: '提议起点与当前账本不符' });
    } else if (currentReceipts.some(receipt => receipt.changes.some(c => c.key === key))) {
      rejected.push({ key, op, code: 'LEDGER_ACTION_CONFLICT', message: '该字段已由本轮动作结算，提议与回执不一致' });
    }
  }
  const applied = rejected.length ? { ok: false, changes: [], rejected, ledger } : applyLedgerChanges(work, ledger, { delta, set });
  if (!applied.ok) {
    const invalid = new Set(applied.rejected.map(r => r.key));
    for (const key of keys) if (!invalid.has(key)) applied.rejected.push({ key, code: 'LEDGER_BATCH_REJECTED', message: '同笔变更未通过，此项未执行' });
  }
  return applied;
}

/** 只读回执：不透传失败原文或模型提案，字段可见域取自作品。 */
export function hardLedgerReceipt(work, ledger, role, changes = [], rejected = [], pendingOffers = []) {
  const current = Object.create(null), fields = Object.create(null);
  for (const [key, field] of Object.entries(work?.ledger?.fields ?? {})) {
    if (field.mode !== 'hard' || !Object.hasOwn(ledger ?? {}, key)) continue;
    if (role === 'actor' && field.visibility !== 'public') continue;
    if (role === 'narrator' && field.visibility === 'world_only') continue;
    current[key] = ledger[key];
    fields[key] = { label: field.label, ...(field.unit ? { unit: field.unit } : {}) };
  }
  const showOffers = role !== 'actor' && pendingOffers.length > 0;
  if (!Object.keys(current).length && !showOffers) return undefined;
  const visible = row => Object.hasOwn(current, row.key);
  const applied = changes.filter(visible).map(({ key, before, after }) => ({ key, before, after }));
  const refused = rejected.filter(visible).map(({ key, code }) => ({ key, code }));
  if (rejected.length && !refused.length && role !== 'actor') refused.push({ code: 'EFFECT_NOT_APPLIED' });
  return { current, fields, ...(role !== 'actor' || applied.length ? { changes: applied } : {}),
    ...(showOffers ? { pendingOffers } : {}), ...(refused.length ? { rejected: refused } : {}) };
}
