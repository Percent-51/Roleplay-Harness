import { parse } from './vendor/acorn.mjs';
import { assertStJson, mergeStVariables } from '../st-shell-semantics.mjs';
import { findUpdateMarkupBlocks, scanUpdateMarkup } from './mvu-update-markup.mjs';

const issue = (code, message, details = {}) => Object.assign(new Error(message), { code, ...details });
const operations = new Set(['set', 'add', 'assign', 'insert', 'remove', 'push', 'pop', 'shift', 'unshift', 'del', 'delete']);
export const MVU_COMMANDS = Object.freeze([...operations]);

export function mvuPath(path, stripStatData = true) {
  const parts = Array.isArray(path) ? path.map(String) : typeof path === 'string' ? path.replace(/\[(\d+)\]/g, '.$1').split('.') : [];
  if (!parts.length || parts.some(key => !key || /^(?:__proto__|constructor|prototype)$/.test(key))) throw issue('ST_MVU_PATH', 'MVU变量路径无效');
  if (stripStatData && parts[0] === 'stat_data') parts.shift();
  if (!parts.length) throw issue('ST_MVU_PATH', 'MVU变量路径不能为空');
  return parts;
}
export function mvuGet(state, path, stripStatData = true) {
  let value = state;
  for (const key of mvuPath(path, stripStatData)) value = value != null && typeof value === 'object' && Object.hasOwn(value, key) ? value[key] : undefined;
  return value;
}
export function mvuLiteral(node) {
  if (node?.type === 'Literal' && !node.regex && !node.bigint) return node.value;
  if (node?.type === 'UnaryExpression' && ['-', '+'].includes(node.operator)) {
    const value = mvuLiteral(node.argument);
    if (typeof value !== 'number') throw issue('ST_MVU_VALUE', 'MVU数值字面量无效');
    return node.operator === '-' ? -value : value;
  }
  if (node?.type === 'TemplateLiteral' && !node.expressions.length) return node.quasis[0].value.cooked;
  if (node?.type === 'ArrayExpression') return node.elements.map(mvuLiteral);
  if (node?.type === 'ObjectExpression') {
    const result = Object.create(null);
    for (const row of node.properties) {
      if (row.type !== 'Property' || row.computed || row.method || row.kind !== 'init') throw issue('ST_MVU_VALUE', 'MVU对象必须为数据字面量');
      const key = row.key.type === 'Identifier' ? row.key.name : mvuLiteral(row.key);
      result[key] = mvuLiteral(row.value);
    }
    return result;
  }
  throw issue('ST_MVU_VALUE', 'MVU命令参数必须为数据字面量');
}
function target(state, parts, create = false) {
  let parent = state;
  for (const [index, key] of parts.slice(0, -1).entries()) {
    if (Array.isArray(parent) && (!/^\d+$/.test(key) || Number(key) > parent.length)) throw issue('ST_MVU_PATH', 'MVU数组下标无效');
    if (!Object.hasOwn(parent, key) && create) parent[key] = /^\d+$/.test(parts[index + 1]) ? [] : {};
    parent = parent[key];
    if (parent == null || typeof parent !== 'object') throw issue('ST_MVU_PATH', 'MVU变量父路径不是对象');
  }
  const key = parts.at(-1);
  if (Array.isArray(parent) && (!/^\d+$/.test(key) || Number(key) > parent.length)) throw issue('ST_MVU_PATH', 'MVU数组下标无效');
  return { parent, key };
}
function arrayAt(state, path) {
  const value = mvuGet(state, path);
  if (!Array.isArray(value)) throw issue('ST_MVU_ARRAY', 'MVU数组操作需要现有数组');
  return value;
}
function arity(args, min, max = min) {
  if (args.length < min || args.length > max) throw issue('ST_MVU_ARGUMENTS', 'MVU命令参数数量无效');
}
function indexFor(array, index, insert = false) {
  if (!Number.isSafeInteger(index) || index < 0 || index > array.length || !insert && index === array.length) throw issue('ST_MVU_PATH', 'MVU数组操作下标无效');
  return index;
}
// The AST builds null-prototype objects; saved JSON need not have that prototype.
function sameJson(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every(key => Object.hasOwn(b, key) && sameJson(a[key], b[key]));
}
const scalar = value => typeof value === 'string' || typeof value === 'boolean' || Number.isFinite(value);
const describedPair = value => Array.isArray(value) && value.length === 2 && scalar(value[0]) && typeof value[1] === 'string';
const nonStrict = state => state.$meta?.strictSet === undefined || state.$meta.strictSet === false;

// An uncompiled local event observer can accompany the core. A report of
// 'event' alone does not exclude a schema registrar in the very same script.
// Inspect declarations only; this never compiles or installs a callback.
function localMvuObserver(source) {
  const program = parse(source, { ecmaVersion: 'latest', sourceType: 'module' });
  const wrapper = program.body.length === 1 && program.body[0].expression;
  const body = wrapper?.type === 'CallExpression' && !wrapper.arguments.length &&
    ['FunctionExpression', 'ArrowFunctionExpression'].includes(wrapper.callee.type) && wrapper.callee.body.type === 'BlockStatement'
    ? wrapper.callee.body.body : program.body;
  const local = new Set(body.filter(node => node.type === 'FunctionDeclaration').map(node => node.id.name));
  const events = new Set(['mag_variable_update_started', 'mag_variable_updated', 'mag_variable_update_ended']);
  const stack = [...body];
  let subscribed = false;
  while (stack.length) {
    const node = stack.pop();
    if (['NewExpression', 'ImportExpression', 'ImportDeclaration', 'TaggedTemplateExpression'].includes(node.type)) return false;
    if (node.type === 'CallExpression') {
      const { callee, arguments: args } = node;
      if (callee.type === 'Identifier' && callee.name === 'eventOn') {
        if (args.length !== 2 || !events.has(args[0].value) || !local.has(args[1].name)) return false;
        subscribed = true;
      } else if (callee.type === 'Identifier') {
        if (!local.has(callee.name) && !['Number', 'String', 'parseInt', 'parseFloat'].includes(callee.name)) return false;
      } else if (callee.type !== 'MemberExpression' || callee.computed) return false;
      else if (callee.property.name === 'map') {
        if (args.length !== 1 || !['Number', 'String'].includes(args[0].name)) return false;
      } else if (!['split', 'replace'].includes(callee.property.name) || !args.every(arg => arg.type === 'Literal')) return false;
    }
    for (const child of Object.values(node)) if (child && typeof child === 'object') stack.push(child);
  }
  return subscribed;
}

export function classicMvuSetSource(plan, scripts, reports, initial, effective) {
  if (!nonStrict(initial) || !nonStrict(effective)) return;
  const cores = plan.scripts.filter(row => row.kind === 'mvu-core');
  if (cores.length !== 1) return;
  // compileMvuHelpers has already established a single bare import.
  const [declaration] = parse(cores[0].source, { ecmaVersion: 'latest', sourceType: 'module' }).body;
  if (!/^[^?#]*\/MagVarUpdate(?:@[^/?#]+)?\/(?:artifact|v\d+\.\d+\.\d+)\/bundle\.js$/.test(declaration.source.value)) return;
  for (const report of reports) {
    if (!report.enabled) continue;
    if (report.kind || report.embeddedHints.length || report.dependencies.length !== 1 || report.dependencies[0] !== 'event') return;
    const matches = scripts.filter(row => (row.value ?? row).id === report.scriptId);
    if (matches.length !== 1 || !localMvuObserver((matches[0].value ?? matches[0]).content)) return;
  }
  return initial;
}

// Array positions have no stable identity after insert/remove. Check both
// object paths at this operation, not just the shape of the current leaf.
function describedTarget(batch, index, parts, args, state) {
  if (!batch || args.length !== 3 || !scalar(args[1]) || !scalar(args[2])) return;
  const write = { index, path: parts, description: null };
  batch.writes.push(write);
  if (batch.whole?.has(index) || !nonStrict(state)) return;
  let original = batch.initial, current = state;
  for (const key of parts) {
    for (const owner of [original, current]) {
      if (!owner || typeof owner !== 'object' || Array.isArray(owner) || !Object.hasOwn(owner, key)) return;
    }
    original = original[key];
    current = current[key];
  }
  if (!describedPair(original) || !describedPair(current) || original[1] !== current[1]) return;
  write.description = original[1];
  return { parent: current, key: 0 };
}

export function applyMvuCommands(state, commands, { tolerant = false, writeRoots, core = true, described } = {}) {
  const result = structuredClone(state);
  const errors = [];
  let applied = 0;
  for (const [index, { op, args }] of commands.entries()) {
    try {
      assertStJson(args);
      const [path] = args, parts = mvuPath(path);
      const collection = op === 'insert' || op === 'assign' ? mvuGet(result, path) : undefined;
      if (Array.isArray(collection)) {
        arity(args, 2, 3);
        const index = args.length === 2 || args[1] === '-' ? collection.length : indexFor(collection, args[1], true);
        collection.splice(index, 0, structuredClone(args.at(-1)));
      } else if (op === 'set' || op === 'assign') {
        arity(args, 2, 3);
        if (op === 'assign' && args.length === 3 && typeof args[1] === 'string') {
          const { parent, key } = target(result, [...mvuPath(path), ...mvuPath([args[1]], false)], true);
          parent[key] = structuredClone(args[2]);
        } else {
          const slot = core && op === 'set' && describedTarget(described, index, parts, args, result);
          const { parent, key } = slot || target(result, parts, true), value = args.at(-1);
          if (op === 'assign') parent[key] = mergeStVariables(parent[key] ?? {}, value);
          else if (core && typeof parent[key] === 'number' && typeof value === 'string' && value.trim()) {
            const numeric = Number(value);
            parent[key] = Number.isFinite(numeric) ? numeric : value;
          } else parent[key] = structuredClone(value);
        }
      } else if (op === 'add') {
        arity(args, 2, 3); const value = mvuGet(result, path);
        const described = core && args.length === 2 && Array.isArray(value) && value.length === 2 && typeof value[1] === 'string';
        const current = described ? value[0] : value, delta = args.at(-1);
        if (!Number.isFinite(current) || !Number.isFinite(delta))
          throw issue('ST_MVU_NUMBER', 'MVU数值增减需要现有有限数值');
        let sum = current + delta;
        if (core && args.length === 2) sum = Number(sum.toPrecision(12));
        if (!Number.isFinite(sum)) throw issue('ST_MVU_NUMBER', 'MVU数值增减结果超出范围');
        if (described) value[0] = sum;
        else {
          const { parent, key } = target(result, mvuPath(path));
          parent[key] = sum;
        }
      } else if (op === 'insert') {
        arity(args, 2, 3);
        if (collection && typeof collection === 'object' && args.length === 3) {
          mvuPath([args[1]], false); collection[args[1]] = structuredClone(args[2]);
        } else throw issue('ST_MVU_INSERT', 'MVU插入需要数组或对象键值');
      } else if (['remove', 'del', 'delete'].includes(op)) {
        arity(args, 1, 2);
        if (args.length === 2) {
          const container = mvuGet(result, path), selector = args[1];
          const classic = core && op !== 'del';
          if (Array.isArray(container)) {
            const index = classic && typeof selector !== 'number'
              ? container.findIndex(item => sameJson(item, selector)) : selector;
            container.splice(indexFor(container, index), 1);
          } else if (container && typeof container === 'object' &&
              (typeof selector === 'string' || classic && typeof selector === 'number')) {
            let key = selector;
            if (typeof selector === 'number') {
              const keys = Object.keys(container);
              key = keys[indexFor(keys, selector)];
            }
            mvuPath([key], false);
            delete container[key];
          } else arrayAt(result, path);
        }
        else { const { parent, key } = target(result, mvuPath(path)); if (Array.isArray(parent)) parent.splice(indexFor(parent, Number(key)), 1); else delete parent[key]; }
      } else if (op === 'push' || op === 'unshift') {
        arity(args, 2, Number.MAX_SAFE_INTEGER); const array = arrayAt(result, path); array[op](...structuredClone(args.slice(1)));
      } else if (op === 'pop' || op === 'shift') {
        arity(args, 1); arrayAt(result, path)[op]();
      } else throw issue('ST_MVU_COMMAND', '该MVU变量命令尚未实现', { operation: op });
      writeRoots?.add(parts[0]);
      applied++;
    } catch (cause) {
      if (!tolerant || !cause.code) throw cause;
      errors.push({ op, path: args?.[0] ?? null, code: cause.code, message: cause.message });
    }
  }
  assertStJson(result);
  return tolerant ? { state: result, applied, errors } : result;
}
export function parseMvuCommands(code, { tolerant = false } = {}) {
  let program;
  try { program = parse(code, { ecmaVersion: 'latest', sourceType: 'script' }); }
  catch (cause) {
    if (tolerant) return { commands: [], errors: [{ code: 'ST_MVU_SYNTAX', message: 'MVU变量命令语法无效' }] };
    throw issue('ST_MVU_SYNTAX', 'MVU变量命令语法无效', { cause });
  }
  const commands = [];
  const errors = [];
  for (const node of program.body.filter(row => row.type !== 'EmptyStatement')) {
    try {
      const call = node.type === 'ExpressionStatement' ? node.expression : null, method = call?.callee;
      if (call?.type !== 'CallExpression' || method?.type !== 'MemberExpression' || method.computed || method.object?.name !== '_' || !operations.has(method.property?.name))
        throw issue('ST_MVU_COMMAND', '该MVU变量命令尚未实现', { operation: method?.property?.name ?? node.type });
      const args = call.arguments.map(mvuLiteral); assertStJson(args);
      commands.push({ op: method.property.name, args });
    } catch (cause) {
      if (!tolerant || !cause.code) throw cause;
      errors.push({ code: cause.code, message: cause.message });
    }
  }
  return tolerant ? { commands, errors } : commands;
}
export function parseMvuCommandUpdate(text, state, { tolerant = false, described } = {}) {
  const candidates = findUpdateMarkupBlocks(text, 'update').filter(block => /^<Update(?:Variable)?\b/i.test(text.slice(block.start, block.contentStart)));
  const visible = scanUpdateMarkup(text).visible;
  const blocks = candidates.filter(block => block.closed).map(block =>
    [text.slice(block.start, block.end), /^<UpdateVariable\b/i.test(text.slice(block.start, block.contentStart)) ? 'UpdateVariable' : 'Update',
      visible.slice(block.contentStart, block.contentEnd)]);
  const errors = [];
  if (candidates.some(block => !block.closed && (/^<Update\b/i.test(text.slice(block.start, block.contentStart)) ||
    isMvuCommandBody(visible.slice(block.contentStart, block.contentEnd))))) {
    if (!tolerant) throw issue('ST_VARIABLE_INCOMPLETE', 'MVU变量更新块未完整结束');
    errors.push({ code: 'ST_VARIABLE_INCOMPLETE', message: 'MVU变量更新块未完整结束' });
  }
  const commands = [];
  for (const block of blocks) {
    if (!isMvuCommandBody(block[2])) continue;
    if (tolerant) {
      const parsed = parseMvuCommands(withoutAnalysis(block[2]), { tolerant: true });
      commands.push(...parsed.commands);
      errors.push(...parsed.errors);
    } else {
      commands.push(...parseMvuCommandBody(block[2]));
    }
  }
  if (tolerant) {
    const applied = applyMvuCommands(state, commands, { tolerant: true, described });
    errors.push(...applied.errors);
    return { state: applied.state, changes: applied.applied, evidence: commands, errors };
  }
  return { state: applyMvuCommands(state, commands, { described }), changes: commands.length, evidence: commands };
}
// Original cards put free-form reasoning before the payload: <Analysis>…</Analysis>,
// sometimes <Update_Analysis>. Strip every such preface before deciding dialect.
export const stripVariableAnalysis = body =>
  String(body ?? '').replace(/<(?:Update_)?Analysis\b[^>]*>[\s\S]*?<\/(?:Update_)?Analysis\s*>/gi, '');
export const stripVariableCodeFence = body => String(body ?? '').trim()
  .replace(/^```(?:json|jsonpatch|javascript|js)?\s*/i, '').replace(/\s*```$/i, '').trim();
// Opening initialization is already consumed by parseOpeningInitVariables.
// MagVarUpdate variable_init.ts owns these YAML blocks, not the JS parser.
const withoutAnalysis = body => stripVariableCodeFence(stripVariableAnalysis(body).replace(/<initvar>[\s\S]*?<\/initvar>/gi, ''));
export function parseMvuCommandBody(body) {
  return parseMvuCommands(withoutAnalysis(body));
}
export function isMvuCommandBody(body) {
  return !/^\s*(?:\{|\[|<JSON_?Patch\b)/i.test(withoutAnalysis(body));
}
