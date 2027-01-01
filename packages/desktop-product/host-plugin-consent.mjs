import { randomUUID } from 'node:crypto';
import { constants, copyFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { createLocalPluginMarket, LOCAL_PLUGIN_DIRECTORY } from '../local-plugins/market.mjs';
import { createAtomicJsonFile, hostError } from './batch1-02-host-support.mjs';
import { localConsentRoot } from './local-card-consent.mjs';
import { checkedPath } from './rph-0.2-real-host-files.mjs';

// The product holds the exclusive data-root lock here. Opening the market
// validates its file but does not load plugin code. Keep the binding inside
// the approval record so replacing just that file cannot reuse a local marker.
export async function openProductPluginMarket(dataRoot) {
  const directory = join(dataRoot, LOCAL_PLUGIN_DIRECTORY);
  const file = join(directory, '.market-state.json');
  const binding = [await localConsentRoot(directory), await localConsentRoot(file)];
  const approvals = createAtomicJsonFile({ file });
  const open = () => createLocalPluginMarket({ dataRoot, enabled: true });
  const market = await open();
  let previous;
  try {
    previous = await approvals.read();
    if (isDeepStrictEqual(previous?.consentRoot, binding)) return market;
  } catch (error) {
    await market.close();
    throw error;
  }
  await market.close();
  await approvals.change(async current => {
    if (!isDeepStrictEqual(previous, current))
      throw hostError('PLUGIN_MARKET_STATE', '插件启用记录已变更，请关闭其他操作后重新打开。');
    if (current) {
      const backup = await checkedPath(join(dataRoot, '.archive-rescue', 'plugin-consent-' + randomUUID() + '.json'));
      await mkdir(dirname(backup), { recursive: true });
      await copyFile(file, backup, constants.COPYFILE_EXCL);
    }
    const plugins = { ...current?.plugins };
    for (const [id, grant] of Object.entries(plugins)) {
      if (grant.enabled) plugins[id] = { enabled: false };
    }
    return { value: { version: 1, ...current, plugins, consentRoot: binding } };
  });
  return open();
}

// One data root has one host and one market. All consumers, including borrowed
// trial flows, share this admission point. An execution pause never edits grants.
export async function bindPluginExecution(dataRoot, market) {
  const storageError = () => hostError('PLUGIN_EXECUTION_STORAGE','无法读取或保存插件运行状态，请保留原文件并核对备份。');
  const decode = raw => {
    if (raw === undefined) return { enabled:true, revision:0 };
    if (raw?.schema !== 'plugin-execution@1' || typeof raw.enabled !== 'boolean' ||
        !Number.isSafeInteger(raw.revision) || raw.revision < 1 || raw.revision === Number.MAX_SAFE_INTEGER)
      throw storageError();
    return { enabled:raw.enabled, revision:raw.revision };
  };
  let storage, state;
  try {
    storage = createAtomicJsonFile({ file:await checkedPath(join(dataRoot,'rph-0.2','local-plugin-execution.json')) });
    state = decode(await storage.read());
  } catch { state = null; } // Unknown policy: never start code or overwrite the evidence.

  const contexts = new Set();
  // A translation projection leaves the market before its network requests start.
  // Invalidate those plans in the same queue as grants, before acknowledging a stop.
  const translationConsumers = new Set();
  const stopTranslations = () => Promise.all([...translationConsumers].map(stop => stop()));
  let closed = false, changes = 0, pending = Promise.resolve();
  const enqueue = (operation,changing = false) => {
    if (changing) changes++;
    const task = pending.then(async () => {
      try {
        if (closed) throw hostError('PLUGIN_MARKET_CLOSED','本地插件已关闭');
        return await operation();
      } finally { if (changing) changes--; }
    });
    pending = task.catch(() => {});
    return task;
  };
  const status = () => {
    if (!state) throw storageError();
    return { ...state };
  };
  const setExecution = ({ enabled, expectedRevision }) => enqueue(async () => {
    const previous = status();
    if (previous.revision !== expectedRevision) throw hostError('PLUGIN_EXECUTION_CHANGED','运行状态已变化，请刷新后再选择。');
    if (previous.enabled === enabled) return previous;
    if (!enabled) await stopTranslations();
    try {
      state = await storage.change(raw => {
        if (!isDeepStrictEqual(decode(raw), previous)) throw storageError();
        const value = { schema:'plugin-execution@1', enabled, revision:expectedRevision + 1 };
        return { value, result:decode(value) };
      });
    } catch {
      state = null;
      throw storageError();
    } finally {
      if (!state?.enabled) for (const context of contexts) for (const key of Object.keys(context)) delete context[key];
    }
    return status();
  }, true);
  const admit = (name,paused) => (...args) => enqueue(() => state?.enabled ? market[name](...args) : paused(...args), name === 'enable');
  const revoke = name => id => enqueue(async () => {
    if (id === 'translation') await stopTranslations();
    return market[name](id);
  }, true);
  const empty = () => ({results:[], errors:[]});
  const blocked = () => { throw hostError('PLUGIN_EXECUTION_PAUSED','本地插件已暂停，请先开启总开关。'); };
  return {
    directory:market.directory, enabled:market.enabled,
    // Keep inventory and grant changes in call order too. A just-requested
    // revocation must not be overtaken by an earlier queued enable or install.
    listPublic:() => enqueue(() => market.listPublic()),
    install:(...args) => enqueue(() => market.install(...args)),
    disable:revoke('disable'),
    uninstall:revoke('uninstall'),
    onTranslationRevoked(stop) {
      translationConsumers.add(stop);
      return () => translationConsumers.delete(stop);
    },
    readExecution:() => enqueue(status), setExecution,
    async hasExecutableGrant() {
      const changing = () => hostError('PLUGIN_EXECUTION_CHANGED','插件授权正在变化，请稍后核对。');
      if (changes) throw changing();
      return enqueue(async () => {
        const active = status().enabled && await market.hasEnabledGrant();
        // A change can be accepted while the inventory read is still queued.
        if (closed) throw hostError('PLUGIN_MARKET_CLOSED','本地插件已关闭');
        if (changes) throw changing();
        if (typeof active !== 'boolean') throw storageError();
        return active;
      });
    },
    enable:admit('enable',blocked),
    hasMessagePostprocessor:admit('hasMessagePostprocessor',() => false),
    messagePostprocessingIdle:() => !closed && !changes && (!state?.enabled || market.messagePostprocessingIdle()),
    postprocessMessage:admit('postprocessMessage',message => ({ ...empty(),message:structuredClone(message) })),
    selectAudio:admit('selectAudio',() => ({ results:[], errors:[{ id:'scene-audio',code:'AUDIO_PLUGIN_PAUSED',message:'本地插件已暂停。' }] })),
    projectTranslation:admit('projectTranslation',() => { throw hostError('TRANSLATION_PLUGIN_PAUSED','本地插件已暂停，保留原文。'); }),
    composeImagePrompt:admit('composeImagePrompt',blocked),
    createVariableContext() {
      const context = market.createVariableContext();
      contexts.add(context);
      return context;
    },
    provideVariables:admit('provideVariables',() => ({providers:{},errors:[]})),
    beforeGeneration:admit('beforeGeneration',() => ({fragments:[],errors:[]})),
    emitEvent:admit('emitEvent',empty),
    async close() {
      if (closed) return pending;
      closed = true;
      await pending;
      await stopTranslations();
      translationConsumers.clear();
      contexts.clear();
      await market.close();
    },
  };
}
