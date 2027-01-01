import { parse } from './vendor/acorn.mjs';

const unsupported = detail => Object.assign(new Error(`该脚本未支持：${detail}`), { code: 'ST_AUTHOR_SCRIPT_UNSUPPORTED' });
const properties = new Set(['checked', 'value', 'textContent']);
const member = (node, name) => node?.type === 'MemberExpression' && !node.computed && !node.optional && node.property.name === name;
const identifier = (node, name) => node?.type === 'Identifier' && node.name === name;
const lookup = node => node?.type === 'CallExpression' && !node.optional &&
  (member(node.callee, 'getElementById') || member(node.callee, 'querySelector')) && identifier(node.callee.object, 'document') &&
  node.arguments.length === 1 && node.arguments[0].type === 'Literal' && typeof node.arguments[0].value === 'string';
const target = node => node?.type === 'ThisExpression' || lookup(node);

/** Closed syntax, not a blacklist over arbitrary JavaScript. No author source is executed by the compiler. */
export function compileAuthorCallback(source) {
  if (typeof source !== 'string' || new TextEncoder().encode(source).byteLength > 16384) throw unsupported('回调超过16KiB');
  let tree;
  try { tree = parse(source, { ecmaVersion: 'latest', allowReturnOutsideFunction: true }); }
  catch (cause) { throw Object.assign(unsupported(cause.message), { cause }); }
  const nodes = [tree]; let count = 0;
  while (nodes.length) {
    const node = nodes.pop(); if (++count > 1024) throw unsupported('回调超过1024个节点');
    for (const value of Object.values(node)) for (const child of Array.isArray(value) ? value : [value])
      if (child && typeof child === 'object' && typeof child.type === 'string') nodes.push(child);
  }
  // This MVP permits one local write per click. Keep native radio-group and textContent semantics,
  // rather than pretending a multi-write transaction is equivalent to ordinary DOM JavaScript.
  let assignments = 0;
  for (const statement of tree.body) {
    if (statement.type === 'EmptyStatement' || statement.type === 'ReturnStatement') continue;
    const node = statement.expression;
    if (node?.type === 'AssignmentExpression') { if (++assignments > 1) throw unsupported('每次点击最多一次局部赋值'); }
    else if (node?.type !== 'CallExpression') throw unsupported('回调语句须为局部赋值或事件控制');
  }
  const visit = node => {
    if (node.type === 'Program') { node.body.forEach(visit); return; }
    if (node.type === 'EmptyStatement') return;
    if (node.type === 'ExpressionStatement') { visit(node.expression); return; }
    if (node.type === 'ReturnStatement' && node.argument?.type === 'Literal' && node.argument.value === false) return;
    if (node.type === 'Literal' && (node.value === null || ['string', 'boolean', 'number'].includes(typeof node.value)) && !node.regex && !node.bigint) return;
    if (node.type === 'UnaryExpression' && node.operator === '!') { visit(node.argument); return; }
    if ((node.type === 'BinaryExpression' && ['+', '===', '!=='].includes(node.operator)) ||
      (node.type === 'LogicalExpression' && ['&&', '||'].includes(node.operator))) { visit(node.left); visit(node.right); return; }
    if (node.type === 'ConditionalExpression') { visit(node.test); visit(node.consequent); visit(node.alternate); return; }
    if (node.type === 'MemberExpression' && !node.computed && properties.has(node.property.name) && target(node.object)) return;
    if (node.type === 'AssignmentExpression' && node.operator === '=' && node.left.type === 'MemberExpression' && !node.left.computed &&
      properties.has(node.left.property.name) && target(node.left.object)) { visit(node.right); return; }
    if (node.type === 'CallExpression' && !node.optional && node.arguments.length === 0 &&
      (member(node.callee, 'preventDefault') || member(node.callee, 'stopPropagation')) && identifier(node.callee.object, 'event')) return;
    throw unsupported(node.type);
  };
  // Nested assignments would add a second write despite the top-level statement limit.
  const nestedWrite = node => node && typeof node === 'object' && (node.type === 'AssignmentExpression' ||
    Object.values(node).some(value => Array.isArray(value) ? value.some(nestedWrite) : nestedWrite(value)));
  for (const statement of tree.body) if (statement.expression?.type === 'AssignmentExpression' && nestedWrite(statement.expression.right))
    throw unsupported('赋值右侧不能再次赋值');
  visit(tree); return tree;
}

/** Embedded verbatim only in the opaque document. AST operations never traverse native JS properties. */
export function runAuthorCallback(tree, { document, element, event }) {
  const changes = [];
  const target = node => {
    const found = node.type === 'ThisExpression' ? element : node.callee.property.name === 'getElementById'
      ? document.getElementById(node.arguments[0].value) : document.querySelector(node.arguments[0].value);
    if (!found) throw Object.assign(new Error('该脚本未支持：目标元素不存在'), { code: 'ST_AUTHOR_SCRIPT_UNSUPPORTED' });
    return found;
  };
  const get = (node, property) => target(node)[property];
  const expr = node => {
    if (node.type === 'Literal') return node.value;
    if (node.type === 'UnaryExpression') return !expr(node.argument);
    if (node.type === 'MemberExpression') return get(node.object, node.property.name);
    if (node.type === 'ConditionalExpression') return expr(node.test) ? expr(node.consequent) : expr(node.alternate);
    if (node.type === 'LogicalExpression') { const left = expr(node.left); return node.operator === '&&' ? left && expr(node.right) : left || expr(node.right); }
    if (node.type === 'BinaryExpression') { const left = expr(node.left), right = expr(node.right);
      return node.operator === '+' ? left + right : node.operator === '===' ? left === right : left !== right; }
    if (node.type === 'CallExpression') { event[node.callee.property.name](); return undefined; }
    if (node.type === 'AssignmentExpression') {
      const element = target(node.left.object), property = node.left.property.name, value = expr(node.right);
      if (property === 'checked' ? typeof value !== 'boolean' : !['string', 'number', 'boolean'].includes(typeof value))
        throw Object.assign(new Error('该脚本未支持：赋值类型不匹配'), { code: 'ST_AUTHOR_SCRIPT_UNSUPPORTED' });
      element[property] = value; changes.push({ elementId: element.id, property, value: element[property] }); return value;
    }
    throw Object.assign(new Error('该脚本未支持：无效执行计划'), { code: 'ST_AUTHOR_SCRIPT_UNSUPPORTED' });
  };
  for (const statement of tree.body) {
    if (statement.type === 'ReturnStatement') break;
    if (statement.type === 'ExpressionStatement') expr(statement.expression);
  }
  return changes;
}
