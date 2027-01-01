// SPDX-License-Identifier: AGPL-3.0
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { readFileSync, mkdtempDisposableSync } from 'node:fs';
import { join, dirname, posix } from 'node:path';
import { parse } from '../../packages/compatibility/st-compat/vendor/acorn.mjs';
import { agplTexts, legalPaths, suites, needsFsync } from './policy.mjs';

export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
// GNU AGPL v3 verbatim text, whitespace folded. Cross-checked against the ST, AT and DSH notices.
const agpl = '2cd0fb7883a3b3553dedbb0bad171646d46f51e2642951aae7c59cb5cec86c46';
export function legalGate(root) {
  const findings = [];
  for (const path of legalPaths) {
    let text;
    try { text = readFileSync(join(root, path), 'utf8').trim(); }
    catch (cause) {
      if (cause.code !== 'ENOENT') throw cause;
      findings.push({ code: 'MISSING_LEGAL_FILE', path }); continue;
    }
    if (agplTexts.has(path) && sha256(text.replace(/\s+/g, ' ')) !== agpl) findings.push({ code: 'INCOMPLETE_AGPL', path });
    else if (!text || /^(?:TODO|TBD|待补充)$/i.test(text)) findings.push({ code: 'EMPTY_LEGAL_FILE', path });
  }
  return { status: findings.length ? 'BLOCK' : 'PASS', required: legalPaths.length, findings };
}

// Same two reviewed WebP data URLs as tools/audit-public-release.mjs. Do not exempt the file or adjacent text.
const approvedImages = new Set([
  'a8961461cf0a657a68dbc6470d4c4bb9bc9f68b0ce9569d7e000c8c9363357c6',
  'd429b6f23d09f26d40020b5f7c67d235c504a742ef505045bce34f5c0d21b115',
]);
// File-level pins are scoped to one rule. New bytes, copies, token patterns and private paths still block.
const notices = new Map([
  ['packages/runtime-adapters/rph/THIRD-PARTY-NOTICES.md', 'a1782a741db5ec6d0540efa1086b398a3c446e762c14bc52c7be360e4d28c52d'],
]);
const reviewedMetadata = new Map([
  // Emoji dictionary, package mapping, guest command-line argument prefix.
  ['packages/compatibility/st-compat/vendor/showdown.mjs', '094d51771fa839d6be6274cebbfd1e39749b4c249ec2ae556dd0f37e38ab79a5'],
  ['packages/desktop-product/native-provider-supply.mjs', '6a8953a5ad58914b32a39286e176aedf10f5be5b6bfc6cbdfb987c1fd09e402c'],
  ['packages/desktop-release/author-panel-runtime/guest-preload.cjs', '533f8812ad9e7c727344b5d0610d867bd51c6a688f8e7d324b6f94f2c506fcaa'],
  // Offline negative fixtures: cookies.
  ['packages/runtime-adapters/native-editing/st-child-bootstrap/wrapper-supply/supply-unified-wrapper.test.mjs', 'a5bc5ced27b45ede3c02e683bc22e788eebfad28bb08c37db62e83c836c1523c'],
  // Source map: transport probe (no network), four visibility enums and an i18n key.
  ['packages/runtime-adapters/sillytavern/vendor/mvu-d03b7dc8/artifact/bundle.js', 'a794e75637dbf10e21e3e3e28215f08c1659a6192fac79142adfbad89b4400d9'],
  ['packages/runtime-adapters/sillytavern/vendor/mvu-d03b7dc8/src/function/update/pi/error_localization.ts', '11651b0702364b48a62b9b49e491d3b76ecc5192451bd520c3a82c757e4a82f0'],
  ['packages/runtime-adapters/sillytavern/vendor/mvu-d03b7dc8/src/function/update/pi/provider_registry.ts', '747aea52c53d57158cb6d70dd2cd750d5c876d3710d11626a3cf30e2016fca42'],
]);
const forbidden = new RegExp(['rp', '[-_ ]?hub|n', 'ai2'].join(''), 'i');
const drive = /(?:^|[^a-z0-9])[a-z]:[\\/]+(?:users|workplace|rph-storage|home|dev|projects|repos|workspace|documents and settings)(?:[\\/]+|$)/i;
const otherDrive = /(?:^|[\s"'`(=<>]|file:\/\/\/)[a-z]:[\\/]+[\w.\p{L}-]+/iu;
const home = /(?:^|[\s"'`(=<>])\/(?:Users|home)\/[^/\s]+\//;
const privateKey = /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----/;
const token = /\b(?:sk-(?:proj-|ant-)?[a-z0-9_-]{16,}|gh[pousr]_[a-z0-9]{24,}|github_pat_[a-z0-9_]{24,}|AKIA[A-Z0-9]{16}|AIza[\w-]{35})\b/i;
const secret = /(?:^|[^\w"']|["'](?=[\w-]+["']\s*[:=]))(?:[\w-]+[-_])?(?:api[-_]?key|password|passwd|passphrase|access[-_]?token|auth[-_]?token|client[-_]?secret|secret[-_]?key|secret|token)\b["']?\s*[:=]\s*(["'`])((?:(?!\1)[^\r\n]){4,}?)\1/gi;
const plain = /^\s*(?:export\s+)?(?:[\w-]+[-_])?(?:api[-_]?key|password|passwd|passphrase|access[-_]?token|client[-_]?secret|secret|token)\s*[:=]\s*([^\s,"'\x00]{4,})\s*(?:#.*)?$/i;
const dummy = /^(?:example-only|\*+|\$\{[^}]+\}|<[^>]+>|\[redacted\]|redacted|your[-_ ](?:api[-_ ]?key|token|password))$/i;
const binary = /\.(?:png|jpe?g|webp|avif|gif|ico|mp4|wav|mp3|ogg|woff2?|ttf|wasm)$/i;
const advisory = /^tests\/|\/(?:tests|__tests__)\/|\.(?:test|spec)\.(?:[cm]?[jt]sx?|py|ps1|sh|java|kt)$|\.(?:md|rst|adoc)$/i;
export function scanFile(path, bytes) {
  const findings = [];
  const add = (code, line, severity = 'block') => findings.push({ code, path, line, severity });
  if (forbidden.test(path)) add('CLEAN_ROOM_PATH', 1);
  const wide = bytes[0] === 255 && bytes[1] === 254 || bytes[0] === 254 && bytes[1] === 255;
  let text;
  if (binary.test(path) && !wide && bytes.subarray(0, 8192).includes(0)) {
    // Binary metadata can carry paths and key material. Random pixels are not prose.
    const data = bytes.toString('latin1');
    if (drive.test(data)) add('BINARY_PRIVATE_PATH', 1);
    if (privateKey.test(data) || token.test(data)) add('BINARY_SECRET', 1);
    return findings;
  }
  try { text = new TextDecoder(wide ? bytes[0] === 255 ? 'utf-16le' : 'utf-16be' : 'utf-8', { fatal: true }).decode(bytes); }
  catch { add('UNREADABLE_SOURCE', 1); return findings; }
  const review = advisory.test(path);
  const verifiedNotice = notices.has(path) && sha256(bytes) === notices.get(path);
  const verifiedMetadata = reviewedMetadata.has(path) && sha256(bytes) === reviewedMetadata.get(path);
  let n = 0;
  for (const line of text.split(/\r\n?|\n/)) {
    n++;
    if (line.includes('\0')) add('NUL_IN_SOURCE', n);
    if (drive.test(line) || otherDrive.test(line) || home.test(line)) {
      const primary = drive.test(line) || home.test(line);
      // A second, genuine path on the same line still blocks.
      const rest = line.replace(/[a-z]:[\\/]+(?:__rph_fixed_source__|Windows)(?=[\\/]|["'`])/gi, '');
      const example = !primary && !otherDrive.test(rest.split(/\s+\/\//, 1)[0]);
      add('LOCAL_PATH', n, review || example ? 'review' : 'block');
    }
    if (privateKey.test(line)) add('PRIVATE_KEY', n);
    if (token.test(line) || /\bBearer\s+[a-z0-9_.+/=-]{16,}/i.test(line)) add('TOKEN_LITERAL', n);
    const raw = plain.exec(line)?.[1];
    const variable = /\.(?:[cm]?[jt]sx?|java|kt|py|rs)$/i.test(path) && raw &&
      /^[a-z_$][\w$]*(?:\.[a-z_$][\w$]*)*(?:\(\))?;?$/i.test(raw);
    const value = variable ? undefined : raw;
    if (!verifiedMetadata && ((value && !dummy.test(value)) || line.matchAll(secret).some(m => !dummy.test(m[2])))) add('CREDENTIAL_LITERAL', n);
    if (!verifiedNotice && forbidden.test(line)) {
      const rest = /^packages\/client\/(?:v17-desktop-ui|v27-mobile-ui)\/brand-assets\.mjs$/.test(path)
        ? line.replace(/(["'])(data:image\/webp;base64,[A-Za-z0-9+/]+=*)\1/g,
          (match, quote, uri) => approvedImages.has(sha256(uri)) ? quote + quote : match) : line;
      if (forbidden.test(rest)) add('CLEAN_ROOM', n);
    }
  }
  return findings;
}

// The desktop shelf compiles every registered work, even if only a different one is opened.
// Keep missing references visible; never restore an unapproved card to make the shelf boot.
export function checkShelf(root, files) {
  const adapter = 'packages/cooperative-rp-runtime/work-package/desktop-host-adapter.mjs';
  const path = 'packages/cooperative-rp-runtime/work-package/builtin-package-registry.mjs';
  const names = new Set(files.map(row => row.path));
  if (!names.has(path)) return names.has(adapter)
    ? [{ code: 'MISSING_BUILTIN_REGISTRY', path: adapter, target: path, severity: 'block' }] : [];

  // Inspect the exported declarations, never import the candidate: its runtime
  // filter would already have hidden absent optional directories.
  const invalid = line => [{ code: 'INVALID_BUILTIN_REGISTRY', path, line, severity: 'block' }];
  const source = readFileSync(join(root, path), 'utf8');
  let tree;
  try { tree = parse(source, { ecmaVersion: 'latest', sourceType: 'module', locations: true }); }
  catch (error) { return invalid(error.loc?.line ?? 1); }
  const table = tree.body.filter(node => node.type === 'ExportNamedDeclaration')
    .flatMap(node => node.declaration?.declarations ?? [])
    .find(row => row.id.name === 'BUILTIN_LW_STANDARD_PACKAGES');
  const unfreeze = node => node?.type === 'CallExpression' && node.callee.object?.name === 'Object' &&
    node.callee.property?.name === 'freeze' && !node.callee.computed && node.arguments.length === 1 ? node.arguments[0] : undefined;
  const filtered = unfreeze(table?.init);
  const entries = filtered?.callee?.property?.name === 'filter' && filtered.callee.object?.elements;
  if (!entries?.length) return invalid(table?.loc.start.line ?? 1);
  const findings = [];
  for (const entry of entries) {
    const record = unfreeze(entry), line = entry?.loc.start.line ?? table.loc.start.line;
    if (record?.type !== 'ObjectExpression' || record.properties.some(p => p.type !== 'Property' || p.computed)) return invalid(line);
    const fields = new Map(record.properties.map(p => [p.key.name ?? p.key.value, p.value]));
    const location = fields.get('workJsonPath'), optional = fields.get('optional');
    if (fields.size !== record.properties.length || location?.callee?.name !== 'resolve' || location.arguments.length !== 2 ||
        location.arguments[0].name !== 'PACKAGES_DIR' || !/^[\w-]+\/work\.json$/.test(location.arguments[1].value) ||
        (optional && typeof optional.value !== 'boolean')) return invalid(line);
    const target = posix.join(posix.dirname(path), '../works/packages', location.arguments[1].value);
    const folder = posix.dirname(target) + '/';
    if (optional?.value && !files.some(row => row.path.startsWith(folder))) continue;
    if (!names.has(target)) findings.push({ code: 'MISSING_BUILTIN_WORK', path, line: location.loc.start.line, target, severity: 'block' });
  }
  return findings;
}

function run(root, temp, args, fsync = false) {
  const env = { HOME: temp, USERPROFILE: temp, TMPDIR: temp, TEMP: temp, TMP: temp, RPH_TEST_OUTPUT: temp,
    PATH: dirname(process.execPath), NO_COLOR: '1' };
  for (const key of ['SystemRoot', 'WINDIR', 'LANG']) if (process.env[key]) env[key] = process.env[key];
  const limits = fsync ? [] : ['--permission', '--allow-fs-read=' + root,
    '--allow-fs-read=' + temp, '--allow-fs-write=' + temp];
  return spawnSync(process.execPath, ['--no-global-search-paths', ...limits, ...args], { cwd: root, env, windowsHide: true,
    timeout: 120000, maxBuffer: 16 * 1024 ** 2, encoding: 'utf8' });
}
export function auditGate(root, parent) {
  using temp = mkdtempDisposableSync(join(parent, 'audit-'));
  const out = run(root, temp.path, ['tools/audit-public-release.mjs', '--dir', root]);
  let data;
  try { data = JSON.parse(out.stdout); } catch { /* Missing or invalid output is never a pass. */ }
  const ok = out.status === 0 && data?.ok === true && data.blockers === 0 && data.mode === 'dir' && data.findings?.length === 0;
  return { status: ok ? 'PASS' : 'BLOCK', mode: data?.mode, exit: out.status, files: data?.files, blockers: data?.blockers,
    findings: data?.findings ?? [{ code: out.error?.code ?? data?.error ?? 'AUDIT_INCOMPLETE', path: 'tools/audit-public-release.mjs' }] };
}
export function coldGate(root, parent) {
  const results = [];
  for (const path of suites) {
    using temp = mkdtempDisposableSync(join(parent, 'cold-'));
    const start = performance.now();
    const out = run(root, temp.path, ['--test', '--test-isolation=none', '--test-reporter=tap', path], needsFsync.has(path));
    const elapsedMs = Math.round(performance.now() - start);
    const stdout = out.stdout ?? '';
    const counts = Object.fromEntries([...stdout.matchAll(/^# (tests|pass|fail|skipped|cancelled|todo) (\d+)\r?$/gm)].map(m => [m[1], Number(m[2])]));
    const ok = out.status === 0 && counts.tests > 0 && counts.pass === counts.tests &&
      ['fail', 'skipped', 'cancelled', 'todo'].every(key => counts[key] === 0);
    const codes = ok ? [] : [...new Set((stdout + out.stderr).match(/\b(?:ERR_[A-Z_]+|LW_WORK_[A-Z_]+|ENOENT|EACCES|MODULE_NOT_FOUND)\b/g) ?? [])];
    const frames = ok ? [] : [...stdout.matchAll(/^\s+.*?((?:node:[\w/.-]+|[\w-]+\.m?js):\d+:\d+)/gm)].slice(0, 6).map(m => m[1]);
    results.push({ path, filesystem: needsFsync.has(path) ? 'native-fsync' : 'restricted', frames, status: ok ? 'PASS' : 'BLOCK', exit: out.status, elapsedMs, ...counts, codes,
      failed: [...stdout.matchAll(/^not ok (\d+)/gm)].map(m => Number(m[1])) });
  }
  return { status: results.every(item => item.status === 'PASS') ? 'PASS' : 'BLOCK', results };
}
