// DSH bundle 入口：与引擎内嵌底座共用同一份实现。
export { name, inject, apply, LocalPlugins, pluginConfigFromEnv, acquireLocalPluginHost, closeLocalPluginHosts } from '../dsh-extension.mjs';
export { LocalPlugins as default } from '../dsh-extension.mjs';
