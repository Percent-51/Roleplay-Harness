import { actionCollections } from './action-sources.mjs';
import { clone, object } from './protocol.mjs';
import { confirmedAddition, confirmedMemberChange, confirmedCorrectionMember, checkRewrappedMembers, matchesWrittenAdditions,
  confirmedLeafReplacements, confirmedNumericAdds, writtenOperations } from './settlement-patch-evidence.mjs';

const valueType = value => value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
function ordinary(pack, rule) {
  return !rule.schema && !rule.schemaInferred && !rule.readonly &&
    !pack.authorState?.protocol && !pack.authorSettlement?.stateProtocol && !pack.settlementSchema &&
    pack.declaredFormulas !== 'on' && pack.declaredOwners !== 'on';
}

export function allowsMemberUpdates(pack, rule) {
  return rule.type === 'object' && ordinary(pack, rule);
}

// Shape alone never establishes permission to insert a record.
export function proposesOnlyNewRecords(pack, field, before, proposal) {
  const rule = pack.stateSchema[field];
  if (!rule || !allowsMemberUpdates(pack, rule) || pack.authorState?.enabled ||
      !object(before) || !object(proposal)) return false;
  const entries = Object.entries(proposal);
  const reserved = key => ['set', 'add', 'append', 'merge', '__proto__', 'constructor', 'prototype'].includes(key);
  return entries.length > 0 && entries.every(([name, record]) => name.trim() && !reserved(name) &&
    !Object.hasOwn(before, name) && object(record) && Object.keys(record).length && !Object.keys(record).some(reserved));
}

export function isOrdinaryScalar(pack, rule) {
  return !pack.authorState?.enabled && ['string', 'number', 'integer', 'boolean'].includes(rule.type) && ordinary(pack, rule);
}
export function allowsAppend(pack, rule) {
  return rule.type === 'array' && ordinary(pack, rule);
}
const maxAppend = 128;
export const appendSchema = { type: 'object', required: ['append'], additionalProperties: false,
  properties: { append: { type: 'array', minItems: 1, maxItems: maxAppend } } };
function appendItems(before, operation) {
  if (!Array.isArray(before) || Object.keys(operation).length !== 1 || !Array.isArray(operation.append) ||
      !operation.append.length || operation.append.length > maxAppend) return;
  return before.concat(operation.append);
}

/**
 * 普通对象的简写路径是 stateDelta.<字段>.<已有成员>，与 <字段>.set 二选一。
 * 不存在第三种操作或中间容器；members 只有在原对象声明该成员时才是数据键。
 * 成员值本身含操作名时，简写会与旧协议的嵌套操作冲突，只提示整对象 set。
 */
export function memberUpdateSchema(state, canAppend = () => true) {
  const members = Object.entries(state).filter(([key, value]) => key !== 'set' && key !== 'add' &&
    !(object(value) && (Object.hasOwn(value, 'set') || Object.hasOwn(value, 'add'))));
  if (!members.length) return;
  return { type: 'object', minProperties: 1, additionalProperties: false,
    properties: Object.fromEntries(members.map(([key, value]) => [key, Array.isArray(value) && canAppend(key)
      ? { anyOf: [{ type: 'array' }, appendSchema] } : { type: valueType(value) }])) };
}
function matchesType(value, rule) {
  if (rule.type === 'integer') return Number.isSafeInteger(value);
  if (rule.type === 'number') return typeof value === 'number' && Number.isFinite(value);
  if (rule.type === 'enum') return rule.enum.includes(value);
  if (rule.type === 'any') return true;
  return valueType(value) === rule.type;
}
export function firstMissingMember(previous, proposed) {
  if (!object(previous) || !object(proposed)) return;
  for (const key of Object.keys(previous)) {
    if (!Object.hasOwn(proposed, key)) return [key];
    const nested = firstMissingMember(previous[key], proposed[key]);
    if (nested) return [key, ...nested];
  }
}

// An object with an add property may itself be author data. Only an attempt
// to replace an existing number with such an object needs numeric evidence.
function hasNumericAdd(before, proposal) {
  if (!object(proposal)) return false;
  if (typeof before === 'number') return Object.hasOwn(proposal, 'add');
  return object(before) && Object.keys(proposal).some(key => Object.hasOwn(before, key) &&
    hasNumericAdd(before[key], proposal[key]));
}

/**
 * Resolve member updates against the previous object. The original validator
 * still owns acceptance. New members require independent corroboration.
 */
export function normalizeSettlementDelta({ delta, stateSchema, previousState, pack, scope, initialTurn, recheck }) {
  const repairs = [], rejected = [];
  let normalized = delta;
  if (!object(delta)) return { delta, repairs, rejected };
  let choices, written;
  const turnEvidence = () => written ??= writtenOperations(pack, initialTurn ?? recheck?.turn) ?? false;
  const snapshotOnly = path => (choices ??= actionCollections(pack, previousState)).has(path);
  for (const [key, operation] of Object.entries(delta)) {
    const rule = stateSchema[key], path = `/stateDelta/${key}`;
    if (!rule) continue;
    if (object(operation) && Object.hasOwn(operation, 'set')) {
      const first = scope?.original?.[key] ?? recheck?.first?.[key], before = previousState[key];
      if (scope && proposesOnlyNewRecords(pack, key, before, first)) {
        const full = confirmedAddition(scope, key, before, operation);
        if (full) {
          if (normalized === delta) normalized = { ...delta };
          normalized[key] = clone(full);
          repairs.push({ path, kind: 'preserve-confirmed-add-siblings', preservedMembers: Object.keys(before), added: Object.keys(first) });
        }
      } else if (object(first) && !Object.hasOwn(first, 'set') &&
          allowsMemberUpdates(pack, rule) && object(before) && object(operation.set)) {
        // An unrelated error can cause a valid shorthand to be re-sent as a set.
        // Checking for loss needs no author protocol; repairing values still does.
        const missing = firstMissingMember(before, operation.set);
        if (missing) {
          const existing = !Object.hasOwn(first, 'add') && Object.keys(first).some(name => Object.hasOwn(before, name));
          if (scope || existing) checkRewrappedMembers(scope ?? turnEvidence(),
            key, before, operation.set, existing ? missing : undefined);
        }
      }
      if (!matchesType(operation.set, rule)) rejected.push({ path: `${path}/set`, kind: 'type-mismatch',
        reason: `声明 ${rule.type}，收到 ${valueType(operation.set)}；不转换值` });
      continue;
    }
    if (pack && allowsAppend(pack, rule) && object(operation) && Object.hasOwn(operation, 'append')) {
      if (snapshotOnly(key)) {
        rejected.push({ path, keys: [key], kind: 'action-snapshot', reason: '行动列表须用 set 提交本轮完整数组' });
        continue;
      }
      const next = appendItems(previousState[key], operation);
      if (!next) rejected.push({ path, kind: 'invalid-append', reason: 'append 只能单独提供 1–128 项数组' });
      else {
        if (normalized === delta) normalized = { ...delta };
        normalized[key] = { set: next };
        repairs.push({ path, kind: 'append', count: operation.append.length });
      }
      continue;
    }
    if (rule.type !== 'object') continue;
    if (!object(operation)) {
      rejected.push({ path, kind: 'object-operation-ambiguous', reason: '对象字段直接给标量、数组或 null，不能确定成员更新' });
      continue;
    }
    if (Object.hasOwn(operation, 'add')) continue;
    const before = previousState[key], keys = Object.keys(operation);
    if ((initialTurn || scope?.syntaxOnly) && proposesOnlyNewRecords(pack, key, before, operation) &&
        matchesWrittenAdditions(initialTurn ? turnEvidence() : scope, key, operation)) {
      if (normalized === delta) normalized = { ...delta };
      normalized[key] = { set: clone({ ...before, ...operation }) };
      repairs.push({ path, kind: initialTurn ? 'confirm-written-additions' : 'confirm-written-additions-after-invalid-json',
        preservedMembers: Object.keys(before), added: keys });
      continue;
    }
    if (!object(before)) {
      rejected.push({ path, kind: 'missing-object-baseline', reason: '没有旧对象，不能保留省略成员' });
      continue;
    }
    if (!keys.length || keys.some(member => !Object.hasOwn(before, member) && !Object.hasOwn(rule.schema?.properties ?? {}, member))) {
      rejected.push({ path, kind: 'unknown-object-members', reason: '缺外壳提案为空或含未知成员，不能确定是成员更新' });
      continue;
    }
    const numericAdd = pack && allowsMemberUpdates(pack, rule) && hasNumericAdd(before, operation);
    if (numericAdd && initialTurn) {
      const evidence = turnEvidence();
      const change = evidence && confirmedNumericAdds(evidence, key, before, operation);
      if (change) {
        if (normalized === delta) normalized = { ...delta };
        normalized[key] = { set: change.full };
        repairs.push({ path, kind: 'confirm-written-numeric-adds', changes: change.changes });
        continue;
      }
    }
    if (scope?.syntaxOnly && allowsMemberUpdates(pack, rule) &&
        keys.some(member => firstMissingMember(before[member], operation[member]))) {
      const change = confirmedLeafReplacements(scope, key, before, operation);
      if (change) {
        if (normalized === delta) normalized = { ...delta };
        normalized[key] = { set: change.full };
        repairs.push({ path, kind: 'confirm-written-leaves-after-invalid-json', paths: change.paths });
        continue;
      }
    }
    const value = clone(before), memberRepairs = [];
    let ambiguous = false;
    for (const member of keys) {
      const incoming = operation[member], memberPath = `${path}/${member}`;
      if (pack && allowsMemberUpdates(pack, rule) && Array.isArray(before[member]) && object(incoming) && Object.hasOwn(incoming, 'append')) {
        if (snapshotOnly(`${key}.${member}`)) {
          rejected.push({ path: memberPath, keys: [key, member], kind: 'action-snapshot', reason: '行动列表成员须直接提交本轮完整数组' });
          ambiguous = true;
          continue;
        }
        const next = appendItems(before[member], incoming);
        if (!next) {
          rejected.push({ path: memberPath, kind: 'invalid-append', reason: 'append 只能单独提供 1–128 项数组' });
          ambiguous = true;
        } else {
          value[member] = next;
          memberRepairs.push({ path: memberPath, kind: 'append', count: incoming.append.length });
        }
      } else if (object(incoming) && (Object.hasOwn(incoming, 'set') || Object.hasOwn(incoming, 'add'))) {
        const old = before[member];
        if (Object.keys(incoming).length !== 1 || !Object.hasOwn(incoming, 'set') || !Object.hasOwn(before, member) ||
          object(old) && (Object.hasOwn(old, 'set') || Object.hasOwn(old, 'add')) || valueType(incoming.set) !== valueType(old) ||
          pack && allowsMemberUpdates(pack, rule) && firstMissingMember(old, incoming.set)) {
          rejected.push({ path: memberPath, kind: 'nested-operation-ambiguous',
            ...(pack && allowsMemberUpdates(pack, rule) ? { keys: [key, member], expectedType: valueType(old) } : {}),
            reason: '只提升单层唯一 set、旧成员存在且类型匹配的操作；值对象、add 与不匹配类型不转换' });
          ambiguous = true;
        } else {
          value[member] = clone(incoming.set);
          memberRepairs.push({ path: memberPath, kind: 'lift-member-set', before: clone(incoming),
            after: clone(incoming.set), preservedMembers: [] });
        }
      } else if (pack && allowsMemberUpdates(pack, rule) && valueType(before[member]) !== valueType(incoming)) {
        rejected.push({ path: memberPath, keys: [key, member], expectedType: valueType(before[member]), kind: 'member-type-mismatch',
          reason: '成员简写须保持原类型；如需改变类型，请按原协议提交完整对象' });
        ambiguous = true;
      } else {
        const missing = firstMissingMember(before[member], incoming);
        const change = missing && pack && allowsMemberUpdates(pack, rule)
          ? confirmedCorrectionMember(recheck, key, member, before[member], operation) ??
            (scope && confirmedMemberChange(scope, key, member, before[member], incoming)) : undefined;
        if (change) {
          value[member] = clone(change.value);
          memberRepairs.push({ path: memberPath, ...change.repair });
        } else if (missing) {
          rejected.push({ path: memberPath, kind: 'incomplete-member-object',
            ...(pack && allowsMemberUpdates(pack, rule) ? { keys: [key, member, ...missing], requiredSiblingKeys: Object.keys(missing.slice(0, -1).reduce((v, k) => v[k], before[member])) } : {}),
            reason: '直写对象成员缺少此子键。按权威值保留未变子键，给该成员的完整对象；其他变化成员仍可直写，不必重交整个根字段' });
          ambiguous = true;
        } else value[member] = clone(incoming);
      }
    }
    if (ambiguous) continue;
    // A complete record used to bypass the missing-member guard and store
    // the operation object in a numeric slot. Never persist that fallback.
    if (numericAdd) {
      rejected.push({ path, kind: 'nested-operation-ambiguous', reason: '数值增量未获同楼终值确认，请交完整记录及绝对值' });
      continue;
    }
    const after = { set: value };
    if (normalized === delta) normalized = { ...delta };
    normalized[key] = after;
    repairs.push(...memberRepairs, { path, kind: 'wrap-object-set-preserve-members', before: clone(operation), after: clone(after),
      preservedMembers: Object.keys(before).filter(member => !Object.hasOwn(operation, member)) });
  }
  return { delta: normalized, repairs, rejected };
}
