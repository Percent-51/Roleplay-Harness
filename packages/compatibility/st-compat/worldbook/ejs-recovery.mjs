// SPDX-License-Identifier: AGPL-3.0
import { parse } from '../vendor/acorn.mjs';

// Match the delimiters of the bundled EJS (vendor/ejs-sandbox/ejs.js:61,
// 729–794, 850–929). Only a failed worldbook render takes this path. Do not
// compile a second template or inspect any partial output from the guest.
const delimiter = /<%%|%%>|<%[=_#-]?|[-_]?%>/g;

function mayLeave(node) {
  if (!node || typeof node !== 'object') return false;
  if (node.type === 'ReturnStatement' || node.type === 'ThrowStatement') return true;
  if (['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression'].includes(node.type)) return false;
  return Object.values(node).some(mayLeave);
}

export function recoverWorldbookText(source) {
  const first = source.indexOf('<%');
  if (first === -1) return source;
  const prefix = source.slice(0, first);
  const literals = new Map();
  let program = '', start = 0, tag;
  // Only an expression statement at this exact offset can own the text.
  // Strings, comments and lookalike statements in author code own nothing.
  function literal(end) {
    if (end === start) return;
    program += '\n';
    literals.set(program.length, source.slice(start, end));
    program += '0;\n';
  }
  for (const { 0: token, index } of source.matchAll(delimiter)) {
    if (token === '<%%' || token === '%%>') return prefix;
    if (token.startsWith('<%')) {
      if (tag) return prefix;
      literal(index);
      tag = token;
    } else {
      if (!tag) return prefix;
      const code = source.slice(start, index);
      if (tag === '<%=' || tag === '<%-') program += '\n;(' + code.replace(/;(\s*)$/, '$1') + '\n);\n';
      else if (tag !== '<%#') program += '\n;' + code + '\n';
      tag = undefined;
    }
    start = index + token.length;
  }
  if (tag) return prefix;
  literal(source.length);

  // Parse all fragments together: control flow routinely spans several tags.
  // Never walk into a conditional body to salvage its text. A standalone
  // failing statement has no alternative arm (e.g. 潮<% throw ... %>落).
  let text = '';
  try {
    const { body } = parse(program, { ecmaVersion: 'latest', allowAwaitOutsideFunction: true, allowReturnOutsideFunction: true });
    for (const statement of body) {
      if (statement.type === 'ExpressionStatement' && literals.has(statement.start)) text += literals.get(statement.start);
      if (statement.type !== 'ThrowStatement' && mayLeave(statement)) break;
    }
  } catch (cause) {
    if (cause instanceof SyntaxError || cause instanceof RangeError) return prefix;
    throw cause;
  }
  return text;
}
