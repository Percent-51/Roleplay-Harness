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
