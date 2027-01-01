import { stableStringify } from './prefix.mjs';

const protocolFields = {
  'openai-completions': ['tools', 'messages'],
  'openai-responses': ['tools', 'input'],
  anthropic: ['system', 'messages'],
};
// Schema property names can be user-defined. Never report their raw spelling.
const publicKeys = new Set(['model', 'messages', 'input', 'system', 'instructions', 'tools', 'temperature', 'max_tokens', 'type', 'function', 'name', 'description', 'parameters', 'properties', 'required',
  'additionalProperties', 'changes', 'items', 'oneOf', 'anyOf', 'allOf', 'id', 'value', 'const', 'enum',
  'role', 'content', 'text', 'tool_calls', 'tool_call_id', 'call_id', 'arguments', 'output', 'image_url']);
const resetReasons = new Set(['permission-revoked', 'view-change', 'budget', 'branch', 'rewrite', 'compression',
  'work-change', 'model-change', 'protocol-change', 'author-position']);

function lcp(left, right) {
  const limit = Math.min(left.length, right.length);
  let i = 0;
  while (i < limit && left[i] === right[i]) i++;
  return i;
}

// Walk only the first differing subtree in wire order, including object-key reordering.
function fieldPath(left, right, path) {
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object' ||
      Array.isArray(left) !== Array.isArray(right)) return path;
  const before = Object.keys(left), after = Object.keys(right);
  for (let i = 0; i < Math.max(before.length, after.length); i++) {
    const key = after[i] ?? before[i];
    const next = Array.isArray(right) ? `${path}[${i}]` : `${path}.${publicKeys.has(key) ? key : '*'}`;
    if (before[i] !== after[i]) return next;
    if (JSON.stringify(left[key]) !== JSON.stringify(right[key])) return fieldPath(left[key], right[key], next);
  }
  return path;
}

// Unlike a cache probe window, the inspector owns both captured, image-free bodies.
// Compare the complete projection (including route controls), even across protocols.
function paragraphs(body) {
  const rows = new Map();
  let count = 0, partial = false;
  function add(role, value) {
    if (Array.isArray(value)) {
      for (const block of value) {
        if (partial) break;
        if (typeof block === 'string') add(role, block);
        else if (block?.type === 'tool_result') add('tool', block.content);
        else if (typeof block?.text === 'string') add(role, block.text);
      }
    } else if (typeof value === 'string') {
      for (const match of value.matchAll(/[^\r\n]+/gu)) {
        const text = match[0].trim();
        if (!text) continue;
        if (++count > 4096) { partial = true; break; }
        const key = role + ':' + text;
        const entry = rows.get(key);
        if (entry) entry.count++;
        else rows.set(key, { role, text, count: 1 });
      }
    }
  }
  add('system', body.system);
  add('instructions', body.instructions);
  const messages = body.messages ?? body.input;
  if (typeof messages === 'string') add('user', messages);
  else for (const message of messages ?? []) {
    if (partial) break;
    if (message.type === 'function_call_output') add('tool', message.output);
    else if (message.role) add(message.role, message.content);
  }
  return { rows, partial };
}

function extraParagraphs(source, reference) {
  const items = [];
  let count = 0;
  for (const [key, entry] of source) {
    const extra = entry.count - (reference.get(key)?.count ?? 0);
    if (extra <= 0) continue;
    count += extra;
    const text = [...entry.text.slice(0, 192)].slice(0, 96).join('');
    for (let n = 0; n < extra && items.length < 8; n++) items.push({ role: entry.role, text });
  }
  return { count, items };
}

export function compareRequestProjections(before, after) {
  const left = JSON.parse(before), right = JSON.parse(after);
  const previous = paragraphs(left), current = paragraphs(right);
  return {
    firstDifference: before === after ? null : {
      field: fieldPath(left, right, '$'), byteOffset: lcp(Buffer.from(before), Buffer.from(after)),
    },
    added: extraParagraphs(current.rows, previous.rows), removed: extraParagraphs(previous.rows, current.rows),
    partial: previous.partial || current.partial,
  };
}

function project(wire, fields) {
  const body = JSON.parse(wire), controls = { ...body };
  const bytes = [];
  for (const key of fields) {
    if (Object.hasOwn(body, key)) bytes.push(Buffer.from(JSON.stringify(body[key])));
    delete controls[key];
  }
  return { body, sequence: Buffer.concat(bytes), controls: JSON.stringify(controls) };
}

const offset = (value, end) => Number.isSafeInteger(value) && value >= 0 && value <= end;
const identity = value => typeof value === 'string' && value.length > 0 || Number.isSafeInteger(value);

/** One instance per isolated QA run. No logger, persistence, or provider-owned cache state. */
export function createRequestPrefixProbe({ maxScopes = 32, maxBytes = 32 * 1024 * 1024 } = {}) {
  const windows = new Map();
  let retained = 0;
  function drop(key) {
    retained -= windows.get(key).size;
    windows.delete(key);
  }

  function probe({ body, api, scope, expectedSpan = {} }) {
    const { turnId, windowId, resetReason, historyStart, historyEnd, noticeBytes } = expectedSpan;
    const callKind = identity(turnId) && ['first', 'continuation', 'retry'].includes(expectedSpan.callKind)
      ? expectedSpan.callKind : 'unknown';
    const fields = protocolFields[api], wire = Buffer.from(JSON.stringify(body));
    const current = project(wire, fields), { sequence } = current;
    const key = stableStringify([api, scope, body.model]);
    let state = windows.get(key);
    let reset = state ? null : 'cold';
    if (state) drop(key);
    if (resetReason || state && state.windowId !== windowId) {
      reset = resetReason ? (resetReasons.has(resetReason) ? resetReason : 'explicit') : 'window-change';
      state = undefined;
    }
    state ??= { windowId };
    const sample = { wire, turnId: callKind === 'unknown' ? undefined : turnId, historyStart, historyEnd };
    let previous;
    if (callKind === 'unknown') {
      previous = state.unknown;
      state.unknown = sample;
    } else if (callKind === 'first') {
      if (state.first?.turnId !== turnId) previous = state.first;
      state.first = state.latest = sample;
    } else if (state.latest?.turnId === turnId) {
      previous = state.latest;
      state.latest = sample;
    }
    const prior = previous && project(previous.wire, fields);
    const prefixBytes = prior ? lcp(prior.sequence, sequence) : null;
    const segment = prior && fields.find(k => JSON.stringify(prior.body[k]) !== JSON.stringify(current.body[k]));
    const hasHistory = (s, bytes) => offset(s.historyEnd, bytes.length) && offset(s.historyStart, s.historyEnd);
    const historyLcpBytes = prior && hasHistory(sample, sequence) && hasHistory(previous, prior.sequence)
      ? lcp(sequence.subarray(historyStart, historyEnd), prior.sequence.subarray(previous.historyStart, previous.historyEnd)) : null;

    const frozenBytes = offset(expectedSpan.frozenBytes, sequence.length) && expectedSpan.frozenBytes > 0
      ? expectedSpan.frozenBytes : null;
    const group = callKind === 'unknown' ? 'unknownBase' : 'base';
    // An orphaned/late continuation has no same-turn reference and must not seed the next first call.
    const paired = callKind === 'unknown' || callKind === 'first' || previous !== undefined;
    const base = paired && state[group];
    const matchedBytes = base && frozenBytes ? lcp(base, sequence.subarray(0, frozenBytes)) : null;
    if (paired && frozenBytes && !base) state[group] = Buffer.from(sequence.subarray(0, frozenBytes));

    // Only the first and most recent attempt, the unclassified neighbour and the frozen heads survive.
    state.size = Buffer.byteLength(key) + Buffer.byteLength(JSON.stringify([windowId])) +
      (state.base?.length ?? 0) + (state.unknownBase?.length ?? 0);
    for (const row of new Set([state.first, state.latest, state.unknown])) {
      if (row) state.size += row.wire.length + Buffer.byteLength(JSON.stringify([row.turnId]));
    }
    if (state.size <= maxBytes) {
      windows.set(key, state);
      retained += state.size;
      while (windows.size && (windows.size > maxScopes || retained > maxBytes)) drop(windows.keys().next().value);
    }
    return {
      callKind, resetReason: reset, retained: windows.has(key),
      bodyBytes: wire.length, bodyPrefixBytes: prior ? lcp(previous.wire, wire) : null,
      controlsChanged: prior ? current.controls !== prior.controls : null,
      requestBytes: sequence.length, prefixBytes,
      toolBytes: fields.includes('tools') && body.tools !== undefined ? Buffer.byteLength(JSON.stringify(body.tools)) : 0,
      firstDiffSegment: segment ?? null, firstDiffOffset: segment ? prefixBytes : null,
      firstDiffField: segment ? fieldPath(prior.body[segment], current.body[segment], segment) : null,
      frozenBytes, matchedBytes, frozenEqual: matchedBytes === null ? null : base.length === frozenBytes && matchedBytes === frozenBytes,
      historyLcpBytes, noticeBytes: offset(noticeBytes, sequence.length) ? noticeBytes : null,
    };
  }
  probe.clear = () => { windows.clear(); retained = 0; };
  return probe;
}
