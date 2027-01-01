import { createHash } from 'node:crypto';
import { isDeepStrictEqual as equal } from 'node:util';
import { crc32 } from 'node:zlib';
import { writeEmbeddedStoreZip } from './charx-and-portable-backup.mjs';
import { parseCleanRoomCard } from './clean-room-card-mapper.mjs';
import { createPngCardContainer } from './png-card-container.mjs';
import { readZip, utf8 } from './safe-zip-reader.mjs';

const partSize = 16 * 1024 * 1024, maxArchiveBytes = 96 * 1024 * 1024;
const marker = Buffer.from('eleckoi-bundle\0' + '1');
function unsupported() {
  throw Object.assign(new Error('无法确认原工程格式、附件或默认开场，已保留原稿。'), { code: 'CARD_EMBEDDED_FORMAT' });
}
function invalidEdit() {
  throw Object.assign(new Error('新开场无法原样写回工程，请核对正文。'), { code: 'CARD_EMBEDDED_EDIT' });
}
const png = createPngCardContainer({ crc32, readBytes: bytes => bytes, invalid: unsupported,
  maxChunkLength: 0x7fffffff, maxDimension: 0x7fffffff });
const json = value => Buffer.from(JSON.stringify(value));

function originalBundle(bytes, parsed) {
  const chunks = png.chunks(bytes);
  const start = chunks.findIndex(row => row.type === 'tEXt');
  if (start < 1 || !chunks[start].payload.equals(marker)) unsupported();
  // The generic reader retains only image chunks. Require exactly those bytes
  // before the marker: never discard a signature, second draft or private block.
  const cover = Buffer.concat([bytes.subarray(0, 8), ...chunks.slice(0, start).map(row => row.raw), chunks.at(-1).raw]);
  if (!cover.equals(parsed.cover.bytes)) unsupported();
  const parts = chunks.slice(start + 1, -1);
  if (!parts.length || parts.length > maxArchiveBytes / partSize || parts.some(({ type, payload }, i) =>
    type !== 'ekZa' || !payload.length || payload.length > partSize || i < parts.length - 1 && payload.length !== partSize)) unsupported();
  const archive = Buffer.concat(parts.map(row => row.payload));
  const entries = readZip(archive, { maxArchiveBytes }, false, true);
  const character = entries.at(-2), manifest = entries.at(-1);
  if (character?.id !== 'character.json' || manifest?.id !== 'manifest.json' ||
      !character.bytes.equals(json(parsed.sourceCard)) || !sameAssets(entries.slice(0, -2), parsed.assets)) unsupported();

  // The input was verified by parseCleanRoomCard, including the manifest digests.
  // Use its original rows; only the character member receives a new digest.
  const index = JSON.parse(utf8(manifest.bytes));
  if (!manifest.bytes.equals(json(index)) || index.format !== 'eleckoi.character-bundle' || index.version !== 1 ||
      Object.keys(index).length !== 3 || !Array.isArray(index.files) || index.files.length !== entries.length - 1 ||
      index.files.some((row, i) => row?.path !== entries[i].id || row.size !== entries[i].bytes.length ||
        typeof row.sha256 !== 'string' || Object.keys(row).length !== 3)) unsupported();
  // A STORE writer cannot retain archive comments, extra fields, directory
  // entries or alternate encodings. Admit only its exact, reversible layout.
  if (!archive.equals(writeEmbeddedStoreZip(entries))) unsupported();
  const prefix = bytes.subarray(0, parts[0].raw.byteOffset - bytes.byteOffset);
  return { entries, index, prefix, end: chunks.at(-1).raw };
}

function sameAssets(a, b) {
  return Array.isArray(a) && Array.isArray(b) && a.length === b.length &&
    a.every((entry, i) => entry.id === b[i].id && entry.bytes.equals(b[i].bytes));
}

function editDefault(card, text) {
  if (card?.format !== 'eleckoi.character-card' || card.version !== 3 || card.character?.show_opening !== true ||
      typeof card.character_openings !== 'string') unsupported();
  const config = JSON.parse(card.character_openings);
  if (config?.enabled !== true || !Array.isArray(config.openingMessages) || typeof config.characterId !== 'string' ||
      !config.characterId.trim() || Object.keys(config).length !== 4 || JSON.stringify(config) !== card.character_openings) unsupported();
  const ids = new Set();
  let selected;
  for (const message of config.openingMessages) {
    if (typeof message?.id !== 'string' || !message.id.trim() || ids.has(message.id) || typeof message.content !== 'string' ||
        typeof message.title !== 'string' || message.variableVersionId !== undefined && typeof message.variableVersionId !== 'string') unsupported();
    ids.add(message.id);
    if (message.id === config.defaultOpeningMessageId) selected = message;
  }
  if (!selected || Object.hasOwn(selected, 'segments') || selected.content !== card.character.opening ||
      !selected.content || selected.content.trim() !== selected.content) unsupported();
  if (typeof text !== 'string' || !text || text.trim() !== text || !text.isWellFormed() || text === selected.content) invalidEdit();
  selected.content = text;
  return { ...card, character_openings: JSON.stringify(config), character: { ...card.character, opening: text } };
}

/** parsed is the host-verified parseCleanRoomCard(bytes) for this selection. */
export function encodeEmbeddedV3OpeningPng(bytes, parsed, text) {
  if (!Buffer.isBuffer(bytes) || !parsed?.cover?.bytes || !equal(parsed.extraPayloads, [])) unsupported();
  const edited = editDefault(parsed.sourceCard, text);
  const { entries, index, prefix, end } = originalBundle(bytes, parsed);
  const character = entries.at(-2), row = index.files.at(-1);
  character.bytes = json(edited);
  row.size = character.bytes.length;
  row.sha256 = createHash('sha256').update(character.bytes).digest('hex');
  entries.at(-1).bytes = json(index);
  let archive;
  try { archive = writeEmbeddedStoreZip(entries); }
  catch (error) {
    if (error.code === 'ZIP_LIMIT') invalidEdit();
    throw error;
  }
  const output = [prefix];
  for (let offset = 0; offset < archive.length; offset += partSize)
    output.push(png.chunk('ekZa', archive.subarray(offset, offset + partSize)));
  output.push(end);
  const result = Buffer.concat(output);
  const verified = parseCleanRoomCard(result);
  if (!equal(verified.sourceCard, edited) || verified.original.data.first_mes !== text ||
      !verified.cover.bytes.equals(parsed.cover.bytes) || !sameAssets(verified.assets, parsed.assets)) invalidEdit();
  return result;
}
