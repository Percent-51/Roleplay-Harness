#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0
// --dir 检查目录或标准 ZIP；--git-history 检查 HEAD 和全部引用可达的文件版本。
// stdout 仅 JSON，stderr 摘要；退出码 0 通过、1 有阻断、2 输入不完整或不能审完。
// 只报路径、规则、行号和可复核提交，不回显文件内容。许可登记以发布根/HEAD 为准。
import { execFileSync, spawn } from 'node:child_process';
import { lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { crc32, inflateRawSync } from 'node:zlib';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';

const registry = 'docs/third-party-licenses.md';
const usage = 'node tools/audit-public-release.mjs --dir <目录或 ZIP> | --git-history <仓目录>';
const excludedName = new RegExp(['rp', '[-_ ]?hub|n', 'ai2'].join(''), 'i');
const restricted = /poly[ _-]?form[\s_-]*(?:nc\b|noncommercial)|cc[\s_-]*by[\s_-]*nc\b|creativecommons\.org\/licenses\/by-nc/i;
const auditDoc = /^docs\/(?:poly[ _-]?form[-]nc-clearance-audit|public-agpl-runtime-contract)-[a-z0-9_-]+\.md$/i;
const license = /\b(?:A?GPL|LGPL|MPL|OFL|MIT|Apache|BSD|ISC|Unlicense|CC0|Zlib|WTFPL)\b/i;
const maxFile = 64 * 1024 * 1024;
const fail = code => { throw Object.assign(new Error(code), { code }); };
const utf8 = new TextDecoder('utf-8', { fatal: true });

// 仅对独立候选目录/ZIP 分类。路径与已复核内容共同绑定，不接受候选自行声明的摘要。
// 改版或增加任何字节须复审；历史扫描仍保留原始命中。
const scriptPath = 'packages/desktop-product/windows-credential-manager.ps1';
const scriptDigest = '16319ed9b566501d7d3180d37fc894c516351fe1da1a5e11f092a2ccb2706552';
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
// 公开源码树保留协议出处、隔离组件的原始法律通知和旧安装接口说明。
// 仅对目录/ZIP 原件生效；审计历史与相同文件名的其他字节仍报告原始命中。
const historicalNotices = new Map([
  ['packages/runtime-adapters/rph/THIRD-PARTY-NOTICES.md', 'a1782a741db5ec6d0540efa1086b398a3c446e762c14bc52c7be360e4d28c52d'],
]);
const worldFixture = 'rph/worlds/secret-house.json';
const worldDigest = '13a9057e345bbe5c7881bf71d592ee3839520cba6097b676b8cd91fdf1562b7b';
const reviewedReferences = new Map([
  ...historicalNotices,
  ['packages/compatibility/st-compat/bridge/author-dom-proxy.mjs', '24a4f1f6baac49985ce6d8a002eae5107a58776842ac9dc1e357fff6ba1aeeb5'],
  ['packages/compatibility/st-compat/bridge/author-facade.mjs', '90dd2cffadb64a9aee7fd8623153c14586992c511faee7d2182dd76fe9a62753'],
  ['packages/compatibility/st-compat/bridge/opening-swipe.mjs', '38692fd685d874dd458f70c3f6d89460e64f5bdc2c3c59d199adb2b7ec85e00a'],
  ['packages/compatibility/st-compat/bridge/indirect-controls.mjs', '105b61e80d3f628def1f2d901a2f2d7002c1829f162bc7526a032a16c1166b80'],
  ['packages/compatibility/st-compat/mvu-protocol-NOTICE.md', 'cc48404422073f2a0d21720fd10f5524a002885fc4cc7f72c5c6a0b36e7e85df'],
  ['packages/runtime-adapters/native-editing/operations/INTERFACE.md', '265dfc64a61c51811c34e8559b54b50b747c7735bfc328a39f58e6eea68c69b8'],
  ['packages/stage-theater/CONTRACT.md', '613583dbadb00bbb3b5e38efe160ed013f68db321a578372cbdf62da8ea40260'],
  ['packages/vision-bridge-plugin/README.md', 'fbcffe79f06a5c071addeb983af2164a2a4f4ff35503af7c5461462233cd315e'],
  // 独立实现的行为出处及第三方库的原始归属通知。
  ['packages/compatibility/st-compat/helper-character-settings.mjs', '50dc78a79caee7b196f31798e756672f8876aa5359d4347d83224904d0359740'],
  ['packages/agent-tavern-runtime/history-search-tool.mjs', 'a9913f645b354ecbedcd238621fcd3cd5e10ac5cf311998cce4d50e5e01f2506'],
  ['packages/compatibility/html-author-panels.mjs', '1b2ed34ebd42b8f52f07eee266ed0f6e1d030986000d8e02e347b3277ab1aff3'],
  ['packages/compatibility/st-compat/bridge/helper-read-contract.mjs', '9fc09df42c1fa656a750ccbaa4ca7f42d16d5cbc79b13a516d3c4ce0fe64766c'],
  ['packages/compatibility/st-compat/chat-message-updates.mjs', 'ed0a0e5ef6a460c72da86f9b5fa10d5c8e405214b822056e61eadeee0de2f04a'],
  ['packages/compatibility/st-compat/vendor/helper-globals/NOTICE.md', '09011dba9472f044a8e3bc750a31101e52cee496647cabda43ef37af64194505'],
  // 旧档/旧环境声明的精确身份检查，不是运行扩展供件。
  ['packages/compatibility/portable-st-native.mjs', '3392532475e89e04f7176592f415e1191f098237babdc44fcdde5728b70ecd10'],
  ['packages/runtime-adapters/sillytavern/fixed-runtime-dependency.mjs', '9305f8f5b9d86da91f7b64101299dc21f5987846838794b81febdb7a85d899a8'],
]);
// 两张已核实的离线 WebP（按完整 data URL 锁定），其余编码串、邻接文本仍照常扫描。
const brandImages = new Set([
  'a8961461cf0a657a68dbc6470d4c4bb9bc9f68b0ce9569d7e000c8c9363357c6', // v17
  'd429b6f23d09f26d40020b5f7c67d235c504a742ef505045bce34f5c0d21b115', // v27
]);
function brandText(path, text) {
  if (!['assets/rph-0.2/client.js', 'packages/client/v17-desktop-ui/brand-assets.mjs',
    'packages/client/v27-mobile-ui/brand-assets.mjs'].includes(path) || !excludedName.test(text)) return text;
  return text.replace(/(["'])(data:image\/webp;base64,[A-Za-z0-9+/]+=*)\1/g, (match, quote, uri) =>
    excludedName.test(uri) && brandImages.has(digest(uri)) ? quote + quote : match);
}

function checkPath(path) {
  const parts = path.toLowerCase().split('/'), name = parts.at(-1);
  const codes = [];
  if (/(^|\/)vendor\/helper-4\.12\.1(?:\/|$)/i.test(path)) codes.push('EXCLUDED_VENDOR');
  if (parts.includes('.local') || parts.includes('private-works')) codes.push('PRIVATE_PATH');
  const source = /\.(?:[mc]?[jt]sx?|java|kt|cs|rs|py|md)$/.test(name);
  if (/\.(?:keystore|jks|p12|pfx|key|pem)$/.test(name) || /^(?:\.env(?:\..+)?|id_(?:rsa|ed25519|ecdsa)|\.npmrc|\.netrc)$/.test(name) ||
    !source && /(?:^|[._-])(?:secrets?|credentials?|passwords?|passwd|passphrase|(?:api|private|signing|access)[_-]?keys?|(?:access|auth)[_-]?tokens?|keystore|signing)(?:[._-]|$)/.test(name)) codes.push('KEY_FILE');
  if (name.endsWith('.map')) codes.push('SOURCE_MAP');
  if (excludedName.test(path)) codes.push('CLEAN_ROOM');
  return codes;
}

function inspect(bytes, checkIndex, path) {
  const scriptMismatch = path === scriptPath && digest(bytes) !== scriptDigest ||
    path === worldFixture && digest(bytes) !== worldDigest;
  const wide = bytes[0] === 255 && bytes[1] === 254 || bytes[0] === 254 && bytes[1] === 255;
  if (!wide && bytes.subarray(0, 8192).includes(0)) return { scriptMismatch };
  const text = wide ? new TextDecoder(bytes[0] === 255 ? 'utf-16le' : 'utf-16be').decode(bytes) : bytes.toString('utf8');
  const lineOf = (pattern, source = text) => {
    const at = source.search(pattern);
    if (at < 0) return;
    let line = 1;
    for (let i = 0; i < at; i++) if (source[i] === '\n') line++;
    return line;
  };
  const nc = lineOf(restricted);
  const reference = nc && reviewedReferences.has(path) && digest(bytes) === reviewedReferences.get(path);
  return { nc: reference ? undefined : nc, scriptMismatch, forbidden: historicalNotices.has(path) && digest(bytes) === historicalNotices.get(path)
      ? undefined : lineOf(excludedName, brandText(path, text)),
    pointer: text.startsWith('version https://git-lfs.github.com/spec/v1'),
    registered: checkIndex && text.split(/\r?\n/).some(line => license.test(line) && !/^\s*#/.test(line) &&
      !/\b(?:TODO|TBD)\b|待补充/i.test(line)),
    conflict: checkIndex && nc && text.split(/\r?\n/).some(line => restricted.test(line) &&
      !/不(?:含|引入|分发|随包|再|纳入|收录|打包|使用)|仅(?:参考|审计|对照)|剥离|排除|已移除|excluded|not (?:included|distributed|shipped)/i.test(line)) };
}

function auditor(mode) {
  const findings = [], seen = new Set();
  const report = { mode, files: 0, commits: 0, findings };
  let registered = false;
  function issue(code, path, commit, line) {
    findings.push({ code, path, ...(line && { line }), ...(commit && { commit }) });
  }
  function visit(path, { commit, oid, tree = false, blocked } = {}) {
    path = path.replaceAll('\\', '/');
    if (path.split('/').some(s => !s || s === '..' || s === '.')) fail('INVALID_PATH');
    const key = `${oid ?? ''}:${blocked ?? ''}:${path}`;
    if (seen.has(key)) return;
    seen.add(key);
    if (!tree) report.files++;
    const codes = checkPath(path);
    // 不按后缀信任脚本。只有普通文件才能进入字节核验；链接、目录与超限项仍按原规则阻断。
    if (mode === 'dir' && !tree && !blocked && (path === scriptPath || path === worldFixture) && codes.includes('KEY_FILE'))
      codes.splice(codes.indexOf('KEY_FILE'), 1);
    if (blocked) codes.push(blocked);
    for (const code of codes) issue(code, path, commit);
    if (tree || blocked || codes.some(code => ['KEY_FILE','PRIVATE_PATH','EXCLUDED_VENDOR'].includes(code))) return;
    return info => {
      if (info.scriptMismatch) issue('KEY_FILE', path, commit);
      if (info.pointer) issue('UNRESOLVED_LFS', path, commit);
      if (info.forbidden) issue('CLEAN_ROOM', path, commit, info.forbidden);
      if (info.nc && !auditDoc.test(path) && path !== registry) issue('NONCOMMERCIAL', path, commit, info.nc);
      if (path === registry && (!commit || oid === report.registryBlob)) {
        registered = true;
        if (!info.registered || info.conflict) issue('LICENSE_INDEX_INVALID', path, commit);
      }
    };
  }
  return { report, visit, issue, finish() {
    if (!registered) issue('LICENSE_INDEX_MISSING', registry);
    delete report.registryBlob;
    report.blockers = findings.length;
    report.ok = !findings.length;
    return report;
  } };
}

function directory(root, audit, parent = '') {
  for (const entry of readdirSync(join(root, parent), { withFileTypes: true })) {
    if (!parent && entry.name === '.git') continue;
    const path = parent ? `${parent}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      if (checkPath(path).length) audit.visit(path, { tree: true });
      else directory(root, audit, path);
    } else {
      const file = join(root, path);
      const blocked = !entry.isFile() ? 'UNRESOLVED_LINK' : lstatSync(file).size > maxFile ? 'FILE_TOO_LARGE' : null;
      const apply = audit.visit(path, { blocked });
      if (apply) apply(inspect(readFileSync(file), path === registry, path));
    }
  }
}

// 仅在内存检查单卷 ZIP32，不展开到磁盘。加密、重复路径、异常尺寸及不支持的格式拒绝签收。
function archive(file, audit) {
  if (lstatSync(file).size > 512 * 1024 * 1024) fail('ARCHIVE_TOO_LARGE');
  const b = readFileSync(file), u16 = i => b.readUInt16LE(i), u32 = i => b.readUInt32LE(i);
  const end = b.lastIndexOf(Buffer.from('PK\x05\x06'));
  if (end < 0 || end + 22 + u16(end + 20) !== b.length || u32(end + 4) || u16(end + 8) !== u16(end + 10)) fail('INVALID_ZIP');
  let pos = u32(end + 16), total = 0;
  const entries = new Map();
  for (let i = 0; i < u16(end + 10); i++) {
    if (u32(pos) !== 0x02014b50 || (u16(pos + 8) & 1) || u16(pos + 34)) fail('INVALID_ZIP');
    const path = utf8.decode(b.subarray(pos + 46, pos + 46 + u16(pos + 28))).replaceAll('\\','/');
    if (entries.has(path) || path.startsWith('/') || path.split('/').some(p => p === '..' || p === '.')) fail('INVALID_PATH');
    const offset = u32(pos + 42), size = u32(pos + 24), method = u16(pos + 10);
    if (u32(offset) !== 0x04034b50 || u16(offset + 8) !== method || ![0,8].includes(method) ||
      utf8.decode(b.subarray(offset + 30, offset + 30 + u16(offset + 26))).replaceAll('\\','/') !== path) fail('INVALID_ZIP');
    const start = offset + 30 + u16(offset + 26) + u16(offset + 28);
    if ((total += size) > 1024 ** 3 || start + u32(pos + 20) > u32(end + 16)) fail('INVALID_ZIP');
    entries.set(path, { start, length: u32(pos + 20), size, method, crc: u32(pos + 16), link: (u32(pos + 38) >>> 28) === 10 });
    pos += 46 + u16(pos + 28) + u16(pos + 30) + u16(pos + 32);
  }
  if (pos !== end) fail('INVALID_ZIP');
  const prefix = entries.keys().next().value?.match(/^[^/]+\//)?.[0];
  const root = prefix && !checkPath(prefix.slice(0, -1)).length && entries.has(prefix + registry) && [...entries.keys()].every(p => p.startsWith(prefix)) ? prefix : '';
  for (const [path, item] of entries) {
    if (path === root) continue;
    const tree = path.endsWith('/');
    const apply = audit.visit(path.slice(root.length).replace(/\/$/, ''), { tree,
      blocked: item.link ? 'UNRESOLVED_LINK' : item.size > maxFile ? 'FILE_TOO_LARGE' : null });
    if (!apply) continue;
    const raw = b.subarray(item.start, item.start + item.length);
    const bytes = item.method ? inflateRawSync(raw, { maxOutputLength: Math.max(1, item.size) }) : raw;
    if (bytes.length !== item.size || crc32(bytes) !== item.crc) fail('INVALID_ZIP');
    apply(inspect(bytes, path.slice(root.length) === registry, path.slice(root.length)));
  }
}
// 一个只读 cat-file 进程按对象查询。相同 blob 的每个路径分别裁决，不能因审计说明先出现而豁免源码。
async function readBlobs(options, objects, audit) {
  const child = spawn('git', [...options.args, 'cat-file', '--batch'], { ...options.spawn, stdio: ['pipe','pipe','ignore'] });
  const exited = once(child, 'close');
  const stream = child.stdout[Symbol.asyncIterator]();
  let rest = Buffer.alloc(0);
  async function more() {
    const { value, done } = await stream.next();
    if (done) fail('GIT_INCOMPLETE');
    rest = rest.length ? Buffer.concat([rest, value]) : value;
  }
  try {
    for (const [oid, uses] of objects) {
      child.stdin.write(oid + '\n');
      while (!rest.includes(10)) await more();
      const end = rest.indexOf(10);
      const [actual, type, bytes] = rest.toString('ascii', 0, end).split(' ');
      if (actual !== oid || type !== 'blob' || !/^\d+$/.test(bytes)) fail('GIT_INCOMPLETE');
      rest = rest.subarray(end + 1);
      const size = Number(bytes), data = size <= maxFile ? Buffer.allocUnsafe(size) : null;
      for (let i = 0; i < size;) {
        if (!rest.length) await more();
        const count = Math.min(size - i, rest.length);
        data?.set(rest.subarray(0, count), i);
        rest = rest.subarray(count);
        i += count;
      }
      if (!rest.length) await more();
      if (rest[0] !== 10) fail('GIT_INCOMPLETE');
      rest = rest.subarray(1);
      const info = data && inspect(data, oid === audit.report.registryBlob);
      for (const { path, commit, apply } of uses) {
        if (info) apply(info);
        else audit.issue('FILE_TOO_LARGE', path, commit);
      }
    }
  } finally {
    child.stdin.end();
    child.stdout.resume();
    const [status] = await exited;
    if (status !== 0) fail('GIT_INCOMPLETE');
  }
}

async function history(root, audit) {
  const env = { ...process.env, GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0' };
  for (const key of ['GIT_DIR','GIT_WORK_TREE','GIT_COMMON_DIR','GIT_OBJECT_DIRECTORY','GIT_ALTERNATE_OBJECT_DIRECTORIES']) delete env[key];
  const args = ['--no-optional-locks','--no-replace-objects','-C',root];
  const options = { args, spawn: { env, windowsHide: true } };
  const git = (...cmd) => utf8.decode(execFileSync('git', [...args, ...cmd], {
    ...options.spawn, maxBuffer: 128 * 1024 * 1024, stdio: ['ignore','pipe','pipe'],
  }));
  if (git('rev-parse','--show-prefix').trim() || git('rev-parse','--is-shallow-repository').trim() !== 'false') fail('GIT_INCOMPLETE');
  // 非提交引用（如孤立的 blob 标签）没有可信的源码路径，不能据此作许可豁免。
  for (const ref of git('for-each-ref','--format=%(objecttype):%(*objecttype)').trim().split('\n')) {
    if (ref && ref !== 'commit:' && ref !== 'tag:commit') fail('UNSUPPORTED_GIT_REF');
  }
  audit.report.registryBlob = git('ls-tree', 'HEAD', '--', registry).match(/^100\d+ blob ([a-f0-9]+)\t/)?.[1];
  // 根提交全量，其余相对第一父提交列增改；所有父线也遍历，包括合并时新产生的内容。
  const log = git('log','--all','HEAD','--format=commit:%H','--raw','--root','--no-abbrev','-z',
    '--no-renames','--no-ext-diff','--no-textconv','--ignore-submodules=none','--diff-merges=first-parent','--').split('\0');
  const objects = new Map();
  let commit;
  for (let i = 0; i < log.length; i++) {
    const header = log[i].trim();
    if (!header) continue;
    if (header.startsWith('commit:')) { commit = header.slice(7); audit.report.commits++; continue; }
    const row = /^:\d+ (\d+) [a-f0-9]+ ([a-f0-9]+) ([ADMT])$/.exec(header);
    const path = log[++i];
    if (!row || !commit || !path) fail('GIT_INCOMPLETE');
    const [, mode, oid, status] = row;
    if (status === 'D') continue;
    const apply = audit.visit(path, { commit, oid, blocked: mode.startsWith('100') ? null : 'UNRESOLVED_LINK' });
    if (!apply) continue;
    if (!objects.has(oid)) objects.set(oid, []);
    objects.get(oid).push({ path, commit, apply });
  }
  if (!audit.report.commits) fail('GIT_INCOMPLETE');
  await readBlobs(options, objects, audit);
}

export async function auditPublicRelease(args) {
  const [mode, target] = args;
  if (args.length !== 2 || !['--dir','--git-history'].includes(mode) || !target) fail('USAGE');
  const root = realpathSync(resolve(target));
  const audit = auditor(mode.slice(2));
  if (mode === '--git-history') await history(root, audit);
  else if (lstatSync(root).isDirectory()) directory(root, audit);
  else if (lstatSync(root).isFile()) archive(root, audit);
  else fail('INVALID_INPUT');
  return audit.finish();
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const report = await auditPublicRelease(process.argv.slice(2));
    console.log(JSON.stringify(report));
    console.error(`${report.ok ? '通过' : '阻断'}：${report.commits} 个提交，${report.files} 个文件版本，${report.blockers} 项阻断。`);
    for (const item of report.findings.slice(0, 12)) console.error(`${item.code} ${JSON.stringify(item.path)}${item.line ? ':' + item.line : ''}`);
    process.exitCode = report.ok ? 0 : 1;
  } catch (error) {
    const code = typeof error.code === 'string' ? error.code : 'AUDIT_INCOMPLETE';
    console.log(JSON.stringify({ ok: false, error: code }));
    console.error(`未完成审计：${code}。用法：${usage}`);
    process.exitCode = 2;
  }
}
