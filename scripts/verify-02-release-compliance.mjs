import * as nativeFs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import { builtinModules } from 'node:module';
import { isUtf8 } from 'node:buffer';

// 两端的装配器均按静态资源 URL 收集供件；清单校验也使用同一相对关系。
const licenseIndex = new URL('../docs/third-party-licenses.md', import.meta.url);
const indexFromVerifier = path.relative(path.dirname(fileURLToPath(import.meta.url)), fileURLToPath(licenseIndex));
// The installation root's LICENSE belongs to Electron. Keep the product notices
// under the product root in *both* native packages, alongside the reused modules.
const stCompat = 'packages/compatibility/st-compat/';
export const DISPLAY_PARSERS_BASE = stCompat + 'vendor/display-parsers';
export const RELEASE_02_NOTICES = Object.freeze([
  'LICENSE',
  ...['acorn.LICENSE', 'entities.LICENSE', 'display-parsers.LICENSE', 'yaml.LICENSE', 'showdown.LICENSE', 'cica-stscript/LICENSE',
    'cica-injections/NOTICE.md', 'cica-injections/LICENSE.upstream'].map(name => stCompat + 'vendor/' + name),
  stCompat + 'worldbook/NOTICE.md', stCompat + 'worldbook/LICENSE.upstream', stCompat + 'mvu-protocol-NOTICE.md',
  ...['dsh-harness', 'dsh-storage/vendor/deepseek-harness', 'runtime-adapters/sillytavern']
    .flatMap(name => ['packages/' + name + '/LICENSE', 'packages/' + name + '/NOTICE.md']),
  ...['agent-tavern-runtime/vendor', 'runtime-adapters/dsh-tavern', 'social-chat-runtime/vendor/deepseek-harness']
    .flatMap(name => ['packages/' + name + '/LICENSE.upstream', 'packages/' + name + '/NOTICE.md']),
  'packages/context-insight-plugin/NOTICE.md', 'packages/lw-trainer-plugin/NOTICE.md',
]);
const FORMAT = 'release-compliance-02/v1';
const runtimeIds = ['sillytavern', 'dsh-tavern', 'cooperative-rp-runtime'];
const slash = value => value.replaceAll('\\', '/');
const inside = (root, file) => { const rel = path.relative(root, file); return !path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep); };
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const utf16 = bytes => bytes.subarray(0, bytes.length - bytes.length % 2).toString('utf16le');
const nodeBuiltins = new Set(builtinModules.map(name => name.replace(/^node:/, '')));
const platformName = /rp[-_\s]?hub/gi;
const forbiddenPath = /(?:^|\/)(?:rp[-_]?hub|rph[-_](?:source|standalone|launcher|subprocess))(?:\/|\.|$)|(?:^|\/)(?:runtime-adapters|third-party|vendor|source|sources|runtime)\/rph(?:\/|$)|^rph\/(?:src|source|server|index)|(?:^|\/)(?:rph-original|start-rph|launch-rph|rph-child-bootstrap)(?:[.-]|\/|$)/gi;
const legacyRuntime = /\bruntimeId\s*[:=]\s*['"]rph['"]|\bruntimeIds\s*[:=]\s*\[[^\]\n]*['"]rph['"]/gi;
const secretTokens = /\bsk-[a-zA-Z0-9_-]{16,}|\bBearer\s+[a-zA-Z0-9._~+/-]{12,}|\beyJ[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+|-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/gi;
const credentialKey = /^(?:api[_-]?key|access[_-]?token|refresh[_-]?token|auth[_-]?token|token|secret|authorization|cookie|password|client[_-]?secret)$/i;
const credentialLiteral = /(?<![\w"'])(?:["'](?:api[_-]?key|access[_-]?token|refresh[_-]?token|auth[_-]?token|token|secret|authorization|cookie|password|client[_-]?secret)["']|(?:api[_-]?key|access[_-]?token|refresh[_-]?token|auth[_-]?token|token|secret|authorization|cookie|password|client[_-]?secret))\s*[:=]\s*(["'])([^"'\r\n]*)\1/gi;
const actualCredential = value => value.length > 0 && !/^(?:\s*|\*+|<[^>]+>|\[(?:redacted|removed|no password)\]|(?:Bearer|Basic)\s*|null|undefined)$/i.test(value);
function nativeDiagnosticArgument(text, found) {
  // A complete printf conversion is a runtime argument, not a fixed payload.
  // T is SQLite's internal token conversion. Require native prose, not a
  // standalone assignment or structured configuration containing that value.
  if (!/^%[-+ #0]*(?:\d+|\*)?(?:\.(?:\d+|\*))?(?:hh|ll|[hljztL])?[diuoxXfFeEgGaAcspT]$/.test(found[2])) return false;
  const end = found.index + found[0].length;
  if (text[end] !== '\0') return false;
  let start = found.index;
  while (start > 0 && /[\x20-\x7e]/.test(text[start - 1])) start--;
  return /^[A-Za-z][A-Za-z -]* $/.test(text.slice(start, found.index));
}
function completePrivatePath(value) {
  value = value.trim().split(/[\0\x01-\x1f\x7f\ufffd]/u)[0];
  if (/^["'=(:]\//.test(value)) value = value.slice(1);
  if (/^\\\\[A-Za-z0-9_.-]+[\\/]/.test(value)) {
    const parts=value.slice(2).split(/[\\/]/).filter(Boolean);
    return parts.length>=3 && parts.every(part=>!/[{}|*?<>\[\]]/.test(part));
  }
  if (/^file:\/\//i.test(value)) {
    const rest = value.slice(7); if (!rest || /^[./!?,;-]+$/.test(rest)) return false;
    value = rest.startsWith('/') ? rest : '/' + rest;
  }
  // Named approved upstream roots remain blocked unless the existing exact audit matches.
  if (/^[A-Za-z]:[\\/](?:__w|ws|fakepath)(?:[\\/]|$)/i.test(value) || /^C:[\\/]Program Files[\\/]Common Files[\\/]SSL$/i.test(value)) return true;
  if (/^[A-Za-z]:[\\/]/.test(value)) {
    const parts = value.slice(3).split(/[\\/]/).filter(Boolean);
    return parts.length >= 2 && parts.every(part => /^[^{}|*?<>\[\]\\]+$/.test(part)) || parts.some(part => /^(?:Users|AppData|private|secret|credentials?|vault)$/i.test(part));
  }
  return /^\/(?:home|Users|root|tmp|var|mnt|Volumes|private)\/[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_. -]+)+/i.test(value);
}
function vocabularyTokenRanges(tokens) {
  let cursor = 0; const ranges = [];
  function value(fields) {
    const token = tokens[cursor++]; if (!token) return;
    if (token.value === '{') {
      while (tokens[cursor] && tokens[cursor].value !== '}') {
        const key = tokens[cursor++]; cursor++;
        if (fields.join('.') === 'model.vocab' && key.kind === 'string') ranges.push([key.start, key.end]);
        value([...fields, key.value]); if (tokens[cursor]?.value === ',') cursor++;
      }
      cursor++;
    } else if (token.value === '[') {
      while (tokens[cursor] && tokens[cursor].value !== ']') { value([...fields, '*']); if (tokens[cursor]?.value === ',') cursor++; }
      cursor++;
    } else if (token.kind === 'string' && fields.join('.') === 'model.merges.*') ranges.push([token.start, token.end]);
  }
  value([]); return ranges;
}
const privatePaths = /\b[A-Za-z]:[\\/][^\s"'<>]*|file:\/\/[A-Za-z0-9_./-]+|(?:^|[\s"'=(:])\/(?:home|Users|root|tmp|var|mnt|Volumes|private)(?:\/[^\s"'<>]*)?/gi;
const uncPaths = /\\\\[a-zA-Z0-9_.-]+[\\/][^\s"'<>]+/g;
const archives = /\.(?:zip|charx|asar|tar|tgz|gz|7z|rar)$/i;
const sourceFile = /\.(?:[cm]?js|[cm]?ts|jsx|tsx)$/i;
const componentRules = Object.freeze({
  sillytavern: /(?:^|\/)(?:runtime-adapters\/sillytavern|sillytavern)(?:\/|$)/i,
  'dsh-tavern': /(?:^|\/)(?:runtime-adapters\/dsh-tavern|dsh-tavern)(?:\/|$)/i,
  'cooperative-rp-runtime': /(?:^|\/)cooperative-rp-runtime(?:\/|$)/i,
  'open-runtime-slot': /(?:^|\/)(?:three-runtime-policy|rph-0\.2-runtime-policy)\.mjs$/i,
  'clean-room-card-mapper': /(?:^|\/)clean-room-card-mapper\.mjs$/i,
  'charx-and-portable-backup': /(?:^|\/)charx-and-portable-backup\.mjs$/i,
  'unified-memory': /(?:^|\/)memory-service\/v2\/(?:archive|index)\.mjs$/i,
  'same-origin-gateway': /(?:^|\/)unified-same-origin-gateway\.mjs$/i,
  'two-level-agents': /(?:^|\/)(?:conversation-agent|batch1-02-agent-bridge)\.mjs$/i,
  'agent-skills': /(?:^|\/)agent-skills\/index\.mjs$/i,
});
export const RELEASE_02_COMPONENT_IDS = Object.freeze(Object.keys(componentRules));

// Reviewed material only: verifyRelease02 still defaults to auditedDynamicImports: [].
const nativeCliPreconditions = Object.freeze([
  '父进程 spawn 前必须解析真实规范路径并确认落在已批准 DSH runtime 根内，拒绝链接、越界与未经核准的 CLI 覆盖',
  '父进程必须确认 CLI 与依赖来自整包已验字节库存，解释器为随包标准 Node',
  '审计绑定该精确 SHA-256 与完整 expression，任一变化必须重新审计',
  '关闭仅由该 owned ChildProcess 的 IPC 触发并等待官方 SIGTERM 排空',
]);
export const NATIVE_CLI_DYNAMIC_IMPORT_AUDIT_02 = Object.freeze({
  path: 'packages/runtime-adapters/dsh-tavern/native-cli.mjs',
  expression: 'import(pathToFileURL(cli).href)',
  sha256: '38f5572f100fa6c3512ba0f23d543c16a8f5a550450adf680cc65e7a26ea1f4b',
  reason: '受控固定 CLI runner，由可信父进程 spawn 的官方 DSH CLI；成立前置：' + nativeCliPreconditions.join('；') + '。',
});
export const FTP_PUBLIC_DEFAULT_AUDIT_02 = Object.freeze({
  path: 'node_modules/basic-ftp/dist/Client.js', version: '5.3.1', kind: 'ftp-anonymous-public-default',
  sha256: 'ef68a5852de64dda48684f146ce87a0765a15b12a9661fe77c37d41985b91dfb',
  range: Object.freeze({ start: 7252, end: 7259, literal: '"guest"' }),
  source: 'https://unpkg.com/basic-ftp@5.3.1/dist/Client.js',
});

// Explicit approved inventory, never enabled by default. Literal bytes stay in the external audit.
export const STATIC_PATH_AUDIT_INVENTORY_02 = Object.freeze(Object.fromEntries([
  ["node_modules/@jsquash/oxipng/codec/pkg/squoosh_oxipng_bg.wasm", {"sha256":"5ea3e53c0b4fc1b4e8d1511d35b89329d9376bec75a9c4d3c054774487e5f9a3","kind":"png-build-diagnostic","ranges":[[145461,145558],[145785,145891],[145967,146062],[146467,146576],[146741,146844],[147509,147598],[147627,147720],[147847,147942],[148199,148286],[148439,148540],[149188,149282],[149333,149427],[150003,150096],[150130,150235],[150254,150350],[150402,150510],[150558,150659],[151364,151455],[151669,151771]]}],
  ["node_modules/@jsquash/png/codec/pkg/squoosh_png_bg.wasm", {"sha256":"9765105805e1ce5e18cc387e0b2b477a1507775799200c3f104842bf17b60d1a","kind":"png-build-diagnostic","ranges":[[124392,124489],[140889,140987],[161138,161228],[161510,161605],[161622,161725],[164534,164637],[169611,169724],[170007,170109],[170160,170265],[170339,170438],[170991,171082],[173120,173216],[173327,173436],[173587,173684],[174029,174119],[174957,175047],[175393,175485],[175657,175753],[177920,178017]]}],
  ["node_modules/isomorphic-git/index.cjs", {"sha256":"f023e45308f4b58e76c5a56abd449262eccbd5da55b882bbb90206e8e71de5ee","kind":"upstream-documentation-comment","ranges":[[178361,178411]]}],
  ["node_modules/isomorphic-git/index.js", {"sha256":"aceece3b9bb4c5ee6e96caf27a863499aa7a242ab5de256e84d0b3c50460741d","kind":"upstream-documentation-comment","ranges":[[178006,178056]]}],
  ["node_modules/webpack/lib/FileSystemInfo.js", {"sha256":"f02c4c952b6709dab9990121846e2571a1b326fa4b5f6672b9414d4c8df86a6a","kind":"upstream-documentation-comment","ranges":[[25922,25959],[25967,26020],[26031,26075],[26101,26138],[26146,26213],[26224,26291],[26317,26354],[26362,26413],[26501,26538],[26546,26590],[26601,26645]]}],
  ["node_modules/webpack/lib/util/extractSourceMap.js", {"sha256":"fd52f8b54e2ed1db15fb988ef0513185513e4977dd6fe77613fbbf7a21dec23a","kind":"upstream-documentation-comment","ranges":[[4150,4162]]}],
  ["node_modules/source-map-support/source-map-support.js", {"sha256":"da6f90928140ff29ca0b72f4bf8299deb986ba45f055fc5eb51d50dea2e5364d","kind":"upstream-documentation-comment","ranges":[[2697,2706],[2720,2731]]}]
].map(([name, entry]) => [name, Object.freeze({ ...entry, ranges: Object.freeze(entry.ranges.map(range => Object.freeze(range))) })])));

function relativeFile(value) {
  if (typeof value !== 'string' || !value || value.includes('\\') || /[:\x00-\x1f]/.test(value) || path.isAbsolute(value) ||
    value.split('/').some(part => !part || part === '.' || part === '..')) throw new Error('清单必须使用安全相对发行路径');
  return value;
}
function positions(text) {
  const starts = [0]; for (let offset = text.indexOf('\n'); offset >= 0; offset = text.indexOf('\n', offset + 1)) starts.push(offset + 1);
  return offset => {
    let low = 0, high = starts.length;
    while (low + 1 < high) { const middle = (low + high) >>> 1; if (starts[middle] <= offset) low = middle; else high = middle; }
    return { line: low + 1, column: Math.max(1, offset - starts[low] + 1) };
  };
}
function decodeString(raw) {
  return raw.replace(/\\(?:u\{([a-f\d]{1,6})\}|u([a-f\d]{4})|x([a-f\d]{2})|([\s\S]))/gi, (_, point, unicode, hex, other) => {
    if (point) { const code = parseInt(point, 16); return code <= 0x10ffff ? String.fromCodePoint(code) : '\ufffd'; }
    if (unicode || hex) return String.fromCharCode(parseInt(unicode ?? hex, 16));
    return ({ n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', v: '\v', 0: '\0', '\n': '', '\r': '' })[other] ?? other;
  });
}
function tokensOf(text) {
  const tokens = []; tokens.comments = []; let offset = 0;
  const add = (kind, value, start, raw = value) => tokens.push({ kind, value, start, end: offset, raw });
  const quoted = () => {
    const char = text[offset], start = offset++; const begin = offset;
    while (offset < text.length) { if (text[offset] === '\\') { offset += 2; continue; } if (text[offset] === char) break; offset++; }
    const raw = text.slice(begin, offset); offset = Math.min(offset + 1, text.length);
    add('string', decodeString(raw), start, raw);
  };
  const template = () => {
    const start = offset++; let begin = offset, interpolated = false;
    const info = { parts: [], expressions: [] };
    const part = (raw, position) => {
      add('template', decodeString(raw), position, raw);
      const token = tokens.at(-1); token.templateInfo = info; info.parts.push(token);
    };
    while (offset < text.length) {
      if (text[offset] === '\\') { offset += 2; continue; }
      if (text[offset] === '`') {
        const raw = text.slice(begin, offset); offset++;
        if (interpolated) part(raw, begin); else add('string', decodeString(raw), start, raw);
        return;
      }
      if (text[offset] === '$' && text[offset + 1] === '{') {
        const raw = text.slice(begin, offset); part(raw, begin);
        offset += 2; interpolated = true;
        const first = tokens.length;
        code(true); info.expressions.push(tokens.slice(first)); begin = offset; continue;
      }
      offset++;
    }
    const raw = text.slice(begin, offset); add('template', decodeString(raw), begin, raw);
  };
  const code = (inTemplate = false) => {
  let braceDepth = 0; const firstToken = tokens.length;
  while (offset < text.length) {
    const char = text[offset], next = text[offset + 1], start = offset;
    if (char === '}' && inTemplate && braceDepth === 0) { offset++; return; }
    if (/\s/.test(char)) { offset++; continue; }
    if (char === '/' && next === '/') {
      const end = text.indexOf('\n', offset + 2); offset = end < 0 ? text.length : end;
      tokens.comments.push([start, offset]); continue;
    }
    if (char === '/' && next === '*') {
      const end = text.indexOf('*/', offset + 2); offset = end < 0 ? text.length : end + 2;
      tokens.comments.push([start, offset]); continue;
    }
    if (char === '"' || char === "'") { quoted(); continue; }
    if (char === '`') { template(); continue; }
    if (/[A-Za-z_$]/.test(char)) {
      offset++; while (offset < text.length && /[\w$]/.test(text[offset])) offset++;
      add('word', text.slice(start, offset), start); continue;
    }
    // Skip regex bodies so quotes/import-like text within a regex are not dependencies.
    const previous = tokens.length === firstToken ? undefined : tokens.at(-1)?.value;
    if (char === '/' && (!previous || ['=', '(', ':', ',', '[', '!', '&&', '||', '?', ';', '{', 'return', '=>'].includes(previous))) {
      offset++; let bracket = false;
      while (offset < text.length && !/[\r\n]/.test(text[offset])) {
        if (text[offset] === '\\') { offset += 2; continue; }
        if (text[offset] === '[') bracket = true; if (text[offset] === ']') bracket = false;
        if (text[offset] === '/' && !bracket) { offset++; break; } offset++;
      }
      while (/[a-z]/i.test(text[offset] ?? '') && offset < text.length) offset++;
      add('regex', text.slice(start, offset), start); continue;
    }
    const pair = text.slice(offset, offset + 2);
    if (['=>', '&&', '||', '?.', '==', '!='].includes(pair)) { offset += 2; add('punct', pair, start); }
    else { offset++; add('punct', char, start); if (char === '{') braceDepth++; if (char === '}') braceDepth--; }
  }
  };
  code();
  return tokens;
}

// Domain fields are still scanned for secrets and paths. Only the proven value
// positions below stop being classified as authentication assignments.
function semanticValues(file, text, tokens) {
  const safeCredentials = new Set(), safeSystemPaths = new Set();
  const pairs = new Map(), stack = [];
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i].kind !== 'punct') continue;
    if (['{', '(', '['].includes(tokens[i].value)) stack.push(i);
    if (['}', ')', ']'].includes(tokens[i].value)) {
      const start = stack.pop();
      if (start !== undefined && ({ '{': '}', '(': ')', '[': ']' })[tokens[start].value] === tokens[i].value) pairs.set(start, i);
    }
  }
  // String.replace(regex, (match, ...) => condition ? match : punctuation).
  // The colon closes a conditional, not an object field or credential assignment.
  for (const [open, end] of pairs) {
    if (tokens[open - 2]?.value !== '.' || tokens[open - 1]?.value !== 'replace' || tokens[open + 1]?.kind !== 'regex'
      || tokens[open + 2]?.value !== ',' || tokens[open + 3]?.value !== '(') continue;
    const arg = tokens[open + 4], arrow = pairs.get(open + 3) + 1, alternative = tokens[end - 1];
    if (tokens[arrow]?.value !== '=>' || arrow >= end - 5 || arg?.kind !== 'word' || arg.value !== 'token'
      || tokens[end - 4].value !== '?' || tokens[end - 3].kind !== 'word' || tokens[end - 3].value !== arg.value
      || tokens[end - 2].value !== ':' || alternative.kind !== 'string' || !/^[^\p{L}\p{N}\s]+$/u.test(alternative.raw)) continue;
    safeCredentials.add(alternative.start);
  }
  const members = start => {
    const end = pairs.get(start), result = [];
    if (end === undefined) return result;
    for (let i = start + 1; i < end; i++) {
      if (['word', 'string'].includes(tokens[i].kind) && tokens[i + 1]?.value === ':' && ['{', ','].includes(tokens[i - 1]?.value)) {
        result.push({ key: tokens[i].value, value: tokens[i + 2], index: i + 2 });
      }
      if (pairs.has(i)) i = pairs.get(i);
    }
    return result;
  };
  const binding = start => {
    if (tokens[start - 1]?.value !== '=') return '';
    let i = start - 2, names = [];
    while (i >= 0 && tokens[i].kind === 'word') {
      names.unshift(tokens[i].value);
      if (tokens[i - 1]?.value !== '.') break;
      i -= 2;
    }
    return names.join('.');
  };
  const selector = value => typeof value === 'string' && /^(?:\[[\w-]+(?:[~|^$*!]?=[\w-]+)?\]|:[\w-]+(?:\([^;{}]*\))?|[\w-]+(?=[:[.#]))/.test(value) && !/[;{}]/.test(value);
  const emoji = value => typeof value === 'string' && /\p{Extended_Pictographic}/u.test(value) && /^[\p{Extended_Pictographic}\p{Emoji_Presentation}\p{Emoji_Modifier}\u200d\ufe0f\u20e3]+$/u.test(value);
  const dateFormat = value => typeof value === 'string' && /^[dDmoMy@!\s,./:'-]+$/.test(value) && /[dD]/.test(value) && /[my]/.test(value);
  for (const [start] of pairs) {
    if (tokens[start].value !== '{') continue;
    const entries = members(start), name = binding(start);
    if (/(?:^|\.)aliases$/.test(name) && entries.length > 1 && entries.every(entry => entry.value?.kind === 'string' && selector(entry.value.value))) {
      for (const entry of entries) safeCredentials.add(entry.value.start);
    }
    if (/(?:^|\.)helper\.emojis$/.test(name)) {
      for (const entry of entries) if (entry.value?.kind === 'string' && emoji(entry.value.value)) safeCredentials.add(entry.value.start);
    }
  }
  // Minified widget objects can contain methods before the format constants.
  // Read only the contiguous key:string property run, not unrelated neighbors.
  for (let i = 2; i < tokens.length; i++) {
    if (tokens[i - 2]?.value !== 'COOKIE' || tokens[i - 1]?.value !== ':' || tokens[i].kind !== 'string' || !dateFormat(tokens[i].value)) continue;
    let left = i - 2, right = i + 1;
    while (tokens[left - 1]?.value === ',' && tokens[left - 2]?.kind === 'string' && tokens[left - 3]?.value === ':' && ['word', 'string'].includes(tokens[left - 4]?.kind)) left -= 4;
    while (tokens[right]?.value === ',' && ['word', 'string'].includes(tokens[right + 1]?.kind) && tokens[right + 2]?.value === ':' && tokens[right + 3]?.kind === 'string') right += 4;
    let formats = 0;
    for (let cursor = left; cursor < right; cursor += 4) if (/^(?:ATOM|ISO_8601|RFC_\d+|RSS|W3C)$/.test(tokens[cursor]?.value) && dateFormat(tokens[cursor + 2]?.value)) formats++;
    if (formats >= 3) safeCredentials.add(tokens[i].start);
  }
  // Registering date grammar symbols is a for-loop with a bounded length test,
  // repeated-symbol append and a registry-only body, not a token allowlist.
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i].value !== 'for' || tokens[i + 1]?.value !== '(') continue;
    const end = pairs.get(i + 1), init = tokens.slice(i + 2, end);
    const value = init[2], variable = init[0]?.value;
    const shape = init.map(token => token.value);
    if (init.length !== 15 || init[0]?.kind !== 'word' || init[1]?.value !== '=' || value?.kind !== 'string' ||
      !/^([A-Za-z])\1*$/.test(value.value) || shape[3] !== ';' || shape[4] !== variable || shape[5] !== '.' || shape[6] !== 'length' ||
      shape[7] !== '<' || shape[8] !== '=' || !/^\d$/.test(shape[9]) || shape[10] !== ';' || shape[11] !== variable || shape[12] !== '+' || shape[13] !== '=' ||
      init[14]?.kind !== 'string' || init[14].value !== value.value[0] || tokens[end + 1]?.value !== '{') continue;
    const bodyEnd = pairs.get(end + 1), body = tokens.slice(end + 2, bodyEnd);
    if (body.length === 7 && /^(?:addRegexToken|addParseToken|addFormatToken)$/.test(body[0]?.value) && body[1]?.value === '(' && body[2]?.value === variable &&
      body[3]?.value === ',' && body[4]?.kind === 'word' && body[5]?.value === ')' && body[6]?.value === ';') safeCredentials.add(value.start);
  }
  // A public CSRF-disabled response is a branch status, not an authentication
  // value. Require the corresponding protected route and middleware as well;
  // a bare token assignment or unrelated disabled branch remains a credential.
  const sequence = (start, values) => values.every((value, index) => tokens[start + index]?.value === value);
  const hasSequence = (start, end, values) => {
    for (let index = start; index + values.length <= end; index++) if (sequence(index, values)) return true;
    return false;
  };
  for (let i = 0; i < tokens.length; i++) {
    if (!sequence(i, ['if', '(', '!', 'cliArgs', '.', 'disableCsrf', ')', '{'])) continue;
    const protectedEnd = pairs.get(i + 7), elseStart = protectedEnd + 2, elseEnd = pairs.get(elseStart);
    if (!Number.isInteger(protectedEnd) || !sequence(protectedEnd + 1, ['else', '{']) || !Number.isInteger(elseEnd)) continue;
    if (hasSequence(i + 8, elseEnd, ['cliArgs', '.', 'disableCsrf', '='])) continue;
    for (let j = i + 8; j < protectedEnd; j++) {
      if (tokens[j].value !== 'const' || tokens[j + 1]?.kind !== 'word' || !sequence(j + 2, ['=', 'csrfSync', '('])) continue;
      const protection = tokens[j + 1].value;
      if (!hasSequence(j + 5, protectedEnd, ['app', '.', 'use', '(', protection, '.', 'csrfSynchronisedProtection', ')'])) continue;
      const routes = [];
      for (let k = j + 5; k < elseEnd; k++) {
        if (!sequence(k, ['app', '.', 'get', '(', '/csrf-token', ',', '(']) || tokens[k + 7]?.kind !== 'word' || tokens[k + 9]?.kind !== 'word' ||
          !sequence(k + 8, [',', tokens[k + 9].value, ')', '=>', '{', tokens[k + 9].value, '.', 'json', '(', '{', 'token', ':'])) continue;
        routes.push({ index: k, request: tokens[k + 7].value, valueIndex: k + 20 });
      }
      for (const disabled of routes.filter(route => route.index > elseStart)) {
        const value = tokens[disabled.valueIndex];
        const tail = disabled.valueIndex + (tokens[disabled.valueIndex + 1]?.value === ',' ? 2 : 1);
        if (value?.kind !== 'string' || value.value !== 'disabled' || !sequence(tail, ['}', ')', ';', '}', ')', ';'])) continue;
        if (routes.some(route => route.index < protectedEnd && sequence(route.valueIndex, [protection, '.', 'generateToken', '(', route.request, ')', ',', '}', ')', ';', '}', ')', ';'])))
          safeCredentials.add(value.start);
      }
    }
  }
  // Strict JSON structure gives package ranges and root UI-label positions.
  if (/\.json$/i.test(file)) {
    let data;
    try { data = JSON.parse(text); } catch { return { safeCredentials, safeSystemPaths }; }
    const fields = [];
    let cursor = 0;
    const walk = names => {
      const token = tokens[cursor++]; if (!token) return;
      if (token.value === '{') {
        while (tokens[cursor] && tokens[cursor].value !== '}') {
          const key = tokens[cursor++]; cursor++;
          walk([...names, key.value]); if (tokens[cursor]?.value === ',') cursor++;
        }
        cursor++;
      } else if (token.value === '[') {
        while (tokens[cursor] && tokens[cursor].value !== ']') { walk([...names, '*']); if (tokens[cursor]?.value === ',') cursor++; }
        cursor++;
      } else if (token.kind === 'string') fields.push({ names, token });
    };
    walk([]);
    const semver = value => /^(?:[~^]|>=?|<=?)?\d+\.\d+\.(?:\d+|\*)(?:-[\w.-]+)?(?:\+[\w.-]+)?$/.test(value);
    const packageMetadata = path.basename(file) === 'package.json' && object(data) && typeof data.name === 'string' && semver(data.version ?? '');
    const lockMetadata = path.basename(file) === 'package-lock.json' && object(data) && Number.isInteger(data.lockfileVersion) && object(data.packages);
    const locale = /(?:^|\/)locales\/[a-z]{2,3}(?:-[a-z0-9]{2,8})*\.json$/i.test(slash(file)) && object(data) &&
      Object.keys(data).filter(key => /\s/.test(key)).length >= 3 && Object.values(data).every(value => typeof value === 'string');
    for (const { names, token } of fields) {
      const parent = names.at(-2);
      if (semver(token.value) && ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'].includes(parent) &&
        (packageMetadata && names.length === 2 || lockMetadata && names.length === 4 && names[0] === 'packages')) safeCredentials.add(token.start);
      if (locale && names.length === 1 && /^[A-Z][a-z]+$/.test(names[0]) && /[^\x00-\x7f]/.test(token.value) &&
        /^[\p{L}\p{M}][\p{L}\p{M}\s.,!?'-]*$/u.test(token.value)) safeCredentials.add(token.start);
    }
  }
  // Public OS application paths are recognized only as executable installation
  // locations in app/platform tables. Users/AppData and approved vendor roots
  // remain blocked, including paths that append such a root to Program Files.
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]; if (token.kind !== 'string') continue;
    const normalized = slash(token.value);
    if (!/^(?:[A-Za-z]:|\/mnt\/[a-z])\/Program Files(?: \(x86\))?\/(?:[^/]+\/)+[^/]+\.exe$/i.test(normalized) ||
      /(?:^|\/)(?:Users|AppData|Temp|private|credentials?|vault)(?:\/|$)/i.test(normalized)) continue;
    let container;
    for (const [start, end] of pairs) if (tokens[start].value === '{' && i > start && i < end && (container === undefined || start > container)) container = start;
    const entries = container === undefined ? [] : members(container);
    const platform = entries.some(entry => /^(?:win32|wsl|ia32|x64|arm64)$/.test(entry.key));
    if (platform) safeSystemPaths.add(token.start);
  }
  return { safeCredentials, safeSystemPaths };
}

function authenticationTemplate(token, key) {
  const info = token.templateInfo;
  if (!info || info.parts[0] !== token) return token.value;
  const constants = info.expressions.map(expression => {
    if (expression.length && expression.every(item => /^\d$/.test(item.value) || ['true', 'false', 'null', 'undefined'].includes(item.value))) return expression.map(item => item.value).join('');
    if (!expression.length || expression.some((item, index) => index % 2 ? item.value !== '+' : item.kind !== 'string')) return undefined;
    return expression.filter((_, index) => index % 2 === 0).map(item => item.value).join('');
  });
  if (constants.every(value => value !== undefined)) return info.parts.map((part, i) => part.value + (constants[i] ?? '')).join('');
  const embeddedConstants = info.expressions.flat().filter(item => item.kind === 'string').map(item => item.value).join('');
  if (embeddedConstants) return token.value + embeddedConstants;
  if (/^authorization$/i.test(key) && /^[A-Za-z][A-Za-z0-9._-]*\s+$/.test(info.parts[0].value) && info.parts.slice(1).every(part => part.value === '')) return '';
  return token.value;
}
function importsOf(tokens, text) {
  const dependencies = [];
  const braceKinds = [], enclosing = [];
  for (let index = 0; index < tokens.length; index++) {
    enclosing[index] = braceKinds.at(-1);
    const item = tokens[index]; if (item.kind !== 'punct') continue;
    if (item.value === '{') {
      let isClass = false;
      for (let cursor = index - 1; cursor >= 0; cursor--) {
        if ([';', '{', '}', '=>'].includes(tokens[cursor].value)) break;
        if (tokens[cursor].kind === 'word' && tokens[cursor].value === 'class') { isClass = true; break; }
      }
      const previousToken = tokens[index - 1], previous = previousToken?.value;
      const objectBrace = ['=', '(', '[', ','].includes(previous) || previous === ':' && braceKinds.at(-1) === 'object' ||
        previous === 'return' && !/[\r\n]/.test(text.slice(previousToken.end, item.start));
      braceKinds.push(isClass ? 'class' : objectBrace ? 'object' : 'block');
    }
    if (item.value === '}') braceKinds.pop();
  }
  for (let index = 0; index < tokens.length; index++) {
    const token = tokens[index], next = tokens[index + 1], previous = tokens[index - 1];
    if (token.kind !== 'word' || !['import', 'export', 'require'].includes(token.value) || ['.', '?.'].includes(previous?.value) || next?.value === ':') continue;
    if (token.value === 'import' && next?.value === '.') continue;
    if (next?.value === '(' && ['import', 'require'].includes(token.value)) {
      let end = index + 1, depth = 0;
      for (; end < tokens.length; end++) {
        if (tokens[end].kind === 'punct' && tokens[end].value === '(') depth++;
        if (tokens[end].kind === 'punct' && tokens[end].value === ')' && --depth === 0) break;
      }
      // Object/class methods called import/require are declarations, not loader calls.
      if (tokens[end + 1]?.value === '{' && ['object', 'class'].includes(enclosing[index]) &&
        ['{', ',', '}', ';', 'static', 'async'].includes(previous?.value)) continue;
      const argument = tokens[index + 2], delimiter = tokens[index + 3];
      if (argument?.kind === 'string' && [')', ','].includes(delimiter?.value)) dependencies.push({ specifier: argument.value, token: argument });
      else dependencies.push({ specifier: null, token, loader: token.value, expression: text.slice(token.start, tokens[end]?.end ?? token.end) });
      continue;
    }
    if (token.value === 'import' && next?.kind === 'string') { dependencies.push({ specifier: next.value, token: next }); continue; }
    if (token.value === 'require') continue;
    for (let cursor = index + 1; cursor < Math.min(tokens.length, index + 160); cursor++) {
      const item = tokens[cursor];
      if (item.value === ';' || item.value === '=' || item.value === '(' || item.value === 'function' || item.value === 'class') break;
      if (item.value === 'from' && tokens[cursor + 1]?.kind === 'string') { dependencies.push({ specifier: tokens[cursor + 1].value, token: tokens[cursor + 1] }); break; }
    }
  }
  return dependencies;
}
function entities(text) {
  return text.replace(/&#(?:x([a-f\d]+)|(\d+));?/gi, (_, hex, decimal) => {
    const code = parseInt(hex ?? decimal, hex ? 16 : 10); return code <= 0x10ffff ? String.fromCodePoint(code) : '\ufffd';
  });
}

/** Read-only release gate: filenames and facts refer to the actual candidate, not source promises. */
export async function verifyRelease02({ roots = [], bundles = [], manifest, manifestPath, fs = nativeFs,
  maxFileBytes = 64 * 1024 * 1024, maxFiles = 200000, auditedDynamicImports = [], auditedVendorBuildPaths = [], auditedTokenizerVocabulary = [],
  auditedStaticPaths = [], auditedPublicProtocolDefaults = [], staticAssetRoot, vendorAssetRoot, isolateLargeAssets = true } = {}) {
  const issues = [], records = new Map(), scannedRoots = [], seenIssues = new Set();
  const dynamicImportAudit = [], audited = new Map();
  const vendorBuildPathAudit = [], vendorAudits = new Map();
  const staticPathAudit = [], staticAudits = new Map();
  const publicProtocolDefaultAudit = [], publicDefaults = new Map();
  const manifestFile = manifestPath ? path.resolve(manifestPath) : '<manifest>', base = manifestPath ? path.dirname(manifestFile) : process.cwd();
  let manifestText = '', hasManifest = manifest !== undefined || manifestPath !== undefined;
  const componentEvidence = {};
  const issue = (gate, rule, file, message, offset = 0, source = '', match = '') => {
    const location = positions(source)(offset), key = JSON.stringify([rule, file, location.line, location.column, message]);
    if (seenIssues.has(key)) return; seenIssues.add(key);
    issues.push({ gate, rule, file, ...location, message, match });
  };
  if (!Array.isArray(auditedStaticPaths)) issue('secrets', 'STATIC_AUDIT_INPUT', '<static-audit>', '静态路径审计须为显式数组');
  else for (const entry of auditedStaticPaths) {
    try {
      if (!object(entry) || Object.keys(entry).some(key => !['path', 'sha256', 'kind', 'reason', 'ranges'].includes(key))) throw Error('静态审计只接受精确路径/摘要/类别/理由/字节跨度');
      relativeFile(entry.path);
      const approved = STATIC_PATH_AUDIT_INVENTORY_02[entry.path];
      if (typeof staticAssetRoot !== 'string' || !staticAssetRoot || !approved || entry.sha256 !== approved.sha256 || entry.kind !== approved.kind || staticAudits.has(entry.path)) throw Error('须显式ST根与负责人批准的固定库存，不能扩展为任意文件');
      if (typeof entry.reason !== 'string' || !entry.reason.trim() || !Array.isArray(entry.ranges) || entry.ranges.length !== approved.ranges.length) throw Error('审计须有理由和完整固定跨度');
      if (entry.ranges.some((range, index) => !object(range) || Object.keys(range).some(key => !['start', 'end', 'literal'].includes(key)) ||
        range.start !== approved.ranges[index][0] || range.end !== approved.ranges[index][1] || typeof range.literal !== 'string' ||
        Buffer.byteLength(range.literal) !== range.end - range.start)) throw Error('不接受新跨度、错跨度或不符字面量长度');
      staticAudits.set(entry.path, { ...entry, used: new Set() });
    } catch (error) { issue('secrets', 'STATIC_AUDIT_INPUT', '<static-audit>', error.message); }
  }
  if (!Array.isArray(auditedPublicProtocolDefaults)) issue('secrets', 'PUBLIC_DEFAULT_AUDIT_INPUT', '<public-default-audit>', '公开协议默认审计须为显式数组');
  else for (const entry of auditedPublicProtocolDefaults) {
    try {
      const fixed = FTP_PUBLIC_DEFAULT_AUDIT_02;
      if (!object(entry) || Object.keys(entry).some(key => !['path', 'version', 'kind', 'sha256', 'range', 'source', 'reason'].includes(key)) ||
        typeof staticAssetRoot !== 'string' || !staticAssetRoot || ['path', 'version', 'kind', 'sha256', 'source'].some(key => entry[key] !== fixed[key]) ||
        !object(entry.range) || Object.keys(entry.range).some(key => !['start', 'end', 'literal'].includes(key)) ||
        ['start', 'end', 'literal'].some(key => entry.range[key] !== fixed.range[key]) || !entry.reason?.trim() || publicDefaults.has(entry.path))
        throw Error('仅接受同版本公开FTP固定原SHA/默认范围与来源，不允许任意密码或新文件');
      publicDefaults.set(entry.path, { ...entry, verified: false });
    } catch (error) { issue('secrets', 'PUBLIC_DEFAULT_AUDIT_INPUT', '<public-default-audit>', error.message); }
  }
  if (!Array.isArray(auditedVendorBuildPaths)) issue('secrets', 'VENDOR_AUDIT_INPUT', '<vendor-audit>', '供应商审计须为显式数组');
  else for (const entry of auditedVendorBuildPaths) {
    try {
      if (!object(entry) || Object.keys(entry).some(key => !['path', 'sha256', 'paths', 'reason', 'vendor', 'category'].includes(key)) || !['official-electron', 'standard-node'].includes(entry.vendor)) throw Error('仅接受官方Electron/标准Node审计');
      relativeFile(entry.path);
      const patterns = {
        'microsoft-ci': /^C:[\\/]__w[\\/][^\x00-\x1f\ufffd]+$/i,
        'upstream-example': /^(?:C:[\\/]+(?:foo(?:[\\/.`]|$)|node_modules(?:[\\/]|$)|orandea[\\/]+(?:test|impl)[\\/]|abc(?:[\\/`]|$))|file:\/\/(?:\/|tmp\/|localhost\/)|[\s"'=(:]?\/tmp(?:[/'";)]|$))/i,
        'browser-privacy-placeholder': /^C:[\\/]+fakepath[\\/]*$/i,
        'node-upstream-build': /^C:[\\/]ws[\\/](?:deps[\\/]v8[\\/]|out[\\/]Release[\\/]node\.pdb$|\$\(ConfigurationName\)[\\/]obj\.target[\\/]deps[\\/]openssl[\\/]lib[\\/]openssl-modules$)/i,
        'openssl-public-default': /^C:[\\/]Program Files[\\/]Common Files[\\/]SSL$/i,
      };
      if (['node-upstream-build', 'openssl-public-default'].includes(entry.category) && entry.vendor !== 'standard-node') throw Error('Node构建/默认路径只对标准Node资产开放');
      if (typeof entry.reason !== 'string' || /rp[-_ ]?hub|\bsk-[a-z\d_-]{16,}|\bBearer\s+\S{12,}|PRIVATE KEY|\b[A-Za-z]:[\\/]|\b(?:api[_-]?key|password|cookie)\s*[:=]/i.test(entry.reason)) throw Error('审计理由不得包含敏感字面量');
      if (!/^(?:(?:locales\/)?[\w.-]+\.(?:exe|dll|pak|bin|dat)|resources\/app\/runtime\/node\/node\.exe)$/i.test(entry.path) || !/^[a-f\d]{64}$/i.test(entry.sha256 ?? '') || !entry.reason?.trim() || !patterns[entry.category] ||
        !Array.isArray(entry.paths) || !entry.paths.length || entry.paths.some(value => typeof value !== 'string' || /[\x00-\x1f\ufffd]|\bUsers\b|\bAppData\b|rp[-_ ]?hub|sk-[a-z\d_-]{16}/i.test(value) || !patterns[entry.category].test(value))) throw Error('供应商审计须精确资产/摘要/具名批准字面量类别');
      const key = entry.path + '\0' + entry.category;
      if (vendorAudits.has(key)) throw Error('审计资产/类别重复');
      if (!vendorAssetRoot) throw Error('须显式供应纯Electron资产根');
      vendorAudits.set(key, { ...entry, used: new Set() });
    } catch (error) { issue('secrets', 'VENDOR_AUDIT_INPUT', '<vendor-audit>', error.message); }
  }
  if (!Array.isArray(auditedDynamicImports)) issue('source', 'DYNAMIC_AUDIT_INPUT', '<audit>', '动态导入审计必须是显式数组');
  else for (const entry of auditedDynamicImports) {
    try {
      if (!object(entry) || Object.keys(entry).some(key => !['path', 'expression', 'sha256', 'reason'].includes(key))) throw new Error('审计项仅接受path/expression/sha256/reason');
      relativeFile(entry.path);
      if (/[*?\[\]]/.test(entry.path)) throw new Error('审计路径不得包含通配字符');
      if (typeof entry.expression !== 'string' || !entry.expression.startsWith('import(') || !entry.expression.endsWith(')') ||
        typeof entry.sha256 !== 'string' || !/^[a-f\d]{64}$/i.test(entry.sha256) || typeof entry.reason !== 'string' || !entry.reason.trim()) throw new Error('审计项须有完整import表达式、已审文件SHA-256及理由');
      if ([NATIVE_CLI_DYNAMIC_IMPORT_AUDIT_02.path, 'resources/app/product/' + NATIVE_CLI_DYNAMIC_IMPORT_AUDIT_02.path].includes(entry.path) &&
        (entry.sha256.toLowerCase() !== NATIVE_CLI_DYNAMIC_IMPORT_AUDIT_02.sha256 || entry.expression !== NATIVE_CLI_DYNAMIC_IMPORT_AUDIT_02.expression ||
          nativeCliPreconditions.some(condition => !entry.reason.includes(condition))))
        throw new Error('固定CLI审计须绑定负责人批准的摘要、表达式与完整四项父进程前置');
      const key = JSON.stringify([entry.path, entry.expression]);
      if (audited.has(key)) throw new Error('同一路径/表达式不得重复登记');
      audited.set(key, { ...entry, used: false });
    } catch (error) { issue('source', 'DYNAMIC_AUDIT_INPUT', '<audit>', error.message); }
  }
  if (!Array.isArray(roots) || !Array.isArray(bundles) || !Number.isSafeInteger(maxFileBytes) || maxFileBytes < 1 || !Number.isSafeInteger(maxFiles) || maxFiles < 1) {
    issue('inventory', 'INVALID_INPUT', '<input>', 'roots/bundles 必须为数组，扫描预算必须为正整数');
    return { ok: false, scope: 'content-only', filesScanned: 0, issues, components: {} };
  }
  if (manifestPath) {
    try {
      const stat = await fs.lstat(manifestFile);
      if (stat.isSymbolicLink() || !stat.isFile() || stat.size > maxFileBytes) throw new Error('清单不是可审查普通文件');
      manifestText = (await fs.readFile(manifestFile)).toString('utf8');
      const parsed = JSON.parse(manifestText);
      if (manifest !== undefined && JSON.stringify(manifest) !== JSON.stringify(parsed)) throw new Error('清单对象与磁盘内容不一致');
      manifest = parsed;
    } catch (error) { issue('inventory', 'MANIFEST_READ', manifestFile, `清单读取失败：${error.code ?? error.message}`); }
  } else if (manifest !== undefined) {
    try { manifestText = JSON.stringify(manifest, null, 2); } catch { issue('inventory', 'MANIFEST_JSON', manifestFile, '清单必须为无循环 JSON'); }
  }
  async function collect(target, root) {
    target = path.resolve(target);
    try {
      const stat = await fs.lstat(target);
      if (stat.isSymbolicLink()) { issue('inventory', 'SYMLINK', target, '发行输入不得含符号链接'); return; }
      if (stat.isDirectory()) {
        if (testPath(target)) issue('source', 'FORBIDDEN_SOURCE_PATH', target, '发行目录含旧平台独立源码或适配器', 0, '', slash(target));
        const children = await fs.readdir(target);
        for (const child of children.sort()) {
          if (child === '.' || child === '..' || path.basename(child) !== child) { issue('inventory', 'DIRECTORY_ENTRY', target, '文件系统返回非法目录名'); continue; }
          await collect(path.join(target, child), root);
        }
        return;
      }
      if (!stat.isFile()) { issue('inventory', 'SPECIAL_FILE', target, '发行输入不得含特殊文件'); return; }
      if (records.has(target)) return;
      if (records.size >= maxFiles || stat.size > maxFileBytes) { issue('inventory', 'SCAN_LIMIT', target, '发行输入超出扫描预算'); return; }
      records.set(target, { file: target, expectedSize: stat.size, root });
    } catch (error) { issue('inventory', 'INPUT_READ', target, `发行输入读取失败：${error.code ?? error.message}`); }
  }
  const testPath = value => { forbiddenPath.lastIndex = 0; return forbiddenPath.test(slash(value)); };
  for (const root of roots) {
    if (typeof root !== 'string' || !root) { issue('inventory', 'INVALID_ROOT', '<input>', 'roots 只能包含目录路径'); continue; }
    const absolute = path.resolve(root);
    try {
      const stat = await fs.lstat(absolute);
      if (!stat.isDirectory() || stat.isSymbolicLink()) { issue('inventory', 'INVALID_ROOT', absolute, '扫描根必须为非链接目录'); continue; }
      scannedRoots.push(absolute); await collect(absolute, absolute);
    } catch (error) { issue('inventory', 'INPUT_READ', absolute, `扫描根不可读：${error.code ?? error.message}`); }
  }
  const bundleFiles = new Set();
  for (const bundle of bundles) {
    if (typeof bundle !== 'string' || !bundle) { issue('inventory', 'INVALID_BUNDLE', '<input>', 'bundle 必须是客户端文件路径'); continue; }
    const absolute = path.resolve(bundle); bundleFiles.add(absolute); await collect(absolute, null);
    if (!records.has(absolute)) issue('inventory', 'BUNDLE_FILE', absolute, '客户端必须为可读普通文件');
  }
  if (!roots.length && !bundles.length) issue('inventory', 'NO_INPUT', '<input>', '必须显式提供待发行目录或客户端');
  const folded = new Map();
  for (const file of records.keys()) {
    const key = file.toLowerCase(); if (folded.has(key) && folded.get(key) !== file) issue('inventory', 'CASE_COLLISION', file, '发行路径大小写碰撞'); folded.set(key, file);
  }
  const vocabularyAudits = new Map(), tokenizerVocabularyAudit = [];
  if (!Array.isArray(auditedTokenizerVocabulary)) issue('secrets', 'VOCABULARY_AUDIT_INPUT', '<vocabulary-audit>', '词表审计须显式数组');
  else for (const entry of auditedTokenizerVocabulary) {
    try {
      if (!object(entry) || Object.keys(entry).some(key => !['path', 'sha256', 'reason'].includes(key))) throw Error('词表审计只接受path/sha256/reason');
      relativeFile(entry.path);
      if (!/^(?:resources\/app\/runtime\/st\/)?src\/tokenizers\/llama3\.json$/.test(entry.path) || !/^[a-f\d]{64}$/i.test(entry.sha256 ?? '') || !entry.reason?.trim() || vocabularyAudits.has(entry.path)) throw Error('只接受精确已审词表路径与摘要');
      vocabularyAudits.set(entry.path, { ...entry, used: false });
    } catch (error) { issue('secrets', 'VOCABULARY_AUDIT_INPUT', '<vocabulary-audit>', error.message); }
  }
  const scanText = (file, text, tokenScan = true, binary = false, vendorAudit, vocabulary, staticRanges = [], publicDefault) => {
    const tokens = tokenScan ? tokensOf(text) : [];
    const semantic = binary ? { safeCredentials: new Set(), safeSystemPaths: new Set() } : semanticValues(file, text, tokens);
    const vocabularyRanges = vocabulary ? vocabularyTokenRanges(tokens) : [];
    const hit = (pattern, gate, rule, message, redact = false, source = text, offset = 0) => {
      pattern.lastIndex = 0;
      const effectivePattern = binary && pattern === privatePaths ? new RegExp(pattern.source.replace(/^\\b/, '')
        .replaceAll('[^\\s"\'<>]', '[^\\s"\'<>\\x00-\\x1f\\x7f\\ufffd]'), pattern.flags) : pattern;
      for (const found of source.matchAll(effectivePattern)) {
        const pathCandidate = /^C:[\\/]Program$/i.test(found[0].split('\0')[0]) ? /^C:[\\/]Program Files[\\/]Common Files[\\/]SSL/i.exec(source.slice(found.index))?.[0] ?? found[0] : found[0];
        if (pattern === privatePaths && source === text) {
          let candidate = pathCandidate, start = found.index;
          // POSIX matching consumes one boundary character. It is not part of
          // the audited path bytes, and never licenses an adjoining path.
          if (/^[\s"'=(:]\//.test(candidate)) { candidate = candidate.slice(1); start++; }
          candidate = candidate.split(/[\0\x01-\x1f\x7f\ufffd]/u)[0];
          const range = staticRanges.find(range => start >= range.start && start + candidate.length <= range.end);
          if (candidate && range) { range.audit.used.add(range.rangeIndex); continue; }
        }
        if (pattern === privatePaths && (!completePrivatePath(pathCandidate) || (source === text && vocabularyRanges.some(([start, end]) => found.index >= start && found.index < end)))) continue;
        if (pattern === privatePaths && source === text && tokens.some(token => semantic.safeSystemPaths.has(token.start) && found.index >= token.start && found.index < token.end)) continue;
        if (binary && pattern === privatePaths) {
          // Invalid UTF-8 and binary control bytes delimit real strings. A random
          // drive prefix immediately followed by such bytes is not a path token.
          // A real path prefix before the delimiter remains fully checked.
          let candidate = found[0].split('\0')[0];
          if (/^C:[\\/]Program$/i.test(candidate)) candidate = /^C:[\\/]Program Files[\\/]Common Files[\\/]SSL(?=["'\0])/i.exec(source.slice(found.index))?.[0] ?? candidate;
          if (/^[A-Za-z]:\/\//.test(candidate) && /[a-z]/i.test(source[found.index - 1] || '')) continue;
          if (/^file:\/\/[.-]/.test(candidate)) continue;
          if (/^[\r ]\/Private$/.test(candidate) && /^ (?:\/FontInfo|\d+ dict def)/.test(source.slice(found.index + found[0].length))) continue;
          const allowed = vendorAudit?.find(entry => entry.paths.includes(candidate));
          if (allowed) { allowed.used.add(candidate); continue; }
          if (/(?:Users|AppData|private|secret|credential|auth\.json)/i.test(candidate)) {
            issue(gate, rule, file, message, offset + found.index, text, '<redacted>'); continue;
          }
          if (/[\ufffd\x01-\x1f\x7f]/u.test(candidate)) {
            const prefix=candidate.split(/[\ufffd\x01-\x1f\x7f]/u)[0],preceding=source[found.index-1];
            if (/^[A-Za-z]:[\\/][A-Za-z]{3}/.test(prefix) && (!preceding || /[\0\s"'=(:]/.test(preceding))) candidate=prefix;
            else continue;
          }
          if (/^[A-Za-z]:[\\/]+$/.test(candidate)) continue;
          const before = source[found.index - 1];
          if (before && !/[\0\r\n\t\s"'=(:]/.test(before) && !/Users|AppData|private|secret|credential|auth\.json/i.test(candidate)) continue;
          if (/^[A-Za-z]:[\\/][^a-z]+$/i.test(candidate) || /^[A-Za-z]:\/\//.test(candidate)) continue;
          if (/^[\s"'=(:]?\/(?:Private|private)$/.test(candidate)) continue;
          if (/^file:\/\/[.!?,;]*$/.test(candidate)) continue;
        }
        issue(gate, rule, file, message, offset + found.index, text, redact ? '<redacted>' : found[0].slice(0, 200));
      }
    };
    hit(platformName, 'branding', 'FORBIDDEN_BRAND', '发行内容含违禁平台署名');
    hit(forbiddenPath, 'source', 'FORBIDDEN_SOURCE_REFERENCE', '发行内容引用旧平台源码或入口');
    hit(legacyRuntime, 'source', 'FORBIDDEN_RUNTIME', '发行内容含旧平台 runtime ID');
    hit(secretTokens, 'secrets', 'SECRET_TOKEN', '发行内容含疑似密钥或认证 Token', true);
    hit(privatePaths, 'secrets', 'PRIVATE_PATH', '发行内容含本地私有绝对路径', true);
    const attributeValues = /\.(?:html?|svg|xml)$/i.test(file) ? [...text.matchAll(/\b[\w:-]+\s*=\s*(["'])([^"']*)\1/g)].map(match => [match.index + match[0].indexOf(match[1]) + 1, match.index + match[0].length - 1]) : [];
    for (const found of tokenScan ? [] : text.matchAll(credentialLiteral)) {
      if (attributeValues.some(([start,end])=>found.index>=start&&found.index<end)) continue;
      if (binary && !found[2].split('\0')[0]) continue;
      if (binary && nativeDiagnosticArgument(text, found)) continue;
      if (!actualCredential(found[2])) continue;
      issue('secrets', 'CREDENTIAL_LITERAL', file, '发行内容含认证字段字面值', found.index, text, found[0].replace(found[2], '<redacted>'));
    }
    let lineOffset = 0;
    const entityLines = binary ? [...text.matchAll(/&#(?:x[a-f\d]+|\d+);?/gi)].map(match => ({
      text: text.slice(Math.max(0, match.index - 128), match.index + 256), offset: Math.max(0, match.index - 128),
    })) : text.split('\n').map(line => { const row = { text: line, offset: lineOffset }; lineOffset += line.length + 1; return row; });
    for (const { text: line, offset: currentOffset } of entityLines) {
      const decodedLine = entities(line);
      if (decodedLine !== line) {
        platformName.lastIndex = 0;
        for (const found of decodedLine.matchAll(platformName)) issue('branding', 'ENCODED_BRAND', file,
          'HTML 转义中含违禁平台署名', currentOffset, text, found[0]);
      }
    }
    for (let index = 0; index < tokens.length; index++) {
      const token = tokens[index]; if (!['string', 'template'].includes(token.kind)) continue;
      let value = token.value;
      // Fold only explicit adjacent literal concatenation; never evaluate user code.
      let cursor = index;
      while (tokens[cursor + 1]?.value === '+' && tokens[cursor + 2]?.kind === 'string') { value += tokens[cursor + 2].value; cursor += 2; }
      if (value !== token.raw || cursor !== index) {
        for (const [pattern, gate, rule, message, redact] of [
          [platformName, 'branding', 'ENCODED_BRAND', '转义或常量拼接中含违禁平台署名', false],
          [forbiddenPath, 'source', 'ENCODED_SOURCE', '转义或常量拼接中含旧平台源码入口', false],
          [secretTokens, 'secrets', 'ENCODED_SECRET', '转义字符串中含认证 Token', true],
          [privatePaths, 'secrets', 'ENCODED_PRIVATE_PATH', '转义字符串中含本地私有路径', true],
          [uncPaths, 'secrets', 'ENCODED_PRIVATE_PATH', '转义字符串中含本地 UNC 路径', true],
        ]) { pattern.lastIndex = 0; const found = pattern.exec(pattern === forbiddenPath ? slash(value) : value); if (found && (![privatePaths,uncPaths].includes(pattern) || completePrivatePath(found[0]) && !semantic.safeSystemPaths.has(token.start) && !vocabularyRanges.some(([start,end])=>token.start>=start&&token.start<end))) issue(gate, rule, file, message, token.start, text, redact ? '<redacted>' : found[0]); }
      }
      const previous = tokens[index - 1], key = tokens[index - 2];
      if (value === 'rph' && [':', '='].includes(previous?.value) && key?.value === 'runtimeId')
        issue('source', 'FORBIDDEN_RUNTIME', file, '发行内容含旧平台 runtime ID', token.start, text, 'runtimeId=<retired>');
      const credentialValue = token.kind === 'template' ? authenticationTemplate(token, key?.value ?? '') : value;
      let dynamicEnd = index + 3;
      while (['.', '?.'].includes(tokens[dynamicEnd]?.value) && tokens[dynamicEnd + 1]?.kind === 'word') dynamicEnd += 2;
      const dynamicScheme = /^authorization$/i.test(key?.value ?? '') && cursor === index && /^[A-Za-z][A-Za-z0-9._-]*\s+$/.test(value) &&
        tokens[index + 1]?.value === '+' && tokens[index + 2]?.kind === 'word' && !['true', 'false', 'null', 'undefined'].includes(tokens[index + 2].value) &&
        (!tokens[dynamicEnd] || [';', ',', '}', ')'].includes(tokens[dynamicEnd].value));
      if ([":", "="].includes(previous?.value) && credentialKey.test(key?.value ?? '') && ['word', 'string'].includes(key?.kind) && actualCredential(credentialValue) &&
        !(cursor === index && (semantic.safeCredentials.has(token.start) || publicDefault?.start === token.start && publicDefault.end === token.end && key?.value === 'password')) && !dynamicScheme)
        issue('secrets', key.value !== key.raw || value !== token.raw ? 'ENCODED_CREDENTIAL' : 'CREDENTIAL_LITERAL', file, '认证字段实际非空字面值', token.start, text, '<redacted>');
      if (value.toLowerCase() === 'rph' && tokens.some(item => item.kind === 'string' && ['node:child_process', 'child_process'].includes(item.value))) {
        let start = index;
        while (start > 0 && ![';', '{', '}'].includes(tokens[start - 1].value)) start--;
        if (tokens.slice(start, index).some(item => ['spawn', 'fork', 'exec', 'execFile', 'spawnSync', 'execFileSync'].includes(item.value)))
          issue('source', 'FORBIDDEN_SUBPROCESS', file, '子进程启动调用指向旧平台', token.start, text, '<retired-process>');
      }
    }
    return tokens;
  };
  if (manifestText) scanText(manifestFile, manifestText);
  if (Array.isArray(auditedDynamicImports)) {
    try { scanText('<audit>', JSON.stringify(auditedDynamicImports)); }
    catch { issue('source', 'DYNAMIC_AUDIT_INPUT', '<audit>', '审计输入必须是无循环JSON'); }
    // Unsafe audit text must never reach a successful report's exemption list.
    if (issues.some(item => item.file === '<audit>')) audited.clear();
  }
  if (Array.isArray(auditedTokenizerVocabulary)) {
    try { scanText('<vocabulary-audit>', JSON.stringify(auditedTokenizerVocabulary)); }
    catch { issue('secrets','VOCABULARY_AUDIT_INPUT','<vocabulary-audit>','词表审计须无循环JSON'); }
    if (issues.some(item=>item.file==='<vocabulary-audit>')) vocabularyAudits.clear();
  }
  // Path literals are the explicitly approved payload; scan every other audit
  // field and the literals' secrets/branding without treating paths as credentials.
  for (const entry of staticAudits.values()) {
    scanText('<static-audit>', JSON.stringify({ path: entry.path, kind: entry.kind, sha256: entry.sha256, reason: entry.reason }));
    for (const range of entry.ranges) {
      for (const [pattern, rule] of [[platformName, 'FORBIDDEN_BRAND'], [secretTokens, 'SECRET_TOKEN'], [credentialLiteral, 'CREDENTIAL_LITERAL']]) {
        pattern.lastIndex = 0;
        if (pattern.test(range.literal)) issue(rule === 'FORBIDDEN_BRAND' ? 'branding' : 'secrets', rule, '<static-audit>', '静态审计不得携带署名或凭据', 0, '', '<redacted>');
      }
    }
  }
  if (issues.some(item => item.file === '<static-audit>')) staticAudits.clear();
  for (const entry of publicDefaults.values()) {
    scanText('<public-default-audit>', JSON.stringify(entry));
    scanText('<public-default-audit>', entry.reason, false);
  }
  if (issues.some(item => item.file === '<public-default-audit>')) publicDefaults.clear();
  for (const record of records.values()) {
    if (record.file === manifestFile) continue;
    if (testPath(record.root ? slash(path.relative(record.root,record.file)) : record.file)) issue('source','FORBIDDEN_SOURCE_PATH',record.file,'发行路径包含旧平台源码或适配器');
    if (isolateLargeAssets && fs === nativeFs && record.expectedSize > 16 * 1024 * 1024 && !sourceFile.test(record.file)) {
      const relative = vendorAssetRoot ? slash(path.relative(path.resolve(vendorAssetRoot), record.file)) : '';
      const entries = [...vendorAudits.values()].filter(entry => entry.path === relative);
      const script = "const {verifyRelease02}=await import(process.argv[1]);console.log(JSON.stringify(await verifyRelease02(JSON.parse(process.argv[2]))));";
      try {
        const {stdout} = await promisify(execFile)(process.execPath,['--input-type=module','-e',script,import.meta.url,JSON.stringify({bundles:[record.file],maxFileBytes,isolateLargeAssets:false,vendorAssetRoot,auditedVendorBuildPaths:entries.map(({used,...entry})=>entry)})],{windowsHide:true,maxBuffer:8*1024*1024});
        const result=JSON.parse(stdout);issues.push(...result.issues);
        for(const auditedEntry of result.vendorBuildPathAudit??[])for(const entry of entries)if(entry.category===auditedEntry.category)for(const literal of auditedEntry.paths)entry.used.add(literal);
        const digest=createHash('sha256'),handle=await fs.open(record.file,'r'),buffer=Buffer.alloc(1024*1024);let size=0;
        try{while(true){const {bytesRead}=await handle.read(buffer,0,buffer.length,null);if(!bytesRead)break;digest.update(buffer.subarray(0,bytesRead));size+=bytesRead;}}finally{await handle.close();}
        record.size=size;record.digest=digest.digest('hex');record.text='';record.tokens=[];
        if(size!==record.expectedSize)issue('inventory','CHANGED_INPUT',record.file,'隔离扫描期间文件大小改变');
        continue;
      }catch(error){issue('inventory','INPUT_READ',record.file,'隔离资产扫描失败：'+(error.code??'SCAN_FAILED'));record.bytes=Buffer.alloc(0);}
    }
    try {
      record.bytes = Buffer.from(await fs.readFile(record.file));
      if (record.bytes.length > maxFileBytes || record.bytes.length !== record.expectedSize) { issue('inventory', 'CHANGED_INPUT', record.file, '扫描期间文件大小改变或超限'); record.bytes = Buffer.alloc(0); }
    } catch (error) { issue('inventory', 'INPUT_READ', record.file, '发行读取失败：' + (error.code ?? 'READ_FAILED')); record.bytes = Buffer.alloc(0); }
    const relativeName = slash(record.root ? path.relative(record.root, record.file) : path.basename(record.file));
    if (testPath(relativeName)) issue('source', 'FORBIDDEN_SOURCE_PATH', record.file, '发行文件为旧平台源码、适配器或启动器', 0, '', relativeName);
    platformName.lastIndex = 0;
    const branded = platformName.exec(relativeName); if (branded) issue('branding', 'FORBIDDEN_FILENAME', record.file, '发行文件名含违禁平台署名', 0, '', branded[0]);
    if (archives.test(record.file)) issue('inventory', 'UNEXPANDED_ARCHIVE', record.file, '必须先展开发行容器再核全包清单');
    if (/^(?:auth|secrets|credentials)\.(?:json|ya?ml|toml|ini)$|^\.env(?:\.|$)/i.test(path.basename(record.file)))
      issue('secrets', 'CREDENTIAL_FILE', record.file, '发行包含本地认证配置文件');
    const vendorRelative = vendorAssetRoot ? slash(path.relative(path.resolve(vendorAssetRoot), record.file)) : '';
    let vendorAudit = [...vendorAudits.values()].filter(entry => entry.path === vendorRelative);
    if (vendorAudit.length && vendorAudit.some(entry => entry.sha256.toLowerCase() !== sha256(record.bytes))) { issue('secrets', 'VENDOR_AUDIT_MISMATCH', record.file, '官方资产与已审整文件摘要不一致'); vendorAudit = []; }
    const staticRelative = staticAssetRoot ? slash(path.relative(path.resolve(staticAssetRoot), record.file)) : '';
    const defaultAudit = publicDefaults.get(staticRelative); let publicDefault;
    if (defaultAudit) {
      if (sha256(record.bytes) !== defaultAudit.sha256 || !record.bytes.subarray(defaultAudit.range.start, defaultAudit.range.end).equals(Buffer.from(defaultAudit.range.literal)))
        issue('secrets', 'PUBLIC_DEFAULT_AUDIT_MISMATCH', record.file, '公开FTP原字节或范围改变，须重新审核');
      else {
        defaultAudit.verified = true;
        publicDefault = { start: record.bytes.subarray(0, defaultAudit.range.start).toString('utf8').length,
          end: record.bytes.subarray(0, defaultAudit.range.end).toString('utf8').length };
        publicProtocolDefaultAudit.push({ path: defaultAudit.path, version: defaultAudit.version, kind: defaultAudit.kind, sha256: defaultAudit.sha256,
          range: defaultAudit.range, source: defaultAudit.source, reason: defaultAudit.reason });
      }
    }
    let staticAudit = staticAudits.get(staticRelative);
    if (staticAudit) {
      const text = record.bytes.toString('utf8'), comments = staticAudit.kind === 'upstream-documentation-comment' ? tokensOf(text).comments : [];
      if (sha256(record.bytes) !== staticAudit.sha256 || staticAudit.ranges.some(range =>
        !record.bytes.subarray(range.start, range.end).equals(Buffer.from(range.literal)) ||
        staticAudit.kind === 'upstream-documentation-comment' && !comments.some(([start, end]) =>
          range.start >= Buffer.byteLength(text.slice(0, start)) && range.end <= Buffer.byteLength(text.slice(0, end))))) {
        issue('secrets', 'STATIC_AUDIT_MISMATCH', record.file, '原库存字节、具名字面量或comment语境改变'); staticAudit = undefined;
      } else staticAudit.verified = true;
    }
    const rangesFor = (bytes, offset = 0, encoding = 'utf8') => staticAudit ? staticAudit.ranges.flatMap((range, rangeIndex) => {
      if (range.start < offset || range.end > offset + bytes.length) return [];
      if (encoding !== 'utf8' && (range.start - offset) % 2) return [];
      const start = bytes.subarray(0, range.start - offset).toString(encoding).length;
      const end = bytes.subarray(0, range.end - offset).toString(encoding).length;
      return [{ start, end, audit: staticAudit, rangeIndex }];
    }) : [];
    const chunked = !sourceFile.test(record.file) && record.bytes.includes(0);
    if (chunked) {
      // Full coverage with an overlap larger than any supported credential/path
      // literal; never materialize three whole executable-sized strings.
      const step = 1024 * 1024, overlap = 8192;
      for (let offset = 0; offset < record.bytes.length; offset += step) {
        const begin = Math.max(0, offset - overlap), bytes = record.bytes.subarray(begin, Math.min(record.bytes.length, offset + step));
        scanText(record.file, bytes.toString('utf8'), false, true, vendorAudit, undefined, rangesFor(bytes, begin));
        scanText(record.file, utf16(bytes), false, true, vendorAudit);
        scanText(record.file, utf16(bytes.subarray(1)), false, true, vendorAudit);
      }
      record.text = ''; record.tokens = [];
    } else {
      record.text = record.bytes.toString('utf8');
      const binary = record.bytes.includes(0) || !isUtf8(record.bytes);
      const vocabRelative = slash(path.relative(hasManifest ? base : record.root ?? path.dirname(record.file), record.file));
      const vocabAudit = vocabularyAudits.get(vocabRelative); let vocabulary;
      if (vocabAudit) {
        try {
          if (vocabAudit.sha256.toLowerCase() !== sha256(record.bytes)) throw Error('已审词表字节变化');
          const parsed = JSON.parse(record.text);
          if (!object(parsed.model?.vocab) || !Array.isArray(parsed.model?.merges) || !Object.values(parsed.model.vocab).every(Number.isInteger) || !parsed.model.merges.every(value => typeof value === 'string')) throw Error('不是标准词表结构');
          vocabulary = new Set([...Object.keys(parsed.model.vocab), ...parsed.model.merges]); vocabAudit.used = true;
          tokenizerVocabularyAudit.push({ path: vocabRelative, sha256: vocabAudit.sha256, reason: vocabAudit.reason });
        } catch (error) { issue('secrets', 'VOCABULARY_AUDIT_MISMATCH', record.file, error.message); }
      }
      record.tokens = scanText(record.file, record.text, sourceFile.test(record.file) || /\.(?:json|map)$/i.test(record.file), binary, vendorAudit, vocabulary, rangesFor(record.bytes), publicDefault);
      if (record.bytes.includes(0)) {
        scanText(record.file, utf16(record.bytes), false, true, vendorAudit);
        scanText(record.file, utf16(record.bytes.subarray(1)), false, true, vendorAudit);
      }
    }
    if (!sourceFile.test(record.file)) {
      record.digest = sha256(record.bytes); record.size = record.bytes.length;
      record.bytes = undefined; record.text = ''; record.tokens = [];
    }
    if (chunked && typeof globalThis.gc === 'function') globalThis.gc();
  }

  const electronEntry = manifest?.packages?.electron;
  const electronProvidedByRuntime = manifest?.product?.kind === 'source-candidate' && electronEntry === 'electron.exe';
  const electronConsumers = /(?:^|\/)(?:packages\/desktop-release\/author-panel-runtime\/(?:main|primary-preload|guest-preload)\.cjs|resources\/app\/main\.cjs)$|^(?:resources\/app\/product\/)?packages\/desktop-release\/author-panel-runtime\/candidate-confirm-preload\.cjs$/;
  const declared = new Map(), manifestIssue = (rule, message, needle = '') => {
    const offset = needle ? Math.max(0, manifestText.indexOf(needle)) : 0;
    issue('inventory', rule, manifestFile, message, offset, manifestText, needle);
  };
  if (hasManifest) {
    if (!object(manifest) || manifest.format !== FORMAT || !/^0\.2(?:\.|$)/.test(manifest.product?.version ?? '')) manifestIssue('MANIFEST_FORMAT', '必须供应 0.2 完整发行清单');
    if (!Array.isArray(manifest?.runtimeIds) || manifest.runtimeIds.length !== 3 || new Set(manifest.runtimeIds).size !== 3 || runtimeIds.some(id => !manifest.runtimeIds.includes(id)))
      manifestIssue('MISSING_RUNTIME', '发行清单必须完整登记三套基础运行系统', 'runtimeIds');
    if (!Array.isArray(manifest?.extensionSlots) || !manifest.extensionSlots.some(slot => object(slot) && slot.id === 'social-group-chat' && typeof slot.enabled === 'boolean'))
      manifestIssue('MISSING_EXTENSION_SLOT', '发行清单必须明确登记开放扩展插槽', 'extensionSlots');
    if (!scannedRoots.length) manifestIssue('MISSING_ROOT', '整包验收必须供应实际待打包根目录');
    if (!Array.isArray(manifest?.files) || !manifest.files.length) manifestIssue('MISSING_INVENTORY', '发行清单缺少完整文件库存', 'files');
    else for (const entry of manifest.files) {
      try {
        if (!object(entry)) throw new Error('文件库存项必须含 path、size、sha256');
        const name = relativeFile(entry.path), absolute = path.resolve(base, ...name.split('/'));
        if (!scannedRoots.some(root => inside(root, absolute))) throw new Error('清单文件不在实际发行根目录内');
        if (declared.has(name.toLowerCase())) throw new Error('清单存在重复或大小写碰撞路径');
        declared.set(name.toLowerCase(), { ...entry, absolute });
        const record = records.get(absolute);
        if (!record) { manifestIssue('MISSING_FILE', '清单声明文件不存在或不可审查', name); continue; }
        if (!Number.isSafeInteger(entry.size) || entry.size < 0 || typeof entry.sha256 !== 'string' || !/^[a-f\d]{64}$/i.test(entry.sha256)) {
          manifestIssue('MISSING_CHECKSUM', '每个发行文件必须含字节数与 SHA-256', name); continue;
        }
        if (entry.size !== (record.size ?? record.bytes.length) || entry.sha256.toLowerCase() !== (record.digest ?? sha256(record.bytes))) manifestIssue('FILE_INTEGRITY', '实际发行文件与清单校验和或大小不一致', name);
      } catch (error) { manifestIssue('INVENTORY_PATH', error.message, entry?.path ?? ''); }
    }
    if (manifest?.packages !== undefined && !object(manifest.packages)) manifestIssue('PACKAGE_INVENTORY', 'packages 必须为固定依赖入口映射', 'packages');
    else for (const [specifier, name] of Object.entries(manifest?.packages ?? {})) {
      try {
        relativeFile(name); const entry = declared.get(name.toLowerCase());
        // 源码候选声明由后继 Electron 合装供应的固定运行入口；最终安装库存必须包含该 EXE。
        if (specifier === 'electron' && electronProvidedByRuntime && !entry) continue;
        if (!entry || entry.path !== name || !records.has(entry.absolute)) throw new Error('bare package 固定入口不在完整发行库存中');
      } catch (error) { manifestIssue('PACKAGE_INVENTORY', error.message, typeof name === 'string' ? name : specifier); }
    }
    for (const item of declared.values()) {
      if (!['scripts/verify-02-release-compliance.mjs', 'resources/app/product/scripts/verify-02-release-compliance.mjs'].includes(item.path)) continue;
      const index = slash(path.join(path.dirname(item.path), indexFromVerifier));
      const entry = declared.get(index.toLowerCase());
      if (entry?.path !== index || !entry.size) manifestIssue('LICENSE_INDEX_MISSING', '正式发行缺少第三方许可索引', index);
    }
    const notices = new Set();
    // Older source candidates can carry this module without the LWN catalog.
    for (const prefix of ['', 'resources/app/product/']) {
      const parser = prefix + DISPLAY_PARSERS_BASE;
      if (declared.has(parser + '.mjs')) notices.add(parser + '.LICENSE');
    }
    if (manifest?.product?.livingWorld === 'lwn/v1') {
      const prefix = declared.has('resources/app/product/assets/rph-0.2/client.js') ? 'resources/app/product/' : '';
      for (const name of RELEASE_02_NOTICES) notices.add(prefix + name);
      if (['portable-electron', 'per-user-installed'].includes(manifest.product.kind)) {
        for (const name of ['LICENSE', 'LICENSES.chromium.html', 'resources/app/runtime/node/LICENSE']) notices.add(name);
      }
    }
    for (const expected of notices) {
      const row = declared.get(expected.toLowerCase());
      if (row?.path !== expected || !row.size) manifestIssue('LICENSE_NOTICE_MISSING', '发行库存缺少产品或组件许可正文：' + expected);
    }
    const absoluteDeclared = new Set([...declared.values()].map(entry => entry.absolute));
    for (const record of records.values()) {
      if (record.root && record.file !== manifestFile && !absoluteDeclared.has(record.file)) issue('inventory', 'UNLISTED_FILE', record.file, '待发行根目录含清单外文件');
    }
    for (const id of RELEASE_02_COMPONENT_IDS) {
      const files = manifest?.components?.[id];
      if (!Array.isArray(files) || !files.length) { manifestIssue('MISSING_COMPONENT', `缺少完整组件：${id}`, id); continue; }
      const evidence = [];
      for (const file of files) {
        try {
          relativeFile(file); const entry = declared.get(file.toLowerCase());
          if (!entry || entry.path !== file || !records.has(entry.absolute) || !componentRules[id].test(file) || !sourceFile.test(file))
            throw new Error(`组件 ${id} 未绑定其真实发行模块`);
          evidence.push(file);
        } catch (error) { manifestIssue('COMPONENT_BINDING', error.message, typeof file === 'string' ? file : id); }
      }
      if (evidence.length) componentEvidence[id] = evidence;
    }
    if (!Array.isArray(manifest?.bundles) || !manifest.bundles.length) manifestIssue('MISSING_BUNDLE', '清单必须登记客户端 bundle', 'bundles');
    else for (const name of manifest.bundles) {
      try {
        relativeFile(name); const entry = declared.get(name.toLowerCase());
        if (!entry || !bundleFiles.has(entry.absolute) || !records.has(entry.absolute)) throw new Error('清单客户端必须以 --bundle 明确扫描');
      } catch (error) { manifestIssue('BUNDLE_BINDING', error.message, typeof name === 'string' ? name : 'bundles'); }
    }
    if (!Array.isArray(manifest?.entries) || !manifest.entries.length) manifestIssue('MISSING_ENTRY', '清单必须登记实际宿主静态入口', 'entries');
    else for (const name of manifest.entries) {
      try {
        relativeFile(name); const entry = declared.get(name.toLowerCase());
        if (!entry || !records.has(entry.absolute) || !sourceFile.test(name)) throw new Error('宿主入口未在发行库存中');
      } catch (error) { manifestIssue('ENTRY_BINDING', error.message, typeof name === 'string' ? name : 'entries'); }
    }
  }
  const dependenciesSeen = new Set();
  async function graph(file) {
    if (dependenciesSeen.has(file) || bundleFiles.has(file)) return; dependenciesSeen.add(file);
    const record = records.get(file); if (!record || !sourceFile.test(file)) return;
    for (const dependency of importsOf(record.tokens, record.text)) {
      const specifier = dependency.specifier;
      const graphIssue = (rule, message) => issue('source', rule, file, message, dependency.token.start, record.text, specifier ?? '<computed>');
      if (specifier === null) {
        const relativeName = slash(path.relative(hasManifest ? base : record.root ?? base, file));
        const audit = dependency.loader === 'import' ? audited.get(JSON.stringify([relativeName, dependency.expression])) : undefined;
        if (audit && !audit.used && audit.sha256.toLowerCase() === sha256(record.bytes)) {
          audit.used = true;
          dynamicImportAudit.push({ path: relativeName, ...positions(record.text)(dependency.token.start), expression: dependency.expression,
            sha256: audit.sha256.toLowerCase(), reason: audit.reason });
        } else {
          graphIssue('UNRESOLVED_DYNAMIC_IMPORT', '计算式动态依赖未与精确文件审计匹配，不能获得静态闭包验收');
          if (audit) graphIssue('DYNAMIC_AUDIT_MISMATCH', '已审文件字节改变或同一审计被重复使用');
        }
        continue;
      }
      if (testPath(specifier)) { graphIssue('FORBIDDEN_IMPORT', '静态依赖图包含旧平台源码或入口'); continue; }
      if (nodeBuiltins.has(specifier.replace(/^node:/, ''))) continue;
      let target;
      if (specifier.startsWith('.')) target = path.resolve(path.dirname(file), specifier);
      else if (/^[a-z]:|^\/|^file:/i.test(specifier)) { graphIssue('ABSOLUTE_IMPORT', '发行依赖不能指向本地绝对路径'); continue; }
      else {
        const mapped = manifest?.packages?.[specifier];
        if (typeof mapped !== 'string') { graphIssue('UNDECLARED_PACKAGE', 'bare package 缺少清单内固定入口'); continue; }
        if (specifier === 'electron') {
          const relativeName = slash(path.relative(base, file));
          if (!electronConsumers.test(relativeName)) { graphIssue('RUNTIME_PACKAGE_CONSUMER', 'Electron 内建模块只能由已声明 Electron main/preload 消费'); continue; }
          if (electronProvidedByRuntime && !declared.has(mapped.toLowerCase())) continue;
        }
        try { relativeFile(mapped); target = path.resolve(base, mapped); } catch { graphIssue('PACKAGE_PATH', 'bare package 入口路径无效'); continue; }
      }
      if (!scannedRoots.some(root => inside(root, target))) { graphIssue('IMPORT_OUTSIDE_ROOT', '静态依赖越出实际发行根目录'); continue; }
      if (!records.has(target)) { graphIssue('MISSING_IMPORT', '静态依赖文件未包含在实际发行输入'); continue; }
      await graph(target);
    }
  }
  // Entire host source inventory is reviewed, not only the happy-path entry chain.
  for (const file of records.keys()) if (sourceFile.test(file) && !bundleFiles.has(file)) await graph(file);
  for (const entry of audited.values()) if (!entry.used) issue('source', 'DYNAMIC_AUDIT_UNUSED', '<audit>', '审计项未匹配实际库存中的同一路径/表达式/文件字节');
  for (const entry of vendorAudits.values()) {
    if (entry.paths.some(value => !entry.used.has(value))) issue('secrets', 'VENDOR_AUDIT_UNUSED', '<vendor-audit>', '供应商审计未逐字匹配实际资产内容');
    if (entry.used.size) vendorBuildPathAudit.push({ path: entry.path, sha256: entry.sha256, vendor: entry.vendor, category: entry.category, paths: [...entry.used], reason: entry.reason });
  }
  for (const entry of vocabularyAudits.values()) if (!entry.used) issue('secrets', 'VOCABULARY_AUDIT_UNUSED', '<vocabulary-audit>', '词表审计未匹配实际精确文件');
  for (const entry of staticAudits.values()) {
    if (!entry.verified) issue('secrets', 'STATIC_AUDIT_UNUSED', '<static-audit>', '静态审计未逐项匹配实际库存路径跨度');
    if (entry.verified) staticPathAudit.push({ path: entry.path, kind: entry.kind, sha256: entry.sha256, reason: entry.reason,
      ranges: entry.ranges, suppressedRangeIndices: [...entry.used] });
  }
  for (const entry of publicDefaults.values()) if (!entry.verified) issue('secrets', 'PUBLIC_DEFAULT_AUDIT_UNUSED', '<public-default-audit>', '公开默认审计未匹配实际原库存');
  issues.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.column - b.column || a.rule.localeCompare(b.rule));
  return { ok: issues.length === 0, scope: hasManifest ? 'release' : 'content-only', filesScanned: records.size,
    issues, components: componentEvidence, dynamicImportAudit, vendorBuildPathAudit, tokenizerVocabularyAudit, staticPathAudit, publicProtocolDefaultAudit };
}

export function formatComplianceReport(result) {
  const lines = [`${result.ok ? 'PASS' : 'FAIL'} 0.2 compliance scope=${result.scope} files=${result.filesScanned} issues=${result.issues.length}`];
  for (const issue of result.issues) lines.push(`${issue.file}:${issue.line}:${issue.column} [${issue.gate}/${issue.rule}] ${issue.message}${issue.match ? ' | ' + issue.match : ''}`);
  for (const entry of result.dynamicImportAudit ?? []) lines.push(`${entry.path}:${entry.line}:${entry.column} [source/AUDITED_DYNAMIC_IMPORT] ${entry.reason} | sha256=${entry.sha256}`);
  return lines.join('\n');
}
export async function runComplianceCli(argv, { fs = nativeFs, stdout = value => console.log(value), stderr = value => console.error(value) } = {}) {
  const options = { roots: [], bundles: [], fs };
  try {
    for (let index = 0; index < argv.length; index++) {
      const argument = argv[index];
      if (argument === '--help') { stdout('node scripts/verify-02-release-compliance.mjs --bundle <client.js> --roots <stage[,stage2]> --manifest <release-02.json> [--audited-dynamic-imports <audit.json>] [--audited-static-paths <audit.json> --static-asset-root <st-root>] [--audited-public-protocol-defaults <audit.json>] [--json]'); return 0; }
      if (argument === '--json') { options.json = true; continue; }
      if (!['--bundle', '--roots', '--manifest', '--audited-dynamic-imports', '--audited-vendor-build-paths', '--audited-tokenizer-vocabulary', '--audited-static-paths', '--audited-public-protocol-defaults', '--static-asset-root', '--vendor-asset-root', '--max-file-bytes'].includes(argument) || !argv[index + 1] || argv[index + 1].startsWith('--')) throw new Error(`参数无效：${argument}`);
      const value = argv[++index];
      if (argument === '--bundle') options.bundles.push(value);
      if (argument === '--roots') options.roots.push(...value.split(',').filter(Boolean));
      if (argument === '--manifest') { if (options.manifestPath) throw new Error('--manifest 不可重复'); options.manifestPath = value; }
      if (argument === '--vendor-asset-root') { if (options.vendorAssetRoot) throw Error('重复资产根'); options.vendorAssetRoot = value; }
      if (argument === '--static-asset-root') { if (options.staticAssetRoot) throw Error('重复静态资产根'); options.staticAssetRoot = value; }
      if (argument === '--max-file-bytes') options.maxFileBytes = Number(value);
      if (argument === '--audited-static-paths') {
        if (options.auditedStaticPaths) throw Error('重复静态路径审计');
        const stat = await fs.lstat(path.resolve(value)); if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 1024 * 1024) throw Error('静态审计须有界普通JSON');
        options.auditedStaticPaths = JSON.parse((await fs.readFile(path.resolve(value))).toString('utf8'));
      }
      if (argument === '--audited-public-protocol-defaults') {
        if (options.auditedPublicProtocolDefaults) throw Error('重复公开默认审计');
        const stat = await fs.lstat(path.resolve(value)); if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 1024 * 1024) throw Error('公开默认审计须有界普通JSON');
        options.auditedPublicProtocolDefaults = JSON.parse((await fs.readFile(path.resolve(value))).toString('utf8'));
      }
      if (argument === '--audited-tokenizer-vocabulary') {
        if (options.auditedTokenizerVocabulary) throw Error('重复词表审计');
        const stat = await fs.lstat(path.resolve(value)); if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 1024 * 1024) throw Error('词表审计须有界普通JSON');
        options.auditedTokenizerVocabulary = JSON.parse((await fs.readFile(path.resolve(value))).toString('utf8'));
      }
      if (argument === '--audited-vendor-build-paths') {
        if (options.auditedVendorBuildPaths) throw Error('重复供应商审计');
        const stat = await fs.lstat(path.resolve(value)); if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 1024 * 1024) throw Error('供应商审计须有界普通JSON');
        options.auditedVendorBuildPaths = JSON.parse((await fs.readFile(path.resolve(value))).toString('utf8'));
      }
      if (argument === '--audited-dynamic-imports') {
        if (options.auditedDynamicImports) throw new Error('--audited-dynamic-imports 不可重复');
        const stat = await fs.lstat(path.resolve(value));
        if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 1024 * 1024) throw new Error('审计文件须为普通有界JSON文件');
        options.auditedDynamicImports = JSON.parse((await fs.readFile(path.resolve(value))).toString('utf8'));
      }
    }
    const result = await verifyRelease02(options); stdout(options.json ? JSON.stringify(result, null, 2) : formatComplianceReport(result)); return result.ok ? 0 : 1;
  } catch (error) { stderr(`FAIL 0.2 compliance [input] ${error.code ?? error.message}`); return 2; }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = await runComplianceCli(process.argv.slice(2));
