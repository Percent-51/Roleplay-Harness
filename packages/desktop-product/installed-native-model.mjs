import * as nativeFs from 'node:fs/promises';
import { constants } from 'node:fs';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { containsPath } from '../desktop-release/layout.mjs';
import { prepareNativeProviderSupply } from './native-provider-supply.mjs';
import { resolveDesktopCredentialSource } from './native-credential-source.mjs';

const VERSION = '0.2.1-rc.2';
const ORIGINAL = Symbol.for('cordis.original');
const raw = value => value?.[ORIGINAL] ?? value;
const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);
const fail = (code, message) => Object.assign(new Error(message), { code });
const stale = () => fail('DESKTOP_NATIVE_MODEL_SOURCE_STALE', '原模型来源或原生配置已换代，请在实例停止后重新准备。');
const defaultImport = url => import(url);
const PROVIDERS = [
  { kind: 'pi-ai', module: '@deepseek-ai/dsh-llm-pi-ai' },
  { kind: 'deepseek-api-key', module: '@deepseek-ai/dsh-llm-deepseek-api-key' },
];
function flatten(rows) {
  return rows.flatMap(row => [row, ...(row.group && Array.isArray(row.config) ? flatten(row.config) : [])]);
}
function target(rows, module) {
  const matches = flatten(rows).filter(row => row.name === module && row.disabled !== true);
  return matches.length === 1 && typeof matches[0].id === 'string' ? matches[0] : undefined;
}

/** Persist original non-secret provider configuration in the stopped, already initialized native profile. */
export async function prepareInstalledNativeModel({ ctx, productRoot, instanceRoot, bootstrapDshHome,
  mainRuntimeAnchor, native, explicit, assertStopped } = {}, { fileSystem = nativeFs, importModule = defaultImport, createFiles } = {}) {
  const fs = fileSystem;
  if (![productRoot, instanceRoot, mainRuntimeAnchor, native?.sourceRoot, native?.dependencyAnchor, native?.profile?.profileDir]
    .every(path => typeof path === 'string' && isAbsolute(path)) || native.workbenchInstanceRoot !== instanceRoot
    || native.profile.host !== 'cli' || native.profile.dshVersion !== VERSION
    || native.profile.profileDir !== join(native.instanceRoot, 'home', 'profiles', 'tavern')
    || typeof assertStopped !== 'function') throw fail('DESKTOP_NATIVE_MODEL_INPUT', '须准确安装layout及原child停止态确认接口。');
  await assertStopped();
  const llm = ctx.get('llm'), settings = ctx.get('settings'), defaults = ctx.get('agentDefaultModel'), editor = ctx.get('configEditor');
  const selectionOf = () => {
    const current = explicit?.provider && explicit?.model ? explicit : defaults.currentSelection();
    return { provider: current.provider, model: current.model,
      ...(current.reasoningEffort === undefined ? {} : { reasoningEffort: current.reasoningEffort }) };
  };
  const selection = selectionOf();
  const needs = (reason, source) => ({ status: 'needs-source', selection, reason, ...(source ? { source } : {}) });
  const mainAnchor = mainRuntimeAnchor;
  const mainRequire = createRequire(mainAnchor), childRequire = createRequire(native.dependencyAnchor);
  const [mainManifest, childManifest] = await Promise.all([fs.readFile(mainAnchor, 'utf8').then(JSON.parse),
    fs.readFile(native.dependencyAnchor, 'utf8').then(JSON.parse)]);
  if (mainManifest.name !== '@deepseek-ai/dsh' || mainManifest.version !== '0.2.2-rc.2'
    || childManifest.name !== '@deepseek-ai/dsh' || childManifest.version !== VERSION) {
    throw fail('DESKTOP_NATIVE_MODEL_VERSION', '主Desktop0.2.2与native0.2.1须分别使用原安装锚。');
  }
  const localModule = await importModule(pathToFileURL(mainRequire.resolve('@deepseek-ai/dsh-credentials-local')).href);
  const credential = resolveDesktopCredentialSource({ ctx, localModule, bootstrapDshHome });
  if (credential.status !== 'ready-for-composition') return needs(credential.reason);
  if (typeof editor?.entries !== 'function' || typeof llm?.listConfigurableProviders !== 'function'
    || typeof settings?.describe !== 'function') return needs('main-provider-owner');
  const boot = await importModule(pathToFileURL(childRequire.resolve('@deepseek-ai/dsh-app-boot')).href);
  const directory = native.profile.profileDir, manifestPath = join(directory, 'package.json'), patchPath = join(directory, 'cordis.patch.yml');
  const checkPath = async () => {
    if (await fs.realpath(directory) !== directory || !containsPath(await fs.realpath(instanceRoot), directory)) {
      throw fail('DESKTOP_NATIVE_MODEL_PROFILE', '原生profile必须在本实例内，不得经目录重定向越界。');
    }
    for (const path of [manifestPath, patchPath]) {
      const stat = await fs.lstat(path);
      if (!stat.isFile() || stat.isSymbolicLink() || !containsPath(directory, await fs.realpath(path))) {
        throw fail('DESKTOP_NATIVE_MODEL_PROFILE', '原生manifest和patch须为profile内普通文件。');
      }
    }
  };
  await checkPath();
  const beforeManifest = await fs.readFile(manifestPath), beforePatch = await fs.readFile(patchPath);
  const manifest = JSON.parse(beforeManifest.toString('utf8'));
  if (manifest.name !== 'dsh-profile-tavern' || manifest.dshTavern?.dshVersion !== VERSION
    || (manifest.dsh.profile.bundles ?? []).includes('@deepseek-ai/dsh-experimental-schedule-bundle')) {
    throw fail('DESKTOP_NATIVE_MODEL_PROFILE', '须先沿已准初始化接口生成未含退休bundle的正常native profile。');
  }
  function composed() {
    const profile = boot.loadProfileDirectory('roleplay-harness', directory, native.dependencyAnchor);
    const managed = new Set(manifest.dshTavern.managedBundles);
    if (profile.skippedBundles.some(row => managed.has(row.packageName))) throw fail('DESKTOP_NATIVE_MODEL_PROFILE', '受管原bundle无法解析。');
    const warnings = [];
    const rows = boot.composeEntries([...profile.layers.map(layer => layer.patches), profile.patches], warning => warnings.push(warning));
    return { profile, rows, warnings };
  }
  const currentProfile = composed();
  const providerDirectory = await llm.listConfigurableProviders();
  const selectedDirectories = providerDirectory.filter(row => row.provider === selection.provider);
  if (selectedDirectories.length !== 1) return needs('provider-directory');
  const selectedDirectory = selectedDirectories[0];
  let binding, providerEntry, providerFiber;
  for (const candidate of PROVIDERS) {
    const mainModule = await importModule(pathToFileURL(mainRequire.resolve(candidate.module)).href);
    const entries = editor.entries().filter(entry => entry.options?.id === selectedDirectory.settingsNs
      && entry.moduleNamespace?.apply === mainModule.apply && entry.moduleNamespace?.Config === mainModule.Config
      && entry.fiber?.state === 2);
    if (entries.length !== 1) continue;
    const childModule = await importModule(pathToFileURL(childRequire.resolve(candidate.module)).href);
    const childPackage = JSON.parse(await fs.readFile(childRequire.resolve(`${candidate.module}/package.json`), 'utf8'));
    if (childPackage.name !== candidate.module || childPackage.version !== VERSION) return needs('child-provider-version');
    const row = target(currentProfile.rows, candidate.module);
    if (!row) return needs('child-provider-entry');
    providerEntry = entries[0]; providerFiber = providerEntry.fiber;
    binding = { ...candidate, provider: selection.provider, version: childPackage.version,
      runtimeVersion: VERSION, host: 'cli', childSettingsNs: row.id,
      configKeys: Object.keys(candidate.kind === 'pi-ai' ? childModule.Config.dict.providers.inner.dict : childModule.Config.dict),
      validateConfig(config) {
        if (candidate.kind === 'pi-ai') childModule.Config({ providers: { [selection.provider]: config } });
        else childModule.Config(config);
      } };
    break;
  }
  const namespaces = await settings.describe({ redactSecrets: true });
  if (namespaces.filter(row => row.ns === selectedDirectory.settingsNs).length !== 1) return needs('settings-namespace');
  const supply = await prepareNativeProviderSupply({ llm: { listConfigurableProviders: () => providerDirectory },
    settings: { describe: () => namespaces }, agentDefaultModel: defaults, explicit: selection, binding,
    credentialStore: credential.credentialStore, instanceHome: join(native.instanceRoot, 'home') });
  if (supply.status !== 'ready-for-composition') return supply;
  const credentialRow = target(currentProfile.rows, '@deepseek-ai/dsh-credentials-local');
  const defaultRow = target(currentProfile.rows, '@deepseek-ai/dsh-agent-default-model');
  const providerRow = target(currentProfile.rows, supply.child.module);
  if (!credentialRow || !defaultRow) return needs('child-model-entries');
  const childCredential = await importModule(pathToFileURL(childRequire.resolve('@deepseek-ai/dsh-credentials-local')).href);
  const childDefault = await importModule(pathToFileURL(childRequire.resolve('@deepseek-ai/dsh-agent-default-model')).href);
  const configs = {
    [credentialRow.id]: { ...(credentialRow.config ?? {}), path: supply.credentials.path },
    [providerRow.id]: supply.child.path.length ? { ...(providerRow.config ?? {}), providers: {
      ...(providerRow.config?.providers ?? {}), [selection.provider]: supply.child.config } } : { ...(providerRow.config ?? {}), ...supply.child.config },
    [defaultRow.id]: { ...(defaultRow.config ?? {}), ...selection },
  };
  if (selection.reasoningEffort === undefined) delete configs[defaultRow.id].reasoningEffort;
  childCredential.LocalCredentialProvider.Config(configs[credentialRow.id]);
  childDefault.AgentDefaultModelConfig.Config(configs[defaultRow.id]);
  const references = { llm: raw(llm), settings: raw(settings), defaults: raw(defaults), editor: raw(editor),
    providerEntry, providerFiber, effectiveConfig: providerFiber.effectiveConfig,
    providerNamespace: providerEntry.moduleNamespace, providerEntryId: providerEntry.options.id,
    adapter: llm.adapters.get(selection.provider) };
  if (!references.adapter) return needs('main-provider-adapter', supply.source);
  const supplyKey = JSON.stringify(supply);
  async function assertSource() {
    credential.assertCurrent();
    for (const [service, name] of [['llm', 'llm'], ['settings', 'settings'], ['defaults', 'agentDefaultModel'], ['editor', 'configEditor']]) {
      if (raw(ctx.get(name)) !== references[service]) throw stale();
    }
    if (!same(selectionOf(), selection) || providerEntry.fiber !== providerFiber || providerFiber.state !== 2
      || providerFiber.effectiveConfig !== references.effectiveConfig || !editor.entries().includes(providerEntry)
      || providerEntry.moduleNamespace !== references.providerNamespace || providerEntry.options.id !== references.providerEntryId
      || editor.entries().filter(row => row.options?.id === references.providerEntryId).length !== 1
      || llm.adapters.get(selection.provider) !== references.adapter) throw stale();
    const currentDirectory = await llm.listConfigurableProviders();
    const matching = currentDirectory.filter(row => row.provider === selection.provider);
    if (matching.length !== 1 || !same(matching[0], selectedDirectory)) throw stale();
    const current = await prepareNativeProviderSupply({ llm: { listConfigurableProviders: () => currentDirectory },
      settings, agentDefaultModel: defaults, explicit: selection, binding,
      credentialStore: credential.credentialStore, instanceHome: supply.instanceHome });
    if (JSON.stringify(current) !== supplyKey) throw stale();
  }
  const yaml = await importModule(pathToFileURL(createRequire(join(native.sourceRoot, 'package.json')).resolve('yaml')).href);
  const document = yaml.parseDocument(beforePatch.toString('utf8'));
  if (document.errors.length) throw document.errors[0];
  const overrides = [credentialRow, providerRow, defaultRow].filter(row => !same(row.config, configs[row.id]))
    .map(row => ({ id: row.id, name: row.name, config: configs[row.id] }));
  for (const override of overrides) document.add(override);
  const patchText = overrides.length ? document.toString() : beforePatch.toString('utf8');
  let finalManifest = beforeManifest, finalPatch = beforePatch;
  const output = { status: 'ready-for-composition', selection, source: supply.source,
    credentialStore: credential.credentialStore, child: supply.child, nativeProfilePatch: patchPath,
    profileOwnsPatch: true, reused: overrides.length === 0, backups: [] };
  const assertCurrent = async () => {
    await assertSource(); await checkPath();
    if (!(await fs.readFile(manifestPath)).equals(finalManifest) || !(await fs.readFile(patchPath)).equals(finalPatch)) throw stale();
  };
  const installation = (await importModule(pathToFileURL(join(native.sourceRoot, 'bin', 'installation-state.cjs')).href)).default;
  const home = join(native.instanceRoot, 'home');
  const acquire = () => {
    const prior = installation.readInstallation(home);
    return installation.acquireInstallation({ dshHome: home, sourceRoot: native.sourceRoot,
      ...(prior?.unsafeToRetry || prior?.state === 'blocked' ? { attemptId: prior.attemptId } : {}) });
  };
  if (output.reused) {
    const lease = acquire(); let failure;
    try { await assertStopped(); await assertCurrent(); lease.assertOwnership(); return { ...output, assertCurrent }; }
    catch (error) { failure = error; throw error; }
    finally { try { lease.release(); } catch (error) { if (!failure) throw error; } }
  }
  const official = await importModule(pathToFileURL(join(native.sourceRoot, 'bin', 'profile-configuration.mjs')).href);
  const { createDurableFilePromotion } = await importModule(pathToFileURL(join(native.sourceRoot, 'tavern-plugin', 'lib', 'durable-file-promotion.js')).href);
  const writer = createFiles ? createFiles(createDurableFilePromotion) : createDurableFilePromotion();
  const deferred = new Map(); let firstWriteError, transaction, retain = false, failure;
  const files = {
    async write(path, text) {
      if (deferred.has(path)) throw deferred.get(path);
      try {
        const result = await writer.write(path, text);
        if (result.status !== 'promoted') {
          const error = Object.assign(fail('DESKTOP_NATIVE_MODEL_DEFERRED', '模型配置尚未实际提升；保留pending及原文件。'), result);
          deferred.set(path, error); throw error;
        }
        return result;
      } catch (error) { firstWriteError ??= error; throw error; }
    },
    remove: path => writer.remove(path),
  };
  const lease = acquire();
  const stamp = `rph-model-${randomUUID()}`;
  try {
    await assertStopped(); await assertSource(); await checkPath(); lease.assertOwnership();
    if (!(await fs.readFile(manifestPath)).equals(beforeManifest) || !(await fs.readFile(patchPath)).equals(beforePatch)) {
      throw fail('DESKTOP_NATIVE_MODEL_CONFLICT', '准备期间用户profile已改变；没有覆盖新配置。');
    }
    for (const path of [manifestPath, patchPath]) {
      const backup = `${path}.backup.${stamp}.preimage`;
      await fs.copyFile(path, backup, constants.COPYFILE_EXCL); output.backups.push(backup);
    }
    transaction = await official.beginProfileConfigurationUpdate({ profileDir: directory, manifest, patchText, timestamp: stamp, files });
    const effective = composed();
    for (const row of [credentialRow, providerRow, defaultRow]) {
      if (!same(target(effective.rows, row.name)?.config, configs[row.id])) throw fail('DESKTOP_NATIVE_MODEL_READBACK', '原native parser读回配置与供源不相等。');
    }
    await assertStopped(); await assertSource(); lease.assertOwnership();
    finalManifest = await fs.readFile(manifestPath); finalPatch = await fs.readFile(patchPath);
    transaction.commit();
    return { ...output, assertCurrent };
  } catch (caught) {
    const error = firstWriteError ?? caught, recoveryErrors = [];
    failure = error;
    if (output.backups.length === 2) {
      for (const [path, before] of [[manifestPath, beforeManifest], [patchPath, beforePatch]]) {
        if (deferred.has(path)) continue;
        try { if (!(await fs.readFile(path)).equals(before)) await files.write(path, before); }
        catch (restoreError) { recoveryErrors.push(restoreError); }
      }
    }
    retain = deferred.size > 0 || recoveryErrors.length > 0;
    if (Object.isExtensible(error)) Object.assign(error, { profileBackups: output.backups,
      profileRecoveryErrors: recoveryErrors, deferredWrites: [...deferred.values()].map(({ recoveryPath, status, revision }) => ({ recoveryPath, status, revision })) });
    if (retain) { try { lease.retain(error.code ?? 'MODEL_PROFILE_FAILURE', { ownerDone: true }); } catch (leaseError) { recoveryErrors.push(leaseError); } }
    throw error;
  } finally {
    if (!retain) {
      try { lease.release(); }
      catch (error) { if (!failure) throw error; failure.profileRecoveryErrors?.push(error); }
    }
  }
}
