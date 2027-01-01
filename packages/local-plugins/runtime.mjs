import { readFile } from 'node:fs/promises';
import { QuickJS, JSException } from '../compatibility/st-compat/vendor/ejs-sandbox/quickjs-wasi/index.js';
import { pluginNamespaces } from './manifest.mjs';
import { redactText } from '../media-plugins/provider-boundary.mjs';

const wasmFile = new URL('../compatibility/st-compat/vendor/ejs-sandbox/quickjs-wasi/quickjs.wasm', import.meta.url);
export const PLUGIN_STATIC_RESOURCES = Object.freeze([
  wasmFile,
  new URL('../compatibility/st-compat/vendor/ejs-sandbox/quickjs-wasi/LICENSE', import.meta.url),
  new URL('../compatibility/st-compat/vendor/ejs-sandbox/quickjs-wasi/package.json', import.meta.url),
  new URL('../compatibility/st-compat/vendor/ejs-sandbox/LICENSE.quickjs-ng', import.meta.url),
]);
let wasm;
const loadEngine = () => wasm ??= readFile(wasmFile).then(bytes => WebAssembly.compile(bytes));
const fail = (code, message) => Object.assign(new Error(message), { code });

function checkedField(key, item) {
  if (['__proto__', 'constructor', 'prototype'].includes(key)) throw fail('PLUGIN_JSON_INVALID', '插件数据含保留字段');
  return item;
}

export function pluginJson(value) {
  const text = JSON.stringify(value, (key, item) => {
    if (['undefined', 'function', 'symbol', 'bigint'].includes(typeof item) || typeof item === 'number' && !Number.isFinite(item))
      throw fail('PLUGIN_JSON_INVALID', '插件输入或结果必须为 JSON 数据');
    return checkedField(key, item);
  });
  if (text === undefined) throw fail('PLUGIN_JSON_INVALID', '插件输入或结果必须为 JSON 数据');
  return text;
}

/** 只在 guest 内建立能力；只向 host 传日志字符串，不传任何 host 对象。 */
function installApi(capabilities, permissions, namespaces, sendLog) {
  const hooks = Object.create(null);
  let variables, currentNamespace;
  const register = (name, fn) => {
    if (typeof fn !== 'function' || hooks[name]) throw new Error('PLUGIN_REGISTRATION_INVALID: 每个能力须注册一个函数');
    hooks[name] = fn;
  };
  const api = { log(level, message) {
    if (!['info', 'warn', 'error'].includes(level) || typeof message !== 'string') throw new TypeError('插件日志需要 level 和字符串 message');
    sendLog(level, message);
  } };
  if (capabilities.includes('message.postprocess')) api.messages = Object.freeze({ postprocess: fn => register('message.postprocess', fn) });
  if (capabilities.includes('variables.provide')) {
    const access = { provide: fn => register('variables.provide', fn) };
    if (permissions.includes('variables.read')) access.read = (namespace = currentNamespace) => {
      if (variables === undefined) throw new Error('PLUGIN_VARIABLE_CONTEXT: 仅提供者执行期间可读取本次变量');
      if (!namespaces.includes(namespace)) throw new Error(`PLUGIN_NAMESPACE_DENIED: ${namespace}`);
      return JSON.parse(variables)[namespace] ?? {};
    };
    api.variables = Object.freeze(access);
  }
  if (capabilities.includes('generation.before')) api.generation = Object.freeze({ before: fn => register('generation.before', fn) });
  if (capabilities.includes('audio.select')) api.audio = Object.freeze({ select: fn => register('audio.select', fn) });
  if (capabilities.includes('translation.project')) api.translation = Object.freeze({ project: fn => register('translation.project', fn) });
  if (capabilities.includes('image.prompt')) api.image = Object.freeze({ prompt: fn => register('image.prompt', fn) });
  const events = { 'message.arrived': 'event.message', 'settlement.after': 'event.settlement', 'save.after': 'event.save' };
  if (Object.values(events).some(name => capabilities.includes(name))) api.events = Object.freeze({ on(name, fn) {
    const capability = events[name];
    if (!capabilities.includes(capability)) throw new Error(`PLUGIN_CAPABILITY_DENIED: ${name}`);
    register(capability, fn);
  } });
  Object.defineProperty(globalThis, 'api', { value: Object.freeze(api) });
  return {
    ready() {
      for (const name of capabilities) if (!hooks[name]) throw new Error(`PLUGIN_REGISTRATION_INVALID: ${name} 未注册回调`);
    },
    async dispatch(name, input) {
      if (!capabilities.includes(name)) throw new Error(`PLUGIN_CAPABILITY_DENIED: ${name}`);
      const data = JSON.parse(input);
      variables = name === 'variables.provide' && permissions.includes('variables.read') ? JSON.stringify(data.values) : undefined;
      currentNamespace = name === 'variables.provide' ? data.namespace : undefined;
      try {
        const returned = await hooks[name](name === 'variables.provide' ? currentNamespace : data);
        const value = name.startsWith('event.') ? {} : returned;
        if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('插件结果必须是 JSON 对象');
        if (name === 'message.postprocess' && typeof value.text !== 'string') throw new TypeError('消息插件结果必须含字符串 text');
        return JSON.stringify(value, (_key, item) => {
          if (['undefined', 'function', 'symbol', 'bigint'].includes(typeof item) || typeof item === 'number' && !Number.isFinite(item))
            throw new TypeError('插件结果必须为 JSON 数据');
          return item;
        });
      } finally { variables = undefined; currentNamespace = undefined; }
    },
  };
}

/** 引擎直接复用仓内 quickjs-wasi 3.6.2 / QuickJS-NG（MIT），不加载扩展或模块。 */
export async function createPluginRuntime(pkg, { timeLimitMs, memoryLimit, logger }) {
  let vm, controls, deadline, timedOut = false;
  const rejections = new Map();
  const clearRejections = () => {
    for (const row of rejections.values()) { row.promise.dispose(); row.reason.dispose(); }
    rejections.clear();
  };
  const flushJobs = () => {
    vm.executePendingJobs();
    const rejected = rejections.values().next().value;
    if (rejected) throw new JSException(rejected.reason.dup());
  };
  const run = async action => {
    deadline = performance.now() + timeLimitMs;
    timedOut = false;
    try { return await action(); }
    catch (cause) {
      const message = cause.message ?? String(cause);
      const code = timedOut ? 'PLUGIN_TIMEOUT' : cause.code ?? /^PLUGIN_[A-Z_]+:/.exec(message)?.[0].slice(0, -1) ?? 'PLUGIN_RUNTIME_ERROR';
      throw Object.assign(new Error(redactText(message)), { name: redactText(cause.name), code: redactText(code),
        ...(cause.stack ? { stack: redactText(cause.stack) } : {}) });
    } finally { deadline = undefined; }
  };
  try {
    vm = await QuickJS.create({ wasm: await loadEngine(), memoryLimit, interruptHandler: () => {
      timedOut ||= deadline !== undefined && performance.now() >= deadline;
      return timedOut;
    }, onUnhandledRejection: (promise, reason, handled) => {
      const id = promise.identity;
      if (handled) {
        const row = rejections.get(id);
        if (row) { row.promise.dispose(); row.reason.dispose(); rejections.delete(id); }
      } else if (!rejections.has(id)) rejections.set(id, { promise: promise.dup(), reason: reason.dup() });
    } });
    const log = vm.newFunction('__pluginLog', (level, message) => {
      logger({ id: pkg.manifest.id, directory: pkg.directory, stage: 'plugin', level: level.toString(), message: redactText(message.toString()) });
      return vm.undefined;
    });
    vm.global.setProp('__pluginLog', log);
    log.dispose();
    await run(() => {
      controls = vm.evalCode(`(${installApi.toString()})(${JSON.stringify(pkg.manifest.capabilities)}, ${JSON.stringify(pkg.manifest.permissions)}, ${JSON.stringify(pluginNamespaces(pkg.manifest))}, __pluginLog)`, 'plugin-api.js');
      vm.evalCode('delete globalThis.__pluginLog', 'plugin-api.js').dispose();
      vm.evalCode(pkg.source, pkg.manifest.entry).dispose();
      flushJobs();
      controls.getProp('ready').consume(fn => vm.callFunction(fn, controls).dispose());
    });
    return Object.freeze({
      async invoke(capability, value) {
        if (!pkg.manifest.capabilities.includes(capability)) throw fail('PLUGIN_CAPABILITY_DENIED', capability);
        const input = pluginJson(value);
        return run(async () => {
          const fn = controls.getProp('dispatch'), name = vm.newString(capability), data = vm.newString(input);
          let promise;
          try {
            promise = vm.callFunction(fn, controls, name, data);
            flushJobs();
            if (promise.promiseState === 0) throw fail('PLUGIN_ASYNC_PENDING', '插件 Promise 未结束，沙箱没有外部异步接头');
            const settled = await vm.resolvePromise(promise);
            if (settled.error) throw new JSException(settled.error);
            const result = settled.value.consume(handle => JSON.parse(handle.toString(), checkedField));
            // toJSON 可改变回调对象的形状，按实际 JSON 结果验收。
            if (!result || typeof result !== 'object' || Array.isArray(result)
              || capability === 'message.postprocess' && typeof result.text !== 'string')
              throw fail('PLUGIN_RESULT_INVALID', '插件 JSON 结果必须是对象；消息结果须含字符串 text');
            return result;
          } finally { fn.dispose(); name.dispose(); data.dispose(); promise?.dispose(); }
        });
      },
      close() { clearRejections(); controls?.dispose(); vm.dispose(); },
    });
  } catch (cause) { clearRejections(); controls?.dispose(); vm?.dispose(); throw cause; }
}
