import { authorAssetSpans } from '../html-author-panels.mjs';
import { parseDisplayAttributes } from '../play-display-regex.mjs';
import { staticAppendDraftPlan } from '../static-display-actions.mjs';
import { decodeHTML } from './vendor/entities.mjs';

const originalKeys = new Set(['role', 'class', 'tabindex', 'onclick', 'onkeydown']);
const projectedKeys = new Set(['role', 'class', 'tabindex', 'disabled', 'aria-disabled', 'title']);
const voidTags = new Set(['input', 'hr', 'br', 'col', 'wbr']);

// Count every role button, even when it cannot offer anything. Keep the raw
// offsets: identical handlers in different tabs must not share a diagnostic.
function buttons(html, verified) {
  const spans = authorAssetSpans(html), result = [], stack = [];
  for (const [i, span] of spans.entries()) {
    const token = html.slice(span.start, span.end);
    if (/^<!--/i.test(token)) continue;
    if (/^<style\b/i.test(token)) {
      // The asset scanner treats a whole style block as one span. Do not
      // overlook event attributes on its opening tag.
      if (verified && !/^<style\s*>/i.test(token)) return;
      continue;
    }
    const tag = /^<(\/?)([\w-]+)([\s\S]*)>$/.exec(token);
    if (!tag) return;
    const name = tag[2].toLowerCase();
    if (tag[1]) {
      if (verified && tag[3].trim()) return;
      if (stack.pop()?.name !== name) return;
      continue;
    }
    const entries = parseDisplayAttributes(tag[3]);
    if (!entries) return;
    const attrs = new Map(entries);
    if (attrs.size !== entries.length) return;
    const button = attrs.get('role') === 'button';
    if (verified && !button && entries.some(([key]) => key.startsWith('on'))) return;
    if (button) {
      if (stack.some(parent => parent.button)) return;
      result.push({ ...span, token, name, attrs, blocked: stack.at(-1)?.blocked,
        children: spans.slice(i + 1, i + 6) });
    }
    if (!voidTags.has(name)) stack.push({ name, button, blocked: stack.at(-1)?.blocked || attrs.has('hidden') ||
      attrs.has('disabled') || attrs.get('aria-hidden') === 'true' || attrs.get('aria-disabled') === 'true' ||
      entries.some(([key]) => key.startsWith('on')) });
  }
  if (!stack.length) return result;
}

function textPair(html, button, commandClass) {
  if (button.name !== 'div' || button.blocked || button.children.length !== 5) return;
  const [label, labelEnd, command, commandEnd, close] = button.children;
  const token = span => html.slice(span.start, span.end);
  if (!/^<\/div\s*>$/i.test(token(close)) || !/^<\/span\s*>$/i.test(token(labelEnd)) || !/^<\/span\s*>$/i.test(token(commandEnd)) ||
      html.slice(button.end, label.start).trim() || html.slice(labelEnd.end, command.start).trim() || html.slice(commandEnd.end, close.start).trim()) return;
  const parts = [];
  for (const [start, end] of [[label, labelEnd], [command, commandEnd]]) {
    const tag = /^<span\b([\s\S]*)>$/i.exec(token(start));
    const entries = tag && parseDisplayAttributes(tag[1]);
    if (!entries || entries.length > 1 || entries.some(([key]) => key !== 'class')) return;
    const classes = entries[0]?.[1] ?? '';
    if (classes.split(/\s+/).includes(commandClass) !== (start === command)) return;
    const text = html.slice(start.end, end.start);
    if (text.includes('<')) return;
    parts.push({ classes, text: decodeHTML(text) });
  }
  return parts;
}

function projectedText(raw, projected, bindings) {
  if (raw.classes !== projected.classes) return;
  let valid = true;
  // Decode the literal HTML first. Bound strings are already text, not HTML
  // entities or another template to be expanded.
  const expected = raw.text.replace(/\{\{\s*([\w\u4e00-\u9fff-]+)\s*\}\}/g, (_, key) => {
    const value = bindings.get(key);
    if (typeof value !== 'string') valid = false;
    return value;
  });
  if (!valid || projected.text !== expected || /\{\{|\}\}|<%/.test(expected)) return;
  return expected.trim();
}

function matchesLocation(location, button) {
  return location?.end === button.end && location.original === button.token;
}

function readControl(source, panel, button, view, bindings) {
  const before = button.attrs, after = view.attrs;
  if ([...before.keys()].some(key => !originalKeys.has(key)) || [...after.keys()].some(key => !projectedKeys.has(key)) ||
      !after.has('disabled') || after.get('aria-disabled') !== 'true' || before.get('tabindex') !== '0' ||
      after.get('tabindex') !== '0' || before.get('class') !== after.get('class')) return;
  const plan = staticAppendDraftPlan(before.get('onclick'), before.get('onkeydown'));
  if (!plan) return;
  const raw = textPair(source, button, plan.commandClass), shown = textPair(panel.html, view, plan.commandClass);
  if (!raw || !shown) return;
  const label = projectedText(raw[0], shown[0], bindings), text = projectedText(raw[1], shown[1], bindings);
  // A verified empty command executes the author's early return. Missing or
  // stale values are not empty commands; they invalidate the whole takeover.
  if (label === undefined || text === undefined || (text && !label)) return;
  return { label, text, completedClass: plan.completedClass };
}

export function passiveDraftOffers({ source, diagnostics, panel, bindings }) {
  if (panel?.mode !== 'passive-state/v1' || panel.placement !== 'bottom' || typeof panel.id !== 'string' || !panel.id.trim() ||
      typeof source !== 'string' || typeof panel.html !== 'string' || !(bindings instanceof Map) || !Array.isArray(diagnostics)) return;
  const verified = panel.source === 'verified-controls/v1';
  if (!verified && panel.source !== undefined) return;
  const clicks = new Map(), keys = new Map();
  for (const item of diagnostics) {
    let locations;
    if (item?.code === 'DISPLAY_CONTROL_UNSUPPORTED' && item.reason === 'onclick') locations = clicks;
    else if (!verified) continue;
    else if (item?.code === 'DISPLAY_MARKUP_BLOCKED' && item.reason === 'onkeydown') locations = keys;
    else return;
    if (locations.has(item.start)) return;
    locations.set(item.start, item);
  }
  if (!clicks.size) return;
  const original = buttons(source, verified), rendered = buttons(panel.html, verified);
  if (!original || original.length !== rendered?.length) return;
  if (verified && (clicks.size !== original.length || keys.size !== original.length)) return;
  const offers = [];
  for (const [index, button] of original.entries()) {
    const control = matchesLocation(clicks.get(button.start), button) &&
      (!verified || matchesLocation(keys.get(button.start), button)) &&
      readControl(source, panel, button, rendered[index], bindings);
    if (!control) {
      if (verified) return;
      continue;
    }
    const { label, text, completedClass } = control;
    if (text) offers.push({ index, label, text, ...(verified && { completedClass }) });
  }
  if (verified || offers.length) return { mode: 'append-draft/v1', panelId: panel.id, offers };
}
