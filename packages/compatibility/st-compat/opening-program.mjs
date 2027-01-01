import { authorAssetSpans } from '../html-author-panels.mjs';
import { scriptDollarOffsets } from '../play-display-regex.mjs';
import { workshopRegexRules } from './regex/index.mjs';

const jsonScript = /^(<script\s+(?:id=(?:"[^"]+"|'[^']+')\s+)?type=(?:"application\/json"|'application\/json')(?:\s+id=(?:"[^"]+"|'[^']+'))?\s*>)([\s\S]*)<\/script\s*>$/i;
const programs = new WeakMap();

// Retain offsets, not a second copy of the decoded document. The authoring
// preview and an open game may be looking at different versions of a rule.
function locateProgram(rule) {
  const source = rule.replaceString;
  const cached = programs.get(rule);
  if (cached?.source === source) return cached.program;
  let program;
  for (const { start, end } of authorAssetSpans(source)) {
    const match = jsonScript.exec(source.slice(start, end));
    if (!match || !match[2].trimStart().startsWith('"')) continue;
    try {
      if (!JSON.parse(match[2])) continue;
    } catch { continue; }
    if (program) { program = undefined; break; }
    program = { start, end, offset: match[1].length, length: match[2].length };
  }
  programs.set(rule, { source, program });
  return program;
}

// This is the declaration, not the rendered panel. An escaped $$1 belongs
// to the inner program; never run the result through substitution again.
function staticDocument(source) {
  const offsets = scriptDollarOffsets(source);
  return offsets?.size ? source.replace(/\$\$/g, (pair, at) => offsets.has(at) ? '$' : pair) : source;
}

export function projectOpeningProgram(compiled, panel, appliedRuleIds, { declaration = false } = {}) {
  const footer = compiled.sessionTemplate;
  if (!compiled.cardUi.iframe || !compiled.authorScripts?.enabled || !footer || !panel.html ||
      panel.grouped || panel.stageAppId || panel.additionalPanels?.length || !panel.sourceEntryId ||
      !footer.html.includes('__panel') || !footer.html.includes('__pver')) return;
  const rules = compiled.rules.filter(rule => rule.id === panel.sourceEntryId);
  const rule = rules[0];
  if (rules.length !== 1 || rule.disabled || rule.enabled === false || typeof rule.replaceString !== 'string') return;
  const workshop = workshopRegexRules(compiled)?.has(rule);
  if ((workshop || appliedRuleIds !== undefined) && (!Array.isArray(appliedRuleIds) ||
      appliedRuleIds.filter(id => id === rule.id).length !== 1)) return;
  const asset = locateProgram(rule);
  if (!asset) return;
  const original = rule.replaceString.slice(asset.start, asset.end);
  if (/\{\{[^{}]+\}\}|<%|<(?:user|char|bot)>|\$(?:\d|<[^>]*>)/i.test(original.replaceAll('$$', ''))) return;
  const tag = workshop ? staticDocument(original) : original;
  const at = panel.html.indexOf(tag);
  if (at < 0 || panel.html.lastIndexOf(tag) !== at ||
      !authorAssetSpans(panel.html).some(({ start, end }) => start === at && end === at + tag.length)) return;
  let html = panel.html, start = at + asset.offset;
  if (declaration) {
    html = workshop ? staticDocument(rule.replaceString) : rule.replaceString;
    const index = html.indexOf(tag);
    if (index < 0 || html.lastIndexOf(tag) !== index) return;
    start = index + asset.offset;
  }
  return { html, openingProgramRange: [start, start + asset.length - (original.length - tag.length)] };
}
