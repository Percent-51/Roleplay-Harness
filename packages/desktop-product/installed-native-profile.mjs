import * as nativeFs from 'node:fs/promises';
import { constants } from 'node:fs';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { containsPath } from '../desktop-release/layout.mjs';

const LOCAL_BUNDLES = Object.freeze({
  'dsh-better-sidebar': 'node_modules/dsh-better-sidebar',
  'dsh-tavern-plugin': 'tavern-plugin',
  'dsh-dream-skin': 'tavern-plugin/packages/dsh-dream-skin',
  'dsh-tavern-remote': 'tavern-plugin/packages/dsh-tavern-remote',
  'dsh-asset-library': 'tavern-plugin/packages/dsh-asset-library',
  'dsh-tavern-stage': 'tavern-plugin/packages/dsh-tavern-stage',
  'dsh-tavern-tts': 'tavern-plugin/packages/dsh-tavern-tts',
});
const fail = (code, message, cause) => Object.assign(new Error(message, { cause }), { code });
const defaultImport = url => import(url);
// Exact RETIRED_BUNDLES of the pinned native 0.2.1 app-boot; normalization belongs to initialization.
const RETIRED_BUNDLES = new Set(['@deepseek-ai/dsh-experimental-schedule-bundle']);
async function prospective(path, fs) {
  const tail = []; let parent = resolve(path);
  for (;;) {
    try { return join(await fs.realpath(parent), ...tail.reverse()); }
    catch (error) {
      if (error.code !== 'ENOENT' || dirname(parent) === parent) throw error;
      tail.push(basename(parent)); parent = dirname(parent);
    }
  }
}

/** Read normal CLI configuration and compute resolution; never boot a plugin, host or model. */
export async function inspectInstalledNativeProfile(layout, { importModule = defaultImport } = {}) {
  const anchor = layout.dependencyAnchor;
  const require = createRequire(anchor);
  const boot = await importModule(pathToFileURL(require.resolve('@deepseek-ai/dsh-app-boot')).href);
  const manifest = JSON.parse(await nativeFs.readFile(join(layout.profile.profileDir, 'package.json'), 'utf8'));
  if ((manifest.dsh?.profile?.bundles ?? []).some(name => RETIRED_BUNDLES.has(name))) {
    throw fail('DESKTOP_NATIVE_PROFILE_MIGRATION_REQUIRED', 'profile含原native已退休bundle；请在停止态沿初始化受管迁移后再检查。');
  }
  const profile = boot.loadProfileDirectory('dsh-tavern', layout.profile.profileDir, anchor);
  const managed = new Set(manifest.dshTavern.managedBundles);
  const fatal = profile.skippedBundles.filter(item => managed.has(item.packageName));
  if (fatal.length) {
    const error = fail('DESKTOP_NATIVE_BUNDLES', fatal.map(item => `${item.packageName}: ${item.reason}`).join('\n'));
    error.skippedBundles = fatal;
    throw error;
  }
  const resolution = await boot.createRuntimeResolution({ installAnchor: anchor, profile,
    home: join(layout.instanceRoot, 'home') });
  return { profileDir: profile.dir, bundles: profile.layers.map(layer => ({
    name: layer.packageName, directory: layer.packageDir, patchPaths: layer.patchPaths,
  })), skippedUserBundles: profile.skippedBundles, resolution: resolution.entries,
    localPackageNames: resolution.localPackageNames, linkedRoots: resolution.linkedRoots,
    userPatchCount: profile.patches.length };
}

/** Called by the stopped installed-product owner, with resolveInstalledNativeLayout's exact result. */
export async function initializeInstalledNativeProfile(layout, {
  importModule = defaultImport, fileSystem = nativeFs, createFiles,
} = {}) {
  const fs = fileSystem;
  const { sourceRoot, runtimeRoot, dependencyAnchor, instanceRoot, profile } = layout ?? {};
  const paths = [sourceRoot, runtimeRoot, dependencyAnchor, instanceRoot, profile?.profileDir,
    profile?.pluginPath, profile?.dataRoot, layout?.creatorProjectRoot, layout?.workbenchInstanceRoot];
  if (!paths.every(path => typeof path === 'string' && isAbsolute(path))
    || profile.host !== 'cli' || profile.dshVersion !== '0.2.1-rc.2'
    || profile.pluginPath !== join(sourceRoot, 'tavern-plugin')
    || dependencyAnchor !== join(runtimeRoot, 'node_modules', '@deepseek-ai', 'dsh', 'package.json')
    || profile.profileDir !== join(instanceRoot, 'home', 'profiles', 'tavern')
    || profile.dataRoot !== join(instanceRoot, 'home', 'profile-data', 'tavern', 'data')) {
    throw fail('DESKTOP_NATIVE_PROFILE_INPUT', '需要原installed-native-layout的准确CLI、profile和用户数据路径。');
  }
  const [source, runtime] = await Promise.all([fs.readFile(join(sourceRoot, 'package.json'), 'utf8').then(JSON.parse),
    fs.readFile(dependencyAnchor, 'utf8').then(JSON.parse)]);
  if (source.name !== 'dsh-profile-tavern' || source.version !== '3.3.0'
    || runtime.name !== '@deepseek-ai/dsh' || runtime.version !== '0.2.1-rc.2') {
    throw fail('DESKTOP_NATIVE_PROFILE_VERSION', 'Tavern3.3.0须配独立native0.2.1-rc.2。');
  }
  const official = await importModule(pathToFileURL(join(sourceRoot, 'bin', 'profile-configuration.mjs')).href);
  const { createDurableFilePromotion } = await importModule(pathToFileURL(
    join(sourceRoot, 'tavern-plugin', 'lib', 'durable-file-promotion.js')).href);
  const rawFiles = createFiles ? createFiles(createDurableFilePromotion) : createDurableFilePromotion();
  const deferred = new Map(); let firstWriteError;
  const files = {
    async write(path, text) {
      if (deferred.has(path)) throw deferred.get(path);
      try {
        const result = await rawFiles.write(path, text);
        if (result.status !== 'promoted') {
          const error = fail('DESKTOP_NATIVE_PROFILE_DEFERRED', `配置尚未提升到实际目标：${path}`);
          Object.assign(error, result); deferred.set(path, error); throw error;
        }
        return result;
      } catch (error) { firstWriteError ??= error; throw error; }
    },
    async remove(path) { if (deferred.has(path)) throw deferred.get(path); return rawFiles.remove(path); },
  };
  const root = await prospective(instanceRoot, fs), directory = await prospective(profile.profileDir, fs);
  if (directory !== profile.profileDir || !containsPath(root, directory) || containsPath(sourceRoot, root) || containsPath(runtimeRoot, root)
    || containsPath(root, sourceRoot) || containsPath(root, runtimeRoot)) {
    throw fail('DESKTOP_NATIVE_PROFILE_INPUT', '用户profile不得越过实例根或与固定安装资源重叠。');
  }
  for (const path of [profile.dataRoot, layout.creatorProjectRoot]) {
    if (!containsPath(await prospective(layout.workbenchInstanceRoot, fs), await prospective(path, fs))) {
      throw fail('DESKTOP_NATIVE_PROFILE_INPUT', `用户数据或作者项目解析越界：${path}`);
    }
  }
  await fs.mkdir(directory, { recursive: true });
  const installation = (await importModule(pathToFileURL(join(sourceRoot, 'bin', 'installation-state.cjs')).href)).default;
  const stamp = `rph-${randomUUID()}`, snapshots = [], links = [], backups = [];
  const exists = async path => {
    try { return await fs.lstat(path); } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  };
  async function checkConfiguration(path) {
    const stat = await exists(path);
    if (stat && (!stat.isFile() || stat.isSymbolicLink()
      || !containsPath(directory, await prospective(path, fs)))) {
      throw fail('DESKTOP_NATIVE_PROFILE_FILE', `配置必须为profile内普通文件：${path}`);
    }
  }
  async function snapshot(path) {
    if (!containsPath(directory, await prospective(path, fs))) {
      throw fail('DESKTOP_NATIVE_PROFILE_FILE', `配置解析到了profile之外：${path}`);
    }
    const stat = await exists(path);
    if (stat && !stat.isFile()) throw fail('DESKTOP_NATIVE_PROFILE_FILE', `配置目标不是普通文件：${path}`);
    const original = stat ? await fs.readFile(path) : null;
    if (stat) { const backup = `${path}.backup.${stamp}`;
      await fs.copyFile(path, backup, constants.COPYFILE_EXCL); backups.push(backup); }
    const value = { path, original }; snapshots.push(value); return value;
  }
  let transaction, lease, retainLease = false, operationError;
  try {
    const dshHome = join(instanceRoot, 'home'), priorInstallation = installation.readInstallation(dshHome);
    // Preserve the original blocked attempt rather than letting a new attempt reclaim its lock.
    lease = installation.acquireInstallation({ dshHome, sourceRoot,
      ...(priorInstallation?.unsafeToRetry || priorInstallation?.state === 'blocked'
        ? { attemptId: priorInstallation.attemptId } : {}) });
    await checkConfiguration(join(directory, 'package.json'));
    await checkConfiguration(join(directory, 'cordis.patch.yml'));
    const current = official.loadProfileManifest({ profileDir: directory, timestamp: stamp });
    if (current.name && current.name !== 'dsh-profile-tavern') {
      throw fail('DESKTOP_NATIVE_PROFILE_OWNER', `目标profile已属于其他项目：${current.name}`);
    }
    const manifest = official.mergeProfileManifest({ source, current, pluginPath: profile.pluginPath,
      dataRoot: profile.dataRoot, host: 'cli', dshVersion: runtime.version });
    manifest.dsh.profile.bundles = manifest.dsh.profile.bundles.filter(name => !RETIRED_BUNDLES.has(name));
    const patchText = official.prepareProfilePatch({ profileDir: directory,
      templateText: await fs.readFile(join(sourceRoot, 'cordis.patch.yml'), 'utf8'),
      legacyManagedText: await fs.readFile(join(sourceRoot, 'config', 'legacy-profile-patch-v0.6.yml'), 'utf8'),
      profileConfigurationVersion: current.dshTavern?.profileConfigurationVersion, host: 'cli', timestamp: stamp });
    const workspaceText = official.prepareProfileWorkspace(await fs.readFile(join(sourceRoot, 'pnpm-workspace.yaml'), 'utf8'), manifest);
    const yaml = await importModule(pathToFileURL(createRequire(join(sourceRoot, 'package.json')).resolve('yaml')).href);
    const patchPaths = Object.values(yaml.parse(workspaceText)?.patchedDependencies ?? {}).filter(path => typeof path === 'string' && path);
    const patchTargets = [];
    for (const relative of patchPaths) {
      const target = resolve(directory, relative), sourcePath = resolve(sourceRoot, relative);
      if (isAbsolute(relative) || !containsPath(directory, target) || !containsPath(sourceRoot, sourcePath)) {
        throw fail('DESKTOP_NATIVE_PROFILE_FILE', `依赖patch路径越界：${relative}`);
      }
      await fs.readFile(sourcePath); patchTargets.push(target);
    }
    const linkPlan = [];
    for (const [name, relative] of Object.entries(LOCAL_BUNDLES)) {
      if (!manifest.dshTavern.managedBundles.includes(name)) continue;
      const target = await fs.realpath(join(sourceRoot, relative));
      const pkg = JSON.parse(await fs.readFile(join(target, 'package.json'), 'utf8'));
      if (!containsPath(sourceRoot, target) || pkg.name !== name) {
        throw fail('DESKTOP_NATIVE_BUNDLES', `本地bundle来源不符：${name}`);
      }
      linkPlan.push({ name, path: join(directory, 'node_modules', name), target });
    }
    // Preimages cover the main transaction too: its own begin() can fail during restoration.
    await snapshot(join(directory, 'package.json'));
    if (patchText !== undefined) await snapshot(join(directory, 'cordis.patch.yml'));
    await snapshot(join(directory, 'pnpm-workspace.yaml'));
    for (const path of patchTargets) await snapshot(path);
    transaction = await official.beginProfileConfigurationUpdate({ profileDir: directory, manifest, patchText, timestamp: stamp, files });
    await files.write(join(directory, 'pnpm-workspace.yaml'), workspaceText);
    official.syncProfileDependencyPatches({ sourceRoot, profileDir: directory, workspaceText });
    for (const plan of linkPlan) {
      if (!containsPath(directory, await prospective(dirname(plan.path), fs))) {
        throw fail('DESKTOP_NATIVE_PROFILE_LINK', `bundle父目录越过profile：${plan.path}`);
      }
      await fs.mkdir(dirname(plan.path), { recursive: true });
      const stat = await exists(plan.path);
      if (stat) {
        const currentTarget = await fs.realpath(plan.path).catch(error => { if (error.code === 'ENOENT') return null; throw error; });
        if (currentTarget === plan.target) continue;
        // Windows packaged-process junctions can lstat as Directory; canonical traversal still identifies the redirect.
        const localPath = join(await fs.realpath(dirname(plan.path)), basename(plan.path));
        if (!stat.isSymbolicLink() && (!stat.isDirectory() || !currentTarget || currentTarget.toLowerCase() === localPath.toLowerCase())) {
          if (!stat.isDirectory() || currentTarget?.toLowerCase() !== localPath.toLowerCase()) {
            throw fail('DESKTOP_NATIVE_PROFILE_LINK', `原bundle位置不是可恢复包目录：${plan.path}`);
          }
          const existingPackage = JSON.parse(await fs.readFile(join(plan.path, 'package.json'), 'utf8'));
          if (existingPackage.name !== plan.name) throw fail('DESKTOP_NATIVE_PROFILE_LINK', `原bundle包身份不符：${plan.path}`);
        }
        const backup = `${plan.path}.backup.${stamp}`;
        await fs.rename(plan.path, backup); backups.push(backup); links.push({ ...plan, backup, created: false });
      } else links.push({ ...plan, backup: null, created: false });
      await fs.symlink(plan.target, plan.path, process.platform === 'win32' ? 'junction' : 'dir');
      links.at(-1).created = true;
    }
    for (const path of [profile.dataRoot, layout.creatorProjectRoot]) {
      await fs.mkdir(path, { recursive: true });
      if (!containsPath(await fs.realpath(layout.workbenchInstanceRoot), await fs.realpath(path))) {
        throw fail('DESKTOP_NATIVE_PROFILE_INPUT', `用户数据或作者项目解析越界：${path}`);
      }
    }
    const result = await inspectInstalledNativeProfile(layout, { importModule });
    lease.assertOwnership();
    transaction.commit();
    return { ...result, manifest, backups, managedLinks: linkPlan, initialized: !current.name };
  } catch (caught) {
    const error = firstWriteError ?? caught, recoveryErrors = [];
    operationError = error;
    // A deferred target retains its pending snapshot and unchanged original; never remove it here.
    for (const link of links.reverse()) {
      try {
        if (link.created) {
          try { await fs.unlink(link.path); }
          catch (failure) { if (!['EPERM', 'EISDIR'].includes(failure.code)) throw failure; await fs.rmdir(link.path); }
        }
        if (link.backup) await fs.rename(link.backup, link.path);
      }
      catch (failure) { recoveryErrors.push(failure); }
    }
    for (const { path, original } of snapshots.reverse()) {
      if (deferred.has(path)) continue;
      try { if (original === null) await files.remove(path); else await files.write(path, original); }
      catch (failure) { recoveryErrors.push(failure); }
    }
    if (Object.isExtensible(error)) {
      error.profileBackups = backups; error.profileRecoveryErrors = recoveryErrors;
      error.deferredWrites = [...deferred.values()].map(({ recoveryPath, status, revision }) => ({ recoveryPath, status, revision }));
    }
    retainLease = deferred.size > 0 || recoveryErrors.length > 0;
    if (retainLease && lease) {
      try { lease.retain(`${error.code ?? 'PROFILE_FAILURE'}: ${error.message}`, { ownerDone: true }); }
      catch (failure) { recoveryErrors.push(failure); }
    }
    throw error;
  } finally {
    if (lease && !retainLease) {
      try { lease.release(); }
      catch (error) { if (!operationError) throw error; operationError.profileRecoveryErrors.push(error); }
    }
  }
}
