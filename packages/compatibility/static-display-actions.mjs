import { parse } from './st-compat/vendor/acorn.mjs';

/** /send owns draft text in the existing host; pipelines can have other effects. */
export function staticDisplaySlashAction(command) {
  if (/[\r\n\u2028\u2029]/.test(command)) return null;
  const match = /^\/send\s+([\s\S]*)$/.exec(command);
  return match && !/[\r\n]|\|/.test(match[1]) ? { text: match[1] } : null;
}

// Plain text belongs only to a standalone attribute, never to triggerSlash(source).
export function staticDraftAttribute(value) {
  if (/[\u0000-\u001f\u007f\u2028\u2029|]|\{\{|\}\}/.test(value)) return null;
  const text = value.trim();
  const action = text.startsWith('/') ? staticDisplaySlashAction(text) : { text: value };
  return action?.text.trim() && !action.text.trimStart().startsWith('/') && !value.includes('<%') ? action : null;
}

/** Read a declaration from event source; never evaluate the source or its other effects. */
export function staticDisplayAction(source) {
  let tree;
  try { tree = parse(source, { ecmaVersion: 'latest', allowReturnOutsideFunction: true }); }
  catch { return null; }
  const descendants = root => {
    const nodes = [], pending = [root];
    while (pending.length) {
      const node = pending.pop(); nodes.push(node);
      for (const value of Object.values(node)) for (const child of Array.isArray(value) ? value : [value])
        if (child && typeof child === 'object' && typeof child.type === 'string') pending.push(child);
    }
    return nodes;
  };
  const nodes = descendants(tree);
  const propertyOf = node => node?.computed ? node.property?.value : node?.property?.name;
  const variable = name => nodes.find(n => n.type === 'VariableDeclarator' && n.id.name === name)?.init;
  const literalText = node => {
    if (node?.type === 'Literal' && typeof node.value === 'string') return node.value;
    if (node?.type === 'Identifier') {
      const init = variable(node.name);
      if (init?.type === 'Literal' && typeof init.value === 'string') return init.value;
      if (init?.type === 'CallExpression' && init.callee?.name === 'decodeURIComponent' && typeof init.arguments[0]?.value === 'string') {
        try { return decodeURIComponent(init.arguments[0].value); } catch { return null; }
      }
    }
    if (node?.type === 'BinaryExpression' && node.operator === '+') {
      const left = literalText(node.left), right = literalText(node.right);
      return left !== null && right !== null ? left + right : null;
    }
    return null;
  };
  const composer = node => {
    const selected = node?.type === 'Identifier' ? variable(node.name) : node;
    if (selected?.type !== 'CallExpression') return false;
    const property = propertyOf(selected.callee), selector = selected.arguments[0]?.value;
    if (property === 'getElementById') return ['send_textarea', 'island-textarea', 'mrp-input'].includes(selector);
    return (property === 'querySelector' || ['$', 'jQuery'].includes(selected.callee?.name)) &&
      /^(?:#send_textarea|#island-textarea|#mrp-input)$/.test(selector ?? '');
  };
  // A static mapping must not silently change an event that also sends,
  // generates, writes state or accesses the network into a draft-only action.
  let slashCalls = 0;
  for (const node of nodes) {
    if (node.type === 'AssignmentExpression' && !(node.operator === '=' && propertyOf(node.left) === 'value' && composer(node.left.object))) return null;
    if (node.type === 'UpdateExpression' || node.type === 'NewExpression' && node.callee?.name !== 'Event') return null;
    if (node.type !== 'CallExpression') continue;
    if (node.callee?.type === 'FunctionExpression') continue;
    const property = propertyOf(node.callee), name = node.callee?.name;
    if (['decodeURIComponent', '$', 'jQuery'].includes(name)) continue;
    if (!['querySelector', 'getElementById', 'trim', 'val', 'trigger', 'focus', 'dispatchEvent', 'triggerSlash', 'postMessage'].includes(property)) return null;
    if (property === 'trigger' && node.arguments[0]?.value !== 'input') return null;
    if (property === 'triggerSlash' && (++slashCalls > 1 || node.arguments.length !== 1 ||
        !staticDisplaySlashAction(literalText(node.arguments[0]) ?? ''))) return null;
    if (property === 'postMessage') {
      const type = node.arguments[0]?.properties?.find(p => (p.key?.name ?? p.key?.value) === 'type')?.value?.value;
      if (type !== 'fill_input') return null;
    }
  }
  if (slashCalls && nodes.some(n => n.type === 'AssignmentExpression' || n.type === 'CallExpression' &&
      ['postMessage', 'val'].includes(propertyOf(n.callee)))) return null;
  for (const node of nodes) {
    if (node.type === 'AssignmentExpression' && propertyOf(node.left) === 'value' && composer(node.left.object)) {
      const text = literalText(node.right); if (text !== null) return { text };
    }
    if (node.type !== 'CallExpression') continue;
    const property = propertyOf(node.callee);
    if (property === 'triggerSlash') return staticDisplaySlashAction(literalText(node.arguments[0]) ?? '');
    if (property === 'val' && composer(node.callee.object)) {
      const text = literalText(node.arguments[0]); if (text !== null) return { text };
    }
    if (property !== 'postMessage' || node.arguments[0]?.type !== 'ObjectExpression') continue;
    const fields = Object.fromEntries(node.arguments[0].properties.filter(p => p.type === 'Property')
      .map(p => [p.key.name ?? p.key.value, p.value]));
    if (fields.type?.value !== 'fill_input') continue;
    const text = literalText(fields.text);
    if (text !== null) return { text };
    if (fields.text?.type !== 'Identifier') continue;
    const init = variable(fields.text.name);
    if (!init) continue;
    // Existing author declarations select their option's text, not a host node.
    const textRead = descendants(init).find(n => n.type === 'MemberExpression' && ['textContent', 'innerText'].includes(n.property?.name));
    const selected = textRead?.object?.type === 'Identifier' ? nodes.find(n => n.type === 'VariableDeclarator' && n.id.name === textRead.object.name)?.init : textRead?.object;
    const query = selected?.type === 'CallExpression' && selected.callee?.property?.name === 'querySelector' ? selected : null;
    const selector = query?.arguments[0]?.value;
    if (textRead && selector && /^(?:\.[\w-]+|#[\w-]+)$/.test(selector)) return { selector };
  }
  return null;
}

/* ------------------------------------------------------------------
 * Indirect controls: data-slash, dataset rewrites and choice text.
 *
 * The static display has no script executor. These helpers reduce a control
 * to a closed, JSON-safe plan that the opaque frame resolves at click time.
 * A plan is either a draft (fills the composer) or a command (host owner).
 * A source with any effect outside this closed set is refused whole: the
 * caller must fall back to the native panel instead of silently dropping
 * navigation, network or other writes.
 * ------------------------------------------------------------------ */

const CONTROL_METHODS = new Set(['triggerSlash', 'preventDefault', 'stopPropagation', 'setAttribute',
  'getAttribute', 'querySelector', 'trim', 'replace', 'slice', 'toString', 'writeText',
  'decodeURIComponent', 'random', 'now']);


const CONTROL_FORBIDDEN = new Set(['constructor', 'prototype', '__proto__', 'innerHTML', 'outerHTML',
  'insertAdjacentHTML', 'href', 'src', 'srcset', 'action', 'formAction', 'srcdoc', 'style', 'location',
  'cookie', 'localStorage', 'sessionStorage', 'indexedDB', 'open', 'write', 'writeln', 'eval']);

const CONTROL_PATHS = new Set(['window.parent', 'window.triggerSlash', 'window.parent.triggerSlash',
  'parent.triggerSlash', 'navigator.clipboard', 'navigator.clipboard.writeText',
  'Math.random', 'Date.now', 'event.preventDefault', 'event.stopPropagation']);

const CONTROL_OWNER_PATHS = ['this.textContent', 'this.innerText', 'this.value', 'this.dataset',
  'this.dataset.slash', 'this.querySelector', 'this.setAttribute', 'this.getAttribute'];

function controlNodes(root) {
  const nodes = [], pending = [root];
  while (pending.length) {
    const node = pending.pop(); nodes.push(node);
    for (const value of Object.values(node)) for (const child of Array.isArray(value) ? value : [value])
      if (child && typeof child === 'object' && typeof child.type === 'string') pending.push(child);
  }
  return nodes;
}

function controlTree(source) {
  if (typeof source !== 'string' || source.length > 16384 || !source.trim() || new TextEncoder().encode(source).byteLength > 16384) return null;
  try { return parse(source, { ecmaVersion: 'latest', allowReturnOutsideFunction: true }); } catch { return null; }
}

// Compare whole parsed statements. Only bound identifiers and literal class/data names vary.
// These patterns are parsed as data, never installed as handlers in the frame.
const tabsShape = controlTree(
  "var $button=event.target&&event.target.closest('@tab');if(!$button)return;" +
  "var $root=this.closest('@root');if(!$root)return;var $key=$button.getAttribute('@from');" +
  "$root.querySelectorAll('@tab').forEach(function($b){$b.classList.toggle('@active',$b.getAttribute('@from')===$key);});" +
  "$root.querySelectorAll('@pane').forEach(function($p){$p.classList.toggle('@active',$p.getAttribute('@to')===$key);});");
const pagesShape = controlTree(
  "var $target=event.target;if(!$target)return;var $page=$target.closest('@page');if($page){" +
  "var $list=this.querySelector('@list');if($list){var $d=Number($page.getAttribute('@direction')||1);" +
  "$list.scrollBy({left:$d*$list.clientWidth,behavior:'smooth'});}}");

function matchLocalShape(pattern, tree, reserved = [], names = new Map()) {
  const values = new Map();
  function match(expected, actual) {
    if (expected === null || typeof expected !== 'object') return expected === actual;
    if (!actual || expected.type !== actual.type) return false;
    if (Array.isArray(expected)) return Array.isArray(actual) && expected.length === actual.length && expected.every((v, i) => match(v, actual[i]));
    if (expected.type === 'Identifier' && expected.name.startsWith('$')) {
      if (!names.has(expected.name)) {
        if (['event', 'Number', 'document', 'window'].includes(actual.name) || reserved.includes(actual.name) || [...names.values()].includes(actual.name)) return false;
        names.set(expected.name, actual.name);
      }
      return names.get(expected.name) === actual.name;
    }
    if (expected.type === 'Literal' && typeof expected.value === 'string' && expected.value.startsWith('@')) {
      if (expected.value === '@delay') return Number.isSafeInteger(actual.value) && actual.value >= 0;
      if (typeof actual.value !== 'string') return false;
      const key = expected.value.slice(1);
      if (!values.has(key)) values.set(key, actual.value);
      return values.get(key) === actual.value;
    }
    return Object.keys(expected).every(k => ['start', 'end', 'raw'].includes(k) || match(expected[k], actual[k]));
  }
  return match(pattern, tree) ? Object.fromEntries(values) : null;
}

const chipMethods = new Set(['querySelector', 'getAttribute', 'toggle', 'remove', 'appendChild', 'createElement',
  'createTextNode', 'setAttribute', 'stopPropagation']);
const chipMembers = new Set([...chipMethods, 'classList', 'parentElement', 'textContent', 'className', 'children', 'length', 'style', 'display']);
const chipSyntax = new Set(['BlockStatement', 'VariableDeclaration', 'VariableDeclarator', 'Identifier', 'CallExpression',
  'MemberExpression', 'ThisExpression', 'Literal', 'ConditionalExpression', 'IfStatement', 'UnaryExpression', 'LogicalExpression',
  'BinaryExpression', 'ExpressionStatement', 'AssignmentExpression', 'ReturnStatement']);

// A page handler can share its owner with local chip controls. Only skip guarded,
// disjoint branches; no branch body or expression is included in the resulting plan.
function chipGuards(body) {
  const target = body[0]?.declarations?.[0]?.id?.name;
  const guards = [];
  for (let i = 2; i < body.length - 2; i += 2) {
    const decl = body[i], guard = body[i + 1], variable = decl?.declarations?.[0];
    const call = variable?.init, member = call?.callee;
    if (decl?.kind !== 'var' || decl.declarations.length !== 1 || variable.id.type !== 'Identifier' ||
        [target, 'Number', 'event', 'document'].includes(variable.id.name) ||
        call?.type !== 'CallExpression' || call.optional || member?.type !== 'MemberExpression' || member.computed || member.optional ||
        member.object.name !== target || member.property.name !== 'closest' || call.arguments.length !== 1 ||
        guard?.type !== 'IfStatement' || guard.test.name !== variable.id.name || guard.alternate || guard.consequent.type !== 'BlockStatement') return;
    const selector = call.arguments[0].value;
    if (typeof selector !== 'string' || !/^\.[a-zA-Z_][\w-]{0,63}(?: i)?$/.test(selector)) return;
    guards.push(selector.split(' ')[0]);
    const nodes = controlNodes(guard.consequent);
    const locals = new Set([variable.id.name]);
    for (const node of nodes) if (node.type === 'VariableDeclarator') {
      if (node.id.type !== 'Identifier' || ['Number', 'event', 'document', target].includes(node.id.name)) return;
      locals.add(node.id.name);
    }
    for (const node of nodes) {
      if (!chipSyntax.has(node.type)) return;
      if (node.type === 'Identifier' && !locals.has(node.name) && !chipMembers.has(node.name) && !['document', 'event'].includes(node.name)) return;
      if (node.type === 'CallExpression') {
        if (node.callee.type !== 'MemberExpression' || !chipMethods.has(node.callee.property.name)) return;
        const method = node.callee.property.name;
        if (method === 'setAttribute' && !['data-from', 'data-val'].includes(node.arguments[0]?.value)) return;
        if (method === 'createElement' && !['span', 'i'].includes(node.arguments[0]?.value)) return;
      }
      if (node.type === 'MemberExpression' && (node.computed || !chipMembers.has(node.property.name) ||
          node.object.name === 'document' && !['createElement', 'createTextNode'].includes(node.property.name))) return;
      if (node.type === 'AssignmentExpression' && (node.operator !== '=' || !['className', 'textContent', 'display'].includes(node.left.property?.name))) return;
      if (node.type === 'UnaryExpression' && node.operator !== '!') return;
    }
  }
  return guards;
}

// A pair of literal, opposite step handlers must resolve to the same bounded
// transition and the same exclusive class toggle. No author code is emitted.
const stepPattern = source => controlTree(source).body[0];
const stepBack = stepPattern("$prev.addEventListener('click',function(){$go($current-1);});");
const stepForward = stepPattern("$next.addEventListener('click',function(){$go($current+1);});");
const stepMove = stepPattern('function $go($i){if($lock||$i===$current||$i<0||$i>=$pages.length)return;' +
  "$lock=true;$current=$i;$paint();setTimeout(function(){$lock=false;},'@delay');}");
const stepInit = stepPattern('$paint();');
const stepFirst = stepPattern('$prev.disabled=$current===0;');
const stepLast = stepPattern('$next.disabled=$current===$pages.length-1;');
const stepSchedule = stepPattern('function $schedule(){if($pending)return;$pending=true;requestAnimationFrame($redraw);}');
const stepPaint = stepPattern("$pages.forEach(function($page,$i){$page.classList.toggle('@active',$i===$current);});");
const stepCount = stepPattern("$count.textContent=String($current+1).padStart(2,'0')+' / '+String($pages.length).padStart(2,'0');");
const stepList = stepPattern("Array.prototype.slice.call($root.querySelectorAll('@selector'));").expression;
const stepElement = stepPattern("document.getElementById('@id');").expression;

export function staticStepView(source) {
  const tree = controlTree(source), call = tree?.body[0]?.expression;
  if (tree?.body.length !== 1 || tree.body[0].type !== 'ExpressionStatement' || call?.type !== 'CallExpression' || call.arguments.length ||
      call.callee.type !== 'FunctionExpression' || call.callee.params.length || call.callee.async || call.callee.generator) return;
  const body = call.callee.body.body, nodes = controlNodes(tree);
  const names = new Map();
  function take(pattern, statements = body) {
    const matches = [];
    for (const statement of statements) {
      const bindings = new Map(names), values = matchLocalShape(pattern, statement, [], bindings);
      if (values) matches.push({ bindings, values });
    }
    if (matches.length !== 1) return;
    for (const [key, name] of matches[0].bindings) names.set(key, name);
    return matches[0].values;
  }
  if (!take(stepBack) || !take(stepForward) || !take(stepMove) || !take(stepInit)) return;
  names.delete('$i'); // function-local parameter
  const move = body.find(n => n.type === 'FunctionDeclaration' && n.id.name === names.get('$go'));
  const paint = body.find(n => n.type === 'FunctionDeclaration' && n.id.name === names.get('$paint'));
  if (!paint || paint.params.length || paint.async || paint.generator) return;
  const lines = paint.body.body;
  const active = take(stepPaint, lines)?.active;
  if (!active || !take(stepFirst, lines) || !take(stepLast, lines)) return;
  // Only visual bookkeeping may accompany the page switch. It is not executed.
  const schedule = body.find(n => n.type === 'FunctionDeclaration' && matchLocalShape(stepSchedule, n));
  for (const n of controlNodes(paint)) {
    if (n.type === 'CallExpression') {
      const fn = n.callee;
      if (fn.type === 'Identifier' && (fn.name === 'String' || fn.name === schedule?.id.name)) continue;
      if (fn.computed || !['toggle', 'forEach', 'padStart', 'querySelector'].includes(fn.property?.name)) return;
      if (fn.property.name === 'toggle' && (fn.object.property?.name !== 'classList' || n.arguments[0]?.value !== active ||
          n.arguments[1]?.operator !== '===' || n.arguments[1].right.name !== names.get('$current'))) return;
    }
    if (n.type === 'AssignmentExpression' && (n.left.computed || !['disabled', 'textContent', 'display', 'loading'].includes(n.left.property?.name))) return;
    if (['NewExpression', 'UpdateExpression', 'TaggedTemplateExpression', 'ImportExpression', 'ReturnStatement', 'ThrowStatement'].includes(n.type)) return;
  }
  const counted = take(stepCount, lines);
  const declarations = body.flatMap(n => n.declarations ?? []);
  const init = key => declarations.find(d => d.id.name === names.get(key))?.init;
  if (init('$current')?.value !== 0 || init('$lock')?.value !== false) return;
  const selector = matchLocalShape(stepList, init('$pages'), [], names)?.selector;
  if (!selector?.startsWith('.')) return;
  const id = key => matchLocalShape(stepElement, init(key))?.id;
  const owner = id('$root'), prev = id('$prev'), next = id('$next'), count = counted && id('$count');
  if (!owner || !prev || !next || counted && !count) return;
  const tracked = new Set([...names.values(), 'document', 'Array', 'setTimeout']);
  tracked.delete(names.get('$page')); tracked.delete(names.get('$i'));
  const declared = new Set(['document', 'Array', 'setTimeout']);
  for (const n of nodes) {
    if (tracked.has(n.id?.name)) {
      if (declared.has(n.id.name)) return;
      declared.add(n.id.name);
    }
    if (n.params?.some(p => tracked.has(p.name)) || n.type === 'UpdateExpression' && tracked.has(n.argument.name) ||
        n.type === 'AssignmentExpression' && tracked.has(n.left.name) && (n.start < move.start || n.end > move.end)) return;
    if (n.type === 'MemberExpression' && n.object.name === names.get('$pages') &&
        !(n.computed && n.start >= paint.start && n.end <= paint.end) && !['length', 'slice', 'forEach'].includes(n.property.name)) return;
  }
  // Declaration, click listener and disabled-state assignment are the only button references.
  for (const key of ['$prev', '$next']) if (nodes.filter(n => n.type === 'Identifier' && n.name === names.get(key)).length !== 3) return;
  const parts = [owner, selector.slice(1), active, prev, next, ...(count ? [count] : [])];
  if (parts.some(x => x.includes(' '))) return;
  const plan = 'steps ' + parts.join(' ');
  if (validLocalView(plan)) return { owner, plan };
}

// Each tab names its full panel set and walks every other header from this.
// The frame checks both sets against the surviving DOM before binding a group.
const activatePane = stepPattern("document.getElementById('@id').classList.add('@active');");
const deactivatePane = stepPattern("document.getElementById('@id').classList.remove('@active');");
const activateSelf = stepPattern("this.classList.add('@active');");

function siblingOffset(statement, active) {
  const member = (node, key) => node?.type === 'MemberExpression' && !node.computed && !node.optional &&
    node.property.name === key ? node.object : null;
  const call = statement.expression;
  if (statement.type !== 'ExpressionStatement' || call?.type !== 'CallExpression' || call.optional ||
      call.arguments.length !== 1 || call.arguments[0].type !== 'Literal' || call.arguments[0].value !== active) return null;
  let node = member(member(call.callee, 'remove'), 'classList');
  const direction = node?.property?.name;
  if (direction !== 'previousElementSibling' && direction !== 'nextElementSibling') return null;
  let distance = 0;
  while (node?.type === 'MemberExpression') {
    node = member(node, direction);
    distance++;
  }
  if (node?.type !== 'ThisExpression') return null;
  return direction === 'previousElementSibling' ? -distance : distance;
}

function fixedIdTab(body) {
  const count = body.length / 2;
  if (!Number.isInteger(count) || count < 2) return null;
  const self = matchLocalShape(activateSelf, body[count]);
  if (!self || self.active.includes(' ')) return null;
  const ids = [], offsets = new Set([0]);
  for (let i = 0; i < count; i++) {
    const pane = matchLocalShape(i === 0 ? activatePane : deactivatePane, body[i]);
    if (!pane || pane.active !== self.active || pane.id.includes(' ')) return null;
    ids.push(pane.id);
    if (i === 0) continue;
    const offset = siblingOffset(body[count + i], self.active);
    if (offset === null || offsets.has(offset)) return null;
    offsets.add(offset);
  }
  const first = Math.min(...offsets);
  if (Math.max(...offsets) - first + 1 !== count) return null;
  const plan = ['id-tab', self.active, -first, ...ids].join(' ');
  return validLocalView(plan) ? plan : null;
}

// Self-contained because the opaque frame validates the same data again. No CSS selector input.
export function validLocalView(value) {
  if (typeof value !== 'string' || value.length > 512) return false;
  const [kind, ...args] = value.split(' ');
  const name = x => /^[a-zA-Z_][\w-]{0,63}$/.test(x);
  const attr = x => /^data-[a-z][a-z0-9-]{0,48}$/.test(x) && !x.startsWith('data-display-') && !x.startsWith('data-rph-');
  if (kind === 'id-tab') {
    const [active, index, ...ids] = args;
    return ids.length >= 2 && name(active) && /^(0|[1-9]\d*)$/.test(index) && Number(index) < ids.length &&
      ids.every(name) && new Set(ids).size === ids.length;
  }
  if (kind === 'steps') return [5, 6].includes(args.length) && args.every(name) && new Set(args).size === args.length;
  if (kind === 'tabs') return args.length === 6 && args.slice(0, 4).every(name) && new Set(args.slice(0, 4)).size === 4 && args.slice(4).every(attr);
  return kind === 'pages' && args.length >= 3 && args.length <= 5 && name(args[0]) && name(args[1]) && args[0] !== args[1] &&
    attr(args[2]) && args.slice(3).every(name);
}

export function staticLocalView(source) {
  const tree = controlTree(source);
  if (!tree) return null;
  const { body } = tree;
  if (body[0]?.expression?.callee?.property?.name === 'add') return fixedIdTab(body);
  const tabs = matchLocalShape(tabsShape, tree);
  const className = selector => selector.startsWith('.') ? selector.slice(1) : '';
  let plan;
  if (tabs) plan = ['tabs', className(tabs.root), className(tabs.tab), className(tabs.pane), tabs.active, tabs.from, tabs.to];
  else if ([4, 6, 8].includes(body.length)) {
    const page = matchLocalShape(pagesShape, { ...tree, body: [...body.slice(0, 2), ...body.slice(-2)] });
    if (!page) return null;
    const guards = chipGuards(body);
    if (guards) plan = ['pages', className(page.page), className(page.list), page.direction, ...guards.map(className)];
  }
  if (!plan || plan.some(token => token.includes(' '))) return null;
  const value = plan.join(' ');
  return validLocalView(value) ? value : null;
}

// These trees describe source syntax only. No event body or selector crosses into the frame.
const counters = "$count=$root.querySelector('@count'),$empty=$root.querySelector('@empty')";
const tray = "$chips=$root.querySelector('@chips')," + counters;
const refresh = "var $n=$chips.children.length;if($count)$count.textContent=$n;if($empty)$empty.style.display=$n?'none':'';";
const appendChip = "$chip.setAttribute('data-val',$text);$chip.appendChild(document.createTextNode($text));" +
  "var $x=document.createElement('i');$x.textContent='×';$chip.appendChild($x);$chips.appendChild($chip);";
const pickShape = controlTree("var $target=event.target;if(!$target)return;var $item=$target.closest('@item');if($item){var " +
  tray.replaceAll('$root', 'this') + ";var $id=$item.getAttribute('@id'),$label=$item.querySelector('@label'),$text=$label?$label.textContent:'';" +
  "var $on=$item.classList.toggle('@active');var $old=$chips.querySelector('[data-from=\"'+$id+'\"]');" +
  "if($on&&!$old){var $chip=document.createElement('span');$chip.className='@chip';$chip.setAttribute('data-from',$id);" +
  appendChip + "}else if(!$on&&$old){$old.remove();}" + refresh + "return;}" +
  "var $remove=$target.closest('@remove');if($remove){event.stopPropagation();var $chip=$remove.parentElement,$id=$chip.getAttribute('data-from')," +
  tray.replaceAll('$root', 'this') + ";$chip.remove();if($id){var $original=this.querySelector('@lookup'+$id+'\"]');" +
  "if($original)$original.classList.remove('@active');}" + refresh + "}");
const buttonShape = body => controlTree("(function($button){var $root=$button.closest('@root');if(!$root)return;" + body + '})(this)');
const addShape = buttonShape("var $input=$root.querySelector('@input')," + tray + ";var $text=($input&&$input.value||'').trim();" +
  "if(!$text){if($input)$input.focus();return;}var $chip=document.createElement('span');$chip.className='@custom';" +
  appendChip + "$input.value='';" + refresh);
const clearShape = buttonShape("$root.querySelector('@chips').innerHTML='';$root.querySelectorAll('@picked').forEach(function($node){" +
  "$node.classList.remove('@active');});var " + counters + ",$input=$root.querySelector('@input');" +
  "if($count)$count.textContent='0';if($empty)$empty.style.display='';if($input)$input.value='';");
// Only the empty-composer branch can be represented. Check even the unreachable fallback
// branches so an event with a send, command or additional effect never qualifies.
const fillShape = buttonShape("var $items=[];$root.querySelectorAll('@selected').forEach(function($chip){$items.push($chip.getAttribute('data-val')||'');});" +
  "var $text=$items.filter(Boolean).join('\\n'),$tip=$root.querySelector('@tip');if(!$text){if($tip){$tip.textContent='@missing';" +
  "setTimeout(function(){$tip.textContent='';},1500);}return;}var $docs=[document];" +
  "try{if(window.parent&&window.parent!==window&&window.parent.document)$docs.push(window.parent.document);}catch($err){}" +
  "try{if(window.top&&window.top.document&&$docs.indexOf(window.top.document)<0)$docs.push(window.top.document);}catch($err){}" +
  "var $box=null;for(var $i=0;$i<$docs.length&&!$box;$i++){$box=$docs[$i].querySelector('textarea.chat-input-scrollbar')||" +
  "$docs[$i].querySelector('#send_textarea')||$docs[$i].querySelector('textarea[placeholder]');}" +
  "if(!$box){try{navigator.clipboard&&navigator.clipboard.writeText($text);}catch($err){}if($tip)$tip.textContent='@fallback';return;}" +
  "var $win=$box.ownerDocument.defaultView||window;var $setter=Object.getOwnPropertyDescriptor($win.HTMLTextAreaElement.prototype,'value');" +
  "var $cur=$box.value||'';var $next=$cur?($cur.replace(/\\n+$/,'')+'\\n'+$text):$text;" +
  "if($setter&&$setter.set){$setter.set.call($box,$next);}else{$box.value=$next;}" +
  "$box.dispatchEvent(new $win.Event('input',{bubbles:true}));$box.dispatchEvent(new $win.Event('change',{bubbles:true}));$box.focus();" +
  "try{$box.setSelectionRange($next.length,$next.length);}catch($err){}if($tip){$tip.textContent='@done';setTimeout(function(){$tip.textContent='';},1800);}");

const choiceArity = { pick: 8, add: 7, clear: 7, fill: 4 };
export function validChoicePlan(value) {
  if (typeof value !== 'string' || value.length > 600) return false;
  const [kind, ...args] = value.split(' ');
  if (!Object.hasOwn(choiceArity, kind)) return false;
  if (kind === 'pick' && !/^data-(?!display-|rph-)[a-z][a-z0-9-]{0,48}$/.test(args[1])) return false;
  return args.length === choiceArity[kind] &&
    args.every(v => /^[a-zA-Z_][\w-]{0,63}$/.test(v)) && new Set(args).size === args.length;
}

export function staticChoicePlan(source, pages) {
  const tree = controlTree(source);
  if (!tree) return;
  const cls = s => s.startsWith('.') ? s.slice(1) : '';
  const plan = (...args) => args.every(arg => arg && !arg.includes(' ')) && validChoicePlan(args.join(' ')) ? args.join(' ') : undefined;
  if (pages) {
    if (!pages.startsWith('pages ') || tree.body.length !== 8) return;
    const p = matchLocalShape(pickShape, { ...tree, body: tree.body.slice(0, 6) });
    if (p && p.remove === '.' + p.chip + ' i' && p.lookup === p.item + '[' + p.id + '="')
      return plan('pick', cls(p.item), p.id, cls(p.label), p.active, cls(p.chips), cls(p.count), cls(p.empty), p.chip);
    return;
  }
  const add = matchLocalShape(addShape, tree);
  if (add) return plan('add', cls(add.root), cls(add.input), cls(add.chips), cls(add.count), cls(add.empty), ...add.custom.split(' '));
  const clear = matchLocalShape(clearShape, tree);
  if (clear && clear.picked.endsWith('.' + clear.active)) return plan('clear', cls(clear.root), cls(clear.input), cls(clear.chips),
    cls(clear.count), cls(clear.empty), cls(clear.picked.slice(0, -1 - clear.active.length)), clear.active);
  const fill = matchLocalShape(fillShape, tree, ['navigator', 'Object', 'Boolean', 'setTimeout']);
  if (fill) return plan('fill', cls(fill.root), ...fill.selected.split(' ').map(cls), cls(fill.tip));
}

// Drop a redundant onclick only when native label activation performs the
// entire operation. No author code (even the accepted assignment) is run.
export function selectsLocalRadio(source, target) {
  const tree = controlTree(source);
  if (!tree || !target) return false;
  const member = (node, key) => node?.type === 'MemberExpression' && !node.computed && !node.optional && node.property.name === key;
  const statements = tree.body.filter(node => node.type !== 'EmptyStatement');
  if (statements.at(-1)?.type === 'ReturnStatement' && statements.at(-1).argument?.value === false) statements.pop();
  const write = statements.pop()?.expression;
  if (write?.type !== 'AssignmentExpression' || write.operator !== '=' || write.right.value !== true || !member(write.left, 'checked')) return false;
  const call = write.left.object;
  if (call.type !== 'CallExpression' || call.optional || !member(call.callee, 'getElementById') || call.callee.object.name !== 'document' ||
      call.arguments.length !== 1 || call.arguments[0].value !== target) return false;
  return statements.every(({ expression }) => expression?.type === 'CallExpression' && !expression.optional && !expression.arguments.length &&
    (member(expression.callee, 'preventDefault') || member(expression.callee, 'stopPropagation')) && expression.callee.object.name === 'event');
}

function controlMemberPath(node, ctx) {
  if (node?.type === 'ThisExpression') return 'this';
  if (node?.type === 'Identifier') return ctx?.aliases?.has(node.name) ? 'this' : node.name;
  if (node?.type === 'MemberExpression' && !node.computed && node.property?.type === 'Identifier') {
    const base = controlMemberPath(node.object, ctx);
    return base ? `${base}.${node.property.name}` : null;
  }
  return null;
}

function controlPrefix(path, allowed) { return path === allowed || path.startsWith(`${allowed}.`); }
function controlPathAllowed(path) { return [...CONTROL_PATHS].some(allowed => controlPrefix(path, allowed)); }

function controlTriggerRef(node, ctx) {
  if (!node) return false;
  if (node.type === 'Identifier') return node.name === 'triggerSlash' || node.name === 'window' ||
    node.name === 'parent' || ctx.aliases.has(node.name);
  if (node.type === 'MemberExpression') {
    const path = controlMemberPath(node, ctx);
    return ['window.triggerSlash', 'window.parent', 'window.parent.triggerSlash', 'parent.triggerSlash'].includes(path);
  }
  return false;
}

/** Only trigger-availability guards are understood; a game-state condition would change the action. */
function controlGuard(node, ctx) {
  if (!node) return false;
  if (node.type === 'Literal') return typeof node.value === 'boolean';
  if (node.type === 'LogicalExpression' && (node.operator === '&&' || node.operator === '||'))
    return controlGuard(node.left, ctx) && controlGuard(node.right, ctx);
  if (node.type === 'UnaryExpression' && node.operator === '!') return controlGuard(node.argument, ctx);
  if (node.type === 'UnaryExpression' && node.operator === 'typeof') return controlTriggerRef(node.argument, ctx);
  if (node.type === 'BinaryExpression' && ['===', '!==', '==', '!='].includes(node.operator)) {
    const side = (left, right) => left?.type === 'UnaryExpression' && left.operator === 'typeof' &&
      controlTriggerRef(left.argument, ctx) && right?.type === 'Literal' && right.value === 'function';
    return side(node.left, node.right) || side(node.right, node.left);
  }
  return controlTriggerRef(node, ctx);
}

/** Whole-source gate: one unsupported write or call refuses the control instead of dropping it. */
function controlSourceIsClosed(nodes, ctx) {
  const forbidden = new Set(['UpdateExpression', 'NewExpression', 'AwaitExpression', 'YieldExpression',
    'TaggedTemplateExpression', 'TemplateLiteral', 'ObjectExpression', 'ArrayExpression', 'SpreadElement',
    'SequenceExpression', 'ArrowFunctionExpression', 'ClassExpression', 'ImportExpression', 'MetaProperty',
    'Super', 'WithStatement', 'ForStatement', 'ForInStatement', 'ForOfStatement', 'WhileStatement',
    'DoWhileStatement', 'SwitchStatement', 'LabeledStatement', 'ThrowStatement', 'DebuggerStatement']);
  for (const node of nodes) {
    if (forbidden.has(node.type)) return false;
    if (node.type === 'IfStatement' && !controlGuard(node.test, ctx)) return false;
    if (node.type === 'AssignmentExpression') {
      if (node.operator !== '=' || !isDatasetSlash(node.left, ctx)) return false;
      continue;
    }
    if (node.type !== 'MemberExpression') continue;
    if (node.computed || node.optional) return false;
    if (CONTROL_FORBIDDEN.has(node.property?.name)) return false;
    const path = controlMemberPath(node, ctx);
    if (path === null) continue; // Call result; the call itself is checked below.
    const root = path.split('.')[0];
    if (root === 'this') {
      if (!CONTROL_OWNER_PATHS.some(allowed => controlPrefix(path, allowed))) return false;
      continue;
    }
    if (['window', 'parent', 'navigator', 'Math', 'Date', 'event'].includes(root)) {
      if (!controlPathAllowed(path)) return false;
      continue;
    }
    if (ctx.declared.has(root)) continue;
    return false;
  }
  for (const node of nodes) {
    if (node.type !== 'CallExpression' || node.callee.type === 'FunctionExpression') continue;
    const callee = node.callee;
    const name = callee.type === 'Identifier' ? callee.name
      : callee.type === 'MemberExpression' && !callee.computed ? callee.property?.name : null;
    if (!name || !CONTROL_METHODS.has(name)) return false;
    const object = callee.type === 'MemberExpression' ? callee.object : null;
    const owner = object?.type === 'ThisExpression' || object?.type === 'Identifier' && ctx.aliases.has(object.name);
    if (name === 'triggerSlash') {
      const path = controlMemberPath(callee, ctx);
      if (!['triggerSlash', 'window.triggerSlash', 'window.parent.triggerSlash', 'parent.triggerSlash'].includes(path)) return false;
    } else if (name === 'preventDefault' || name === 'stopPropagation') {
      if (!(object?.type === 'Identifier' && object.name === 'event')) return false;
    } else if (name === 'setAttribute' || name === 'getAttribute') {
      if (!owner || node.arguments[0]?.type !== 'Literal' || typeof node.arguments[0].value !== 'string' ||
        !/^data-[\w-]+$/.test(node.arguments[0].value)) return false;
    } else if (name === 'querySelector') {
      if (!owner) return false;
    } else if (name === 'writeText') {
      if (controlMemberPath(object, ctx) !== 'navigator.clipboard') return false;
    } else if (name === 'now') {
      if (!(object?.type === 'Identifier' && object.name === 'Date')) return false;
    } else if (name === 'random') {
      if (!(object?.type === 'Identifier' && object.name === 'Math')) return false;
    } else if (name === 'decodeURIComponent') {
      if (callee.type !== 'Identifier') return false;
    } else {
      if (!object || object.type === 'Identifier' &&
        ['document', 'window', 'parent', 'top', 'self', 'globalThis', 'location', 'navigator'].includes(object.name)) return false;
      if (object.type === 'MemberExpression' && CONTROL_FORBIDDEN.has(object.property?.name)) return false;
    }
  }
  return true;
}

/** `/send text` is a draft; any other slash command belongs to the host command owner. */
export function staticDisplayCommandAction(command) {
  if (typeof command !== 'string') return null;
  const value = command.trim();
  if (!value.startsWith('/')) return null;
  const send = staticDisplaySlashAction(value);
  if (send) return { kind: 'draft', text: send.text };
  return /^\/[a-z][a-z0-9_-]*(?:\s|$)/i.test(value) ? { kind: 'command', command: value } : null;
}

function controlTextExpr(node, ctx) {
  if (!node) return null;
  if (node.type === 'Literal' && typeof node.value === 'string') return { literal: node.value };
  if (node.type === 'Identifier') {
    const init = ctx.variable(node.name);
    return init ? controlTextExpr(init, ctx) : null;
  }
  if (node.type === 'BinaryExpression' && node.operator === '+') {
    const left = controlTextExpr(node.left, ctx), right = controlTextExpr(node.right, ctx);
    return left && right ? { concat: [left, right] } : null;
  }
  if (node.type === 'LogicalExpression') {
    // `el.innerText || el.textContent || ''` and `q && q.textContent` both mean
    // "read this element's text"; the author only guards against empty nodes.
    if (node.operator === '&&') return controlTextRead(node.right, ctx) ?? controlTextExpr(node.right, ctx);
    if (node.right?.type === 'Literal' && node.right.value === '') return controlTextExpr(node.left, ctx);
    return controlTextExpr(node.left, ctx) ?? controlTextExpr(node.right, ctx);
  }
  if (node.type === 'MemberExpression' && !node.computed && ['innerText', 'textContent'].includes(node.property.name) &&
    (node.object.type === 'ThisExpression' || ctx.aliases.has(node.object.name))) return { element: true };
  if (node.type !== 'CallExpression' || node.callee.type !== 'MemberExpression' || node.callee.computed) return null;
  const name = node.callee.property.name, target = node.callee.object;
  if (name === 'trim') { const base = controlTextExpr(target, ctx); return base && { call: 'trim', base }; }
  if (name === 'replace' && node.arguments.length >= 2 && node.arguments[0]?.regex && typeof node.arguments[1]?.value === 'string') {
    const base = controlTextExpr(target, ctx);
    return base && { call: 'replace', base, pattern: node.arguments[0].regex.pattern, flags: node.arguments[0].regex.flags,
      replacement: node.arguments[1].value };
  }
  if (name === 'slice' && node.arguments.every(row => row?.type === 'Literal' && typeof row.value === 'number')) {
    const base = controlTextExpr(target, ctx);
    return base && { call: 'slice', base, args: node.arguments.map(row => row.value) };
  }
  if (name === 'toString' && target.type === 'CallExpression' && target.callee.type === 'MemberExpression' &&
    !target.callee.computed && target.callee.property.name === 'random' && target.callee.object.type === 'Identifier' &&
    target.callee.object.name === 'Math') return { random: [0, 11] };
  if (name === 'now' && target.type === 'Identifier' && target.name === 'Date') return { now: true };
  return null;
}

/** `q.textContent` where q is a literal selector lookup, or the control itself. */
function controlTextRead(node, ctx) {
  if (node?.type !== 'MemberExpression' || node.computed || !['innerText', 'textContent'].includes(node.property.name)) return null;
  const object = node.object;
  if (object.type === 'ThisExpression' || ctx.aliases.has(object.name)) return { element: true };
  if (object.type === 'CallExpression' && object.callee.type === 'MemberExpression' && !object.callee.computed &&
    ['querySelector', 'getElementById'].includes(object.callee.property.name) && typeof object.arguments[0]?.value === 'string')
    return { selector: object.arguments[0].value };
  return null;
}

function isDatasetSlash(node, ctx) {
  if (node?.type !== 'MemberExpression' || node.computed) return false;
  const owner = node.object;
  if (node.property.name === 'slash' && owner?.type === 'MemberExpression' && !owner.computed && owner.property.name === 'dataset' &&
    (owner.object.type === 'ThisExpression' || ctx.aliases.has(owner.object.name))) return true;
  return node.property.name === 'data-slash' && owner?.type === 'ThisExpression';
}

/**
 * Reduce an author control to a plan. `attributes` are the declared HTML
 * attributes, `source` is the onclick body. Nothing is executed here: the
 * plan is a closed expression the opaque frame evaluates on click.
 */
export function staticDisplayControlAction({ attributes = {}, source } = {}) {
  const declared = {};
  for (const [key, value] of Object.entries(attributes ?? {})) declared[String(key).toLowerCase()] = value;
  if (declared['data-display-action'] === 'fill-draft') {
    if (typeof declared['data-display-fill-text'] === 'string') return { kind: 'draft', text: declared['data-display-fill-text'] };
    if (typeof declared['data-display-fill-selector'] === 'string') return { kind: 'draft', expr: { selector: declared['data-display-fill-selector'] } };
    return null;
  }
  if (typeof declared['data-prompt'] === 'string') return { kind: 'draft', text: declared['data-prompt'] };

  const hasSource = typeof source === 'string' && source.trim().length > 0;
  const tree = hasSource ? controlTree(source) : null;
  if (hasSource && !tree) return null;
  let attribute = null, rewrite = null, callExpr = null, commandEffect = false, unresolved = false;
  if (tree) {
    const nodes = controlNodes(tree);
    const declaredNames = new Set();
    for (const node of nodes) {
      if (node.type === 'VariableDeclarator' && node.id?.type === 'Identifier') declaredNames.add(node.id.name);
      if (node.type === 'FunctionExpression') for (const param of node.params) if (param.type === 'Identifier') declaredNames.add(param.name);
      if (node.type === 'CatchClause' && node.param?.type === 'Identifier') declaredNames.add(node.param.name);
    }
    const variable = name => nodes.find(row => row.type === 'VariableDeclarator' && row.id?.name === name)?.init;
    const aliases = new Set();
    for (const node of nodes) {
      if (node.type === 'CallExpression' && node.callee?.type === 'FunctionExpression' && node.callee.params.length === 1 &&
        node.callee.params[0].type === 'Identifier' && node.arguments.length === 1 && node.arguments[0].type === 'ThisExpression')
        aliases.add(node.callee.params[0].name);
      if (node.type === 'VariableDeclarator' && node.id?.type === 'Identifier' && node.init?.type === 'ThisExpression') aliases.add(node.id.name);
    }
    for (const alias of aliases) declaredNames.add(alias);
    const ctx = { nodes, variable, aliases, declared: declaredNames };
    if (!controlSourceIsClosed(nodes, ctx)) return null;
    for (const node of nodes) {
      if (node.type === 'AssignmentExpression' && isDatasetSlash(node.left, ctx)) {
        commandEffect = true;
        const right = node.right;
        if (right?.type === 'CallExpression' && right.callee.type === 'MemberExpression' && !right.callee.computed &&
          right.callee.property.name === 'replace' && typeof right.arguments[0]?.value === 'string') {
          const expr = controlTextExpr(right.arguments[1], ctx);
          if (expr && !hasElementRead(expr)) rewrite = { find: right.arguments[0].value, expr };
          else unresolved = true;
        } else unresolved = true;
        continue;
      }
      if (node.type !== 'CallExpression') continue;
      const callee = node.callee;
      const name = callee.type === 'Identifier' ? callee.name : !callee.computed ? callee.property?.name : null;
      if (name !== 'triggerSlash' || node.arguments.length !== 1) continue;
      commandEffect = true;
      const argument = node.arguments[0];
      if (argument.type === 'MemberExpression' && !argument.computed) {
        if (isDatasetSlash(argument, ctx)) { attribute = 'data-slash'; continue; }
        if (['innerText', 'textContent'].includes(argument.property.name)) {
          const read = controlTextRead(argument, ctx);
          if (read) { callExpr = read; continue; }
        }
      }
      if (argument.type === 'CallExpression' && argument.callee.type === 'MemberExpression' && !argument.callee.computed &&
        argument.callee.property.name === 'getAttribute' && typeof argument.arguments[0]?.value === 'string' &&
        /^data-[\w-]+$/.test(argument.arguments[0].value)) {
        attribute = argument.arguments[0].value; continue;
      }
      const expr = controlTextExpr(argument, ctx);
      if (expr) callExpr = expr; else unresolved = true;
    }
  }

  if (unresolved) return null;
  if (rewrite) return { kind: 'command', attribute: 'data-slash', rewrite };
  if (attribute) return { kind: 'command', attribute };
  if (callExpr) {
    const plan = staticDisplayCommandAction(callExpr.literal ?? '');
    if (plan?.kind === 'draft') return plan;
    if (plan?.kind === 'command') return plan;
    // A slash command assembled from text (`'/send ' + label`) stays whole.
    if (leftmostLiteral(callExpr)?.startsWith('/')) return { kind: 'command', expr: callExpr };
    return { kind: 'draft', expr: callExpr };
  }
  // An author source that owns the command cannot fall back to a declared
  // attribute: that would silently replace the effect we could not compile.
  if (commandEffect) return null;
  // A source whose only effects are event guards is not a draft control: the
  // label must not be promoted just because the author handled the click.
  if (tree && !commandEffect) {
    const onlyGuards = controlNodes(tree).every(node => node.type !== 'CallExpression' || node.callee.type === 'FunctionExpression' ||
      ['preventDefault', 'stopPropagation'].includes(node.callee.type === 'Identifier' ? node.callee.name : node.callee.property?.name ?? ''));
    if (!onlyGuards) return null;
  }
  const slash = typeof declared['data-slash'] === 'string' ? declared['data-slash'].trim() : '';
  if (slash) return staticDisplayCommandAction(slash);
  // A declared option marker without a command means "the option's own text".
  if (Object.keys(declared).some(key => /^data-choice(?:-|$)/.test(key)))
    return { kind: 'draft', expr: { call: 'trim', base: { element: true } } };
  return null;
}

function leftmostLiteral(expr) {
  if (!expr || typeof expr !== 'object') return null;
  if (typeof expr.literal === 'string') return expr.literal;
  if (Array.isArray(expr.concat)) return leftmostLiteral(expr.concat[0]);
  return expr.base ? leftmostLiteral(expr.base) : null;
}

function hasElementRead(expr) {
  if (!expr || typeof expr !== 'object') return false;
  if (expr.element || expr.selector) return true;
  return hasElementRead(expr.base) || (expr.concat ?? []).some(hasElementRead);
}

/** Evaluate a closed expression inside the frame; only the element is read. */
export function evaluateStaticDisplayExpr(expr, element) {
  if (!expr || typeof expr !== 'object') return null;
  if (typeof expr.literal === 'string') return expr.literal;
  if (expr.element) return String(element?.innerText ?? element?.textContent ?? '');
  if (expr.selector) return String(expr.selector.startsWith('#')
    ? element?.ownerDocument?.getElementById?.(expr.selector.slice(1))?.textContent ?? ''
    : element?.querySelector?.(expr.selector)?.textContent ?? '');
  if (expr.now) return String(Date.now());
  if (expr.random) return Math.random().toString(36).slice(expr.random[0] ?? 0, expr.random[1] ?? 11);
  if (Array.isArray(expr.concat)) {
    let out = '';
    for (const part of expr.concat) { const value = evaluateStaticDisplayExpr(part, element); if (value === null) return null; out += value; }
    return out;
  }
  if (expr.call) {
    const base = evaluateStaticDisplayExpr(expr.base, element);
    if (base === null) return null;
    if (expr.call === 'trim') return base.trim();
    if (expr.call === 'replace') return base.replace(new RegExp(expr.pattern, expr.flags), expr.replacement);
    if (expr.call === 'slice') return base.slice(...expr.args);
    return null;
  }
  return null;
}

/** Resolve a plan into `{kind:'draft',text}` or `{kind:'command',command}`. */
export function resolveStaticDisplayPlan(plan, { element } = {}) {
  if (!plan || typeof plan !== 'object') return null;
  if (plan.kind === 'draft') {
    if (typeof plan.text === 'string') return { kind: 'draft', text: plan.text };
    const text = evaluateStaticDisplayExpr(plan.expr, element);
    return text === null ? null : { kind: 'draft', text };
  }
  if (plan.kind === 'command') {
    if (typeof plan.command === 'string') return staticDisplayCommandAction(plan.command);
    if (plan.expr) {
      const command = evaluateStaticDisplayExpr(plan.expr, element);
      return command === null ? null : staticDisplayCommandAction(command) ?? { kind: 'command', command: command.trim() };
    }
    if (!plan.attribute) return null;
    let value = plan.attribute === 'data-slash'
      ? element?.dataset?.slash ?? element?.getAttribute?.('data-slash') ?? ''
      : element?.getAttribute?.(plan.attribute) ?? '';
    if (plan.rewrite) {
      const replacement = evaluateStaticDisplayExpr(plan.rewrite.expr, element);
      if (replacement === null) return null;
      value = String(value).replace(plan.rewrite.find, replacement);
    }
    return staticDisplayCommandAction(value);
  }
  return null;
}

// Match both complete handlers as syntax only. No selector or event source is
// passed to the renderer; the caller checks the two direct text children.
const appendDraftShape = controlTree(
  "(function($item){try{var $text=($item.querySelector('@child')||{}).textContent;" +
  "$text=($text||'').trim();if(!$text)return;" +
  "var $selector='textarea.chat-input-scrollbar',$box=document.querySelector($selector);" +
  "if(!$box){try{$box=parent.document.querySelector($selector);}catch($error){}}if(!$box)return;" +
  "$box.value=$box.value?$box.value.replace(/\\s+$/,'')+'\\n'+$text:$text;" +
  "$box.dispatchEvent(new $box.ownerDocument.defaultView.Event('input',{bubbles:true}));" +
  "$box.focus();$box.setSelectionRange($box.value.length,$box.value.length);" +
  "$item.classList.add('@done');}catch($error){}})(this)");
const appendEnterShape = controlTree("if(event.key==='Enter'){this.click();}");

export function staticAppendDraftPlan(click, keydown) {
  if (!matchLocalShape(appendEnterShape, controlTree(keydown))) return;
  const match = matchLocalShape(appendDraftShape, controlTree(click), ['parent']);
  if (!match || !/^\.[a-zA-Z_][\w-]*$/.test(match.child) || !/^[a-zA-Z_][\w-]*$/.test(match.done)) return;
  return { commandClass: match.child.slice(1), completedClass: match.done };
}

export function staticAppendDraftClass(click, keydown) {
  return staticAppendDraftPlan(click, keydown)?.commandClass;
}
