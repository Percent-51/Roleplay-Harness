import { isDeepStrictEqual } from 'node:util';
import { stPatchPath, stVariableUpdateBlocks } from './st-shell-semantics.mjs';
import { findUpdateMarkupBlocks } from './st-compat/mvu-update-markup.mjs';
import { stripVariableCodeFence } from './st-compat/mvu-commands.mjs';
import { parse } from './st-compat/vendor/acorn.mjs';

// The policy lasts for one validation of one work. It never declares the key
// "path", its string value, or an entire message to be a trusted identity.
const positions = new WeakMap();
function remember(fields, location, text, tokens) {
  if (!tokens.length) return;
  if (!positions.has(fields)) positions.set(fields, new Map());
  positions.get(fields).set(JSON.stringify(location), { text, tokens });
}

export function patchSyntax(value, location, fields, sensitiveKey) {
  const entries = positions.get(fields);
  if (!entries) return;
  const source = entries.get(JSON.stringify(location));
  if (!source || source.text !== value) return;
  const slashes = new Set();
  for (const { offset, root } of source.tokens) if (!sensitiveKey(root)) slashes.add(offset);
  return { slashes, keys: new Set(), parsed: [] };
}

// Use the same outer update and analysis boundaries as the runtime. Multiple
// arrays in one update must be direct siblings, not examples nested in data.
function patchArrays(text) {
  const { candidates, blocks } = stVariableUpdateBlocks(text, true);
  if (candidates.some(block => !block.closed)) return [];
  const live = candidates.filter(block => !block.discarded);
  const result = [];
  let end = 0;
  for (const [i, outer] of live.entries()) {
    if (outer.start < end) return [];
    end = outer.end;
    const [, body, kind] = blocks[i];
    const nested = kind === 'updatevariable' ? findUpdateMarkupBlocks(body, 'patch') : [];
    function collect(area, offset) {
      const raw = stripVariableCodeFence(area);
      if (!raw.startsWith('[')) return false;
      const start = outer.contentStart + offset + area.indexOf(raw);
      if (!text.startsWith(raw, start)) return false;
      result.push({ raw, start, end });
      return true;
    }
    if (!nested.length) collect(body, 0);
    else {
      let previous = 0;
      for (const item of nested) {
        if (!item.closed || item.start < previous || body.slice(previous, item.start).trim()) return [];
        previous = item.end;
        if (item.discarded) {
          // Only the runtime's exact trailing discard marker sets this flag.
          previous = body.indexOf('-->', previous) + 3;
          continue;
        }
        if (!collect(body.slice(item.contentStart, item.contentEnd), item.contentStart) && nested.length > 1) return [];
      }
      if (body.slice(previous).trim()) return [];
    }
  }
  return result;
}

// JSON.parse determines the actual array. Acorn supplies UTF-16 positions of
// direct property values only; text equality cannot locate a pointer safely.
function pointerTokens(text, hasRoot, patches, registered) {
  const arrays = patchArrays(text);
  // A registered MVU reader joins adjacent arrays into one operation. Never
  // infer that grouping across updates, merges or separate generations.
  const joined = registered && patches.length === 1 && arrays.length > 1 && arrays.every(a => a.end === arrays[0].end);
  if (!joined && patches && patches.length !== arrays.length) return [];
  const tokens = [];
  let first = 0;
  for (const [i, { raw, start, end }] of arrays.entries()) {
    const values = JSON.parse(raw);
    const patch = patches?.[joined ? 0 : i];
    if (!Array.isArray(values) || patch && !Array.isArray(patch.value)) return [];
    const expected = joined ? patch.value.slice(first, first + values.length) : patch?.value;
    if (patch && !isDeepStrictEqual(values, structuredClone(expected))) return [];
    const array = parse(raw, { ecmaVersion: 'latest' }).body[0].expression;
    for (const [row, node] of array.elements.entries()) {
      const entry = values[row];
      if (node.type !== 'ObjectExpression' || node.properties.length !== Object.keys(entry).length ||
          !['add', 'insert', 'delta', 'move', 'remove', 'replace', 'test'].includes(entry.op)) return [];
      const names = entry.op === 'move' ? ['op', 'path', 'from'] : entry.op === 'remove' ? ['op', 'path'] : ['op', 'path', 'value'];
      if (names.length !== node.properties.length || !names.every(name => Object.hasOwn(entry, name))) return [];
      for (const { key, value } of node.properties) {
        if (key.value !== 'path' && key.value !== 'from') continue;
        const [root, ...tail] = stPatchPath(entry[key.value]);
        if (tail.length || !/^[a-z_][a-z0-9_]*$/i.test(root) || !hasRoot(root) ||
            raw.slice(value.start, value.end) !== JSON.stringify('/' + root)) continue;
        tokens.push({ offset: start + value.start + 1, end, root, op: patch?.op, row: first + row, name: key.value });
      }
    }
    if (joined) first += values.length;
  }
  if (joined && first !== patches[0].value.length) return [];
  return tokens;
}

function checkedTokens(text, hasRoot, patches, registered = false) {
  try { return pointerTokens(text, hasRoot, patches, registered); }
  catch (error) {
    if (error instanceof SyntaxError || error.code === 'ST_VARIABLE_PATH') return [];
    throw error;
  }
}

// A managed ST save contains both the host rows and their exact JSONL mirror.
// Its per-slot operations are recovery data, not author-editable extra fields.
export function markStPatchSyntax(fields, base, index, record, sameWork, protocol) {
  const extra = record.extra;
  if (!extra?.settlementReplay) return;
  const locations = ['records', 'jsonl'].map(surface => [...base, surface, String(index)]);
  const mark = (path, text, tokens) => {
    for (const location of locations) remember(fields, [...location, ...path], text, tokens);
  };
  const before = extra.settlementCheckpoint;
  const active = extra.swipe_id ?? 0;
  for (const [slot, receipt] of Object.entries(extra.settlementReplay)) {
    if (!Array.isArray(receipt?.operations)) continue;
    const patches = [];
    for (const [op, item] of receipt.operations.entries()) {
      if (item?.kind === 'patch') patches.push({ op, value: item.value });
    }
    if (!patches.length) continue;
    const operations = ['extra', 'settlementReplay', slot, 'operations'];
    for (const location of locations) fields.add(JSON.stringify([...location, ...operations, '@stReplay']));
    if (!sameWork || record.is_user !== false || (extra.role ?? (record.is_system ? 'system' : 'assistant')) !== 'assistant' ||
        !extra.world_runtime_message_id || !before?.state || typeof before.state !== 'object' || Array.isArray(before.state) ||
        !/^(0|[1-9][0-9]*)$/.test(slot) || !Number.isSafeInteger(active) || active < 0 ||
        !Number.isSafeInteger(receipt.definitionRevision) || receipt.definitionRevision < 0 ||
        (before.definitionRevision !== undefined && before.definitionRevision !== receipt.definitionRevision)) continue;
    const selected = slot === String(active);
    const text = Array.isArray(extra.swipes) ? extra.swipes[slot] : slot === '0' && active === 0 && record.mes;
    if (typeof text !== 'string' || selected && record.mes !== text) continue;
    const data = Array.isArray(extra.swipes) ? extra.variables?.[slot] : extra.data;
    const registered = protocol?.version === 1 && protocol.registration?.schema?.type === 'object' &&
      isDeepStrictEqual(protocol, before.mvuProtocol) && isDeepStrictEqual(data?.schema, protocol.registration) &&
      receipt.operations.length === 1;
    const tokens = checkedTokens(text, key => Object.hasOwn(before.state, key), patches, registered);
    if (!tokens.length) continue;
    for (const { op, row, name, root } of tokens)
      mark([...operations, String(op), 'value', String(row), name], '/' + root, [{ offset: 0, root }]);
    if (selected) mark(['mes'], text, tokens);
    if (Array.isArray(extra.swipes)) mark(['extra', 'swipes', slot], text, tokens);
    if (registered) {
      // The command log omits non-writing tests. It may mirror a verified
      // operation, but is never itself proof of the operation or its path.
      const rows = patches[0].value;
      const writes = rows.filter(row => row.op !== 'test');
      let next = 0;
      const indexes = rows.map(row => row.op === 'test' ? undefined : String(next++));
      function markEvidence(path, evidence) {
        if (!isDeepStrictEqual(evidence, writes)) return;
        for (const { row, name, root } of tokens) {
          const at = indexes[row];
          if (at !== undefined) mark([...path, at, name], '/' + root, [{ offset: 0, root }]);
        }
      }
      if (selected) markEvidence(['extra', 'variableEvidence'], extra.variableEvidence);
      if (Array.isArray(extra.swipes)) markEvidence(['extra', 'swipe_info', slot, 'extra', 'variableEvidence'],
        extra.swipe_info?.[slot]?.extra?.variableEvidence);
    }
    if (!Array.isArray(extra.revisions)) continue;
    for (const [i, prior] of extra.revisions.entries()) {
      if (!['continue', 'regenerate'].includes(prior?.operation) || typeof prior.text !== 'string' || !text.startsWith(prior.text)) continue;
      mark(['extra', 'revisions', String(i), 'text'], prior.text, tokens.filter(token => token.end <= prior.text.length));
    }
  }
}

// AT stores a net change, not a patch receipt. A pending turn may contain the
// same declared pointer. This attests syntax only, never successful settlement.
export function markAtPatchSyntax(fields, base, save, active) {
  const author = active.authorState;
  if (author?.enabled !== true || author.protocol !== 'MVU' || !author.schema?.properties) return;
  for (const [i, turn] of save.turns.entries()) {
    if (!turn.before?.state || !turn.text.includes('/')) continue;
    const tokens = checkedTokens(turn.text, key => Object.hasOwn(turn.before.state, key) &&
      Object.hasOwn(active.stateSchema, key) && Object.hasOwn(author.schema.properties, key));
    remember(fields, [...base, 'turns', String(i), 'text'], turn.text, tokens);
  }
}
