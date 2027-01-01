import * as nativeFs from 'node:fs/promises';
import { constants } from 'node:fs';
import { isAbsolute, join } from 'node:path';

export const PROFILE_FILES = Object.freeze({
  manifest: 'package.json', patch: 'cordis.patch.yml', lock: 'lock',
  backup: 'cordis.patch.yml.roleplay-harness.bak',
  incomplete: '.roleplay-harness-profile-incomplete.json',
  owned: '.roleplay-harness-profile-owned.json',
});

const profileError = (code, message, cause) => Object.assign(new Error(message, { cause }), { code });

function parseLockPid(raw) {
  const text = String(raw ?? '').replace(/^\uFEFF/, '').trim();
  if (!text) return null;
  if (/^\d+$/.test(text)) {
    const pid = Number(text);
    return Number.isSafeInteger(pid) && pid > 0 ? pid : null;
  }
  try {
    const parsed = JSON.parse(text);
    const pid = Number(parsed?.pid);
    return Number.isSafeInteger(pid) && pid > 0 ? pid : null;
  } catch {
    return null;
  }
}

function isPidAlive(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === 'EPERM';
  }
}

/**
 * 在原 DesktopProjectManager 的同目录 lock 下进行一次性初始化。
 * 既存完整 profile 原样复用；遇已退出进程的死锁时自动探活自愈并清理孤儿 incomplete；
 * 未知格式锁或存活进程锁不抢占，交原 owner 恢复。
 * fileSystem 只作为可回放文件错误的测试边界，生产使用原生 fs。
 */
export async function initializeProductProfile({ profileDir, bundles, patch, initProfile,
  fileSystem = nativeFs } = {}) {
  if (typeof profileDir !== 'string' || !isAbsolute(profileDir)
    || !Array.isArray(bundles) || bundles.some(id => typeof id !== 'string')
    || typeof patch !== 'string' || typeof initProfile !== 'function') {
    throw profileError('DESKTOP_PROFILE_INPUT', '初始化需要绝对 profileDir、bundles、可信 patch 和原 initProfile。');
  }
  const fs = fileSystem;
  await fs.mkdir(profileDir, { recursive: true, mode: 0o700 });
  const directory = await fs.realpath(profileDir);
  const paths = Object.fromEntries(Object.entries(PROFILE_FILES).map(([key, name]) => [key, join(directory, name)]));
  let lock;
  let recoveredDeadLock = false;
  try {
    lock = await fs.open(paths.lock, 'wx', 0o600);
  } catch (error) {
    if (error.code === 'EEXIST') {
      let existingPid = null;
      try {
        existingPid = parseLockPid(await fs.readFile(paths.lock, 'utf8'));
      } catch {
        existingPid = null;
      }
      if (existingPid !== null && !isPidAlive(existingPid)) {
        try { await fs.unlink(paths.lock); } catch (unlinkErr) { if (unlinkErr?.code !== 'ENOENT') throw error; }
        try {
          lock = await fs.open(paths.lock, 'wx', 0o600);
          recoveredDeadLock = true;
        } catch (retryErr) {
          if (retryErr.code === 'EEXIST') {
            throw profileError('DESKTOP_PROFILE_BUSY', '已有 profile lock；请等待当前初始化完成或交原 owner 恢复。', retryErr);
          }
          throw retryErr;
        }
      } else {
        throw profileError('DESKTOP_PROFILE_BUSY', '已有 profile lock；请等待原进程退出或交原 owner 恢复。', error);
      }
    } else {
      throw error;
    }
  }

  let result;
  let failure;
  try {
    await lock.writeFile(JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }) + '\n', 'utf8');
    await lock.sync();
    const present = async path => {
      try { await fs.lstat(path); return true; }
      catch (error) { if (error.code === 'ENOENT') return false; throw error; }
    };
    if (recoveredDeadLock && await present(paths.incomplete)) {
      await fs.unlink(paths.incomplete);
      // 若崩在写入半途且未形成 owned 标记，清理孤儿半成品文件以便重新完整初始化
      if (!(await present(paths.owned))) {
        for (const orphan of [paths.manifest, paths.patch, paths.backup]) {
          try { await fs.unlink(orphan); } catch (unlinkErr) { if (unlinkErr?.code !== 'ENOENT') throw unlinkErr; }
        }
      }
    }
    const manifestExists = await present(paths.manifest);
    const patchExists = await present(paths.patch);
    const incompleteExists = await present(paths.incomplete);
    const ownedExists = await present(paths.owned);
    if (incompleteExists || manifestExists !== patchExists || (ownedExists && !manifestExists)) {
      throw profileError('DESKTOP_PROFILE_PARTIAL', 'profile 初始化未完成；保留现有文件及备份，请交原 owner 恢复。');
    }
    if (manifestExists && patchExists) {
      result = { profileDir: directory, initialized: false };
    } else {
      // 必须早于上游创建：即使 initProfile 已写完两文件后失败，下一次也不能误认成功。
      await fs.writeFile(paths.incomplete, JSON.stringify({ format: 'roleplay-harness-profile-incomplete@1' }) + '\n', { flag: 'wx', mode: 0o600 });
      await initProfile(directory, [...bundles]);
      if (!(await present(paths.manifest)) || !(await present(paths.patch))) {
        throw profileError('DESKTOP_PROFILE_PARTIAL', '原 initProfile 未建立完整 manifest 和 patch；保留现场。');
      }
      // 上游没有 patch 参数；先保其刚建模板，再投影产品可信 patch。
      await fs.copyFile(paths.patch, paths.backup, constants.COPYFILE_EXCL);
      await fs.writeFile(paths.patch, patch, 'utf8');
      await fs.writeFile(paths.owned, JSON.stringify({ format: 'roleplay-harness-profile-owned@1' }) + '\n', { flag: 'wx', mode: 0o600 });
      await fs.unlink(paths.incomplete);
      result = { profileDir: directory, initialized: true };
    }
  } catch (error) {
    failure = error;
  }

  // 只释放自己刚创建的 lock；清理错误不能遮盖初始化的原始错误。
  const cleanupErrors = [];
  try { await lock.close(); } catch (error) { cleanupErrors.push(error); }
  try { await fs.unlink(paths.lock); } catch (error) { cleanupErrors.push(error); }
  if (failure) {
    if (cleanupErrors.length && Object.isExtensible(failure)) {
      Object.defineProperty(failure, 'profileCleanupErrors', { value: cleanupErrors });
    }
    throw failure;
  }
  if (cleanupErrors.length) throw cleanupErrors[0];
  return result;
}
