import { join } from 'node:path';
import { isDeepStrictEqual as equal } from 'node:util';
import { isValidBase64 } from '../compatibility/base64.mjs';
import { mapParsedCleanRoomCard, parseCleanRoomCard } from '../compatibility/clean-room-card-mapper.mjs';
import { encodeEmbeddedV3OpeningPng } from '../compatibility/embedded-opening-export.mjs';
import { hostError } from './batch1-02-host-support.mjs';
import { encodeEmbeddedV2Png, exportOriginalCardPng } from './rph-0.2-card-codec.mjs';
import { readBoundFile } from './rph-0.2-real-host-files.mjs';

const unsupported = () => hostError('WORKSHOP_EXPORT_FORMAT', '仅支持将已导入的 v2 单开场作品私下另存为原格式。');
const unsupportedBundle = () => hostError('WORKSHOP_EXPORT_FORMAT', '仅支持私下另存能确认默认开场和完整原件的 v3 工程。');
const wrongSource = () => hostError('ST_IMPORT_SOURCE', '原格式留底与正式作品不一致，请核对导入来源。');
const stale = () => hostError('WORKSHOP_COPY_STALE', '底本或工作副本已变化，请重新读取。');
const otherEdit = () => hostError('WORKSHOP_EMBEDDED_EDIT', '原格式另存只支持修改默认开场正文，且须能原样带回。');

function singleOpening(card) {
  if (card?.format !== 'eleckoi.character-card' || card.version !== 2 || card.character?.show_opening !== true ||
      typeof card.character_openings !== 'string' || card.frontends?.projects?.length || card.library_assets?.length ||
      card.library_folders?.length) throw unsupported();
  const config = JSON.parse(card.character_openings);
  if (config?.enabled !== true || typeof config.characterId !== 'string' || !config.characterId.trim() ||
      Object.keys(config).some(key => !['characterId', 'enabled', 'openingMessages', 'defaultOpeningMessageId'].includes(key)) ||
      !Array.isArray(config.openingMessages) || config.openingMessages.length !== 1)
    throw unsupported();
  const [message] = config.openingMessages;
  if (typeof message?.id !== 'string' || !message.id.trim() || message.id !== config.defaultOpeningMessageId ||
      typeof message.title !== 'string' || Object.hasOwn(message, 'segments') || typeof message.content !== 'string' ||
      (message.variableVersionId !== undefined && typeof message.variableVersionId !== 'string') ||
      message.content !== card.character.opening) throw unsupported();
  return config;
}

function reconstruct(row, cover, native, current) {
  const retained = row.unmappedOriginal;
  if (retained?.encoding !== 'base64-json' || !isValidBase64(retained.data)) throw wrongSource();
  const stored = JSON.parse(Buffer.from(retained.data, 'base64').toString('utf8'));
  if (!stored?.card) throw wrongSource();
  const { card, extraPngPayloads } = stored;
  if (!equal(extraPngPayloads, []) || !equal(row.assets, [])) throw unsupported();
  const config = singleOpening(card);
  const { parsed } = encodeEmbeddedV2Png(cover, card);
  const mapped = mapParsedCleanRoomCard(parsed, { includeUnmappedOriginal: false });
  if (!equal(mapped.card, native.card) || !equal(mapped.agentAdaptationItems, row.agentAdaptationItems) ||
      !exportOriginalCardPng(cover, native.card).equals(native.pngBytes) ||
      !exportOriginalCardPng(cover, current.card).equals(current.pngBytes)) throw wrongSource();
  if (mapped.card.data.first_mes !== card.character.opening) throw unsupported();

  const text = current.card.data?.first_mes;
  const unchanged = mapped.card.data.first_mes === text;
  mapped.card.data.first_mes = text;
  if (!equal(mapped.card, current.card) || !equal(native.preset, current.preset)) throw otherEdit();
  if (unchanged) throw hostError('WORKSHOP_NO_CHANGES', '请先修改并保存默认开场。');
  if (typeof text !== 'string' || !text || text.trim() !== text) throw otherEdit();

  // Only the two verified mirrors belong to the default opening. In particular,
  // an older setting-library entry with the same ID need not contain this text.
  config.openingMessages[0].content = text;
  card.character_openings = JSON.stringify(config);
  card.character.opening = text;
  const output = encodeEmbeddedV2Png(cover, card);
  if (!equal(output.parsed.sourceCard, card) || !equal(mapParsedCleanRoomCard(output.parsed,
    { includeUnmappedOriginal: false }).card, current.card)) throw otherEdit();
  return output.bytes;
}

// Earlier imports have no per-opening state table. Only the registered native
// source, never an edited copy, can select that older projection.
function bundleProjection(mapped, registered) {
  if (!Object.hasOwn(registered.data.extensions, 'embedded_opening_states'))
    delete mapped.card.data.extensions.embedded_opening_states;
  return mapped.card;
}

async function reconstructBundle(row, cover, native, current, input, dir) {
  if (!isValidBase64(input.base64) || !input.base64) throw wrongSource();
  const bytes = Buffer.from(input.base64, 'base64');
  const parsed = parseCleanRoomCard(bytes);
  if (parsed.sourceCard?.version !== 3 || !parsed.cover.bytes.equals(cover) ||
      !equal(row.card, native.card) || native.card.data?.extensions?.embedded_character?.version !== 3 ||
      !exportOriginalCardPng(cover, native.card).equals(native.pngBytes) ||
      !exportOriginalCardPng(cover, current.card).equals(current.pngBytes)) throw wrongSource();

  const mapped = mapParsedCleanRoomCard(parsed);
  if (!equal(mapped.unmappedOriginal, row.unmappedOriginal) || !equal(mapped.agentAdaptationItems, row.agentAdaptationItems) ||
      !equal(mapped.assets.map(({ id, mimeType }) => ({ id, mimeType })), row.assets) ||
      !equal(bundleProjection(mapped, row.card), row.card)) throw wrongSource();
  if (parsed.original.data.first_mes !== row.card.data.first_mes) throw unsupportedBundle();

  const text = current.card.data.first_mes;
  const expected = { ...row.card, data: { ...row.card.data, first_mes: text } };
  if (!equal(expected, current.card) || !equal(native.preset, current.preset)) throw otherEdit();
  if (text === row.card.data.first_mes) throw hostError('WORKSHOP_NO_CHANGES', '请先修改并保存默认开场。');

  // Use only member IDs already checked by the original bundle reader. A valid
  // manifest for a different set of bytes is not evidence of this import.
  for (const asset of parsed.assets) {
    const parts = asset.id.split('/'), name = parts.pop();
    const stored = await readBoundFile(join(dir, 'assets', ...parts), name);
    if (!stored.equals(asset.bytes)) throw wrongSource();
  }
  const output = encodeEmbeddedV3OpeningPng(bytes, parsed, text);
  const verified = mapParsedCleanRoomCard(parseCleanRoomCard(output), { includeUnmappedOriginal: false });
  if (!equal(bundleProjection(verified, row.card), current.card)) throw otherEdit();
  return output;
}

async function exportImported({ input, current, persistenceRoot, readOriginal, stSourceStamp }, version) {
  const { scope, purpose, expectedRevision } = input;
  const imported = /^import-([a-f0-9-]{36})[.]png$/.exec(scope.workId);
  if (purpose !== 'private' || scope.runtimeId !== 'sillytavern' ||
      !imported || current.generation || current.card?.data?.extensions?.embedded_character?.version !== version)
    throw version === 3 ? unsupportedBundle() : unsupported();
  if (current.revision !== expectedRevision) throw stale();
  if (current.revision === 0) throw hostError('WORKSHOP_NO_CHANGES', '请先修改并保存默认开场。');
  if (!Number.isSafeInteger(current.revision) || current.revision < 1 || !current.stOrigin || !current.pngBytes) throw wrongSource();

  const before = await stSourceStamp(scope.workId);
  if (before.version != null || current.stOrigin !== before.origin) throw stale();
  const dir = join(persistenceRoot, 'card-imports', imported[1]);
  let bytes;
  try {
    const origin = JSON.parse(before.origin);
    const row = JSON.parse(await readBoundFile(dir, 'draft.json'));
    if (origin?.published !== null || !origin.native || !origin.retained || row?.importNative !== origin.native ||
        row.schema !== 'generic-card-import@0.2' || row.status !== 'committed' || !row.importedAt || row.createdAt ||
        row.importId !== imported[1] || row.workId !== scope.workId || row.runtimeId !== scope.runtimeId) throw wrongSource();
    const native = await readOriginal(scope);
    const cover = await readBoundFile(dir, 'cover.png');
    bytes = version === 3 ? await reconstructBundle(row, cover, native, current, input, dir) : reconstruct(row, cover, native, current);
  } catch (error) {
    if (version === 3) {
      if (error.code === 'CARD_EMBEDDED_FORMAT') throw unsupportedBundle();
      if (error.code === 'CARD_EMBEDDED_EDIT') throw otherEdit();
      if (error.code?.startsWith('ZIP_') || error.code === 'PORTABLE_ENCODING') throw wrongSource();
    }
    if (error instanceof SyntaxError || error.code === 'ENOENT' || error.code?.startsWith('CARD_')) throw wrongSource();
    throw error;
  }
  if (!equal(before, await stSourceStamp(scope.workId))) throw stale();
  return bytes;
}

export async function exportEmbeddedWorkshopPng(options) {
  if (options.input.format !== 'embedded-v2-png') throw unsupported();
  return exportImported(options, 2);
}

export async function exportEmbeddedV3WorkshopPng(options) {
  return exportImported(options, 3);
}
