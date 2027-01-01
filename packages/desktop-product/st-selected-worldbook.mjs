import { isDeepStrictEqual } from 'node:util';
import { convertWorldInfoToCharacterBook } from '../runtime-adapters/native-editing/card-collection-entry/st-original.mjs';
import { declaresCharacterFilter } from '../compatibility/st-compat/worldbook/character-filter.mjs';
import { uniqueMembers } from '../compatibility/st-compat/session-update-object-paths.mjs';
import { isValidBase64 } from '../compatibility/base64.mjs';
import { assertCardCredentialFree, parseCleanRoomCard } from '../compatibility/clean-room-card-mapper.mjs';
import { fields, hostError, object } from './batch1-02-host-support.mjs';
import { entryEnabled, primaryTerms, secondaryTerms, writeWorldbookFields } from './workshop-worldbook-fields.mjs';

const invalid = () => hostError('CARD_WORLDBOOK_INVALID', '请选择标准 ST JSON 卡和一本含唯一整数条目 ID 的有效 JSON 世界书');
const conflict = () => hostError('CARD_WORLDBOOK_CONFLICT', '此卡已有世界书或配套来源冲突，不能叠加或覆盖');
const hasJsonSuffix = name => name.toLowerCase().endsWith('.json');
const emptyBook = value => object(value) && Array.isArray(value.entries) && !value.entries.length &&
  Object.keys(value).every(key => key === 'entries' || key === 'extensions' && object(value.extensions) && !Object.keys(value.extensions).length);

// Check carrier names before the mapper flattens empty mirrors and loses their origin.
function checkSource(card, id) {
  const { data, spec, spec_version: version } = card;
  if (!object(data) || typeof data.name !== 'string' || !data.name.trim() ||
    !(spec === 'chara_card_v2' && version === '2.0' || spec === 'chara_card_v3' && version === '3.0') ||
    data.extensions !== undefined && !object(data.extensions)) throw invalid();
  for (const owner of [card, card.extensions, data, data.extensions]) {
    if (!object(owner)) continue;
    if (owner === card.extensions && Object.hasOwn(owner, 'world')) throw conflict();
    if (object(owner.source_metadata) && Object.hasOwn(owner.source_metadata, 'worldbook_files')) throw conflict();
    for (const key of Object.keys(owner)) {
      if (owner === data && key === 'character_book' && emptyBook(data.character_book)) continue;
      const name = key.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();
      if (/(?:^|_)(?:character_book|world_?book|lore_?book|world_?book_files)$/.test(name)) throw conflict();
    }
  }
  const world = data.extensions?.world;
  if (world !== undefined && (typeof world !== 'string' || !world.trim() ||
    (hasJsonSuffix(world) ? world : world + '.json') !== id)) throw conflict();
}

// Match st-compat/worldbook depthValue without rewriting the author's JSON.
function checkDepth(value) {
  if (value == null || typeof value === 'string' && !value.trim()) return;
  const depth = typeof value === 'string' && /^[0-9]+$/.test(value.trim()) ? Number(value) : value;
  if (!Number.isSafeInteger(depth) || depth < 0) throw invalid();
  return depth;
}

function checkScanDepth(source) {
  const snake = checkDepth(source.scan_depth), camel = checkDepth(source.scanDepth);
  if (snake !== undefined && camel !== undefined && snake !== camel) throw invalid();
}

function checkEntry(row, ids) {
  if (!object(row) || !Number.isSafeInteger(row.id) || ids.has(row.id) ||
    Object.hasOwn(row, 'uid') && row.uid !== row.id || typeof row.content !== 'string' ||
    row.extensions !== undefined && !object(row.extensions)) throw invalid();
  ids.add(row.id);
  const ext = row.extensions ?? {};
  checkScanDepth(row);
  checkScanDepth(ext);
  checkDepth(ext.depth ?? row.depth);
  const position = ext.position ?? row.position;
  if (position != null && ![0, 1, 2, 3, 4, 5, 6, '', 'before', 'after', 'before_char', 'after_char', 'at_depth', 'atDepth',
    'assistant_top', 'system_top', 'user_top', 'an_top', 'an_bottom', 'global_note', 'before_em', 'after_em'].includes(position)) throw invalid();
  if (![0, 1, 2, 'system', 'user', 'assistant'].includes(ext.role ?? row.role ?? 0) ||
    !Number.isFinite(row.insertion_order ?? row.order ?? 100)) throw invalid();
  // Check alias agreement using the editor's own rules; never persist its projection.
  const keys = primaryTerms(row), secondary = secondaryTerms(row), enabled = entryEnabled(row);
  writeWorldbookFields(row, { keys, secondary_keys: secondary, enabled });
  // These aliases affect the mapped draft, but the original ST book does not read them.
  if (row.keywords !== undefined || row.secondary_keys_list !== undefined || row.alwaysActive !== undefined) throw invalid();
  if (enabled !== (row.enabled !== false && !row.disable && !row.disabled) ||
    keys.length && row.keys == null && row.key == null ||
    secondary.length && row.secondary_keys == null && row.keysecondary == null ||
    row.constant !== undefined && typeof row.constant !== 'boolean' ||
    row.selective !== undefined && typeof row.selective !== 'boolean') throw invalid();
}

// The selector accepts both spellings. The ST converter reads camelCase only;
// a default in extensions would mask an explicit top-level false or zero.
const nativeAliases = [
  ['caseSensitive', 'case_sensitive'], ['matchWholeWords', 'match_whole_words'], ['scanDepth', 'scan_depth'],
  ['useProbability', 'use_probability'], ['useGroupScoring', 'use_group_scoring'], ['groupWeight', 'group_weight'],
  ['groupOverride', 'group_override'], ['ignoreBudget', 'ignore_budget'], ['selectiveLogic', 'selective_logic'],
  ['excludeRecursion', 'exclude_recursion'], ['preventRecursion', 'prevent_recursion'],
  ['delayUntilRecursion', 'delay_until_recursion'], ['matchPersonaDescription', 'match_persona_description'],
  ['matchCharacterDescription', 'match_character_description'], ['matchCharacterPersonality', 'match_character_personality'],
  ['matchCharacterDepthPrompt', 'match_character_depth_prompt'], ['matchScenario', 'match_scenario'],
  ['matchCreatorNotes', 'match_creator_notes'], ['displayIndex', 'display_index'],
];

function nativeEntry(slot, row) {
  if (!object(row) || !Number.isSafeInteger(row.uid) || row.uid < 0 || String(row.uid) !== slot ||
    ['id', 'keys', 'secondary_keys', 'enabled', 'insertion_order', 'sourceBook'].some(key => Object.hasOwn(row, key)) ||
    !Array.isArray(row.key) || !Array.isArray(row.keysecondary) || typeof row.disable !== 'boolean' ||
    !Number.isFinite(row.order) || ![0, 1, 4].includes(row.position) ||
    row.extensions !== undefined && !object(row.extensions)) throw invalid();
  // Do not turn a conditional entry into an unconditional one.
  if (row.vectorized || declaresCharacterFilter(row) ||
    [row.triggers, row.characterFilterNames, row.characterFilterTags].some(list =>
      list !== undefined && (!Array.isArray(list) || list.length))) throw invalid();
  const native = { ...row };
  for (const [field, alias] of nativeAliases) {
    if (!Object.hasOwn(row, alias)) continue;
    if (Object.hasOwn(row, field) && row[field] !== row[alias]) throw invalid();
    native[field] = row[alias];
  }
  for (const key of ['caseSensitive', 'matchWholeWords', 'useGroupScoring']) {
    if (native[key] != null && typeof native[key] !== 'boolean') throw invalid();
  }
  for (const key of ['use_regex', 'useProbability', 'groupOverride', 'ignoreBudget', 'excludeRecursion', 'preventRecursion',
    'matchPersonaDescription', 'matchCharacterDescription', 'matchCharacterPersonality', 'matchCharacterDepthPrompt',
    'matchScenario', 'matchCreatorNotes']) {
    if (native[key] !== undefined && typeof native[key] !== 'boolean') throw invalid();
  }
  if (native.probability != null && !Number.isFinite(native.probability) ||
    native.group !== undefined && typeof native.group !== 'string' ||
    native.groupWeight != null && (!Number.isFinite(native.groupWeight) || native.groupWeight <= 0) ||
    native.selectiveLogic !== undefined && ![0, 1, 2, 3].includes(native.selectiveLogic)) throw invalid();
  return native;
}

function characterBookEntries(book, text) {
  if (Object.hasOwn(book, 'originalData') || !uniqueMembers(text, book)) throw invalid();
  const native = Object.create(null);
  for (const [slot, row] of Object.entries(book.entries)) native[slot] = nativeEntry(slot, row);
  const { entries } = convertWorldInfoToCharacterBook(book.name, native);
  return entries.map(entry => {
    const row = book.entries[entry.id];
    // ST serializes its result as JSON. Omit absent optional properties here
    // too, before the in-memory card is passed to other readers.
    for (const part of [entry, entry.extensions]) {
      for (const key of Object.keys(part)) if (part[key] === undefined) delete part[key];
    }
    // The converter defaults both absence and null to false. Only the
    // author's own false opts out of the book's group scoring.
    if (native[entry.id].useGroupScoring === null) entry.extensions.use_group_scoring = null;
    if (!Object.hasOwn(native[entry.id], 'useGroupScoring') && !Object.hasOwn(row.extensions ?? {}, 'use_group_scoring')) {
      delete entry.extensions.use_group_scoring;
    }
    for (const [key, value] of Object.entries(row.extensions ?? {})) {
      if (!isDeepStrictEqual(value, entry.extensions[key])) throw invalid();
    }
    // Numeric position now lives in extensions.position. Preserve the author's
    // other fields and the original aliases synchronized by writeWorldbookFields.
    return { ...row, ...entry, use_regex: row.use_regex ?? entry.use_regex };
  });
}

function decodeBook({ id, base64 }) {
  if (typeof id !== 'string' || id.trim() !== id || !hasJsonSuffix(id) || !id.slice(0, -5).trim() ||
    /[\\/:*?"<>|\x00-\x1f]/.test(id) || !isValidBase64(base64)) throw invalid();
  const bytes = Buffer.from(base64, 'base64');
  if (bytes.toString('base64') !== base64) throw invalid();
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  const book = JSON.parse(text);
  assertCardCredentialFree(book);
  if (object(book?.entries)) book.entries = characterBookEntries(book, text);
  if (!object(book) || !Array.isArray(book.entries) || !book.entries.length ||
    book.extensions !== undefined && !object(book.extensions)) throw invalid();
  checkScanDepth(book);
  if (book.token_budget != null && (!Number.isSafeInteger(book.token_budget) || book.token_budget < 0)) throw invalid();
  if (book.recursiveScanning !== undefined && book.recursive_scanning !== undefined &&
    book.recursiveScanning !== book.recursive_scanning) throw invalid();
  for (const key of ['recursive_scanning', 'recursiveScanning']) {
    if (book[key] !== undefined && typeof book[key] !== 'boolean') throw invalid();
  }
  const ids = new Set();
  for (const row of book.entries) checkEntry(row, ids);
  return book;
}

export function prepareStWorldbookImport(input) {
  try {
    fields(input.stWorldbook, ['id', 'base64'], 'CARD_WORLDBOOK_INVALID');
    const { id } = input.stWorldbook;
    const book = decodeBook(input.stWorldbook);
    if (input.payload instanceof Uint8Array) throw invalid();
    const parsed = parseCleanRoomCard(input.payload);
    const originalCard = parsed.original;
    checkSource(originalCard, id);
    const data = { ...originalCard.data, character_book: book };
    if (data.extensions?.world !== undefined) {
      data.extensions = { ...data.extensions };
      delete data.extensions.world;
    }
    return { parsed: { ...parsed, original: { ...originalCard, data } }, originalCard,
      stWorldbook: { id, entryCount: book.entries.length } };
  } catch (error) {
    if (error.code === 'CARD_WORLDBOOK_CONFLICT' || error.code === 'CARD_CREDENTIAL') throw error;
    throw invalid();
  }
}
