const formatAnchor = 'export function messageFormatting(mes, ch_name, isSystem, isUser, messageId, sanitizerOverrides = {}, isReasoning = false) {';
const displayFix = '        mes = fixMarkdown(mes, true);';
const nativeImport = "import { cancelDebouncedMetadataSave, doDailyExtensionUpdatesCheck, extension_settings, initExtensions, loadExtensionSettings, runGenerationInterceptors } from './scripts/extensions.js';";
const entryAnchor = 'projectSt119NativeRowIdentitySourceCandidate(scriptSource)';
const marker = 'worldRuntimeFixHelperDisplayMarkdown';

function drift(message) {
  throw Object.assign(new Error(message), { code: 'ST_UNIFIED_SOURCE_DRIFT' });
}

function unique(source, anchor) {
  const start = source.indexOf(anchor);
  if (start < 0 || source.lastIndexOf(anchor) !== start) drift(`ST 1.19.0 Helper projection anchor missing or repeated: ${anchor}`);
  return start;
}

// This function is emitted into the original module and uses its live ST settings.
function worldRuntimeFixHelperDisplayMarkdown(text, isSystem, isReasoning) {
  if (isSystem || isReasoning || findExtension('JS-Slash-Runner')?.enabled !== true) {
    return fixMarkdown(text, true);
  }
  const renderEnabled = Object.hasOwn(extension_settings, 'tavern_helper')
    ? extension_settings.tavern_helper?.render?.enabled
    : extension_settings.TavernHelper?.render?.render_enabled;
  if (renderEnabled === false) return fixMarkdown(text, true);

  // Closed top-level fences in the fixed ST 1.19.0 Showdown dialect. Outside this
  // compatibility slice, keep the original formatting and rendering path.
  const fence = /^ {0,3}(\x60{3,}|~{3,}) *[^\s\x60~]*\r?\n([\s\S]*?)\r?\n {0,3}\1 *(?=\r?$)/gm;
  const parts = [];
  let start = 0;
  for (const match of text.matchAll(fence)) {
    // The fixed Helper checks these literal markers on the resulting <pre> text.
    if (!['html>', '<head>', '<body'].some(tag => match[2].includes(tag))) continue;
    parts.push(fixMarkdown(text.slice(start, match.index), true), match[0]);
    start = match.index + match[0].length;
  }
  if (!start) return fixMarkdown(text, true);
  parts.push(fixMarkdown(text.slice(start), true));
  return parts.join('');
}

export function projectSt119HelperMarkdownSourceCandidate(source) {
  if (source.includes(marker)) drift('ST Helper Markdown source is already projected');
  unique(source, nativeImport);
  const start = unique(source, formatAnchor);
  const display = unique(source, displayFix);
  const end = source.indexOf('\n}', start);
  if (end < 0 || display < start || display >= end) drift('ST display auto-fix moved outside messageFormatting');
  const withHelper = `${source.slice(0, end + 2)}\n\n${worldRuntimeFixHelperDisplayMarkdown.toString()}${source.slice(end + 2)}`;
  return withHelper.replace(nativeImport, nativeImport.replace(' initExtensions,', ' findExtension, initExtensions,'))
    .replace(displayFix, `        mes = ${marker}(mes, isSystem, isReasoning);`);
}

/** The existing factory continues to serve the single /script.js URL behind its own gates. */
export function projectSt119HelperMarkdownEntryCandidate(source) {
  const name = 'projectSt119HelperMarkdownSourceCandidate';
  if (source.includes(name)) drift('ST Helper Markdown entry is already projected');
  unique(source, entryAnchor);
  return `import { ${name} } from './unified-native-helper-markdown.candidate.mjs';\n` + source.replace(entryAnchor,
    `projectSt119NativeRowIdentitySourceCandidate(options.helperMarkdown?.enabled===true ? ${name}(scriptSource) : scriptSource)`);
}
