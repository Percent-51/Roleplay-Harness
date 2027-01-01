/**
 * C01 native curator material joint.
 *
 * Pure: no imports, no fs, no parsing, no execution. It takes an already-parsed
 * document and an explicit ordered pointer list, verifies the caller-supplied
 * source binding, and returns the selected worldbook entry texts verbatim.
 * It does not define triggers, probabilities, regex/EJS/HTML/UI behaviour, and it
 * is not an author confirmation or a package assembly step.
 */

import { createHash } from 'node:crypto';

const CONTRACT = 'native-curator-materials@1';
const FRAGMENT_CONTRACT = 'native-curator-materials@2';
const FRAGMENT_KEYS = ['sourcePointer', 'occurrence', 'order', 'content', 'contentSha256'];
const PREFIX = '/data/character_book/entries/';
const HEX = /^[a-f0-9]{64}$/;
const INDEX = /^(0|[1-9][0-9]*)$/;

function sha256Text(value) {
  return createHash('sha256').update(Buffer.from(value, 'utf8')).digest('hex');
}

function fail(code, message) {
  throw Object.assign(new Error(message), { code });
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    [Object.prototype, null].includes(Object.getPrototypeOf(value));
}

export function prepareNativeCuratorMaterials({ extracted, expectedSourceSha256, selectedEntryPointers, selectedFragments } = {}) {
  if (!isPlainObject(extracted) || !isPlainObject(extracted.source) || !isPlainObject(extracted.document)) {
    fail('NATIVE_CURATOR_SOURCE_INVALID', 'a parsed { source, document } object is required');
  }
  const { sha256, bytes } = extracted.source;
  if (typeof sha256 !== 'string' || !HEX.test(sha256) || !Number.isSafeInteger(bytes) || bytes < 0) {
    fail('NATIVE_CURATOR_SOURCE_INVALID', 'source.sha256 must be 64 lowercase hex and source.bytes a non-negative integer');
  }
  if (typeof expectedSourceSha256 !== 'string' || !HEX.test(expectedSourceSha256) || expectedSourceSha256 !== sha256) {
    fail('NATIVE_CURATOR_SOURCE_MISMATCH', 'source.sha256 differs from the explicit expected source binding');
  }
  if (!Array.isArray(selectedEntryPointers)) {
    fail('NATIVE_CURATOR_POINTERS_INVALID', 'selectedEntryPointers must be an ordered array');
  }
  const book = extracted.document.data;
  const entries = isPlainObject(book) && isPlainObject(book.character_book) ? book.character_book.entries : undefined;
  if (!Array.isArray(entries)) {
    fail('NATIVE_CURATOR_SOURCE_INVALID', 'document has no character_book.entries array');
  }
  const seen = new Set();
  const materials = [];
  for (const pointer of selectedEntryPointers) {
    if (typeof pointer !== 'string' || !pointer.startsWith(PREFIX)) {
      fail('NATIVE_CURATOR_POINTERS_INVALID', 'pointer must be /data/character_book/entries/<index>');
    }
    const indexText = pointer.slice(PREFIX.length);
    if (!INDEX.test(indexText)) {
      fail('NATIVE_CURATOR_POINTERS_INVALID', 'pointer index must be a canonical non-negative decimal');
    }
    if (seen.has(pointer)) fail('NATIVE_CURATOR_POINTERS_INVALID', 'duplicate pointer is not allowed');
    seen.add(pointer);
    const index = Number(indexText);
    if (index >= entries.length) fail('NATIVE_CURATOR_ENTRY_MISSING', 'selected entry does not exist');
    const entry = entries[index];
    if (!isPlainObject(entry)) fail('NATIVE_CURATOR_ENTRY_CONTENT_INVALID', 'selected entry is not an object');
    const disabled = entry.disabled === true;
    const enabled = entry.enabled === false;
    if (disabled && entry.enabled === true) {
      fail('NATIVE_CURATOR_ENTRY_CONFLICT', 'entry declares enabled:true and disabled:true; no priority is invented');
    }
    if (disabled || enabled) fail('NATIVE_CURATOR_ENTRY_DISABLED', 'selected entry is explicitly disabled');
    if (typeof entry.content !== 'string' || entry.content.trim() === '') {
      fail('NATIVE_CURATOR_ENTRY_CONTENT_INVALID', 'selected entry content must be a non-empty string');
    }
    materials.push({ sourcePointer: pointer, content: entry.content });
  }
  const frozenMaterials = Object.freeze(materials.map(row => Object.freeze({ sourcePointer: row.sourcePointer, content: row.content })));
  if (selectedFragments === undefined) {
    return Object.freeze({
      contract: CONTRACT,
      source: Object.freeze({ sha256, bytes }),
      materials: frozenMaterials
    });
  }
  if (!Array.isArray(selectedFragments) || selectedFragments.length === 0) {
    fail('NATIVE_CURATOR_FRAGMENTS_INVALID', 'selectedFragments must be a non-empty ordered array');
  }
  const selected = new Set(selectedEntryPointers);
  const identities = new Set();
  const fragments = [];
  for (const [order, row] of selectedFragments.entries()) {
    if (!isPlainObject(row) || Reflect.ownKeys(row).length !== FRAGMENT_KEYS.length
      || !FRAGMENT_KEYS.every(key => Object.hasOwn(row, key))) {
      fail('NATIVE_CURATOR_FRAGMENTS_INVALID', `selectedFragments[${order}] must have exact fragment fields`);
    }
    if (typeof row.sourcePointer !== 'string' || !selected.has(row.sourcePointer)) {
      fail('NATIVE_CURATOR_FRAGMENTS_INVALID', `selectedFragments[${order}].sourcePointer must be an explicitly selected source pointer`);
    }
    if (!Number.isSafeInteger(row.occurrence) || row.occurrence < 0) {
      fail('NATIVE_CURATOR_FRAGMENTS_INVALID', `selectedFragments[${order}].occurrence must be a non-negative integer`);
    }
    if (row.order !== order) {
      fail('NATIVE_CURATOR_FRAGMENTS_INVALID', `selectedFragments[${order}].order must equal its array position`);
    }
    if (typeof row.content !== 'string' || row.content.trim() === '') {
      fail('NATIVE_CURATOR_FRAGMENTS_INVALID', `selectedFragments[${order}].content must be a non-empty string`);
    }
    if (typeof row.contentSha256 !== 'string' || !HEX.test(row.contentSha256)
      || row.contentSha256 !== sha256Text(row.content)) {
      fail('NATIVE_CURATOR_FRAGMENTS_INVALID', `selectedFragments[${order}].contentSha256 must bind the content bytes`);
    }
    const identity = `${row.sourcePointer}\u0000${row.occurrence}`;
    if (identities.has(identity)) {
      fail('NATIVE_CURATOR_FRAGMENTS_INVALID', 'duplicate sourcePointer/occurrence identity is not allowed');
    }
    identities.add(identity);
    fragments.push(Object.freeze({
      sourcePointer: row.sourcePointer, occurrence: row.occurrence, order: row.order,
      content: row.content, contentSha256: row.contentSha256
    }));
  }
  return Object.freeze({
    contract: FRAGMENT_CONTRACT,
    source: Object.freeze({ sha256, bytes }),
    materials: frozenMaterials,
    fragments: Object.freeze(fragments)
  });
}

// ---- explicit @3 core-field partition (no WB required) ----
const CORE_POINTERS = Object.freeze({
  '/data/name': 'name',
  '/data/description': 'description',
  '/data/personality': 'personality',
  '/data/scenario': 'scenario',
  '/data/first_mes': 'first_mes',
  '/data/mes_example': 'mes_example'
});

/**
 * @3 branch: worldbook partition (optional, exact old semantics) plus an
 * ordered core partition from exact /data/<field> snapshot strings.
 * Core is never represented as a WB entry; no character_book is required when
 * the WB partition is empty.
 */
export function prepareNativeCuratorMaterialsV3({ extracted, expectedSourceSha256, selectedEntryPointers, selectedFragments, coreFields, partitionOrder } = {}) {
  if (!isPlainObject(extracted) || !isPlainObject(extracted.source) || !isPlainObject(extracted.document)) {
    fail('NATIVE_CURATOR_SOURCE_INVALID', 'a parsed { source, document } object is required');
  }
  const { sha256, bytes } = extracted.source;
  if (typeof sha256 !== 'string' || !HEX.test(sha256) || !Number.isSafeInteger(bytes) || bytes < 0) {
    fail('NATIVE_CURATOR_SOURCE_INVALID', 'source.sha256 must be 64 lowercase hex and source.bytes a non-negative integer');
  }
  if (typeof expectedSourceSha256 !== 'string' || !HEX.test(expectedSourceSha256) || expectedSourceSha256 !== sha256) {
    fail('NATIVE_CURATOR_SOURCE_MISMATCH', 'source.sha256 differs from the explicit expected source binding');
  }
  if (!Array.isArray(partitionOrder) || partitionOrder.length !== 2 || partitionOrder[0] !== 'worldbook' || partitionOrder[1] !== 'core') {
    fail('NATIVE_CURATOR_SELECTION_INVALID', 'partitionOrder must be worldbook,core');
  }
  if (!Array.isArray(selectedEntryPointers)) fail('NATIVE_CURATOR_POINTERS_INVALID', 'selectedEntryPointers must be an ordered array');
  if (!Array.isArray(selectedFragments)) fail('NATIVE_CURATOR_FRAGMENTS_INVALID', 'selectedFragments must be an array');
  if (!Array.isArray(coreFields) || coreFields.length === 0) fail('NATIVE_CORE_FIELD_MISSING', 'coreFields must be a non-empty array');

  let worldbook = Object.freeze({ materials: Object.freeze([]), fragments: Object.freeze([]) });
  if (selectedEntryPointers.length > 0) {
    const wb = prepareNativeCuratorMaterials({
      extracted,
      expectedSourceSha256,
      selectedEntryPointers,
      ...(selectedFragments.length > 0 ? { selectedFragments } : {})
    });
    worldbook = Object.freeze({
      materials: Object.freeze(wb.materials.map(row => Object.freeze({ sourcePointer: row.sourcePointer, content: row.content }))),
      fragments: Object.freeze((wb.fragments ?? []).map(row => Object.freeze({ ...row })))
    });
  } else if (selectedFragments.length > 0) {
    fail('NATIVE_CURATOR_FRAGMENTS_INVALID', 'fragments require selected worldbook entry pointers');
  }

  const pointers = new Set();
  const orders = new Set();
  const core = [];
  for (const [index, row] of coreFields.entries()) {
    if (!isPlainObject(row) || Reflect.ownKeys(row).length !== 3
      || !['sourcePointer', 'order', 'contentSha256'].every(key => Object.hasOwn(row, key))) {
      fail('NATIVE_CORE_POINTER_INVALID', `coreFields[${index}] exact sourcePointer/order/contentSha256 required`);
    }
    const key = CORE_POINTERS[row.sourcePointer];
    if (key === undefined) fail('NATIVE_CORE_POINTER_INVALID', `unknown core pointer: ${String(row.sourcePointer)}`);
    if (row.order !== index) fail('NATIVE_CORE_ORDER_INVALID', `coreFields[${index}].order must equal position`);
    if (pointers.has(row.sourcePointer) || orders.has(row.order)) fail('NATIVE_CORE_DUPLICATE_SOURCE', 'duplicate core pointer/order');
    if (typeof row.contentSha256 !== 'string' || !HEX.test(row.contentSha256)) fail('NATIVE_CORE_HASH_MISMATCH', `coreFields[${index}] hash invalid`);
    const data = extracted.document.data;
    if (!isPlainObject(data) || !Object.hasOwn(data, key)) fail('NATIVE_CORE_FIELD_MISSING', `core field missing: ${row.sourcePointer}`);
    const value = data[key];
    if (value === null) fail('NATIVE_CORE_FIELD_EMPTY', `core field null: ${row.sourcePointer}`);
    if (typeof value !== 'string') fail('NATIVE_CORE_FIELD_TYPE', `core field not string: ${row.sourcePointer}`);
    if (value.length === 0) fail('NATIVE_CORE_FIELD_EMPTY', `core field empty: ${row.sourcePointer}`);
    if (sha256Text(value) !== row.contentSha256) fail('NATIVE_CORE_HASH_MISMATCH', `coreFields[${index}] differs from snapshot`);
    pointers.add(row.sourcePointer);
    orders.add(row.order);
    core.push(Object.freeze({ sourcePointer: row.sourcePointer, order: row.order, content: value, contentSha256: row.contentSha256 }));
  }
  return Object.freeze({
    contract: 'native-curator-materials@3',
    source: Object.freeze({ sha256, bytes }),
    partitionOrder: Object.freeze([...partitionOrder]),
    worldbook,
    core: Object.freeze({ materials: Object.freeze(core) })
  });
}
