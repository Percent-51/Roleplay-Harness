import { existsSync, statSync } from 'node:fs';
import { validateStChat, stFilename, stTransferRequests, rebindStHeader } from '../compatibility/portable-st-native.mjs';
import { isIndependentStImportRoot, stProvisionalSlots } from '../compatibility/portable-game-identity.mjs';
import { readStageInstallation } from './stage-files.mjs';
import { digest, fileHash, json, pathAt, requireThat, write } from './bundle.mjs';

const folder = 'native/st-shell-sessions';
const metadata = save => save.nativeSave.records[0].chat_metadata?.rph_st_shell;

export function stImportCopyPlan(save) {
  if (save.nativeSave.records[0].chat_metadata.rph_st_import === undefined) return;
  if (isIndependentStImportRoot(save)) return { kind: 'independent-root',
    message: '保留两份时，新副本是独立存档，不含原来的子分支。' };
  return { kind: 'requires-tree',
    message: '这份存档来自迁入分支。要同时保留原档和分支关系，请改用整部作品 ZIP 备份与恢复。' };
}

function fingerprint(root, o) {
  const work = stFilename(o.workId);
  const stage = /^stage-([a-f0-9-]{36})\.png$/.exec(work);
  const installation = stage && readStageInstallation(root,
    'rph-0.2/stage-packs/' + Buffer.from(o.workspaceId).toString('hex') + '/' + stage[1], work);
  const png = installation?.png ?? pathAt(root, 'native/sillytavern/characters/' + work);
  if (installation) requireThat(existsSync(png), 'WORK');
  const published = pathAt(root, `rph-0.2/workshop/cards/${work}/working-copy.json`);
  const imported = /^import-([a-f0-9-]{36})\.png$/.exec(work);
  const sources = [work, o.cardRevision ?? null];
  let original;
  if (existsSync(png)) {
    const hash = fileHash(png);
    sources.push(hash);
    if (!imported && !existsSync(published)) {
      const { mtimeMs, size } = statSync(png);
      original = { local: 'source-' + mtimeMs + '-' + size, portable: 'png-' + hash };
    }
    if (installation) sources.push(digest(JSON.stringify(installation.manifest)));
    if (imported) {
      const draft = json(pathAt(root, `rph-0.2/card-imports/${imported[1]}/draft.json`));
      requireThat(draft.workId === work && draft.status === 'committed' && draft.unmappedOriginal?.encoding === 'base64-json' &&
        typeof draft.unmappedOriginal.data === 'string' && draft.unmappedOriginal.data, 'WORK');
      sources.push(draft.draftVersion, draft.unmappedOriginal.data);
    }
  } else requireThat(typeof o.cardRevision === 'string' && o.cardRevision.trim(), 'WORK');
  if (existsSync(published)) {
    const { schema, scope, revision, card, preset } = json(published);
    requireThat(schema === 'original-card-working-copy@0.2' && scope?.runtimeId === o.runtimeId && scope.workId === work &&
      card && Number.isSafeInteger(revision) && revision > 0, 'WORK');
    sources.push(revision, card, preset ?? null);
  }
  return { source: digest(JSON.stringify(sources)), original };
}

export function stAdapter(root, o) {
  const { source, original } = fingerprint(root, o);
  const name = id => `${folder}/${stFilename(id)}.json`;
  function validate(save, workspaceId) {
    requireThat(save?.format === 'portable-game-session/v1' && Object.keys(save).sort().join() === 'format,nativeSave,scope' &&
      save.scope?.workspaceId === workspaceId && save.scope.workId === o.workId && save.scope.sessionId === o.sessionId, 'WORK');
    validateStChat(save.nativeSave, save.scope);
    stTransferRequests(save);
    const head = metadata(save), ids = new Set();
    requireThat(Number.isSafeInteger(head?.revision) && head.revision >= 0 && head.state && save.nativeSave.records.length > 1, 'SCHEMA');
    for (const field of ['trustCardUi', 'grants', 'permissions', 'capabilities', 'authorGrants', 'scriptUpdater'])
      requireThat(!Object.hasOwn(head, field), 'PERMISSION');
    for (const row of save.nativeSave.records.slice(1)) {
      const extra = row.extra, id = extra?.world_runtime_message_id;
      requireThat(typeof row.mes === 'string' && typeof id === 'string' && id && !ids.has(id), 'SCHEMA');
      ids.add(id);
      if (extra.swipes !== undefined) requireThat(Array.isArray(extra.swipes) && Number.isInteger(extra.swipe_id) &&
        extra.swipes[extra.swipe_id] === row.mes, 'SCHEMA');
    }
    return save;
  }
  return {
    folder, name, part: () => 'save.json', strategy: 'independent-session',
    load() {
      const file = pathAt(root, name(o.sessionId));
      if (!existsSync(file)) return [];
      const save = validate(json(file), o.workspaceId);
      // Upgrade only an exact local source match, never a stale edition or an authorization.
      const editions = Object.values(metadata(save).bookEditions ?? {});
      if (original && editions.some(e => e.cardRevision === original.local)) {
        for (const e of editions) if (e.cardRevision === original.local) e.cardRevision = original.portable;
        save.nativeSave.jsonl = save.nativeSave.records.map(row => JSON.stringify(row)).join('\n') + '\n';
      }
      return [save];
    },
    decode: (file, workspaceId) => validate(json(file), workspaceId),
    describe: save => ({ ...save.scope, revision: metadata(save).revision, fingerprint: source }),
    rebind(save, targets) {
      const scope = targets.get(o.sessionId);
      const { records } = save.nativeSave, header = records[0];
      const detach = scope.sessionId !== save.scope.sessionId && header.chat_metadata.rph_st_import !== undefined;
      if (detach) {
        // The import group belongs to the original tree, not the independent copy.
        for (const { item } of stProvisionalSlots(save)) item.scope = { ...scope };
        delete header.chat_metadata.rph_st_import;
      }
      const rebound = rebindStHeader(save, scope, header.chat_metadata);
      if (detach || rebound) save.nativeSave.jsonl = records.map(row => JSON.stringify(row)).join('\n') + '\n';
      return { ...save, scope, nativeSave: { ...save.nativeSave, sessionId: scope.sessionId } };
    },
    write,
  };
}
