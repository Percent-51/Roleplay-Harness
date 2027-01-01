import { readFile, realpath, lstat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { isAbsolute, join, relative, resolve } from 'node:path';

export const INSTALLED_DISPLAY_TARGET_CONTRACT = 'c01-installed-display-targets@1';
export const INSTALLED_DISPLAY_ROLES = Object.freeze({
  runtime: 'packages/harness-v1/agent-study/native-assignment-state-r7.mjs',
  provider: 'packages/client/creator-panel/src/host/assignment-player-state-provider.mjs',
  bridge: 'packages/client/creator-panel/src/host/c01-fidelity-host-bridge.mjs',
});
const fail = message => Object.assign(new Error(message), { code: 'C01_INSTALLED_DISPLAY_TARGET' });
const content = bytes => ({ bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });
const within = (root, target) => { const rel = relative(root, target); return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel); };

/** Builder-provided targets are separate from unchanged historical signed locators. */
export async function verifyInstalledDisplayTargets({ productRoot, targets, approvedContent } = {},
  { read = readFile, canonical = realpath, stat = lstat } = {}) {
  if (typeof productRoot !== 'string' || !isAbsolute(productRoot)
    || targets?.contract !== INSTALLED_DISPLAY_TARGET_CONTRACT) throw fail('须有正常产品根与明确安装寻址合同。');
  const root = await canonical(productRoot), rows = [];
  if (Object.keys(targets.roles ?? {}).sort().join(',') !== Object.keys(INSTALLED_DISPLAY_ROLES).sort().join(','))
    throw fail('安装显示目标必须准确供三个角色。');
  for (const [role, expectedPath] of Object.entries(INSTALLED_DISPLAY_ROLES)) {
    const target = targets.roles[role], approved = approvedContent?.[role];
    if (target?.path !== expectedPath || !Number.isSafeInteger(approved?.bytes) || approved.bytes <= 0
      || !/^[a-f0-9]{64}$/.test(approved?.sha256 ?? '')) throw fail(`角色目标或原内容批准不正确：${role}`);
    const path = resolve(root, ...expectedPath.split('/'));
    if (!within(root, path) || !within(root, await canonical(path))) throw fail(`角色目标越出产品根：${role}`);
    const info = await stat(path);
    if (!info.isFile() || info.isSymbolicLink()) throw fail(`角色目标不是产品普通文件：${role}`);
    const actual = content(await read(path));
    if (actual.bytes !== approved.bytes || actual.sha256 !== approved.sha256) throw fail(`原批准内容漂移：${role}`);
    rows.push(Object.freeze({ role, path: join(root, ...expectedPath.split('/')), ...actual }));
  }
  return Object.freeze({ contract: INSTALLED_DISPLAY_TARGET_CONTRACT, productRoot: root,
    roles: Object.freeze(rows), authority: 'original-content-identity', oldTargetApprovalTransferred: false });
}
