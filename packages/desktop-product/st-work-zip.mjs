import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempDisposableSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, toNamespacedPath } from 'node:path';
import { isDeepStrictEqual as equal } from 'node:util';
import { cloneDb, json, pathAt, withDb, write } from '../archive-transfer/bundle.mjs';
import { commitNewStFiles } from '../archive-transfer/transaction.mjs';
import { parseCleanRoomCard } from '../compatibility/clean-room-card-mapper.mjs';
import { stFilename, rebindStHeader } from '../compatibility/portable-st-native.mjs';
import { stProvisionalSlots } from '../compatibility/portable-game-identity.mjs';
import { hostError } from './batch1-02-host-support.mjs';
import { bindingOf, versionIdentity } from './st-save-definition.mjs';
import { restoreStDefinitions } from './st-definition-transfer.mjs';
import { stZipSessions } from './st-zip-lineage.mjs';
import { stPlaySourceVersion } from './rph-0.2-card-working-copy.mjs';
import { checkStImportProject, stImportAttachmentIndex } from './rph-0.2-card-import.mjs';

const database = 'rph-0.2/workshop/st-definitions.sqlite';
const pngName = id => 'native/sillytavern/characters/' + stFilename(id);
const saveName = id => 'native/st-shell-sessions/' + stFilename(id) + '.json';
const publishedName = id => 'rph-0.2/workshop/cards/' + stFilename(id) + '/working-copy.json';
const importId = id => /^import-([a-f0-9-]{36})\.png$/.exec(id)?.[1];
const retainedDir = id => 'rph-0.2/card-imports/' + importId(id);
const fail = message => { throw hostError('BACKUP_STRUCTURE', message); };
const conflict = message => { throw hostError('BACKUP_CONFLICT', message); };
const retainedFields = row => ({ unmappedOriginal: row.unmappedOriginal, agentAdaptationItems: row.agentAdaptationItems ?? [],
  ...(row.draftVersion !== undefined && { draftVersion: row.draftVersion }),
  ...(row.originalCard && { originalCard: row.originalCard }) });
const publishedFields = row => ({ revision: row.revision, card: row.card, ...(row.preset !== undefined && { preset: row.preset }) });

function checkRetained(value) {
  const source = value?.unmappedOriginal;
  if (source?.encoding !== 'base64-json' || typeof source.data !== 'string' || !Array.isArray(value.agentAdaptationItems) ||
      value.draftVersion !== undefined && (!Number.isSafeInteger(value.draftVersion) || value.draftVersion < 0))
    fail('导入卡缺少原件留存');
  const decoded = JSON.parse(Buffer.from(source.data, 'base64').toString('utf8'));
  parseCleanRoomCard(decoded.card);
  return decoded.card;
}

function checkSource(work) {
  const { id, stSource, assets, preferences } = work;
  if (!id.endsWith('.png') || !assets.some(a => a.id === stSource.png)) fail('原卡资源不匹配');
  const ids = work.sessions.map(s => stFilename(s.scope.sessionId).normalize('NFC').toLowerCase());
  if (new Set(ids).size !== ids.length) fail('会话文件名发生冲突');
  if (importId(id)) {
    if (stSource.cover === stSource.png || !assets.some(a => a.id === stSource.cover && a.mimeType === 'image/png'))
      fail('导入卡缺少原封面');
    const original = checkRetained(preferences.importDraft);
    checkStImportProject(work, assets.filter(a => a.id !== stSource.png && a.id !== stSource.cover), original);
  } else if (stSource.cover !== undefined || preferences.importDraft !== undefined || assets.length !== 1) fail('原卡留存与作品身份不符');
  const p = stSource.published;
  if (p !== undefined) {
    if (!Number.isSafeInteger(p?.revision) || p.revision < 1 || !equal(p, publishedFields(p))) fail('旧正式副本无效');
    parseCleanRoomCard(p.card);
  }
}

function addAsset(assets, name, bytes) {
  const occupied = new Set(assets.map(a => a.id.split('/', 1)[0].toLowerCase()));
  while (occupied.has(name)) name = 'source-' + name;
  assets.push({ id: name, bytes });
  return name;
}

// Keep player-authored text opaque. Only the typed source references change on a copy.
function copyTo(work, workId) {
  const manifest = structuredClone(work.stDefinitions), sessions = structuredClone(work.sessions);
  const versions = new Map();
  const remap = old => {
    if (!versions.has(old)) versions.set(old, randomUUID());
    return versions.get(old);
  };
  const revision = value => value.startsWith('definition-') ? versionIdentity(remap(value.slice(11))) : value;
  manifest.workId = workId;
  if (manifest.head) manifest.head = remap(manifest.head);
  for (const row of manifest.versions) row.version = remap(row.version);
  for (const [i, save] of sessions.entries()) {
    const discoveries = stProvisionalSlots(save);
    const rebound = rebindStHeader(save, { ...save.scope, workId }, save.nativeSave.records[0].chat_metadata);
    for (const { item } of discoveries) item.scope = { ...item.scope, workId };
    save.scope.workId = save.nativeSave.workId = workId;
    const b = bindingOf(save);
    if (!b) {
      if (rebound || discoveries.length) save.nativeSave.jsonl = save.nativeSave.records.map(row => JSON.stringify(row)).join('\n') + '\n';
      continue;
    }
    const proof = manifest.bindings[i];
    if (b.version) proof.version = b.version = remap(b.version);
    proof.bookSource = b.bookSource = revision(b.bookSource);
    if (proof.previousVersion) proof.previousVersion = remap(proof.previousVersion);
    for (const event of [...(b.events ?? []), ...(b.active ? [b.active] : [])]) {
      event.source.workId = workId;
      event.source.version = event.source.revision = remap(event.source.version);
      event.previousVersion = remap(event.previousVersion);
    }
    if (b.undo) { b.undo.from = revision(b.undo.from); b.undo.to = revision(b.undo.to); }
    const header = save.nativeSave.records[0].chat_metadata.rph_st_shell;
    for (const edition of Object.values(header.bookEditions ?? {})) edition.cardRevision = revision(edition.cardRevision);
    for (const row of save.nativeSave.records.slice(1)) {
      for (const receipt of Object.values(row.extra?.bookReferences ?? {})) {
        if (typeof receipt?.version !== 'string') continue;
        for (const [old, next] of versions) {
          const prefix = '[' + JSON.stringify(versionIdentity(old)) + ',';
          if (receipt.version.startsWith(prefix)) {
            receipt.version = '[' + JSON.stringify(versionIdentity(next)) + ',' + receipt.version.slice(prefix.length);
            break;
          }
        }
      }
    }
    save.nativeSave.jsonl = save.nativeSave.records.map(row => JSON.stringify(row)).join('\n') + '\n';
  }
  return { ...work, id: workId, stDefinitions: manifest, sessions };
}

function stageSources(dir, updates, work) {
  const { id, stSource, preferences, assets } = work;
  function stage(name, value) {
    const path = join(dir, randomUUID());
    if (value instanceof Uint8Array) writeFileSync(path, value, { flag: 'wx', mode: 0o600 });
    else write(path, value);
    updates.set(name, path);
  }
  const bytes = name => assets.find(a => a.id === name).bytes;
  stage(pngName(id), bytes(stSource.png));
  if (stSource.published) stage(publishedName(id), { schema: 'original-card-working-copy@0.2',
    scope: { runtimeId: 'sillytavern', workId: id }, ...stSource.published });
  if (importId(id)) {
    const folder = retainedDir(id);
    const attachments = assets.filter(a => a.id !== stSource.png && a.id !== stSource.cover);
    stage(folder + '/cover.png', bytes(stSource.cover));
    for (const a of attachments) stage(folder + '/assets/' + a.id, a.bytes);
    stage(folder + '/draft.json', { schema: 'generic-card-import@0.2', importId: importId(id), runtimeId: 'sillytavern',
      workId: id, status: 'committed', card: work.card, ...retainedFields(preferences.importDraft),
      assets: stImportAttachmentIndex(work, attachments) });
  }
}

export function createStWorkZip({ dataRoot, workspaceId, characters, originals, publishedCards, definitions, listSaves }) {
  const at = name => pathAt(dataRoot, name), has = name => existsSync(at(name));
  const stamp = async workId => JSON.stringify(await stPlaySourceVersion({ workId, charactersRoot: characters,
    persistenceRoot: join(dataRoot, 'rph-0.2') }));
  const heads = () => has(database) ? withDb(at(database), db =>
    db.prepare('SELECT DISTINCT workId FROM definitions').all().map(r => r.workId)) : [];

  async function snapshot(workId, sessions) {
    sessions = stZipSessions(sessions);
    const scope = { runtimeId: 'sillytavern', workId };
    const origin = await stamp(workId);
    const { card, pngBytes } = await originals(scope);
    // Migrated chats have no binding. Keep their import source without inventing a version.
    const importedChat = sessions.length > 0 && Boolean(importId(workId));
    if (importedChat && !pngBytes) fail('导入存档缺少库内 PNG');
    if (!pngBytes || (!importedChat && !sessions.some(save => bindingOf(save)) && !await definitions.versionFor(workId))) {
      const original = await publishedCards.read(scope, { includePng: false });
      return { id: workId, card: original.card, sessions };
    }
    const assets = [], preferences = {}, stSource = {};
    if (importId(workId)) {
      const folder = retainedDir(workId), row = json(at(folder + '/draft.json'));
      if (row.workId !== workId || row.status !== 'committed' || row.importId !== importId(workId)) fail('导入留存来源不符');
      checkRetained(row);
      preferences.importDraft = retainedFields(row);
      for (const { id } of row.assets ?? []) assets.push({ id, bytes: readFileSync(at(folder + '/assets/' + id)) });
      stSource.cover = addAsset(assets, 'cover.png', readFileSync(at(folder + '/cover.png')));
    }
    stSource.png = addAsset(assets, 'st-card.png', pngBytes);
    const published = await publishedCards.readStored(scope);
    if (published) stSource.published = publishedFields(published);
    const collected = await definitions.collect({ workId, sessions });
    if (origin !== await stamp(workId)) conflict('原卡在导出期间变化，请重新导出');
    const sessionTimes = collected.sessions.map(({ scope: { sessionId: id } }) =>
      ({ id, updatedAt: statSync(at(saveName(id))).mtime.toISOString() }));
    return { id: workId, card, assets, preferences, stSource, stDefinitions: collected.manifest, sessions: collected.sessions,
      ...(sessionTimes.length && { sessionTimes }) };
  }

  function matches(work) {
    const id = work.id, source = work.stSource;
    if (!has(pngName(id)) || !readFileSync(at(pngName(id))).equals(work.assets.find(a => a.id === source.png).bytes)) return false;
    if (importId(id)) {
      const name = retainedDir(id) + '/draft.json';
      if (!has(name)) return false;
      const row = json(at(name));
      if (row.status !== 'committed' || row.workId !== id || row.importId !== importId(id) ||
          !equal(retainedFields(row), work.preferences.importDraft)) return false;
      const cover = retainedDir(id) + '/cover.png';
      if (!has(cover) || !readFileSync(at(cover)).equals(work.assets.find(a => a.id === source.cover).bytes)) return false;
      const attachments = work.assets.filter(a => a.id !== source.png && a.id !== source.cover);
      if (!equal(row.assets ?? [], stImportAttachmentIndex(work, attachments, row.assets))) return false;
      for (const asset of attachments) {
        const file = retainedDir(id) + '/assets/' + asset.id;
        if (!has(file) || !readFileSync(at(file)).equals(asset.bytes)) return false;
      }
    }
    const published = has(publishedName(id)) ? publishedFields(json(at(publishedName(id)))) : undefined;
    return equal(published, source.published);
  }

  async function restore(work, { inspectOnly, onConflict, fault }) {
    checkSource(work);
    const sourceId = work.id;
    if (work.sessions.some(save => save.scope.workspaceId !== workspaceId))
      throw hostError('PLAY_SESSION_INVALID', 'ST 保存不属于当前工作区');
    // Validate the original evidence before copying any identity or opening the target database.
    withDb(':memory:', db => restoreStDefinitions({ db, workId: sourceId, origin: 'inspection',
      sessions: work.sessions, manifest: work.stDefinitions }), false);
    const original = matches(work) ? await stamp(sourceId) : undefined;
    const needsBaseline = original && work.stDefinitions.head && !work.stDefinitions.versions.some(v => v.revision === 0) &&
      !await definitions.versionFor(sourceId) && (await listSaves(sourceId)).some(save => bindingOf(save)?.origin);
    // From the last await through publication no other host task can interleave a DB write.
    for (const suffix of ['-wal', '-shm', '-journal']) if (has(database + suffix)) conflict('版本库仍有待处理事务');
    if (work.sessions.some(save => has(saveName(save.scope.sessionId)))) conflict('已有同一会话，不能覆盖或复用旧回执');
    const head = has(database) && withDb(at(database), db => db.prepare(
      'SELECT version, origin FROM definitions WHERE workId=? ORDER BY revision DESC LIMIT 1').get(sourceId));
    const exists = id => has(pngName(id)) || has(publishedName(id)) || importId(id) && has(retainedDir(id)) ||
      has('rph-0.2/workshop/drafts/sillytavern/' + id) || (id === sourceId ? !!head : heads().includes(id));
    const reuse = original && !needsBaseline && matches(work) && (!head || head.origin === original && head.version === work.stDefinitions.head);
    let workId = sourceId;
    if (!reuse && exists(workId)) {
      if (onConflict !== 'copy') conflict('目标底本、导入留存或正式版本不同，需另存副本');
      let n = 1;
      do {
        const suffix = '-copy-' + n++ + '.png';
        workId = importId(sourceId) ? 'import-' + randomUUID() + '.png' : sourceId.slice(0, -4).slice(0, 100 - suffix.length) + suffix;
      } while (exists(workId));
      work = copyTo(work, workId);
    }
    const origin = reuse ? original : randomUUID();
    using dir = mkdtempDisposableSync(toNamespacedPath(join(dataRoot, '.work-zip-')));
    const staged = join(dir.path, 'definitions.sqlite'), updates = new Map();
    if (has(database)) cloneDb(at(database), staged);
    const { sessions } = withDb(staged, db => {
      const result = restoreStDefinitions({ db, workId, origin, sessions: work.sessions, manifest: work.stDefinitions });
      if (db.prepare('SELECT total_changes() AS n').get().n) updates.set(database, staged);
      return result;
    }, false);
    if (inspectOnly) return;
    if (!reuse) stageSources(dir.path, updates, work);
    const saves = [];
    for (const save of sessions) {
      const file = join(dir.path, randomUUID()), name = saveName(save.scope.sessionId);
      write(file, save); updates.set(name, file);
      if (bindingOf(save)?.origin === origin) saves.push(name);
    }
    const binding = !reuse && { workId, origin, db: updates.has(database), draft: false, saves, watched: saves };
    const modified = new Map(work.sessionTimes?.map(({ id, updatedAt }) => [saveName(id), new Date(updatedAt)]));
    commitNewStFiles(dataRoot, dir.path, updates, fault, binding || undefined, modified);
    return { sourceId, workId, runtimeId: 'sillytavern', copied: sourceId !== workId,
      sessions: sessions.map(({ scope }) => ({ ...scope, scope, canResume: true })) };
  }
  return { snapshot, restore, heads };
}
