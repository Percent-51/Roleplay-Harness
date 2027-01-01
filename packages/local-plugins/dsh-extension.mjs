import { mkdir, realpath } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createLocalPluginFlow } from './flow.mjs';
import { DEFAULT_PLUGIN_DIRECTORY } from './manifest.mjs';

/**
 * DSH 层插件宿主：把本地插件市场挂到一个 Cordis 服务上，供任何跑在同一
 * DSH 底座上的引擎共用。进程内按插件目录缓存一个实例，使 QuickJS VM 与
 * 变量状态跨回合保留；每回合的 Context 只提供一个代理服务。
 */

const defaultLogger = record => console.error(JSON.stringify({ type: 'plugin-log', ...record }));
const hosts = new Map();

/** 从环境变量读出底座默认配置；`RPH_PLUGINS` 缺省为 off。 */
export function pluginConfigFromEnv(env = process.env) {
  return Object.freeze({
    enabled: env.RPH_PLUGINS === 'on',
    ...(env.RPH_PLUGIN_DIRECTORY ? { directory: resolve(env.RPH_PLUGIN_DIRECTORY) } : {}),
  });
}

/**
 * 取得（或创建）该插件目录的进程级宿主。目录键为规范化后的绝对路径；
 * 首次创建失败会记录一次并缓存，避免每回合重复报错，重启后重新尝试。
 */
export async function acquireLocalPluginHost({ enabled = false, directory, dataRoot, logger, marketFactory } = {}) {
  if (!enabled) return null;
  const log = logger ?? defaultLogger;
  const root = directory ? resolve(directory) : dataRoot ? resolve(dataRoot, DEFAULT_PLUGIN_DIRECTORY) : undefined;
  if (!root) {
    log({ level: 'error', stage: 'plugin-host', code: 'PLUGIN_DIRECTORY_REQUIRED',
      message: '开启底座插件需要 directory 或 dataRoot；可用 RPH_PLUGIN_DIRECTORY 指定目录' });
    return null;
  }
  // 目录规范化为真实绝对路径，保证同一目录只有一个宿主（Windows 大小写/链接不产生第二个装载器）。
  let canonical;
  try {
    await mkdir(root, { recursive: true });
    canonical = await realpath(root);
  } catch (cause) {
    log({ level: 'error', stage: 'plugin-host', code: cause.code ?? 'PLUGIN_DIRECTORY_ERROR', message: cause.message });
    return null;
  }
  if (!hosts.has(canonical)) {
    hosts.set(canonical, createLocalPluginFlow({ enabled: true, directory: canonical, logger: log, marketFactory })
      .catch(cause => {
        hosts.delete(canonical);
        log({ level: 'error', stage: 'plugin-host', code: cause.code ?? 'PLUGIN_HOST_ERROR', message: cause.message });
        return null;
      }));
  }
  return hosts.get(canonical);
}

/** 进程退出或宿主替换时释放全部 QuickJS VM 与市场状态。 */
export async function closeLocalPluginHosts() {
  const pending = [...hosts.values()];
  hosts.clear();
  for (const entry of pending) {
    const host = await Promise.resolve(entry).catch(() => null);
    await host?.close?.();
  }
}

export const name = 'rph-local-plugins';
export const inject = [];

/**
 * Cordis 插件入口：`ctx.plugin(LocalPlugins, { enabled, directory })` 后，
 * 同一上下文可通过 `ctx.get('rphPlugins')` 使用能力门后的市场。
 */
export async function apply(ctx, config = {}) {
  const host = await acquireLocalPluginHost(config);
  if (!host) return;
  ctx.provide('rphPlugins', Object.freeze({
    beforeGeneration: scope => host.beforeGeneration(scope),
    postprocessMessage: message => host.postprocessMessage(message),
    composeImagePrompt: (input, pluginId) => host.composeImagePrompt(input, pluginId),
    emitEvent: (eventName, event) => host.emitEvent(eventName, event),
    readVariables: scope => host.readVariables(scope),
  }));
}

export const LocalPlugins = { name, inject, apply };
