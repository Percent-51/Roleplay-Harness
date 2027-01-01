// 参考：ElecKoi packages/compatibility/mvu/src/index.ts、dsh-tavern
// lib/domain/worldbook-entry-classification.js（AGPL-3.0）；只读参考，未复制源码。
// 执行复用本仓 author-arithmetic 的字段绑定；不执行卡内 JavaScript。
import { clone, failure, object } from './protocol.mjs';
import { formulaClauses, parseAuthorArithmeticRules, restrictedFormulaClause } from './author-arithmetic.mjs';
import { isDeepStrictEqual } from 'node:util';

const escape = text => text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
const mentions = (text, key) => new RegExp(`(?<![\\w$.-])${escape(key)}(?![\\w$.-])`, 'u').test(text);
const numeric = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?$/u;
const numberType = rule => ['number', 'integer', 'string'].includes(rule?.type);
const unique = values => [...new Set(values)];
const source = row => ({ source: row.source, entryId: row.entryId, sourcePath: row.sourcePath, snippet: row.text });
const rightAccumulator = rule => rule.right === rule.target && (rule.operator === '+' || rule.operator === '*');
const recurring = rule => rule.kind === 'priority' || rule.kind === 'binary' && (rule.left === rule.target || rightAccumulator(rule));
const compiled = new WeakMap();

export function declaredFormulasEnabled(pack) {
  if (pack.declaredFormulas !== undefined && !['on', 'off'].includes(pack.declaredFormulas))
    throw failure('PACK_INVALID', 'declaredFormulas需要on或off');
  return pack.declaredFormulas === 'on';
}

function sourcesFor(pack) {
  const rows = (pack.variableUpdateRules ?? []).filter(row => row.enabled !== false && !row.disabled && !row.disable)
    .map(row => row.formulaSourcePath
      ? { ...row, sourcePath: row.formulaSourcePath, entryId: row.formulaSourcePath, source: 'variableSchema' }
      : { ...row, entryId: row.sourcePath, source: row.source ?? 'mvu-definition' });
  for (const [index, row] of (pack.worldbook ?? []).entries()) {
    if (row.enabled === false || row.disabled || row.disable) continue;
    rows.push({ source: 'worldbook', entryId: row.id, title: row.title, text: row.text, sourcePath: `worldbook[${index}].text` });
  }
  return rows;
}

function calendarBinding(rows, schema) {
  const binding = label => {
    const found = rows.filter(row => row.text.includes(label)).flatMap(row => formulaClauses(row.text)
      .filter(clause => clause.includes(label) && !restrictedFormulaClause(clause))
      .flatMap(clause => Object.keys(schema).filter(key => numberType(schema[key]) &&
        new RegExp(`${label}\\s*[（(]?\\s*\u0060?${escape(key)}\u0060?[）)]?\\s*(?:加|增加)\\s*1(?![\\d.])`, 'u').test(clause))
        .map(key => ({ key, row: { ...row, text: clause } }))));
    return unique(found.map(item => item.key)).length === 1 ? found[0] : null;
  };
  const day = binding('日期'), month = binding('月份');
  if (!day || !month || day.key === month.key) return null;
  const candidates = [];
  for (const row of rows) {
    const clauses = formulaClauses(row.text).filter(clause => !restrictedFormulaClause(clause));
    const month = clauses.find(clause => /每月\s*\d+\s*天/u.test(clause));
    const days = month?.match(/每月\s*(\d+)\s*天/u);
    const ranges = clauses.filter(clause => /\d+月为/u.test(clause));
    const seasons = [...ranges.join('。').matchAll(/(\d+)\s*[-–—]\s*(\d+)月为([\p{Script=Han}]+)/gu)]
      .map(match => ({ start: Number(match[1]), end: Number(match[2]), name: match[3] }));
    if (!days || !Number.isSafeInteger(Number(days[1])) || Number(days[1]) <= 0 || !seasons.length || seasons[0].start !== 1 || seasons.some((range, index) =>
      range.end < range.start || index > 0 && range.start !== seasons[index - 1].end + 1)) continue;
    const rollover = clauses.find(clause => /次日[^。]*下个月[^。]*1\s*日/u.test(clause));
    if (!rollover) continue;
    candidates.push({ daysPerMonth: Number(days[1]), seasons,
      sources: [...new Set([month, rollover, ...ranges])].map(text => source({ ...row, text })) });
  }
  const signatures = unique(candidates.map(item => JSON.stringify([item.daysPerMonth, item.seasons])));
  return signatures.length === 1 ? { ...candidates[0], day: day.key, month: month.key,
    sources: [...candidates.flatMap(item => item.sources), source(day.row), source(month.row)] } : null;
}

/** 有限声明子集；每个绑定都保留完整原文，不把字段含义编译为公式。 */
export function extractDeclaredFormulas(pack) {
  if (compiled.has(pack)) return clone(compiled.get(pack));
  const rows = sourcesFor(pack), schema = pack.stateSchema;
  const declarationRows = rows.filter(row => row.source === 'variableSchema').flatMap(row => row.text.split(/\r?\n/u)
    .flatMap((line, index) => {
      const match = line.match(/^\s*-?\s*([A-Za-z_]\w*)\s*[:：]\s*((?:当|每当|每)\s*.+)$/u);
      return match && Object.hasOwn(schema, match[1]) ? [{ ...row, source: 'variable-declared-formula',
        entryId: `${row.entryId}#line-${index}`, sourcePath: `${row.sourcePath}#line-${index}`, text: match[2] }] : [];
    }));
  const parsed = parseAuthorArithmeticRules({ rules: [...rows, ...declarationRows], stateSchema: schema });
  const rules = parsed.rules.map(rule => ({ ...rule, kind: 'binary', targets: [rule.target],
    sources: rule.sources.map(item => ({ ...item, sourcePath: rows.find(row => row.entryId === item.entryId)?.sourcePath ?? item.entryId })) }));
  const rejected = [], calendar = calendarBinding(rows, schema);
  for (const row of rows) for (const [index, line] of row.text.split(/\r?\n/u).entries()) {
    const operand = '(?:[A-Za-z_][A-Za-z0-9_]*|[+-]?\\d+(?:\\.\\d+)?)';
    const match = line.match(new RegExp(`^\\s*(?:-\\s*)?(?:([A-Za-z_]\\w*)\\s*[:：]\\s*(?:计算公式[：:]\\s*|公式[：:]\\s*)?)?([A-Za-z_]\\w*)\\s*=\\s*(${operand})\\s*([+*/-])\\s*(${operand})[。.;；]?\\s*$`, 'u'));
    if (!match || match[1] && match[1] !== match[2]) continue;
    const [, , target, left, operator, right] = match;
    const dependencies = [left, right].filter(value => !numeric.test(value));
    if (!numberType(schema[target]) || dependencies.includes(target) ||
      dependencies.some(key => !numberType(schema[key]))) {
      rejected.push({ reason: 'incomplete-formula-binding', targets: [target], sources: [source(row)] }); continue;
    }
    rules.push({ kind: 'derived', inferred: false, ruleId: `${row.entryId}:formula:${index}:${target}`, targets: [target], target,
      left, right, operator, dependencies: unique(dependencies), formula: `${target} = ${left} ${operator} ${right}`,
      sources: [{ ...source(row), sourcePath: `${row.sourcePath}#line-${index}`, snippet: line }] });
  }
  for (const row of rows) {
    const expression = row.text.match(/(当前月天数\s*\+\s*\(当前季节已过月数\s*\*\s*(\d+)\)\s*\)\s*\/\s*(\d+)\s*\*\s*(\d+(?:\.\d+)?))/u);
    if (!expression) continue;
    const clause = formulaClauses(row.text).find(text => text.includes(expression[1])) ?? '';
    const targets = Object.keys(schema).filter(key => numberType(schema[key]) &&
      new RegExp(`(?<![\\w$.-])${escape(key)}\\s*[（(]?\\s*计算公式[：:]`, 'u').test(clause));
    const origin = source({ ...row, text: clause });
    if (restrictedFormulaClause(clause)) {
      rejected.push({ reason: 'unparsed-formula-condition', targets, sources: [origin] }); continue;
    }
    if (!calendar || targets.length !== 1 || !Number(expression[3]) || Number(expression[2]) !== calendar.daysPerMonth) {
      rejected.push({ reason: 'incomplete-calendar-binding', targets, sources: [origin] }); continue;
    }
    rules.push({ kind: 'season', inferred: true, ruleId: `${row.entryId}:season:${targets[0]}`, targets,
      target: targets[0], day: calendar.day, month: calendar.month, daysPerMonth: Number(expression[2]),
      divisor: Number(expression[3]), scale: Number(expression[4]), seasons: calendar.seasons,
      formula: `${targets[0]} = (${calendar.day} + (当前季节已过月数 * ${expression[2]})) / ${expression[3]} * ${expression[4]}`,
      sources: [origin, ...calendar.sources] });
  }
  // 分类优先序必须与同一库存的周期消耗绑定；不从数组名称猜测用途。
  for (const deduction of rules.filter(rule => rule.kind === 'binary' && rule.operator === '-' && rule.left === rule.target)) {
    const candidates = [], incomplete = [];
    const relations = rows.filter(row => mentions(row.text, deduction.target) && /共同构成/u.test(row.text)).flatMap(row =>
      formulaClauses(row.text).filter(clause => mentions(clause, deduction.target) && clause.includes('共同构成'))
        .map(clause => ({ ...row, text: clause, context: row.text })));
    for (const relation of relations) if (restrictedFormulaClause(relation.text)) incomplete.push(source(relation));
    for (const row of rows) {
      if (!/(?:优先级|顺序)[^。]*扣除/u.test(row.text)) continue;
      const direct = mentions(row.text, deduction.target);
      if (!direct && !/每日结算|进入下一天/u.test(row.text)) continue;
      const orders = [...row.text.matchAll(/按[「“\s]*([\p{Script=Han}]+(?:\s*>\s*[\p{Script=Han}]+)+)[」”\s]*的?(?:优先级|顺序)[^。]*?扣除/gu)];
      if (orders.length !== 1) { if (direct) incomplete.push(source(row)); continue; }
      const [orderMatch] = orders;
      const clause = formulaClauses(row.text).find(text => text.includes(orderMatch[0])) ?? '';
      const order = orderMatch[1].split('>').map(name => name.trim());
      const relation = relations.find(item => !restrictedFormulaClause(item.text) && order.every(name => item.context.includes(name)));
      if (!direct && !relation) continue;
      if (!clause || restrictedFormulaClause(clause) || unique(order).length !== order.length) {
        incomplete.push(source(row)); continue;
      }
      const arrays = Object.keys(schema).filter(key => schema[key].type === 'array' && mentions(row.text, key));
      const start = candidates.length;
      for (const array of arrays) {
        const definitions = rows.filter(item => item.source === 'variableSchema').flatMap(item => item.text.split(/\r?\n/u)
          .filter(line => new RegExp(`^\\s*-?\\s*${escape(array)}\\s*[:：]`, 'u').test(line))
          .map(line => ({ ...source(item), snippet: line, fieldPath: `${item.sourcePath}.${array}` })));
        const definition = definitions[0];
        if (!relation || unique(definitions.map(item => item.snippet)).length !== 1 || restrictedFormulaClause(definition.snippet) || !/数组/u.test(definition.snippet) ||
          !mentions(definition.snippet, 'name') || !mentions(definition.snippet, 'amount')) continue;
        candidates.push({ kind: 'priority', ruleId: `${row.entryId}:priority:${array}`, targets: [deduction.target, array],
          target: deduction.target, array, cost: deduction.right, trigger: deduction.trigger, inferred: true,
          deductionFormula: deduction.formula,
          order, nameKey: 'name', amountKey: 'amount',
          formula: `${array} 按 ${orderMatch[1]} 扣除 ${deduction.right}；${deduction.target} = 分类总和`,
          sources: [...deduction.sources, source({ ...row, text: clause }), source(relation), ...definitions] });
      }
      if (candidates.length === start) incomplete.push(source(row));
    }
    if (!candidates.length && !incomplete.length) incomplete.push(...relations.map(source));
    if (incomplete.length) {
      rules.splice(rules.indexOf(deduction), 1);
      rejected.push({ reason: 'incomplete-priority-binding', targets: [deduction.target], sources: [...deduction.sources, ...incomplete] });
    } else if (candidates.length) {
      const signatures = unique(candidates.map(rule => JSON.stringify([rule.array, rule.order])));
      if (signatures.length === 1) {
        rules.splice(rules.indexOf(deduction), 1, { ...candidates[0], sources: candidates.flatMap(rule => rule.sources) });
      } else {
        rules.splice(rules.indexOf(deduction), 1);
        rejected.push({ reason: 'conflicting-priority', targets: [deduction.target], sources: candidates.flatMap(rule => rule.sources) });
      }
    }
  }
  const sameFormula = new Map();
  for (const rule of rules) {
    const { sources, ruleId, entryId, formula, ...meaning } = rule;
    // 仅比较时把周期原账放在左边；执行和核账保留作者写法。
    if (rule.kind === 'binary' && !rule.inferred && rightAccumulator(rule)) {
      meaning.left = rule.right;
      meaning.right = rule.left;
    }
    const signature = JSON.stringify(meaning), existing = sameFormula.get(signature);
    if (existing) existing.sources.push(...sources);
    else sameFormula.set(signature, rule);
  }
  rules.splice(0, rules.length, ...sameFormula.values());
  const byTarget = new Map();
  for (const rule of rules) for (const key of rule.targets) {
    const group = byTarget.get(key) ?? []; group.push(rule); byTarget.set(key, group);
  }
  const ambiguous = new Set();
  for (const [target, group] of byTarget) if (group.length > 1) {
    group.forEach(rule => ambiguous.add(rule));
    rejected.push({ reason: 'conflicting-formulas', targets: [target], sources: group.flatMap(rule => rule.sources) });
  }
  const pending = rules.filter(rule => !ambiguous.has(rule)), executable = [];
  while (pending.length) {
    const ready = pending.filter(rule => {
      const dependencies = rule.kind === 'derived' ? rule.dependencies : rule.kind === 'season' ? [rule.day, rule.month]
        : rule.kind === 'priority' ? [rule.trigger.field, rule.cost] : [rule.trigger.field, rule.right];
      if (rule.kind === 'binary' && rule.left !== rule.target) dependencies.push(rule.left);
      return !pending.some(producer => producer !== rule && producer.targets.some(key => dependencies.includes(key)));
    });
    if (!ready.length) {
      rejected.push({ reason: 'cyclic-formulas', targets: pending.flatMap(rule => rule.targets), sources: pending.flatMap(rule => rule.sources) });
      break;
    }
    for (const rule of ready) { executable.push(rule); pending.splice(pending.indexOf(rule), 1); }
  }
  for (const rule of executable) rule.sources = rule.sources.filter((item, index, all) =>
    all.findIndex(candidate => candidate.sourcePath === item.sourcePath && candidate.snippet === item.snippet) === index);
  const ownedFields = unique(executable.flatMap(rule => rule.targets));
  const recognized = [...executable, ...rejected].flatMap(rule => rule.sources ?? []);
  const eventFields = unique(executable.flatMap(rule => rule.kind === 'season' ? [rule.day, rule.month]
      : rule.kind === 'derived' ? rule.dependencies : [rule.trigger.field]))
    .filter(key => !ownedFields.includes(key));
  const declaration = { rules: executable, calendar, ownedFields, eventFields,
    periodicFields: executable.filter(recurring).flatMap(rule => rule.targets),
    undeclared: Object.keys(schema).filter(key => !ownedFields.includes(key) && !eventFields.includes(key))
      .map(field => ({ field, status: '卡未声明公式' })),
    rejected: [...rejected] };
  for (const rejection of parsed.rejected) {
    const snippets = rejection.periodic ? rejection.sources : (rejection.sources ?? []).flatMap(item =>
      formulaClauses(item.snippet).filter(text => /公式|(?:增加|加|变化|改变)\s*\d*\s*时[^。\n]*=/u.test(text) &&
        !recognized.some(use => use.entryId === item.entryId && use.snippet.includes(text))).map(snippet => ({ ...item, snippet })));
    if (!snippets?.length) continue;
    declaration.rejected.push({ ...rejection, sources: snippets.map(item => ({ ...item,
      sourcePath: rows.find(row => row.entryId === item.entryId)?.sourcePath ?? item.entryId })) });
  }
  if (Object.isFrozen(pack)) compiled.set(pack, clone(declaration));
  return declaration;
}

function readNumber(value, key) {
  if (!(typeof value === 'number' && Number.isFinite(value) || typeof value === 'string' && numeric.test(value.trim())))
    throw failure('DECLARED_FORMULA_INPUT_INVALID', `公式输入 ${key} 不是纯数字`, { field: key });
  const result = Number(value);
  if (!Number.isFinite(result)) throw failure('DECLARED_FORMULA_INPUT_INVALID', `公式输入 ${key} 不是有限数值`, { field: key });
  return result;
}

const typed = (value, original) => typeof original === 'string' ? String(value) : value;

function calendarDays(calendar, before, after) {
  const beforeDay = readNumber(before[calendar.day], calendar.day), afterDay = readNumber(after[calendar.day], calendar.day);
  const beforeMonth = readNumber(before[calendar.month], calendar.month), afterMonth = readNumber(after[calendar.month], calendar.month);
  if ([beforeDay, afterDay].some(value => !Number.isSafeInteger(value) || value < 1 || value > calendar.daysPerMonth) ||
    [beforeMonth, afterMonth].some(value => !Number.isSafeInteger(value) || value < 1 || value > calendar.seasons.at(-1).end))
    throw failure('DECLARED_FORMULA_INPUT_INVALID', '日期或月份超出作者历法范围');
  return (afterMonth - beforeMonth) * calendar.daysPerMonth + afterDay - beforeDay;
}

function collectBusinessEvent(declaration, adjustments, event) {
  const rule = declaration.rules.find(rule => recurring(rule) && (rule.array ?? rule.target) === event.field);
  const confirmation = event.operation === 'period-only';
  const expected = confirmation ? 'field,operation' : rule?.array ? 'amount,field,name,operation' : 'amount,field,operation';
  if (!rule || Object.keys(event).sort().join(',') !== expected || !confirmation &&
    (!['before-period', 'after-period'].includes(event.operation) || !Number.isFinite(event.amount) || event.amount === 0 ||
      rule.array && (typeof event.name !== 'string' || !event.name.trim())))
    throw failure('DECLARED_FORMULA_EVENT_INVALID', '独立收支须指定周期库存、前后顺序、有符号数额和分类原名（数值库存无分类）');
  const list = adjustments.get(rule) ?? [];
  if (list.some(item => confirmation || item.operation === 'period-only' || item.operation === event.operation && item.name === event.name))
    throw failure('DECLARED_FORMULA_EVENT_INVALID', `周期库存 ${event.field} 重复提交或混用了纯周期确认`);
  list.push(event);
  adjustments.set(rule, list);
}

function adjustItems(rule, items, adjustments, phase) {
  for (const event of adjustments) {
    if (event.operation !== phase) continue;
    const item = items.find(item => item[rule.nameKey] === event.name);
    if (!item) throw failure('DECLARED_FORMULA_EVENT_INVALID', `库存 ${rule.array} 无分类 ${event.name}`);
    const value = readNumber(item[rule.amountKey], rule.array) + event.amount;
    if (value < 0 || !Number.isFinite(value)) throw failure('DECLARED_FORMULA_INPUT_INVALID', `分类 ${event.name} 收支结果无效`);
    item[rule.amountKey] = typed(value, item[rule.amountKey]);
  }
}

function inventoryTotal(rule, items) {
  if (!Array.isArray(items) || items.some(item => !object(item) || typeof item[rule.nameKey] !== 'string' || !item[rule.nameKey].trim()) ||
    new Set(items.map(item => item[rule.nameKey])).size !== items.length)
    throw failure('DECLARED_FORMULA_INPUT_INVALID', `分类 ${rule.array} 缺少唯一name`);
  for (const name of rule.order) if (!items.some(item => item[rule.nameKey] === name))
    throw failure('DECLARED_FORMULA_INPUT_INVALID', `分类 ${rule.array} 缺少 ${name}`);
  return items.reduce((sum, item) => {
    const amount = readNumber(item[rule.amountKey], rule.array);
    if (amount < 0) throw failure('DECLARED_FORMULA_INPUT_INVALID', `分类 ${rule.array} 数量不能为负`);
    return sum + amount;
  }, 0);
}

export function isDeclaredFormulaIncrease(event, eventFields) {
  return object(event) && Object.keys(event).sort().join(',') === 'field,increase' && eventFields.includes(event.field) &&
    Number.isSafeInteger(event.increase) && event.increase > 0;
}

/** 当前状态 + 已发生基础变化/事件 -> 原格式增量；代码拥有派生字段。 */
export function executeDeclaredFormulas({ pack, previousState, delta, events = [], declaration = extractDeclaredFormulas(pack) }) {
  if (!object(delta) || !Array.isArray(events)) throw failure('DECLARED_FORMULA_INPUT_INVALID', '公式需要基础增量对象与事件数组');
  const output = clone(delta), next = clone(previousState), records = [];
  for (const key of declaration.ownedFields) if (!declaration.periodicFields.includes(key)) delete output[key];
  for (const [key, operation] of Object.entries(output)) {
    // Leave undeclared proposals untouched for the store's single skip/audit owner.
    if (!Object.hasOwn(pack.stateSchema, key)) continue;
    if (!object(operation) || Object.keys(operation).length !== 1)
      throw failure('STATE_DELTA_INVALID', `变量 ${key} 需要声明及单个set/add操作`);
    if (Object.hasOwn(operation, 'set')) next[key] = clone(operation.set);
    else if (Number.isFinite(operation.add) && ['integer', 'number'].includes(pack.stateSchema[key].type))
      next[key] = readNumber(next[key], key) + readNumber(operation.add, key);
    else throw failure('STATE_DELTA_INVALID', `变量 ${key} 的增量操作非法`);
  }
  const eventKeys = new Set(), adjustments = new Map(), afterPeriod = [], proposals = [];
  for (const event of events) {
    if (object(event) && Object.hasOwn(event, 'operation')) {
      collectBusinessEvent(declaration, adjustments, event);
      continue;
    }
    if (!isDeclaredFormulaIncrease(event, declaration.eventFields))
      throw failure('DECLARED_FORMULA_EVENT_INVALID', '事件须包含已声明基础field与正整数increase');
    if (eventKeys.has(event.field) || Object.hasOwn(output, event.field))
      throw failure('DECLARED_FORMULA_EVENT_INVALID', `基础事件 ${event.field} 重复提交`);
    eventKeys.add(event.field);
    const calendar = declaration.calendar;
    let value = readNumber(next[event.field], event.field) + event.increase;
    if (calendar?.day === event.field && value > calendar.daysPerMonth) {
      if (Object.hasOwn(output, calendar.month) || events.some(item => item?.field === calendar.month))
        throw failure('DECLARED_FORMULA_EVENT_INVALID', '跨月日期事件与月份变化重复提交');
      const months = Math.floor((value - 1) / calendar.daysPerMonth);
      const month = readNumber(next[calendar.month], calendar.month) + months;
      if (month > calendar.seasons.at(-1).end) throw failure('DECLARED_FORMULA_UNDECLARED', '卡未声明跨年进位公式');
      next[calendar.month] = typed(month, previousState[calendar.month]);
      output[calendar.month] = { set: next[calendar.month] };
      value = (value - 1) % calendar.daysPerMonth + 1;
    }
    next[event.field] = typed(value, previousState[event.field]);
    output[event.field] = { set: next[event.field] };
  }
  // 按已验证的拓扑顺序登记未触发的纯公式。后面的规则如果读取它，
  // 就从本轮输入求值；校正旧的派生初值本身不是一次新的周期事件。
  const pending = new Map(), refreshed = new Set();
  const changed = key => !refreshed.has(key) && next[key] !== previousState[key];
  const pureInputs = rule => rule.kind === 'season' ? [rule.day, rule.month] : rule.dependencies;
  const closing = new Set(), triggerInputs = new Set();
  for (const [rule, changes] of adjustments)
    if (changes.some(event => event.operation === 'after-period')) closing.add(rule.target);
  // 触发条件必须按本期判断。沿已排好的依赖逆序标出它用到的纯派生；
  // 其余受期后收支影响的值，只有本期真正取用时才需要中间结果。
  if (closing.size) for (let i = declaration.rules.length - 1; i >= 0; i--) {
    const rule = declaration.rules[i];
    if (rule.trigger) triggerInputs.add(rule.trigger.field);
    else if (triggerInputs.has(rule.target)) for (const key of pureInputs(rule)) triggerInputs.add(key);
  }
  function finish(rule, record, reason = 'event-triggered') {
    record.action = 'computed';
    record.reason = Object.keys(record.proposed).length ? 'code-owned' : reason;
    record.values = Object.fromEntries(rule.targets.map(key => [key, clone(next[key])]));
    for (const key of rule.targets) {
      if (typeof next[key] === 'number' && !Number.isFinite(next[key]) || typeof next[key] === 'string' && numberType(pack.stateSchema[key]) && !Number.isFinite(Number(next[key])))
        throw failure('DECLARED_FORMULA_INPUT_INVALID', `公式 ${key} 结果不是有限数字`);
      output[key] = { set: clone(next[key]) };
    }
  }
  function season(rule, record) {
    const day = readNumber(next[rule.day], rule.day), month = readNumber(next[rule.month], rule.month);
    const range = rule.seasons.find(range => month >= range.start && month <= range.end);
    if (!range) throw failure('DECLARED_FORMULA_INPUT_INVALID', '月份不在作者声明的季节区间');
    const dates = { [rule.day]: next[rule.day], [rule.month]: next[rule.month] };
    if (Object.hasOwn(dates, 'elapsedMonths')) record.operandInputs = dates;
    record.inputs = { ...dates, elapsedMonths: month - range.start };
    next[rule.target] = typed((day + (month - range.start) * rule.daysPerMonth) / rule.divisor * rule.scale, previousState[rule.target]);
    finish(rule, record);
  }
  function derive(rule, record, onRead) {
    const operand = key => numeric.test(key) ? Number(key) : readNumber(next[key], key);
    const left = operand(rule.left), right = operand(rule.right);
    record.inputs = Object.fromEntries(rule.dependencies.map(key => [key, next[key]]));
    next[rule.target] = typed(rule.operator === '+' ? left + right : rule.operator === '-' ? left - right
      : rule.operator === '*' ? left * right : left / right, previousState[rule.target]);
    if (onRead) refreshed.add(rule.target);
    finish(rule, record, onRead ? 'dependency-read' : 'event-triggered');
  }
  function requireValue(key) {
    if (!pending.has(key)) return;
    const stack = [key];
    while (stack.length) {
      const field = stack.at(-1), { rule, record } = pending.get(field);
      const parent = pureInputs(rule).find(input => pending.has(input));
      if (parent !== undefined) { stack.push(parent); continue; }
      if (rule.kind === 'season') season(rule, record);
      else derive(rule, record, !rule.dependencies.some(changed));
      pending.delete(field);
      stack.pop();
    }
  }
  for (const rule of declaration.rules) {
    const record = { ruleId: rule.ruleId, formula: rule.formula, sources: clone(rule.sources),
      ...(rule.inferred === undefined ? {} : { inferred: rule.inferred }),
      proposed: Object.fromEntries(rule.targets.filter(key => Object.hasOwn(delta, key)).map(key => [key, clone(delta[key])])),
      inputs: {}, action: 'unchanged', reason: 'not-triggered' };
    records.push(record);
    const proposedValues = Object.fromEntries(Object.keys(record.proposed).map(key => [key, next[key]]));
    if (closing.size && !rule.trigger && pureInputs(rule).some(key => closing.has(key))) {
      closing.add(rule.target);
      if (!triggerInputs.has(rule.target)) {
        pending.set(rule.target, { rule, record });
        continue;
      }
    }
    if (rule.kind === 'season') {
      if (next[rule.day] === previousState[rule.day] && next[rule.month] === previousState[rule.month]) continue;
      season(rule, record);
      continue;
    } else if (rule.kind === 'derived') {
      if (rule.dependencies.length && !rule.dependencies.some(changed)) pending.set(rule.target, { rule, record });
      else {
        for (const key of rule.dependencies) requireValue(key);
        derive(rule, record, false);
      }
      continue;
    } else {
      const field = rule.trigger.field;
      let change = refreshed.has(field) ? 0 : readNumber(next[field], field) - readNumber(previousState[field], field);
      if (declaration.calendar?.day === field) change = calendarDays(declaration.calendar, previousState, next);
      const changes = adjustments.get(rule) ?? [];
      if (change === 0) {
        if (changes.length) throw failure('DECLARED_FORMULA_EVENT_INVALID', `本轮未触发 ${rule.trigger.field} 周期，普通收支请直接提交 stateDelta`);
        if (recurring(rule) && Object.keys(record.proposed).length) {
          if (rule.kind === 'priority' && inventoryTotal(rule, next[rule.array]) !== readNumber(next[rule.target], rule.target))
            throw failure('DECLARED_FORMULA_INPUT_INVALID', `库存 ${rule.target} 与 ${rule.array} 分项合计不符，独立收支须同步提交总量和分类`);
          record.action = 'passed-through'; record.reason = 'independent-change'; record.values = clone(proposedValues);
        }
        continue;
      }
      if (rule.trigger.kind === 'increase' && (change < 0 || change % rule.trigger.step !== 0))
        throw failure('DECLARED_FORMULA_EVENT_INVALID', '基础变化不符合作者声明的周期增量');
      const periods = rule.trigger.kind === 'increase' ? change / rule.trigger.step : 1;
      if (!Number.isSafeInteger(periods) || periods < 1)
        throw failure('DECLARED_FORMULA_EVENT_INVALID', '周期数必须是正安全整数');
      requireValue(rule.kind === 'priority' ? rule.cost : rule.right);
      let operands;
      if (rule.kind === 'priority') {
        const items = clone(previousState[rule.array]);
        let remaining = readNumber(next[rule.cost], rule.cost) * periods;
        operands = { [rule.array]: clone(items), [rule.cost]: next[rule.cost] };
        const originalTotal = inventoryTotal(rule, items);
        adjustItems(rule, items, changes, 'before-period');
        for (const name of rule.order) {
          const item = items.find(item => item[rule.nameKey] === name);
          const amount = readNumber(item[rule.amountKey], `${rule.array}.${name}`), consumed = Math.min(amount, remaining);
          if (amount < 0 || remaining < 0) throw failure('DECLARED_FORMULA_INPUT_INVALID', '库存或消耗不能为负');
          item[rule.amountKey] = typed(amount - consumed, item[rule.amountKey]); remaining -= consumed;
        }
        if (remaining > 0) throw failure('DECLARED_FORMULA_UNDECLARED', '优先序库存不足，卡未声明其余种类的消费顺序');
        if (originalTotal !== readNumber(previousState[rule.target], rule.target))
          throw failure('DECLARED_FORMULA_INPUT_INVALID', `原库存 ${rule.target} 与 ${rule.array} 合计不符，不能猜测分类`);
        next[rule.array] = items;
        next[rule.target] = typed(inventoryTotal(rule, items), previousState[rule.target]);
      } else {
        // 加乘允许旧账写在右项。只调整运算顺序，原式与证据仍按作者顺序记录。
        if (rule.left !== rule.target) requireValue(rule.left);
        const swap = rightAccumulator(rule);
        const left = rule.left === rule.target ? previousState[rule.left] : next[rule.left];
        const right = swap ? previousState[rule.right] : next[rule.right];
        operands = { [rule.left]: left, [rule.right]: right };
        let value = swap ? readNumber(right, rule.right) : readNumber(left, rule.left);
        const operand = swap ? readNumber(left, rule.left) : readNumber(right, rule.right);
        value += changes.find(event => event.operation === 'before-period')?.amount ?? 0;
        const count = recurring(rule) ? periods : 1;
        value = rule.operator === '+' ? value + operand * count : rule.operator === '-' ? value - operand * count
          : rule.operator === '*' ? value * operand ** count : value / operand ** count;
        next[rule.target] = typed(value, previousState[rule.target]);
      }
      if (Object.hasOwn(operands, 'periods') || (changes.length && Object.hasOwn(operands, 'adjustments')))
        record.operandInputs = operands;
      record.inputs = { ...operands, periods };
      if (changes.length) record.inputs.adjustments = clone(changes);
      if (recurring(rule) && Object.keys(record.proposed).length) proposals.push({ rule, proposedValues });
      const after = changes.find(event => event.operation === 'after-period');
      if (after) {
        // 后续周期公式仍要读本期值。期后收支等全部周期完成再入账。
        afterPeriod.push({ rule, record, changes, after });
        continue;
      }
    }
    finish(rule, record);
  }
  if (afterPeriod.length) {
    const changedAfter = new Set();
    for (const { rule, record, changes, after } of afterPeriod) {
      const key = rule.target, before = next[key];
      if (rule.kind === 'priority') {
        adjustItems(rule, next[rule.array], changes, 'after-period');
        next[key] = typed(inventoryTotal(rule, next[rule.array]), previousState[key]);
      } else next[key] = typed(readNumber(before, key) + after.amount, previousState[key]);
      if (next[key] !== before) changedAfter.add(key);
      finish(rule, record);
    }
    // 沿原依赖顺序只刷新派生终值；已发生的扣款和当时读取的操作数不变。
    for (const [i, rule] of declaration.rules.entries()) {
      if (rule.trigger || !closing.has(rule.target)) continue;
      const inputs = pureInputs(rule);
      if (!inputs.some(key => changedAfter.has(key)) && !(pending.has(rule.target) && inputs.some(changed))) continue;
      const before = next[rule.target];
      pending.delete(rule.target);
      for (const key of inputs) requireValue(key);
      if (rule.kind === 'season') season(rule, records[i]);
      else derive(rule, records[i], false);
      if (next[rule.target] !== before) changedAfter.add(rule.target);
    }
  }
  const conflicts = [];
  for (const { rule, proposedValues } of proposals) {
    const fields = Object.keys(proposedValues);
    if (fields.some(key => !isDeepStrictEqual(proposedValues[key], next[key])))
      conflicts.push({ fields, eventField: rule.array ?? rule.target, classified: !!rule.array });
  }
  if (conflicts.length) throw failure('DECLARED_FORMULA_CONFLICT',
    `跨周期库存 ${conflicts.flatMap(row => row.fields).join('、')} 与程序结果不一致，请区分周期计算与独立收支`, { conflicts });
  return { delta: output, records, events: clone(events), declaration };
}
