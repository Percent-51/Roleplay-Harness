/**
 * harness-v1 / loader.mjs
 *
 * 装载包 = 「捕获包字节 → 从该字节解析 manifest → 核准完整执行清单 → 实例模块域」。
 *
 * 顺序不可调换。hash 未登记或对不上的实现，**在任何 import 之前就拒绝**：
 * 包里的代码在通过信任核对之前，一行都不许执行。
 *
 * 信任登记表是**宿主侧**的（harness-v1/trust.json），不由包自己声明——
 * 包不能给自己背书。键形如 `card-demo:tools/settings-search.mjs`，值是 `sha256:<hex>`。
 */

import { createHash } from 'node:crypto';
import { readFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { ContractError, assertManifest, isPlainObject } from './contracts.mjs';
import { copyPackageSnapshot, createCodeSnapshotFactory } from './code-snapshot.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TRUST_FILE = path.join(HERE, 'trust.json');

/** 包副本里跳过的东西（不参与快照、不参与 hash）。 */
const IGNORED_DIRS = new Set(["node_modules", ".git"]);
const MAX_SNAPSHOT_FILE_BYTES = 30 * 1024 * 1024;

/**
 * 读宿主侧信任登记表。
 * @param {string} [file]
 * @returns {Promise<Record<string, string>>}
 */
export async function loadTrustRegistry(file = TRUST_FILE) {
  let raw;
  try {
    raw = await readFile(file, 'utf8');
  } catch (error) {
    if (error && error.code === 'ENOENT') {
      throw new ContractError('trust_registry_missing', `trust registry not found: ${file}`);
    }
    throw error;
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new ContractError('trust_registry_invalid', `trust registry is not valid JSON: ${file}`);
  }
  if (!isPlainObject(parsed) || !isPlainObject(parsed.code)) {
    throw new ContractError('trust_registry_invalid', 'trust registry must look like { "code": { ... } }');
  }
  /** @type {Record<string, string>} */
  const registry = {};
  for (const [key, value] of Object.entries(parsed.code)) {
    if (typeof value !== 'string' || !/^sha256:[0-9a-f]{64}$/.test(value)) {
      throw new ContractError('trust_registry_invalid', `trust entry "${key}" must be "sha256:<64 hex>"`);
    }
    registry[key] = value;
  }
  return registry;
}

/**
 * @param {string} file
 * @returns {Promise<string>} `sha256:<hex>`
 */
export async function hashFile(file) {
  const bytes = await readFile(file);
  return `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
}

/**
 * @param {Buffer|string} bytes
 * @returns {string}
 */
export function hashBytes(bytes) {
  return `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
}

/**
 * 把相对路径解析到根目录内，并确认真的在根目录内。
 * 探针结论：字符串前缀比较会被 `..` 打穿，必须 resolve 之后判包含。
 *
 * @param {string} root
 * @param {string} relativePath
 * @returns {string} 绝对路径
 */
export function resolveInside(root, relativePath) {
  if (typeof relativePath !== 'string' || relativePath.trim() === '') {
    throw new ContractError('path_invalid', 'relative path must be a non-empty string');
  }
  if (path.isAbsolute(relativePath) || /^[a-zA-Z]:/.test(relativePath) || relativePath.startsWith('\\\\')) {
    throw new ContractError('path_invalid', `absolute paths are not allowed: ${relativePath}`);
  }
  const rootAbs = path.resolve(root);
  const target = path.resolve(rootAbs, relativePath);
  const rel = path.relative(rootAbs, target);
  if (rel === '' || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new ContractError('path_escape', `path escapes the package root: ${relativePath}`);
  }
  return target;
}

/**
 * 归一化 manifest 里写的相对路径，用于信任登记表键名。
 * `./tools/x.mjs` 与 `tools/x.mjs` 视为同一个代码文件，避免用两种写法绕过登记。
 *
 * @param {string} relativePath
 * @returns {string}
 */
export function normalizeCodePath(relativePath) {
  return path.posix.normalize(relativePath.replace(/\\/g, '/')).replace(/^\.\//, '');
}

/**
 * @param {Object} manifest
 * @returns {{kind: string, file: string}[]}
 */
export function declaredCodeFiles(manifest) {
  /** @type {{kind: string, file: string}[]} */
  const files = [{ kind: 'entry', file: manifest.entry }];
  if (manifest.mock !== undefined) files.push({ kind: 'mock', file: manifest.mock });
  for (const tool of manifest.tools ?? []) {
    files.push({ kind: `tool:${tool.id}`, file: tool.implementation });
  }
  for (const agent of manifest.agents ?? []) {
    if (agent.execution === 'program') files.push({ kind: `program:${agent.id}`, file: agent.implementation.file });
  }
  // 步骤与 tool 可以引用同一已审文件；不以目录分类授权，只看这份清单。
  for (const step of manifest.steps ?? []) {
    files.push({ kind: `step:${step.id}`, file: step.implementation.file });
  }
  if (manifest.state?.fold !== undefined) files.push({ kind: 'fold', file: manifest.state.fold });
  for (const file of manifest.code?.dependencies ?? []) files.push({ kind: 'dependency', file });
  return files;
}

/**
 * 核对所有声明代码文件的 hash。任何一条不过，抛错——调用方还没 import 任何东西。
 *
 * @param {Object} manifest
 * @param {string} root
 * @param {Record<string, string>} trust
 * @returns {Promise<{kind: string, file: string, absPath: string, hash: string}[]>}
 */
export async function verifyCodeTrust(manifest, root, trust, capturedSnapshot = undefined) {
  const snapshot = capturedSnapshot ?? await snapshotPackage(root);
  /** @type {Map<string, {kind: string, file: string, absPath: string, hash: string}>} */
  const verified = new Map();
  for (const declared of declaredCodeFiles(manifest)) {
    const absPath = resolveInside(root, declared.file);
    const file = normalizeCodePath(declared.file);
    const key = `${manifest.id}:${file}`;
    if (!/\.(mjs|js)$/.test(file)) {
      throw new ContractError('code_format_unsupported', `only reviewed .mjs/.js modules are executable: ${file}`);
    }
    const expected = trust[key];
    if (expected === undefined) {
      throw new ContractError(
        'code_untrusted',
        `code file is not registered in the host trust registry: ${key}`,
        { key, kind: declared.kind }
      );
    }
    const captured = snapshot.files.get(file);
    if (captured === undefined) {
      throw new ContractError('code_missing', `cannot read declared code file: ${declared.file}`, {
        file
      });
    }
    const actual = hashBytes(captured.bytes);
    if (actual !== expected) {
      throw new ContractError(
        'code_hash_mismatch',
        `hash mismatch for ${key}: registry=${expected} actual=${actual}`,
        { key, expected, actual }
      );
    }
    // 同一文件被声明多次（比如两个 tool 指向同一实现）时只登记一次
    if (!verified.has(absPath)) {
      verified.set(absPath, { kind: declared.kind, file, absPath, hash: actual });
    }
  }
  return [...verified.values()];
}

/**
 * 递归列出包内所有普通文件（相对路径，`/` 分隔，已排序）。
 * @param {string} root
 * @param {string} [prefix]
 * @returns {Promise<string[]>}
 */
async function listPackageFiles(root, prefix = '') {
  /** @type {string[]} */
  const out = [];
  const dir = prefix === '' ? root : path.join(root, prefix);
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const rel = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
    if (entry.isDirectory()) {
      if (IGNORED_DIRS.has(entry.name)) continue;
      out.push(...(await listPackageFiles(root, rel)));
      continue;
    }
    if (!entry.isFile()) continue;
    out.push(rel);
  }
  out.sort();
  return out;
}

/**
 * 冻结一份实例包副本：把包内文件读进内存，之后这个实例只读这一份副本。
 * 副本是 per-instance 的（同进程开两个实例就是两份），所以两个实例改不到彼此。
 *
 * @param {string} root
 * @returns {Promise<{digest: string, files: Map<string, {bytes: Buffer, hash: string}>}>}
 */
export async function snapshotPackage(root) {
  const files = new Map();
  const paths = await listPackageFiles(root);
  for (const rel of paths) {
    const abs = resolveInside(root, rel);
    const info = await stat(abs);
    if (!info.isFile()) continue;
    if (info.size > MAX_SNAPSHOT_FILE_BYTES) {
      throw new ContractError('package_file_too_large', `${rel} is ${info.size} bytes, exceeds ${MAX_SNAPSHOT_FILE_BYTES} bytes`);
    }
    const bytes = await readFile(abs);
    files.set(rel, { bytes, hash: hashBytes(bytes) });
  }
  const digest = hashBytes(
    [...files.entries()]
      .map(([rel, info]) => `${rel}\u0000${info.hash}`)
      .join('\n')
  );
  return { digest, files };
}

/**
 * 由副本派生只读资源视图。工具只能通过这个口读包内文件。
 *
 * @param {{digest: string, files: Map<string, {bytes: Buffer, hash: string}>}} snapshot
 * @param {{instanceId: string, packageId: string}} identity
 */
export function createResources(snapshot, identity) {
  /**
   * @param {string} relativePath
   * @returns {string} UTF-8 文本
   */
  function readText(relativePath) {
    const key = normalizeCodePath(relativePath);
    const entry = snapshot.files.get(key);
    if (entry === undefined) {
      throw new ContractError('package_file_missing', `no such file in this instance's package copy: ${relativePath}`, {
        instanceId: identity.instanceId
      });
    }
    return entry.bytes.toString('utf8');
  }

  /**
   * @param {string} relativePath
   * @returns {any} `.json` 自动解析，其余返回文本
   */
  function readPackage(relativePath) {
    const text = readText(relativePath);
    if (normalizeCodePath(relativePath).endsWith('.json')) {
      try {
        return JSON.parse(text);
      } catch {
        throw new ContractError('package_json_invalid', `not valid JSON: ${relativePath}`);
      }
    }
    return text;
  }

  /**
   * @param {string} relativePath
   * @returns {boolean}
   */
  function exists(relativePath) {
    return snapshot.files.has(normalizeCodePath(relativePath));
  }

  return Object.freeze({
    instanceId: identity.instanceId,
    packageId: identity.packageId,
    packageDigest: snapshot.digest,
    readPackage,
    readText,
    exists,
    /** 副本内文件清单（只读） */
    list: () => Object.freeze([...snapshot.files.keys()])
  });
}

/**
 * 装载一个包。**全部 hash 核对通过之后**才 import 代码。
 *
 * @param {string} packageDir
 * @param {{trust?: Record<string, string>, trustFile?: string, expectedDigest?: string}} [options]
 */
export async function loadPackage(packageDir, options = {}) {
  const root = path.resolve(packageDir);
  const manifestPath = resolveInside(root, 'package.json');

  let snapshot;
  try {
    snapshot = await snapshotPackage(root);
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
    const wrapped = new ContractError('package_not_found', `cannot read package.json in ${root}`, { cause: error.code });
    wrapped.cause = error;
    throw wrapped;
  }
  const manifestAsset = snapshot.files.get('package.json');
  if (manifestAsset === undefined) {
    throw new ContractError('package_not_found', `cannot read package.json in ${root}`);
  }

  let manifestJson;
  try {
    manifestJson = JSON.parse(manifestAsset.bytes.toString('utf8'));
  } catch (error) {
    const wrapped = new ContractError('manifest_invalid', `package.json is not valid JSON: ${manifestPath}`);
    wrapped.cause = error;
    throw wrapped;
  }

  const manifest = freezeJson(assertManifest(manifestJson));
  // Optional identity gate over the exact snapshot used for trust and execution.
  if (options.expectedDigest !== undefined) {
    if (typeof options.expectedDigest !== 'string' || !/^sha256:[0-9a-f]{64}$/.test(options.expectedDigest)) {
      throw new ContractError('package_identity_invalid', 'expectedDigest must be "sha256:<64 hex>"');
    }
    if (snapshot.digest !== options.expectedDigest) {
      throw new ContractError('package_identity_mismatch', 'captured package snapshot does not match expected identity', {
        expected: options.expectedDigest,
        actual: snapshot.digest,
        stage: 'pre-import-snapshot'
      });
    }
  }
  const trust = options.trust ?? (await loadTrustRegistry(options.trustFile));

  // 全部信任校验与运行时资源都以同一份捕获字节为准，之后不再读取活包目录。
  const verifiedCode = await verifyCodeTrust(manifest, root, trust, snapshot);
  for (const agent of manifest.agents) {
    for (const file of [agent.definition, ...(agent.skills ?? []), ...(agent.resources ?? [])]) {
      resolveInside(root, file);
      if (!snapshot.files.has(normalizeCodePath(file))) {
        throw new ContractError('package_file_missing', `declared agent resource is missing: ${file}`);
      }
    }
  }
  for (const file of Object.values(manifest.card ?? {})) {
    resolveInside(root, file);
    if (!snapshot.files.has(normalizeCodePath(file))) {
      throw new ContractError('package_file_missing', `declared card resource is missing: ${file}`);
    }
  }
  const factory = createCodeSnapshotFactory({ manifest, snapshot, verifiedCode, executionDomain: options.executionDomain });
  // 校验域不作为任何运行实例使用；避免校验时产生的模块状态串入正式实例。
  const validationContext = factory.create();
  try {
    await validationContext.validate();
  } finally {
    validationContext.close();
  }
  const executionProfileDigest = hashBytes(JSON.stringify({
    code: verifiedCode.map(({ file, hash }) => ({ file, hash })),
    nodeBuiltins: manifest.code?.nodeBuiltins ?? []
  }));

  return Object.freeze({
    root,
    manifest,
    digest: snapshot.digest,
    // 每次读取都返回独立字节副本；宿主修改该视图不会改变 factory 中已核字节。
    get snapshot() { return copyPackageSnapshot(snapshot); },
    verifiedCode: freezeJson(verifiedCode),
    executionProfileDigest,
    entry: factory.entry,
    mockBehavior: factory.mockBehavior,
    toolImplementations: factory.toolImplementations,
    createExecutionContext: factory.create,
    close: factory.close
  });
}

function freezeJson(value) {
  if (value !== null && typeof value === 'object') {
    for (const child of Object.values(value)) freezeJson(child);
    Object.freeze(value);
  }
  return value;
}
