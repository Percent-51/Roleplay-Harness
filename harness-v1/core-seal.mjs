/**
 * harness-v1 / core-seal.mjs
 *
 * A/B 共用的核心清单与摘要实现（`wrc-core-digest@1` / `wrc-core-seal@1`）。
 * 规范见 `docs/core-digest-contract.md`。
 *
 * 只做两件事：
 *   - `captureCore(repoRoot)`：枚举 `harness-v1/` 下普通 `.mjs/.json` 原字节，产出 canonical 清单与摘要；
 *   - `validateCoreSeal(seal, current)`：先校验 seal 自身形状/排序/自洽，再与当前捕获结果逐项比对。
 *
 * 明确不做：自动剥前缀、容忍裸 hex、自动排序后再比、忽略某些文件、签名、写包、提交。
 * 只读文件系统；不生成第二个核心副本。
 */

import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import path from 'node:path';

import { ContractError } from './contracts.mjs';

export const CORE_DIGEST_ALGORITHM = 'wrc-core-digest@1';
export const CORE_SEAL_CONTRACT = 'wrc-core-seal@1';

const INNER_HASH = /^sha256:[0-9a-f]{64}$/;
const CORE_DIR = 'harness-v1';
const CORE_FILE = /\.(mjs|json)$/;

function invalid(message, details = undefined) {
  return new ContractError('CORE_SEAL_INVALID', message, details);
}

function mismatch(message, details = undefined) {
  return new ContractError('CORE_SEAL_MISMATCH', message, details);
}

function sha256Prefixed(bytes) {
  return `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
}

/** 清单 → 摘要：无缩进 JSON 的 UTF-8 字节再算 SHA-256。 */
function digestOf(files) {
  return sha256Prefixed(Buffer.from(JSON.stringify(files), 'utf8'));
}

/**
 * 递归枚举核心文件（仓库相对、正斜杠、已排序）。
 * 链接（文件或目录）既不是 isFile 也不是 isDirectory，天然不跟随。
 * @param {string} repoRoot
 * @returns {string[]}
 */
function listCoreFiles(repoRoot) {
  const coreDir = path.join(repoRoot, CORE_DIR);
  if (!existsSync(coreDir)) {
    throw invalid(`missing core directory: ${coreDir}`, { coreDir });
  }
  /** @type {string[]} */
  const files = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const abs = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(abs);
        continue;
      }
      if (!entry.isFile()) continue; // 符号链接/设备等一律跳过
      if (!CORE_FILE.test(entry.name)) continue;
      files.push(path.relative(repoRoot, abs).replaceAll(path.sep, '/'));
    }
  };
  walk(coreDir);
  files.sort();
  return files;
}

/**
 * 捕获当前核心：`{ contract, algorithm, root, files, coreDigest }`。
 * @param {string} repoRoot
 */
export function captureCore(repoRoot) {
  if (typeof repoRoot !== 'string' || repoRoot.trim() === '') {
    throw invalid('captureCore requires a repository root');
  }
  const root = path.resolve(repoRoot);
  let files;
  try {
    files = listCoreFiles(root);
  } catch (error) {
    if (error instanceof ContractError) throw error;
    const wrapped = invalid(`cannot enumerate core files under ${root}: ${error?.message ?? error}`, { root });
    wrapped.cause = error;
    throw wrapped;
  }
  /** @type {[string, string][]} */
  const entries = files.map((rel) => [rel, sha256Prefixed(readFileSync(path.join(root, rel)))]);
  return {
    contract: CORE_SEAL_CONTRACT,
    algorithm: CORE_DIGEST_ALGORITHM,
    root,
    files: entries,
    coreDigest: digestOf(entries)
  };
}

function assertSealShape(seal) {
  if (seal === null || typeof seal !== 'object' || Array.isArray(seal)) {
    throw invalid('core seal must be a plain object');
  }
  const extra = Object.keys(seal).filter((key) => !['contract', 'coreDigest', 'files'].includes(key));
  if (extra.length > 0) throw invalid(`core seal contains unknown fields: ${extra.join(', ')}`, { extra });
  if (seal.contract !== CORE_SEAL_CONTRACT) {
    throw invalid(`core seal contract must be "${CORE_SEAL_CONTRACT}"`, { contract: seal.contract ?? null });
  }
  if (typeof seal.coreDigest !== 'string' || !INNER_HASH.test(seal.coreDigest)) {
    throw invalid('core seal coreDigest must be "sha256:<64 lowercase hex>"', { coreDigest: seal.coreDigest ?? null });
  }
  if (!Array.isArray(seal.files)) throw invalid('core seal files must be an array');

  const seen = new Set();
  const paths = [];
  for (const [index, entry] of seal.files.entries()) {
    if (!Array.isArray(entry) || entry.length !== 2) {
      throw invalid(`core seal files[${index}] must be a [path, hash] tuple`, { index });
    }
    const [rel, hash] = entry;
    if (typeof rel !== 'string' || rel === '') {
      throw invalid(`core seal files[${index}][0] must be a non-empty string`, { index });
    }
    if (rel.startsWith('/') || /^[A-Za-z]:/.test(rel) || rel.includes('\\') || rel.includes('\0') || rel.endsWith('/')) {
      throw invalid(`core seal path must be a repository-relative forward-slash path: ${rel}`, { index, path: rel });
    }
    if (rel.split('/').some((segment) => segment === '' || segment === '.' || segment === '..')) {
      throw invalid(`core seal path must not contain empty, "." or ".." segments: ${rel}`, { index, path: rel });
    }
    if (!rel.startsWith(`${CORE_DIR}/`)) {
      throw invalid(`core seal path must live under ${CORE_DIR}/: ${rel}`, { index, path: rel });
    }
    if (typeof hash !== 'string' || !INNER_HASH.test(hash)) {
      // 内层必须带前缀、必须小写；裸 hex 与大写 hex 都在这里被拒。
      throw invalid(`core seal files[${index}][1] must be "sha256:<64 lowercase hex>" (prefix required)`, { index, hash: hash ?? null });
    }
    if (seen.has(rel)) throw invalid(`core seal contains duplicate path: ${rel}`, { index, path: rel });
    seen.add(rel);
    paths.push(rel);
  }

  const sorted = [...paths].sort();
  for (const [index, rel] of paths.entries()) {
    if (rel !== sorted[index]) {
      throw invalid('core seal files are not sorted by code-unit order', { index, path: rel, expected: sorted[index] });
    }
  }

  const recomputed = digestOf(seal.files);
  if (recomputed !== seal.coreDigest) {
    throw invalid('core seal files do not recompute to the declared coreDigest', {
      declared: seal.coreDigest,
      recomputed
    });
  }
  return seal.files;
}

/**
 * 校验 seal 并返回 canonical 数据。
 * @param {Object} seal
 * @param {{files: [string, string][], coreDigest: string}} current captureCore() 的结果
 */
export function validateCoreSeal(seal, current) {
  const files = assertSealShape(seal);
  if (current === null || typeof current !== 'object' || !Array.isArray(current.files) ||
      typeof current.coreDigest !== 'string') {
    throw invalid('current must be the result of captureCore(repoRoot)');
  }
  if (seal.coreDigest !== current.coreDigest) {
    throw mismatch('core seal does not describe the current core', {
      declared: seal.coreDigest,
      current: current.coreDigest
    });
  }
  if (files.length !== current.files.length) {
    throw mismatch('core seal file count differs from the current core', {
      declared: files.length,
      current: current.files.length
    });
  }
  for (const [index, entry] of files.entries()) {
    const [rel, hash] = entry;
    const [currentRel, currentHash] = current.files[index];
    if (rel !== currentRel) {
      throw mismatch(`core seal path differs at index ${index}`, { index, declared: rel, current: currentRel });
    }
    if (hash !== currentHash) {
      throw mismatch(`core seal hash differs for ${rel}`, { index, path: rel, declared: hash, current: currentHash });
    }
  }
  return {
    contract: CORE_SEAL_CONTRACT,
    algorithm: CORE_DIGEST_ALGORITHM,
    files: files.map(([rel, hash]) => [rel, hash]),
    coreDigest: seal.coreDigest
  };
}
