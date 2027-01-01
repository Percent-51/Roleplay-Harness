import { parse } from './vendor/acorn.mjs';
import { parseStSlashCommand } from './slash-commands.mjs';

const unsupported = detail => Object.assign(new Error(`需回原环境：${detail}`), { code: 'ST_AUTHOR_SCRIPT_UNSUPPORTED' });
const id = (node, name) => node?.type === 'Identifier' && node.name === name;
const member = (node, name) => node?.type === 'MemberExpression' && !node.computed && !node.optional && id(node.property, name);
const trigger = node => id(node, 'triggerSlash') || member(node, 'triggerSlash') && id(node.object, 'window');

/** Recognize a complete original callback, including the common one-alias IIFE wrapper. */
export function compileAuthorCommandCallback(source, { slashCommands = false } = {}) {
  if (typeof source !== 'string' || new TextEncoder().encode(source).byteLength > 16384) throw unsupported('回调超过16KiB');
  let tree;
  try { tree = parse(source, { ecmaVersion: 'latest' }); } catch (cause) { throw Object.assign(unsupported(cause.message), { cause }); }
  if (tree.body.length !== 1 || tree.body[0].type !== 'ExpressionStatement') throw unsupported('推进回调不属于已接入子集');
  let call = tree.body[0].expression;
  if (call.type === 'CallExpression' && call.callee.type === 'FunctionExpression') {
    const fn = call.callee;
    if (fn.async || fn.generator || fn.params.length !== 1 || fn.params[0].type !== 'Identifier' || call.arguments.length !== 1 || call.arguments[0].type !== 'ThisExpression')
      throw unsupported('发送包装函数不属于已接入子集');
    const [declaration, conditional, ...extra] = fn.body.body;
    const variable = declaration?.declarations?.[0], alias = variable?.id?.name;
    if (extra.length || declaration?.type !== 'VariableDeclaration' || declaration.declarations.length !== 1 || variable.id.type !== 'Identifier' ||
      variable.init?.type !== 'LogicalExpression' || variable.init.operator !== '||' || !trigger(variable.init.left) || !trigger(variable.init.right) ||
      conditional?.type !== 'IfStatement' || conditional.alternate || conditional.test?.type !== 'BinaryExpression' || conditional.test.operator !== '===' ||
      conditional.test.left.type !== 'UnaryExpression' || conditional.test.left.operator !== 'typeof' || !id(conditional.test.left.argument, alias) ||
      conditional.test.right.type !== 'Literal' || conditional.test.right.value !== 'function' || conditional.consequent.type !== 'ExpressionStatement')
      throw unsupported('发送包装含未接入的分支或动作');
    call = conditional.consequent.expression;
    if (!id(call.callee, alias)) throw unsupported('包装函数调用不是原发送别名');
  } else if (!trigger(call.callee)) throw unsupported('按钮依赖未接入的作者函数');
  if (call.type !== 'CallExpression' || call.optional || call.arguments.length !== 1) throw unsupported('发送参数无效');
  const argument = call.arguments[0];
  if (argument.type === 'Literal' && typeof argument.value === 'string') {
    if (slashCommands) parseStSlashCommand(argument.value, { sessionVariables: true }); else parseAuthorSendTrigger(argument.value);
    return { kind: slashCommands ? 'st-command' : 'send-trigger', command: argument.value };
  }
  if (argument.type === 'CallExpression' && member(argument.callee, 'getAttribute') && argument.callee.object.type === 'ThisExpression' &&
    argument.arguments.length === 1 && argument.arguments[0].type === 'Literal' && /^data-[\w-]+$/.test(argument.arguments[0].value))
    return { kind: slashCommands ? 'st-command' : 'send-trigger', attribute: argument.arguments[0].value };
  // `triggerSlash(this.dataset.slash)` and `triggerSlash(el.dataset.slash)`.
  const aliases = new Set();
  const pending = [tree];
  while (pending.length) {
    const node = pending.pop();
    if (node.type === 'CallExpression' && node.callee?.type === 'FunctionExpression' && node.callee.params.length === 1 &&
      node.callee.params[0].type === 'Identifier' && node.arguments.length === 1 && node.arguments[0].type === 'ThisExpression')
      aliases.add(node.callee.params[0].name);
    if (node.type === 'VariableDeclarator' && node.id?.type === 'Identifier' && node.init?.type === 'ThisExpression') aliases.add(node.id.name);
    for (const value of Object.values(node)) for (const child of Array.isArray(value) ? value : [value])
      if (child && typeof child === 'object' && typeof child.type === 'string') pending.push(child);
  }
  const owner = node => node?.type === 'ThisExpression' || node?.type === 'Identifier' && aliases.has(node.name);
  const dataset = node => member(node, 'slash') && member(node.object, 'dataset') && owner(node.object.object);
  if (dataset(argument)) return { kind: slashCommands ? 'st-command' : 'send-trigger', attribute: 'data-slash' };
  // The option's own label is the player's action (AU01/AU05). It is not a
  // slash command; the host decides draft versus send, never this compiler.
  if ((member(argument, 'textContent') || member(argument, 'innerText')) && owner(argument.object))
    return { kind: 'element-text', textSource: argument.property.name };
  throw unsupported('发送文本不属于已接入的字面量或原元素属性');
}

/**
 * `this.dataset.slash = this.dataset.slash.replace('[X ', '[X id=' + Date.now() + ' ')`
 * is a per-click nonce rewrite (AU06). Compile the closed rewrite; the frame
 * applies it to its own attribute before sending, so no author code runs.
 */
export function compileAuthorSlashRewrite(source) {
  if (typeof source !== 'string' || new TextEncoder().encode(source).byteLength > 16384) return null;
  let tree;
  try { tree = parse(source, { ecmaVersion: 'latest' }); } catch { return null; }
  // The whole callback must be that one rewrite. Extracting the assignment out
  // of a callback that also navigates or fetches would silently drop the other
  // effect, so anything else in the source refuses the rewrite.
  if (tree.body.length !== 1 || tree.body[0].type !== 'ExpressionStatement') return null;
  const assigned = tree.body[0].expression;
  if (assigned?.type !== 'AssignmentExpression' || assigned.operator !== '=' || assigned.left?.type !== 'MemberExpression') return null;
  const target = assigned.left;
  if (!member(target, 'slash') || !member(target.object, 'dataset') || target.object.object?.type !== 'ThisExpression') return null;
  const call = assigned.right;
  if (call?.type !== 'CallExpression' || call.optional || call.arguments.length !== 2 || !member(call.callee, 'replace')) return null;
  const base = call.callee.object;
  if (base?.type !== 'MemberExpression' || !member(base, 'slash') || !member(base.object, 'dataset') || base.object.object?.type !== 'ThisExpression') return null;
  if (typeof call.arguments[0]?.value !== 'string') return null;
  const pieces = [];
  const flatten = node => {
    if (node?.type === 'Literal' && typeof node.value === 'string') { pieces.push({ literal: node.value }); return true; }
    if (node?.type === 'BinaryExpression' && node.operator === '+') return flatten(node.left) && flatten(node.right);
    if (node?.type === 'CallExpression' && !node.optional && node.arguments.length === 0 &&
      member(node.callee, 'now') && node.callee.object?.type === 'Identifier' && node.callee.object.name === 'Date') {
      pieces.push({ now: true }); return true;
    }
    // Math.random().toString(36).slice(2, 8): the receiver is the toString
    // call, whose own receiver is Math.random().
    if (node?.type === 'CallExpression' && !node.optional && node.arguments.length === 2 && member(node.callee, 'slice') &&
      node.arguments.every(row => row?.type === 'Literal' && Number.isSafeInteger(row.value)) &&
      node.callee.object?.type === 'CallExpression' && node.callee.object.arguments.length === 1 &&
      member(node.callee.object.callee, 'toString') && node.callee.object.callee.object?.type === 'CallExpression' &&
      node.callee.object.callee.object.arguments.length === 0 &&
      member(node.callee.object.callee.object.callee, 'random') &&
      node.callee.object.callee.object.callee.object?.type === 'Identifier' &&
      node.callee.object.callee.object.callee.object.name === 'Math' &&
      node.callee.object.arguments[0]?.type === 'Literal' && node.callee.object.arguments[0].value === 36) {
      const [start, end] = node.arguments.map(row => row.value);
      pieces.push({ random: [start, end] }); return true;
    }
    return false;
  };
  if (!flatten(call.arguments[1])) return null;
  return { find: call.arguments[0].value, pieces };
}

/** Apply a compiled rewrite inside the frame; the attribute is the only input. */
export function applyAuthorSlashRewrite(rewrite, value) {
  if (!rewrite || typeof value !== 'string') return value;
  let replacement = '';
  for (const piece of rewrite.pieces) {
    if (typeof piece.literal === 'string') replacement += piece.literal;
    else if (piece.now) replacement += String(Date.now());
    else if (piece.random) replacement += Math.random().toString(36).slice(piece.random[0] ?? 2, piece.random[1] ?? 8);
    else return value;
  }
  return value.replace(rewrite.find, replacement);
}

/** /send alone is append-only in ST, so it must never be silently converted to generation. */
export function parseAuthorSendTrigger(command) {
  if (typeof command !== 'string') throw unsupported('发送文本缺失');
  let plan;
  try { plan = parseStSlashCommand(command); } catch (cause) { throw Object.assign(unsupported(cause.message), { cause }); }
  if (plan.commands.length !== 2 || plan.commands[0].name !== 'send' || plan.commands[1].name !== 'trigger')
    throw unsupported('只接入 /send 文本 | /trigger，其他命令保留原语义');
  return { text: plan.commands[0].text };
}

export async function dispatchAuthorSendTrigger(session, command) {
  const { text } = parseAuthorSendTrigger(command);
  if (typeof session?.send !== 'function') throw unsupported('当前宿主未提供作者推进入口');
  const result = await session.send(text);
  return { status: 'applied', revision: result.revision, messageId: result.message?.id };
}
