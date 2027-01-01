import { clone, object } from './protocol.mjs';

const field = '[A-Za-z_][A-Za-z0-9_]*';
const numeric = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?$/u;
const escape = text => text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
const supportsNumber = rule => ['number', 'integer', 'string'].includes(rule?.type);

// 只判断支持本次绑定的原句。其他句里的随机事件、惩罚分支不应污染确定性规则。
export const formulaClauses = text => text.split(/[。！？\n]|\\n/u).map(clause => clause.trim()).filter(Boolean);
export const restrictedFormulaClause = clause =>
  /若|如果|假如|除非|概率|随机|可能|仅(?:在|当|限|适用|用于)|只(?:在|有|限|适用|用于)|限定|前提|视情况|禁止|不得|不能|无需|不允许|并非|不(?:再|应|是|进行)?(?:共同构成|构成|按|扣除|消耗|扣减|计算|更新|增加|加|适用|执行)/u.test(clause);

function affirmativeDeduction(text) {
  return [...text.matchAll(/扣除|消耗|减少|减去|扣减/gu)].some(match =>
    !/(?:不|不得|禁止|不能|无需)[\p{Script=Han}]{0,6}$/u.test(text.slice(Math.max(0, match.index - 10), match.index)));
}
const sourceOf = (row, snippet = row.text) => ({ entryId: row.entryId, source: row.source ?? 'worldbook', snippet });

function readNumber(value, schema) {
  if (!supportsNumber(schema)) return { reason: 'type_mismatch' };
  if (schema.type === 'string') {
    if (typeof value !== 'string') return { reason: 'type_mismatch' };
    if (!numeric.test(value.trim()) || !Number.isFinite(Number(value))) return { reason: 'unparseable' };
    return { number: Number(value) };
  }
  if (typeof value !== 'number' || !Number.isFinite(value) || schema.type === 'integer' && !Number.isSafeInteger(value))
    return { reason: 'type_mismatch' };
  return { number: value };
}

function triggerIn(text) {
  const match = text.match(new RegExp(`(${field})\\s*(?:增加|加)\\s*(\\d+(?:\\.\\d+)?)\\s*时`, 'u'));
  if (match) return { field: match[1], kind: 'increase', step: Number(match[2]), snippet: match[0] };
  const changed = text.match(new RegExp(`当\\s*(${field})\\s*(?:变化|改变)\\s*时`, 'u'));
  return changed && { field: changed[1], kind: 'changed', snippet: changed[0].replace(/^当\s*/u, '') };
}

function parseLiteral(row, stateSchema) {
  const trigger = triggerIn(row.text);
  if (!trigger) return { reason: 'unparseable', detail: '缺少可识别的字段变化触发' };
  if (!/^(?:当|每当|每)\s*$/u.test(row.text.slice(0, row.text.indexOf(trigger.snippet)).trim()))
    return { reason: 'unparseable', detail: '显式规则含其他未解析的前置条件' };
  const tail = row.text.slice(row.text.indexOf(trigger.snippet) + trigger.snippet.length)
    .replace(/^[，,:：\s]+/u, '').trim();
  const formula = tail.match(new RegExp(`^(${field})\\s*=\\s*(${field})\\s*([+*/-])\\s*(${field})[。.;；]?\\s*$`, 'u'));
  const action = tail.match(new RegExp(`^(${field})\\s*(减少|减去|扣减|增加)\\s*(${field})[。.;；]?\\s*$`, 'u'));
  if (!formula && !action) return { reason: 'unparseable', detail: '条件后没有完整的二元公式或字段增减动作' };
  const [target, left, operator, right] = formula ? formula.slice(1) :
    [action[1], action[1], action[2] === '增加' ? '+' : '-', action[3]];
  if (new Set([target, left, right]).size < 2) return { reason: 'unparseable', detail: '算术至少引用两个字段' };
  if (![target, left, right, trigger.field].every(key => Object.hasOwn(stateSchema, key)))
    return { reason: 'unparseable', detail: '公式或触发引用未声明字段' };
  if (![target, left, right, trigger.field].every(key => supportsNumber(stateSchema[key])))
    return { reason: 'type_mismatch', detail: '公式或触发字段不支持数值' };
  return { rule: { ruleId: `${row.entryId}:literal:${target}`, entryId: row.entryId, inferred: false,
    target, left, right, operator, trigger, formula: `${target} = ${left} ${operator} ${right}`,
    sources: [sourceOf(row)] } };
}

function fieldDefinitions(rows, stateSchema) {
  const definitions = new Map();
  for (const row of rows.filter(row => row.source === 'variableSchema')) {
    for (const line of row.text.split(/\r?\n/u)) {
      const match = line.match(new RegExp(`^\\s*-?\\s*(${field})\\s*[:：]\\s*(.+)$`, 'u'));
      if (!match || !Object.hasOwn(stateSchema, match[1])) continue;
      const key = match[1], description = match[2].trim();
      const definition = { key, description, ...sourceOf(row, line), fieldPath: `${row.entryId}.${key}` };
      const entries = definitions.get(key) ?? [];
      if (!entries.some(entry => entry.description === description && entry.fieldPath === definition.fieldPath)) entries.push(definition);
      definitions.set(key, entries);
    }
  }
  return definitions;
}

/** 显式公式与已批准的周期扣除跨来源子集；不执行作者脚本或任意表达式。 */
export function parseAuthorArithmeticRules({ rules, stateSchema }) {
  const executable = [], rejected = [];
  const rows = rules.filter(row => row.entryId && typeof row.text === 'string' && row.enabled !== false);
  for (const row of rules.filter(row => !row.entryId || typeof row.text !== 'string'))
    rejected.push({ entryId: row.entryId ?? null, reason: 'unparseable', detail: '缺少原文或来源坐标' });
  const definitions = fieldDefinitions(rows, stateSchema);
  for (const row of rows.filter(row => row.source !== 'variableSchema')) {
    const literal = parseLiteral(row, stateSchema);
    if (literal.rule) { executable.push(literal.rule); continue; }
    const trigger = triggerIn(row.text), bindings = [];
    const triggerClause = trigger && formulaClauses(row.text).find(clause => clause.includes(trigger.snippet));
    const periodic = trigger?.kind === 'increase' && trigger.step === 1 && Object.hasOwn(stateSchema, trigger.field) &&
      /扣除|消耗|减少|减去|扣减/u.test(triggerClause ?? '');
    const unconditional = periodic && affirmativeDeduction(triggerClause) && !restrictedFormulaClause(triggerClause);
    if (unconditional) {
      for (const [cost, entries] of definitions) {
        const costDefinition = entries.find(entry => /^(?:每日均|每日|日|每回合)(?:均)?(?:消耗|扣除|减少|减去|扣减)/u.test(entry.description));
        if (!costDefinition) continue;
        const period = costDefinition.description.match(/^(每日均|每日|日|每回合)(?:均)?(?:消耗|扣除|减少|减去|扣减)([\p{Script=Han}]+)[。.]?$/u);
        // 周期释义须完整且资源名精确，不从英文键名推导资源或周期。
        if (!period || !triggerClause.includes(period[2])) continue;
        const triggerDefinitions = definitions.get(trigger.field) ?? [];
        if (!triggerDefinitions.length || !triggerDefinitions.every(entry =>
          (period[1] === '每回合' ? /回合/u : /天|日/u).test(entry.description))) continue;
        const resource = period[2];
        for (const [target, targetEntries] of definitions) {
          if (target === cost || !targetEntries.some(entry => entry.description.includes(resource) && /库存|储备|剩余|残余|储量|余额|存量/u.test(entry.description))) continue;
          const targetKey = new RegExp(`(?<![\\w$.-])${escape(target)}(?![\\w$.-])`, 'u');
          const increment = new RegExp(`(?<![\\w$.-])${escape(trigger.field)}[）)]?\\s*(?:增加|加)\\s*1(?![\\d.])`, 'u');
          const bridges = [];
          for (const entry of rows) {
            if (entry.source === 'variableSchema' || !targetKey.test(entry.text) || !entry.text.includes(resource) || !increment.test(entry.text)) continue;
            const clauses = formulaClauses(entry.text);
            const periodClause = clauses.find(clause => increment.test(clause) && !restrictedFormulaClause(clause));
            const index = clauses.findIndex(clause => clause.includes(resource) && affirmativeDeduction(clause));
            if (index < 0) continue;
            const action = clauses[index], inventory = targetKey.test(action) ? action : clauses.slice(index + 1)
              .find(clause => /更新|同步|扣除|扣减/u.test(clause) && targetKey.test(clause));
            if (!inventory) continue;
            if (!periodClause || restrictedFormulaClause(action) || restrictedFormulaClause(inventory)) {
              rejected.push({ entryId: entry.entryId, periodic: true, reason: 'unparsed-bridge-condition', targets: [target],
                detail: '周期与库存的桥接分句含否定或未解析条件', sources: [sourceOf(entry, !periodClause
                  ? clauses.find(clause => increment.test(clause)) : restrictedFormulaClause(action) ? action : inventory)] });
              continue;
            }
            for (const clause of new Set([action, inventory, periodClause])) bridges.push(sourceOf(entry, clause));
          }
          if (!bridges.length) continue;
          const contradiction = new Set(entries.map(entry => entry.description)).size > 1 || new Set(targetEntries.map(entry => entry.description)).size > 1 ||
            new Set(triggerDefinitions.map(entry => entry.description)).size > 1;
          if (contradiction) {
            rejected.push({ entryId: row.entryId, periodic: true, reason: 'unparseable', detail: '同源字段释义相互矛盾',
              sources: [...entries, ...targetEntries, ...triggerDefinitions] });
            continue;
          }
          if (![target, cost, trigger.field].every(key => supportsNumber(stateSchema[key]))) {
            rejected.push({ entryId: row.entryId, periodic: true, reason: 'type_mismatch', detail: '绑定字段不支持数值',
              sources: [costDefinition, targetEntries[0], triggerDefinitions[0]] });
            continue;
          }
          bindings.push({ ruleId: `${row.entryId}:inferred:${target}:${cost}`, entryId: row.entryId, inferred: true,
            target, left: target, right: cost, operator: '-', trigger, formula: `${target} = ${target} - ${cost}`,
            sources: [sourceOf(row, triggerClause), ...bridges, costDefinition, targetEntries[0], triggerDefinitions[0]] });
        }
      }
    }
    if (bindings.length) executable.push(...bindings);
    else rejected.push({ entryId: row.entryId, reason: literal.reason,
      detail: !periodic ? literal.detail : unconditional ? '周期成本、库存和触发条件缺少唯一完整的绑定' : '周期扣除含否定、随机或未解析的条件',
      ...(periodic ? { periodic: true } : {}), sources: [sourceOf(row, periodic ? triggerClause : row.text)] });
  }
  // 同一公式的多个相同来源描述不表示重复扣除；各来源仍供证据核对。
  const unique = new Map();
  for (const rule of executable) {
    const key = JSON.stringify([rule.inferred, rule.target, rule.left, rule.operator, rule.right, rule.trigger.field, rule.trigger.kind, rule.trigger.step]);
    const existing = unique.get(key);
    if (existing) existing.sources.push(...rule.sources);
    else unique.set(key, rule);
  }
  const byCost = new Map();
  for (const rule of unique.values()) if (rule.inferred) {
    const key = JSON.stringify([rule.trigger.field, rule.right]);
    const group = byCost.get(key) ?? []; group.push(rule); byCost.set(key, group);
  }
  const ambiguous = new Set();
  for (const group of byCost.values()) if (group.length > 1) {
    group.forEach(rule => ambiguous.add(rule));
    rejected.push({ entryId: group[0].entryId, periodic: true, reason: 'ambiguous', detail: '同一周期成本对应多个库存，不能重复扣除',
      targets: group.map(rule => rule.target), sources: group.flatMap(rule => rule.sources) });
  }
  return { rules: [...unique.values()].filter(rule => !ambiguous.has(rule)), rejected };
}

function proposedNumber(key, delta, previousState, stateSchema) {
  if (!Object.hasOwn(delta, key)) return readNumber(previousState[key], stateSchema[key]);
  const operation = delta[key];
  if (!object(operation) || Object.keys(operation).length !== 1) return { reason: 'unparseable' };
  if (Object.hasOwn(operation, 'set')) return readNumber(operation.set, stateSchema[key]);
  if (Object.hasOwn(operation, 'add') && ['number', 'integer'].includes(stateSchema[key]?.type)) {
    const before = readNumber(previousState[key], stateSchema[key]);
    if (before.reason || typeof operation.add !== 'number' || !Number.isFinite(operation.add)) return { reason: 'type_mismatch' };
    return readNumber(before.number + operation.add, stateSchema[key]);
  }
  return { reason: 'unparseable' };
}

/** 只补缺失目标。模型不同提案不覆盖；所有命中先分组裁决后再补值。 */
export function executeAuthorArithmetic({ rules, delta, stateSchema, previousState, enabled = false }) {
  let output = delta;
  const records = [], candidates = [];
  for (const rule of rules) {
    const record = { ruleId: rule.ruleId, entryId: rule.entryId, sources: clone(rule.sources), inferred: rule.inferred,
      target: rule.target, trigger: { ...rule.trigger }, formula: rule.formula, inputs: {}, expected: null, action: 'skipped', reason: 'disabled' };
    records.push(record);
    if (!enabled) continue;
    if (!object(delta)) { record.reason = 'unparseable'; continue; }
    const before = readNumber(previousState[rule.trigger.field], stateSchema[rule.trigger.field]);
    const after = proposedNumber(rule.trigger.field, delta, previousState, stateSchema);
    record.trigger.before = previousState[rule.trigger.field];
    if (before.reason || after.reason) { record.reason = before.reason ?? after.reason; continue; }
    record.trigger.after = stateSchema[rule.trigger.field].type === 'string' ? String(after.number) : after.number;
    record.trigger.change = after.number - before.number;
    if (!Object.hasOwn(delta, rule.trigger.field) || record.trigger.change === 0) { record.reason = 'trigger_unchanged'; continue; }
    if (rule.trigger.kind === 'increase' && record.trigger.change !== rule.trigger.step) { record.reason = 'period_increment_not_one'; continue; }
    record.inputs = { [rule.left]: clone(previousState[rule.left]), [rule.right]: clone(previousState[rule.right]) };
    const left = readNumber(previousState[rule.left], stateSchema[rule.left]);
    const right = readNumber(previousState[rule.right], stateSchema[rule.right]);
    if (left.reason || right.reason) { record.reason = left.reason ?? right.reason; continue; }
    const expected = rule.operator === '+' ? left.number + right.number : rule.operator === '-' ? left.number - right.number :
      rule.operator === '*' ? left.number * right.number : left.number / right.number;
    if (!Number.isFinite(expected)) { record.reason = 'unparseable'; continue; }
    record.expected = stateSchema[rule.target].type === 'string' ? String(expected) : expected;
    candidates.push({ rule, record, expected });
  }
  const groups = new Map();
  for (const candidate of candidates) {
    const group = groups.get(candidate.rule.target) ?? [];
    group.push(candidate); groups.set(candidate.rule.target, group);
  }
  for (const [target, group] of groups) {
    if (new Set(group.map(candidate => candidate.expected)).size > 1) {
      for (const { record } of group) record.reason = 'ambiguous';
      continue;
    }
    for (const { record, expected } of group) {
      if (Object.hasOwn(delta, target)) {
        const proposed = proposedNumber(target, delta, previousState, stateSchema);
        record.action = proposed.number === expected ? 'skipped' : 'conflict';
        record.reason = proposed.number === expected ? 'model_matches' : 'model_differs';
        record.proposed = clone(delta[target]);
      } else {
        if (output === delta) output = { ...delta };
        output[target] = { set: record.expected };
        record.action = 'filled'; record.reason = 'model_omitted';
      }
    }
  }
  return { delta: output, records };
}
