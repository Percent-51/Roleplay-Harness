import { parse } from './vendor/acorn.mjs';
import { authorAssetSpans, declaredRemoteDocuments } from '../html-author-panels.mjs';
import { declaredStPanelResources } from '../st-panel-declarations.mjs';

// Advisory only. Resolve simple directory bindings inside one declaration;
// never use a candidate as an allow-list entry, or evaluate a loader.
export function inspectScripts(scripts, add) {
  const bindings = new Map();
  function name(node) {
    if (node.type === 'Identifier') return node.name;
    if (node.type === 'MemberExpression' && !node.computed && node.object.name === 'window') return `window.${node.property.name}`;
  }
  function path(node, depth = 0) {
    if (!node || depth > 10) return;
    if (typeof node.value === 'string') return node.value;
    if (name(node)) return bindings.get(name(node));
    const next = child => path(child, depth + 1);
    if (node.type === 'LogicalExpression' && node.operator === '||' && node.right.value === '') return next(node.left);
    if (node.type === 'BinaryExpression' && node.operator === '+') {
      const a = next(node.left), b = next(node.right);
      if (a != null && b != null && a.length + b.length <= 2048) return a + b;
    }
    if (node.type === 'TemplateLiteral') {
      let text = node.quasis[0].value.cooked ?? '';
      for (const [i, expr] of node.expressions.entries()) {
        text += (next(expr) ?? '{dynamic}') + node.quasis[i + 1].value.cooked;
        if (text.length > 2048) return;
      }
      return text;
    }
    // URL rewriting functions can change the origin. Preserve the input
    // only as a possible directory, not a confirmed request.
    if (node.type === 'CallExpression' && node.arguments.length === 1 && node.callee.property?.name === 'url') return next(node.arguments[0]);
  }
  for (const script of scripts) {
    let ast;
    try { ast = typeof script === 'string' ? parse(script, { ecmaVersion: 'latest', sourceType: 'module' }) : script; } catch { continue; }
    const stack = [ast];
    while (stack.length) {
      const node = stack.pop();
      if (node.type === 'ImportDeclaration' || node.type === 'ImportExpression') add(path(node.source), node.source);
      if (node.type === 'VariableDeclarator' || node.type === 'AssignmentExpression') {
        const target = node.id ?? node.left, expr = node.init ?? node.right;
        const key = name(target), value = path(expr);
        if (key) bindings.set(key, value);
        if (target.property?.name === 'src' && /\.m?js(?:[?#]|$)/i.test(value)) add(value, expr);
      }
      for (const child of Object.values(node).reverse()) {
        if (Array.isArray(child)) { for (let i = child.length - 1; i >= 0; i--) if (child[i]?.type) stack.push(child[i]); }
        else if (child?.type) stack.push(child);
      }
    }
  }
}

export function diagnoseRemoteScripts(card, extensions) {
  const findings = new Map(), remoteDocuments = [];
  function scan(text, source, raw = false) {
    if (typeof text !== 'string' || !/https?:\/\//i.test(text)) return;
    function add(value, expr) {
      if (findings.size >= 512 || typeof value !== 'string' || value.length > 2048 || !/^https?:\/\//i.test(value) || !URL.canParse(value)) return;
      const url = new URL(value);
      if (url.username || url.password || url.host.includes('{')) return;
      const kind = value.includes('{dynamic}') ? 'pattern' : expr && expr.type !== 'Literal' ? 'derived' : 'literal';
      const address = url.origin + url.pathname + (url.search ? '?…' : '');
      const id = `${source}\n${address}`;
      if (!findings.has(id)) findings.set(id, { source, url: address, domain: url.hostname, kind });
    }
    if (raw) return inspectScripts([text], add);
    if (remoteDocuments.length < 512) for (const item of declaredRemoteDocuments(text)) {
      remoteDocuments.push({ source, ...item });
      if (remoteDocuments.length === 512) break;
    }
    for (const item of declaredStPanelResources(text)) if (item.kind === 'script') add(item.url);
    const scripts = [];
    for (const { start, end } of authorAssetSpans(text)) {
      const match = /^<script\b[^>]*>([\s\S]*?)<\/script\s*>$/i.exec(text.slice(start, end));
      if (match) scripts.push(match[1]);
    }
    inspectScripts(scripts, add);
  }
  const active = row => row && row.enabled !== false && !row.disabled;
  scan(card.first_mes, 'first_mes');
  if (Array.isArray(card.alternate_greetings)) card.alternate_greetings.forEach((html, i) => scan(html, `alternate_greetings.${i}`));
  extensions.regex_scripts.forEach((row, i) => { if (active(row)) scan(row.replaceString, `regex_scripts.${i}`); });
  extensions.tavern_helper.scripts.forEach((wrapper, i) => {
    const row = wrapper.value ?? wrapper;
    if (active(wrapper) && active(row)) scan(row.content, `scripts.${i}`, true);
  });
  for (const [prefix, owner] of [['', card], ['extensions.', card.extensions]]) {
    for (const [key, rows] of Object.entries(owner ?? {})) if ((key === 'uiTemplates' || /(?:^|_)ui_templates$/.test(key)) && Array.isArray(rows))
      rows.forEach((row, i) => {
        if (!active(row)) return;
        scan(row.htmlTemplate ?? row.html, `${prefix}ui_templates.${i}`);
        scan(row.script, `${prefix}ui_templates.${i}`, true);
      });
  }
  const remoteScripts = [...findings.values()];
  const domains = rows => [...new Set(rows.map(r => r.domain))].sort();
  return {
    ...(remoteScripts.length && { remoteScripts, remoteScriptDomains: domains(remoteScripts) }),
    ...(remoteDocuments.length && { remoteDocuments, remoteDocumentDomains: domains(remoteDocuments) }),
  };
}
