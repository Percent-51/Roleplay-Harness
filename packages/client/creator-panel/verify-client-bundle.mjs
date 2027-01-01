/**
 * 浏览器产物离线形态校验（C97：可复用纯函数 + CLI）。
 *
 * 校验内容（不执行 apply、不执行 React hooks、不声称真实 DSH 渲染）：
 *   1. 文件存在且非空（CLI 只读本包预定 lib/client.js）；
 *   2. 恰好注册 1 次，id === 包名；
 *   3. factory 必须可调用；require 只允许宿主 baseline 的 react / react/jsx-runtime，
 *      未知 specifier 直接抛错（不是 Proxy，必须是可调用函数）；
 *   4. 返回的 exports 必须是对象，含函数 apply，且 inject 必须是**字符串数组并包含**
 *      当前产品必需的 'slots' 与 'locale'；
 *   5. 注册脚本与 factory 调用**各自**在带 timeout 的 vm 执行中运行，任一方超时都算失败。
 *
 * 边界：vm 是受限上下文，不是针对恶意代码的安全沙箱。本校验只面向本包可信产物，
 * 不得用于执行未知第三方 bundle。timeout 覆盖注册与 factory 两段。
 */
import { readFileSync, statSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';

export const PACKAGE_ID = '@world-runtime/creator-panel';
export const BASELINE_SPECIFIERS = Object.freeze(['react', 'react/jsx-runtime']);
export const REQUIRED_INJECT = Object.freeze(['slots', 'locale']);
const DEFAULT_TIMEOUT_MS = 5000;

function requireBaseline(specifier, hostRequire) {
  if (typeof specifier !== 'string' || specifier === '') throw new Error('verify: require() needs a specifier');
  if (!BASELINE_SPECIFIERS.includes(specifier)) {
    throw new Error(`verify: unexpected external "${specifier}" (only ${BASELINE_SPECIFIERS.join(' and ')} are baseline)`);
  }
  // 纯源码单测可只校验导入名；正式产物初始化 Context 与 ReactDOM 时需要宿主的同一份 React。
  if (hostRequire) return hostRequire(specifier);
  return Object.freeze({ __stub: specifier });
}

/**
 * 校验一份已构建的 bundle 源码。
 * @param {string} source bundle 文本
 * @param {{timeoutMs?: number, packageId?: string, hostRequire?: Function}} [options]
 * @returns {{ok: boolean, problems: string[], id: string|null, registrations: number, factoryCalls: number, exportedKeys: string[], applyType: string|null, inject: string[]|null, bytes: number, characters: number}}
 */
export function verifyBundleSource(source, options = {}) {
  const timeoutMs = Number.isFinite(options.timeoutMs) && options.timeoutMs > 0 ? options.timeoutMs : DEFAULT_TIMEOUT_MS;
  const packageId = typeof options.packageId === 'string' && options.packageId !== '' ? options.packageId : PACKAGE_ID;
  const problems = [];
  const text = typeof source === 'string' ? source : '';
  const bytes = Buffer.byteLength(text, 'utf8');
  const characters = [...text].length;

  const result = {
    ok: false,
    problems,
    id: null,
    registrations: 0,
    factoryCalls: 0,
    exportedKeys: [],
    applyType: null,
    inject: null,
    bytes,
    characters
  };

  if (text.trim() === '') {
    problems.push('bundle is empty');
    return result;
  }

  const registrations = [];
  const sandbox = {
    window: { __ModuleLoader__: { load(registration) { registrations.push(registration); } } },
    console
  };
  try {
    runInNewContext(text, sandbox, { filename: 'bundle.js', timeout: timeoutMs });
  } catch (error) {
    problems.push(error?.code === 'ERR_SCRIPT_EXECUTION_TIMEOUT'
      ? `registration timed out after ${timeoutMs}ms`
      : `registration threw: ${error?.message ?? String(error)}`);
    return result;
  }

  result.registrations = registrations.length;
  if (registrations.length !== 1) problems.push(`expected exactly 1 registration, got ${registrations.length}`);
  const registration = registrations[0];
  if (registration === undefined) return result;

  result.id = typeof registration.id === 'string' ? registration.id : null;
  if (result.id !== packageId) problems.push(`registration id must be "${packageId}", got "${registration.id}"`);
  if (typeof registration.factory !== 'function') {
    problems.push('registration.factory must be a function');
    return result;
  }

  // factory 在同一个带 timeout 的 vm 执行里调用；超时会被中断，不会挂住校验器。
  const factorySandbox = {
    __factory: registration.factory,
    __require: specifier => requireBaseline(specifier, options.hostRequire),
    __result: null,
    __error: undefined,
    __threw: false
  };
  result.factoryCalls = 1;
  try {
    runInNewContext('try { __result = __factory(__require); } catch (error) { __threw = true; __error = error; }', factorySandbox, {
      filename: 'bundle-factory.js',
      timeout: timeoutMs
    });
  } catch (error) {
    problems.push(error?.code === 'ERR_SCRIPT_EXECUTION_TIMEOUT'
      ? `factory timed out after ${timeoutMs}ms`
      : `factory threw: ${error?.message ?? String(error)}`);
    return result;
  }
  // 显式 threw 标志：factory 抛 null/undefined/false/0/'' 也必须是失败，不能用 null 哨兵。
  if (factorySandbox.__threw === true) {
    const raw = factorySandbox.__error;
    const detail = raw === null || raw === undefined
      ? String(raw)
      : (typeof raw === 'object' && typeof raw.message === 'string' ? raw.message : String(raw));
    problems.push(`factory threw: ${detail}`);
    return result;
  }

  const exportsValue = factorySandbox.__result;
  if (exportsValue === null || typeof exportsValue !== 'object') {
    problems.push('factory must return a module.exports object');
    return result;
  }
  result.exportedKeys = Object.keys(exportsValue).sort();
  result.applyType = typeof exportsValue.apply;
  if (typeof exportsValue.apply !== 'function') problems.push('exports.apply must be a function (host Loader contract)');

  if (!Array.isArray(exportsValue.inject)) {
    problems.push('exports.inject must be a string array (host Loader needs it to resolve slots/locale)');
  } else if (exportsValue.inject.some((item) => typeof item !== 'string')) {
    problems.push('exports.inject must contain only strings');
  } else {
    result.inject = Object.freeze([...exportsValue.inject]);
    const missing = REQUIRED_INJECT.filter((name) => !exportsValue.inject.includes(name));
    if (missing.length > 0) problems.push(`exports.inject is missing required service(s): ${missing.join(', ')}`);
  }

  result.ok = problems.length === 0;
  return result;
}

/** 读取并校验本包预定产物（唯一 CLI 入口，不接受任意路径/URL）。 */
export function verifyBundleFile(bundlePath, options = {}) {
  let stats;
  try {
    stats = statSync(bundlePath);
  } catch (error) {
    if (error?.code === 'ENOENT') {
      return { ok: false, missing: true, problems: [`missing ${bundlePath} (package is not built)`], diskBytes: 0 };
    }
    // 权限/IO 等真实错误原样上抛，不伪装成“文件不存在”。
    throw error;
  }
  const source = readFileSync(bundlePath, 'utf8');
  const modules = resolve(process.env.RPH_CREATOR_NODE_MODULES || join(dirname(fileURLToPath(import.meta.url)), '../../../../dsh-product/runtime/node_modules'));
  const hostRequire = createRequire(join(modules, 'react', 'package.json'));
  const checked = verifyBundleSource(source, { hostRequire, ...options });
  return { ...checked, missing: false, diskBytes: stats.size };
}

function main() {
  const packageDir = dirname(fileURLToPath(import.meta.url));
  const bundlePath = join(packageDir, 'lib/client.js');
  let outcome;
  try {
    outcome = verifyBundleFile(bundlePath);
  } catch (error) {
    console.error(`verify-client-bundle: cannot read bundle: ${error?.code ?? ''} ${error?.message ?? String(error)}`.trim());
    process.exitCode = 2;
    return;
  }
  if (outcome.missing) {
    console.error(`verify-client-bundle: ${outcome.problems[0]}`);
    process.exitCode = 2;
    return;
  }
  if (!outcome.ok) {
    console.error(`verify-client-bundle: FAIL\n - ${outcome.problems.join('\n - ')}`);
    process.exitCode = 1;
    return;
  }
  console.log(JSON.stringify({
    ok: true,
    id: outcome.id,
    registrations: outcome.registrations,
    factoryCalls: outcome.factoryCalls,
    exportedKeys: outcome.exportedKeys,
    applyType: outcome.applyType,
    inject: outcome.inject,
    bytes: outcome.bytes,
    characters: outcome.characters,
    diskBytes: outcome.diskBytes
  }, null, 2));
}

const invokedDirectly = typeof process.argv[1] === 'string'
  && pathToFileURL(process.argv[1]).href === import.meta.url;
if (invokedDirectly) main();
