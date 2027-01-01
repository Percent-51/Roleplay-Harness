import { lstatSync } from 'node:fs';
import { join } from 'node:path';
import { openSqlite } from './sqlite-file.mjs';

// The story DB belongs to one session, not to one branch. Neither a file name
// nor a copy of the model's text identifies its owner after a restore.
const ownerKey = 'rph.story-owner/v1';
const expected = ({ namespace, workspaceId, workId, sessionId }, revision) =>
  JSON.stringify([namespace, workspaceId, workId, sessionId, revision]);
const invalid = () => Object.assign(new Error('存档与作品登记不符，请核对原资料'), { code: 'PLAY_SCOPE_INVALID' });
export const isStoryId = id => typeof id === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(id);

export function storyOwnership(db, scope) {
  const meta = db.prepare('SELECT value FROM meta WHERE key=?');
  const revision = meta.get('workId')?.value;
  if (!revision || scope.sourceRevision !== undefined && scope.sourceRevision !== revision) return 'conflict';
  const stored = meta.get(ownerKey)?.value;
  if (stored === undefined) return 'legacy';
  return stored === expected(scope, revision) ? 'matched' : 'conflict';
}

// Only the trusted creation path may register an empty story. Never adopt a
// pre-existing file on first use: its directory could be the mismatched half.
export function checkStoryFile(root, scope, { created = false } = {}) {
  if (!isStoryId(scope.sessionId)) throw invalid();
  const file = join(root, scope.sessionId + '.sqlite');
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (!stat?.isFile() || stat.nlink !== 1) throw invalid();
  using db = openSqlite(file, { readOnly: !created });
  db.exec('PRAGMA trusted_schema=OFF');
  if (created) {
    const revision = db.prepare("SELECT value FROM meta WHERE key='workId'").get()?.value;
    if (!revision || db.prepare('SELECT 1 FROM turns LIMIT 1').get()) throw invalid();
    db.prepare('INSERT INTO meta(key,value) VALUES(?,?)').run(ownerKey, expected(scope, revision));
  } else if (storyOwnership(db, scope) === 'conflict') throw invalid();
}
