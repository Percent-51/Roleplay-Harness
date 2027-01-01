import { clone, failure, object } from './protocol.mjs';
import { assertDeclaredSettlementFields } from './settlement-failure.mjs';
import { allowsMemberUpdates, firstMissingMember, isOrdinaryScalar, normalizeSettlementDelta, proposesOnlyNewRecords } from './settlement-normalize.mjs';
import { assertRemovalCorrection, checkRewrappedMembers, correctionScope, recordSource, replacesRoot,
  witnessedTurnReplacements } from './settlement-patch-evidence.mjs';
import { collectAuthorStateRules } from './author-state-rules.mjs';
import { parseAuthorArithmeticRules, executeAuthorArithmetic } from './author-arithmetic.mjs';
import { declaredFormulasEnabled, executeDeclaredFormulas, extractDeclaredFormulas } from './declared-formulas.mjs';
import { isDeepStrictEqual } from 'node:util';
import { applyStateDelta } from './pack.mjs';
import { settlementBlockOwner } from './author-settlement.mjs';

/** Only independent, declared set/add fields may be retained; author protocols remain atomic. */
export function partitionSettlementDelta({ pack, previousState, delta, arithmetic, finalAttempt }) {
  if (!object(delta) || pack.authorState?.enabled || declaredFormulasEnabled(pack)) return { validDelta: delta, fieldFailures: [] };
  assertDeclaredSettlementFields(pack, delta);
  const validDelta = {}, fieldFailures = [];
  for (const [field, operation] of Object.entries(delta)) {
    try { applyStateDelta(pack.stateSchema, previousState, { [field]: operation }); validDelta[field] = clone(operation); }
    catch (error) {
      if (!['STATE_INVALID', 'ST_MVU_SCHEMA_VALIDATION'].includes(error.code)) throw error;
      fieldFailures.push({ field, code: error.code, message: error.message, current: clone(previousState[field]),
        proposed: clone(operation), allowed: clone(pack.stateSchema[field]) });
    }
  }
  if (fieldFailures.length && arithmetic?.records.length) {
    const rejected = new Set(fieldFailures.map(row => row.field));
    const supportedTargets = new Set(arithmetic.records.filter(row => row.action === 'filled' && !rejected.has(row.trigger.field))
      .map(row => row.target));
    for (const { action, reason, target, trigger } of arithmetic.records) {
      // A rejected trigger must not leave a charge unless another valid rule produced it.
      if (action === 'filled' && !supportedTargets.has(target)) delete validDelta[target];
      if (!rejected.has(target)) continue;
      // A computed value has no model-supplied operation to correct. An explicit
      // proposal can still be repaired once, but the period cannot advance alone.
      if (action === 'filled' || finalAttempt && (action === 'conflict' || reason === 'model_matches'))
        throw failure('STATE_INVALID', '本轮变化与关联计算无法一起记入，整笔未提交',
          { fields: [trigger.field, target], reason: 'arithmetic-dependent-update' });
    }
  }
  return { validDelta, fieldFailures };
}

/** Check the wire shape before combining fields. An array spread would otherwise turn [] into {}. */
export function prepareSettlementFields(pack, result, correction) {
  if (!object(result)) throw failure('SETTLEMENT_INVALID', '结算结果结构无效');
  if (!Object.hasOwn(result, 'stateDelta')) return result;
  const delta = result.stateDelta;
  const repair = correction?.originalFailure.reason === 'field-validation';
  if (!object(delta) && (repair || !pack.settlementSchema))
    throw failure('STATE_DELTA_INVALID', '状态增量需要对象', { path: ['stateDelta'] });
  if (!repair) return result;
  assertDeclaredSettlementFields(pack, delta);
  const { fieldFailures, retainedStateDelta } = correction.originalFailure;
  const failed = new Set(fieldFailures.map(row => row.field));
  // Repeating an original shorthand or its retained set is not a second operation.
  const conflicts = Object.keys(delta).filter(key => {
    if (failed.has(key)) return false;
    if (!Object.hasOwn(retainedStateDelta, key)) return true;
    return !isDeepStrictEqual(delta[key], retainedStateDelta[key]) &&
      !isDeepStrictEqual(delta[key], correction.originalProposal.stateDelta[key]);
  });
  if (conflicts.length) throw failure('STATE_CORRECTION_INCOMPLETE', '修正时改动了其他状态，整笔未提交，请在原楼重新结算',
    { fields: conflicts, reason: 'correction-field-conflict' });
  // Revalidate omitted failures as failures, not as newly omitted inputs for author arithmetic.
  const restored = { ...delta, ...retainedStateDelta };
  for (const { field, proposed } of fieldFailures) if (!Object.hasOwn(delta, field)) restored[field] = proposed;
  return { ...result, stateDelta: restored };
}

/** AQ01 的工具串音不是剧情；有实际正文时仍保留作者原文，不增加生成重试。 */
export function assertDeliveredNarrative(text) {
  if (typeof text !== 'string' || !text.trim()) throw failure('WRITER_NARRATIVE_EMPTY', '主笔没有剧情正文，本轮未提交');
  const marker = /^\s*<tool calls skipped\b[^>]*>/iu;
  if (marker.test(text) && /^(?:let me load the skills\.?\s*)?$/iu.test(text.replace(marker, '').trim()))
    throw failure('WRITER_NARRATIVE_EMPTY', '主笔只返回工具加载说明，没有剧情正文，本轮未提交', { reason: 'tool-preamble-only' });
}

/** 定向纠偏可定位结构错误与有合法字段的局部值错误；作者协议与保存失败不重试。 */
export function settlementCorrectionFailure({ error, pack, result, request, stage, rejectedOperations }) {
  if (!Object.keys(pack.stateSchema).length) return;
  const code = error.code ?? error.name;
  const diagnostic = { code, message: error.message };
  if (code === 'STATE_DELTA_INVALID' && ['panel-object-rows', 'panel-additive-evidence'].includes(error.reason))
    return { ...diagnostic, reason: error.reason, problems: error.problems };
  if (code === 'DECLARED_FORMULA_CONFLICT' && stage === 'preparation') {
    const { ownedFields, periodicFields } = extractDeclaredFormulas(pack);
    return { ...diagnostic, reason: 'formula-business-conflict', conflicts: clone(error.conflicts),
      computedFields: ownedFields.filter(key => !periodicFields.includes(key) && Object.hasOwn(result.stateDelta, key)) };
  }
  if (code === 'STATE_DELTA_PARTIAL') return { ...diagnostic, reason: 'field-validation',
    retainedStateDelta: clone(error.validDelta), fieldFailures: clone(error.fieldFailures) };
  if (stage === 'model' && code === 'SyntaxError' && typeof error.settlementResponse === 'string')
    return { ...diagnostic, reason: 'invalid-json', response: error.settlementResponse,
      ...(error.finishReason === undefined ? {} : { finishReason: error.finishReason }),
      ...(error.completionTokens === undefined ? {} : { completionTokens: error.completionTokens }) };
  if (code === 'STATE_DELTA_REJECTED' && error.fieldRejections?.length) {
    const roots = request.outputSchema.schema.properties ?? {};
    const outputFields = error.fieldRejections.filter(({ field, candidatePaths }) => field !== 'stateDelta' &&
      !candidatePaths.length && Object.hasOwn(roots, field) && (!Object.hasOwn(result, field) ||
        isDeepStrictEqual(result[field], result.stateDelta[field]))).map(row => row.field);
    return { ...diagnostic, reason: error.reason, rejectedFields: clone(error.rejectedFields), fieldRejections: clone(error.fieldRejections),
      ...(outputFields.length && { outputFields }) };
  }
  if (code === 'SETTLEMENT_STRUCTURE_REJECTED') return { ...diagnostic, reason: error.reason, path: error.path };
  if (code === 'STATE_DELTA_INVALID' && error.reason === 'operation-shape') {
    const issue = rejectedOperations?.find(row => row.keys && row.keys[0] === error.field);
    if (issue || rejectedOperations?.some(row => row.keys && (row.expectedType || row.kind === 'incomplete-member-object'))) {
      const problems = rejectedOperations.filter(row => row.keys).map(({ keys, kind, reason, expectedType, requiredSiblingKeys }) => ({
        path: ['stateDelta', ...keys], reason: kind, message: reason,
        ...(expectedType ? { expectedType } : {}), ...(requiredSiblingKeys ? { requiredSiblingKeys } : {}),
      }));
      if (issue) return { code, message: issue.reason, reason: issue.kind, path: ['stateDelta', ...issue.keys], problems };
      return { ...diagnostic, reason: error.reason, path: ['stateDelta', error.field], problems };
    }
  }
  if (code === 'STATE_DELTA_INVALID' && (error.reason === 'operation-shape' || !object(result?.stateDelta)))
    return { ...diagnostic, reason: error.reason ?? 'stateDelta-must-be-object',
      path: error.field === undefined ? ['stateDelta'] : ['stateDelta', error.field] };
  if (code === 'SETTLEMENT_INVALID' || code === 'OPTION_CATALOG_INVALID') {
    if (!object(result)) return { ...diagnostic, reason: 'root-must-be-object', path: [] };
    const allowed = Object.keys(request.outputSchema.schema.properties ?? {});
    // advance是原store的旧入口，仍按其原合同接受，不将它当未声明根键。
    const misplaced = Object.keys(result).filter(key => !allowed.includes(key) && key !== 'advance');
    if (misplaced.length) {
      const writable = request.outputSchema.schema.properties?.stateDelta?.properties ?? {};
      const stateFields = !pack.settlementSchema && !settlementBlockOwner(pack)
        ? misplaced.filter(key => Object.hasOwn(writable, key)) : [];
      const openObjectSets = stateFields.filter(key => (writable[key].anyOf ?? [writable[key]]).some(branch =>
        branch.required?.includes('set') && isDeepStrictEqual(branch.properties?.set, { type: 'object' })));
      return { ...diagnostic, reason: 'undeclared-output-fields', rejectedFields: misplaced, path: [],
        ...(openObjectSets.length && { openObjectSets }),
        ...(stateFields.length && { stateFields }) };
    }
    const optionsKey = allowed.includes('optionIds') ? 'optionIds' : 'options';
    if (allowed.includes(optionsKey) && !Array.isArray(result[optionsKey])) return { ...diagnostic, reason: 'missing-options-array', path: [optionsKey] };
  }
  if (code === 'ST_MVU_SCHEMA_VALIDATION' && object(result?.stateDelta)) {
    const problems = [];
    const visit = (value, schema, path) => {
      if (!object(value) || schema?.type !== 'object') return;
      for (const key of schema.required ?? []) if (!Object.hasOwn(value, key))
        problems.push({ reason: 'missing-required-member', path: [...path, key] });
      for (const [key, member] of Object.entries(value)) {
        if (schema.additionalProperties === false && !Object.hasOwn(schema.properties ?? {}, key))
          problems.push({ reason: 'undeclared-member', path: [...path, key] });
        else visit(member, schema.properties?.[key], [...path, key]);
      }
    };
    const merge = settlementBlockOwner(pack) === 'merge';
    for (const [key, operation] of Object.entries(result.stateDelta))
      visit(merge ? operation : operation?.set, pack.stateSchema[key]?.schema,
        ['stateDelta', key, ...(merge ? [] : ['set'])]);
    if (problems.length) return { ...diagnostic, reason: 'nested-structure', problems };
  }
}

/** 结构修正不是放弃整笔更新；原声明键与错层键所属根必须仍有提案。 */
export function assertCorrectionRetainsUpdates({ original, corrected, pack, previousState, diagnostic, arrayPaths, requiredRoots,
  objectSets, setSpans, scope, normalizedDelta, delivery }) {
  for (const root of objectSets ?? []) {
    const before = previousState[root], first = original?.stateDelta?.[root];
    const after = normalizedDelta?.[root]?.set;
    if (!proposesOnlyNewRecords(pack, root, before, first) || replacesRoot(scope, root)) continue;
    if (Object.keys(before).some(key => !object(after) || !Object.hasOwn(after, key)))
      throw failure('STATE_CORRECTION_INCOMPLETE', '新增记录纠错缺少已有成员，整笔未提交，请在原楼补交完整对象',
        { fields: [root], path: ['stateDelta', root, 'set'], reason: 'correction-object-loss' });
  }
  for (const field of diagnostic.stateFields ?? []) {
    const candidate = corrected?.stateDelta?.[field], proposal = original[field], before = previousState[field];
    const exactSet = diagnostic.openObjectSets?.includes(field) && object(candidate) &&
      Object.hasOwn(candidate, 'set') && Object.keys(candidate).length === 1 &&
      proposesOnlyNewRecords(pack, field, before, proposal) && isDeepStrictEqual(candidate.set, { ...before, ...proposal });
    if (!Object.hasOwn(corrected?.stateDelta ?? {}, field) || (!exactSet && !isDeepStrictEqual(candidate, proposal)) ||
      Object.hasOwn(original.stateDelta ?? {}, field) && !isDeepStrictEqual(original.stateDelta[field], original[field]))
      throw failure('STATE_CORRECTION_INCOMPLETE', '纠正未按原操作交回错层的状态变量，整笔未提交',
        { fields: [field], path: ['stateDelta', field], reason: 'correction-dropped-updates' });
  }
  // 只保护原包已明确提出追加的路径。看最终整值，整根 set 亦不能绕过纠正权限。
  for (const path of arrayPaths ?? []) {
    const [, root, member] = path;
    const operation = normalizedDelta?.[root];
    const before = member === undefined ? previousState[root] : previousState[root]?.[member];
    const after = member === undefined ? operation?.set : operation?.set?.[member];
    if (Array.isArray(before) && (!Array.isArray(after) || after.length <= before.length || !isDeepStrictEqual(before, after.slice(0, before.length))))
      throw failure('STATE_CORRECTION_INCOMPLETE', '语法纠正未保留已提出的数组追加操作，请在原楼重新结算',
        { fields: [root], path, reason: 'correction-array-loss' });
  }
  // A broken response has no proposal to constrain the second attempt. Check
  // what would actually be lost, even if the parser saw no complete member.
  if (diagnostic.reason === 'invalid-json' && original === undefined && !pack.authorState?.enabled && !settlementBlockOwner(pack)) {
    for (const [root, operation] of Object.entries(corrected?.stateDelta ?? {})) {
      if (!object(operation?.set) || !allowsMemberUpdates(pack, pack.stateSchema[root])) continue;
      const before = previousState[root], after = normalizedDelta?.[root]?.set;
      const missing = firstMissingMember(before, after);
      if (!missing) continue;
      if (setSpans && Object.hasOwn(setSpans, root)) {
        const [start, end] = setSpans[root];
        const witnessed = JSON.parse(diagnostic.response.slice(start, end));
        if (isDeepStrictEqual(witnessed.set, after)) continue;
      }
      checkRewrappedMembers(scope, root, before, after, missing, { ...delivery, pack, previousState });
    }
  }
  const omitted = requiredRoots?.filter(key => !Object.hasOwn(corrected?.stateDelta ?? {}, key));
  if (omitted?.length) throw failure('STATE_CORRECTION_INCOMPLETE', '语法纠正遗漏已声明的变量，整笔未提交',
    { fields: omitted, reason: 'correction-dropped-updates' });
  const formulas = declaredFormulasEnabled(pack);
  const relocationOnly = formulas && diagnostic.reason === 'undeclared-output-fields' && object(original?.stateDelta) &&
    diagnostic.stateFields?.length > 0;
  const submittedEvents = formulas && Array.isArray(original?.formulaEvents);
  const originalEvents = submittedEvents ? original.formulaEvents : [];
  const events = corrected?.formulaEvents ?? [];
  // 补缺失的状态块不重开已交的事件列表。事件可换序，但不能复用同一次成交。
  const fillingDelta = submittedEvents && diagnostic.reason === 'missing-stateDelta';
  const retainEvents = relocationOnly || fillingDelta;
  const candidates = retainEvents ? [...events] : events;
  const droppedEvents = originalEvents.filter(event => {
    const index = candidates.findIndex(candidate => isDeepStrictEqual(candidate, event));
    if (index < 0) return true;
    if (retainEvents) candidates.splice(index, 1);
    return false;
  });
  if (droppedEvents.length) throw failure('STATE_CORRECTION_INCOMPLETE', '定向修正遗漏或改动了原周期事件，整笔未提交',
    { fields: droppedEvents.map(event => event?.field), reason: 'correction-dropped-updates' });
  if (fillingDelta && candidates.length) throw failure('STATE_CORRECTION_INCOMPLETE', '补交状态变化时新增了周期事件，整笔未提交',
    { fields: candidates.map(event => event.field), reason: 'correction-field-conflict' });
  if (relocationOnly) {
    // 错层各项已在上方逐项核准。对其余字段比较两次原始提案，不用公式填回后的值替代。
    const moved = new Set(diagnostic.stateFields);
    const before = original.stateDelta, after = corrected.stateDelta;
    const changed = Object.keys(before).filter(key => !moved.has(key) && !isDeepStrictEqual(before[key], after[key]));
    const added = Object.keys(after).filter(key => !moved.has(key) && !Object.hasOwn(before, key));
    if (changed.length || added.length || candidates.length)
      throw failure('STATE_CORRECTION_INCOMPLETE', '移层修正改动了原状态操作或新增周期事件，整笔未提交',
        { fields: [...changed, ...added, ...candidates.map(event => event.field)], reason: 'correction-field-conflict' });
  }
  if (diagnostic.reason === 'formula-business-conflict') {
    const conflicts = new Set(diagnostic.conflicts.flatMap(row => row.fields));
    const eventFields = new Set(diagnostic.conflicts.map(row => row.eventField));
    const missing = Object.keys(original.stateDelta).filter(key => !conflicts.has(key) && !diagnostic.computedFields.includes(key) &&
      !isDeepStrictEqual(original.stateDelta[key], corrected.stateDelta?.[key]));
    const newEvents = events.filter(event => !originalEvents.some(item => isDeepStrictEqual(item, event)));
    for (const key of eventFields) if (!newEvents.some(event => event.field === key && event.operation)) missing.push(key);
    if (missing.length || Object.keys(corrected.stateDelta).some(key => !Object.hasOwn(original.stateDelta, key) || conflicts.has(key)) ||
      newEvents.some(event => !event.operation || !eventFields.has(event.field)))
      throw failure('STATE_CORRECTION_INCOMPLETE', '跨周期纠偏须明确库存收支或纯周期计算，并保留其余变化与原事件',
        { fields: missing, reason: 'correction-dropped-updates' });
    return;
  }
  if (diagnostic.reason === 'panel-additive-evidence') for (const { path, count } of diagnostic.problems) {
    const [, root, member] = path;
    const rows = normalizedDelta?.[root]?.set?.[member];
    if (!Array.isArray(rows) || rows.length !== count) throw failure('STATE_CORRECTION_INCOMPLETE', '不能删去行动行绕过加项核对', { path });
  }
  if (!object(original?.stateDelta) || !Object.keys(original.stateDelta).length) return;
  const delta = corrected?.stateDelta;
  if (diagnostic.reason === 'panel-object-rows') for (const { path, count } of diagnostic.problems) {
    const [, root, member] = path;
    const items = normalizedDelta?.[root]?.set?.[member];
    if (!Array.isArray(items) || items.length !== count || !items.every(object))
      throw failure('STATE_CORRECTION_INCOMPLETE', '定向修正没有保留面板数组的对象行', { fields: [root], path });
  }
  const missing = Object.keys(original.stateDelta).filter(key => Object.hasOwn(pack.stateSchema, key) && !Object.hasOwn(delta ?? {}, key));
  const merge = settlementBlockOwner(pack) === 'merge';
  const valueAt = (value, path) => path.reduce((current, key) => current?.[key], value);
  const transferredRoots = new Set();
  for (const row of diagnostic.fieldRejections ?? []) {
    const operation = original.stateDelta[row.field];
    if (diagnostic.outputFields?.includes(row.field)) {
      if (!Object.hasOwn(corrected, row.field) || !isDeepStrictEqual(corrected[row.field], operation)) missing.push(row.field);
    } else if (row.candidatePaths.length) {
      const matches = row.candidatePaths.filter(([root, ...path]) => {
        const proposed = merge ? delta?.[root] : delta?.[root]?.set;
        const value = merge ? operation : object(operation) && Object.hasOwn(operation, 'set') ? operation.set :
          (typeof operation?.add === 'number' ? valueAt(previousState, [root, ...path]) + operation.add : undefined);
        return value !== undefined && isDeepStrictEqual(valueAt(proposed, path), value);
      });
      if (matches.length !== 1) missing.push(row.field);
    } else {
      // 无声明路径的错键只能核对模型更名后的同一操作，不能默默删除或猜宿主映射。
      const matches = Object.keys(delta ?? {}).filter(key => Object.hasOwn(pack.stateSchema, key) &&
        !Object.hasOwn(original.stateDelta, key) && !transferredRoots.has(key) && isDeepStrictEqual(delta[key], operation));
      if (matches.length === 1) transferredRoots.add(matches[0]);
      else missing.push(row.field);
    }
  }
  const onlyOutputFields = Object.keys(original.stateDelta).every(key => diagnostic.outputFields?.includes(key));
  if (!object(delta) || (!onlyOutputFields && !Object.keys(delta).length) || missing.length)
    throw failure('STATE_CORRECTION_INCOMPLETE', '定向修正省略了原更新字段，整笔未提交', { fields: missing,
      reason: 'correction-dropped-updates' });
}

// The request, not just the initial state, must unambiguously specify a single operation.
function wrapScalarSets(normalization, pack, previousState, outputSchema, correction) {
  const fields = outputSchema?.schema?.properties?.stateDelta?.properties;
  if (!fields || !object(normalization.delta) || normalization.rejected.length) return;
  const first = correction?.originalProposal?.stateDelta;
  if (correction) {
    // A format correction must stand on its own, without dropping or adding roots.
    const error = correction.originalFailure;
    if (error?.code !== 'STATE_DELTA_INVALID' || error.reason !== 'operation-shape' || !object(first) ||
        Object.keys(first).length !== Object.keys(normalization.delta).length ||
        Object.keys(first).some(key => !Object.hasOwn(normalization.delta, key))) return;
  }
  const changes = [];
  for (const [key, value] of Object.entries(normalization.delta)) {
    if (typeof value !== 'string' && typeof value !== 'boolean') continue;
    if (correction && first[key] !== value) return;
    const rule = pack.stateSchema[key];
    if (typeof value !== rule.type || !isOrdinaryScalar(pack, rule) || !Object.hasOwn(fields, key) ||
        !isDeepStrictEqual(fields[key], { type: 'object', required: ['set'], additionalProperties: false,
          properties: { set: { type: rule.type } } })) return;
    changes.push([key, { set: value }]);
  }
  if (!changes.length) return;
  const delta = { ...normalization.delta, ...Object.fromEntries(changes) };
  try { applyStateDelta(pack.stateSchema, previousState, delta); }
  catch (error) {
    // Keep the original first error and the complete correction when any other operation is unresolved.
    if (['STATE_DELTA_INVALID', 'STATE_INVALID', 'ST_MVU_SCHEMA_VALIDATION'].includes(error.code)) return;
    throw error;
  }
  normalization.delta = delta;
  for (const [key] of changes) normalization.repairs.push({ path: `/stateDelta/${key}`, kind: 'wrap-scalar-set' });
}

/** 消费方在原校验之前落盘 evidence，只将 result 交给原 store。 */
export function prepareAuthorArithmeticSettlement({ result, pack, previousState, turn, correction, outputSchema,
  submitted, userName, enabled = false, requireStateDelta = false }) {
  const owner = settlementBlockOwner(pack);
  if ((requireStateDelta || owner === 'mainModel') && object(result) && !Object.hasOwn(result, 'stateDelta'))
    throw failure('SETTLEMENT_STRUCTURE_REJECTED', '结算响应缺少必填stateDelta，整笔未提交',
      { reason: 'missing-stateDelta', path: ['stateDelta'] });
  if (owner === 'mainModel' && (!object(result?.stateDelta) || Object.keys(result.stateDelta).length))
    throw failure('STATE_DELTA_INVALID', '本楼原表只由主笔更新，后台必须提交空对象 stateDelta: {}',
      { reason: 'main-model-only', path: ['stateDelta'] });
  assertDeclaredSettlementFields(pack, result?.stateDelta);
  const originalDelta = clone(result?.stateDelta);
  const protocolOwned = owner === 'mainModel' || pack.authorState?.enabled && ['MVU', 'merge'].includes(pack.authorState.protocol);
  const scope = !enabled && correction ? correctionScope(pack, turn, correction) : undefined;
  const removals = !enabled && correction?.removalEvidence;
  if (removals) assertRemovalCorrection({ pack, userName, turn, submitted, previousState, proof: removals,
    first: correction.originalProposal.stateDelta, delta: originalDelta });
  const proof = !enabled && correction?.recordEvidence;
  if (proof) for (const [root, member] of proof.paths) {
    const update = originalDelta?.[root];
    if (!Object.hasOwn(update?.set ?? update ?? {}, member))
      throw failure('STATE_CORRECTION_INCOMPLETE', '纠正遗漏了已核实的记录，整笔未提交', {
        fields: [root], path: ['stateDelta', root, member], reason: 'correction-dropped-updates' });
  }
  const records = proof && recordSource({ pack, turn, submitted, previousState, ...proof }) === proof.entryId ? proof : undefined;
  const normalization = protocolOwned
    ? { delta: result?.stateDelta, repairs: [], rejected: [] }
    : normalizeSettlementDelta({ delta: result?.stateDelta, stateSchema: pack.stateSchema, previousState, pack, scope,
      recheck: !pack.authorState?.enabled && correction?.originalProposal &&
        correction.originalFailure?.reason !== 'field-validation' ? { first: correction.originalProposal.stateDelta, turn, records, removals } : undefined,
      initialTurn: !enabled && !correction ? turn : undefined });
  if (!enabled && !correction && !pack.authorState?.enabled && pack.stCompatibility && normalization.rejected.length &&
      Object.keys(originalDelta).every(key => allowsMemberUpdates(pack, pack.stateSchema[key]))) {
    const changes = witnessedTurnReplacements({ pack, turn, submitted, userName, previousState, first: originalDelta, normalization });
    if (changes) {
      normalization.delta = { ...normalization.delta };
      for (const { root, value, entryId, paths } of changes) {
        normalization.delta[root] = { set: value };
        normalization.repairs.push({ path: `/stateDelta/${root}`, kind: 'preserve-witnessed-leaves', entryId, paths });
      }
      normalization.rejected = [];
    }
  }
  if (!enabled && !protocolOwned) wrapScalarSets(normalization, pack, previousState, outputSchema, correction);
  if (declaredFormulasEnabled(pack) && object(result)) {
    const computed = executeDeclaredFormulas({ pack, previousState, delta: normalization.delta, events: result.formulaEvents });
    const { formulaEvents, ...remaining } = result;
    return { result: { ...remaining, stateDelta: computed.delta }, evidence: { enabled: true,
      normalized: normalization.repairs.length > 0, originalDelta, normalizedDelta: clone(normalization.delta),
      finalDelta: clone(computed.delta), normalizationScope: 'applied',
      normalization: { repairs: normalization.repairs, rejected: normalization.rejected }, declaredFormulas: computed } };
  }
  const variableUpdateRules = pack.variableUpdateRules?.filter(row => row.enabled !== false && !row.disabled && !row.disable);
  const parsed = parseAuthorArithmeticRules({ rules: collectAuthorStateRules({ ...pack, variableUpdateRules }), stateSchema: pack.stateSchema });
  const arithmetic = executeAuthorArithmetic({ rules: parsed.rules, delta: normalization.delta, stateSchema: pack.stateSchema,
    previousState, enabled: enabled && !protocolOwned });
  if (enabled && protocolOwned) for (const record of arithmetic.records) record.reason = 'author_protocol_owned';
  const prepared = object(result) && arithmetic.delta !== result.stateDelta ? { ...result, stateDelta: arithmetic.delta } : result;
  return { result: prepared, correctionScope: scope, evidence: { enabled, normalized: normalization.repairs.length > 0,
    originalDelta, normalizedDelta: clone(normalization.delta), finalDelta: clone(arithmetic.delta),
    normalizationScope: protocolOwned ? 'skipped-author-protocol' : 'applied',
    normalization: { repairs: normalization.repairs, rejected: normalization.rejected },
    arithmetic: { rules: parsed.rules, rejected: parsed.rejected, records: arithmetic.records } } };
}
