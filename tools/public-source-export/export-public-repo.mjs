#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, mkdtempDisposableSync, readFileSync, readdirSync, realpathSync,
  renameSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { exclusion } from './policy.mjs';
import { auditGate, checkShelf, coldGate, legalGate, scanFile, sha256 } from './gates.mjs';

const script = fileURLToPath(import.meta.url);
const repo = realpathSync(resolve(dirname(script), '../..'));
function ensure(ok, code) {
  if (!ok) throw Object.assign(new Error(code), { code });
}
function git(...args) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)));
  Object.assign(env, { GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0' });
  return execFileSync('git', ['--no-optional-locks', '--no-replace-objects', ...args], {
    cwd: repo, env, windowsHide: true, maxBuffer: 96 * 1024 ** 2, stdio: ['ignore', 'pipe', 'pipe'],
  });
}
function outside(dir) {
  const rel = relative(repo, dir);
  return isAbsolute(rel) || rel === '..' || rel.startsWith('..' + sep);
}
function prepare(out) {
  ensure(typeof out === 'string' && out.trim(), 'OUTPUT_REQUIRED');
  const target = resolve(out);
  ensure(outside(target), 'OUTPUT_INSIDE_REPO');
  const parent = realpathSync(dirname(target));
  const dir = join(parent, basename(target));
  ensure(outside(dir) && dir !== parent, 'OUTPUT_INSIDE_REPO');
  const stat = lstatSync(dir, { throwIfNoEntry: false });
  if (stat) {
    ensure(stat.isDirectory() && !stat.isSymbolicLink() && outside(realpathSync(dir)), 'UNSAFE_OUTPUT');
    ensure(!readdirSync(dir).length, 'OUTPUT_NOT_EMPTY');
  } else mkdirSync(dir, { mode: 0o700 });
  return dir;
}
function inventory(ref) {
  ensure(git('rev-parse', '--show-prefix').toString().trim() === '', 'NOT_REPO_ROOT');
  ensure(typeof ref === 'string' && /^[\w][\w./@~^-]*$/.test(ref), 'INVALID_COMMIT');
  const commit = git('rev-parse', '--verify', '--end-of-options', ref + '^{commit}').toString().trim();
  ensure(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(commit), 'INVALID_COMMIT');
  const records = new TextDecoder('utf-8', { fatal: true }).decode(git('ls-tree', '-rlz', commit));
  const objects = new Map(), excluded = {}, names = new Set();
  let total = 0;
  for (const row of records.split('\0')) {
    if (!row) continue;
    total++;
    const tab = row.indexOf('\t'), path = row.slice(tab + 1);
    const [mode, type, oid, length] = row.slice(0, tab).split(/\s+/);
    const reason = exclusion(path);
    if (reason) { excluded[reason] = (excluded[reason] ?? 0) + 1; continue; }
    ensure(type === 'blob' && ['100644', '100755'].includes(mode), 'NON_REGULAR_ENTRY');
    ensure(path.split('/').every(p => p && p !== '.' && p !== '..' && !/[\\:\x00-\x1f<>"|?*]|[. ]$|^\.git$|^(?:aux|con|nul|prn|lpt\d|com\d)(?:\.|$)/i.test(p)), 'UNSAFE_ENTRY');
    const folded = path.normalize('NFC').toLowerCase();
    ensure(!names.has(folded), 'PATH_COLLISION'); names.add(folded);
    const bytes = Number(length);
    ensure(Number.isSafeInteger(bytes) && bytes >= 0 && bytes <= 64 * 1024 ** 2, 'FILE_SIZE');
    if (!objects.has(oid)) objects.set(oid, { oid, bytes, copies: [] });
    objects.get(oid).copies.push({ path, mode });
  }
  return { commit, objects, total, excluded };
}

// git show emits concatenated raw blob contents. Split by frozen ls-tree sizes, verify the
// Git object identity before writing any file, and never invoke filters or checkout.
function extract(source, objects) {
  const pending = [...objects.values()], files = [], findings = [];
  for (let i = 0; i < pending.length;) {
    const batch = [];
    let size = 0;
    while (i < pending.length && batch.length < 192 && (!batch.length || size + pending[i].bytes <= 16 * 1024 ** 2)) {
      size += pending[i].bytes; batch.push(pending[i++]);
    }
    const raw = git('show', '--no-ext-diff', '--no-textconv', ...batch.map(o => o.oid), '--');
    ensure(raw.length === size, 'BLOB_SIZE');
    let offset = 0;
    for (const { oid, bytes, copies } of batch) {
      const data = raw.subarray(offset, offset + bytes); offset += bytes;
      const hash = createHash(oid.length === 40 ? 'sha1' : 'sha256').update('blob ' + bytes + '\0').update(data).digest('hex');
      ensure(hash === oid, 'BLOB_MISMATCH');
      const digest = sha256(data);
      for (const { path, mode } of copies) {
        const file = join(source, path);
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, data, { flag: 'wx', mode: mode === '100755' ? 0o755 : 0o644 });
        files.push({ path, mode, bytes, sha256: digest });
        for (const finding of scanFile(path, data)) findings.push(finding);
      }
    }
  }
  files.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  return { files, findings };
}

export function verifyTree(root, files) {
  if (!lstatSync(root).isDirectory()) return [{ code: 'UNSAFE_TREE_ROOT', path: '.' }];
  const remaining = new Map(files.map(row => [row.path, row]));
  const dirs = new Set(), findings = [];
  for (const { path } of files) for (let i = path.indexOf('/'); i >= 0; i = path.indexOf('/', i + 1)) dirs.add(path.slice(0, i));
  function walk(prefix) {
    for (const name of readdirSync(join(root, prefix))) {
      const path = prefix ? prefix + '/' + name : name;
      const file = join(root, path), stat = lstatSync(file);
      if (stat.isDirectory() && dirs.has(path)) { walk(path); continue; }
      const row = remaining.get(path);
      if (!row) findings.push({ code: 'EXTRA_ENTRY', path });
      else if (!stat.isFile() || stat.nlink !== 1 || stat.size !== row.bytes || sha256(readFileSync(file)) !== row.sha256)
        findings.push({ code: 'MODIFIED_ENTRY', path });
      remaining.delete(path);
    }
  }
  walk('');
  for (const path of remaining.keys()) findings.push({ code: 'MISSING_ENTRY', path });
  return findings;
}

export function exportPublicRepo({ out, commit = 'HEAD', verifyCold = false }) {
  const dir = prepare(out);
  const input = inventory(commit);
  using scratch = mkdtempDisposableSync(join(dir, '.candidate-'));
  const source = join(scratch.path, 'source');
  mkdirSync(source);
  const { files, findings } = extract(source, input.objects);
  findings.push(...checkShelf(source, files));
  const legal = legalGate(source), audit = auditGate(source, scratch.path);
  if (audit.files !== files.length) {
    audit.status = 'BLOCK';
    audit.coverageError = 'AUDIT_FILE_COUNT_MISMATCH';
  }
  const cold = verifyCold ? coldGate(source, scratch.path) : { status: 'SKIP' };
  const differences = verifyTree(source, files);
  for (const item of differences) findings.push({ ...item, severity: 'block' });
  const blockers = findings.filter(item => item.severity === 'block').length;
  const clean = { status: blockers ? 'BLOCK' : findings.length ? 'REVIEW' : 'PASS', blockers,
    review: findings.length - blockers, treeDifferences: differences.length, findings };
  const gates = { legal, audit, clean, cold };
  const blocked = Object.values(gates).some(gate => gate.status === 'BLOCK');
  const manifest = { format: 'rph-public-source/v1', commit: input.commit, node: process.version,
    status: blocked ? 'BLOCK' : clean.review ? 'REVIEW' : !verifyCold ? 'STATIC_ONLY' : 'PASS',
    trackedFiles: input.total, excluded: input.excluded, totalFiles: files.length, gates, files };
  const entries = readdirSync(dir);
  ensure(entries.length === 1 && entries[0] === basename(scratch.path), 'OUTPUT_CHANGED');
  writeFileSync(join(dir, 'public-export-manifest.json'), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' });
  if (!blocked && !clean.review) renameSync(source, join(dir, 'source'));
  return manifest;
}
if (process.argv[1] && resolve(process.argv[1]) === script) {
  try {
    const { values } = parseArgs({ options: { out: { type: 'string' }, commit: { type: 'string' }, 'verify-cold': { type: 'boolean' } } });
    const { status, commit, totalFiles, gates } = exportPublicRepo({ ...values, verifyCold: values['verify-cold'] });
    console.log(JSON.stringify({ status, commit, totalFiles, gates: Object.fromEntries(Object.entries(gates).map(([k, v]) => [k, v.status])) }));
    if (gates.legal.status === 'BLOCK') console.error(JSON.stringify({ legal: gates.legal.findings }));
    if (status === 'BLOCK' || status === 'REVIEW') process.exitCode = 1;
  } catch (error) {
    console.error(JSON.stringify({ error: typeof error.code === 'string' ? error.code : 'EXPORT_FAILED' })); process.exitCode = 2;
  }
}
