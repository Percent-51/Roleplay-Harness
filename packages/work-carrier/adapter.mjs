// 目录型作品包 ↔ rph-work-carrier@2 往返适配。
// 权威包契约来自只读 harness-v1（snapshotPackage/assertManifest/declaredCodeFiles）；wire 契约来自只读 codec-r4。
// 本模块不修改共享 loader/生产、不执行包内代码（只有显式 loadRestored 才调用真实 loader 的 trust-gated 装载）。
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import * as codec from './codec/index.mjs';
import {
  snapshotPackage, declaredCodeFiles, normalizeCodePath, loadTrustRegistry,
} from './../../harness-v1/loader.mjs';
import { loadPackageStaged } from './loader.mjs';
import { assertManifest } from './../../harness-v1/contracts.mjs';
import { PKG_ERR, PackageAdapterError, asAdapterError } from './errors.mjs';
// R4 解析器方案：成熟 WHATWG HTML/CSS AST 解析（固定版本、非执行）；不再使用手写 incomplete tokenizer。
import { extractUiReferences } from './ui-extract.mjs';

const COVER_PATH = '_carrier/cover.png';
const RESERVED_PREFIX = '_carrier/';
const CODE_EXT = /\.(mjs|js)$/i;
const UI_EXT = /\.(html?|css)$/i;
const ASSET_EXT = /\.(png|jpe?g|webp|gif|svg|wav|mp3|ogg|flac|ttf|otf|woff2?|bin|dat|mp4|webm|ico)$/i;
const IGNORED_DIRS = new Set(['node_modules', '.git']);
const SEMVER = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/;
const DIST_MARK = '__adapterDistribution';
const sha256 = (bytes) => `sha256:${createHash('sha256').update(bytes).digest('hex')}`;

function fail(code, message, detail = null) { throw new PackageAdapterError(code, message, detail); }
function assertString(value, where) {
  if (typeof value !== 'string' || value.length === 0) fail(PKG_ERR.INPUT, `${where} must be a non-empty string`);
}
function assertPlain(value, where) {
  if (value === null || typeof value !== 'object' || Array.isArray(value) || Buffer.isBuffer(value)) {
    fail(PKG_ERR.INPUT, `${where} must be an object`);
  }
}

/** 递归拒绝符号链接/重定向目录项（loader 快照只看普通文件，适配层不静默跳过）。 */
async function assertNoSymlinks(root) {
  const stack = [''];
  while (stack.length > 0) {
    const prefix = stack.pop();
    const dir = prefix === '' ? root : path.join(root, prefix);
    let entries;
    try {
      entries = await fs.promises.readdir(dir, { withFileTypes: true });
    } catch (error) {
      fail(PKG_ERR.SNAPSHOT, `cannot read package directory ${dir}: ${error.code || error.message}`, { path: dir });
    }
    for (const entry of entries) {
      const rel = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
      if (entry.isSymbolicLink()) {
        fail(PKG_ERR.SYMLINK_UNSUPPORTED, `package contains a symbolic link/reparse point: ${rel}`, { path: rel });
      }
      if (entry.isDirectory()) {
        if (IGNORED_DIRS.has(entry.name)) continue;
        stack.push(rel);
      }
    }
  }
}

function classify(rel, declaredCode) {
  if (rel === 'package.json') return 'declaration';
  if (declaredCode.has(rel) || CODE_EXT.test(rel)) return 'code';
  if (UI_EXT.test(rel)) return 'ui';
  if (ASSET_EXT.test(rel)) return 'asset';
  if (rel.startsWith('rules/')) return 'rules';
  return 'content';
}

/** loader 包 digest 公式（与 loader.snapshotPackage 一致）：sha256(按路径排序的 "rel\0sha256:<hex>" 行)。 */
export function digestOfFiles(files) {
  const sorted = [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const text = sorted.map((file) => `${file.path}\u0000sha256:${createHash('sha256').update(file.bytes).digest('hex')}`).join('\n');
  return `sha256:${createHash('sha256').update(text).digest('hex')}`;
}

/**
 * 源包取证（只读快照，不执行代码）：复用真实 loader 的 snapshotPackage + assertManifest。
 * @returns {root, manifest, snapshot, digest, files, closure, reserved}
 */
export async function readSourcePackage(packageDir, options = {}) {
  assertString(packageDir, 'packageDir');
  if (options !== undefined && (options === null || typeof options !== 'object')) fail(PKG_ERR.INPUT, 'options must be an object');
  const root = path.resolve(packageDir);
  let stat;
  try { stat = await fs.promises.stat(root); } catch (error) {
    fail(PKG_ERR.SNAPSHOT, `package directory not found: ${root}`, { path: root, cause: error.code ?? null });
  }
  if (!stat.isDirectory()) fail(PKG_ERR.INPUT, `package path is not a directory: ${root}`, { path: root });
  await assertNoSymlinks(root);
  let snapshot;
  try {
    snapshot = await snapshotPackage(root);
  } catch (error) {
    throw asAdapterError(error, PKG_ERR.SNAPSHOT, `snapshot failed for ${root}`);
  }
  const manifestAsset = snapshot.files.get('package.json');
  if (!manifestAsset) fail(PKG_ERR.MANIFEST_INVALID, 'package.json is missing from package snapshot', { root });
  let manifestJson;
  try {
    manifestJson = JSON.parse(manifestAsset.bytes.toString('utf8'));
  } catch (error) {
    fail(PKG_ERR.MANIFEST_INVALID, `package.json is not valid JSON: ${error.message}`, { root });
  }
  let manifest;
  try {
    manifest = assertManifest(manifestJson);
  } catch (error) {
    throw asAdapterError(error, PKG_ERR.MANIFEST_INVALID, 'package.json manifest rejected by existing loader contract');
  }
  const declared = declaredCodeFiles(manifest).map((item) => normalizeCodePath(item.file));
  const declaredSet = new Set(declared);
  const closureSet = new Set(['package.json', ...declared, ...declaredSet]);
  for (const agent of manifest.agents) {
    for (const file of [agent.definition, ...(agent.skills ?? []), ...(agent.resources ?? [])]) {
      closureSet.add(normalizeCodePath(file));
    }
  }
  for (const file of Object.values(manifest.card ?? {})) closureSet.add(normalizeCodePath(file));
  for (const rel of declaredSet) {
    if (!CODE_EXT.test(rel)) fail(PKG_ERR.CODE_FORMAT, `declared executable code must be .mjs/.js: ${rel}`, { file: rel });
  }
  const files = [...snapshot.files.entries()].map(([rel, asset]) => ({
    path: rel, bytes: asset.bytes, hash: asset.hash, class: classify(rel, declaredSet),
  }));
  const uiFiles = files.filter((file) => file.class === 'ui').map((file) => file.path);
  // UI 相对资源闭包：panel 明确引用的相对资源（已存在于快照）是作品显示依赖，不可静默排除。
  const uiReferences = [];
  const unresolvedUiReferences = [];
  for (const rel of uiFiles) {
    for (const target of extractUiReferences(rel, snapshot.files.get(rel).bytes)) {
      if (target.startsWith('..')) {
        unresolvedUiReferences.push({ from: rel, reference: target, reason: 'outside-package' });
        continue;
      }
      uiReferences.push({ from: rel, target });
      if (!snapshot.files.has(target)) {
        unresolvedUiReferences.push({ from: rel, reference: target, reason: 'missing-in-package' });
      } else {
        closureSet.add(target);
      }
    }
  }
  const missingUiResources = unresolvedUiReferences
    .filter((row) => row.reason === 'missing-in-package')
    .map((row) => ({ from: row.from, target: row.reference }));
  if (missingUiResources.length > 0) {
    // F4：源包明确相对引用但文件本来缺失 → 导出前拒绝，不能诊断后仍输出断裂 UI。
    fail(PKG_ERR.MISSING_REQUIRED,
      `UI references resolve to missing package resources: ${missingUiResources.map((row) => `${row.from} -> ${row.target}`).join(', ')}`,
      { missingUiResources });
  }
  const missing = [...closureSet].filter((rel) => !snapshot.files.has(rel));
  if (missing.length > 0) {
    fail(PKG_ERR.MISSING_REQUIRED, `required package closure is incomplete: ${missing.join(', ')}`, { missing });
  }
  return {
    root,
    manifest,
    manifestJson,
    snapshot,
    digest: snapshot.digest,
    files,
    closure: {
      required: [...closureSet].sort(),
      code: [...declaredSet].sort(),
      ui: uiFiles.sort(),
      uiReferences,
      unresolvedUiReferences,
    },
  };
}

async function readSource(source, options) {
  if (typeof source === 'string') return readSourcePackage(source, options);
  if (source && typeof source === 'object' && Array.isArray(source.files) && source.snapshot && source.manifest) return source;
  fail(PKG_ERR.INPUT, 'expected a package directory path or a readSourcePackage() result');
}

/**
 * 显式分发明细 + 闭包校验。
 * include 缺省=快照全集；exclude 只从未包含文件说明原因，不允许剔除必要闭包。
 */
export async function buildDistribution(source, options = {}) {
  // 两步选材再导出：distribution 已是“原快照全集 + 本次分发选择”的事实，二次 build 不得把裁剪后 files 当原全集。
  if (source && typeof source === 'object' && source[DIST_MARK] === true) {
    if (options.include !== undefined || options.exclude !== undefined) {
      fail(PKG_ERR.INCLUDE_INVALID, 'cannot re-apply include/exclude to an existing distribution; build a new distribution from the source package');
    }
    const allPaths = [...source.snapshot.files.keys()].sort();
    const allSet = new Set(allPaths);
    const finalPaths = source.files.map((file) => file.path);
    const unknown = finalPaths.filter((rel) => !allSet.has(rel));
    if (unknown.length > 0) fail(PKG_ERR.INCLUDE_INVALID, `distribution contains paths outside its snapshot: ${unknown.join(', ')}`, { unknown });
    const closure = new Set(source.closure.required);
    const missingRequired = [...closure].filter((rel) => !finalPaths.includes(rel));
    if (missingRequired.length > 0) {
      fail(PKG_ERR.MISSING_REQUIRED, `distribution is missing required package files: ${missingRequired.join(', ')}`, { missingRequired });
    }
    const fileByPath = new Map([...source.snapshot.files.entries()].map(([rel, asset]) => [rel, { path: rel, bytes: asset.bytes, hash: asset.hash, class: source.files.find((file) => file.path === rel)?.class ?? classify(rel, new Set(source.closure.code)) }]));
    const files = allPaths.filter((rel) => finalPaths.includes(rel)).map((rel) => fileByPath.get(rel));
    const excluded = allPaths.filter((rel) => !finalPaths.includes(rel));
    return {
      ...source,
      files,
      include: files.map((file) => file.path),
      excluded,
      digestPreserved: excluded.length === 0 && files.length === allPaths.length,
      sourceDigest: source.digest,
      [DIST_MARK]: true,
    };
  }
  const sourceInfo = await readSource(source);
  const allPaths = sourceInfo.files.map((file) => file.path);
  const allSet = new Set(allPaths);
  const include = options.include === undefined ? allPaths : options.include;
  const exclude = options.exclude === undefined ? [] : options.exclude;
  if (!Array.isArray(include) || !Array.isArray(exclude)) fail(PKG_ERR.INCLUDE_INVALID, 'include/exclude must be arrays of relative paths');
  const unknown = [...include, ...exclude].filter((rel) => typeof rel !== 'string' || !allSet.has(normalizeCodePath(rel)));
  if (unknown.length > 0) fail(PKG_ERR.INCLUDE_INVALID, `include/exclude contains paths outside the package snapshot: ${unknown.join(', ')}`, { unknown });
  const includeSet = new Set(include.map(normalizeCodePath));
  const excludeSet = new Set(exclude.map(normalizeCodePath));
  if (includeSet.size !== include.length || excludeSet.size !== exclude.length) fail(PKG_ERR.INCLUDE_INVALID, 'include/exclude contains duplicate paths');
  const closure = new Set(sourceInfo.closure.required);
  const excludedClosure = [...excludeSet].filter((rel) => closure.has(rel));
  if (excludedClosure.length > 0) {
    fail(PKG_ERR.EXCLUDE_CLOSURE, `cannot exclude required package closure files: ${excludedClosure.join(', ')}`, { excludedClosure });
  }
  const finalSet = new Set([...includeSet].filter((rel) => !excludeSet.has(rel)));
  const missingRequired = [...closure].filter((rel) => !finalSet.has(rel));
  if (missingRequired.length > 0) {
    fail(PKG_ERR.MISSING_REQUIRED, `distribution manifest omits required package files: ${missingRequired.join(', ')}`, { missingRequired });
  }
  if (!finalSet.has('package.json')) fail(PKG_ERR.MISSING_REQUIRED, 'distribution manifest omits package.json');
  const fileByPath = new Map(sourceInfo.files.map((file) => [file.path, file]));
  const files = allPaths.filter((rel) => finalSet.has(rel)).map((rel) => fileByPath.get(rel));
  const excluded = allPaths.filter((rel) => !finalSet.has(rel));
  return {
    ...sourceInfo,
    files,
    include: files.map((file) => file.path),
    excluded,
    digestPreserved: excluded.length === 0 && files.length === allPaths.length,
    sourceDigest: sourceInfo.digest,
    [DIST_MARK]: true,
  };
}

function extensionIds(manifest) {
  const base = `pkg.${manifest.id}`;
  return { code: `${base}.code`, ui: `${base}.ui` };
}

function roleFor(file, ids) {
  if (file.class === 'code') return { role: 'code', extension: ids.code };
  if (file.class === 'ui') return { role: 'ui', extension: ids.ui };
  return { role: file.class, extension: undefined };
}

/**
 * 导出：显式文件集合 + 封面 PNG → 冻结 work + PNG 载体 + 独立归档（同一 payload/identity）。
 * 封面只作为载体保留条目 `_carrier/cover.png`，不进入包文件集合，不改变包 digest。
 */
export async function exportPackage(options = {}) {
  assertPlain(options, 'exportPackage options');
  assertPlain(options.work, 'options.work (作品元数据)');
  assertString(options.work.title, 'options.work.title');
  assertString(options.work.author, 'options.work.author');
  if (options.cover === undefined || options.cover === null) fail(PKG_ERR.COVER_REQUIRED, 'exportPackage requires a cover PNG bytes (options.cover.bytes)');
  const coverBytes = options.cover.bytes ?? options.cover;
  if (!(coverBytes instanceof Uint8Array)) fail(PKG_ERR.COVER_INVALID, 'cover must be Buffer/Uint8Array PNG bytes');
  const distribution = await buildDistribution(options.packageDir ?? options.source, options);
  const manifest = distribution.manifest;
  if (!SEMVER.test(manifest.version)) {
    fail(PKG_ERR.VERSION_UNSUPPORTED, `package version ${manifest.version} is not carrier-compatible semver`);
  }
  if (!SEMVER.test(manifest.template.version)) {
    fail(PKG_ERR.VERSION_UNSUPPORTED, `template version ${manifest.template.version} is not carrier-compatible semver`);
  }
  if (options.template) {
    if (options.template.id !== manifest.template.id || options.template.version !== manifest.template.version) {
      fail(PKG_ERR.TEMPLATE_MISMATCH, 'carrier template must equal the package manifest template', {
        declared: manifest.template, packageManifest: { id: manifest.template.id, version: manifest.template.version },
      });
    }
  }
  const ids = extensionIds(manifest);
  const hasCode = distribution.files.some((file) => file.class === 'code');
  const hasUi = distribution.files.some((file) => file.class === 'ui');
  const extensions = [];
  const trust = [];
  if (hasCode) {
    extensions.push({ id: ids.code, version: manifest.version, role: 'code', delivery: 'included' });
    trust.push({ extensionId: ids.code, kind: 'code', reason: '作品包携带可执行代码；执行需宿主 loader trust 注册，载体不自授权' });
  }
  if (hasUi) {
    extensions.push({ id: ids.ui, version: manifest.version, role: 'ui', delivery: 'included' });
    trust.push({ extensionId: ids.ui, kind: 'ui', reason: '作品含 UI/iframe 执行面；渲染/执行需宿主显式授权' });
  }
  const fileSpecs = distribution.files.map((file) => {
    const { role, extension } = roleFor(file, ids);
    const spec = {
      path: file.path,
      bytes: file.bytes,
      mediaType: codec.inferMediaType(file.path),
      role,
      source: { kind: options.provenance?.origin === 'converted' ? 'converted' : 'author-file' },
    };
    if (extension) spec.extension = extension;
    if (role === 'code') spec.executable = false;
    return spec;
  });
  let work;
  try {
    work = codec.createWork({
      work: {
        id: `pkg/${manifest.id}`,
        title: options.work.title,
        version: manifest.version,
        formatVersion: 1,
        author: options.work.author,
        ...(options.work.description !== undefined ? { description: options.work.description } : {}),
        ...(options.work.license !== undefined ? { license: options.work.license } : {}),
      },
      template: { id: manifest.template.id, version: manifest.template.version },
      extensions,
      requires: { trust, external: options.requiresExternal ?? [] },
      provenance: options.provenance ?? { origin: 'native' },
      files: fileSpecs,
      cover: { path: COVER_PATH, bytes: coverBytes, source: { kind: 'generated', ref: 'carrier-cover' } },
      budget: options.budget,
    });
  } catch (error) {
    throw asAdapterError(error, PKG_ERR.CARRIER_INVALID, 'codec rejected package as work');
  }
  const reserved = work.manifest.entries.filter((entry) => entry.path.startsWith(RESERVED_PREFIX));
  if (reserved.length !== 1 || reserved[0].path !== COVER_PATH) {
    fail(PKG_ERR.CARRIER_RESERVED_INVALID, 'carrier reserved namespace must contain exactly the cover entry', { reserved: reserved.map((entry) => entry.path) });
  }
  const png = codec.exportPng(work, { budget: options.budget });
  // Product archive naming only; preserve the frozen codec payload and identity.
  const archive = { ...codec.exportArchive(work, { budget: options.budget }), extension: '.rpw' };
  return {
    work,
    png,
    archive,
    identity: work.identity,
    sourceDigest: distribution.sourceDigest,
    distribution: {
      include: distribution.include,
      excluded: distribution.excluded,
      digestPreserved: distribution.digestPreserved,
      closure: distribution.closure,
      fileCount: distribution.files.length,
    },
    packageManifest: manifest,
    cover: { path: COVER_PATH, bytes: coverBytes, image: png.image },
  };
}

/** 载体 → 包文件 + 封面（严格校验保留命名空间/清单漂移/闭包），不写盘、不执行。 */
export function inspectCarrier(input, options = {}) {
  const result = codec.readCarrier(input, options);
  if (!result.ok) return result;
  if (!result.work) return result;
  const work = result.work;
  const reservedFiles = work.files.filter((file) => file.path.startsWith(RESERVED_PREFIX));
  if (reservedFiles.length !== 1 || reservedFiles[0].path !== COVER_PATH) {
    fail(PKG_ERR.CARRIER_RESERVED_INVALID, 'carrier reserved namespace must contain exactly the cover entry', {
      reserved: reservedFiles.map((file) => file.path),
    });
  }
  const coverFile = reservedFiles[0];
  if (coverFile.role !== 'cover' || !work.manifest.cover || work.manifest.cover.path !== COVER_PATH) {
    fail(PKG_ERR.CARRIER_RESERVED_INVALID, 'reserved cover entry is not declared as manifest.cover');
  }
  let coverImage;
  try { coverImage = codec.validatePngImage(coverFile.bytes); } catch (error) {
    fail(PKG_ERR.COVER_INVALID, `carrier cover is not a valid PNG image: ${error.message}`, { cause: error.code ?? null });
  }
  const packageFiles = work.files
    .filter((file) => !file.path.startsWith(RESERVED_PREFIX))
    .map((file) => ({ path: file.path, bytes: file.bytes }))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const manifestFile = packageFiles.find((file) => file.path === 'package.json');
  if (!manifestFile) fail(PKG_ERR.MANIFEST_INVALID, 'carrier does not contain package.json for the directory package');
  let packageManifest;
  try {
    packageManifest = assertManifest(JSON.parse(manifestFile.bytes.toString('utf8')));
  } catch (error) {
    throw asAdapterError(error, PKG_ERR.MANIFEST_INVALID, 'carried package.json rejected by existing loader contract');
  }
  const expectedWorkId = `pkg/${packageManifest.id}`;
  if (work.manifest.work.id !== expectedWorkId) {
    fail(PKG_ERR.MANIFEST_DRIFT, `carrier work.id ${work.manifest.work.id} != package id ${expectedWorkId}`, {
      workId: work.manifest.work.id, packageId: packageManifest.id,
    });
  }
  if (work.manifest.work.version !== packageManifest.version) {
    fail(PKG_ERR.MANIFEST_DRIFT, `carrier work.version ${work.manifest.work.version} != package version ${packageManifest.version}`);
  }
  if (work.manifest.template.id !== packageManifest.template.id || work.manifest.template.version !== packageManifest.template.version) {
    fail(PKG_ERR.TEMPLATE_MISMATCH, 'carrier template differs from carried package.json template', {
      carrier: work.manifest.template, packageManifest: packageManifest.template,
    });
  }
  const declared = declaredCodeFiles(packageManifest).map((item) => normalizeCodePath(item.file));
  const closure = new Set(['package.json', ...declared]);
  for (const agent of packageManifest.agents) {
    for (const file of [agent.definition, ...(agent.skills ?? []), ...(agent.resources ?? [])]) closure.add(normalizeCodePath(file));
  }
  for (const file of Object.values(packageManifest.card ?? {})) closure.add(normalizeCodePath(file));
  const packagePathSet = new Set(packageFiles.map((file) => file.path));
  const missing = [...closure].filter((rel) => !packagePathSet.has(rel));
  if (missing.length > 0) fail(PKG_ERR.MISSING_REQUIRED, `carried package closure is incomplete: ${missing.join(', ')}`, { missing });
  const packageDigest = digestOfFiles(packageFiles);
  return {
    ...result,
    packageFiles,
    packageManifest,
    packageDigest,
    cover: { path: COVER_PATH, bytes: coverFile.bytes, image: coverImage },
    reserved: [COVER_PATH],
  };
}

function ensureResult(carrierResult) {
  if (!carrierResult || carrierResult.ok !== true || !carrierResult.work) {
    const error = carrierResult && carrierResult.error ? carrierResult.error : { code: PKG_ERR.CARRIER_INVALID, message: 'not a valid carrier result' };
    fail(PKG_ERR.CARRIER_INVALID, `carrier rejected: ${error.code} ${error.message}`, { carrierError: error });
  }
  return carrierResult;
}

/**
 * 载体恢复为包目录：显式目标、已存在非空目录拒绝、只写包文件（不含 _carrier/）；
 * 写盘用 codec.materializeFiles（链接安全/wx/失败清理）；恢复后真实 loader.snapshotPackage 复核 digest + 逐文件字节。
 */
export async function restorePackage(input, options = {}) {
  assertPlain(options, 'restorePackage options');
  assertString(options.targetDir, 'options.targetDir');
  const carrier = input && input.ok === true && input.work && Array.isArray(input.packageFiles)
    ? ensureResult(input)
    : ensureResult(inspectCarrier(input, options));
  // F3：预期作品身份必须在写盘/import 之前核，不用事后拒绝冒充零执行。
  const expectedIdentity = options.expectedDigest ?? options.sourceDigest ?? null;
  if (expectedIdentity !== null && expectedIdentity !== carrier.packageDigest) {
    fail(PKG_ERR.DIGEST_MISMATCH, 'carrier package digest differs from expected identity (rejected before restore write)', {
      expected: expectedIdentity, actual: carrier.packageDigest, stage: 'pre-write',
    });
  }
  if (options.preflight !== undefined && options.preflight !== null) {
    const gate = preflightCodeIdentity(carrier, options.preflight);
    if (!gate.ok) {
      fail(PKG_ERR.TRUST_INCOMPLETE,
        gate.reason === 'trust-not-provided'
          ? 'code identity preflight requires explicit loaderTrust'
          : 'carrier code files are not all covered by exact host trust; refusing before restore write',
        {
          ...gate,
          missing: gate.trust?.missing ?? [],
          mismatched: gate.trust?.mismatched ?? [],
          failedExtensions: gate.trust?.failedExtensions ?? [],
        });
    }
  }
  const targetDir = path.resolve(options.targetDir);
  if (fs.existsSync(targetDir)) {
    const stat = fs.statSync(targetDir);
    if (!stat.isDirectory()) fail(PKG_ERR.TARGET_EXISTS, `restore target exists and is not a directory: ${targetDir}`, { targetDir });
    if (fs.readdirSync(targetDir).length > 0) {
      fail(PKG_ERR.TARGET_EXISTS, `restore target directory is not empty: ${targetDir}`, { targetDir });
    }
  }
  try {
    codec.materializeFiles(carrier.packageFiles, targetDir, { io: options.io });
  } catch (error) {
    throw asAdapterError(error, PKG_ERR.RESTORE_FAILED, `failed to restore package into ${targetDir}`);
  }
  for (const file of carrier.packageFiles) {
    const abs = path.join(targetDir, ...file.path.split('/'));
    let bytes;
    try { bytes = fs.readFileSync(abs); } catch (error) {
      fail(PKG_ERR.BYTE_MISMATCH, `restored file missing: ${file.path}`, { path: file.path, cause: error.code ?? null });
    }
    if (!bytes.equals(file.bytes)) fail(PKG_ERR.BYTE_MISMATCH, `restored bytes differ from carrier: ${file.path}`, { path: file.path });
  }
  let snapshot;
  try { snapshot = await snapshotPackage(targetDir); } catch (error) {
    throw asAdapterError(error, PKG_ERR.SNAPSHOT, `restored package snapshot failed: ${targetDir}`);
  }
  const digestEqual = snapshot.digest === carrier.packageDigest;
  if (!digestEqual) {
    fail(PKG_ERR.DIGEST_MISMATCH, 'restored package digest differs from carrier package digest', {
      restored: snapshot.digest, carrier: carrier.packageDigest, targetDir,
    });
  }
  if (options.sourceDigest !== undefined && options.sourceDigest !== snapshot.digest) {
    fail(PKG_ERR.DIGEST_MISMATCH, 'restored package digest differs from original source package digest', {
      restored: snapshot.digest, source: options.sourceDigest,
    });
  }
  return {
    targetDir,
    digest: snapshot.digest,
    expectedDigest: carrier.packageDigest,
    sourceDigest: options.sourceDigest ?? null,
    digestEqual: true,
    byteEqual: true,
    files: carrier.packageFiles.map((file) => file.path),
    manifest: carrier.packageManifest,
    cover: carrier.cover,
    work: carrier.work,
    identity: carrier.work.identity,
    carrierKind: carrier.kind,
  };
}

/**
 * 可选 loader 身份前置门（本域 stage 候选，不写 canonical）：
 * 与 deriveTrustGrants 同一身份语义——核对**扩展实际携带的每个代码文件**是否都有宿主准确 trust：
 *  - 缺一/错一 → 不 ok（`trust.missing/mismatched`）；全部准确命中 → ok；
 *  - loader 声明清单只是执行门（loader 只 import declaredCodeFiles），不是“额外代码永不可携”的前提；
 *  - 不执行代码、不写盘、不读宿主真实信任库（loaderTrust 显式注入）。
 */
export function preflightCodeIdentity(input, options = {}) {
  assertPlain(options, 'preflightCodeIdentity options');
  const carrier = input && input.ok === true && input.work && Array.isArray(input.packageFiles)
    ? ensureResult(input)
    : ensureResult(inspectCarrier(input, options));
  const packageManifest = carrier.packageManifest;
  const declaredSet = new Set(declaredCodeFiles(packageManifest).map((item) => normalizeCodePath(item.file)));
  const carriedCode = carrier.work.manifest.entries.filter((entry) => entry.role === 'code').map((entry) => entry.path);
  const unreviewedCode = carriedCode.filter((rel) => !declaredSet.has(rel));
  if (options.loaderTrust === undefined || options.loaderTrust === null) {
    return {
      ok: false, reason: 'trust-not-provided', packageId: packageManifest.id, packageDigest: carrier.packageDigest,
      declaredCode: [...declaredSet].sort(), carriedCode, unreviewedCode, trust: null,
      identityPolicy: 'every-carried-code-file-must-have-exact-host-trust',
    };
  }
  const trust = deriveTrustGrants(carrier, { loaderTrust: options.loaderTrust });
  return {
    ok: trust.ok,
    reason: trust.ok ? 'trusted' : 'trust-incomplete',
    packageId: packageManifest.id,
    packageDigest: carrier.packageDigest,
    declaredCode: [...declaredSet].sort(),
    carriedCode,
    unreviewedCode,
    trust,
    identityPolicy: 'every-carried-code-file-must-have-exact-host-trust',
  };
}

/**
 * loader trust 注册表 → codec 精确 grants：
 * 对每个 code 扩展的**实际文件闭包**逐文件核宿主 trust（key `<pkgId>:<rel>`，值 == 文件 sha256）；
 * 全部命中才为该扩展派生 grant（版本+能力+扩展内容身份）；缺一/错一 → 不派生覆盖它的 grant；
 * 携带但未被 loader 声明的额外代码同样按实际文件核 trust（声明身份≠审阅身份），loader 执行门另行保持。
 */
export function deriveTrustGrants(restoredOrWork, options = {}) {
  assertPlain(options, 'deriveTrustGrants options');
  const work = restoredOrWork && restoredOrWork.work ? restoredOrWork.work : restoredOrWork;
  if (!work || !work.manifest) fail(PKG_ERR.INPUT, 'deriveTrustGrants requires a work or restore result');
  const packageFiles = (restoredOrWork && restoredOrWork.packageFiles)
    ?? work.files.filter((file) => !file.path.startsWith(RESERVED_PREFIX)).map((file) => ({ path: file.path, bytes: file.bytes }));
  const manifestFile = packageFiles.find((file) => file.path === 'package.json');
  if (!manifestFile) fail(PKG_ERR.MANIFEST_INVALID, 'cannot derive trust without package.json');
  const packageManifest = assertManifest(JSON.parse(manifestFile.bytes.toString('utf8')));
  let registry = options.loaderTrust;
  if (registry === undefined || registry === null) fail(PKG_ERR.INPUT, 'deriveTrustGrants requires explicit options.loaderTrust (host-side registry)');
  if (registry && typeof registry === 'object' && registry.code && typeof registry.code === 'object') registry = registry.code;
  if (typeof registry !== 'object' || Array.isArray(registry)) fail(PKG_ERR.INPUT, 'loaderTrust must be a plain object registry');
  const byPath = new Map(packageFiles.map((file) => [file.path, file]));
  const declared = [...new Set(declaredCodeFiles(packageManifest).map((item) => normalizeCodePath(item.file)))];
  const declaredSet = new Set(declared);
  const missing = [];
  const mismatched = [];
  const failedExtensions = [];
  const fileStatus = [];
  const grants = [];
  const codeExtensions = work.manifest.extensions.filter((extension) => extension.role === 'code');
  for (const extension of codeExtensions) {
    const extensionMissing = [];
    const extensionMismatched = [];
    const extensionVerified = [];
    for (const rel of extension.files ?? []) {
      const key = `${packageManifest.id}:${rel}`;
      const file = byPath.get(rel);
      if (!file) {
        const row = { key, file: rel, extensionId: extension.id, reason: 'file-missing' };
        extensionMissing.push(row); missing.push(row); continue;
      }
      const expected = registry[key];
      if (typeof expected !== 'string') {
        const row = { key, file: rel, extensionId: extension.id, reason: 'untrusted' };
        extensionMissing.push(row); missing.push(row); continue;
      }
      if (!/^sha256:[0-9a-f]{64}$/.test(expected)) fail(PKG_ERR.INPUT, `loaderTrust entry ${key} must be sha256:<64 hex>`);
      const actual = sha256(file.bytes);
      if (expected !== actual) {
        const row = { key, file: rel, extensionId: extension.id, expected, actual };
        extensionMismatched.push(row); mismatched.push(row); continue;
      }
      const verified = { key, file: rel, extensionId: extension.id, hash: actual };
      extensionVerified.push(verified); fileStatus.push(verified);
    }
    if (extensionMissing.length > 0 || extensionMismatched.length > 0) {
      failedExtensions.push({ extensionId: extension.id, files: [...(extension.files ?? [])], missing: extensionMissing, mismatched: extensionMismatched });
    } else {
      grants.push({
        extensionId: extension.id,
        version: extension.version,
        capabilities: ['code'],
        contentSha256: extension.contentSha256,
      });
    }
  }
  const unreviewedCode = [...new Set((work.manifest.entries ?? []).filter((entry) => entry.role === 'code').map((entry) => entry.path))]
    .filter((rel) => !declaredSet.has(rel));
  const needsHostGrant = work.manifest.extensions
    .filter((extension) => extension.role === 'ui')
    .map((extension) => ({ extensionId: extension.id, version: extension.version, role: extension.role, contentSha256: extension.contentSha256 }));
  return {
    ok: failedExtensions.length === 0,
    grants,
    missing,
    mismatched,
    failedExtensions,
    unreviewedCode,
    declaredExecutionOnly: declared,
    needsHostGrant,
    verifiedFiles: fileStatus,
    loaderTrustChecked: new Set(fileStatus.map((row) => row.file)).size,
    packageId: packageManifest.id,
    identityPolicy: 'every-carried-code-file-must-have-exact-host-trust',
  };
}

/** 准备态：调用者显式注入 host（templates/extensions/external/grants）；可选 loaderTrust 派生 code grants。 */
export function prepareRestored(restored, options = {}) {
  assertPlain(options, 'prepareRestored options');
  const work = restored && restored.work ? restored.work : restored;
  if (!work || !work.manifest) fail(PKG_ERR.INPUT, 'prepareRestored requires a work or restore result');
  let grants = [];
  let trustDerivation = null;
  if (options.loaderTrust !== undefined) {
    trustDerivation = deriveTrustGrants(restored, { loaderTrust: options.loaderTrust });
    grants = trustDerivation.grants;
  }
  if (Array.isArray(options.grants)) grants = [...grants, ...options.grants];
  const host = options.host ?? {};
  const hostContext = {
    templates: host.templates ?? [],
    extensions: host.extensions ?? [],
    external: host.external ?? { available: [] },
    trust: { grants: [...grants, ...(host.trust?.grants ?? [])] },
  };
  if (host.trust?.resolver) hostContext.trust.resolver = host.trust.resolver;
  const preparation = codec.prepareImport(work, hostContext, { budget: options.budget });
  return { preparation, hostContext, grants, trustDerivation };
}

/**
 * 真实 loader 门（本域 stage 最小 loader 候选 `loadPackageStaged`）：trust 显式注入；
 * expectedDigest 在候选**本次 loadPackage 自己捕获的同一 snapshot**上、任何 import/validate 之前核。
 * 不代替 loader 判定、不自动执行 entry；返回 loaded 句柄，调用方负责 close。
 */
export async function loadRestored(restored, options = {}) {
  assertPlain(options, 'loadRestored options');
  assertString(restored.targetDir, 'restored.targetDir');
  if (options.trust === undefined || options.trust === null) fail(PKG_ERR.INPUT, 'loadRestored requires explicit host-side options.trust registry');
  // 默认用恢复时捕获的 expectedDigest（调用者可用 options.expectedDigest 覆盖）；身份门在 loader 候选内部同 snapshot 上执行。
  const expectedIdentity = options.expectedDigest ?? restored.expectedDigest ?? restored.digest ?? null;
  if (expectedIdentity !== null && !/^sha256:[0-9a-f]{64}$/.test(expectedIdentity)) {
    fail(PKG_ERR.INPUT, 'expectedDigest must be "sha256:<64 hex>"');
  }
  let loaded;
  try {
    loaded = await loadPackageStaged(restored.targetDir, {
      trust: options.trust,
      ...(options.loaderOptions ?? {}),
      ...(expectedIdentity === null ? {} : { expectedDigest: expectedIdentity }),
    });
  } catch (error) {
    if (error && error.code === 'package_identity_mismatch') {
      const identityDetail = error.details ?? error.detail ?? {};
      fail(PKG_ERR.DIGEST_MISMATCH,
        'captured loader snapshot differs from expected identity (rejected before any code import)', {
        expected: identityDetail.expected ?? expectedIdentity,
        actual: identityDetail.actual ?? null,
        stage: 'pre-import-snapshot',
      });
    }
    throw asAdapterError(error, PKG_ERR.LOADER_REJECTED, 'existing loader rejected restored package');
  }
  if (expectedIdentity !== null && loaded.digest !== expectedIdentity) {
    fail(PKG_ERR.DIGEST_MISMATCH, 'loader digest differs from expected identity', {
      loader: loaded.digest, expected: expectedIdentity, stage: 'post-import',
    });
  }
  return { loaded, digest: loaded.digest, entry: loaded.entry, manifest: loaded.manifest, verifiedCode: loaded.verifiedCode, snapshotIdentity: loaded.snapshotIdentity };
}

export { loadTrustRegistry, COVER_PATH, RESERVED_PREFIX };
