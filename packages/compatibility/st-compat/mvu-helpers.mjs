import { parse } from './vendor/acorn.mjs';
import { cardTemplateSources } from '../clean-room-card-mapper.mjs';
import { isWorkshopSource } from '../clean-room-runtime-family.mjs';
import { declaresMvuSubmit } from '../st-shell-semantics.mjs';
import { parseCardInitVariables } from './card-formats.mjs';
import { classicMvuSetSource, mvuGet, mvuLiteral, mvuPath, MVU_COMMANDS } from './mvu-commands.mjs';
import { diagnoseScripts } from './script-capabilities.mjs';

const issue = message => Object.assign(new Error(message), { code: 'ST_MVU_HELPER_REQUIRED' });
function memberName(node) {
  if (node?.type === 'Identifier') return node.name;
  if (node?.type === 'MemberExpression' && !node.computed) return memberName(node.object) + '.' + node.property.name;
  return '';
}
// Only a rebase that unmasks an earlier notification can lack the original
// message fields. Follow the actual object through aliases and nested values.
function requireComplete(value, guard) {
  if (value === guard.previous) throw guard.unavailable();
  if (value && typeof value === 'object') for (const item of Object.values(value)) requireComplete(item, guard);
}
function readFromState(value, path, guard) {
  requireComplete(path, guard);
  for (const key of mvuPath(path, false)) {
    if (value === guard.previous && key !== 'stat_data') throw guard.unavailable();
    value = mvuGet(value, [key], false);
  }
  return value;
}
function expression(node, scope, feeds, guard) {
  if (node.type === 'Identifier' && Object.hasOwn(scope, node.name)) return scope[node.name];
  if (node.type === 'ArrayExpression') return node.elements.map(row => expression(row, scope, feeds, guard));
  if (node.type === 'ObjectExpression') return Object.fromEntries(node.properties.map(row => {
    if (row.type !== 'Property' || row.computed || row.method || row.kind !== 'init') throw issue('MVU订阅对象需要数据属性');
    return [row.key.name ?? mvuLiteral(row.key), expression(row.value, scope, feeds, guard)];
  }));
  if (node.type === 'CallExpression') {
    const name = memberName(node.callee), args = node.arguments.map(row => expression(row, scope, feeds, guard));
    if (name === '_.get') {
      const value = guard ? readFromState(args[0], args[1], guard) : mvuGet(args[0], args[1], false);
      return value === undefined ? args[2] : value;
    }
    if (guard) requireComplete(args, guard);
    if (name === 'JSON.stringify') return JSON.stringify(...args);
    if (name === 'injectPrompts') { feeds.push(...args[0]); return undefined; }
    throw issue('该MVU订阅调用需要额外API：' + name);
  }
  return mvuLiteral(node);
}
function runBody(body, scope, feeds, guard) {
  for (const node of body) {
    if (node.type === 'VariableDeclaration') for (const row of node.declarations) {
      if (row.id.type !== 'Identifier') throw issue('MVU订阅变量声明需要额外语法');
      scope[row.id.name] = expression(row.init, scope, feeds, guard);
    } else if (node.type === 'ExpressionStatement') expression(node.expression, scope, feeds, guard);
    else if (node.type !== 'EmptyStatement') throw issue('MVU订阅语句需要额外语法：' + node.type);
  }
}
/** Compile library declaration and event consumers; retain original source for attribution/review. */
export function compileMvuHelpers(scripts) {
  const enabled = scripts.filter(row => row.enabled !== false && row.disabled !== true).map(row => row.value ?? row).filter(row => row.enabled !== false && row.disabled !== true);
  const compiled = [], pending = [];
  for (const row of enabled) {
    let program;
    try { program = parse(row.content, { ecmaVersion: 'latest', sourceType: 'module' }); }
    catch { pending.push(row.id); continue; }
    if (program.body.length === 1 && program.body[0].type === 'ImportDeclaration' && !program.body[0].specifiers.length && /\/MagVarUpdate(?:@[^/]+)?\//i.test(program.body[0].source.value)) {
      compiled.push({ id: row.id, kind: 'mvu-core', source: row.content, operations: MVU_COMMANDS }); continue;
    }
    const subscriptions = []; let supported = true;
    for (const statement of program.body) {
      const node = statement.type === 'ExpressionStatement' ? statement.expression : null;
      if (node?.type === 'AwaitExpression' && memberName(node.argument.callee) === 'waitGlobalInitialized' && node.argument.arguments[0]?.value === 'Mvu') continue;
      if (node?.type !== 'CallExpression' || memberName(node.callee) !== 'eventOn' || memberName(node.arguments[0]) !== 'Mvu.events.VARIABLE_UPDATE_ENDED') { supported = false; break; }
      const callback = node.arguments[1];
      if (!['ArrowFunctionExpression', 'FunctionExpression'].includes(callback?.type) || callback.params.length < 1 || callback.params.length > 2 || callback.params.some(row => row.type !== 'Identifier') || callback.body.type !== 'BlockStatement') { supported = false; break; }
      try { runBody(callback.body.body, Object.fromEntries(callback.params.map(row => [row.name, { stat_data: {}, delta_data: {}, display_data: {}, initialized_lorebooks: {} }])), []); }
      catch { supported = false; break; }
      subscriptions.push({ parameter: callback.params[0].name, ...(callback.params[1] ? { previousParameter: callback.params[1].name } : {}), body: callback.body.body });
    }
    if (supported && subscriptions.length) compiled.push({ id: row.id, kind: 'mvu-update-subscription', source: row.content, subscriptions });
    else pending.push(row.id);
  }
  return { version: 1, core: compiled.some(row => row.kind === 'mvu-core'), scripts: compiled, pending };
}

// AT calls this at intake, after selecting the book and authorizing original
// state. The generic mapping can synthesize an InitVar; never use it as proof.
export function classicMvuInitialForImport({ original, mapped, book, initial }) {
  const source = original.data ?? original.character ?? original;
  if (mapped.originalCard !== original || book !== (mapped.originalWorldbook ?? source.character_book) ||
      !Array.isArray(book?.entries)) return;
  const ext = source.extensions;
  const { tavern_helper, clean_room_mapping } = mapped.card.data.extensions;
  if (!tavern_helper.scripts.length || ![undefined, 'st-card'].includes(ext?.runtime_environment?.family) ||
      ext?.embedded_character || ext?.baseline_ai_update || clean_room_mapping.mvu.definitions.length ||
      [source, ext].some(row => row?.variableSchema !== undefined || row?.mvu?.schema !== undefined) ||
      mapped.agentAdaptationItems.some(item => item.kind === 'custom-script') ||
      cardTemplateSources(original).some(({ template }) => template.enabled !== false && template.disabled !== true)) return;
  const scripts = tavern_helper.scripts, plan = compileMvuHelpers(scripts);
  if (!plan.core) return;
  let initializer;
  for (const row of book.entries) {
    if (declaresMvuSubmit(row)) return;
    if (!/\[InitVar\]/i.test(row.comment ?? row.name ?? '')) continue;
    if (initializer) return;
    initializer = row;
  }
  if (!initializer) return;
  return classicMvuSetSource(plan, scripts, diagnoseScripts(scripts, plan), parseCardInitVariables(initializer.content), initial);
}

// A book example alone can enable core parsing without declaring a classic helper.
export function hasClassicStMvuCore(definition) {
  return definition.mvu?.core && definition.mvu.scripts?.some(script => script.kind === 'mvu-core') &&
    definition.family === 'st-card' && !definition.dialect && !isWorkshopSource(definition.original);
}

export function runMvuSubscribers(plan, state, { data, before, beforeState, unavailablePrevious } = {}) {
  const feeds = [];
  for (const script of plan?.scripts ?? []) for (const subscription of script.subscriptions ?? []) {
    const previous = subscription.previousParameter && beforeState !== undefined
      ? { ...before, stat_data: beforeState } : before ?? { stat_data: state };
    const old = subscription.previousParameter ? structuredClone(previous) : undefined;
    const guard = unavailablePrevious && subscription.previousParameter
      ? { previous: old, unavailable: unavailablePrevious } : undefined;
    runBody(subscription.body, { [subscription.parameter]: structuredClone(data ?? { stat_data: state }),
      ...(subscription.previousParameter ? { [subscription.previousParameter]: old } : {}) }, feeds, guard);
  }
  return feeds;
}
