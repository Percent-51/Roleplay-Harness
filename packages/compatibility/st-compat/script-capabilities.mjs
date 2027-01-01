import { createHash } from 'node:crypto';
import { parse, tokenizer } from './vendor/acorn.mjs';
import { compileHelperApp } from './stage-app-compiler.mjs';

// Content identity is part of the grant, never the card's self-reported version.
const digest = value => createHash('sha256').update(value).digest('hex');
const writes = new Set(['replaceVariables', 'updateVariablesWith', 'insertOrAssignVariables', 'replaceMvuData']);
const events = new Set(['eventOn', 'eventOnce', 'eventMakeFirst', 'eventMakeLast']);

function inspect(source) {
  const uses = new Set(), embedded = new Set();
  let program;
  try { program = parse(source, { ecmaVersion: 'latest', sourceType: 'module' }); }
  catch { return { dependencies: [], embeddedHints: [], parseError: true }; }
  const stack = [program];
  while (stack.length) {
    const node = stack.pop();
    if (node.type === 'ImportExpression') {
      uses.add('dynamic-import');
      if (/^https?:\/\//i.test(node.source.value)) uses.add('remote-import');
    }
    if (node.type === 'ImportDeclaration') uses.add(/^https?:\/\//i.test(node.source.value) ? 'remote-import' : 'module-import');
    if (node.type === 'CallExpression' || node.type === 'NewExpression') {
      const callee = node.callee;
      const name = callee.type === 'Identifier' ? callee.name : callee.computed ? callee.property?.value : callee.property?.name;
      if (['fetch', 'XMLHttpRequest', 'WebSocket'].includes(name)) uses.add('network');
      if (events.has(name)) uses.add('event');
      if (writes.has(name)) uses.add('variables.write');
      if (name === 'generateRaw' || name === 'generate') uses.add('model');
    }
    // Bundled code in a string is evidence of a dependency, not a registered
    // handler. Never evaluate it or treat incidental dialogue as a call.
    const text = node.type === 'Literal' ? node.value : node.type === 'TemplateElement' ? node.value.raw : null;
    if (typeof text === 'string' && /(?:\beventOn\s*\(|\(\s*['"]eventOn['"]\s*\))/.test(text) && /\b(?:MESSAGE_RECEIVED|GENERATION_ENDED)\b/.test(text)) {
      embedded.add('event');
      if (/\b(?:updateVariablesWith|replaceVariables|replaceMvuData)(?:\s*\(|['"]\s*\))/.test(text)) embedded.add('variables.write');
      if (/\bgenerate(?:Raw)?(?:\s*\(|['"]\s*\))/.test(text)) embedded.add('model');
      if (/\bimport\s*\(/.test(text)) embedded.add('dynamic-import');
    }
    for (const child of Object.values(node)) if (child && typeof child === 'object') stack.push(child);
  }
  return { program, dependencies: [...uses], embeddedHints: [...embedded] };
}

export function compileScriptCapabilities(scripts, plan, opening = '') {
  const reports = [], stageApps = [];
  for (const [index, wrapper] of scripts.entries()) {
    const row = wrapper.value ?? wrapper, source = row.content;
    const enabled = [wrapper, row].every(item => item.enabled !== false && item.disabled !== true);
    if (enabled && plan.scripts.some(script => script.id === row.id && script.source === source)) continue;
    const { program, ...evidence } = inspect(source), required = new Set([...evidence.dependencies, ...evidence.embeddedHints]);
    const app = program && compileHelperApp(program, index, source, enabled, opening);
    if (app) stageApps.push(app);
    const blockers = [];
    if (!enabled) blockers.push('disabled');
    if (evidence.parseError) blockers.push('unparsed');
    if (required.has('network') || required.has('remote-import')) blockers.push('remote-loader');
    if (required.has('dynamic-import') || required.has('module-import')) blockers.push('module-unsupported');
    if (required.has('event')) blockers.push('event-unsupported');
    if (required.has('variables.write')) blockers.push('script.update:unauthorized');
    if (required.has('model')) blockers.push('script.generate:unauthorized');
    if (!app && (!blockers.length || blockers.length === 1 && !enabled)) blockers.push('no-local-entry');
    reports.push({ source: 'card', scriptId: row.id ?? null, version: 1, digest: app?.digest ?? digest(source),
      ...(app && { kind: 'stage-app', appId: app.appId }),
      bytes: Buffer.byteLength(source), enabled, ...evidence, blockers });
  }
  return { reports, stageApps };
}

export function diagnoseScripts(scripts, plan) {
  return compileScriptCapabilities(scripts, plan).reports;
}

// A hint for the permission UI, not a grant. Only inspect JS in active EJS
// blocks; strings, comments, escaped delimiters and prose are not calls.
export function rollPoolEntries(entries) {
  const ids = [];
  for (const [index, row] of entries.entries()) {
    if (row?.enabled === false || row?.disabled || row?.disable || typeof row?.content !== 'string' || !row.content.includes('rollPool')) continue;
    for (const match of row.content.matchAll(/<%(?![%#])[-_=]?([\s\S]*?)[_-]?%>/g)) {
      let state = 0;
      try {
        for (const { type, value } of tokenizer(match[1], { ecmaVersion: 'latest' })) {
          if (type.label === 'name' && value === 'MvuHelper') state = 1;
          else if (state === 1 && ['.', '?.'].includes(type.label)) state = 2;
          else if (state === 2 && type.label === 'name' && value === 'rollPool') state = 3;
          else if (state === 3 && type.label === '(') { state = 4; break; }
          else state = 0;
        }
      } catch { continue; } // Actual compilation reports invalid EJS with its entry ID.
      if (state === 4) { ids.push(row.uid ?? row.id ?? index); break; }
    }
  }
  return ids;
}

// A dedicated host callback is mandatory: legacy assertAccess implementations
// may permit unknown capabilities. Neither a script nor a save can opt in.
export async function prepareRollPool(authorize, assertAccess, binding, generation, requestId) {
  const grant = Object.freeze({ ...binding, capability: 'script.rollPool', version: 1, scriptId: 'ejs.prompt' });
  const allowed = async () => await authorize(grant) === true && await assertAccess(grant) === true;
  if (!await allowed()) return;
  const { workspaceId, runtimeId, workId, sessionId, branchId } = grant.scope;
  const generationId = digest(JSON.stringify([workspaceId, runtimeId, workId, sessionId, branchId,
    grant.version, grant.digest, grant.definitionRevision, grant.worldbookRevision, grant.expectedRevision, generation]));
  const receipts = [];
  return {
    receipts, allowed,
    draw(count, pool, entryId, renderIndex) {
      if (receipts.length >= 64) throw 'ST_ROLL_POOL_LIMIT: 每次组包最多 64 次抽取';
      const ordinal = receipts.length;
      const key = JSON.stringify([generationId, entryId, renderIndex, ordinal, pool, count]);
      const dice = [];
      // Rejection sampling avoids modulo bias. No process RNG or mutable cursor:
      // a failed CAS and a retry after reopening reproduce the very same draw.
      for (let block = 0; dice.length < count; block++) {
        for (const byte of createHash('sha256').update(key).update(':' + block).digest()) {
          if (byte < 240) dice.push(1 + byte % 20);
          if (dice.length === count) break;
        }
      }
      receipts.push({ version: 1, generationId, entryId, renderIndex, ordinal, pool, dice,
        ...(requestId && { requestId }) });
      return dice;
    },
  };
}

const promptDigests = new WeakMap();
export function promptDigest(definition, book) {
  const original = book === definition.book;
  if (original && promptDigests.has(definition)) return promptDigests.get(definition);
  const value = digest(JSON.stringify([definition.card.data, definition.rules, book]));
  if (original) promptDigests.set(definition, value);
  return value;
}
