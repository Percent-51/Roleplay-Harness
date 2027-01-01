import * as nativeFs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { normalizeAgentTavernIntake } from './card-intake.mjs';
import { copyOpeningSource, libraryOpeningSource, loadOpeningSource } from './opening-display-source.mjs';
import { checkedNaturalOwners, validateRuleAdoption } from './pack.mjs';
import { createAgentTavernCard, exportAgentTavernJson, importAgentTavernCard } from './card-carrier.mjs';
import { failure, identifier, requireText } from './protocol.mjs';
import { fileGeneration } from './file-generation.mjs';
import { isDeepStrictEqual } from 'node:util';

const format = 'agent-tavern-card-library/v1';

// Only registration owns this metadata. Moving a current version to history
// preserves its proof at that slot, never for an unrelated restored pack.
function archiveOpeningSource(record) {
  if (!record.openingSource) return;
  record.openingSourceHistory ??= [];
  record.openingSourceHistory.push({ position: record.history?.length ?? 0, ...record.openingSource });
  delete record.openingSource;
}
const encode = row => row ? { mimeType: row.mimeType, base64: Buffer.from(row.bytes ?? row.base64 ?? '', row.bytes ? undefined : 'base64').toString('base64') } : null;
const decode = row => row ? { mimeType: row.mimeType, bytes: Buffer.from(row.base64, 'base64') } : null;
const readCarrier = input => {
  const result = importAgentTavernCard(input);
  if (!result.ok) throw failure(result.error.code, result.error.message, result.error);
  return result.card;
};

/** One complete, no-overwrite work record; all session writers remain in the original store. */
export function createAgentTavernCardLibrary({ directory, fs = nativeFs, savePaths } = {}) {
  requireText(directory, '作品库目录');
  const root = path.resolve(directory);
  fs.mkdirSync(root, { recursive: true });
  const workDirectory = id => path.join(root, identifier(id, '作品ID'));
  const shelf = new Map();
  const registeredIds = () => fs.readdirSync(root, { withFileTypes: true }).filter(row => row.isDirectory()).map(row => row.name);
  const readRegistration = (workId, summaryOnly, includeCover = false) => {
    const dir = workDirectory(workId), filename = path.join(dir, 'work.json');
    if (!fs.existsSync(filename)) {
      if (fs.existsSync(dir)) throw failure('CARD_IMPORT_INCOMPLETE', '此作品导入尚未完整提交', { workId, directory: dir });
      throw failure('WORK_NOT_FOUND', '作品库没有此作品', { workId });
    }
    const stamp = fileGeneration(fs, filename);
    const cached = shelf.get(workId);
    if (summaryOnly && stamp !== undefined && cached?.stamp === stamp && (!includeCover || !cached.hasCover)) return cached;
    const record = JSON.parse(fs.readFileSync(filename, 'utf8'));
    const work = projectWork(workId, dir, record);
    if (stamp !== fileGeneration(fs, filename)) throw failure('NATIVE_EDIT_CONFLICT', '读取过程中作品已更换，请重新读取');
    const { runtimeId, title, status, directory, cover } = work;
    // The shelf lives for the whole process. Artwork belongs only to the requesting view.
    const { createdAt, importedAt, updatedAt } = record;
    const entry = { stamp, hasCover: Boolean(cover?.bytes.length), summary: { runtimeId, workId, title, status, directory,
      ...(importedAt && !createdAt && { importedAt }), ...(createdAt && !importedAt && { createdAt }),
      ...(updatedAt && { updatedAt }) } };
    if (stamp !== undefined) shelf.set(workId, entry);
    if (!summaryOnly) return work;
    return includeCover && cover?.bytes.length
      ? { ...entry, coverUrl: `data:${cover.mimeType};base64,${cover.bytes.toString('base64')}` } : entry;
  };
  const readWork = workId => readRegistration(workId, false);
  const projectWork = (workId, dir, record) => {
    if (record.format !== format || record.runtimeId !== 'agent-tavern' || record.workId !== workId || !Array.isArray(record.assets))
      throw failure('CARD_LIBRARY_INVALID', '持久作品登记身份或格式不一致');
    const card = readCarrier(record.card), pack = card.pack;
    if (pack.id !== workId) throw failure('CARD_LIBRARY_INVALID', '载体与作品登记ID不一致');
    loadOpeningSource(pack, record.openingSource);
    for (const source of record.openingSourceHistory ?? []) {
      const previous = record.history?.[source.position];
      if (previous) loadOpeningSource(previous, source);
    }
    return { runtimeId: 'agent-tavern', workId, title: pack.title, status: 'registered', card, pack,
      revision: String(record.editRevision ?? 0), history: record.history ?? [],
      directory: record.saveDirectory == null ? path.join(dir, 'saves')
        : savePaths ? savePaths.resolve(record.saveDirectory, workId) : record.saveDirectory, cover: decode(record.cover),
      assets: record.assets.map(row => ({ id: row.id, ...decode(row) })), adaptation: pack.adaptation ?? [],
      importWarnings: pack.importWarnings ?? [],
      ...(pack.fieldDiagnostics ? { fieldDiagnostics: pack.fieldDiagnostics } : {}),
      ...(pack.cardOrigin ? { sourceFamily: pack.cardOrigin.family, differences: pack.cardOrigin.differences } : {}) };
  };
  // Same fsync/atomic-rename writer as import; history is part of this one work record.
  const writeRecord = (dir, record) => {
    const pending = path.join(dir, `work.${randomUUID()}.pending`); let fd;
    try { fd = fs.openSync(pending, 'wx'); fs.writeFileSync(fd, JSON.stringify(record, null, 2) + '\n', 'utf8');
      fs.fsyncSync(fd); fs.closeSync(fd); fd = undefined; fs.renameSync(pending, path.join(dir, 'work.json')); }
    finally { if (fd !== undefined) fs.closeSync(fd); }
  };
  return Object.freeze({
    importChoices: Object.freeze([{ runtimeId: 'agent-tavern', label: '用 Agent-Tavern 开玩', formats: ['png', 'json', 'charx'] }]),
    readWork, registeredIds,
    // A change only invalidates the reader's cache: retaining another session's
    // pack can rewrite this file without changing the current edition.
    readWorkGeneration: workId => fileGeneration(fs, path.join(workDirectory(workId), 'work.json')),
    readCreationReceipt({ workId, operationId }) {
      let record;
      try { record = JSON.parse(fs.readFileSync(path.join(workDirectory(workId), 'work.json'), 'utf8')); }
      catch (error) { if (error.code === 'ENOENT') return; throw error; }
      const { creation } = record;
      if (record.format !== format || record.runtimeId !== 'agent-tavern' || record.workId !== workId ||
          record.card?.pack?.id !== workId || creation?.operationId !== operationId) return;
      return { runtimeId: record.runtimeId, workId, status: 'committed', title: creation.title,
        version: creation.version, revision: '0' };
    },
    readListMetadata(workId, includeCover) {
      const { summary: { importedAt, createdAt, updatedAt }, coverUrl } = readRegistration(workId, true, includeCover);
      return { ...(importedAt && { importedAt }), ...(createdAt && { createdAt }),
        ...(updatedAt && { updatedAt }), ...(coverUrl && { coverUrl }) };
    },
    readCover: workId => readRegistration(workId, true, true).coverUrl ?? null,
    registerPack({ pack, directory, adopt = false }) {
      const dir = workDirectory(pack.id);
      if (fs.existsSync(path.join(dir, 'work.json'))) {
        const current = readWork(pack.id);
        if (!adopt || isDeepStrictEqual(current.pack, pack) && current.directory === directory) return current;
        // Called only by the original restore owner after its no-existing-saves gate.
        const record = JSON.parse(fs.readFileSync(path.join(dir, 'work.json'), 'utf8'));
        if (!isDeepStrictEqual(current.pack, pack)) {
          delete record.updatedAt;
          archiveOpeningSource(record);
        }
        writeRecord(dir, { ...record, card: createAgentTavernCard(pack), saveDirectory: directory && savePaths ? savePaths.encode(directory, pack.id) : directory,
          editRevision: (record.editRevision ?? 0) + 1,
          history: isDeepStrictEqual(current.pack, pack) ? current.history : [...current.history, current.pack] });
        return readWork(pack.id);
      }
      const saveDirectory = directory && savePaths ? savePaths.encode(directory, pack.id) : directory;
      fs.mkdirSync(dir);
      writeRecord(dir, { format, runtimeId: 'agent-tavern', workId: pack.id, card: createAgentTavernCard(pack), ...libraryOpeningSource(pack),
        cover: null, assets: [], ...(saveDirectory ? { saveDirectory } : {}) });
      return readWork(pack.id);
    },
    replacePack({ workId, expectedRevision, pack, beforeCommit }) {
      const current = readWork(workId);
      if (current.revision !== expectedRevision) throw failure('NATIVE_EDIT_CONFLICT', '作品已修改，请重新读取');
      if (pack.id !== workId || pack.version !== current.pack.version) throw failure('NATIVE_EDIT_FIELD', '作品身份与版本由原作品库管理');
      if (isDeepStrictEqual(current.pack, pack)) return current;
      const dir = workDirectory(workId), record = JSON.parse(fs.readFileSync(path.join(dir, 'work.json'), 'utf8'));
      const revision = (record.editRevision ?? 0) + 1;
      const next = { ...pack, version: `${record.baseVersion ?? current.pack.version}+workshop.${revision}` };
      if (next.declaredOwners === 'on' && next.naturalOwners) next.naturalOwners = checkedNaturalOwners(next);
      const card = createAgentTavernCard(next); // Validate; the codec retains submitted fields without normalization.
      validateRuleAdoption(card.pack, current.pack);
      archiveOpeningSource(record);
      copyOpeningSource(current.pack, card.pack);
      const updated = { ...record, ...libraryOpeningSource(card.pack), baseVersion: record.baseVersion ?? current.pack.version, editRevision: revision,
        updatedAt: new Date().toISOString(),
        history: [...(record.history ?? []), current.pack], card };
      // The runtime can prepare the exact version before the atomic replacement. Do not
      // introduce an await between the revision check and publication of the new record.
      const prepared = beforeCommit && projectWork(workId, dir, updated);
      if (prepared) beforeCommit(prepared);
      writeRecord(dir, updated);
      return prepared ?? readWork(workId);
    },
    retainSessionPack({ workId, pack }) {
      const current = readWork(workId);
      if (pack.id !== workId) throw failure('CARD_LIBRARY_INVALID', '存档副本必须保留原作品身份');
      const validated = readCarrier(exportAgentTavernJson(createAgentTavernCard(pack))).pack;
      const previous = [current.pack, ...current.history].find(row => row.version === validated.version);
      if (previous) {
        if (!isDeepStrictEqual(previous, validated)) throw failure('NATIVE_EDIT_CONFLICT', '同一存档版本不能绑定不同内容');
        return current;
      }
      const dir = workDirectory(workId), record = JSON.parse(fs.readFileSync(path.join(dir, 'work.json'), 'utf8'));
      writeRecord(dir, { ...record, history: [...current.history, validated] });
      return readWork(workId);
    },
    listWorks(options) {
      const ids = registeredIds(), present = new Set(ids);
      for (const id of shelf.keys()) if (!present.has(id)) shelf.delete(id);
      return ids.map(id => {
        const { summary, coverUrl } = readRegistration(id, true, options?.includeCover);
        return { ...summary, ...(options?.includeCover && coverUrl ? { coverUrl } : {}) };
      });
    },
    importCard({ input, runtimeId, workId = randomUUID(), version = '1', workshopCreation = false, creationOperation, settingInjection, worldbookNumericTargets, workshopSemantics, authorState,
      sourcePath, sourceRoot, sourceMetadata, files, declaredFormulas, declaredOwners, naturalOwners, sourceCover } = {}) {
      if (runtimeId !== 'agent-tavern') throw failure('CARD_RUNTIME_SELECTION', '此端口须明确选择Agent-Tavern');
      if (creationOperation && (!workshopCreation || creationOperation.importId !== workId))
        throw failure('CARD_LIBRARY_INVALID', '另建作品的登记标识不一致');
      const dir = workDirectory(workId);
      const resourceRoot = sourceRoot ?? (sourcePath ? path.dirname(path.resolve(sourcePath)) : undefined);
      const readWorldbook = resourceRoot ? file => {
        const root = fs.realpathSync(resourceRoot), target = fs.realpathSync(path.join(root, ...file.split('/')));
        const relative = path.relative(root, target);
        if (relative.startsWith('..' + path.sep) || relative === '..' || path.isAbsolute(relative))
          throw failure('CARD_WORLDBOOK_REFERENCE', `外置世界书引用越过资源根：${file}`);
        return fs.readFileSync(target);
      } : undefined;
      const converted = normalizeAgentTavernIntake({ input: input ?? (sourcePath ? fs.readFileSync(sourcePath) : undefined),
        id: workId, version, settingInjection, worldbookNumericTargets, workshopSemantics, authorState, declaredFormulas, declaredOwners, naturalOwners,
        sourceMetadata, files, readWorldbook });
      const card = readCarrier(exportAgentTavernJson(createAgentTavernCard(converted.pack)));
      if (card.pack.declaredOwners === 'on' && card.pack.naturalOwners && !naturalOwners)
        throw failure('AT_RULES_APPROVAL', '请从 ST 来源重新核对自然叙事归属后另建。');
      validateRuleAdoption(card.pack);
      const record = { format, runtimeId, workId, card, ...libraryOpeningSource(converted.pack),
        [workshopCreation ? 'createdAt' : 'importedAt']: new Date().toISOString(),
        ...(creationOperation && { creation: { operationId: creationOperation.operationId,
          title: card.pack.title, version: card.pack.version } }),
        cover: encode(converted.cover ?? (sourceCover && { mimeType: 'image/png', bytes: sourceCover })),
        assets: converted.assets.map(row => ({ id: row.id, ...encode(row) })) };
      try { fs.mkdirSync(dir); }
      catch (error) {
        if (error.code === 'EEXIST') throw failure('WORK_EXISTS', '此作品ID已有登记或未完成导入；不覆盖', { workId });
        throw error;
      }
      const pending = path.join(dir, 'work.pending.json');
      let fd;
      try {
        fd = fs.openSync(pending, 'wx');
        fs.writeFileSync(fd, JSON.stringify(record, null, 2) + '\n', 'utf8');
        fs.fsyncSync(fd); fs.closeSync(fd); fd = undefined;
        fs.renameSync(pending, path.join(dir, 'work.json'));
      } finally { if (fd !== undefined) fs.closeSync(fd); }
      return readWork(workId);
    },
  });
}
