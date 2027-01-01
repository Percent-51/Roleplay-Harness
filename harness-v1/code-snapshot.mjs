/**
 * 已审包代码的实例模块域。源码、JSON 与资源都来自核准字节，不回读活包目录。
 * resolve/load hooks 约束本域的模块依赖；这不是敌意 JavaScript 沙箱。
 * 正常 close 删除本域执行副本并解除注册，不承诺清除 Node 的 ESM 模块缓存。
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { isBuiltin, registerHooks } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ContractError } from './contracts.mjs';

const activeScopes = new Map();
const currentExecution = new AsyncLocalStorage();
let hooks = null;

function fail(code, message, details) {
  throw new ContractError(code, message, details);
}

function scopeFor(url) {
  if (typeof url !== 'string') return undefined;
  for (const [prefix, scope] of activeScopes) {
    if (url.startsWith(prefix)) return scope;
  }
  return undefined;
}

function pathInScope(scope, url) {
  const parsed = new URL(url);
  if (parsed.protocol !== 'file:' || parsed.search !== '' || parsed.hash !== '') {
    fail('code_dependency_undeclared', `unsupported module URL in this execution context: ${url}`);
  }
  const relative = path.relative(scope.root, fileURLToPath(parsed));
  if (relative === '' || relative.startsWith('..') || path.isAbsolute(relative)) {
    fail('code_dependency_undeclared', `module dependency escapes the verified snapshot: ${url}`);
  }
  return relative.replace(/\\/g, '/');
}

function checkModule(scope, url, attributes = {}) {
  const file = pathInScope(scope, url);
  const asset = scope.files.get(file);
  if (asset === undefined) {
    fail('code_dependency_undeclared', `module dependency is absent from the verified snapshot: ${file}`, { file });
  }
  if (attributes.type === 'json' && file.endsWith('.json')) return { file, asset, format: 'json' };
  if (!scope.codeFiles.has(file)) {
    fail('code_dependency_undeclared', `module dependency is not in the declared execution list: ${file}`, { file });
  }
  if (!/\.(mjs|js)$/.test(file)) {
    fail('code_format_unsupported', `only reviewed .mjs/.js modules are executable: ${file}`, { file });
  }
  return { file, asset, format: 'module' };
}

function installHooks() {
  if (hooks !== null) return;
  hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
      const scope = scopeFor(context.parentURL);
      if (scope === undefined) return nextResolve(specifier, context);
      scope.assertOpen();
      if (isBuiltin(specifier)) {
        const builtin = specifier.startsWith('node:') ? specifier : `node:${specifier}`;
        if (!scope.nodeBuiltins.has(builtin)) {
          fail('code_builtin_undeclared', `Node builtin is not declared for this package: ${builtin}`, { builtin });
        }
        return nextResolve(builtin, context);
      }
      if (!specifier.startsWith('./') && !specifier.startsWith('../')) {
        fail('code_dependency_undeclared', `only declared local module dependencies are supported: ${specifier}`, { specifier });
      }
      const url = new URL(specifier, context.parentURL).href;
      const checked = checkModule(scope, url, context.importAttributes);
      return { url, format: checked.format, shortCircuit: true };
    },
    load(url, context, nextLoad) {
      const scope = scopeFor(url);
      if (scope === undefined) return nextLoad(url, context);
      scope.assertOpen();
      const checked = checkModule(scope, url, context.importAttributes);
      // 从内存中的已核字节供给加载器；磁盘副本仅供已审代码的相对资源读取。
      return { format: checked.format, source: checked.asset.bytes, shortCircuit: true };
    }
  });
}

/** 拷贝字节而不是只冻结 Map，避免暴露的 Buffer 改变核准执行内容。 */
export function copyPackageSnapshot(snapshot) {
  return {
    digest: snapshot.digest,
    files: new Map([...snapshot.files].map(([file, asset]) => [file, {
      bytes: Buffer.from(asset.bytes), hash: asset.hash
    }]))
  };
}

function normalise(file) {
  return path.posix.normalize(file.replace(/\\/g, '/')).replace(/^\.\//, '');
}

/**
 * factory 私有保存已核字节；每次 create() 都有新的文件 URL 与模块状态。
 * 兼容包 Mock 的 createBehavior 包装器由当前宿主执行域选择实例模块。
 */
export function createCodeSnapshotFactory({ manifest, snapshot, verifiedCode, executionDomain }) {
  if (executionDomain !== undefined && typeof executionDomain?.createInstance !== 'function') {
    fail('code_execution_domain_invalid', 'executionDomain must supply createInstance(scope)');
  }
  const privateSnapshot = copyPackageSnapshot(snapshot);
  const declarations = [...verifiedCode].map((item) => ({ ...item }));
  const codeFiles = new Set(declarations.map((item) => normalise(item.file)));
  const packageOwner = {};
  let fallbackContext = null;

  function create() {
    const root = mkdtempSync(path.join(os.tmpdir(), 'wrc-v3-code-'));
    const rootUrl = `${pathToFileURL(root).href}/`;
    let closed = false;
    let rootRemoved = false;
    let resourcesClosed = false;
    let loaded = null;
    const assertOpen = () => {
      if (closed) fail('instance_closed', 'this package execution context is closed');
    };
    // 只复制包快照，不复制仓库/.git/node_modules；原字节一直由 factory 保留，可恢复。
    try {
      for (const [file, asset] of privateSnapshot.files) {
        const target = path.resolve(root, file);
        const relative = path.relative(root, target);
        if (relative === '' || relative.startsWith('..') || path.isAbsolute(relative)) {
          fail('path_escape', `snapshot path escapes execution directory: ${file}`);
        }
        mkdirSync(path.dirname(target), { recursive: true });
        writeFileSync(target, asset.bytes, { flag: 'wx' });
      }
    } catch (error) {
      // root 由本函数的 mkdtempSync 分配，且始终在 TEMP 内；不触及原包。
      rmSync(root, { recursive: true, force: true });
      throw error;
    }
    const scope = {
      root,
      files: privateSnapshot.files,
      codeFiles,
      nodeBuiltins: new Set(manifest.code?.nodeBuiltins ?? []),
      assertOpen
    };
    let domain;
    if (executionDomain === undefined) {
      installHooks();
      activeScopes.set(rootUrl, scope);
    } else {
      try {
        domain = executionDomain.createInstance(scope);
        if (typeof domain?.importModule !== 'function' || typeof domain?.close !== 'function') {
          fail('code_execution_domain_invalid', 'executionDomain instance must supply importModule(file) and close()');
        }
      }
      catch (error) { rmSync(root, { recursive: true, force: true }); throw error; }
    }

    const run = (callback) => {
      assertOpen();
      return currentExecution.run(context, callback);
    };
    async function loadModules() {
      assertOpen();
      if (loaded === null) {
        loaded = (async () => {
          const modules = new Map();
          for (const declaration of declarations) {
            const file = normalise(declaration.file);
            try {
              const module = domain === undefined
                ? await import(pathToFileURL(path.join(root, file)).href)
                : await domain.importModule(file);
              assertOpen();
              modules.set(file, module);
            } catch (error) {
              if (error instanceof ContractError) throw error;
              const wrapped = new ContractError('code_import_failed', `failed to import ${file}: ${error?.message ?? error}`, { file });
              wrapped.cause = error;
              throw wrapped;
            }
          }
          assertExport(modules, manifest.entry, 'run', 'entry_invalid', 'entry');
          for (const tool of manifest.tools ?? []) {
            assertExport(modules, tool.implementation, 'execute', 'tool_implementation_invalid', `tool "${tool.id}"`);
          }
          for (const agent of manifest.agents) {
            if (agent.execution === 'program') {
              assertExport(modules, agent.implementation.file, agent.implementation.export,
                'program_implementation_invalid', `program "${agent.id}"`);
            }
          }
          for (const step of manifest.steps ?? []) {
            assertExport(modules, step.implementation.file, step.implementation.export,
              'step_implementation_invalid', `step "${step.id}"`);
          }
          if (manifest.state?.fold !== undefined) {
            assertExport(modules, manifest.state.fold, 'fold', 'fold_implementation_invalid', 'fold');
          }
          if (manifest.mock !== undefined) {
            const mock = modules.get(normalise(manifest.mock));
            if (typeof mock?.createBehavior !== 'function' && typeof mock?.behavior !== 'function') {
              fail('mock_behavior_missing', 'package mock module must export createBehavior() or behavior');
            }
          }
          return modules;
        })();
      }
      return loaded;
    }

    async function callExport(file, exported, args) {
      assertOpen();
      return run(async () => {
        const modules = await loadModules();
        assertOpen();
        return modules.get(normalise(file))[exported](...args);
      });
    }
    const toolImplementations = new Map((manifest.tools ?? []).map((tool) => [
      tool.id, (...args) => callExport(tool.implementation, 'execute', args)
    ]));
    const programImplementations = new Map(manifest.agents.filter((agent) => agent.execution === 'program').map((agent) => [
      agent.id, (...args) => callExport(agent.implementation.file, agent.implementation.export, args)
    ]));
    // 步骤实现同样来自这份已核字节的实例模块域：两个实例不共享步骤模块状态。
    const stepImplementations = new Map((manifest.steps ?? []).map((step) => [
      step.id, (...args) => callExport(step.implementation.file, step.implementation.export, args)
    ]));
    const context = {
      owner: packageOwner,
      entry: (api) => callExport(manifest.entry, 'run', [api]),
      toolImplementations,
      programImplementations,
      stepImplementations,
      fold: manifest.state?.fold === undefined ? undefined : (...args) => callExport(manifest.state.fold, 'fold', args),
      run,
      validate: () => run(loadModules),
      async mockModule() {
        const modules = await loadModules();
        assertOpen();
        return modules.get(normalise(manifest.mock));
      },
      inspect: () => ({ root, closed, packageDigest: privateSnapshot.digest, codeFiles: [...codeFiles] }),
      close() {
        if (resourcesClosed) return;
        closed = true;
        if (domain === undefined) activeScopes.delete(rootUrl);
        loaded = null;
        if (!rootRemoved) {
          rmSync(root, { recursive: true, force: true });
          rootRemoved = true;
        }
        if (domain !== undefined) domain.close();
        if (domain === undefined && activeScopes.size === 0 && hooks !== null) {
          hooks.deregister();
          hooks = null;
        }
        resourcesClosed = true;
      }
    };
    return context;
  }

  function fallback() {
    if (fallbackContext === null) fallbackContext = create();
    return fallbackContext;
  }

  const mockBehavior = manifest.mock === undefined ? null : Object.freeze({
    createBehavior() {
      const behaviors = new WeakMap();
      return async (packet) => {
        const current = currentExecution.getStore();
        const selected = current?.owner === packageOwner ? current : fallback();
        let behavior = behaviors.get(selected);
        if (behavior === undefined) {
          behavior = selected.run(async () => {
            const module = await selected.mockModule();
            const actual = typeof module.createBehavior === 'function' ? module.createBehavior() : module.behavior;
            if (typeof actual !== 'function') fail('mock_behavior_missing', 'createBehavior() must return a behavior function');
            return actual;
          });
          behaviors.set(selected, behavior);
        }
        return selected.run(async () => (await behavior)(packet));
      };
    }
  });

  return {
    create,
    mockBehavior,
    entry: (api) => fallback().entry(api),
    toolImplementations: new Map((manifest.tools ?? []).map((tool) => [
      tool.id, (...args) => fallback().toolImplementations.get(tool.id)(...args)
    ])),
    close() {
      fallbackContext?.close();
      fallbackContext = null;
    }
  };
}

function assertExport(modules, file, exported, code, label) {
  if (typeof modules.get(normalise(file))?.[exported] !== 'function') {
    fail(code, `${label} "${file}" must export a function named "${exported}"`, { file, export: exported });
  }
}
