/** 显式 host-realm VM 模块域；没有进程级 loader hook，也不创建新 context。 */
import * as vm from 'node:vm';
import * as moduleApi from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ContractError } from './contracts.mjs';

function fail(code, message, details) { throw new ContractError(code, message, details); }

/** 只供应新 usage；能力缺失不改变旧默认，也不回退 registerHooks。 */
export function createCodeSnapshotVmDomain() {
  if (typeof vm.SourceTextModule !== 'function' || typeof vm.SyntheticModule !== 'function') {
    fail('code_vm_unavailable', 'host must supply Node --experimental-vm-modules for this execution domain');
  }
  return Object.freeze({ createInstance: createVmInstance });
}

function createVmInstance(scope) {
  const modules = new Map();
  const evaluations = new Map();
  const builtins = new Map();
  const jsonValues = new Map();
  const requireCache = Object.create(null);
  const requireFacades = new Map();
  let initialized;

  function fileInScope(url) {
    const parsed = new URL(url);
    if (parsed.protocol !== 'file:' || parsed.search || parsed.hash) {
      fail('code_dependency_undeclared', `unsupported module URL in this execution context: ${url}`);
    }
    const relative = path.relative(scope.root, fileURLToPath(parsed));
    if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
      fail('code_dependency_undeclared', `module dependency escapes the verified snapshot: ${url}`);
    }
    return relative.replace(/\\/g, '/');
  }

  function checkFile(url, attributes = {}) {
    const file = fileInScope(url);
    const asset = scope.files.get(file);
    if (!asset) fail('code_dependency_undeclared', `module dependency is absent from the verified snapshot: ${file}`, { file });
    if (attributes.type === 'json' && file.endsWith('.json')) {
      if (Object.keys(attributes).some(key => key !== 'type')) {
        const error = new TypeError(`Unsupported import attribute for ${file}`);
        error.code = 'ERR_IMPORT_ATTRIBUTE_UNSUPPORTED';
        throw error;
      }
      return { file, asset, json: true };
    }
    if (!scope.codeFiles.has(file)) {
      fail('code_dependency_undeclared', `module dependency is not in the declared execution list: ${file}`, { file });
    }
    if (!/\.(mjs|js)$/.test(file)) fail('code_format_unsupported', `only reviewed .mjs/.js modules are executable: ${file}`, { file });
    if (Object.keys(attributes).length) {
      const error = new TypeError(`Unsupported import attribute for ${file}`);
      error.code = attributes.type === 'json' ? 'ERR_IMPORT_ATTRIBUTE_TYPE_INCOMPATIBLE' : 'ERR_IMPORT_ATTRIBUTE_UNSUPPORTED';
      throw error;
    }
    return { file, asset, json: false };
  }

  function resolve(specifier, parent, attributes = {}) {
    scope.assertOpen();
    if (moduleApi.isBuiltin(specifier)) {
      const builtin = specifier.startsWith('node:') ? specifier : `node:${specifier}`;
      if (!scope.nodeBuiltins.has(builtin)) {
        fail('code_builtin_undeclared', `Node builtin is not declared for this package: ${builtin}`, { builtin });
      }
      if (Object.keys(attributes).length) {
        const error = new TypeError(`Unsupported import attribute for ${builtin}`);
        error.code = 'ERR_IMPORT_ATTRIBUTE_UNSUPPORTED';
        throw error;
      }
      return builtin;
    }
    if (!specifier.startsWith('./') && !specifier.startsWith('../')) {
      fail('code_dependency_undeclared', `only declared local module dependencies are supported: ${specifier}`, { specifier });
    }
    const url = new URL(specifier, parent).href;
    checkFile(url, attributes);
    return url;
  }

  function jsonValue(url) {
    if (!jsonValues.has(url)) jsonValues.set(url, JSON.parse(scope.files.get(fileInScope(url)).bytes.toString('utf8')));
    return jsonValues.get(url);
  }

  // 与原 hooks 的 createRequire parentURL 门一致：scope 外 anchor 仍归原 Node。
  function scopedCreateRequire(anchor) {
    const native = moduleApi.createRequire(anchor);
    const anchorUrl = anchor instanceof URL ? anchor.href
      : typeof anchor === 'string' && anchor.startsWith('file:') ? new URL(anchor).href
        : pathToFileURL(anchor).href;
    const relative = path.relative(scope.root, fileURLToPath(anchorUrl));
    if (relative.startsWith('..') || path.isAbsolute(relative)) return native;
    const require = function require(specifier) {
      const url = resolve(specifier, anchorUrl);
      if (moduleApi.isBuiltin(url)) return url === 'node:module' ? moduleFacade : native(url);
      const mod = getModule(url);
      instantiate(mod);
      if (mod.hasAsyncGraph?.()) {
        const error = new Error('require() cannot be used on an ESM graph with top-level await');
        error.code = 'ERR_REQUIRE_ASYNC_MODULE';
        throw error;
      }
      if (mod.status === 'evaluating') {
        const error = new Error(`Cannot require() ES Module ${fileURLToPath(url)} in a cycle`);
        error.code = 'ERR_REQUIRE_CYCLE_MODULE';
        throw error;
      }
      evaluate(mod);
      if (mod.status === 'errored') throw mod.error;
      const namespace = mod.namespace;
      let exports = namespace;
      if (Object.hasOwn(namespace, 'module.exports')) {
        exports = namespace['module.exports'];
      } else if (Object.hasOwn(namespace, 'default') && !Object.hasOwn(namespace, '__esModule')) {
        let facade = requireFacades.get(mod);
        if (facade === undefined) {
          // Node 同步 ESM require 的默认导出互操作 facade；原模块 source 不投影。
          facade = new vm.SourceTextModule(
            'export * from "original"; export {default} from "original"; export const __esModule = true;',
            { identifier: `${url}#require-facade` });
          facade.linkRequests(facade.moduleRequests.map(() => mod));
          facade.instantiate();
          facade.evaluate().catch(() => {});
          requireFacades.set(mod, facade);
        }
        exports = facade.namespace;
      }
      requireCache[fileURLToPath(url)] ??= { exports };
      return exports;
    };
    require.resolve = (specifier, options) => {
      const url = resolve(specifier, anchorUrl);
      return moduleApi.isBuiltin(url) ? native.resolve(specifier, options) : fileURLToPath(url);
    };
    require.resolve.paths = native.resolve.paths;
    require.cache = requireCache;
    require.extensions = native.extensions;
    require.main = native.main;
    return require;
  }
  // default / Module / named createRequire 同一个局部入口；其余 Node 表面原样。
  const moduleFacade = new Proxy(moduleApi.default, {
    get(target, key, receiver) {
      if (key === 'createRequire') return scopedCreateRequire;
      if (key === 'Module') return moduleFacade;
      return Reflect.get(target, key, receiver);
    }
  });

  function initialize() {
    initialized ??= (async () => {
      for (const builtin of scope.nodeBuiltins) {
        const namespace = await import(builtin);
        scope.assertOpen();
        const names = Object.keys(namespace);
        const synthetic = new vm.SyntheticModule(names, function () {
          for (const name of names) {
            const value = builtin === 'node:module'
              ? name === 'default' || name === 'Module' ? moduleFacade
                : name === 'createRequire' ? scopedCreateRequire : namespace[name]
              : namespace[name];
            this.setExport(name, value);
          }
        }, { identifier: builtin });
        builtins.set(builtin, synthetic);
      }
    })();
    return initialized;
  }

  function getModule(url, attributes = {}) {
    scope.assertOpen();
    if (moduleApi.isBuiltin(url)) return builtins.get(url);
    const checked = checkFile(url, attributes);
    if (modules.has(url)) return modules.get(url);
    let mod;
    if (checked.json) {
      mod = new vm.SyntheticModule(['default'], function () { this.setExport('default', jsonValue(url)); }, { identifier: url });
    } else {
      mod = new vm.SourceTextModule(checked.asset.bytes.toString('utf8'), {
        identifier: url,
        initializeImportMeta(meta) {
          meta.url = url;
          meta.filename = fileURLToPath(url);
          meta.dirname = path.dirname(meta.filename);
          meta.main = false;
          meta.resolve = specifier => resolve(specifier, url);
        },
        async importModuleDynamically(specifier, referencingModule, attributes) {
          await initialize();
          const target = getModule(resolve(specifier, referencingModule.identifier, attributes), attributes);
          instantiate(target);
          await evaluate(target);
          scope.assertOpen();
          return target;
        }
      });
    }
    modules.set(url, mod);
    return mod;
  }

  function linkGraph(mod, visiting = new Set()) {
    if (mod.status !== 'unlinked' || visiting.has(mod)) return;
    visiting.add(mod);
    if (mod instanceof vm.SourceTextModule) {
      const dependencies = mod.moduleRequests.map(request => getModule(
        resolve(request.specifier, mod.identifier, request.attributes), request.attributes));
      for (const dep of dependencies) linkGraph(dep, visiting);
      mod.linkRequests(dependencies);
    } else {
      // SyntheticModule 没有 moduleRequests / linkRequests。Node 的空 linker 同步转 linked。
      mod.link(() => { throw new Error('synthetic module has no dependencies'); });
    }
  }

  function instantiate(mod) {
    linkGraph(mod);
    if (mod instanceof vm.SourceTextModule && mod.status === 'unlinked') mod.instantiate();
    if (mod.status === 'errored') throw mod.error;
  }

  function evaluate(mod) {
    scope.assertOpen();
    if (mod.status === 'errored') throw mod.error;
    if (evaluations.has(mod)) return evaluations.get(mod);
    const result = mod.evaluate();
    // 同步 require 要把原错误同步抛出；此 Promise 仍给异步 import/validate 使用。
    result.catch(() => {});
    evaluations.set(mod, result);
    return result;
  }

  return {
    async importModule(file) {
      scope.assertOpen();
      await initialize();
      scope.assertOpen();
      const url = pathToFileURL(path.join(scope.root, file)).href;
      const mod = getModule(url);
      instantiate(mod);
      await evaluate(mod);
      scope.assertOpen();
      return mod.namespace;
    },
    close() { modules.clear(); evaluations.clear(); builtins.clear(); jsonValues.clear(); requireFacades.clear(); }
  };
}
