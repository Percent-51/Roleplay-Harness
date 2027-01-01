import { isDeepStrictEqual as equal } from 'node:util';
import { projectHostMacroValues } from '../compatibility/st-compat/display-host-macros.mjs';
import { mvuSubmitTool } from '../compatibility/st-shell-semantics.mjs';
import { findUpdateMarkupBlocks, scanUpdateMarkup } from '../compatibility/st-compat/mvu-update-markup.mjs';
import { stripVariableAnalysis } from '../compatibility/st-compat/mvu-commands.mjs';
import { protectedSpans } from '../compatibility/workshop-semantics.mjs';
import { failure, jsonData, object } from './protocol.mjs';

// The ST scanner owns tag pairing and masking. Display content outside the pair
// has no bearing on settlement, but a second or unfinished update is ambiguous.
function patchBody(text, declaration = false) {
  const { tokens } = scanUpdateMarkup(text);
  if (tokens.length !== 4) return;
  const [update] = findUpdateMarkupBlocks(text, 'update');
  const [patch] = findUpdateMarkupBlocks(text, 'patch');
  if (!update?.closed || !patch?.closed || patch.discarded ||
      patch.start < update.contentStart || patch.end > update.contentEnd ||
      stripVariableAnalysis(text.slice(update.contentStart, patch.start)).trim() ||
      text.slice(patch.end, update.contentEnd).trim()) return;
  if (!declaration && protectedSpans(text, { protectExamples: true, lineFences: true })
    .some(span => span.start < update.start && span.end > update.start)) return;
  return text.slice(patch.contentStart, patch.contentEnd);
}

function readArray(raw) {
  if (!raw) return;
  try {
    const rows = JSON.parse(raw);
    jsonData(rows);
    // JSON.parse collapses duplicate keys. Count separators outside strings.
    const members = json => json.replace(/"(?:[^"\\]|\\.)*"/gu, '').split(':').length;
    if (Array.isArray(rows) && members(raw) === members(JSON.stringify(rows))) return rows;
  } catch (error) {
    if (!(error instanceof SyntaxError || error instanceof RangeError || error.code === 'INPUT_INVALID')) throw error;
  }
}

// Use the same operation variants as applyMvuOperations, without invoking the
// executor. A declaration is a list of examples, not an executable transaction.
const operationSchema = mvuSubmitTool().function.parameters.properties.operations;
function validRow(row) {
  if (!object(row)) return false;
  const variant = operationSchema.items.oneOf.find(v => v.properties.op.enum.includes(row.op));
  return variant && Object.keys(row).length === variant.required.length &&
    variant.required.every(key => Object.hasOwn(row, key)) && typeof row.path === 'string' && row.path.trim() &&
    (row.op !== 'move' || typeof row.from === 'string' && row.from.trim());
}

const inserts = op => op === 'add' || op === 'insert';
const declaresInsertion = scope => scope.declared.has('insert') || scope.declared.has('add');

function isResidentDeclaration(pack, rule) {
  return rule.source === 'worldbook' && rule.constant && rule.matchedBy?.includes('explicit-update-protocol') &&
    typeof rule.text === 'string' && pack.stCompatibility.worldbook?.entries?.some(row =>
      row.id === rule.entryId && row.constant && row.enabled !== false && !row.disabled && !row.disable && row.content === rule.text);
}

function declarationExamples(text, allowNotes = false) {
  let body = patchBody(text, true);
  if (!body) return;
  // Only standalone lines in the author's guide. Never repair a live patch.
  if (allowNotes) body = body.split(/\r\n?|\n/u)
    .filter(line => !/^[ \t]*\/\/[^\u2028\u2029]*$/u.test(line)).join('\n');
  // Only declaration examples admit unquoted template values and a trailing
  // ellipsis. Never interpolate a placeholder or alter quoted JSON strings.
  const example = body.replace(/"(?:[^"\\]|\\.)*"|\$\{[^{}]*\}|,\s*\.\.\.(?=\s*\]\s*$)/gu,
    token => token.startsWith('"') ? token : token.startsWith(',') ? '' : 'null');
  return readArray(example);
}

function declaredOperations(pack) {
  const operations = new Set();
  for (const rule of pack.authorStateRules ?? []) {
    if (!isResidentDeclaration(pack, rule)) continue;
    for (const row of declarationExamples(rule.text) ?? []) if (validRow(row)) operations.add(row.op);
  }
  return operations;
}

function readPaths(text) {
  return operationPaths(readArray(patchBody(text)));
}

function operationPaths(rows) {
  if (!rows?.every(validRow) || rows.length > operationSchema.maxItems) return [];
  const paths = [];
  for (const row of rows) {
    for (const path of row.op === 'move' ? [row.from, row.path] : [row.path]) {
      if (!path.startsWith('/') || /~(?![01])/u.test(path)) return [];
      const keys = path.slice(1).split('/').map(k => k.replaceAll('~1', '/').replaceAll('~0', '~'));
      if (keys.some(k => !k.trim() || ['__proto__', 'prototype', 'constructor'].includes(k))) return [];
      paths.push({ op: row.op, keys, record: object(row.value), value: row.value });
    }
  }
  return paths;
}

export function correctionScope(pack, turn, correction) {
  const error = correction?.originalFailure;
  if (!pack.stCompatibility || pack.authorState?.enabled) return;
  const syntaxOnly = error?.code === 'SyntaxError' && error.reason === 'invalid-json' &&
    correction.originalProposal === undefined;
  if (!syntaxOnly && !(error?.code === 'STATE_DELTA_INVALID' &&
      ['operation-shape', 'incomplete-member-object'].includes(error.reason))) return;
  const evidence = writtenOperations(pack, turn);
  if (evidence) return { error, ...evidence, syntaxOnly, original: correction.originalProposal?.stateDelta };
}

export function writtenOperations(pack, turn) {
  if (!pack.stCompatibility || pack.authorState?.enabled) return;
  const declared = declaredOperations(pack);
  if (!declared.size) return;
  const paths = turn && !turn.truncated && typeof turn.text === 'string' ? readPaths(turn.text) : [];
  return { declared, paths };
}

// The first usable proposal needs a one-to-one witness for every new record.
export function matchesWrittenAdditions(scope, root, records) {
  if (!scope || !declaresInsertion(scope)) return false;
  const pending = new Set(Object.keys(records));
  for (const { op, keys, value } of scope.paths) {
    if (keys[0] !== root) continue;
    if (!inserts(op) || keys.length !== 2 || !pending.delete(keys[1]) || !equal(value, records[keys[1]])) return false;
  }
  return pending.size === 0;
}

// Traverse only existing object parents. Neither an array nor a missing ancestor
// implies permission to construct a new collection.
function parentAt(value, path) {
  for (const key of path.slice(0, -1)) {
    if (!object(value) || !Object.hasOwn(value, key)) return;
    value = value[key];
  }
  return object(value) ? value : undefined;
}

function setSparseLeaf(sparse, path, value) {
  let branch = sparse;
  for (const key of path.slice(0, -1)) {
    if (!Object.hasOwn(branch, key)) branch[key] = {};
    branch = branch[key];
  }
  branch[path.at(-1)] = value;
}

// Reconstruct the exact proposed shape from witnessed paths. Comparing it to
// the whole root rejects extra siblings, empty containers and mixed operations.
export function confirmedLeafReplacements(scope, root, before, proposal) {
  if (scope.syntaxOnly) return confirmLeaves(scope, root, before, proposal, false);
}

const safeNumber = n => Number.isFinite(n) && (!Number.isInteger(n) || Number.isSafeInteger(n));

export function confirmedNumericAdds(scope, root, before, proposal) {
  return confirmLeaves(scope, root, before, proposal, true);
}

function confirmLeaves(scope, root, before, proposal, increments) {
  if (!scope?.declared.has('replace')) return;
  const paths = scope.paths.filter(row => row.keys[0] === root);
  if (!paths.length) return;
  const sparse = {}, full = structuredClone(before), changes = [], seen = new Set();
  for (const { op, keys, value } of paths) {
    const path = keys.slice(1), key = path.at(-1);
    if (op !== 'replace' || path.length < (increments ? 1 : 2) || path.some(k => ['set', 'add', 'append', 'merge'].includes(k))) return;
    const id = JSON.stringify(path);
    if (seen.has(id)) return;
    seen.add(id);
    const old = parentAt(before, path), incoming = parentAt(proposal, path);
    if (!old || !Object.hasOwn(old, key) || typeof old[key] !== typeof value ||
        !(typeof value === 'string' || typeof value === 'boolean' || Number.isFinite(value))) return;
    if (!incoming || !Object.hasOwn(incoming, key)) {
      if (increments && equal(old[key], value)) continue;
      return;
    }
    const submitted = incoming[key];
    let next = submitted;
    if (increments) {
      if (!safeNumber(old[key]) || !object(submitted) || Object.keys(submitted).length !== 1 ||
          !Object.hasOwn(submitted, 'add') || !safeNumber(submitted.add)) return;
      next = old[key] + submitted.add;
      if (!safeNumber(next) || (submitted.add !== 0 && next === old[key])) return;
      changes.push({ keys, before: old[key], add: submitted.add, after: next });
    }
    if (!equal(next, value)) return;
    setSparseLeaf(sparse, path, submitted);
    parentAt(full, path)[key] = next;
  }
  if (equal(sparse, proposal)) return increments ? { full, changes } : { full, paths: paths.map(row => row.keys) };
}

function overlaps(a, b) {
  return a.slice(0, b.length).every((key, i) => key === b[i]);
}

// Some guides describe each opening tag on its own line, then give complete
// array examples. This is evidence for existing records only, never for writes
// by a new executor or for insert/delete permissions in declaredOperations.
function describesRecordReplacement(text) {
  const examples = declarationExamples(text);
  if (examples) return examples.some(row => validRow(row) && row.op === 'replace');
  const tags = [];
  let replace = false;
  for (const line of text.split(/\r?\n/u)) {
    if (line.includes('<')) {
      const { tokens } = scanUpdateMarkup(line);
      if (tokens.length > 1 || tokens[0]?.closing) return false;
      if (tokens.length) tags.push(tokens[0].name);
    }
    const start = line.indexOf('[');
    if (start < 0 || !line.trimEnd().endsWith(']') || !/(?:^|[:：])\s*$/u.test(line.slice(0, start))) continue;
    if (operationPaths(readArray(line.slice(start))).some(row => row.op === 'replace')) replace = true;
  }
  return replace && equal(tags, ['update', 'patch']);
}

// Only the routed material counts. The author declaration or the current
// turn may have been filtered or shortened after the request was assembled.
function* deliveredDeclarations({ pack, turn, submitted, previousState, paths, entryId, identity, requireFull }) {
  if (!pack.stCompatibility || pack.authorState?.enabled || !turn || turn.truncated || typeof turn.text !== 'string' ||
      (turn.cardVersion ?? pack.version) !== pack.version || (turn.bookReferences?.version ?? pack.version) !== pack.version ||
      typeof submitted !== 'string') return;
  let material;
  try { material = JSON.parse(submitted); } catch { return; }
  const delivered = material?.deliveredTurn, supplied = material?.originalVariableRules;
  if (requireFull && material?.originalVariableRulesBudget?.truncated) return;
  if (delivered?.text !== turn.text || delivered.truncated || delivered.input !== turn.input || !Array.isArray(supplied)) return;
  if (paths.some(([root]) => !equal(material.authoritativeState?.[root], previousState[root]))) return;
  for (const rule of pack.authorStateRules ?? []) {
    if (entryId !== undefined && rule.entryId !== entryId) continue;
    if (!isResidentDeclaration(pack, rule) || rule.truncated ||
        pack.stCompatibility.worldbook.entries.filter(row => row.id === rule.entryId).length !== 1) continue;
    const matching = supplied.filter(row => row?.source === rule.source && row.entryId === rule.entryId);
    if (matching.length !== 1 || matching[0].truncated) continue;
    const [delivered] = matching;
    if (identity) {
      if (!equal(delivered, projectHostMacroValues(rule, identity)) ||
          pack.authorStateRules.filter(row => row.source === rule.source && row.entryId === rule.entryId).length !== 1) continue;
    } else if (delivered.title !== rule.title || delivered.text !== rule.text) continue;
    yield { rule, delivered };
  }
}

export function recordSource(input) {
  for (const { rule } of deliveredDeclarations(input)) if (describesRecordReplacement(rule.text)) return rule.entryId;
}

function declaresTurn(text, required) {
  const examples = declarationExamples(text, true);
  return examples && [...required].every(op => examples.some(row => validRow(row) && row.op === op));
}

function witnessedSource({ pack, userName, ...query }, required) {
  const identity = { user: userName || '你', char: pack.characters[0].name };
  for (const { rule, delivered } of deliveredDeclarations({ ...query, pack, identity })) {
    if (declaresTurn(rule.text, required) && declaresTurn(delivered.text, required)) return rule.entryId;
  }
}

// The first proposal already chose this member. Locate disagreements for the
// existing correction, without supplying a replacement or changing validation.
export function memberDeltaReview({ pack, turn, submitted, correctionInput, userName, previousState, first, missing, memberFields }) {
  if (!pack.stCompatibility || pack.authorState?.enabled || !memberFields.size || typeof turn?.text !== 'string' ||
      turn.truncated || !previousState || !object(first)) return;
  const operations = readPaths(turn.text);
  if (!operations.some(row => row.op === 'delta')) return;
  const items = [];
  for (const { op, keys, value } of operations) {
    if (keys.length < 2 || keys.some(key => ['set', 'add', 'append', 'merge'].includes(key))) return;
    const parent = parentAt(previousState, keys), key = keys.at(-1);
    if (!parent || !Object.hasOwn(parent, key)) return;
    const before = parent[key];
    if (op === 'replace') {
      if (typeof value !== typeof before || !(typeof value === 'string' || typeof value === 'boolean' ||
          safeNumber(value) && safeNumber(before))) return;
      continue;
    }
    if (op !== 'delta' || !Number.isSafeInteger(value) || !value || !Number.isSafeInteger(before) ||
        !Number.isSafeInteger(before + value)) return;
    const [root, member] = keys;
    if (keys.length < 3 || memberFields.get(root)?.properties[member]?.type !== 'object' ||
        !missing.some(({ path }) => path[1] === root && path[2] === member)) continue;
    const proposal = parentAt(first, keys);
    if (!proposal) continue;
    const present = Object.hasOwn(proposal, key);
    if (present && (!Number.isSafeInteger(proposal[key]) || before + value === proposal[key])) continue;
    items.push({ path: keys, before, issue: present ? 'conflict' : 'omitted' });
  }
  // The checked leaves are existing scalars, so only equal paths can overlap.
  if (!items.length || new Set(operations.map(row => JSON.stringify(row.keys))).size !== operations.length) return;
  const required = new Set(operations.map(row => row.op));
  const roots = new Set(operations.map(row => row.keys[0]));
  const evidence = { pack, turn, submitted, userName, previousState, paths: [...roots].map(root => [root]), requireFull: true };
  const entryId = witnessedSource(evidence, required);
  if (entryId === undefined || submitted !== correctionInput &&
      witnessedSource({ ...evidence, submitted: correctionInput }, required) !== entryId) return;
  return { entryId, items };
}

// A sparse first answer is not a request to delete its siblings. Require
// independent agreement across the whole turn, not just the rejected root.
export function witnessedTurnReplacements({ pack, turn, submitted, userName, previousState, first, normalization }) {
  const { delta, repairs, rejected } = normalization;
  if (!turn || turn.truncated || typeof turn.text !== 'string' || !rejected.length ||
      rejected.some(item => item.kind !== 'incomplete-member-object' || !item.keys) ||
      repairs.some(item => item.kind !== 'wrap-object-set-preserve-members')) return;
  const incomplete = new Set(rejected.map(item => item.keys[0]));
  const roots = Object.keys(first);
  // Every other root must have passed as a member shorthand, not as a set/add.
  if (roots.length !== incomplete.size + repairs.length) return;
  const operations = readPaths(turn.text);
  if (!operations.length) return;
  const seen = new Set(), full = new Map(), sparse = new Map();
  for (const { op, keys, value } of operations) {
    const root = keys[0], key = keys.at(-1), id = JSON.stringify(keys);
    if (keys.length < 2 || keys.some(k => ['set', 'add', 'append', 'merge'].includes(k)) || seen.has(id)) return;
    seen.add(id);
    // Traversing original object parents rules out overlap: an existing
    // scalar or a newly inserted key cannot itself be an original parent.
    const prior = parentAt(previousState, keys), proposal = parentAt(first, keys);
    if (!prior || !proposal || !Object.hasOwn(proposal, key)) return;
    const old = prior[key], next = proposal[key];
    if (op === 'delta') {
      // Check the absolute proposal against the old balance, never apply a second change.
      if (!Object.hasOwn(prior, key) || !Number.isSafeInteger(old) || !Number.isSafeInteger(value) ||
          value === 0 || !Number.isSafeInteger(next) || !equal(old + value, next)) return;
    } else if (op === 'replace') {
      if (!equal(next, value) || !Object.hasOwn(prior, key) || typeof old !== typeof value || equal(old, value) ||
          !(typeof value === 'string' || typeof value === 'boolean' || safeNumber(old) && safeNumber(value))) return;
    } else if (!inserts(op) || incomplete.has(root) || Object.hasOwn(prior, key) || !equal(next, value)) return;
    if (!full.has(root)) full.set(root, structuredClone(previousState[root]));
    // Values come from the proposal only. Never execute the writer's patch.
    parentAt(full.get(root), keys.slice(1))[key] = structuredClone(next);
    if (incomplete.has(root)) {
      if (!sparse.has(root)) sparse.set(root, {});
      setSparseLeaf(sparse.get(root), keys.slice(1), next);
    }
  }
  if (full.size !== roots.length || roots.some(root => incomplete.has(root)
    ? !equal(sparse.get(root), first[root]) : !equal(delta[root], { set: full.get(root) }))) return;
  const required = new Set(operations.map(row => row.op));
  const paths = roots.map(root => [root]);
  const entryId = witnessedSource({ pack, userName, turn, submitted, previousState, paths }, required);
  if (entryId !== undefined) return [...incomplete].map(root => ({ root, value: full.get(root), entryId,
    paths: operations.filter(row => row.keys[0] === root).map(row => row.keys) }));
}

function sameRecordShape(old, next) {
  if (old === next) return true;
  if (Array.isArray(old)) return equal(old, next);
  if (typeof old !== typeof next) return false;
  if (typeof old === 'number') return safeNumber(old) && safeNumber(next);
  if (typeof old === 'string' || typeof old === 'boolean') return true;
  return object(old) && object(next) && Object.keys(old).length === Object.keys(next).length &&
    Object.keys(old).every(key => Object.hasOwn(next, key) && sameRecordShape(old[key], next[key]));
}

// Undo every witnessed difference in a scratch copy. It must be exactly the
// corresponding rows of the old table, including unused fields and types.
function matchesRecords(operations, root, member, old, first) {
  const records = first?.[member];
  if (!object(old) || !object(first) || Object.keys(first).length !== 1 || !object(records)) return false;
  const names = Object.keys(records), changed = new Set();
  if (!names.length || names.some(k => !Object.hasOwn(old, k) || !object(old[k]) || !object(records[k]))) return false;
  const restored = structuredClone(records), paths = operations.filter(row => row.keys[0] === root);
  for (const row of paths) {
    const { op, keys, value } = row, path = keys.slice(2), key = path.at(-1);
    if (op !== 'replace' || keys[1] !== member || !key || keys.some(k => ['set', 'add', 'append', 'merge'].includes(k)) ||
        paths.some(other => other !== row && overlaps(other.keys, keys))) return false;
    const prior = parentAt(old, path), submitted = parentAt(restored, path);
    if (!prior || !Object.hasOwn(prior, key) || !submitted || !Object.hasOwn(submitted, key) ||
        !equal(submitted[key], value) || equal(prior[key], value) || !sameRecordShape(prior[key], value)) return false;
    changed.add(path[0]);
    submitted[key] = prior[key];
  }
  return names.every(name => changed.has(name) && equal(old[name], restored[name]));
}

export function recordReplacementEvidence({ pack, turn, submitted, missing, memberFields, previousState, first }) {
  if (!pack.stCompatibility || pack.authorState?.enabled || typeof submitted !== 'string' || !object(first) ||
      !turn || turn.truncated || typeof turn.text !== 'string') return;
  const candidates = missing.filter(({ path: [, root, member, key, ...rest] }) => !rest.length && key !== undefined &&
    memberFields.get(root)?.properties[member]?.type === 'object' && object(previousState?.[root]?.[member]) &&
    Object.hasOwn(previousState[root][member], key));
  if (!candidates.length) return;
  const operations = readPaths(turn.text), paths = [];
  for (const { path: [, root, member] } of candidates) {
    if (matchesRecords(operations, root, member, previousState[root][member], first[root])) paths.push([root, member]);
  }
  if (!paths.length) return;
  const entryId = recordSource({ pack, turn, submitted, previousState, paths });
  if (entryId !== undefined) return { entryId, paths };
}

// Removing a key from the old member must yield the exact proposed value.
// This scratch comparison never supplies a value to the transaction.
function matchesRemoval(old, next, path) {
  const item = path.at(-1);
  if (!item) return false;
  const expected = structuredClone(old), parent = parentAt(expected, path);
  if (!parent || !Object.hasOwn(parent, item)) return false;
  delete parent[item];
  return equal(expected, next);
}

// A nested set isn't a command. Only the rejected member, independently
// witnessed on the same turn, may be unwrapped on the one correction.
export function memberRemovalEvidence({ pack, userName, turn, submitted, previousState, first, problems, memberFields }) {
  if (!pack.stCompatibility || pack.authorState?.enabled || !turn || turn.truncated || typeof turn.text !== 'string') return;
  const candidates = problems?.filter(row => row.reason === 'nested-operation-ambiguous' && row.expectedType === 'object');
  if (!candidates?.length) return;
  const operations = readPaths(turn.text), paths = [];
  for (const { path: [, root, member] } of candidates) {
    const old = previousState[root]?.[member], proposal = first[root]?.[member];
    if (memberFields.get(root)?.properties[member]?.type !== 'object' || !object(old) || !object(proposal) ||
        Object.keys(proposal).length !== 1 || !Object.hasOwn(proposal, 'set') || !object(proposal.set)) continue;
    const related = operations.filter(row => overlaps(row.keys, [root, member]));
    if (related.length !== 1 || related[0].op !== 'remove') continue;
    const { keys } = related[0];
    if (!keys.some(k => ['set', 'add', 'append', 'merge'].includes(k)) && matchesRemoval(old, proposal.set, keys.slice(2))) paths.push(keys);
  }
  if (!paths.length) return;
  const entryId = witnessedSource({ pack, userName, turn, submitted, previousState, paths }, ['remove']);
  if (entryId !== undefined) return { entryId, paths };
}

export function assertRemovalCorrection({ proof, first, delta, ...delivery }) {
  const { entryId, paths } = proof;
  const received = witnessedSource({ ...delivery, entryId, paths }, ['remove']) === entryId;
  for (const [root, member] of paths) {
    const update = delta?.[root];
    if (!received || !object(update) || !equal(update[member], first[root][member].set) ||
        Object.keys(first[root]).some(key => !Object.hasOwn(update, key)))
      throw failure('STATE_CORRECTION_INCOMPLETE', '纠正未按原楼和原提案交回移除后的完整成员，整笔未提交',
        { fields: [root], path: ['stateDelta', root, member], reason: 'correction-member-removal' });
  }
}

export function confirmedCorrectionMember(recheck, root, member, old, operation) {
  const removal = recheck?.removals?.paths.find(([r, m]) => r === root && m === member);
  if (removal) return { value: operation[member], repair: { kind: 'confirmed-member-removal',
    entryId: recheck.removals.entryId, keys: removal, removed: removal.at(-1) } };
  const proof = recheck?.records;
  if (!proof?.paths.some(([r, m]) => r === root && m === member) || !equal(recheck.first[root], operation)) return;
  const next = operation[member];
  return { value: { ...old, ...next }, repair: { kind: 'preserve-confirmed-records', entryId: proof.entryId,
    replaced: Object.keys(next), preservedMembers: Object.keys(old).filter(k => !Object.hasOwn(next, k)) } };
}

function additions(before, first, paths, prefix) {
  if (!paths.length) return;
  const full = structuredClone(before), sparse = {};
  for (const row of paths) {
    const path = row.keys.slice(prefix.length), name = path.at(-1);
    if (!inserts(row.op) || !row.record || !name || !equal(row.keys.slice(0, prefix.length), prefix)) continue;
    const target = parentAt(full, path), source = parentAt(first, path);
    if (!source || !Object.hasOwn(source, name)) continue;
    if (!parentAt(before, path) || !target || Object.hasOwn(target, name) ||
        !object(source[name]) || !Object.keys(source[name]).length ||
        paths.some(other => other !== row && overlaps(other.keys, row.keys))) return;
    setSparseLeaf(sparse, path, source[name]);
    target[name] = source[name];
  }
  if (Object.keys(sparse).length && equal(first, sparse)) return full;
}

export function replacesRoot(scope, key) {
  if (!scope || !(declaresInsertion(scope) || scope.declared.has('replace'))) return false;
  const paths = scope.paths.filter(row => row.keys[0] === key);
  return paths.length === 1 && paths[0].op === 'replace' && paths[0].record && equal(paths[0].keys, [key]);
}

export function confirmedAddition(scope, key, before, operation) {
  if (!declaresInsertion(scope)) return;
  const first = scope.original[key], paths = scope.paths.filter(row => row.keys[0] === key);
  if (replacesRoot(scope, key)) return;
  if (equal(operation, { set: { ...before, ...first } })) return;
  const full = additions(before, first, paths, [key]);
  if (full && equal(operation, { set: first })) return { set: full };
  throw failure('STATE_CORRECTION_INCOMPLETE', '纠错未证明整表替换或新增范围，须保留原记录并交完整对象', { fields: [key] });
}

export function confirmedMemberChange(scope, root, member, old, next) {
  if (scope.error.reason !== 'incomplete-member-object' || !object(old) || !object(next) ||
      !equal(scope.original?.[root]?.[member], next)) return;
  const prefix = [root, member];
  const problems = scope.error.problems?.filter(p => p.reason === 'incomplete-member-object' &&
    equal(p.path.slice(0, 3), ['stateDelta', ...prefix]));
  if (!problems?.length) return;
  const changes = scope.paths.filter(row => row.keys[0] === root);
  const full = declaresInsertion(scope) && additions(old, next, changes, prefix);
  if (full) return { value: full, repair: { kind: 'preserve-confirmed-add-siblings', preservedMembers: Object.keys(old) } };
  if (!scope.declared.has('remove')) return;
  const removal = changes.find(row => row.op === 'remove' && problems.some(p => equal(p.path, ['stateDelta', ...row.keys])));
  if (!removal || changes.some(other => other !== removal && overlaps(other.keys, removal.keys))) return;
  const { keys } = removal;
  if (matchesRemoval(old, next, keys.slice(2))) return { value: next, repair: { kind: 'confirmed-member-removal', removed: keys.at(-1), keys } };
}

// A syntax repair has no parsed first proposal. A destructive set must agree
// with the exact operation and the same declaration in both routed requests.
function witnessedSyntaxChange(scope, root, before, next, delivery) {
  const [row, another] = scope.paths.filter(item => item.keys[0] === root);
  if (!row || another) return false;
  const remove = row.op === 'remove';
  if (remove) {
    if (!matchesRemoval(before, next, row.keys.slice(1))) return false;
  } else if (!replacesRoot(scope, root) || !equal(row.value, next)) return false;
  const { initialSubmitted, ...current } = delivery;
  const source = { ...current, paths: [row.keys] };
  const permissions = remove ? ['remove'] : ['replace', 'add', 'insert'];
  return permissions.some(op => {
    if (!scope.declared.has(op)) return false;
    const entryId = witnessedSource({ ...source, submitted: initialSubmitted }, [op]);
    return entryId !== undefined && witnessedSource({ ...source, entryId }, [op]) === entryId;
  });
}

// Wrapping a rejected member shorthand in a root set cannot evade the same
// deletion check, or discard other members omitted from that shorthand.
export function checkRewrappedMembers(scope, root, before, next, missing, delivery) {
  if (scope?.syntaxOnly ? witnessedSyntaxChange(scope, root, before, next, delivery) : replacesRoot(scope, root)) return;
  const member = scope?.error?.problems?.find(p => p.reason === 'incomplete-member-object' && p.path[1] === root)?.path[2];
  if (!missing && member === undefined && !scope?.paths.some(row => row.keys[0] === root && inserts(row.op) && declaresInsertion(scope))) return;
  if (member !== undefined) {
    const change = confirmedMemberChange(scope, root, member, before[member], next[member]);
    if (change && equal(next, { ...before, [member]: change.value })) return;
  }
  throw failure('STATE_CORRECTION_INCOMPLETE', '成员纠错改用整表提交时不能遗漏其他记录', { fields: [root],
    ...(missing && { reason: 'correction-object-loss', path: ['stateDelta', root, 'set', ...missing] }) });
}
