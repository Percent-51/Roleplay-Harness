import { closeSync, fsyncSync, lstatSync, openSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { check, encode, equalCheckpoint, fail, HASH, ID } from '../../../scripts/creator-project-store.mjs';

/** Host only. A written or torn intent proves only that automatic re-dispatch
 * is forbidden. It is not a success record and is never reclaimed on startup. */
export function createDshCreatorApplyFence({ projectRoot, projectId, kind }) {
  check(typeof projectRoot === 'string' && isAbsolute(projectRoot) && ID.test(projectId) && ['edit', 'new'].includes(kind),
    'DSHT_CREATOR_FENCE_BINDING', '需要宿主已认证的作者项目目录、身份与操作');
  const root = realpathSync(projectRoot);
  const header = join(root, 'project.json');
  check(!lstatSync(projectRoot).isSymbolicLink() && lstatSync(header).isFile() &&
    JSON.parse(readFileSync(header, 'utf8')).projectId === projectId,
  'DSHT_CREATOR_FENCE_BINDING', '派发记录必须落在本次作者项目内');
  const reserved = join(root, 'dsh-native-publication-dispatch.json');
  return function reserveApply(checkpoint) {
    const selected = structuredClone(checkpoint);
    equalCheckpoint(selected, selected);
    check(selected.projectId === projectId && Number.isSafeInteger(selected.sequence) && selected.sequence > 0 &&
      Number.isSafeInteger(selected.version) && selected.version > 0 && HASH.test(selected.headSha256) && HASH.test(selected.candidateSha256),
    'DSHT_CREATOR_FENCE_BINDING', '派发记录需要正确项目的已确认版本');
    let handle;
    try { handle = openSync(reserved, 'wx', 0o600); }
    catch (error) {
      if (error.code === 'EEXIST') fail('DSHT_CREATOR_APPLY_RESERVED', '已有原生派发栅栏，请核对原现场，不再复制或入库', { cause: error });
      throw error;
    }
    try {
      writeFileSync(handle, encode({ contract: 'dsh-creator-apply-intent@1', kind, checkpoint: selected }));
      fsyncSync(handle);
    } finally { closeSync(handle); }
  };
}
