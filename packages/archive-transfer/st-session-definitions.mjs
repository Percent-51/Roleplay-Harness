import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { stPlaySourceVersion } from '../desktop-product/rph-0.2-card-working-copy.mjs';
import { referencedStBookHeads, restoreStDefinitions } from '../desktop-product/st-definition-transfer.mjs';
import { createStDefinitionStore } from '../desktop-product/st-definition-store.mjs';
import { bindingOf } from '../desktop-product/st-save-definition.mjs';
import { legacyStageSource } from './stage-files.mjs';
import { cloneDb, json, pathAt, requireThat, withDb } from './bundle.mjs';

const database = 'rph-0.2/workshop/st-definitions.sqlite';
const roots = root => ({ charactersRoot: pathAt(root, 'native/sillytavern/characters'), persistenceRoot: pathAt(root, 'rph-0.2') });

// Older cold forks could copy the parent's entire edition table. Only filter
// the outgoing single-session copy; recovery snapshots keep the original file.
function outgoingBranch(save) {
  const { records } = save.nativeSave;
  const shell = records[0].chat_metadata.rph_st_shell;
  if (!shell.forkOrigin || !shell.bookEditions) return save;
  const used = referencedStBookHeads(records, bindingOf(save));
  const editions = Object.entries(shell.bookEditions);
  if (used.size === editions.length) return save;
  const header = { ...records[0] };
  const bookEditions = Object.fromEntries(editions.filter(([key]) => used.has(key)));
  header.chat_metadata = { ...header.chat_metadata, rph_st_shell: { ...shell, bookEditions } };
  const jsonl = save.nativeSave.jsonl.replace(/^[^\r\n]+/m, () => JSON.stringify(header));
  return { ...save, nativeSave: { ...save.nativeSave, records: [header, ...records.slice(1)], jsonl } };
}

export async function collectSessionDefinitions(root, workId, sessions) {
  if (bindingOf(sessions[0]) === undefined) return { sessions: sessions.map(outgoingBranch) };
  const alias = legacyStageSource(root, workId, sessions);
  if (alias && alias.origin !== alias.current) {
    // Reconcile only the outgoing copy. The store still checks the actual edition and file identity.
    sessions = structuredClone(sessions);
    for (const save of sessions) {
      const binding = bindingOf(save);
      if (binding?.origin !== alias.origin) continue;
      binding.origin = alias.current;
      save.nativeSave.jsonl = save.nativeSave.records.map(row => JSON.stringify(row)).join('\n') + '\n';
    }
  }
  const result = await createStDefinitionStore(roots(root)).collect({ workId, sessions });
  return { ...result, sessions: result.sessions.map(outgoingBranch) };
}

// The archive lock covers the installed source. Check the incoming identity before
// keep-both rewrites the session ID; never attach the live DB to a preflight.
export async function stageSessionDefinitions(root, dir, workId, sessions, part, updates) {
  requireThat(Boolean(part) === (bindingOf(sessions[0]) !== undefined), 'WORK');
  if (!part) return sessions;
  const manifest = json(part), config = { ...roots(root), workId };
  const origin = JSON.stringify(await stPlaySourceVersion(config));
  const live = pathAt(root, database), staged = join(dir, 'st-definitions.sqlite');
  for (const suffix of ['-journal', '-wal', '-shm']) pathAt(root, database + suffix);
  if (existsSync(live)) cloneDb(live, staged);
  const result = withDb(staged, db => {
    const restored = restoreStDefinitions({ db, workId, origin, sessions, manifest });
    if (db.prepare('SELECT total_changes() AS n').get().n) updates.set(database, staged);
    return restored;
  }, false);
  requireThat(origin === JSON.stringify(await stPlaySourceVersion(config)), 'STALE');
  return result.sessions;
}
