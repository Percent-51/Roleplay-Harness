import { isDeepStrictEqual } from 'node:util';
import { collectOriginalCardUi, retainedTemplateSources } from '../agent-tavern-runtime/original-card-ui.mjs';
import { withOriginalUiLibraries } from '../agent-tavern-runtime/original-ui-libraries.mjs';
import { privateKey, privateString } from '../client/runtime-shell/custom-ui/protocol.mjs';
import { authorAssetSpans } from '../compatibility/html-author-panels.mjs';
import { readLegacyTemplateExtension } from '../compatibility/legacy-template-namespace.mjs';
import { fixedBookLoader } from '../compatibility/st-compat/bridge/fixed-book-document.mjs';
import { readAuthorPath } from '../compatibility/st-compat/author-state-map.mjs';

const reserved = new Set(['root', 'this', 'user', 'char', 'persona', 'progress', 'workspaceId', 'runtimeId',
  'workId', 'sessionId', 'branchId', 'cardRevision']);

// Only binding syntax in the markup counts. Keep attributes and textarea contents;
// a string in the author's program is not a request to expose state.
function rootReads(html, declared) {
  if (!html.includes('root') || !html.includes('{{') || Object.hasOwn(declared, 'root')) return;
  let start = 0, markup = '';
  for (const span of authorAssetSpans(html)) {
    if (!/^<(?:script\b|style\b|!--)/i.test(html.slice(span.start, span.start + 9))) continue;
    markup += html.slice(start, span.start) + ' ';
    start = span.end;
  }
  markup += html.slice(start);
  const paths = new Set(), shadowed = [false];
  for (const match of markup.matchAll(/\{\{\s*([^{}]*?)\s*\}\}/gu)) {
    if (match[1] === '/each') { shadowed.pop(); continue; }
    if (match[1] === 'else' && shadowed.length > 1) {
      // An empty list renders the alternate branch in its parent scope.
      shadowed[shadowed.length - 1] = shadowed.at(-2);
      continue;
    }
    const each = /^#each\s+([\p{L}\p{N}_.$-]+)(?:\s+as\s+([\p{L}\p{N}_$]+))?$/u.exec(match[1]);
    const path = each ? each[1] : match[1];
    if (!shadowed.at(-1) && !Object.hasOwn(declared, path)) {
      if (path === 'root') return { whole: true };
      const field = /^root\.([\p{L}\p{N}_$-]+)(?:\.[\p{L}\p{N}_$-]+|\[(?:0|[1-9]\d*)\])*$/u.exec(path);
      if (field) paths.add(field[1]);
    }
    if (each) shadowed.push(shadowed.at(-1) || each[2] === 'root');
  }
  if (paths.size) return { paths };
}

function fieldsFor(reads, names, declared) {
  if (!reads) return [];
  return names.filter(key => typeof key === 'string' && key.trim() && !reserved.has(key) &&
    !privateKey(key) && !privateString(key) && Object.hasOwn(declared, key) && (reads.whole || reads.paths.has(key)));
}

// sessionFooter has already checked the single enabled declaration and its mirrors.
// Publish only on the host snapshot, never in the compiled save or model material.
const footerFields = new WeakMap();
export function publishStTemplate(compiled, issueDocument) {
  const template = compiled.sessionTemplate;
  if (!footerFields.has(compiled)) {
    const reads = rootReads(template.html, compiled.initialState);
    const source = compiled.original?.data ?? compiled.original?.character ?? compiled.original;
    const rows = source?.uiTemplates ?? source?.ui_templates ?? readLegacyTemplateExtension(source?.extensions);
    const slot = Array.isArray(rows) ? rows.findIndex(row => row?.id === template.id) : -1;
    const original = slot >= 0 && rows[slot];
    const binding = {};
    if (original && original.enabled !== false && !original.disabled && original.scope === 'character' &&
        original.placement === 'bottom' && original.initialVariableState &&
        !rows.some((row, i) => i !== slot && row?.id === template.id)) {
      const names = Object.keys(original.initialVariableState);
      const keys = fieldsFor(reads, names, compiled.initialState);
      if (keys.length) binding.rootFields = keys;
      const fields = fieldsFor({ whole: true }, names, compiled.initialState);
      if (fields.length) binding.characterBinding = { slot, fields };
      const loader = original.htmlTemplate === template.html && fixedBookLoader(template.html);
      if (loader) {
        binding.boundDocument = { ticket: null };
        binding.canReadDocument = loader.paths.every(path => {
          const parts = path.split('.');
          return fields.includes(parts[0]) && !parts.some(privateKey) &&
            (parts.length === 1 || !Object.hasOwn(compiled.initialState, path)) &&
            readAuthorPath(original.initialVariableState, parts) !== undefined &&
            readAuthorPath(compiled.initialState, parts) !== undefined;
        });
      }
    }
    footerFields.set(compiled, binding);
  }
  const { canReadDocument, ...binding } = footerFields.get(compiled);
  if (!binding.characterBinding && !binding.boundDocument) return template;
  const issued = { ...template, ...structuredClone(binding) };
  if (canReadDocument && issueDocument) issued.boundDocument.ticket = issueDocument();
  return issued;
}

// Use the mapper's precedence. A retained array of definitions is not an
// object of initial values; it cannot prove ownership of the flat snapshot.
function declaredNames(row) {
  const key = ['initialVariableState', 'variableState', 'variables'].find(k => Object.hasOwn(row, k));
  if (!key) return [];
  const initial = row[key];
  if (initial && typeof initial === 'object' && !Array.isArray(initial)) return Object.keys(initial);
}

// The compact AT display declaration has no ownership information. Join the
// retained source to this version's complete public declaration once, not per turn.
export function atTemplateRootFields(pack, templates) {
  const result = new Map();
  if (pack.authorState?.namespaced) {
    for (const template of templates) {
      const owner = pack.authorState.uiTemplates.find(t => t.id === template.id && t.sourcePath === template.sourcePath);
      if (!owner || !['top', 'bottom'].includes(template.placement)) continue;
      const local = pack.stateSchema[owner.id].initial;
      const keys = fieldsFor(rootReads(template.html, local), owner.fields.map(row => row.field), local);
      if (keys.length) result.set(template.id, keys);
    }
    return result;
  }
  if (!pack.stCompatibility || !templates.length) return result;
  const reads = new Map(templates.map(t => [t.id, rootReads(t.html, pack.stateSchema)]));
  if (![...reads.values()].some(Boolean)) return result;
  const retained = retainedTemplateSources(pack);
  if (!retained) return result;
  const sources = new Map(), owners = new Map();
  for (const row of retained) {
    if (typeof row.id !== 'string' || !row.id.trim()) return result;
    if (sources.has(row.id)) {
      if (!isDeepStrictEqual(sources.get(row.id).row, row)) return result;
      continue;
    }
    const names = declaredNames(row);
    if (!names) return result;
    sources.set(row.id, { row, names });
    for (const key of names) owners.set(key, owners.has(key) ? null : row.id);
  }
  // An unaccounted-for or replaced sibling might own the same key in the flat state.
  for (const template of templates) {
    const source = sources.get(template.id);
    if (!source) return result;
    const [declaration] = collectOriginalCardUi({ uiTemplates: [source.row] });
    if (!isDeepStrictEqual(withOriginalUiLibraries(declaration), template)) return result;
  }
  for (const template of templates) {
    const source = sources.get(template.id);
    if (template.id === 'original-opening' || !['top', 'bottom'].includes(template.placement) || source.row.scope !== 'character') continue;
    const names = source.names.filter(key => owners.get(key) === template.id);
    const keys = fieldsFor(reads.get(template.id), names, pack.stateSchema);
    if (keys.length) result.set(template.id, keys);
  }
  return result;
}
