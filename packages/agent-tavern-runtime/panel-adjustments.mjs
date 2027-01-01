import { parse } from '../compatibility/st-compat/vendor/acorn.mjs';
import { nonNarrativeRanges } from './memory-source-labels.mjs';
import { failure } from './protocol.mjs';

// Match the data flow in a single click handler, not JS substrings (which may
// be comments or display-only code). Unknown programs carry no inferred rule.
function member(node, key) {
  return node?.type === 'MemberExpression' && !node.computed && node.property.name === key;
}
function* nodes(node) {
  if (!node?.type) return;
  yield node;
  for (const child of Object.values(node)) {
    if (Array.isArray(child)) { for (const item of child) yield* nodes(item); }
    else if (child?.type) yield* nodes(child);
  }
}
function readsButton(node, button, key) {
  return member(node, key) && member(node.object, 'dataset') && node.object.object.name === button;
}

// Only follow the local constant chain that reaches the actual draft, not preview DOM writes.
function sendsSum(body, outer, button, sum) {
  const command = 1, amount = 2, sources = new Map();
  function flow(node) {
    if (readsButton(node, button, 'choiceCommand')) return command;
    if (node.type === 'Identifier') return sources.get(node.name) ?? 0;
    if (node.type === 'BinaryExpression' && node.operator === '+') return flow(node.left) | flow(node.right);
    if (node.type === 'LogicalExpression' && node.operator === '||') return flow(node.left) & command;
    if (node.type === 'CallExpression' && member(node.callee, 'trim')) return flow(node.callee.object);
    return 0;
  }
  for (const row of [...outer, ...body]) {
    if (row.type === 'VariableDeclaration' && row.kind === 'const') {
      for (const decl of row.declarations) if (decl.id.type === 'Identifier')
        sources.set(decl.id.name, decl === sum ? amount : flow(decl.init));
    }
    const call = row.expression;
    if (call?.type === 'CallExpression' && member(call.callee, 'triggerSlash') && call.callee.object.name === 'window' &&
        call.arguments.length === 1 && flow(call.arguments[0]) === (command | amount)) return true;
  }
  return false;
}

function provesAddition(script) {
  let program;
  try { program = parse(script, { ecmaVersion: 'latest' }); }
  catch (error) { if (error instanceof SyntaxError) return false; throw error; }
  for (const block of nodes(program)) {
    if (block.type !== 'Program' && block.type !== 'BlockStatement') continue;
    if (block.body.some((row, i) => row.expression && provesClick(row.expression, block.body, i))) return true;
  }
  return false;
}

function provesClick(call, block, offset) {
  if (call.type !== 'CallExpression' || !member(call.callee, 'addEventListener') || call.arguments[0]?.value !== 'click') return false;
  const button = call.callee.object.name, body = call.arguments[1]?.body?.body;
  if (!button || !Array.isArray(body)) return false;
  const locals = new Map();
  for (const row of body) {
    if (row.type !== 'VariableDeclaration' || row.kind !== 'const') continue;
    for (const decl of row.declarations) {
      const { id, init } = decl;
      if (id.type !== 'Identifier') continue;
      locals.set(id.name, init);
      if (init?.type !== 'BinaryExpression' || init.operator !== '+' || !member(init.left, 'bonus') ||
          locals.get(init.left.object.name)?.type !== 'CallExpression') continue;
      const extra = locals.get(init.right.name);
      if (extra?.operator !== '||' || extra.right.value !== 0) continue;
      const read = extra.left;
      if (!member(read.callee, 'parseInt') || read.callee.object.name !== 'Number' || read.arguments[1]?.value !== 10) continue;
      const raw = read.arguments[0];
      const value = raw.operator === '||' && raw.right.value === '0' ? raw.left : raw;
      if (readsButton(value, button, 'choiceModifier') && sendsSum(body, block.slice(0, offset), button, decl)) return true;
    }
  }
  return false;
}

const cache = new WeakMap();
export function hasIndependentBase(template) {
  if (!cache.has(template)) {
    const scripts = template.html.replace(/<!--[\s\S]*?-->/g, '').matchAll(/<script(?:\s+id=(?:"[^"]*"|'[^']*'))?\s*>([\s\S]*?)<\/script\s*>/gi);
    cache.set(template, Array.from(scripts).some(([, script]) => script.includes('choiceModifier') && provesAddition(script)));
  }
  return cache.get(template);
}

export function panelSources(messages) {
  const { deliveredTurn, originalVariableRules } = JSON.parse(messages[1].content);
  const tail = messages[0].content.split('\n').at(-1);
  const rules = originalVariableRules ?? (tail.startsWith('{') ? JSON.parse(tail).originalVariableRules : undefined);
  const sources = [];
  const { text } = deliveredTurn;
  if (typeof text === 'string') {
    // Require a contiguous quote in prose, not a value inside an option or update.
    let offset = 0;
    for (const { start, end } of nonNarrativeRanges(text)) {
      if (start > offset) sources.push(text.slice(offset, start));
      offset = end;
    }
    if (offset < text.length) sources.push(text.slice(offset));
  }
  for (const rule of rules ?? []) if (typeof rule.text === 'string') sources.push(rule.text);
  return sources;
}

function citesAmount(quote, amount, sources) {
  if (!Number.isSafeInteger(amount) || typeof quote !== 'string' || !/\p{L}/u.test(quote)) return false;
  const values = [...quote.matchAll(/[+-]\d+/g)];
  if (values.length !== 1 || Number(values[0][0]) !== amount) return false;
  // Check both ends in the source: clipping a quote must not turn +20 or +2.5 into +2.
  return sources.some(text => {
    for (let i = text.indexOf(quote); i >= 0; i = text.indexOf(quote, i + 1)) {
      const at = i + values[0].index;
      if (!/[\d.+-]/.test(text[at - 1]) && !/^(?:\d|\.\d)/.test(text.slice(at + values[0][0].length))) return true;
    }
    return false;
  });
}

export function assertPanelAdjustments(bindings, before, delta, sources) {
  const problems = [];
  for (const { path: [root, key], extra, reason } of bindings ?? []) {
    const rows = delta?.[root]?.set?.[key] ?? before[root][key];
    if (!Array.isArray(rows)) continue; // normal state validation owns type errors
    for (const [index, row] of rows.entries()) {
      const amount = row?.[extra], quote = row?.[reason];
      if (amount === 0) continue;
      if (citesAmount(quote, amount, sources)) continue;
      problems.push({ path: ['stateDelta', root, key], index, extra, reason, count: rows.length });
    }
  }
  if (problems.length) throw failure('STATE_DELTA_INVALID', '面板已另计档案值；额外修正缺少对应的独立情境原文依据',
    { reason: 'panel-additive-evidence', problems });
}
