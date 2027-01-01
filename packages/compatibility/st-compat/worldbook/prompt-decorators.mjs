// SPDX-License-Identifier: AGPL-3.0
// ST-Prompt-Template 1.17.9, handler.ts:95–123. Ordinary single headers only;
// see docs/st-worldbook-prompt-decorators.md for the supported expressions.
import { parse } from '../vendor/acorn.mjs';

const specialComments = ['[InitialVariables]', '@INJECT', '[GENERATE:', '[RENDER:', '[Preprocessing]'];

function ordinaryEntry(entry) {
  return entry.enabled !== false && !entry.disabled && !entry.disable && !entry.decorators?.length &&
    !(typeof entry.comment === 'string' && specialComments.some(marker => entry.comment.includes(marker)));
}

export function privatePromptBody(entry) {
  const source = entry.content;
  if (!source?.startsWith('@@private') || !ordinaryEntry(entry)) return;
  const header = /^@@private(?:\r?\n|$)/.exec(source);
  if (!header || source.startsWith('@@', header[0].length)) return;
  return source.slice(header[0].length);
}

// Only separate the control line of an existing candidate. Pre-scan execution
// and transforming a keyword list are different stages of the upstream plugin.
export function preprocessingPromptBody(entry) {
  const source = entry.content;
  if (!source?.startsWith('@@preprocessing') || entry.constant !== true ||
      entry.sourceBook !== undefined || !ordinaryEntry(entry)) return;
  for (const keys of [entry.keys, entry.key, entry.secondary_keys, entry.keysecondary]) {
    if (keys != null && keys !== '' && !(Array.isArray(keys) && !keys.length)) return;
  }
  const header = /^@@preprocessing(?:\r?\n|$)/.exec(source);
  if (!header || source.startsWith('@@', header[0].length)) return;
  return source.slice(header[0].length);
}

const oneArgument = node => node.type === 'CallExpression' && !node.optional && node.arguments.length === 1;
const calls = (node, name) => oneArgument(node) && node.callee.type === 'Identifier' && node.callee.name === name;
const literal = (node, type) => node.type === 'Literal' && typeof node.value === type;

// Read data, never evaluate the condition as a script. An unsupported expression
// is different from an accepted expression whose value is missing (falsy).
function readCondition(expression, variables) {
  if (literal(expression, 'boolean')) return expression.value;
  const comparison = expression.type === 'BinaryExpression' && expression.operator === '===';
  const left = comparison ? expression.left : expression;
  let read = left, prefix;
  if (comparison && !literal(expression.right, 'boolean')) {
    if (!literal(expression.right, 'number') || expression.right.value !== 0 || !oneArgument(left) ||
        left.callee.type !== 'MemberExpression' || left.callee.computed || left.callee.optional ||
        left.callee.property.name !== 'indexOf' || !literal(left.arguments[0], 'string') ||
        !calls(left.callee.object, 'String')) return;
    const fallback = left.callee.object.arguments[0];
    if (fallback.type !== 'LogicalExpression' || fallback.operator !== '||' ||
        !literal(fallback.right, 'string') || fallback.right.value !== '') return;
    read = fallback.left;
    prefix = left.arguments[0].value;
  }
  if (!calls(read, 'getvar') || !literal(read.arguments[0], 'string')) return;
  const path = read.arguments[0].value;
  if (!/^stat_data(?:\.[\p{L}\p{N}_$-]+|\[\d+\])+$/u.test(path)) return;
  const keys = path.replace(/\[(\d+)\]/g, '.$1').split('.');
  if (keys.some(key => ['__proto__', 'prototype', 'constructor'].includes(key))) return;
  // Like the template's _.get, prefer a complete key on the captured variable
  // object. Never traverse inherited members or parse strings as JSON.
  let value = variables;
  for (const key of Object.hasOwn(variables, path) ? [path] : keys) {
    if (value == null || !Object.hasOwn(value, key)) {
      if (value != null && key in Object(value)) return;
      value = undefined;
      break;
    }
    value = value[key];
  }
  if (prefix !== undefined) {
    if (value !== null && typeof value === 'object') return;
    return String(value || '').startsWith(prefix);
  }
  return comparison ? value === expression.right.value : Boolean(value);
}

export function conditionalPromptEntry(entry, variables) {
  const source = entry.content;
  if (!source?.startsWith('@@if ') || !ordinaryEntry(entry)) return;
  const header = /^@@if ([^\r\n]+)(?:\r?\n|$)/.exec(source);
  if (!header || source.startsWith('@@', header[0].length) || header[1].includes('<%') || header[1].includes('%>')) return;
  let program;
  const comments = [];
  try { program = parse('(' + header[1] + ')', { ecmaVersion: 'latest', onComment: comments }); }
  catch { return; }
  if (comments.length || program.body.length !== 1 || program.body[0].type !== 'ExpressionStatement') return;
  const matches = readCondition(program.body[0].expression, variables);
  if (matches !== undefined) return { matches, body: source.slice(header[0].length) };
}

// Keep the outer EJS output buffer and discard the inner function's return
// value. This is applied only at the existing point of template execution.
export function scopePrivateTemplate(source) {
  return '<% await (async () => { %>' + source + '<% })(); %>';
}
