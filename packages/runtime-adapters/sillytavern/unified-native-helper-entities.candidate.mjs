const formatAnchor = 'export function messageFormatting(mes, ch_name, isSystem, isUser, messageId, sanitizerOverrides = {}, isReasoning = false) {';
const importAnchor = "import { cancelDebouncedMetadataSave, doDailyExtensionUpdatesCheck, extension_settings, initExtensions, loadExtensionSettings, runGenerationInterceptors } from './scripts/extensions.js';";
const nativeCodeCleanup = String.raw`        mes = mes.replace(/<code(.*)>[\s\S]*?<\/code>/g, function (match) {
            return match.replace(/&amp;/g, '&');
        });`;
const marker = 'worldRuntimeUnescapeHelperDisplayCodeAmpersands';

function unique(source, anchor) {
  const start = source.indexOf(anchor);
  if (start < 0 || source.lastIndexOf(anchor) !== start) {
    throw Object.assign(new Error('Fixed ST 1.19.0 Helper entity source anchor missing or repeated'), { code: 'ST_UNIFIED_SOURCE_DRIFT' });
  }
  return start;
}

// Emitted into the original ST module. The template stays inert and detached.
function worldRuntimeUnescapeHelperDisplayCodeAmpersands(text, isSystem, isReasoning) {
  const original = value => value.replace(/<code(.*)>[\s\S]*?<\/code>/g, match => match.replace(/&amp;/g, '&'));
  if (isSystem || isReasoning || findExtension('JS-Slash-Runner')?.enabled !== true) return original(text);
  const renderEnabled = Object.hasOwn(extension_settings, 'tavern_helper')
    ? extension_settings.tavern_helper?.render?.enabled
    : extension_settings.TavernHelper?.render?.render_enabled;
  if (renderEnabled === false) return original(text);
  // Showdown fenced HTML has escaped source only. Any raw markup ends this
  // body, so a noncanonical closing tag cannot swallow a later code block.
  const ranges = [...text.matchAll(/(<pre\b(?:[^"'<>]|"[^"]*"|'[^']*')*>\s*<code\b(?:[^"'<>]|"[^"]*"|'[^']*')*>)([^<]*)(<\/code[\t\n\f\r ]*>\s*<\/pre[\t\n\f\r ]*>)/g)];
  if (!ranges.length) return original(text);
  const template = document.createElement('template');
  template.innerHTML = text;
  // Use the same full HTML parse as recognition, including entity decoding and
  // ignored tags, rather than a separate string-decoding approximation.
  const parsedText = template.content.textContent;
  let prefix = 'WORLD_RUNTIME_HELPER_TEXT_PROBE_';
  while (text.includes(prefix) || parsedText.includes(prefix)) prefix += 'X';
  // Parse the WHOLE message with plain-text probes so an apparent pre/code in
  // an attribute, comment or textarea retains its real outer parsing context.
  let probe = text;
  for (let i = ranges.length - 1; i >= 0; i--) {
    const offset = ranges[i].index + ranges[i][1].length;
    probe = probe.slice(0, offset) + prefix + i + '_' + probe.slice(offset);
  }
  template.innerHTML = probe;
  const accepted = new Set();
  for (const code of template.content.querySelectorAll('pre > code')) {
    if (code.parentElement.children.length !== 1 || [...code.childNodes].some(node => node.nodeType !== 3)) continue;
    for (let i = 0; i < ranges.length; i++) {
      const token = prefix + i + '_';
      if (!code.textContent.startsWith(token)) continue;
      const content = code.textContent.slice(token.length);
      if (['html>', '<head>', '<body'].some(tag => content.includes(tag))) accepted.add(i);
    }
  }
  if (!accepted.size) return original(text);
  // Mask only accepted body ampersands, then run the ORIGINAL cleanup once on
  // the complete message. Outer and adjacent code retain their match ranges.
  const amp = prefix + 'AMP_';
  let masked = text;
  for (let i = ranges.length - 1; i >= 0; i--) {
    if (!accepted.has(i)) continue;
    const match = ranges[i], offset = match.index + match[1].length;
    masked = masked.slice(0, offset) + match[2].replaceAll('&amp;', amp) + masked.slice(offset + match[2].length);
  }
  return original(masked).replaceAll(amp, '&amp;');
}

/** Private display-only projection, composed after the existing Markdown fix. */
export function projectSt119HelperEntitySourceCandidate(source) {
  if (typeof source !== 'string' || source.includes(marker)) {
    throw Object.assign(new Error('Fixed original ST entity source is required exactly once'), { code: 'ST_UNIFIED_SOURCE_DRIFT' });
  }
  const start = unique(source, formatAnchor), cleanup = unique(source, nativeCodeCleanup);
  const end = source.indexOf('\n}', start);
  if (end < 0 || cleanup < start || cleanup >= end) {
    throw Object.assign(new Error('ST code entity cleanup moved outside messageFormatting'), { code: 'ST_UNIFIED_SOURCE_DRIFT' });
  }
  let projected = source;
  if (!source.includes(' findExtension, initExtensions,')) {
    unique(source, importAnchor);
    projected = projected.replace(importAnchor, importAnchor.replace(' initExtensions,', ' findExtension, initExtensions,'));
  }
  projected = projected.replace(nativeCodeCleanup, `        mes = ${marker}(mes, isSystem, isReasoning);`);
  const newStart = projected.indexOf(formatAnchor), newEnd = projected.indexOf('\n}', newStart);
  return projected.slice(0, newEnd + 2) + '\n\n' + worldRuntimeUnescapeHelperDisplayCodeAmpersands.toString() + projected.slice(newEnd + 2);
}

/** Compose inside the existing authorized /script.js supply, not a new route. */
export function projectSt119HelperEntityEntryCandidate(source) {
  const call = 'projectSt119NativeRowIdentitySourceCandidate(scriptSource)';
  const markdownCall = 'projectSt119NativeRowIdentitySourceCandidate(options.helperMarkdown?.enabled===true ? projectSt119HelperMarkdownSourceCandidate(scriptSource) : scriptSource)';
  if (typeof source !== 'string' || source.includes('projectSt119HelperEntitySourceCandidate')) {
    throw Object.assign(new Error('Helper entity entry must be projected exactly once'), { code: 'ST_UNIFIED_SOURCE_DRIFT' });
  }
  const anchor = source.includes(markdownCall) ? markdownCall : call;
  unique(source, anchor);
  const input = anchor.slice('projectSt119NativeRowIdentitySourceCandidate('.length, -1);
  return "import { projectSt119HelperEntitySourceCandidate } from './unified-native-helper-entities.candidate.mjs';\n" + source.replace(anchor,
    `projectSt119NativeRowIdentitySourceCandidate(options.helperEntities?.enabled===true ? projectSt119HelperEntitySourceCandidate(${input}) : (${input}))`);
}
