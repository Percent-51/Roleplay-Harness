import { reviewedHelperSites } from './unified-helper-event-stop.candidate.mjs';
import { createHelperCharacterConfirmationRegistry, HELPER_CHARACTER_DIALOG_READER, HELPER_CHARACTER_DIALOG_CHANGE } from './helper-character-confirmation-registry.candidate.mjs';

const marker = 'world-runtime-helper-character-confirmation-v1';
const drift = message => Object.assign(new Error(message), { code: 'ST_HELPER_CONFIRMATION_SOURCE_DRIFT' });
function one(source, before, after) {
  if (source.split(before).length !== 2) throw drift('Fixed confirmation consumer anchor missing or repeated');
  return source.replace(before, after);
}

export function projectHelperCharacterConfirmationSource(source, { version, parse, approvedWorkIds } = {}) {
  if (version !== '4.12.1' || typeof source !== 'string' || source.includes(marker) || typeof parse !== 'function'
    || !Array.isArray(approvedWorkIds) || !approvedWorkIds.length || approvedWorkIds.some(id => typeof id !== 'string' || !id.trim() || id !== id.trim())
    || new Set(approvedWorkIds).size !== approvedWorkIds.length) throw drift('Fixed Helper source and explicit approved avatar IDs required');
  const ast = parse(source, { sourceType: 'module', ecmaVersion: 'latest' });
  const p7 = ast.body.filter(n => n.type === 'FunctionDeclaration' && n.id.name === 'P7');
  if (p7.length !== 1) throw drift('Fixed original enablement function moved');
  const calls = [];
  const visit = node => {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'CallExpression' && node.callee?.type === 'Identifier' && node.callee.name === 'lm') calls.push(node);
    for (const [key, value] of Object.entries(node)) if (!['start', 'end', 'loc'].includes(key)) {
      if (Array.isArray(value)) value.forEach(visit); else if (value && typeof value === 'object') visit(value);
    }
  };
  visit(p7[0]); calls.sort((a, b) => a.start - b.start);
  if (calls.length !== 2 || calls[1].arguments.length !== 1 || calls[1].arguments[0].type !== 'ObjectExpression') {
    throw drift('Original character modal call changed');
  }
  const call = calls[1], options = source.slice(call.arguments[0].start, call.arguments[0].end);
  // Both the dialog and the initialization site come from the supplied execution copy.
  const [, initialize] = reviewedHelperSites(source, [[options, options.length], ['function Eq(', 42]],
    '61b80b45228528dcb9c10cd01c4e5c8a51ff62435cd433b170d737505595ae787979ccd8ade7e7765ca1da23477c162c',
    drift('Fixed original character component/actions/slots or initializer changed'));
  let after = source.slice(0, call.start) + 'worldRuntimeHelperCharacterConfirmations.open(lm,e,' + options + ')' + source.slice(call.end);
  after = one(after, initialize, initialize + ';worldRuntimeHelperCharacterConfirmations=(' + createHelperCharacterConfirmationRegistry.toString() + ')({window,document,getContext:ht,readRuntimeBinding:getStHelperMessageBinding,subscribeRuntimeBinding:subscribeStHelperMessageBinding,approvedWorkIds:' + JSON.stringify(approvedWorkIds) + '})');
  const bindingImport = 'import {getStHelperMessageBinding,subscribeStHelperMessageBinding} from "/__managed/unified-execution/unified-browser-runtime.mjs";\n';
  const alreadyImports = ast.body.some(n => n.type === 'ImportDeclaration' && n.specifiers.some(s => s.local.name === 'getStHelperMessageBinding'));
  after = (alreadyImports ? '' : bindingImport) + 'var worldRuntimeHelperCharacterConfirmations;\n' + after + '\n/* ' + marker + ' */\n';
  parse(after, { sourceType: 'module', ecmaVersion: 'latest' });
  return after;
}

export function projectStHelperCharacterDialogConsumer(source) {
  if (typeof source !== 'string' || source.includes(marker)) throw drift('Original dialog consumer missing or already projected');
  let after = one(source,
    "    const next = Array.from(document.querySelectorAll('dialog.popup[open]')).at(-1) ?? null;",
    "    const next = Array.from(document.querySelectorAll('dialog.popup[open]')).at(-1) ?? window[Symbol.for(" + JSON.stringify(HELPER_CHARACTER_DIALOG_READER) + ")]?.pickDialog() ?? null;");
  after = one(after, '  observer?.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true });\n  return () => { observer?.disconnect(); window.removeEventListener(\'message\', onMessage); };',
    '  observer?.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true });\n  window.addEventListener(' + JSON.stringify(HELPER_CHARACTER_DIALOG_CHANGE) + ', publish);\n  return () => { observer?.disconnect(); window.removeEventListener(\'message\', onMessage); window.removeEventListener(' + JSON.stringify(HELPER_CHARACTER_DIALOG_CHANGE) + ', publish); };');
  return after + '\n/* ' + marker + ' */\n';
}
