import { compileStShellCard } from '../compatibility/st-shell-session.mjs';
import { compileDeclarativeShellCard } from '../compatibility/st-compat/declarative-shell-card.mjs';
import { resolveCardRuntimeFamily } from '../compatibility/clean-room-runtime-family.mjs';
import { stageModulePlan, resourceBase } from '../compatibility/st-compat/stage-module-plan.mjs';
import { resolveStageAppEntry } from '../compatibility/st-compat/stage-app-compiler.mjs';
import { localStageModules } from './st-stage-schema.mjs';
import { declaredStPanelResources } from '../compatibility/st-panel-declarations.mjs';
import { authorAssetSpans } from '../compatibility/html-author-panels.mjs';
import { decodeHTMLAttribute } from '../compatibility/st-compat/vendor/entities.mjs';
import { parse } from '../compatibility/st-compat/vendor/acorn.mjs';

// Resolve after collecting declarations: writes may precede a local var.
function imageBindings() {
  const uses = [], unsafe = new Set(), escaped = new Set();
  function targets(node, visit) {
    if (!node) return;
    switch (node.type) {
      case 'Identifier': visit(node); break;
      case 'MemberExpression': targets(node.object, visit); break;
      case 'ChainExpression': targets(node.expression, visit); break;
      case 'AssignmentPattern': targets(node.left, visit); break;
      case 'RestElement': targets(node.argument, visit); break;
      case 'ArrayPattern': for (const item of node.elements) targets(item, visit); break;
      case 'ObjectPattern': for (const item of node.properties) targets(item.value ?? item, visit); break;
    }
  }
  function enter(node, parent, scope) {
    const declare = (id, owner = scope) => targets(id, name => {
      const previous = owner.names.get(name.name);
      if (previous) { unsafe.add(previous); unsafe.add(name); }
      owner.names.set(name.name, name);
    });
    const fn = ['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression'].includes(node.type);
    if (node.type === 'FunctionDeclaration' || node.type === 'ClassDeclaration') declare(node.id);
    if (fn || ['Program', 'BlockStatement', 'CatchClause', 'ForStatement', 'ForInStatement', 'ForOfStatement',
      'SwitchStatement', 'StaticBlock', 'ClassExpression'].includes(node.type)) {
      scope = { parent: scope, names: new Map(), vars: scope?.vars };
      if (fn || node.type === 'Program' || node.type === 'StaticBlock') scope.vars = scope;
      if (node.type === 'FunctionExpression' || node.type === 'ClassExpression') declare(node.id);
      if (fn) for (const param of node.params) declare(param);
      if (node.type === 'CatchClause') declare(node.param);
    }
    if (node.type === 'VariableDeclaration') {
      for (const item of node.declarations) declare(item.id, node.kind === 'var' ? scope.vars : scope);
    }
    const write = id => uses.push({ scope, id, set: unsafe });
    if (['AssignmentExpression', 'ForInStatement', 'ForOfStatement'].includes(node.type)) targets(node.left, write);
    if (node.type === 'UpdateExpression' || node.operator === 'delete') targets(node.argument, write);
    // Do not follow table references through aliases or mutating calls.
    if (node.type === 'Identifier' && parent.id !== node &&
        !(parent.type === 'MemberExpression' && (parent.object === node || !parent.computed)) &&
        !(parent.type === 'Property' && parent.key === node && !parent.computed && !parent.shorthand) &&
        !(parent.type === 'CallExpression' && parent.callee.object?.name === 'Object' &&
          !parent.callee.computed && parent.callee.property.name === 'keys' && parent.arguments.length === 1))
      uses.push({ scope, id: node, set: escaped });
    return scope;
  }
  function resolve() {
    for (const { scope, id, set } of uses) {
      let owner = scope;
      while (owner && !owner.names.has(id.name)) owner = owner.parent;
      if (owner) set.add(owner.names.get(id.name));
    }
    return ({ id, init }) => unsafe.has(id) || (init?.type === 'ObjectExpression' && escaped.has(id));
  }
  return { enter, resolve };
}

// A directory and a file table in the same script are not a relationship.
// Recognize only a local resolver returning directory + table[parameter],
// optionally after assigning the lookup to a single local variable.
function imageResolvers(body, unsafe, emit) {
  const bindings = new Map(), functions = [];
  function bind(name, value) {
    bindings.set(name, bindings.has(name) ? undefined : value);
  }
  for (const statement of body) {
    if (statement.type === 'FunctionDeclaration') {
      functions.push(statement);
      bind(statement.id?.name);
    }
    if (statement.type !== 'VariableDeclaration') continue;
    for (const item of statement.declarations) {
      const { id, init } = item;
      if (id.type !== 'Identifier') continue;
      bind(id.name, unsafe(item) ? undefined : init);
      if (init?.type === 'ArrowFunctionExpression' || init?.type === 'FunctionExpression') functions.push(init);
    }
  }
  for (const fn of functions) {
    const [key] = fn.params;
    if (fn.params.length !== 1 || key.type !== 'Identifier' || fn.async || fn.generator) continue;
    const locals = new Set([key.name, fn.id?.name]);
    let expr = fn.body, alias;
    if (expr.type === 'BlockStatement') {
      const rows = expr.body;
      if (rows.length > 2 || rows.at(-1)?.type !== 'ReturnStatement') continue;
      expr = rows.at(-1).argument;
      if (rows.length === 2) {
        if (rows[0].type !== 'VariableDeclaration' || rows[0].declarations.length !== 1) continue;
        alias = rows[0].declarations[0];
        if (alias.id.type !== 'Identifier' || locals.has(alias.id.name)) continue;
        locals.add(alias.id.name);
        if (expr?.type === 'ConditionalExpression') {
          const { test, consequent } = expr;
          if (test.type !== 'CallExpression' || test.callee.type !== 'MemberExpression' || test.callee.computed ||
              test.callee.object.regex?.pattern !== '^https?:' || !['', 'i'].includes(test.callee.object.regex.flags) || test.callee.property.name !== 'test' ||
              test.arguments.length !== 1 || test.arguments[0].name !== alias.id.name || consequent.name !== alias.id.name) continue;
          expr = expr.alternate;
        }
      }
    }
    if (expr?.type !== 'BinaryExpression' || expr.operator !== '+' || expr.left.type !== 'Identifier' || locals.has(expr.left.name)) continue;
    const directory = bindings.get(expr.left.name);
    if (directory?.type !== 'Literal' || typeof directory.value !== 'string' || !directory.value.endsWith('/') ||
        resourceBase(directory) !== directory.value) continue;
    if (alias && expr.right.name !== alias.id.name) continue;
    const ref = alias ? alias.init : expr.right;
    if (ref?.type !== 'MemberExpression' || !ref.computed || ref.optional || ref.object.type !== 'Identifier' ||
        locals.has(ref.object.name) || ref.property.name !== key.name) continue;
    const table = bindings.get(ref.object.name);
    if (table?.type !== 'ObjectExpression') continue;
    const keys = new Set(), paths = [];
    for (const prop of table.properties) {
      if (prop.type !== 'Property' || prop.kind !== 'init' || prop.method || prop.computed || prop.value.type !== 'Literal') break;
      const name = prop.key.name ?? String(prop.key.value);
      if (keys.has(name) || name === '__proto__') break;
      keys.add(name);
      const path = prop.value.value;
      if (typeof path !== 'string' || path.length + directory.value.length > 2048 ||
          !/^(?:[\w-][\w.-]*\/)*[\w-][\w.-]*\.(?:webp|jpe?g|png|gif|avif)(?:\?[\w.-]+=[\w.-]+(?:&[\w.-]+=[\w.-]+)*)?$/i.test(path)) continue;
      paths.push(path);
    }
    if (keys.size === table.properties.length) for (const path of paths) emit(directory.value + path);
  }
}

// Keep existing background projection independent of the new, image-only declarations.
const literalImages = new WeakSet();

// Only literal author declarations. Never authorize a URL from a diagnostic,
// capture, model response, or a remote document's untrusted response body.
function panelDeclarations(template, compatible) {
  if (typeof template !== 'string' || !template.includes('https://')) return [];
  const entries = declaredStPanelResources(template);
  const images = new Set();
  const pages = new Set();
  function page(url, explicit = false) {
    if (entries.length >= 512 || typeof url !== 'string' || url.length > 2048 || !url.startsWith('https://') ||
        /[\s\\{}$<>?#]/.test(url) || !URL.canParse(url)) return;
    const address = new URL(url);
    if (address.username || address.password || address.port || address.hash || address.search || pages.has(address.href) ||
        !explicit && !/\.(?:html?|txt)$/i.test(address.pathname)) return;
    pages.add(address.href);
    entries.push({ url: address.href, kind: 'remote-document', domain: address.hostname });
  }
  for (const { start, end } of authorAssetSpans(template)) {
    const tag = template.slice(start, end);
    if (!tag.includes('https://')) continue;
    const heading = tag.match(/^<(script|iframe)\b(?:[^"'<>]|"[^"]*"|'[^']*')*>/i);
    if (!heading) continue;
    const attrs = new Map();
    for (const attr of heading[0].matchAll(/\s([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)) {
      const key = attr[1].toLowerCase();
      if (!attrs.has(key)) attrs.set(key, decodeHTMLAttribute(attr[2] ?? attr[3] ?? attr[4]));
    }
    if (heading[1].toLowerCase() === 'iframe') {
      if (!attrs.has('srcdoc')) page(attrs.get('src'), true);
      continue;
    }
    if (attrs.has('src')) continue;
    const executable = !attrs.has('type') || /^(?:module|(?:text|application)\/(?:java|ecma)script)$/i.test(attrs.get('type'));
    let ast;
    try { ast = parse(tag.slice(heading[0].length).replace(/<\/script\s*>$/i, ''), { ecmaVersion: 'latest', sourceType: 'module' }); }
    catch { continue; }
    const stack = [{ node: ast }], fetched = [], scopes = [];
    const bindings = compatible && executable ? imageBindings() : null;
    let writesPage = false;
    while (stack.length) {
      const { node, parent, outer } = stack.pop();
      const scope = bindings?.enter(node, parent, outer);
      if (bindings && (node.type === 'Program' || node.type === 'BlockStatement')) scopes.push(node.body);
      const base = compatible && resourceBase(node);
      if (compatible && node.type === 'Literal' && typeof node.value === 'string' && /[.]mjs$/i.test(node.value) &&
          entries.length < 512 && node.value.startsWith('https://') && URL.canParse(node.value)) {
        const url = new URL(node.value);
        if (!url.username && !url.password && !url.port && !url.search && !url.hash) entries.push({ kind: 'script', url: url.href });
      }
      if (base && entries.length < 512 && !entries.some(e => e.url === base)) entries.push({ kind: 'base', url: base });
      if (node.type === 'CallExpression') {
        const { callee, arguments: [arg] } = node;
        if (callee.object?.name === 'document' && ['write', 'writeln'].includes(callee.property?.name)) writesPage = true;
        let url = arg?.type === 'TemplateLiteral' && !arg.expressions.length ? arg.quasis[0].value.cooked : arg?.value;
        if (arg?.type === 'BinaryExpression' && arg.operator === '+' && typeof arg.left.value === 'string' && /[?](t|_|timestamp)=$/.test(arg.left.value) &&
            arg.right.type === 'CallExpression' && arg.right.callee.object?.name === 'Date' && arg.right.callee.property?.name === 'now' && !arg.right.arguments.length)
          url = arg.left.value.split('?')[0];
        if (callee.property?.name === 'load' && ['$', 'jQuery'].includes(callee.object?.callee?.name)) page(url);
        if (callee.name === 'fetch' || callee.object?.name === 'window' && callee.property?.name === 'fetch') fetched.push(url);
      }
      for (const value of Object.values(node)) for (const item of Array.isArray(value) ? value : [value])
        if (typeof item?.type === 'string') stack.push({ node: item, parent: node, outer: scope });
    }
    if (writesPage) for (const url of fetched) page(url);
    const unsafe = bindings?.resolve();
    for (const body of scopes) imageResolvers(body, unsafe, url => { if (images.size < 512) images.add(url); });
  }
  for (const url of images) {
    if (entries.length >= 512) break;
    if (entries.some(entry => entry.kind === 'image' && entry.url === url)) continue;
    const entry = { kind: 'image', url };
    literalImages.add(entry);
    entries.push(entry);
  }
  return entries;
}

export function inspectStScriptDomains(input, compatible = true, iframe = true) {
  const compile = resolveCardRuntimeFamily(input) === 'declarative-card' ? compileDeclarativeShellCard : compileStShellCard;
  const compiled = compile({ input, cardUi: { iframe }, authorScripts: { kind: 'html-click-callback', enabled: iframe } });
  return indexPanelDeclarations(compiled, compatible).domains;
}

export function indexPanelDeclarations(compiled, compatible = false) {
  const rules = new Map(), cache = new Map(), domains = new Set();
  const plans = new Map();
  for (const app of compiled.stageApps ?? []) {
    if (!app.enabled) continue;
    const plan = stageModulePlan(app) ?? (app.entry.kind === 'panel-document' && compatible ? { entries: [], bases: [] } : null);
    if (!plan) continue;
    const entries = plan.entries.filter(e => e.kind !== 'module' || !localStageModules.includes(e.url));
    for (const entry of entries) domains.add(new URL(entry.url).hostname);
    const bases = compatible ? plan.bases : [];
    for (const base of bases) domains.add(new URL(base).hostname);
    // Keep passive origins typed: declaring an image never authorizes a script.
    const sources = [];
    if (compatible) {
      const source = resolveStageAppEntry(compiled, app.appId);
      const html = app.entry.kind === 'panel-document' ? source : '<script>' + source + '</script>';
      for (const entry of panelDeclarations(html, true)) {
        if (localStageModules.includes(entry.url) || entry.kind === 'base' && bases.includes(entry.url)) continue;
        sources.push(entry);
        if (['script', 'remote-document', 'base'].includes(entry.kind)) domains.add(new URL(entry.url).hostname);
      }
    }
    plans.set(app.appId, { ...plan, entries, bases, sources });
  }
  const declared = template => {
    if (typeof template !== 'string' || !template.includes('https://')) return [];
    if (!cache.has(template)) {
      const entries = panelDeclarations(template, compatible);
      cache.set(template, entries);
      for (const { kind, url } of entries) {
        if (kind === 'script' || kind === 'remote-document' || kind === 'base') domains.add(new URL(url).hostname);
      }
    }
    return cache.get(template);
  };
  const register = (id, template) => {
    const entries = declared(template);
    if (id) rules.set(id, rules.has(id) ? null : { template, entries });
  };
  for (const rule of compiled.rules ?? []) {
    if (!rule.disabled && rule.enabled !== false) register(rule.id, rule.replaceString ?? rule.replacement);
  }
  const original = compiled.original?.data ?? compiled.original?.character ?? compiled.original;
  for (const [index, source] of [original, original?.extensions].entries()) {
    for (const [key, rows] of Object.entries(source ?? {})) {
      if (!Array.isArray(rows) || !(key === 'uiTemplates' || /(?:^|_)ui_templates$/.test(key))) continue;
      for (const [at, row] of rows.entries()) {
        if (!row || row.disabled || row.enabled === false) continue;
        const id = row.id ?? (index ? 'extensions.' : '') + key + '[' + at + ']';
        register(String(id), row.htmlTemplate ?? row.html);
      }
    }
  }
  const template = compiled.card?.data?.first_mes;
  const opening = { template, entries: declared(template) };
  declared(original?.first_mes);
  if (Array.isArray(original?.alternate_greetings)) original.alternate_greetings.forEach(declared);
  for (const group of [original?.uiTemplates, original?.ui_templates, compiled.surfaces,
    compiled.card?.data?.extensions?.tavern_helper?.scripts]) {
    if (!Array.isArray(group)) continue;
    for (const row of group) {
      if (!row || row.disabled || row.enabled === false) continue;
      declared(row.htmlTemplate);
      declared(row.html);
      const script = row.script ?? row.content;
      if (typeof script === 'string' && script.includes('https://')) declared('<script>' + script + '</script>');
    }
  }
  const resolve = (panel, messageId) => {
    if (panel.grouped || !panel.html?.includes('https://')) return [];
    const source = panel.sourceEntryId;
    const owner = rules.has(source) ? rules.get(source) : messageId === 'opening' && source === 'opening'
      ? opening : null;
    if (!owner?.entries.length) return [];
    if (owner.template === panel.html) return owner.entries;
    const visible = new Set(panelDeclarations(panel.html, compatible).map(row => row.kind + ':' + row.url));
    return owner.entries.filter(row => visible.has(row.kind + ':' + row.url));
  };
  return { domains: [...domains].sort(), resolve, plans };
}

// Runtime paths are authorized by the issuing panel or stage, not the union of a work's domains.
export function derivedAsset(entries, url, kind) {
  const suffix = new Map([['fetch', /\.(?:m?js|json|html?|txt)$/i], ['script', /\.m?js$/i], ['module', /\.m?js$/i], ['css', /\.css$/i],
    ['image', /\.(?:png|webp|gif|avif|jpe?g)$/i], ['remote-document', /\.(?:html?|txt)$/i]]);
  if (typeof url !== 'string' || url.length > 2048 || !URL.canParse(url) || /[?#\\]/.test(url)) return false;
  const address = new URL(url);
  if (address.href !== url || address.username || address.password || address.port || address.protocol !== 'https:' ||
      !suffix.get(kind)?.test(address.pathname) || /(?:^|\.)(?:localhost|local|internal|home|lan|\d+)\.?$/i.test(address.hostname)) return false;
  return entries?.some(row => new URL(row.url).origin === address.origin &&
    (['base', 'script', 'module', 'remote-document'].includes(row.kind) || row.kind === kind));
}

// The isolated guest already routes Image.src through the exact manifest port.
function backgroundBridge() {
  const pending = new WeakMap();
  function update(element) {
    const value = element.style?.backgroundImage;
    const match = /^url\(\s*(['"]?)(https:\/\/[^'"\s)]+)\1\s*\)$/i.exec(value);
    if (!match || pending.get(element) === value) return;
    pending.set(element, value);
    const image = new Image();
    image.onload = () => {
      const data = image.getAttribute('src');
      if (element.style.backgroundImage === value && data?.startsWith('data:image/'))
        element.style.backgroundImage = 'url("' + data + '")';
      pending.delete(element);
    };
    image.onerror = () => pending.delete(element);
    image.src = match[2];
  }
  new MutationObserver(rows => {
    for (const row of rows) {
      if (row.type === 'attributes') update(row.target);
      else for (const node of row.addedNodes) if (node.nodeType === 1) update(node);
    }
  }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['style'] });
}

export function projectPanelAssets(html, resources) {
  const styles = new Set(resources.filter(row => row.kind === 'css').map(row => row.url));
  let bridge = resources.some(row => row.kind === 'image' && !literalImages.has(row)) && html.includes('backgroundImage');
  if (!bridge && !styles.size) return html;
  const edits = [];
  for (const { start, end } of authorAssetSpans(html)) {
    const tag = html.slice(start, end);
    if (bridge && /^<script\b/i.test(tag)) {
      edits.push([start, start, '<script>(' + backgroundBridge.toString() + ')()</script>']);
      bridge = false;
    }
    if (!/^<style\s*>/i.test(tag)) continue;
    const links = [];
    const body = tag.replace(/\/\*[\s\S]*?\*\/|@import\s+(?:url\(\s*(['"]?)(https:\/\/[^'"\s)]+)\1\s*\)|['"](https:\/\/[^'"\s]+)['"])\s*;/gi,
      (match, quote, url, literal) => {
        const href = url ?? literal;
        if (!styles.has(href)) return match;
        links.push('<link rel="stylesheet" href="' + href.replaceAll('&', '&amp;') + '">');
        return '';
      });
    if (links.length) edits.push([start, end, links.join('') + body]);
  }
  for (const [start, end, text] of edits.reverse()) html = html.slice(0, start) + text + html.slice(end);
  return html;
}
