import { authorAssetSpans } from '../../html-author-panels.mjs';
import { parse } from '../vendor/acorn.mjs';
import { decodeHTML, decodeHTMLAttribute } from '../vendor/entities.mjs';

const call = (node, count) => node?.type === 'CallExpression' && !node.optional && node.arguments.length === count;
const literal = (node, value) => node?.type === 'Literal' && node.value === value;
const body = node => node.type === 'BlockStatement' ? node.body : [node];
function terms(node, op) {
  if (node.type !== 'LogicalExpression' || node.operator !== op) return [node];
  return [...terms(node.left, op), ...terms(node.right, op)];
}

// Match data flow, not labels or a selector. Nothing from the handler is run.
function sendsOwnText(source) {
  const tree = parse(source, { ecmaVersion: 'latest' });
  let statements = tree.body;
  const refs = new Map([['document', 'doc'], ['window', 'win']]);
  const wrapper = statements[0]?.expression;
  if (statements.length === 1 && call(wrapper, 1) && wrapper.arguments[0].type === 'ThisExpression') {
    const fn = wrapper.callee;
    if (fn.type !== 'FunctionExpression' || fn.id || fn.async || fn.generator || fn.params.length !== 1 ||
        fn.params[0].type !== 'Identifier' || refs.has(fn.params[0].name)) return false;
    refs.set(fn.params[0].name, 'self');
    statements = fn.body.body;
  } else refs.set('this', 'self');

  function ref(node) {
    if (node?.type === 'ThisExpression') return refs.get('this');
    if (node?.type === 'Identifier') return refs.get(node.name);
    if (node?.type === 'MemberExpression' && !node.computed && !node.optional && node.property.type === 'Identifier') {
      const base = ref(node.object);
      if (base) return base + '.' + node.property.name;
    }
  }
  function binding(expr) {
    if (ref(expr) === 'self.ownerDocument') return 'doc';
    if (expr.type === 'LogicalExpression' && expr.operator === '||' &&
        ref(expr.left) === 'doc.defaultView' && ref(expr.right) === 'win') return 'win';
    if (call(expr, 1) && ref(expr.callee) === 'doc.getElementById' && literal(expr.arguments[0], 'app')) return 'app';
    if (call(expr, 0) && expr.callee.type === 'MemberExpression' &&
        !expr.callee.computed && !expr.callee.optional && expr.callee.property.name === 'trim') {
      const target = expr.callee.object;
      if (ref(target) === 'self.textContent' || target.type === 'LogicalExpression' && target.operator === '||' &&
          ref(target.left) === 'self.textContent' && literal(target.right, '')) return 'text';
    }
    const chain = terms(expr, '&&').map(ref);
    const path = ['app', 'app._vnode', 'app._vnode.component', 'app._vnode.component.setupState'];
    if (chain.length === 1 && chain[0] === path.at(-1) ||
        chain.length === path.length && chain.every((v, i) => v === path[i])) return 'vm';
  }
  const not = (node, value) => node.type === 'UnaryExpression' && node.operator === '!' && ref(node.argument) === value;
  const typeCheck = (node, key, op) => node.type === 'BinaryExpression' && node.operator === op &&
    node.left.type === 'UnaryExpression' && node.left.operator === 'typeof' && ref(node.left.argument) === key && literal(node.right, 'function');
  function unavailable(node) {
    if (not(node, 'vm') || typeCheck(node, 'vm.sendMessage', '!==')) return true;
    const check = node.argument;
    return node.type === 'UnaryExpression' && node.operator === '!' && check.type === 'BinaryExpression' &&
      check.operator === 'in' && literal(check.left, 'pendingCardInteraction') && ref(check.right) === 'vm';
  }
  function guard(stmt) {
    if (stmt.type !== 'IfStatement' || stmt.alternate) return false;
    const list = body(stmt.consequent), last = list.at(-1);
    if (last?.type !== 'ReturnStatement' || last.argument) return false;
    if (not(stmt.test, 'text') || ref(stmt.test) === 'vm.isRecognizingImages') return list.length === 1;
    if (terms(stmt.test, '||').every(unavailable)) {
      const note = list[0].expression;
      return list.length === 1 || list.length === 2 && call(note, 1) && ref(note.callee) === 'win.alert' &&
        note.arguments[0].type === 'Literal' && typeof note.arguments[0].value === 'string';
    }
    if (ref(stmt.test) !== 'vm.isConversationBusy') return false;
    if (list.length === 1) return true;
    const busy = list[0];
    if (list.length !== 2 || busy.type !== 'IfStatement' || busy.alternate || !typeCheck(busy.test, 'win.triggerSlash', '===')) return false;
    const actions = body(busy.consequent), relay = actions[0]?.expression;
    return actions.length === 1 && call(relay, 1) && ref(relay.callee) === 'win.triggerSlash' && ref(relay.arguments[0]) === 'text';
  }
  for (const stmt of statements.slice(0, -2)) {
    if (stmt.type !== 'VariableDeclaration') {
      if (!guard(stmt)) return false;
      continue;
    }
    for (const { id, init } of stmt.declarations) {
      if (id.type !== 'Identifier' || refs.has(id.name) || !init) return false;
      const key = binding(init);
      if (!key || [...refs.values()].includes(key) && !['doc', 'win'].includes(key)) return false;
      refs.set(id.name, key);
    }
  }
  const stage = statements.at(-2)?.expression, send = statements.at(-1)?.expression;
  return stage?.type === 'AssignmentExpression' && stage.operator === '=' && ref(stage.left) === 'vm.pendingCardInteraction' &&
    ref(stage.right) === 'text' && call(send, 0) && ref(send.callee) === 'vm.sendMessage';
}

// Read one static row of text-only controls. Each capture must occupy a whole
// text node. Other attributes, scripts and descendants cannot supply actions.
function declaration(template) {
  const spans = authorAssetSpans(template);
  if (!spans.length) return;
  const tags = spans.map(({ start, end }) => template.slice(start, end));
  const wrapper = /^<(div|nav|section)\b/i.exec(tags[0]);
  const first = wrapper ? 1 : 0, end = tags.length - first;
  if (first >= end || (end - first) % 2) return;
  const slots = new Map(), seen = new Set();
  for (let i = 0; i < end; i += i < first ? 1 : 2) {
    const tag = tags[i], open = /^<([a-z]+)\b/i.exec(tag);
    if (!open || tag.includes('$')) return;
    const name = open[1].toLowerCase();
    if (tags[i < first ? end : i + 1].toLowerCase() !== '</' + name + '>') return;
    if (i >= first && name !== 'span' && name !== 'button') return;
    const attrs = /\s+([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/gy;
    let at = open[0].length, handler;
    const names = new Set();
    for (;;) {
      attrs.lastIndex = at;
      const item = attrs.exec(tag);
      if (!item) break;
      const key = item[1].toLowerCase(), value = decodeHTMLAttribute(item[2] ?? item[3]);
      if (names.has(key)) return;
      names.add(key); at = attrs.lastIndex;
      if (key === 'onclick') {
        if (i < first || !seen.has(value) && !sendsOwnText(value)) return;
        seen.add(value);
        handler = [item.index + item[0].indexOf(item[1]), at];
      } else if (!['id', 'class', 'title'].includes(key) && !(['role', 'type'].includes(key) && value === 'button')) return;
    }
    if (tag.slice(at).trim() !== '>') return;
    if (i < first) continue;
    const capture = template.slice(spans[i].end, spans[i + 1].start).trim();
    if (!handler || !/^\$[1-9]\d*$/.test(capture)) return;
    slots.set(i, handler);
  }
  const gaps = spans.map(({ end }, i) => template.slice(end, spans[i + 1]?.start));
  if (template.slice(0, spans[0].start).trim() || gaps.some((text, i) => !slots.has(i) && text.trim())) return;
  return { tags, slots, gaps };
}

export function fixedActionDraft(replaceString, panelHtml) {
  if (typeof replaceString !== 'string' || typeof panelHtml !== 'string' ||
      !replaceString.includes('pendingCardInteraction') || !panelHtml.includes('pendingCardInteraction')) return;
  let plan;
  try { plan = declaration(replaceString); }
  catch (error) {
    if (!(error instanceof SyntaxError || error instanceof RangeError)) throw error;
  }
  if (!plan) return;
  const { tags, slots, gaps } = plan;
  const spans = authorAssetSpans(panelHtml);
  let found;
  outer: for (let index = 0; index <= spans.length - tags.length; index++) {
    const choices = [];
    for (let i = 0; i < tags.length; i++) {
      const { start, end } = spans[index + i];
      if (end - start !== tags[i].length || !panelHtml.startsWith(tags[i], start)) continue outer;
      if (i === tags.length - 1) break;
      const next = spans[index + i + 1], raw = panelHtml.slice(end, next.start);
      if (!slots.has(i)) {
        if (raw !== gaps[i]) continue outer;
        continue;
      }
      if (/[<\0]/.test(raw)) continue outer;
      const text = decodeHTML(raw.replace(/\r\n?/g, '\n')).trim();
      if (!text) continue;
      const [left, right] = slots.get(i);
      choices.push({ slot: [start, next.end], handler: [start + left, start + right], text });
    }
    if (found) return;
    found = choices;
  }
  return found?.length ? found : undefined;
}
