import { authorAssetSpans } from '../../html-author-panels.mjs';
import { parse } from '../vendor/acorn.mjs';
import { uniqueMembers } from '../session-update-object-paths.mjs';

const one = list => list?.length === 1 ? list[0] : undefined;
const id = node => node?.type === 'Identifier' ? node.name : undefined;
const variable = statement => one(statement?.declarations);
const statement = node => node?.type === 'BlockStatement' ? one(node.body) : node;
const returned = node => node?.type === 'ReturnStatement' ? node.argument : undefined;
const literal = node => node?.type === 'Literal' ? node.value : undefined;
const assigns = node => node?.type === 'AssignmentExpression' && node.operator === '=';
const call = (node, n) => node?.type === 'CallExpression' && !node.optional && node.arguments.length === n;

// Keep the index variable in the path: a test on one row never selects another.
function path(node) {
  if (node?.type !== 'MemberExpression' || node.optional) return id(node);
  const base = path(node.object), key = id(node.property);
  if (base && key) return base + (node.computed ? '[' + key + ']' : '.' + key);
}

function terms(node) {
  if (node?.type !== 'LogicalExpression' || node.operator !== '&&') return [node];
  return [...terms(node.left), ...terms(node.right)];
}

function guardedRead(node, base, field) {
  const [guard, read, ...extra] = terms(node);
  return !extra.length && path(guard) === base && path(read) === base + '.' + field;
}

function indexed(loop, list) {
  const offset = variable(loop?.init), i = id(offset?.id);
  if (loop?.type === 'ForStatement' && i && literal(offset.init) === 0 && loop.test?.operator === '<' &&
      id(loop.test.left) === i && path(loop.test.right) === list + '.length' &&
      loop.update?.operator === '++' && id(loop.update.argument) === i) return list + '[' + i + ']';
}

function tried(fn) {
  const attempt = one(fn?.body.body);
  if (attempt?.type === 'TryStatement' && !attempt.finalizer &&
      literal(returned(one(attempt.handler?.body.body))) === null) return attempt.block.body;
}

// The author reads the content of the one matching row in the current card.
// Return the reference to its static title, not a match against arbitrary JS.
function titleRef(fn) {
  const input = id(one(fn?.params));
  if (!input || fn.body.body.length !== 3) return;
  const [select, loop, empty] = fn.body.body;
  const list = variable(select), key = id(list?.id), choice = list?.init;
  if (!key || choice?.type !== 'ConditionalExpression' || choice.alternate.type !== 'ArrayExpression' ||
      choice.alternate.elements.length || path(choice.consequent) !== input + '.worldInfo' || literal(returned(empty)) !== '') return;
  const [active, array, ...more] = terms(choice.test);
  if (more.length || id(active) !== input || !call(array, 1) || path(array.callee) !== 'Array.isArray' ||
      path(array.arguments[0]) !== input + '.worldInfo') return;
  const row = indexed(loop, key), guard = statement(loop.body);
  if (!row || guard?.type !== 'IfStatement' || guard.alternate || path(returned(statement(guard.consequent))) !== row + '.content') return;
  const checks = terms(guard.test), compare = checks.find(test => test.operator === '===' && path(test.left) === row + '.comment');
  if (compare && checks.every(check => check === compare || path(check) === row || path(check) === row + '.content'))
    return id(compare.right);
}

function appRoot(node) {
  return call(node, 1) && path(node.callee) === 'parent.document.querySelector' && literal(node.arguments[0]) === '#app';
}

// The newer reader enumerates component views. Only the local proxy path and
// an explicit nonempty character identity check justify the extra marker.
function checksIdentity(fn) {
  const lines = tried(fn);
  if (!lines || lines.length !== 5) return false;
  const [root, views, choices, loop, end] = lines, app = variable(root);
  if (!appRoot(app?.init) || literal(returned(end)) !== null) return false;
  const component = one(views.declarations?.filter(binding =>
    path(terms(binding.init).at(-1)) === id(app.id) + '._vnode.component'));
  const list = variable(choices), row = indexed(loop, id(list?.id));
  if (!row || !component || !list?.init?.elements?.some(item => guardedRead(item, id(component.id), 'proxy'))) return false;
  const body = loop.body.body;
  if (!Array.isArray(body) || body.length !== 3) return false;
  const [read, unwrap, guard] = body, character = variable(read), name = id(character?.id);
  const assign = statement(unwrap.consequent)?.expression;
  return !!name && guardedRead(character.init, row, 'currentCharacter') &&
    guardedRead(unwrap.test, name, '__v_isRef') && assigns(assign) && id(assign.left) === name &&
    path(assign.right) === name + '.value' && guardedRead(guard.test, name, 'uuid') &&
    id(returned(statement(guard.consequent))) === name;
}

function emptyResult(node) {
  if (literal(node) === null) return true;
  const field = one(node?.properties);
  return field?.type === 'Property' && !field.computed && id(field.key) === 'card' && literal(field.value) === '';
}

function readProgram(fn, functions) {
  if (!fn || fn.params.length) return;
  const legacy = tried(fn);
  let read, source, result;
  if (legacy) {
    if (legacy.length !== 5) return;
    const [init, fallback, character, lookup, done] = legacy;
    const app = init.declarations?.[0], use = statement(fallback.consequent)?.expression;
    if (!appRoot(app?.init) || !assigns(use) || !id(use.left) ||
        path(use.right) !== id(app.id) + '._vnode.component.setupState') return;
    read = variable(character);
    if (!guardedRead(read?.init, id(use.left), 'currentCharacter')) return;
    source = variable(lookup);
    if (source?.init?.type !== 'ConditionalExpression' || id(source.init.test) !== id(read.id) ||
        literal(source.init.alternate) !== '') return;
    result = returned(done);
  } else {
    const [start, guard, lookup, done] = fn.body.body;
    read = variable(start);
    if (fn.body.body.length !== 4 || !call(read?.init, 0) || !checksIdentity(functions.get(id(read.init.callee))) ||
        literal(returned(statement(guard.consequent))) !== null) return;
    source = variable(lookup);
    result = returned(done);
  }
  const selected = legacy ? source.init.consequent : source?.init;
  if (!id(read.id) || !call(selected, 1) || id(selected.arguments[0]) !== id(read.id) ||
      result?.type !== 'ConditionalExpression' || id(result.test) !== id(source.id) || !emptyResult(result.alternate)) return;
  let decode = result.consequent;
  if (decode.operator === '||' && emptyResult(decode.right)) decode = decode.left;
  if (!call(decode, 1) || id(decode.arguments[0]) !== id(source.id)) return;
  const reader = functions.get(id(decode.callee)), parsed = returned(one(tried(reader)));
  if (!call(parsed, 1) || path(parsed.callee) !== 'JSON.parse' || !id(one(reader.params)) ||
      id(parsed.arguments[0]) !== id(one(reader.params))) return;
  const key = titleRef(functions.get(id(selected.callee)));
  if (key) return { key, access: legacy ? 'setupState' : 'proxy', needsUuid: !legacy };
}

function inserts(lines, doc, tag, target, value) {
  const element = variable(lines[0]), key = id(element?.id);
  const set = lines[1]?.expression, add = lines[2]?.expression;
  return key && call(element.init, 1) && path(element.init.callee) === doc + '.createElement' &&
    literal(element.init.arguments[0]) === tag && assigns(set) && path(set.left) === key + '.textContent' &&
    path(set.right) === value && call(add, 1) && path(add.callee) === doc + '.' + target + '.appendChild' &&
    id(add.arguments[0]) === key;
}

function versionChecks(node, input) {
  if (!node) return;
  const keys = {};
  for (const test of terms(node)) {
    if (test.operator !== '===' || !id(test.right)) continue;
    const field = ['v', 'card'].find(name => path(test.left) === input + '.' + name);
    if (!field || keys[field]) return;
    keys[field] = id(test.right);
  }
  return keys;
}

// Follow just the synchronous parent read to its two literal DOM sinks. A
// cache hit or the separate library button is not a declaration of a source.
function startup(fn, functions, doc) {
  if (!fn || fn.params.length) return;
  const body = fn.body.body, branch = body.at(-2);
  if (branch?.type !== 'IfStatement' || branch.alternate) return;
  const steps = branch.consequent.body;
  if (steps?.length !== 4 || steps[3].type !== 'ReturnStatement') return;
  const render = steps[2].expression;
  if (!call(render, 1)) return;
  const input = id(render.arguments[0]), run = functions.get(id(render.callee)), arg = id(one(run?.params));
  if (!arg || !input || id(terms(branch.test)[0]) !== input) return;
  const draw = run.body.body;
  if (!call(steps[0].expression, 1) || typeof literal(steps[0].expression.arguments[0]) !== 'string' ||
      !call(draw.at(-4)?.expression, 0)) return;
  if (!inserts(draw.slice(-7), doc, 'style', 'head', arg + '.css') ||
      !inserts(draw.slice(-3), doc, 'script', 'body', arg + '.js')) return;
  const init = body[1], legacy = assigns(body[2]?.expression);
  const read = legacy ? body[2].expression.right : variable(init)?.init;
  if (!call(read, 0) || id(legacy ? body[2].expression.left : variable(init).id) !== input) return;
  const binding = readProgram(functions.get(id(read.callee)), functions);
  if (!binding || binding.needsUuid === legacy) return;
  if (legacy) {
    if (body.length !== 5 || draw.length !== 9) return;
    const remember = statement(steps[1].consequent)?.expression;
    if (!call(remember, 1) || id(remember.arguments[0]) !== input) return;
    const keys = versionChecks(steps[1].test, input);
    if (keys?.v && !keys.card) return { binding, keys };
  } else {
    const remember = steps[1].expression;
    if (!call(remember, 1) || id(remember.arguments[0]) !== input) return;
    const test = draw[1]?.test, check = test?.argument;
    if (body.length !== 7 || draw.length !== 11 || test?.operator !== '!' || !call(check, 1) || id(check.arguments[0]) !== arg) return;
    const validate = functions.get(id(check.callee)), value = id(one(validate?.params));
    if (!value) return;
    const keys = versionChecks(returned(one(validate.body.body)), value);
    if (keys?.v && keys.card) return { binding, keys };
  }
}

// The literal names, reader and loader must still refer to their original
// bindings. Do not follow reassignment, shadowing, or a second script sink.
function fixedBindings(wrapper, names) {
  const pending = [wrapper];
  let scripts = 0;
  while (pending.length) {
    const node = pending.pop();
    if (node.type === 'VariableDeclarator' || node.type === 'FunctionDeclaration') {
      const name = id(node.id);
      if (!name || names.has(name) && names.get(name) !== node.id) return false;
    }
    if (node.params?.some(param => names.has(id(param)))) return false;
    if (node.type === 'AssignmentExpression' && names.has(id(node.left)) ||
        node.type === 'UpdateExpression' && names.has(id(node.argument))) return false;
    if (call(node, 1) && id(node.callee.property) === 'createElement' && literal(node.arguments[0]) === 'script') scripts++;
    for (const value of Object.values(node)) for (const child of Array.isArray(value) ? value : [value])
      if (child && typeof child.type === 'string') pending.push(child);
  }
  return scripts === 1;
}

function declaration(html) {
  const tags = authorAssetSpans(html).map(({ start, end }) => html.slice(start, end));
  const script = one(tags.filter(tag => /^<script\b/i.test(tag)));
  const body = tags.findIndex(tag => /^<body\b/i.test(tag));
  if (body < 0 || !script || body >= tags.indexOf(script) || !/^<script>[\s\S]*<\/script>$/i.test(script) ||
      tags.some(tag => /^<(?:template|noscript|pre|code|svg|math)\b/i.test(tag)) ||
      !/^<\/body>$/i.test(tags[tags.indexOf(script) + 1])) return;
  const program = parse(script.slice(8, -9), { ecmaVersion: 'latest' });
  const callSite = one(program.body)?.expression, wrapper = callSite?.callee;
  if (!call(callSite, 0) || wrapper.type !== 'FunctionExpression' || wrapper.id || wrapper.async || wrapper.generator || wrapper.params.length) return;
  const statements = wrapper.body.body, entry = statements.at(-1);
  const start = statement(entry?.consequent)?.expression;
  if (entry?.type !== 'IfStatement' || !call(entry.test, 0) || !call(start, 0)) return;
  const functions = new Map(), values = new Map(), names = new Map();
  let doc;
  for (const item of statements.slice(0, -1)) {
    if (item.type === 'FunctionDeclaration') {
      if (functions.has(item.id.name) || values.has(item.id.name) || item.async || item.generator) return;
      functions.set(item.id.name, item);
      names.set(item.id.name, item.id);
    } else if (item.type === 'VariableDeclaration') {
      for (const { id: key, init } of item.declarations) {
        if (!id(key) || values.has(key.name) || functions.has(key.name)) return;
        if (id(init) === 'document') doc = key.name;
        if (typeof literal(init) === 'string' || id(init) === 'document') names.set(key.name, key);
        values.set(key.name, literal(init));
      }
    } else return;
  }
  if (!doc || !functions.has(id(entry.test.callee))) return;
  const plan = startup(functions.get(id(start.callee)), functions, doc);
  if (!plan || !fixedBindings(wrapper, names)) return;
  const { binding: { key, access, needsUuid }, keys } = plan;
  const comment = values.get(key), version = values.get(keys.v), card = values.get(keys.card);
  const required = [comment, version, ...(needsUuid ? [card] : [])];
  if (!required.every(text => typeof text === 'string' && text.trim() && !text.includes('{{'))) return;
  return { comment, version, ...(needsUuid && { card }), access, needsUuid };
}

/** Host input: original footer and same-revision, original ordered entries.
 * Only a locator. It cannot authorize a program or recover omitted material. */
export function fixedFooterProgram(html, entries) {
  if (typeof html !== 'string' || !Array.isArray(entries) || !html.includes('worldInfo')) return;
  try {
    const spec = declaration(html);
    if (!spec) return;
    const row = one(entries.filter(item => item?.comment === spec.comment));
    if (!row || row.enabled !== false || !Number.isSafeInteger(row.uid) || row.uid < 0 ||
        entries.some(other => other !== row && other?.uid === row.uid) || typeof row.content !== 'string') return;
    const data = JSON.parse(row.content);
    if (data?.v !== spec.version || data.card !== spec.card || !uniqueMembers(row.content, data)) return;
    const fields = Object.keys(data);
    const required = ['v', 'css', 'js', 'sv', ...(spec.needsUuid ? ['card'] : [])];
    if (fields.length !== required.length || !required.every(key => typeof data[key] === 'string' && data[key].trim())) return;
    return { index: entries.indexOf(row), uid: row.uid, ...spec, fields };
  } catch (error) {
    if (!(error instanceof SyntaxError || error instanceof RangeError)) throw error;
  }
}
