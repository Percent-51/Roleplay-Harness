import { authorAssetSpans } from '../html-author-panels.mjs';
import { escapeDisplayHtml, hideProtocolBlocksOnly, panelSourceGuard, parseDisplayAttributes } from '../play-display-regex.mjs';
import { assertStJson, mvuSubmitTool, stPatchPath } from '../st-shell-semantics.mjs';
import { scanUpdateMarkup } from './mvu-update-markup.mjs';

// Only the public operation shape is shared with the writer. A display read
// must not execute an operation, rerun a listener or infer which values stuck.
const variants = mvuSubmitTool().function.parameters.properties.operations.items.oneOf;
function patchArray(raw) {
  if (!raw.startsWith('[') || /<%|\{\{/.test(raw) || hideProtocolBlocksOnly(raw) !== raw) return false;
  try {
    const operations = JSON.parse(raw);
    assertStJson(operations);
    return operations.every(row => {
      const shape = variants.find(v => v.properties.op.enum.includes(row?.op));
      if (!shape || Object.keys(row).length !== shape.required.length || !shape.required.every(key => Object.hasOwn(row, key))) return false;
      stPatchPath(row.path);
      if (row.op === 'move') stPatchPath(row.from);
      return true;
    });
  } catch { return false; }
}

function singleUpdate(source) {
  const { tokens, visible } = scanUpdateMarkup(source);
  if (tokens.length !== 4) return;
  const [outer, patch, stop, end] = tokens;
  const tag = t => source.slice(t.start, t.end).toLowerCase();
  if (!/^<(?:updatevariable|variableupdate|update)>$/.test(tag(outer)) || !/^<json_?patch>$/.test(tag(patch)) ||
      tag(stop) !== tag(patch).replace('<', '</') || tag(end) !== tag(outer).replace('<', '</') ||
      visible.slice(outer.end, patch.start).trim() || visible.slice(stop.end, end.start).trim()) return;
  // Test the *parent* of the source block: its own protocol tags are hidden by design.
  const parent = source.slice(0, outer.start) + 'x' + source.slice(end.end);
  if (panelSourceGuard(parent)(outer.start, outer.start + 1)) return;
  const raw = source.slice(patch.end, stop.start).trim();
  if (patchArray(raw)) return { start: outer.start, end: end.end, body: source.slice(outer.end, end.start).trim(), raw };
}

// Match offsets refer to the input of each rule. Edits before the update move
// it. Edits touching it, even if they later undo each other, end the proof.
function originalReplacement(applied, update) {
  let { start, end } = update, hit;
  for (const entry of applied.trace) {
    let shift = 0, replacement;
    for (const match of entry.matches) {
      if (match.end <= start) shift += match.replacementLength - match.inputLength;
      else if (match.start < end) {
        if (hit || !match.updateReceipt || entry.phase !== 'display' || match.start !== start || match.end !== end) return;
        hit = { entry, match };
        replacement = match;
      }
    }
    start += shift;
    end = replacement ? start + replacement.replacementLength : end + shift;
  }
  if (hit && applied.text.slice(start, end) === hit.match.replacement) return hit;
}

function declaration(template, replacement, body) {
  if (typeof template !== 'string') return;
  const slot = /\$[1-9]\d?/.exec(template);
  if (!slot || slot.index !== template.indexOf('$') || slot.index !== template.lastIndexOf('$') || /\{\{|<%/.test(template)) return;
  const prefix = template.slice(0, slot.index), suffix = template.slice(slot.index + slot[0].length);
  if (!replacement.startsWith(prefix) || !replacement.endsWith(suffix) ||
      replacement.slice(prefix.length, replacement.length - suffix.length).trim() !== body) return;
  const stack = [], fieldEnd = prefix.trimEnd().length;
  let start, end, summary, field;
  for (const span of authorAssetSpans(template)) {
    const tag = template.slice(span.start, span.end);
    if (/^<style\b/i.test(tag) && !stack.includes('details') && /<\/style\s*>$/i.test(tag)) continue;
    const token = /^<(\/?)(details|summary|div|span|small|b|strong|i|em)\b/i.exec(tag);
    if (!token || /\/>$/.test(tag)) return;
    const name = token[2].toLowerCase();
    if (token[1]) {
      if (stack.pop() !== name || tag.slice(token[0].length, -1).trim()) return;
      if (name === 'details') end = span.end;
      if (name === 'summary') summary = span.end;
      continue;
    }
    const attrs = parseDisplayAttributes(tag.slice(token[0].length, -1));
    if (!attrs || attrs.some(([key]) => !/^(?:class|id|title|style|open|aria-hidden|data-open|data-close)$/.test(key))) return;
    if (name === 'details') {
      if (start !== undefined) return;
      start = span.start;
    }
    if (name === 'summary' && (stack.at(-1) !== 'details' || summary !== undefined)) return;
    if (name === 'div' && span.end === fieldEnd) field = span.start;
    stack.push(name);
  }
  if (stack.length || !(start < summary && summary <= field && slot.index < end) || !/^\s*<\/div>/i.test(suffix) ||
      panelSourceGuard(template)(slot.index, slot.index + 1)) return;
  return { head: prefix.slice(start).trimEnd(), tail: template.slice(slot.index + slot[0].length, end).trimStart() };
}

// A comment pins the empty slot through Markdown's paragraph balancing. Only
// after formatting is it replaced by escaped text, never by Markdown or HTML.
export function authorUpdateView(applied, rules, originals, outside, cleaned) {
  const marker = '<!--rph-update-text-->';
  if (!applied.trace?.some(t => t.matches.some(m => m.updateReceipt && /<details\b/i.test(m.replacement))) ||
      !applied.sourceText || applied.sourceText.includes(marker) || outside.includes(marker) || cleaned.includes(marker)) return;
  const update = singleUpdate(applied.sourceText);
  const hit = update && originalReplacement(applied, update);
  if (!hit) return;
  const { entry, match } = hit, rule = rules[entry.ruleIndex];
  if (!rule?.id || rule.id !== entry.ruleId || !originals.includes(rule) || rule.disabled || rule.enabled === false ||
      rule.trimStrings?.length || Number(rule.substituteRegex) || originals.filter(item => item.id === rule.id).length !== 1 ||
      !outside.includes(match.replacement)) return;
  const slot = declaration(rule.replaceString, match.replacement, update.body);
  if (!slot || outside.indexOf(slot.head) !== outside.lastIndexOf(slot.head)) return;
  const start = cleaned.indexOf(slot.head);
  if (start < 0 || cleaned.lastIndexOf(slot.head) !== start) return;
  const at = start + slot.head.length;
  if (!cleaned.slice(at).trimStart().startsWith(slot.tail) || panelSourceGuard(cleaned)(at, at + 1)) return;
  return { source: cleaned.slice(0, at) + marker + cleaned.slice(at),
    finish: html => html.indexOf(marker) === html.lastIndexOf(marker)
      ? html.replace(marker, () => escapeDisplayHtml(update.raw)) : html.replaceAll(marker, '') };
}
