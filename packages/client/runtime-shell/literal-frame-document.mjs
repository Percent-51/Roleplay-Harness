import { parse } from '../../compatibility/st-compat/vendor/acorn.mjs';
import { mobileFrameStorageBootstrap } from './mobile-iframe-author-bridge.mjs';

// Serialized into the already isolated author frame. Do not install a global
// srcdoc setter: other pages assembled by the program have no such identity.
function writeLocalPage(frame, value, expected, edits) {
  if ((expected !== undefined && value !== expected) || !(frame instanceof HTMLIFrameElement) || frame.ownerDocument !== document ||
      !/^(?:about:blank)?$/i.test((frame.getAttribute('src') || '').trim()) ||
      frame.hasAttribute('sandbox') && !frame.sandbox.contains('allow-scripts')) return frame.srcdoc = value;
  // No parent origin or host storage channel is needed by a local subpage.
  if (frame.hasAttribute('sandbox')) frame.sandbox.remove('allow-same-origin');
  else frame.setAttribute('sandbox', 'allow-scripts');
  let html = '', offset = 0;
  for (const [from, to, text] of edits) { html += value.slice(offset, from) + text; offset = to; }
  html += value.slice(offset);
  frame.srcdoc = html;

  // Some launchers expand the root and put a flexible app in the body but
  // leave the original one-pixel width on the latter. Respect hidden launchers.
  const body = document.body, root = document.documentElement, box = frame.parentElement;
  if (!body || box?.parentElement !== body || body.style.width || frame.style.width !== '100%' ||
      !/(?:vw|%)/i.test(box.style.width) || root.style.width !== '100%' || body.style.display !== 'flex') return value;
  // In a detached reader even the first animation frame can have no viewport.
  // Only the first real layout is eligible; never fight a subsequent collapse.
  const layout = new ResizeObserver(() => {
    if (frame.isConnected && !root.clientWidth) return;
    layout.disconnect();
    if (!frame.isConnected || frame.parentElement !== box || root.style.width !== '100%' || body.style.width ||
        frame.getAttribute('srcdoc') !== html) return;
    const style = getComputedStyle(body);
    if (style.overflowX === 'visible' && style.display === 'flex' && getComputedStyle(frame).visibility === 'visible' &&
        frame.clientWidth <= 1 && frame.clientHeight > 1 && root.clientWidth > body.clientWidth &&
        body.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) <= 1)
      body.style.setProperty('width', '100%', 'important');
  });
  layout.observe(root);
  return value;
}

const encode = value => JSON.stringify(value).replaceAll('<', '\\u003c').replaceAll('>', '\\u003e');
export const inlineAuthorScript = script => !script.hasAttribute('src') && !script.hasAttribute('data-original-ui-library') &&
  (!script.type || /^(?:text|application)\/(?:java|ecma)script$|^module$/i.test(script.type));

// Use offsets within each unmodified literal, not the reserialized HTML. Leave
// the original value intact for other uses, including later comparisons.
function documentEdits(doc, html) {
  const header = /^\s*(?:<!doctype\s+html\s*>\s*)?<html(?:\s[^<>]*)?>\s*<head\s*>/i.exec(html);
  if (!header || !/<\/html>\s*$/i.test(html)) return;
  const at = header[0].length;
  const edits = [[at, at, '<script>(' + mobileFrameStorageBootstrap.toString() + ')(null);<' + '/script>']];
  if (!html.includes('.srcdoc')) return edits;
  const template = doc.createElement('template');
  template.innerHTML = html;
  for (const [index, script] of template.content.querySelectorAll('script').entries()) {
    const source = script.textContent;
    if (!inlineAuthorScript(script) || !source.includes('.srcdoc')) continue;
    const offset = html.indexOf(source);
    if (offset < at || offset !== html.lastIndexOf(source)) continue;
    let tree;
    try { tree = parse(source, { ecmaVersion: 'latest', sourceType: 'module' }); }
    catch { continue; } // The guest still receives its original script.
    for (const [start, end, replacement] of scriptEdits(doc, source, tree, index))
      edits.push([offset + start, offset + end, replacement]);
  }
  return edits;
}

function scriptEdits(doc, source, tree, index) {
  const declarations = new Map(), writes = [], pending = [[tree]];
  while (pending.length) {
    const [node, parent] = pending.pop();
    if (node.type === 'VariableDeclaration') {
      for (const { id, init } of node.declarations) {
        if (id.type !== 'Identifier') continue;
        const literal = !declarations.has(id.name) && node.declarations.length === 1 &&
          ['BlockStatement', 'Program'].includes(parent.type) && typeof init?.value === 'string';
        declarations.set(id.name, literal ? { node, init, block: parent } : null);
      }
    }
    if (node.type === 'AssignmentExpression' && node.operator === '=' && node.left.type === 'MemberExpression' &&
        !node.left.computed && node.left.property.name === 'srcdoc' && node.left.object.type === 'Identifier') writes.push(node);
    for (const value of Object.values(node)) for (const child of Array.isArray(value) ? value : [value])
      if (child && typeof child.type === 'string') pending.push([child, node]);
  }
  const edits = [];
  for (const { left, right, start, end } of writes) {
    const binding = right.type === 'Identifier' && declarations.get(right.name);
    if (binding && (binding.node.end > start || binding.block.end < end)) continue;
    const literal = binding ? binding.init : right;
    if (literal.type !== 'Literal' || typeof literal.value !== 'string' || right.end !== end) continue;
    if (!binding) {
      const child = documentEdits(doc, literal.value);
      if (child) edits.push([start, right.start, '(' + writeLocalPage.toString() + ')(' + left.object.name + ','],
        [end, end, ',void 0,' + encode(child) + ')']);
      continue;
    }
    if (!binding.writer) {
      const { node, init } = binding;
      const copy = '__rphFrame' + index + '_' + node.start;
      if (source.includes(copy)) continue;
      const child = documentEdits(doc, literal.value);
      if (!child) continue;
      // Capture the declared string once, not a later write or a parameter
      // shadowing it. Multiple assignments share the same nested edit plan.
      binding.writer = copy + 'Write';
      const writer = 'const ' + binding.writer + '=(frame,value)=>(' + writeLocalPage.toString() +
        ')(frame,value,' + copy + ',' + encode(child) + ');';
      edits.push([node.start, init.start, 'const ' + copy + '='],
        [init.end, init.end, ';' + writer + source.slice(node.start, init.start) + copy]);
    }
    edits.push([start, right.start, binding.writer + '(' + left.object.name + ','], [end, end, ')']);
  }
  return edits.sort((a, b) => a[0] - b[0]);
}

export function literalFrameScript(doc, script, tree, index) {
  const source = script.textContent;
  if (!inlineAuthorScript(script) || !source.includes('.srcdoc')) return;
  const edits = scriptEdits(doc, source, tree, index);
  if (!edits.length) return;
  let result = '', offset = 0;
  for (const [start, end, patch] of edits) { result += source.slice(offset, start) + patch; offset = end; }
  return { index, source, code: result + source.slice(offset) };
}
