import { parse } from '../vendor/acorn.mjs';

const syntax = { ecmaVersion: 'latest', sourceType: 'script' };
const unsupported = () => Object.assign(new Error('原开场初始化须来自唯一、未改写的隐藏函数声明'), { code: 'ORIGINAL_UI_INITIALIZER' });
const id = (node, name) => node?.type === 'Identifier' && node.name === name;
const member = (node, key) => node?.type === 'MemberExpression' && !node.computed && !node.optional && id(node.property, key);
const unaryCall = node => node?.type === 'CallExpression' && !node.optional && node.arguments.length === 1;

// Match the two local bindings in the original inline handler:
//   container = button.closest(literal); source = container.querySelector(literal)
//   (0, eval)(decodeURIComponent(source.value))(container)
function binding(button, source) {
  const program = parse(source, syntax), entry = program.body[0]?.expression;
  if (program.body.length !== 1 || entry?.type !== 'CallExpression' || entry.callee.type !== 'FunctionExpression' ||
      entry.arguments[0]?.type !== 'ThisExpression' || entry.callee.params[0]?.type !== 'Identifier') throw unsupported();
  const declarations = [], calls = [], stack = [entry.callee.body];
  while (stack.length) {
    const node = stack.pop();
    if (node.type === 'VariableDeclarator') declarations.push(node);
    if (unaryCall(node) && unaryCall(node.callee) && node.callee.callee.type === 'SequenceExpression') calls.push(node);
    for (const item of Object.values(node)) for (const child of Array.isArray(item) ? item : [item])
      if (child && typeof child.type === 'string') stack.push(child);
  }
  if (calls.length !== 1) throw unsupported();
  const [call] = calls, sequence = call.callee.callee.expressions, decode = call.callee.arguments[0];
  if (sequence.length !== 2 || sequence[0].value !== 0 || !id(sequence[1], 'eval') || !unaryCall(decode) ||
      !id(decode.callee, 'decodeURIComponent') || !member(decode.arguments[0], 'value')) throw unsupported();
  const container = call.arguments[0], field = decode.arguments[0].object;
  const selector = (variable, owner, method) => {
    if (variable.type !== 'Identifier') throw unsupported();
    const matches = declarations.filter(row => id(row.id, variable.name));
    const init = matches[0]?.init;
    if (matches.length !== 1 || !unaryCall(init) || !member(init.callee, method) || !id(init.callee.object, owner.name) ||
        init.arguments[0].type !== 'Literal' || typeof init.arguments[0].value !== 'string') throw unsupported();
    return init.arguments[0].value;
  };
  const rootSelector = selector(container, entry.callee.params[0], 'closest');
  const fieldSelector = selector(field, container, 'querySelector');
  const root = button.closest(rootSelector), fields = root?.querySelectorAll(fieldSelector);
  if (fields?.length !== 1 || fields[0].localName !== 'textarea' || !fields[0].hidden && fields[0].style.display !== 'none') throw unsupported();
  return { root, field: fields[0], rootSelector, fieldSelector,
    handler: source.slice(0, call.start) + `${field.name}.__originalStart(${container.name})` + source.slice(call.end) };
}

// Serialized only inside the already authorized opaque document. No runtime
// text is compiled, even when a card or user changes the textarea after load.
function bindInitializer(start, rootSelector, fieldSelector) {
  const root = document.querySelector(rootSelector), field = root.querySelector(fieldSelector), original = field.value;
  Object.defineProperty(field, '__originalStart', { value(container) {
    if (this !== field || !root.isConnected || container !== root || root.querySelectorAll(fieldSelector).length !== 1 ||
        root.querySelector(fieldSelector) !== field || field.value !== original)
      throw new Error('原开场初始化来源已改变');
    return start(root);
  } });
}

function initializerPlan(doc) {
  const buttons = [...doc.querySelectorAll('[onclick]')].filter(button => /\beval\b/.test(button.getAttribute('onclick')));
  if (!buttons.length) return;
  const plans = buttons.map(button => binding(button, button.getAttribute('onclick')));
  const { root, field, rootSelector, fieldSelector } = plans[0];
  if (doc.querySelectorAll(rootSelector).length !== 1 || plans.some(plan => plan.root !== root || plan.field !== field) ||
      doc.querySelector('script,iframe,object,embed')) throw unsupported();
  return { buttons, plans, field, rootSelector, fieldSelector };
}

/** ST may restyle the form, but not substitute its initializer or its callbacks. */
export function prepareLiteralInitializer(doc, original = doc) {
  try {
    const plan = initializerPlan(doc);
    if (!plan && original === doc) return;
    if (!plan) throw unsupported();
    const { buttons, plans, field, rootSelector, fieldSelector } = plan;
    const authored = original === doc ? plan : initializerPlan(original);
    if (!authored || authored.field.value !== field.value || authored.buttons.length !== buttons.length ||
        authored.buttons.some((button, i) => button.getAttribute('onclick') !== buttons[i].getAttribute('onclick'))) throw unsupported();
    const source = decodeURIComponent(authored.field.value);
    const tree = parse(source, syntax), fn = tree.body[0]?.expression;
    if (tree.body.length !== 1 || fn?.type !== 'FunctionExpression' || fn.async || fn.generator || fn.params.length !== 1 ||
        fn.params[0].type !== 'Identifier' || /<\/script|<!--|<script\b/i.test(source)) throw unsupported();
    // Emit only the parsed function range, not surrounding comments or text.
    const selectors = JSON.stringify([rootSelector, fieldSelector]).replaceAll('<', '\\u003c');
    const script = doc.createElement('script');
    script.textContent = `(${bindInitializer.toString()})((${source.slice(fn.start, fn.end)}),...${selectors});`;
    doc.body.append(script);
    buttons.forEach((button, index) => button.setAttribute('onclick', plans[index].handler));
  } catch { throw unsupported(); }
}
