import { lstat, mkdir, readFile, readdir, statfs, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { assertUnlinkedPath, projectTempRoot, storageError, workspaceReserveBytes } from './paths.mjs';
import { archiveRetirement, restoreRetirement, retirementSnapshot } from './retirement.mjs';
import { createWindowsInactiveCheck } from './retirement-cli.mjs';

const GiB = 2 ** 30;
const queue = paths => join(paths.storageRoot, 'recovery', 'pending');
const day = 86400000;
const validId = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;

export function validatePolicy(kind, policy) {
  if (kind === 'test' && ['unit', 'ui', 'offline'].includes(policy)) return;
  if (kind === 'build' && /^dev:[a-z0-9][a-z0-9_-]{0,47}$/.test(policy)) return;
  throw storageError('PROJECT_RUN_USAGE', '测试使用 offline/unit/ui，普通开发构建使用 dev:系列名。');
}

export async function checkSpace(roots, bulk, { space = statfs, warn = console.error } = {}, reserveWorkspace = false) {
  const seen = new Set();
  for (const root of roots) {
    let target = resolve(root), info;
    // 输出目录可尚未创建；只对不存在的子目录向上查所属卷。
    while (!info) {
      try { info = await space(target, { bigint: true }); }
      catch (error) {
        if (error.code !== 'ENOENT' || target === dirname(target)) throw error;
        target = dirname(target);
      }
    }
    const free = Number(info.bavail * info.bsize) / GiB;
    const reserve = reserveWorkspace ? workspaceReserveBytes(target) / GiB : 0;
    if (reserve && free <= reserve) {
      throw storageError('PROJECT_STORAGE_LOW', '[RPH] ' + target + ' 需保留 ' + reserve + ' GiB，未启动新的离线测试或开发构建。');
    }
    const volume = process.platform === 'win32' ? resolve(target, '/').toLowerCase() : target;
    if (free >= 20 || (seen.has(volume) && !(bulk && free < 10))) continue;
    seen.add(volume);
    const message = '[RPH] ' + target + ' 可用 ' + free.toFixed(2) + ' GiB';
    if (bulk && free < 10) throw storageError('PROJECT_STORAGE_LOW', message + '，不足 10 GiB，未启动大批量测试。');
    warn(message + '，低于 20 GiB，请检查测试输出。');
  }
}

async function exists(file) {
  try { await lstat(file); return true; }
  catch (error) { if (error.code === 'ENOENT') return false; throw error; }
}
async function load(file) {
  await assertUnlinkedPath(dirname(file));
  const stat = await lstat(file);
  if (!stat.isFile() || stat.nlink !== 1) throw storageError('STORAGE_RECORD', '需要独立普通文件：' + file);
  return JSON.parse(await readFile(file, 'utf8'));
}

// Windows 从不同终端打开同一工作区时，盘符可能换大小写。其余路径仍逐字核对。
function registeredPath(actual, expected) {
  if (actual === expected) return true;
  return process.platform === 'win32' && typeof actual === 'string' && /^[a-z]:/i.test(expected) &&
    actual[0]?.toUpperCase() === expected[0].toUpperCase() && actual.slice(1) === expected.slice(1);
}

function registration(paths, terminal) {
  const { id, kind, retention, endedAt, pid } = terminal;
  validatePolicy(kind, retention);
  const root = kind === 'test' ? projectTempRoot(paths, retention) : paths.buildRoot;
  const sourceRoot = join(root, id);
  if (!validId.test(id) || terminal.owner !== 'project-run' || terminal.state !== 'exited' || terminal.exitCode !== 0
      || terminal.signal !== null || !Number.isInteger(pid) || pid <= 0 || !Number.isFinite(Date.parse(endedAt))
      || !registeredPath(terminal.repositoryRoot, paths.repositoryRoot)
      || !registeredPath(terminal[kind === 'test' ? 'tempRoot' : 'buildRoot'], sourceRoot)) {
    throw storageError('STORAGE_PROTECTED', '缺少同一受管任务的成功记录。');
  }
  const record = { id, sourceRoot, kind, owner: terminal.owner, attestation: {
    state: 'ended', confirmedBy: terminal.owner, confirmedAt: endedAt, live: false, unknown: false,
    recovery: false, fixed: false, userData: false, processIds: [pid], ports: [],
  } };
  return { repositoryRoot: paths.repositoryRoot, managedRoots: [{ root, kind }], record,
    archive: { root: join(paths.storageRoot, 'recovery', 'cold'), identity: 'rph-runner-cold-v1', reserveBytes: 10 * GiB },
    receiptRoot: join(paths.storageRoot, 'recovery', 'receipts') };
}

// 只有调用方显式交还的独占目录才登记。普通 exited 和历史目录永不补登。
export async function registerSuccess(paths, terminal) {
  const options = registration(paths, terminal);
  const snapshot = await retirementSnapshot(options);
  const dir = queue(paths);
  await assertUnlinkedPath(dir);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, terminal.id + '.json'), JSON.stringify({ terminal, snapshot }), { flag: 'wx' });
}

export async function restoreRun(paths, id) {
  if (!validId.test(id)) throw storageError('STORAGE_RECORD', '请指定清退结果中的运行 ID。');
  const terminal = await load(join(paths.recordRoot, id, 'terminal.json'));
  const options = registration(paths, terminal);
  const receiptFile = join(options.receiptRoot, id + '.archived.json');
  const receipt = await load(receiptFile);
  if (terminal.id !== id || receipt.id !== id || !registeredPath(receipt.sourceRoot, options.record.sourceRoot)) {
    throw storageError('STORAGE_RECEIPT', '收据与受管任务不匹配。');
  }
  return restoreRetirement({ archive: options.archive, receiptFile, targetRoot: options.record.sourceRoot });
}

export function dueForRetirement(rows, now) {
  const counts = new Map();
  return [...rows].sort((a, b) => Date.parse(b.endedAt) - Date.parse(a.endedAt) || b.id.localeCompare(a.id))
    .filter(({ retention, endedAt, snapshot }) => {
      if (retention === 'unit' || retention === 'offline') return true;
      if (retention === 'ui') return now - Date.parse(endedAt) >= 3 * day;
      if (!snapshot.bytes) return false;
      const n = (counts.get(retention) ?? 0) + 1;
      counts.set(retention, n);
      return n > 3;
    });
}

export async function sweep(paths, { now = Date.now(), inactive = createWindowsInactiveCheck() } = {}) {
  const dir = queue(paths), rows = [], removed = [], protectedRuns = [];
  await assertUnlinkedPath(dir);
  if (!await exists(dir)) return { removed, protectedRuns };
  const protect = (id, error) => protectedRuns.push({ id, reason: error.message });
  for (const file of await readdir(dir)) {
    const id = file.slice(0, -5);
    if (!file.endsWith('.json') || !validId.test(id)) continue;
    try {
      if (await exists(join(paths.storageRoot, 'recovery', 'receipts', id + '.removed.json'))) continue;
      const recordRoot = join(paths.recordRoot, id);
      const terminal = await load(join(recordRoot, 'terminal.json'));
      const saved = await load(join(dir, file));
      if (terminal.id !== id || !isDeepStrictEqual(terminal, saved.terminal)) throw Error('交还记录已变化');
      const options = registration(paths, terminal);
      const keep = join(recordRoot, 'KEEP');
      if (await exists(keep)) throw Error('KEEP');
      if (terminal.retention === 'ui' && now - Date.parse(terminal.endedAt) < 3 * day) continue;
      if (!isDeepStrictEqual(await retirementSnapshot(options), saved.snapshot)) throw Error('交还后输出发生变化');
      rows.push({ ...terminal, snapshot: saved.snapshot, options, keep });
    } catch (error) { protect(id, error); }
  }
  for (const row of dueForRetirement(rows, now)) {
    try {
      const result = await archiveRetirement({ ...row.options, expectedInventory: row.snapshot, removeSource: true,
        assertInactive: async record => !await exists(row.keep) && await inactive(record) && !await exists(row.keep) });
      removed.push({ id: row.id, receiptFile: result.receiptFile, bytes: result.bytes });
    } catch (error) { protect(row.id, error); }
  }
  return { removed, protectedRuns };
}
