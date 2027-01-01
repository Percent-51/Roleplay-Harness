import * as fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { readSafeZip, PORTABLE_ZIP_LIMITS as limits } from '../compatibility/safe-zip-reader.mjs';
import { DEFAULT_PLUGIN_DIRECTORY, resolvePluginDirectory, readPluginPackage, pluginNamespaces, pluginReview } from './manifest.mjs';
import { createPluginLoader } from './loader.mjs';

export const LOCAL_PLUGIN_DIRECTORY = DEFAULT_PLUGIN_DIRECTORY;
const STATE_FILE = '.market-state.json';
const fail = (code, message) => Object.assign(new Error(message), { code });

function safeRelative(value) {
  if (typeof value !== 'string' || !value || path.isAbsolute(value)
    || /[\\:%?#<>"|*\x00-\x1f]/.test(value)
    || value.split('/').some(part => !part || part === '.' || part === '..'
      || /[. ]$/.test(part) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part))) {
    throw fail('PLUGIN_PACKAGE_PATH', `插件路径不是安全相对路径：${value}`);
  }
  return value;
}

export function stagedPluginId(manifest, expectedId) {
  if (expectedId !== undefined && manifest.id !== expectedId)
    throw fail('PLUGIN_BUNDLED_UNAVAILABLE', '暂存插件与选定的随包来源不符');
  const id = safeRelative(manifest.id);
  if (id.includes('/') || id === 'disabled') throw fail('PLUGIN_MARKET_ID', '插件 ID 与市场保留目录冲突');
  return id;
}

function contained(root, target) {
  const relative = path.relative(root, path.resolve(target));
  if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw fail('PLUGIN_PACKAGE_PATH', '插件文件或移动目标越出市场目录');
  }
  return target;
}

async function exists(target) {
  try { await fs.lstat(target); return true; }
  catch (error) { if (error.code === 'ENOENT') return false; throw error; }
}

async function copyDirectory(source, destination, budget = { entries:0, bytes:0 }, depth = 0) {
  const stat = await fs.lstat(source);
  if (stat.isSymbolicLink() || !stat.isDirectory()) throw fail('PLUGIN_PACKAGE_PATH', '目录导入不允许链接或特殊文件');
  await fs.mkdir(destination);
  for await (const item of await fs.opendir(source)) {
    if (++budget.entries > limits.maxEntries || depth >= 64) throw fail('ZIP_LIMIT', '插件条目过多或目录过深');
    safeRelative(item.name);
    const from = path.join(source, item.name), to = path.join(destination, item.name);
    if (item.isSymbolicLink()) throw fail('PLUGIN_PACKAGE_PATH', `目录导入不允许链接：${item.name}`);
    if (item.isDirectory()) await copyDirectory(from, to, budget, depth + 1);
    else if (item.isFile()) {
      const info = await fs.lstat(from);
      if (!info.isFile()) throw fail('PLUGIN_PACKAGE_PATH', '目录导入只接受普通文件');
      if (info.size > limits.maxEntryBytes || (budget.bytes += info.size) > limits.maxTotalBytes)
        throw fail('ZIP_LIMIT', '插件文件体积超限');
      await fs.copyFile(from, to, fs.constants.COPYFILE_EXCL);
    }
    else throw fail('PLUGIN_PACKAGE_PATH', `目录导入不允许特殊文件：${item.name}`);
  }
}

function zipFiles(bytes) {
  const entries = readSafeZip(bytes);
  if (entries.some(item => item.id === 'plugin.json')) return entries;
  const roots = new Set(entries.map(item => item.id.split('/')[0]));
  if (roots.size !== 1 || entries.some(item => !item.id.includes('/'))) {
    throw fail('PLUGIN_PACKAGE_INVALID', 'ZIP 须在根目录或唯一包裹目录内含 plugin.json');
  }
  const stripped = entries.map(item => ({ ...item, id: item.id.slice(item.id.indexOf('/') + 1) }));
  if (!stripped.some(item => item.id === 'plugin.json')) throw fail('PLUGIN_PACKAGE_INVALID', 'ZIP 缺少 plugin.json');
  return stripped;
}

/** 本地库存持有唯一装载器；安装不执行代码，启用状态由市场持久化。 */
export async function createLocalPluginMarket({
  dataRoot, directory,
  enabled = process.env.RPH_PLUGINS === 'on',
  loaderFactory = createPluginLoader,
  logger
} = {}) {
  let root = enabled || directory !== undefined || dataRoot !== undefined ? resolvePluginDirectory({ directory, dataRoot }) : undefined;
  let state = { version: 1, plugins: {} };
  let closed = false;
  if (enabled) {
    await fs.mkdir(root, { recursive: true });
    root = await fs.realpath(root);
    try {
      state = JSON.parse(await fs.readFile(path.join(root, STATE_FILE), 'utf8'));
      if (state?.version !== 1 || !state.plugins || typeof state.plugins !== 'object' || Array.isArray(state.plugins)
        || Object.entries(state.plugins).some(([id, item]) => !id || typeof item?.enabled !== 'boolean')) {
        throw fail('PLUGIN_MARKET_STATE', '插件启用记录格式无效');
      }
    } catch (error) {
      if (error instanceof SyntaxError) throw fail('PLUGIN_MARKET_STATE', '插件启用记录不是有效 JSON，请核对备份');
      if (error.code !== 'ENOENT') throw error;
    }
  }
  const loader = enabled ? loaderFactory({ directory: root, enabled: true, managed:true,
    isEnabled: async (id, manifest, entrySha256) => {
      const grant = state.plugins[id];
      if (grant?.enabled !== true) return false;
      if (manifest && !isDeepStrictEqual(grant.review, pluginReview(manifest, entrySha256)))
        throw fail('PLUGIN_PERMISSION_DENIED', '插件清单或入口脚本已变更，请重新核对权限');
      return true;
    },
    isGranted: async (id, permission, namespace) => {
      const grant = state.plugins[id];
      // 旧市场已明确启用的两种能力保留授权；新权限与命名空间需重新 enable。
      const permissions = grant?.permissions ?? ['messages.read', 'messages.write', 'variables.read', 'variables.provide'];
      const namespaces = grant?.namespaces ?? [id];
      return grant?.enabled === true && permissions.includes(permission) && (namespace === undefined || namespaces.includes(namespace));
    }, logger }) : null;

  function assertOpen() {
    if (!enabled) throw fail('PLUGIN_MARKET_DISABLED', '本地插件市场已关闭；设置 RPH_PLUGINS=on 后使用');
    if (closed) throw fail('PLUGIN_MARKET_CLOSED', '本地插件市场已关闭');
  }

  async function archiveDirectory() {
    const archive = contained(root, path.join(root, 'disabled'));
    await fs.mkdir(archive, { recursive: true });
    const info = await fs.lstat(archive);
    if (info.isSymbolicLink() || !info.isDirectory()) throw fail('PLUGIN_PACKAGE_PATH', 'disabled 必须为市场内真实目录');
    contained(root, await fs.realpath(archive));
    return archive;
  }

  async function moveWithinMarket(from, to) {
    contained(root, from);
    contained(root, to);
    contained(root, await fs.realpath(from));
    const parent = await fs.realpath(path.dirname(to));
    if (parent !== root) contained(root, parent);
    if ((await fs.lstat(from)).isSymbolicLink()) throw fail('PLUGIN_PACKAGE_PATH', '不移动链接目录');
    if (await exists(to)) throw fail('PLUGIN_MARKET_CONFLICT', '移动目标已存在');
    await fs.rename(from, to);
  }

  // Only flow-owned contexts participate. Direct provider calls keep their inputs immutable.
  const variableContexts = new Map();
  function forgetProvider(id) {
    for (const [variables, owners] of variableContexts) {
      for (const [namespace, provider] of owners) {
        if (provider !== id) continue;
        delete variables[namespace];
        owners.delete(namespace);
      }
    }
  }

  async function saveState(next) {
    const filename = path.join(root, STATE_FILE);
    const temporary = path.join(root, `.market-state-${randomUUID()}.tmp`);
    await fs.writeFile(temporary, `${JSON.stringify(next, null, 2)}\n`, { flag: 'wx' });
    if (await exists(filename)) await fs.copyFile(filename, `${filename}.previous`);
    await fs.rename(temporary, filename);
    for (const [id, grant] of Object.entries(state.plugins)) {
      if (grant.enabled && !isDeepStrictEqual(grant, next.plugins[id])) forgetProvider(id);
    }
    state = next;
  }

  function pluginDirectory(id) {
    safeRelative(id);
    if (!/^[a-z0-9][a-z0-9._-]*$/.test(id) || id === 'disabled') throw fail('PLUGIN_MARKET_ID', '插件 ID 与库存目录不匹配');
    return contained(root, path.join(root, id));
  }

  async function installedDirectory(id) {
    const directory = pluginDirectory(id);
    if (!await exists(directory)) throw fail('PLUGIN_NOT_INSTALLED', `插件未安装：${id}`);
    if (!(await fs.lstat(directory)).isDirectory()) throw fail('PLUGIN_PACKAGE_PATH', '插件目录必须为真实目录');
    return directory;
  }

  async function packageFor(id) {
    const directory = await installedDirectory(id);
    const pkg = await readPluginPackage(directory);
    if (pkg.manifest.id !== id) throw fail('PLUGIN_MARKET_ID', '插件 ID 与库存目录不匹配');
    return pkg;
  }

  function row(pkg) {
    const { id, name, version, capabilities, permissions } = pkg.manifest;
    const review = pluginReview(pkg.manifest, pkg.entrySha256), grant = state.plugins[id];
    const changed = grant?.enabled && !isDeepStrictEqual(grant.review, review);
    const failed = ready && (loader.isActive?.(id) === false || loadErrors.some(e => e.directory === pkg.directory));
    const status = !grant?.enabled ? 'disabled' : changed || failed ? 'failed' : 'enabled';
    return { id, name, version, capabilities, permissions, review, status, directory: pkg.directory };
  }

  async function inventory() {
    assertOpen();
    const rows = [];
    const entries = await fs.readdir(root, { withFileTypes: true });
    const ids = new Set(entries.filter(item => item.name !== 'disabled' && item.isDirectory()).map(item => item.name));
    // A loaded hook outlives its directory during a package swap. Keep revocation reachable.
    for (const [id, grant] of Object.entries(state.plugins)) {
      if (!grant.enabled || ids.has(id)) continue;
      // Do not expose arbitrary keys from a damaged state file as inventory IDs.
      try { pluginDirectory(id); }
      catch {
        logger?.({ level: 'warn', code: 'PLUGIN_MARKET_STATE', message: '启用记录中的 ID 无效，请检查插件库存' });
        continue;
      }
      ids.add(id);
    }
    for (const id of ids) {
      try { rows.push(row(await packageFor(id))); }
      catch (error) {
        const disabled = Object.hasOwn(state.plugins, id) && state.plugins[id].enabled === false;
        rows.push({ id, status: disabled ? 'disabled' : 'failed', code: error.code ?? 'PLUGIN_LOAD_ERROR' });
      }
    }
    return rows.sort((a,b) => a.id.localeCompare(b.id));
  }

  async function deactivate(id, { uninstall = false } = {}) {
    assertOpen();
    // Revocation needs only the recorded identity. Moving files still requires a real installation.
    let directory;
    if (!Object.hasOwn(state.plugins, id)) directory = (await packageFor(id)).directory;
    else directory = uninstall ? await installedDirectory(id) : pluginDirectory(id);
    await loader.disable(id);
    await saveState({ ...state, plugins: { ...state.plugins, [id]: { enabled: false } } });
    loadErrors = loadErrors.filter(item => item.id !== id && item.directory !== directory);
    return directory;
  }

  let ready = false;
  let loadErrors = [];
  let pendingChanges = 0;
  function messageCapability() {
    assertOpen();
    if (!ready || loadErrors.length || typeof loader.hasMessagePostprocessor !== 'function')
      throw fail('PLUGIN_CAPABILITY_UNKNOWN', '无法确认当前消息处理插件');
    const active = loader.hasMessagePostprocessor();
    if (typeof active !== 'boolean') throw fail('PLUGIN_CAPABILITY_UNKNOWN', '消息处理能力状态无效');
    return active;
  }
  async function load(id) {
    const only = ready ? id : undefined;
    const outcome = await loader.load({ only });
    const retained = only ? loadErrors.filter(e => e.id !== only && e.directory !== path.join(root,only)) : [];
    loadErrors = [...retained, ...outcome.errors];
    ready = true;
    return { ...outcome, errors:loadErrors };
  }

  const market = {
    enabled: Boolean(enabled),
    directory: root,
    async install(source, { expectedId } = {}) {
      assertOpen();
      const sourcePath = path.resolve(source);
      const sourceStat = await fs.lstat(sourcePath);
      if (sourceStat.isSymbolicLink()) throw fail('PLUGIN_PACKAGE_PATH', '导入源不能是链接');
      // 避免把市场自身复制进它的暂存目录，造成递归复制。
      if (sourceStat.isDirectory()) {
        const sourceRoot = await fs.realpath(sourcePath);
        const relative = path.relative(sourceRoot, root);
        if (!relative || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))) {
          throw fail('PLUGIN_PACKAGE_PATH', '导入目录不能包含市场根目录');
        }
      }
      const archive = await archiveDirectory();
      const token = randomUUID();
      const staging = path.join(archive, `.install-${token}`);
      let installed;
      let moved = false;
      try {
        if (sourceStat.isDirectory()) await copyDirectory(sourcePath, staging);
        else if (sourceStat.isFile() && path.extname(sourcePath).toLowerCase() === '.zip') {
          if (sourceStat.size > limits.maxArchiveBytes) throw fail('ZIP_LIMIT', '插件 ZIP 体积超限');
          const entries = zipFiles(await fs.readFile(sourcePath));
          await fs.mkdir(staging);
          for (const entry of entries) {
            const target = contained(staging, path.join(staging, safeRelative(entry.id)));
            await fs.mkdir(path.dirname(target), { recursive: true });
            await fs.writeFile(target, entry.bytes, { flag: 'wx' });
          }
        } else throw fail('PLUGIN_PACKAGE_INVALID', '仅支持本地目录或 ZIP');
        const pkg = await readPluginPackage(staging);
        const id = stagedPluginId(pkg.manifest, expectedId);
        installed = path.join(root, id);
        if (await exists(installed)) throw fail('PLUGIN_MARKET_CONFLICT', `插件已安装：${id}`);
        await moveWithinMarket(staging, installed);
        moved = true;
        await saveState({ ...state, plugins: { ...state.plugins, [id]: { enabled: false } } });
        return row({ ...pkg, directory: installed });
      } catch (error) {
        // 校验失败保留隔离包；同 ID 冲突时只移动本次暂存，绝不移动已有插件。
        if (await exists(staging)) await moveWithinMarket(staging, path.join(archive, `failed-install--${token}`));
        else if (moved) await moveWithinMarket(installed, path.join(archive, `failed-install--${token}`));
        throw error;
      }
    },
    list: inventory,
    async listPublic() {
      return (await inventory()).map(({ directory, ...publicRow }) => publicRow);
    },
    async enable(id, confirmedReview) {
      assertOpen();
      const pkg = await packageFor(id);
      const review = pluginReview(pkg.manifest, pkg.entrySha256);
      if (confirmedReview !== undefined && !isDeepStrictEqual(confirmedReview, review))
        throw fail('PLUGIN_REVIEW_CHANGED', '清单或入口脚本已变更，请重新确认插件权限');
      await saveState({ ...state, plugins: { ...state.plugins, [id]: { enabled: true,
        permissions: [...pkg.manifest.permissions], namespaces: [...pluginNamespaces(pkg.manifest)], review } } });
      try {
        const outcome = await load(id);
        const errors = outcome.errors.filter(item => item.id === id || item.directory === pkg.directory);
        if (errors.length || !outcome.loaded.some(item => item.id === id)) {
          throw Object.assign(fail('PLUGIN_ENABLE_FAILED', `插件加载失败：${id}`), { errors });
        }
        return { ...row(pkg), ...(outcome.errors.length ? { errors: outcome.errors } : {}) };
      } catch (error) {
        await loader.disable(id);
        await saveState({ ...state, plugins: { ...state.plugins, [id]: { enabled: false } } });
        loadErrors = loadErrors.filter(item => item.id !== id && item.directory !== pkg.directory);
        throw error;
      }
    },
    async disable(id) {
      const directory = await deactivate(id);
      try { return row(await packageFor(id)); }
      catch (error) { return {id, directory, status:'disabled', code:error.code ?? 'PLUGIN_LOAD_ERROR'}; }
    },
    async uninstall(id) {
      const directory = await deactivate(id, { uninstall: true });
      const archive = await archiveDirectory();
      const destination = path.join(archive, `${id}--${randomUUID()}`);
      await moveWithinMarket(directory, destination);
      const next = structuredClone(state);
      delete next.plugins[id];
      try { await saveState(next); }
      catch (error) {
        await moveWithinMarket(destination, directory);
        throw error;
      }
      return { id, status: 'uninstalled', directory: destination };
    },
    async hasEnabledGrant() {
      assertOpen();
      return Object.values(state.plugins).some(grant => grant.enabled === true);
    },
    async hasMessagePostprocessor() {
      assertOpen();
      if (!ready) await load();
      return messageCapability();
    },
    async postprocessMessage(message) {
      assertOpen();
      if (!ready) await load();
      const result = await loader.postprocessMessage(message);
      return { ...result, errors: [...loadErrors, ...result.errors] };
    },
    async selectAudio(context) {
      assertOpen();
      if (!ready) await load();
      const result = await loader.selectAudio(context);
      return { ...result, errors: [...loadErrors, ...result.errors] };
    },
    async projectTranslation(context) {
      assertOpen();
      if (!ready) await load();
      const result = await loader.projectTranslation(context);
      return { ...result, errors: [...loadErrors, ...result.errors] };
    },
    async composeImagePrompt(context, pluginId) {
      assertOpen();
      if (!ready) await load();
      const result = await loader.composeImagePrompt(context, pluginId);
      return { ...result, errors: [...loadErrors, ...result.errors] };
    },
    async provideVariables(context) {
      assertOpen();
      if (!ready) await load();
      // Publish in the same queue slot as the provider call, before any later revocation.
      const owners = variableContexts.get(context);
      const result = await loader.provideVariables(context, owners);
      if (owners) Object.assign(context, result.providers);
      return { ...result, errors: [...loadErrors, ...result.errors] };
    },
    async beforeGeneration(context) {
      assertOpen();
      if (!ready) await load();
      const result = await loader.beforeGeneration(context);
      return { ...result, errors: [...loadErrors, ...result.errors] };
    },
    async emitEvent(name, event) {
      assertOpen();
      if (!ready) await load();
      const result = await loader.emitEvent(name, event);
      return { ...result, errors: [...loadErrors, ...result.errors] };
    },
    async close() {
      if (closed) return;
      closed = true;
      variableContexts.clear();
      await loader?.close();
    }
  };
  // One inventory owns one loader: a reload must not interleave with an invocation or another state replacement.
  let pending = Promise.resolve();
  for (const [name, operation] of Object.entries(market)) {
    if (typeof operation !== 'function') continue;
    const changesActive = ['enable', 'disable', 'uninstall', 'close'].includes(name);
    market[name] = (...args) => {
      if (changesActive) pendingChanges++;
      const result = pending.then(async () => {
        try { return await operation(...args); }
        finally { if (changesActive) pendingChanges--; }
      });
      pending = result.catch(() => {});
      return result;
    };
  }
  market.createVariableContext = () => {
    const variables = {};
    variableContexts.set(variables, new Map());
    return variables;
  };
  // This check must stay synchronous, including while a queued enable is replacing its runtime.
  market.messagePostprocessingIdle = () => {
    if (!ready || closed || pendingChanges) return false;
    try { return messageCapability() === false; }
    catch { return false; }
  };
  return market;
}
