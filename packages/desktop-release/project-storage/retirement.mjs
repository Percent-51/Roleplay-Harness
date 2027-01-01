import * as nativeFs from 'node:fs/promises';
import { constants } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { randomUUID } from 'node:crypto';
import { workspaceReserveBytes } from './paths.mjs';

const error = (code, message) => Object.assign(new Error(message), { code });
const fsFor = dependencies => ({ ...nativeFs, ...dependencies?.fs });
const absolute = value => {
  if (typeof value !== 'string' || !isAbsolute(value)) throw error('STORAGE_PATH', '需要明确绝对路径。');
  return resolve(value);
};
const same = (a, b) => process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
const contains = (root, target) => {
  const r = relative(root, target);
  return r === '' || (!r.startsWith(`..${sep}`) && r !== '..' && !isAbsolute(r));
};
const overlap = (a, b) => contains(a, b) || contains(b, a);
const safeId = value => {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,99}$/.test(value)
    || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(value)) throw error('STORAGE_RECORD', 'id须为安全单路径段。');
  return value;
};
async function statMaybe(fs, path) {
  try { return await fs.lstat(path); } catch (failure) { if (failure.code === 'ENOENT') return null; throw failure; }
}
async function plainAncestors(fs, path) {
  for (let cursor = absolute(path); ; cursor = dirname(cursor)) {
    if (basename(cursor).toLowerCase() === '.git') throw error('STORAGE_GIT', `禁止Git路径：${cursor}`);
    const stat = await statMaybe(fs, cursor);
    if (stat?.isSymbolicLink()) throw error('STORAGE_LINK', `禁止链接祖先：${cursor}`);
    if (dirname(cursor) === cursor) break;
  }
}
async function jsonFile(fs, path) {
  await plainAncestors(fs, path);
  const stat = await fs.lstat(path);
  if (!stat.isFile() || stat.isSymbolicLink()) throw error('STORAGE_RECORD', `需要普通记录文件：${path}`);
  return JSON.parse(await fs.readFile(path, 'utf8'));
}
async function newJson(fs, path, value) {
  await plainAncestors(fs, path);
  await fs.writeFile(path, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });
}
function attested(record) {
  const a = record?.attestation;
  return ['test', 'build'].includes(record?.kind) && a?.state === 'ended'
    && typeof record.owner === 'string' && record.owner.length > 0 && a.confirmedBy === record.owner
    && typeof a.confirmedAt === 'string' && Number.isFinite(Date.parse(a.confirmedAt))
    && ['live', 'unknown', 'recovery', 'fixed', 'userData'].every(key => a[key] === false);
}
async function managedSource(fs, options, record) {
  safeId(record.id);
  if (!attested(record)) throw error('STORAGE_PROTECTED', '仅原owner已确证ended且无活动/未知/恢复/固定/用户数据的build/test可退役。');
  const source = absolute(record.sourceRoot);
  await plainAncestors(fs, source);
  const repo = absolute(options.repositoryRoot);
  let found = false;
  for (const declaration of options.managedRoots ?? []) {
    const root = absolute(typeof declaration === 'string' ? declaration : declaration.root);
    const kind = typeof declaration === 'string' ? (basename(root) === 'temp' ? 'test' : 'build') : declaration.kind;
    if (dirname(root) === root || contains(root, repo)) throw error('STORAGE_MANAGED_ROOT', '受管根不能是盘根、仓库或仓库祖先。');
    await plainAncestors(fs, root);
    const standard = basename(dirname(root)) === 'project-storage' && basename(dirname(dirname(root))) === '.local'
      && ((basename(root) === 'temp' && kind === 'test') || (basename(root) === 'builds' && kind === 'build'));
    if (!standard) {
      const marker = await jsonFile(fs, join(root, '.project-managed-root.json'));
      if (marker.format !== 'roleplay-harness-managed-root@1' || marker.kind !== kind || !['build', 'test'].includes(kind)) {
        throw error('STORAGE_MANAGED_ROOT', '非标准受管根必须预登记准确用途marker。');
      }
    }
    if (!same(root, source) && contains(root, source) && kind === record.kind) found = true;
  }
  if (!found) throw error('STORAGE_OUTSIDE', `源不在准确用途受管根内部：${source}`);
  const stat = await fs.lstat(source);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw error('STORAGE_SOURCE', '源须为普通目录。');
  return source;
}
async function inactive(check, record) {
  if (typeof check !== 'function' || await check(record) !== true) throw error('STORAGE_INACTIVE', '需要原owner当前无活动/未知引用的明确核验。');
}
const meta = stat => ({ size: stat.size, mtimeMs: stat.mtimeMs, ctimeMs: stat.ctimeMs, ino: stat.ino, dev: stat.dev, mode: stat.mode });
async function inventory(fs, root) {
  await plainAncestors(fs, root);
  const rootStat = await fs.lstat(root);
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) throw error('STORAGE_SOURCE', '需要普通目录。');
  const entries = [];
  async function walk(directory) {
    const names = (await fs.readdir(directory)).sort();
    for (const name of names) {
      if (name.toLowerCase() === '.git') throw error('STORAGE_GIT', `树含.git，整项保护：${directory}`);
      const path = join(directory, name);
      const stat = await fs.lstat(path);
      if (stat.isSymbolicLink() || (!stat.isDirectory() && !stat.isFile()) || (stat.isFile() && stat.nlink > 1)) {
        throw error('STORAGE_LINK', `树含链接或特殊文件，整项保护：${path}`);
      }
      entries.push({ path: relative(root, path).split(sep).join('/'), type: stat.isDirectory() ? 'directory' : 'file', ...meta(stat) });
      if (stat.isDirectory()) await walk(path);
    }
  }
  await walk(root);
  entries.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  return { rootMeta: meta(rootStat), entries, bytes: entries.reduce((n, row) => n + (row.type === 'file' ? row.size : 0), 0) };
}
function equalInventory(a, b, stable = false) {
  const shape = value => value.entries.map(row => ({ path: row.path, type: row.type, size: row.type === 'file' ? row.size : 0 }));
  if (JSON.stringify(shape(a)) !== JSON.stringify(shape(b))) throw error('STORAGE_INVENTORY', '完整相对路径/类型/字节清单不等。');
  if (stable && JSON.stringify(a) !== JSON.stringify(b)) throw error('STORAGE_SOURCE_CHANGED', '源在归档期间变化，保源。');
}
function child(root, relativePath) {
  if (typeof relativePath !== 'string' || relativePath.length === 0 || relativePath.includes('\\')
    || relativePath.split('/').some(part => part === '..' || part === '.' || part === '' || part.toLowerCase() === '.git')) {
    throw error('STORAGE_INVENTORY', '清单路径不合法。');
  }
  const path = resolve(root, relativePath);
  if (same(root, path) || !contains(root, path)) throw error('STORAGE_OUTSIDE', '清单路径越界。');
  return path;
}
async function equalFile(fs, first, second, bytes) {
  await plainAncestors(fs, first); await plainAncestors(fs, second);
  for (const path of [first, second]) {
    const stat = await fs.lstat(path);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink > 1 || stat.size !== bytes) throw error('STORAGE_CONTENT', `普通文件/字节不符：${path}`);
  }
  const a = await fs.open(first, 'r');
  let b;
  try {
    b = await fs.open(second, 'r');
    const one = Buffer.alloc(128 * 1024), two = Buffer.alloc(one.length);
    let offset = 0;
    while (offset < bytes) {
      const count = Math.min(one.length, bytes - offset);
      const [ar, br] = await Promise.all([a.read(one, 0, count, offset), b.read(two, 0, count, offset)]);
      if (ar.bytesRead !== count || br.bytesRead !== count || !one.subarray(0, count).equals(two.subarray(0, count))) {
        throw error('STORAGE_CONTENT', `副本全文不等：${first}`);
      }
      offset += count;
    }
  } finally { await a.close(); if (b) await b.close(); }
}
async function equalTrees(fs, first, second, manifest) {
  equalInventory(manifest, await inventory(fs, first));
  equalInventory(manifest, await inventory(fs, second));
  for (const row of manifest.entries) if (row.type === 'file') await equalFile(fs, child(first, row.path), child(second, row.path), row.size);
}
async function copyTree(fs, source, target, manifest, existingEmpty = false) {
  await plainAncestors(fs, target);
  if (!existingEmpty) await fs.mkdir(target);
  for (const row of manifest.entries) {
    const to = child(target, row.path);
    await plainAncestors(fs, child(source, row.path)); await plainAncestors(fs, to);
    if (row.type === 'directory') await fs.mkdir(to);
    else await fs.copyFile(child(source, row.path), to, constants.COPYFILE_EXCL);
  }
}
async function checkCopySpace(fs, root, reserve, manifest) {
  const stat = await fs.statfs(root, { bigint: true });
  const block = BigInt(stat.bsize);
  let need = BigInt(reserve);
  if (manifest) {
    // 不能按源盘压缩后的大小预算目标盘。用普通文件的整块数，另给目录留块。
    need = BigInt(Math.max(reserve, workspaceReserveBytes(root))) + block;
    for (const row of manifest.entries) {
      need += row.type === 'directory' ? block : (BigInt(row.size) + block - 1n) / block * block;
    }
  }
  if (BigInt(stat.bavail) * block < need) throw error('STORAGE_ARCHIVE_SPACE', '目标盘不足以容纳副本并保留所需空间。');
}
async function archiveIdentity(fs, declaration, manifest) {
  const root = absolute(declaration?.root);
  await plainAncestors(fs, root);
  const markerFile = join(root, declaration?.markerFile ?? '.project-archive-identity.json');
  if (dirname(markerFile) !== root) throw error('STORAGE_ARCHIVE', 'identity marker须在预登记归档根直属。');
  const marker = await jsonFile(fs, markerFile);
  if (marker.format !== 'roleplay-harness-archive-root@1' || typeof declaration.identity !== 'string'
    || declaration.identity.length === 0 || marker.identity !== declaration.identity) throw error('STORAGE_ARCHIVE_IDENTITY', '外盘/归档根身份不符。');
  const reserve = declaration.reserveBytes ?? 64 * 1024 * 1024;
  if (!Number.isSafeInteger(reserve) || reserve < 0) throw error('STORAGE_ARCHIVE', 'reserveBytes须为非负安全整数。');
  await checkCopySpace(fs, root, reserve, manifest);
  return root;
}

// 受管任务在交还时冻结清单；日后归档不能把晚到的文件当作原批次。
export async function retirementSnapshot(options) {
  const source = await managedSource(nativeFs, options, options.record);
  return inventory(nativeFs, source);
}

// Opt in per source, never by searching for a similar folder. The donor must
// be a directly archived tree, not another reference or a live installation.
async function existingCopy(fs, options, record, source, manifest) {
  const id = safeId(record.reuseArchiveId), root = absolute(options.receiptRoot);
  if (same(id, record.id) || !options.expectedInventory || options.removeSource === true)
    throw error('STORAGE_RECEIPT', '复用须指定另一独立副本、冻结清单并单独确认移出。');
  equalInventory(options.expectedInventory, manifest, true);
  const { receipt, archiveManifest } = await readArchive(fs, {
    archive: options.archive, receiptFile: join(root, id + '.archived.json'),
  }, false);
  if (receipt.id !== id || receipt.owner !== record.owner || receipt.kind !== record.kind ||
      !same(receipt.inventoryFile, join(root, id + '.inventory.json')) || overlap(source, absolute(receipt.sourceRoot)))
    throw error('STORAGE_RECEIPT', '仅能复用同一负责人、同用途、独立的完整归档。');
  equalInventory(manifest, archiveManifest);
  return { path: receipt.archivePath, archiveManifest };
}

/** 默认只预览；runner exited/failed不等原owner的ended证明。 */
export async function previewRetirement(options, dependencies = {}) {
  const fs = fsFor(dependencies), results = [];
  for (const record of options.records ?? []) {
    try {
      const source = await managedSource(fs, options, record);
      const manifest = await inventory(fs, source);
      if (!options.assertInactive) results.push({ id: record.id, sourceRoot: source, status: 'needs-inactive-check', bytes: manifest.bytes });
      else {
        await inactive(options.assertInactive, record);
        if (record.reuseArchiveId !== undefined) {
          const copy = await existingCopy(fs, options, record, source, manifest);
          await equalTrees(fs, source, copy.path, manifest);
        }
        results.push({ id: record.id, sourceRoot: source, status: 'eligible', bytes: manifest.bytes,
          ...(record.reuseArchiveId && { reuseArchiveId: record.reuseArchiveId }) });
      }
    } catch (failure) { results.push({ id: record?.id, sourceRoot: record?.sourceRoot, status: 'protected', error: { code: failure.code, message: failure.message } }); }
  }
  return { format: 'roleplay-harness-retirement-preview@1', executed: false, results };
}

/** 完整副本/稳定性通过才出不可变receipt；removeSource必须显式true。 */
export async function archiveRetirement(options, dependencies = {}) {
  const fs = fsFor(dependencies), record = options.record;
  const source = await managedSource(fs, options, record);
  await inactive(options.assertInactive, record);
  const before = await inventory(fs, source);
  if (options.expectedInventory) equalInventory(options.expectedInventory, before, true);
  const reuse = record.reuseArchiveId === undefined ? null : await existingCopy(fs, options, record, source, before);
  const archiveRoot = await archiveIdentity(fs, options.archive, reuse ? undefined : before);
  const ownPath = join(archiveRoot, safeId(record.id));
  const target = reuse ? reuse.path : ownPath;
  const receiptRoot = absolute(options.receiptRoot);
  if (overlap(source, archiveRoot) || overlap(source, receiptRoot) || overlap(target, receiptRoot)) throw error('STORAGE_OVERLAP', '源、副本与本地收据不能重叠。');
  await plainAncestors(fs, receiptRoot);
  await fs.mkdir(receiptRoot, { recursive: true });
  const receiptFile = join(receiptRoot, `${record.id}.archived.json`);
  if (await statMaybe(fs, receiptFile) || await statMaybe(fs, ownPath)) throw error('STORAGE_EXISTS', '副本或收据已存在，不覆盖。');
  if (!reuse) await copyTree(fs, source, target, before);
  const verifiedArchive = await inventory(fs, target);
  if (reuse) equalInventory(reuse.archiveManifest, verifiedArchive, true);
  await equalTrees(fs, source, target, before);
  equalInventory(verifiedArchive, await inventory(fs, target), true);
  equalInventory(before, await inventory(fs, source), true);
  await inactive(options.assertInactive, record);
  await archiveIdentity(fs, options.archive);
  // 最后异步准入/身份检查不能给改变后的副本重新授证。
  // 再核完整正文，并仅保存此前已证明同版的归档清单。
  await equalTrees(fs, source, target, before);
  equalInventory(before, await inventory(fs, source), true);
  equalInventory(verifiedArchive, await inventory(fs, target), true);
  const inventoryFile = join(receiptRoot, `${record.id}.inventory.json`);
  if (reuse) {
    const bytes = Buffer.byteLength(JSON.stringify({ source: before, archive: verifiedArchive }, null, 2));
    await checkCopySpace(fs, receiptRoot, workspaceReserveBytes(receiptRoot) + bytes + 65536);
  }
  await newJson(fs, inventoryFile, { format: 'roleplay-harness-retirement-inventory@1', source: before, archive: verifiedArchive });
  const receipt = { format: 'roleplay-harness-retirement-receipt@1', state: 'archived', id: record.id,
    ...(reuse && { reuseArchiveId: record.reuseArchiveId }),
    owner: record.owner, kind: record.kind, sourceRoot: source, archiveRoot, archiveIdentity: options.archive.identity,
    archivePath: target, inventoryFile, bytes: before.bytes, files: before.entries.filter(row => row.type === 'file').length,
    directories: before.entries.filter(row => row.type === 'directory').length, verifiedAt: new Date().toISOString(), sourceRemoved: false };
  await newJson(fs, receiptFile, receipt);
  if (options.removeSource === true) await removeArchivedSource({ ...options, receiptFile }, dependencies);
  return { ...receipt, receiptFile, sourceRemoved: options.removeSource === true };
}
async function readArchive(fs, options, allowReuse = true) {
  const receiptFile = absolute(options.receiptFile);
  const receipt = await jsonFile(fs, receiptFile);
  if (receipt.format !== 'roleplay-harness-retirement-receipt@1' || receipt.state !== 'archived') throw error('STORAGE_RECEIPT', '需要完整归档收据。');
  safeId(receipt.id);
  let archiveId = receipt.id;
  if (receipt.reuseArchiveId !== undefined) {
    if (!allowReuse) throw error('STORAGE_RECEIPT', '归档副本不能转引。');
    archiveId = safeId(receipt.reuseArchiveId);
    if (same(archiveId, receipt.id)) throw error('STORAGE_RECEIPT', '归档不能指向自己。');
  }
  const root = await archiveIdentity(fs, options.archive);
  if (!same(root, receipt.archiveRoot) || options.archive.identity !== receipt.archiveIdentity
    || !same(join(root, archiveId), absolute(receipt.archivePath))) throw error('STORAGE_RECEIPT', '收据与准确归档身份/位置不等。');
  if (dirname(absolute(receipt.inventoryFile)) !== dirname(receiptFile)) throw error('STORAGE_RECEIPT', 'inventory须与本地收据同目录。');
  const saved = await jsonFile(fs, receipt.inventoryFile);
  const manifest = saved.source;
  if (saved.format !== 'roleplay-harness-retirement-inventory@1' || !Array.isArray(manifest?.entries) || !Array.isArray(saved.archive?.entries)) throw error('STORAGE_RECEIPT', '缺完整inventory。');
  for (const row of [...manifest.entries, ...saved.archive.entries]) {
    child(receipt.archivePath, row.path);
    if (!['file', 'directory'].includes(row.type) || !Number.isSafeInteger(row.size) || row.size < 0) throw error('STORAGE_RECEIPT', 'inventory类型/字节不合法。');
  }
  equalInventory(manifest, saved.archive);
  equalInventory(saved.archive, await inventory(fs, receipt.archivePath), true);
  return { receiptFile, receipt, manifest, archiveManifest: saved.archive };
}

/** 仅逐已验证普通文件unlink与空目录rmdir，不递归删除任何未知/.git。 */
export async function removeArchivedSource(options, dependencies = {}) {
  const fs = fsFor(dependencies);
  const { receiptFile, receipt, manifest, archiveManifest } = await readArchive(fs, options);
  if (receipt.id !== options.record.id || receipt.owner !== options.record.owner || receipt.kind !== options.record.kind ||
      receipt.reuseArchiveId !== options.record.reuseArchiveId || !same(receipt.sourceRoot, absolute(options.record.sourceRoot)))
    throw error('STORAGE_RECEIPT', '删除record不等归档源。');
  const source = await managedSource(fs, options, options.record);
  if (receipt.reuseArchiveId !== undefined) {
    const copy = await existingCopy(fs, options, options.record, source, manifest);
    equalInventory(copy.archiveManifest, archiveManifest, true);
  }
  await inactive(options.assertInactive, options.record);
  equalInventory(manifest, await inventory(fs, source), true);
  await equalTrees(fs, source, receipt.archivePath, manifest);
  equalInventory(archiveManifest, await inventory(fs, receipt.archivePath), true);
  const removedFile = join(dirname(receiptFile), `${receipt.id}.removed.json`);
  if (await statMaybe(fs, removedFile)) throw error('STORAGE_EXISTS', '已有清退结果，不覆盖。');
  await inactive(options.assertInactive, options.record);
  // 核验以后再次确认解析路径；文件级核验保留源变化/锁的原始错误。
  await managedSource(fs, options, options.record);
  for (const row of manifest.entries.filter(item => item.type === 'file')) {
    const file = child(source, row.path);
    await plainAncestors(fs, file);
    const stat = await fs.lstat(file);
    if (JSON.stringify(meta(stat)) !== JSON.stringify(({ size: row.size, mtimeMs: row.mtimeMs, ctimeMs: row.ctimeMs, ino: row.ino, dev: row.dev, mode: row.mode }))) {
      throw error('STORAGE_SOURCE_CHANGED', `删除前源变化：${file}`);
    }
    await equalFile(fs, file, child(receipt.archivePath, row.path), row.size);
    if (JSON.stringify(meta(await fs.lstat(file))) !== JSON.stringify(meta(stat))) throw error('STORAGE_SOURCE_CHANGED', `全文校验期间源变化：${file}`);
    await fs.unlink(file);
  }
  const dirs = manifest.entries.filter(row => row.type === 'directory').sort((a, b) => b.path.split('/').length - a.path.split('/').length);
  for (const row of dirs) { const dir = child(source, row.path); await plainAncestors(fs, dir); await fs.rmdir(dir); }
  await plainAncestors(fs, source); await fs.rmdir(source);
  await newJson(fs, removedFile, { format: 'roleplay-harness-retirement-removal@1', receiptFile, sourceRoot: source,
    sourceAbsent: true, completedAt: new Date().toISOString() });
  return { receiptFile, removedFile, sourceRemoved: true };
}

/** 从完整副本恢复到原位置或显式新空目录；不覆盖已有输出。 */
export async function restoreRetirement(options, dependencies = {}) {
  const fs = fsFor(dependencies);
  const { receiptFile, receipt, manifest, archiveManifest } = await readArchive(fs, options);
  const target = absolute(options.targetRoot ?? receipt.sourceRoot);
  if (overlap(target, receipt.archiveRoot) || overlap(target, dirname(receiptFile))) throw error('STORAGE_OVERLAP', '恢复不能覆盖归档/收据。');
  await plainAncestors(fs, target);
  const existing = await statMaybe(fs, target);
  if (existing && (!existing.isDirectory() || existing.isSymbolicLink() || (await fs.readdir(target)).length > 0)) throw error('STORAGE_EXISTS', '恢复目标须不存在或为空普通目录。');
  await fs.mkdir(dirname(target), { recursive: true });
  if (workspaceReserveBytes(target)) await checkCopySpace(fs, dirname(target), 0, manifest);
  await copyTree(fs, receipt.archivePath, target, manifest, Boolean(existing));
  await equalTrees(fs, receipt.archivePath, target, manifest);
  equalInventory(archiveManifest, await inventory(fs, receipt.archivePath), true);
  const restoredFile = join(dirname(receiptFile), `${receipt.id}.restored-${randomUUID()}.json`);
  await newJson(fs, restoredFile, { format: 'roleplay-harness-retirement-restoration@1', receiptFile,
    targetRoot: target, bytes: receipt.bytes, completedAt: new Date().toISOString() });
  return { restoredFile, targetRoot: target, verified: true };
}

/** 安装owner选择当前＋准确两回退；只预览，不执行安装目录删除。 */
export function previewInstallationRetention({ installedOwner, currentId, fallbackIds, versions }) {
  if (typeof installedOwner !== 'string' || !installedOwner || !Array.isArray(fallbackIds) || fallbackIds.length !== 2
    || new Set([currentId, ...fallbackIds]).size !== 3 || !Array.isArray(versions)) throw error('STORAGE_INSTALL_RETENTION', '需要原安装owner当前及准确两回退。');
  for (const id of [currentId, ...fallbackIds]) safeId(id);
  const retained = new Set([currentId, ...fallbackIds]);
  if ([...retained].some(id => !versions.some(row => row.id === id && row.owner === installedOwner))) throw error('STORAGE_INSTALL_RETENTION', '保留版本必须真实登记。');
  return { executed: false, retainedIds: [...retained], results: versions.map(row => ({ id: row.id, path: row.path,
    status: retained.has(row.id) || row.owner !== installedOwner || row.active !== false || row.recovery !== false
      || row.unknown !== false || row.state !== 'installed' ? 'protected' : 'candidate-owner-review' })) };
}
