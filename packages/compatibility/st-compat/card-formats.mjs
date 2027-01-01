import YAML from './vendor/yaml.mjs';
import showdown from './vendor/showdown.mjs';
import { mergeStVariables, parseStVariableUpdate } from '../st-shell-semantics.mjs';

/** Data syntax only: no executable YAML schema or card-code evaluation. */
export function parseCardInitVariables(content) {
  return readVariableData(content, false);
}

function readVariableData(content, opening) {
  const doc = YAML.parseDocument(content, { schema: 'core' });
  const problem = doc.errors[0] ?? doc.warnings[0];
  if (!problem) return doc.toJS();
  // The native reader consumes the composed mapping even when its first key
  // starts too far left. Only accept errors at actual root-pair boundaries.
  const root = doc.contents;
  if (!opening || doc.warnings.length || !YAML.isMap(root) || root.flow ||
      doc.errors.length !== root.items.length - 1 || !doc.errors.every((error, i) =>
        error.code === 'BAD_INDENT' && error.pos[0] === root.items[i].value?.range?.[2])) throw problem;
  // Distinct YAML keys must not collapse into one property in a JS object.
  YAML.visit(doc, {
    Pair(_, pair) { if (typeof pair.key?.value !== 'string') throw problem; },
    Alias() { throw problem; },
  });
  const margin = ({ key }) => {
    const start = key.range[0];
    return content.slice(content.lastIndexOf('\n', start - 1) + 1, start);
  };
  const [first, second] = root.items, left = margin(first), indent = margin(second);
  if (!/^ *$/.test(left) || !/^ *$/.test(indent) || left.length >= indent.length) throw problem;
  // Reparse only as a proof. Never substitute repaired YAML for authored data.
  const start = first.key.range[0];
  const aligned = content.slice(0, start) + indent.slice(left.length) + content.slice(start);
  // Native merge keys or a version directive must not change the mapping.
  const proof = YAML.parseDocument(aligned, { merge: true });
  if (proof.errors.length || proof.warnings.length) throw problem;
  const data = doc.toJS();
  if (JSON.stringify(data) !== JSON.stringify(proof.toJS())) throw problem;
  return data;
}

/** MagVarUpdate variable_init.ts:155–177 (MIT); each greeting owns its blocks. */
export function parseOpeningInitVariables(content, sourcePath, baseState, { describedInit } = {}) {
  let state;
  const sources = [], errors = [];
  const blocks = String(content ?? '').matchAll(/<(initvar)>(?:\s*```[^\r\n]*\r?\n)?([\s\S]*?)(?:```\s*)?<\/\1>/gim);
  for (const [index, match] of [...blocks].entries()) {
    const source = `${sourcePath}.initvar[${index}]`;
    try {
      state = mergeStVariables(state ?? {}, readVariableData(match[2], true));
      sources.push(source);
    } catch (error) {
      errors.push({ kind: 'initvar-parse', reason: '开场初始化块解析失败，已按原语义跳过', sourcePath: source,
        error: { code: error.code ?? error.name, message: error.message } });
    }
  }
  // AT has the chosen book's baseline. ST sessions have their own update pass.
  if (baseState !== undefined) {
    const writeRoots = new Set();
    try {
      const update = parseStVariableUpdate(content, state ?? baseState, undefined, {
        core: true, writeRoots, describedInit: state === undefined ? describedInit : undefined,
      });
      if (writeRoots.size) return { state: update.state, sources: [...sources, `${sourcePath}.update`], errors,
        commandRoots: [...writeRoots].filter(key => Object.hasOwn(update.state, key)) };
    } catch (error) {
      if (!error.code?.startsWith('ST_')) throw error;
      errors.push({ kind: 'opening-update', reason: '开场变量指令未应用', sourcePath, error: { code: error.code, message: error.message } });
    }
  }
  return { state, sources, errors };
}

const markdown = new showdown.Converter({ noHeaderId: true, literalMidWordUnderscores: true });
// Showdown 2.1 counts sibling placeholders against its nesting limit. Each HTML
// span can only contain earlier spans. Literal ¨ is still escaped at this stage.
markdown.listen('unhashHTMLSpans.before', (_event, text, _converter, _options, { gHtmlSpans }) => {
  for (let i = 0; i < gHtmlSpans.length; i++) {
    if (!gHtmlSpans[i].includes('¨C')) continue;
    gHtmlSpans[i] = gHtmlSpans[i].replace(/¨C(\d+)C/g, (token, index) => Number(index) < i ? gHtmlSpans[index] : token);
  }
  return text;
});
function stripDanglingBareFences(text) {
  if (!text.includes('```')) return text;
  const lines = text.split(/\r?\n/);
  let openIndex = -1, openIsBare = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (openIndex < 0) {
      const m = /^[ \t]*```([a-zA-Z0-9_-]*)[ \t]*$/.exec(line);
      if (m) {
        openIndex = i;
        openIsBare = m[1] === '' || m[1].toLowerCase() === 'html';
      }
    } else if (/^[ \t]*```[ \t]*$/.test(line)) {
      openIndex = -1;
      openIsBare = false;
    }
  }
  if (openIndex >= 0 && openIsBare) {
    lines.splice(openIndex, 1);
    return lines.join('\n');
  }
  return text;
}
/** Author HTML is preserved by the converter; prompt and stored messages remain raw. */
export function renderCardMarkdown(content) {
  const source = String(content ?? '');
  if (/^\s*(?:<!doctype\s+html\b|<html\b)/i.test(source)) return source;
  const unwrapped = stripDanglingBareFences(
    source.replace(/(^|\r?\n)```(?:html)?[ \t]*\r?\n([\s\S]*?)\r?\n```[ \t]*(?=\r?\n|$)/gi, (whole, lead, body) =>
      /<(?:!doctype\s+html|html|head|body)\b/i.test(body)
        || (/<style\b/i.test(body) && /<(?:div|section|main|article|table|details|form|aside|header|footer)\b/i.test(body))
        ? `${lead}${body}` : whole),
  );
  if (/^\s*(?:<!doctype\s+html\b|<html\b|<body\b)/i.test(unwrapped)) return unwrapped;
  return markdown.makeHtml(unwrapped);
}
