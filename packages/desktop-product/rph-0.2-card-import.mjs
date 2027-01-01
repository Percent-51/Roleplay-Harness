import { inspectStScriptDomains } from './st-panel-declarations.mjs';
import { recommendDirectPlay } from '../card-upgrade-workflow/index.mjs';
import * as fs from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { crc32, deflateSync } from 'node:zlib';
import { assertCardCredentialFree, mapParsedCleanRoomCard, parseCleanRoomCard } from '../compatibility/clean-room-card-mapper.mjs';
import { localWorldbookCounts } from '../compatibility/local-worldbook.mjs';
import { readEmbeddedProject } from '../compatibility/embedded-character.mjs';
import { createPngCardContainer } from '../compatibility/png-card-container.mjs';
import { declaredExternalWorldbooks } from '../compatibility/external-worldbooks.mjs';
import { importCharx, rebuildCharxSource } from '../compatibility/charx-and-portable-backup.mjs';
import { createAtomicJsonFile, fields, hostError } from './batch1-02-host-support.mjs';
import { checkedPath, leaf, readBoundFile, withBoundFile } from './rph-0.2-real-host-files.mjs';
import { stFileIdentity } from './rph-0.2-card-working-copy.mjs';
import { exportOriginalCardPng, importOriginalCardPng } from './rph-0.2-card-codec.mjs';
import { createTestWorkVisibility02 } from './rph-0.2-test-works.mjs';
import { isDeepStrictEqual } from 'node:util';
import { isValidBase64 } from '../compatibility/base64.mjs';
import { projectDependencyHealth } from '../agent-tavern-runtime/dependency-health.mjs';
import { prepareStWorldbookImport } from './st-selected-worldbook.mjs';
import { atBackupDraft, atCarrier, checkAtBackup, createAtStateReview, importedAuthorState, previewAtBackup, readAtBackup } from './at-card-import.mjs';

export const CARD_IMPORT_ENDPOINT_02 = '/api/rph-0.2/card-import';

// 导入时先保留原作玩法。工坊对未来改造的分析不改变本次开局。
export function recommendImportedCard(original) {
  const source = original?.data ?? original?.character ?? original;
  const counts = source && localWorldbookCounts(source, assertCardCredentialFree);
  // The recommendation reader accepts data or a bare card, not a character wrapper.
  const input = counts && original.data == null && original.character != null ? { ...original, data: source } : original;
  const recommendation = recommendDirectPlay(input);
  if (counts) {
    recommendation.preview.worldbookEntries = counts.total;
    recommendation.features.worldbookEntries = counts.enabled;
  }
  if (recommendation.runtimeId === 'sillytavern') return recommendation;
  return { ...recommendation, runtimeId: 'sillytavern',
    reason: '推荐先用 ST 体验原作的开场和设定。',
    compatibility: '也可选择 AT 增强版（Beta）。查阅设定和结算可能增加模型调用。' };
}

export function blankCover() {
  const chunk = (type, data) => {
    const b = Buffer.alloc(data.length + 12); b.writeUInt32BE(data.length); b.write(type, 4); data.copy(b, 8);
    b.writeUInt32BE(crc32(b.subarray(4, -4)), b.length - 4); return b;
  };
  const h = Buffer.alloc(13); h.writeUInt32BE(1); h.writeUInt32BE(1, 4); h[8] = 8; h[9] = 6;
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]), chunk('IHDR', h), chunk('IDAT', deflateSync(Buffer.from([0,0,0,0,0]))), chunk('IEND', Buffer.alloc(0))]);
}
const identifier = id => {
  if (!/^[a-f0-9-]{36}$/.test(id ?? '')) throw hostError('CARD_IMPORT_ID', '导入草稿身份无效');
  return id;
};

// The extra image is owned by the import, not by the author's CHARX.
function stImportCoverId(attachments) {
  const used = new Set(attachments.map(asset => asset.id.split('/', 1)[0].toLowerCase()));
  if (!used.has('cover.png')) return 'cover.png';
  let name = 'import-cover.png';
  for (let n = 2; used.has(name); n++) name = 'import-cover-' + n + '.png';
  return name;
}

function invalidImportCover() {
  throw hostError('BACKUP_STRUCTURE', '备份中的导入封面与作品资源不符');
}
const importCoverPng = createPngCardContainer({ crc32, readBytes: bytes => Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes),
  maxChunkLength: Infinity, maxDimension: 0x7fffffff, invalid: invalidImportCover });

function stImportImages(work, imported) {
  const assets = work.assets ?? [], draft = work.preferences?.importDraft ?? {};
  if (!Object.hasOwn(draft, 'coverAssetId')) {
    // Legacy lists can consist entirely of author attachments, including the first image.
    const image = assets.find(asset => asset.id === 'cover.png' || asset.id === 'st-card.png')
      ?? assets.find(asset => asset.mimeType === 'image/png');
    return { cover: image?.bytes ?? blankCover(), attachments: assets };
  }
  const [image, ...attachments] = assets;
  if (!imported || !image || image.id !== draft.coverAssetId || image.id !== stImportCoverId(attachments) ||
      image.mimeType !== 'image/png' || !(image.bytes instanceof Uint8Array)) invalidImportCover();
  importCoverPng.chunks(image.bytes);
  return { cover: image.bytes, attachments };
}

// The ZIP types resources by filename. An embedded v3 portrait can have no
// suffix; the importer gets its type from the original bundle instead.
export function stImportAttachmentIndex(work, attachments, current) {
  const index = attachments.map(({ id, mimeType }) => ({ id, mimeType }));
  if (work.card.data?.extensions?.embedded_character?.version !== 3 || isDeepStrictEqual(index, current)) return index;
  const candidate = row => row.mimeType === 'application/octet-stream' &&
    row.id.startsWith('portraits/') && !row.id.split('/').at(-1).includes('.');
  if (!index.some(candidate)) return index;
  const source = work.preferences?.importDraft?.unmappedOriginal;
  if (source?.encoding !== 'base64-json' || !isValidBase64(source.data)) return index;
  let original;
  try { original = JSON.parse(Buffer.from(source.data, 'base64').toString('utf8'))?.card; }
  catch (error) { if (error instanceof SyntaxError) return index; throw error; }
  if (original?.format !== 'eleckoi.character-card' || original.version !== 3 || !Array.isArray(original.assets)) return index;
  const portraits = new Map();
  for (const row of original.assets) {
    const id = row?.data?.file;
    portraits.set(id, portraits.has(id) ? null : row);
  }
  for (const [position, row] of index.entries()) {
    if (!candidate(row)) continue;
    const declaration = portraits.get(row.id), { bytes } = attachments[position];
    if (declaration?.media_type !== 'image/png' || declaration.bytes !== bytes.length) continue;
    try { importCoverPng.chunks(bytes); }
    catch (error) { if (error.code === 'BACKUP_STRUCTURE') continue; throw error; }
    row.mimeType = 'image/png';
  }
  return index;
}

function retainedJson(value) {
  if (value?.encoding !== 'base64-json' || !isValidBase64(value.data)) return;
  try { return JSON.parse(Buffer.from(value.data, 'base64').toString('utf8')); }
  catch (error) { if (!(error instanceof SyntaxError)) throw error; }
}

// A self-consistent ZIP can still omit a file required by the selected project.
// The original selection is authoritative even when both derived indexes are gone.
export function checkStImportProject(work, attachments, original = retainedJson(work.preferences?.importDraft?.unmappedOriginal)?.card) {
  if (original?.format !== 'eleckoi.character-card' || original.version !== 3 ||
      original.frontends?.selectedProjectId == null || original.frontends.selectedProjectId === '') return;
  const draft = work.preferences.importDraft;
  const records = Array.isArray(draft.agentAdaptationItems)
    ? draft.agentAdaptationItems.filter(row => row?.kind === 'embedded-character') : [];
  const mapped = work.card.data?.extensions?.embedded_character;
  const profile = retainedJson(records[0]?.original);
  const invalid = () => hostError('BACKUP_STRUCTURE', '备份中所选前端工程的入口、索引或附件与导入留底不符');
  if (records.length !== 1 || profile?.version !== 3 || mapped?.version !== 3 ||
      !mapped.project || !isDeepStrictEqual(mapped.project, profile.project)) throw invalid();
  const files = new Map(attachments.map(file => [file.id, file]));
  if (files.size !== attachments.length) throw invalid();
  let project;
  try { project = readEmbeddedProject(original.frontends, files, { selectedOnly: true }); }
  catch (error) {
    if (error.code === 'CARD_EMBEDDED' || error.code === 'PORTABLE_ENCODING' || error instanceof SyntaxError || error instanceof TypeError)
      throw invalid();
    throw error;
  }
  if (!isDeepStrictEqual(project, mapped.project)) throw invalid();
}

// A legacy chat has no source manifest. Reuse only an intact, identical import;
// neither a generated blank cover nor a copy of the staging directory proves that.
async function sameImportedSource(dir, importId, row, work, cover, attachments) {
  const draft = work.preferences?.importDraft;
  if (row?.importId !== importId || row.runtimeId !== 'sillytavern' ||
      draft?.unmappedOriginal?.encoding !== 'base64-json' || !draft.unmappedOriginal.data ||
      !Array.isArray(draft.agentAdaptationItems) || !work.assets?.some(a => a.mimeType === 'image/png') ||
      !isDeepStrictEqual(row.card, work.card) || !isDeepStrictEqual(row.unmappedOriginal, draft.unmappedOriginal) ||
      !isDeepStrictEqual(row.originalCard, draft.originalCard) || !isDeepStrictEqual(row.agentAdaptationItems, draft.agentAdaptationItems) ||
      !isDeepStrictEqual(row.assets, stImportAttachmentIndex(work, attachments, row.assets))) return false;
  try {
    if (!(await readBoundFile(dir, 'cover.png')).equals(cover)) return false;
    for (const { id, bytes } of attachments) {
      const parts = id.split('/').map(leaf), file = parts.pop();
      if (!(await readBoundFile(join(dir, 'assets', ...parts), file)).equals(bytes)) return false;
    }
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return false;
    throw error;
  }
  return true;
}

/** 恢复备份中的完整卡片，避免再走一次显示映射。 */
export async function restoreStCardWork02({ work, stCharactersRoot, root, onConflict = 'report', allowExisting = false, inspectOnly = false }) {
  const sourceId = leaf(work.id), imported = /^import-([a-f0-9-]{36})\.png$/.exec(sourceId);
  const card = parseCleanRoomCard(work.card).original;
  const { cover, attachments } = stImportImages(work, imported);
  if (imported) checkStImportProject(work, attachments);
  let workId = /\.(png|json)$/i.test(sourceId) ? sourceId : `${sourceId}.png`;
  const nativeBytes = /\.png$/i.test(workId) ? exportOriginalCardPng(cover, card) : Buffer.from(JSON.stringify(card));
  let existingCard = false, retainedImport, currentDraft;
  for (let number = 0; ; number++) {
    const target = await checkedPath(join(stCharactersRoot, workId));
    let nativeExists = false, draftExists = false;
    try { await fs.lstat(target); nativeExists = true; }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    retainedImport = /^import-([a-f0-9-]{36})\.png$/.exec(workId);
    if (retainedImport) {
      const dir = await checkedPath(join(root, retainedImport[1]));
      try { await fs.lstat(dir); draftExists = true; }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
      currentDraft = await createAtomicJsonFile({ file: join(dir, 'draft.json') }).read();
    }
    if (!nativeExists && !draftExists) break;
    if (allowExisting) {
      if (nativeExists) {
        const bytes = await readBoundFile(stCharactersRoot, workId);
        const existing = /\.png$/i.test(workId) ? importOriginalCardPng(bytes) : JSON.parse(bytes.toString('utf8'));
        if (!isDeepStrictEqual(existing, card)) throw hostError('BACKUP_CONFLICT', '恢复作品与当前原卡内容不同，不能覆盖');
        if (draftExists && (currentDraft?.workId !== workId || currentDraft.status !== 'committed'))
          throw hostError('BACKUP_CONFLICT', '导入作品草稿尚未完成，恢复不覆写');
        if (retainedImport && (!draftExists || !bytes.equals(nativeBytes) ||
            !await sameImportedSource(join(root, retainedImport[1]), retainedImport[1], currentDraft, work, cover, attachments)))
          throw hostError('BACKUP_CONFLICT', '无法确认导入底本、封面和附件与现有作品一致，未挂入旧存档');
        existingCard = true; break;
      }
      throw hostError('BACKUP_CONFLICT', '导入作品草稿已存在，恢复原会话不覆写');
    }
    if (onConflict !== 'copy') throw hostError('BACKUP_CONFLICT', '作品库已有同名原卡或导入草稿，恢复不覆写');
    workId = imported ? `import-${randomUUID()}.png`
      : sourceId.replace(/\.(png|json)$/i, '') + `-copy-${number + 1}` + (/\.json$/i.test(sourceId) ? '.json' : '.png');
  }
  if (inspectOnly) return;
  const temporary = await checkedPath(join(stCharactersRoot, `.restore-${randomUUID()}.tmp`));
  let handle, created = false;
  try {
    if (!existingCard) {
      handle = await fs.open(temporary, 'wx', 0o600); created = true;
      await handle.writeFile(nativeBytes); await handle.sync(); await handle.close(); handle = undefined;
    }
    if (retainedImport && !currentDraft) {
      const importId = retainedImport[1], dir = await checkedPath(join(root, importId));
      const record = createAtomicJsonFile({ file: join(dir, 'draft.json') });
      await fs.mkdir(root, { recursive: true });
      try { await fs.mkdir(dir); }
      catch (cause) {
        if (cause.code !== 'EEXIST') throw cause;
        throw Object.assign(hostError('BACKUP_CONFLICT', '导入作品草稿已被其他操作占用，恢复不覆写'), { cause });
      }
      await fs.writeFile(join(dir, 'cover.png'), cover, { flag: 'wx', mode: 0o600 });
      for (const asset of attachments) {
        const target = await checkedPath(join(dir, 'assets', ...asset.id.split('/')));
        await fs.mkdir(join(target, '..'), { recursive: true });
        await fs.writeFile(target, asset.bytes, { flag: 'wx', mode: 0o600 });
      }
      const retained = work.preferences?.importDraft ?? {};
      const row = { schema: 'generic-card-import@0.2', importId, runtimeId: 'sillytavern', workId,
        status: 'committed', card, unmappedOriginal: retained.unmappedOriginal ?? {
          encoding: 'base64-json', data: Buffer.from(JSON.stringify({ card })).toString('base64') },
        agentAdaptationItems: retained.agentAdaptationItems ?? [],
        ...(retained.originalCard ? { originalCard: retained.originalCard } : {}),
        assets: stImportAttachmentIndex(work, attachments) };
      await record.change(current => {
        if (current) throw hostError('BACKUP_CONFLICT', '导入作品草稿已存在，恢复不覆写');
        return { value: row, result: true };
      });
    }
    if (!existingCard) {
      // 已完成的暂存文件以排他硬链接发布，不暴露半写 PNG，也不替换现役卡。
      try { await fs.link(temporary, await checkedPath(join(stCharactersRoot, workId))); }
      catch (cause) {
        if (cause.code !== 'EEXIST') throw cause;
        throw Object.assign(hostError('BACKUP_CONFLICT', '作品库已被其他操作写入同名卡，恢复不覆写'), { cause });
      }
    }
  } catch (error) {
    if (handle) { try { await handle.close(); } catch (closeError) { error.closeError = closeError; } handle = undefined; }
    if (created) { try { await fs.rm(temporary); } catch (cleanupError) { error.cleanupError = cleanupError; } created = false; }
    throw error;
  } finally {
    await handle?.close();
    if (created) await fs.rm(temporary);
  }
  const restored = await readBoundFile(stCharactersRoot, workId);
  const readback = /\.png$/i.test(workId) ? importOriginalCardPng(restored) : JSON.parse(restored.toString('utf8'));
  if (!isDeepStrictEqual(readback, card)) throw hostError('CARD_IMPORT_READBACK', '恢复作品库回读不一致');
  return { sourceId, workId, runtimeId: 'sillytavern', copied: sourceId !== workId };
}
/** Pending draft is durable before the selected original library write; omitted runtime keeps ST. */
export function createCardImporter02({ root, stCharactersRoot, assertAccess, agentCardLibrary, adoptAgentCard }) {
  const ports = new Map();
  const visibility = createTestWorkVisibility02({ root: join(root, '..') });
  const agentAvailable=typeof agentCardLibrary?.importCard==='function'&&typeof adoptAgentCard==='function';
  const stateReview = agentAvailable ? createAtStateReview() : undefined;
  const receipt = row => ({ importId: row.importId, runtimeId: row.runtimeId, workId: row.workId, status: row.status,
    ...(row.status === 'committed' && row.atAuthorState && { atAuthorState: structuredClone(row.atAuthorState) }),
    ...(row.stWorldbook ? { stWorldbook: row.stWorldbook } : {}),
    ...(row.dependencyHealth ? { dependencyHealth: structuredClone(row.dependencyHealth) } : {}),
    ...(row.fieldDiagnostics ? { fieldDiagnostics: row.fieldDiagnostics } : {}),
    ...(row.importWarnings?.length ? { importWarnings: row.importWarnings.map(warning =>
      warning.code === 'CARD_WORLDBOOK_MISSING' && typeof warning.file === 'string'
        ? { ...warning, name: warning.file.replace(/\.json$/i, '') } : warning) } : {}),
    title: row.nativeCard ? row.card.title : row.card.data.name,
    agentAdaptationItems: row.agentAdaptationItems.map(({ id, kind, reason, target }) => ({ id, kind, reason, target })),
    adaptationItems: row.agentAdaptationItems.map(({ id, kind, reason, target }) => ({ id, kind, reason, target })) });
  const load = async importId => {
    identifier(importId); const dir = await checkedPath(join(root, importId));
    const row = JSON.parse((await readBoundFile(dir, 'draft.json')).toString('utf8'));
    if (row.importId !== importId || !['sillytavern','agent-tavern'].includes(row.runtimeId)) throw hostError('CARD_IMPORT_DRAFT', '导入草稿内容无效');
    return { dir, row };
  };
  return {
    runtimeChoices:[{runtimeId:'sillytavern',label:'用 SillyTavern 开玩',formats:['json','png','charx']},
      ...(agentAvailable?agentCardLibrary.importChoices:[])],
    async readCreationReceipt({ importId, operationId, runtimeId, workId }) {
      let row;
      try { ({ row } = await load(importId)); }
      catch (error) { if (error.code === 'ENOENT') return; throw error; }
      if (row.status !== 'committed' || row.runtimeId !== runtimeId || row.workId !== workId ||
          row.creation?.operationId !== operationId || typeof row.creation.title !== 'string') return;
      // Only the title can change in the working draft; report the original delivery.
      return { ...receipt(row), title: row.creation.title };
    },
    async atRuleSource({ scope, card, pngBytes }) {
      const imported = /^import-([a-f0-9-]{36})\.png$/.exec(scope.workId);
      if (imported) {
        const { dir, row } = await load(imported[1]);
        if (row.workId !== scope.workId || row.runtimeId !== 'sillytavern' || row.status !== 'committed')
          throw hostError('ST_IMPORT_SOURCE', '原卡导入记录不完整，请重新核对来源');
        if (row.assets?.length) {
          const assets = [];
          for (const asset of row.assets) {
            const parts = asset.id.split('/').map(leaf), name = parts.pop();
            assets.push({ id: asset.id, bytes: await readBoundFile(join(dir, 'assets', ...parts), name) });
          }
          return { format: 'charx', input: rebuildCharxSource(card, assets), cover: await readBoundFile(dir, 'cover.png') };
        }
      }
      // A PNG may still contain another payload under a nonstandard keyword. Use only its image.
      return { format: 'json', input: card, ...(pngBytes && { cover: parseCleanRoomCard(pngBytes).cover.bytes }) };
    },
    async readCustomUiBinding(target) {
      const match = target?.runtimeId === 'sillytavern' && /^import-([a-f0-9-]{36})\.png$/.exec(target.workId ?? '');
      if (!match) return undefined;
      assertAccess('card-import', target); const { row } = await load(match[1]);
      return { cardRevision: `draft-${row.draftVersion ?? 0}`,
        surfaces: structuredClone(row.card.data.extensions?.custom_ui ?? row.mappedCustomUiSurfaces ?? []),
        displayRules: structuredClone(row.card.data.extensions?.regex_scripts ?? []) };
    },
    async snapshotWorks(onlyWorkId, runtimeId) {
      assertAccess('backup', { runtimeId: 'sillytavern' });
      let entries; try { entries = await fs.readdir(await checkedPath(root)); } catch (error) { if (error.code === 'ENOENT') return []; throw error; }
      const works = [];
      for (const id of entries) {
        // AT uses the import ID; ST stores its PNG name. A broken, unrelated
        // draft must not prevent backing up a healthy work.
        if (onlyWorkId !== undefined && onlyWorkId !== id && onlyWorkId !== `import-${id}.png`) continue;
        const { dir, row } = await load(id);
        if (row.status !== 'committed' || (onlyWorkId !== undefined && row.workId !== onlyWorkId) || (runtimeId && row.runtimeId !== runtimeId)
          || !(await visibility.filter([row])).length) continue;
        const st = row.runtimeId === 'sillytavern', attachments = row.assets ?? [];
        if (st && row.workId !== `import-${id}.png`) invalidImportCover();
        let coverId = 'cover.png';
        if (st) coverId = stImportCoverId(attachments);
        else while (attachments.some(asset => asset.id === coverId)) coverId = 'import-' + coverId;
        const assets = [{ id: coverId, ...(st && { mimeType: 'image/png' }), bytes: await readBoundFile(dir, 'cover.png') }];
        for (const asset of attachments) assets.push({ ...asset, bytes: await readBoundFile(join(dir, 'assets', ...asset.id.split('/').slice(0, -1)), asset.id.split('/').at(-1)) });
        works.push({ id: row.workId, card: row.runtimeId==='agent-tavern'?agentCardLibrary.readWork(row.workId).pack:row.card,
          preferences: { ...(row.runtimeId==='agent-tavern'?{runtimeId:row.runtimeId}:{}),importDraft: { unmappedOriginal: row.unmappedOriginal,
          ...(st && { coverAssetId: coverId }),
          agentAdaptationItems: row.agentAdaptationItems, ...(row.originalCard ? { originalCard: row.originalCard } : {}) } }, assets });
      }
      return works;
    },
    getDraftPort(target) {
      const match = target?.runtimeId === 'sillytavern' && /^import-([a-f0-9-]{36})\.png$/.exec(target.workId ?? '');
      if (!match) return undefined;
      const importId = match[1];
      if (!ports.has(importId)) {
        const validate = proposal => {
          if (!Array.isArray(proposal?.changes) || !proposal.changes.length || proposal.overwriteOriginal || proposal.target === 'original' ||
            proposal.changes.some(change => ['unmappedOriginal', 'agentAdaptationItems', '__proto__', 'constructor', 'prototype'].includes(change.id)))
            throw hostError('CARD_IMPORT_DRAFT', '只能修改卡片工作草稿，原件留存区不可覆写');
        };
        ports.set(importId, Object.freeze({ isCurrent: () => true, validateChanges: validate,
          async readCard() {
            assertAccess('card-import', target); const { row } = await load(importId);
            return { fields: { ...structuredClone(row.card.data), unmappedOriginal: row.unmappedOriginal, agentAdaptationItems: row.agentAdaptationItems },
              revision: row.draftVersion ?? 0, draftOnly: true };
          },
          async applyChanges(proposal) {
            validate(proposal); assertAccess('card-import', target); const { dir } = await load(importId);
            const record = createAtomicJsonFile({ file: join(dir, 'draft.json') });
            return record.change(row => {
              assertAccess('card-import', target); const card = structuredClone(row.card);
              for (const change of proposal.changes) {
                if (change.delete) delete card.data[change.id]; else card.data[change.id] = structuredClone(change.value);
              }
              parseCleanRoomCard(card); const draftVersion = (row.draftVersion ?? 0) + 1;
              return { value: { ...row, card, draftVersion }, result: { draftOnly: true, draftVersion } };
            });
          },
        }));
      }
      return ports.get(importId);
    },
    async invoke(method, input, approvedRules, { workshopCreation = false, creationOperation } = {}) {
      const runtimeId=method==='import'?input.runtimeId??'sillytavern':'sillytavern';
      if(!['sillytavern','agent-tavern'].includes(runtimeId))throw hostError('CARD_RUNTIME_SELECTION','请选择已部署的导入运行系统');
      assertAccess('card-import', { runtimeId });
      const selectingBook = Object.hasOwn(input, 'stWorldbook');
      if (selectingBook && (method !== 'import' || input.runtimeId !== 'sillytavern' || input.format !== 'json' ||
        workshopCreation || input.payload === undefined || Object.hasOwn(input, 'base64')))
        throw hostError('CARD_WORLDBOOK_INVALID', '仅在导入 ST JSON 角色卡时可明确选择一本配套书');
      if (selectingBook && (Object.hasOwn(input, 'files') || Object.hasOwn(input, 'sourceMetadata')))
        throw hostError('CARD_WORLDBOOK_CONFLICT', '请选择唯一的配套世界书来源');
      if (method === 'read') {
        fields(input, ['importId']); const { row } = await load(input.importId);assertAccess('card-import',{runtimeId:row.runtimeId,workId:row.workId});
        return { ...receipt(row), card: row.card, unmappedOriginal: row.unmappedOriginal, agentAdaptationItems: row.agentAdaptationItems,
          ...(row.originalCard ? { originalCard: row.originalCard } : {}), assets: row.assets ?? [],
          ...(row.workshopSemantics !== undefined ? { workshopSemantics: row.workshopSemantics } : {}),
          ...(row.authorState !== undefined ? { authorState: row.authorState } : {}) };
      }
      if (method === 'cover') {
        fields(input, ['importId']); const { dir,row } = await load(input.importId);assertAccess('card-import',{runtimeId:row.runtimeId,workId:row.workId});
        return { mimeType: 'image/png', base64: (await readBoundFile(dir, 'cover.png')).toString('base64') };
      }
      if (method !== 'import' && method !== 'preflight') throw hostError('CARD_IMPORT_METHOD', '导入操作无效');
      fields(input, method === 'preflight' ? ['format','payload','base64'] : ['format', 'payload', 'base64','runtimeId',
        ...(selectingBook ? ['stWorldbook'] : []),
        ...(runtimeId === 'agent-tavern' ? ['workshopSemantics', 'authorState', 'atAuthorStateReview', 'sourceMetadata', 'files'] : [])]);
      if(runtimeId==='agent-tavern'&&!agentAvailable)throw hostError('AGENT_CARD_LIBRARY_REQUIRED','本实例尚未接入Agent-Tavern持久导入');
      if (!['json', 'png', 'charx'].includes(input.format) || (input.format === 'json' ? input.payload === undefined || input.base64 !== undefined
        : !input.base64 || input.payload !== undefined || !isValidBase64(input.base64))) throw hostError('CARD_IMPORT_INPUT', '请选择通用角色卡 JSON、PNG 或开放卡包');
      const source = input.format === 'json' ? input.payload : Buffer.from(input.base64, 'base64');
      const selected = selectingBook ? prepareStWorldbookImport(input) : undefined;
      if (selected && atCarrier.accepts(selected.originalCard))
        throw hostError('CARD_PAYLOAD_CONFLICT', '文件同时声明了多份作品正文，请分别导出后导入');
      const parsed = input.format === 'charx' ? null : selected?.parsed ?? parseCleanRoomCard(source, { importCover: blankCover, alternate: atCarrier });
      const backup = parsed?.alternate ? readAtBackup(parsed, input.format) : undefined;
      const intake = backup?.pack ?? parsed?.importBytes ?? source;
      if (method === 'preflight') {
        if (backup) return previewAtBackup(backup);
        const original = input.format === 'charx' ? importCharx(source).originalCard : parsed.original;
        const recommendation = recommendImportedCard(original);
        if (parsed?.pngSelection) {
          recommendation.preview.pngSelection = {
            count: parsed.extraPayloads.length + 1,
            ...parsed.pngSelection,
            different: parsed.extraPayloads.some(other => !isDeepStrictEqual(other, original)),
          };
        }
        const atAuthorState = stateReview?.preview(input.format, source, intake);
        if (atAuthorState) recommendation.atAuthorState = atAuthorState;
        try {
          const remoteScriptDomains = inspectStScriptDomains(original);
          return remoteScriptDomains.length ? { ...recommendation, remoteScriptDomains } : recommendation;
        } catch {
          return { ...recommendation, remoteInspectionUnavailable: true };
        }
      }
      let reviewedId;
      if (input.atAuthorStateReview !== undefined) {
        if (backup || workshopCreation || creationOperation || approvedRules)
          throw hostError('CARD_AUTHOR_STATE_REVIEW', '只有普通外卡可以使用本次确认。');
        reviewedId = stateReview.verify(input, source);
      }
      if (backup) checkAtBackup(backup, input);
      const attachments = input.files === undefined ? [] : input.files;
      if (!Array.isArray(attachments) || attachments.some(row => !row || typeof row.id !== 'string' ||
        !isValidBase64(row.base64)))
        throw hostError('CARD_IMPORT_INPUT', '外置世界书文件需要 id 和有效 base64');
      const files = attachments.map(row => ({ id: row.id, bytes: Buffer.from(row.base64, 'base64') }));
      const mapped = input.format === 'charx' ? importCharx(source,
        runtimeId === 'agent-tavern' ? { externalWorldbooks: true, sourceMetadata: input.sourceMetadata, files } : {})
        : backup ? atBackupDraft(backup) : mapParsedCleanRoomCard(parsed);
      // ST JSON supplies only the card. Its mapped extensions no longer contain the source book name.
      const importWarnings = runtimeId === 'sillytavern' && input.format === 'json'
        ? declaredExternalWorldbooks(parsed.original).map(book => ({ ...book, code: 'CARD_WORLDBOOK_MISSING',
          message: `本次未随卡导入配套世界书 ${book.file}` })) : [];
      const importId = creationOperation ? identifier(creationOperation.importId) : reviewedId ?? randomUUID();
      const workId = runtimeId === 'agent-tavern' ? importId : `import-${importId}.png`;
      const dir = await checkedPath(join(root, importId));
      const icon = mapped.originalCard?.data?.assets?.find(asset => asset.type === 'icon' && /^embeded:\/\//.test(asset.uri ?? ''));
      const image = mapped.assets?.find(asset => asset.id === icon?.uri.slice(10) && asset.mimeType === 'image/png')
        ?? mapped.assets?.find(asset => asset.mimeType === 'image/png');
      const cover = approvedRules?.cover ?? mapped.cover?.bytes ?? (image ? parseCleanRoomCard(exportOriginalCardPng(image.bytes, mapped.card)).cover.bytes : blankCover());
      if (parsed?.coverTruncated) importWarnings.push({ code: 'CARD_PNG_COVER_TRUNCATED',
        name: '封面不完整', message: '已恢复角色卡内容，原图被截断，改用默认封面。' });
      const native = runtimeId === 'sillytavern' ? exportOriginalCardPng(cover, mapped.card) : undefined;
      const file = runtimeId==='sillytavern'?await checkedPath(join(stCharactersRoot, workId)):undefined;
      const record = createAtomicJsonFile({ file: join(dir, 'draft.json') });
      await fs.mkdir(root, { recursive: true });
      try { await fs.mkdir(dir); }
      catch (error) {
        if (reviewedId && error.code === 'EEXIST')
          throw Object.assign(hostError('CARD_IMPORT_PENDING', '已受理本次导入，请核对原入库结果。'), { unknown: true });
        throw error;
      }
      await fs.writeFile(join(dir, 'cover.png'), cover, { flag: 'wx', mode: 0o600 });
      for (const asset of mapped.assets ?? []) {
        const file = await checkedPath(join(dir, 'assets', ...asset.id.split('/')));
        await fs.mkdir(join(file, '..'), { recursive: true }); await fs.writeFile(file, asset.bytes, { flag: 'wx', mode: 0o600 });
      }
      const row = { schema: 'generic-card-import@0.2', importId, runtimeId, workId, status: 'pending-library',
        ...(backup && { nativeCard: true }),
        ...(creationOperation && { creation: { operationId: creationOperation.operationId, title: backup ? backup.pack.title : mapped.card.data.name } }),
        ...(selected ? { originalCard: selected.originalCard, stWorldbook: selected.stWorldbook } : {}),
        ...(importWarnings.length ? { importWarnings } : {}),
        card: mapped.card, unmappedOriginal: mapped.unmappedOriginal, agentAdaptationItems: mapped.agentAdaptationItems,
        ...(runtimeId === 'agent-tavern' && input.workshopSemantics !== undefined ? { workshopSemantics: structuredClone(input.workshopSemantics) } : {}),
        ...(runtimeId === 'agent-tavern' && input.authorState !== undefined ? { authorState: structuredClone(input.authorState) } : {}),
        ...(mapped.originalCard ? { originalCard: mapped.originalCard } : {}),
        ...(mapped.mappedCustomUiSurfaces ? { mappedCustomUiSurfaces: mapped.mappedCustomUiSurfaces } : {}),
        assets: (mapped.assets ?? []).map(({ id, mimeType }) => ({ id, mimeType })) };
      await record.change(() => ({ value: row, result: true }));
      if (runtimeId === 'agent-tavern' && approvedRules) {
        try {
          await approvedRules.recheck();
          assertAccess('card-import', { runtimeId });
        } catch (error) {
          // Private staging is not an AT library write. After importCard starts,
          // a missing receipt must instead be reconciled by the original ID.
          throw Object.assign(error, { beforeWrite: true });
        }
      } else assertAccess('card-import', { runtimeId });
      if(runtimeId==='agent-tavern'){
        const imported=agentCardLibrary.importCard({input:intake,runtimeId,workId,workshopCreation,creationOperation,
          declaredFormulas: approvedRules?.declaredFormulas, declaredOwners: approvedRules?.declaredOwners,
          naturalOwners: approvedRules?.naturalOwners, sourceCover: backup?.cover?.bytes ?? approvedRules?.cover,
          workshopSemantics: row.workshopSemantics, authorState: row.authorState,
          sourceMetadata: input.sourceMetadata, files});
        if (backup) row.card = imported.pack;
        else row.atAuthorState = importedAuthorState(imported.pack);
        row.importWarnings = [...importWarnings, ...(imported.importWarnings ?? [])];
        row.dependencyHealth = projectDependencyHealth(imported.pack);
        row.fieldDiagnostics = imported.fieldDiagnostics;
        try {
          await adoptAgentCard({ workId: imported.workId, work: imported.pack, directory: imported.directory });
          row.status = 'committed';
          await record.change(() => ({ value: row, result: true }));
        } catch (error) {
          if (!reviewedId) throw error;
          // The AT library has already written this work. Never offer another
          // creation just because attaching it or recording the receipt failed.
          throw Object.assign(hostError('CARD_IMPORT_PENDING', '请核对本次导入的原作品。'), { unknown: true, cause: error });
        }
        return receipt(row);
      }
      const handle = await fs.open(file, 'wx', 0o600);
      try { await handle.writeFile(native); await handle.sync(); } finally { await handle.close(); }
      const saved = await withBoundFile(stCharactersRoot, workId, async source => {
        row.importNative = stFileIdentity(await source.stat({ bigint: true }));
        return importOriginalCardPng(await source.readFile());
      });
      if (JSON.stringify(saved) !== JSON.stringify(mapped.card)) throw hostError('CARD_IMPORT_READBACK', '作品库回读不一致，保留导入草稿');
      row[workshopCreation ? 'createdAt' : 'importedAt'] = new Date().toISOString();
      row.status = 'committed'; await record.change(() => ({ value: row, result: true }));
      return receipt(row);
    },
  };
}
