import { deflateRawSync, crc32, inflateSync } from 'node:zlib';
import { PORTABLE_ZIP_LIMITS, limitsFor, readZip, readSafeZip, relativeId, snapshotPath, utf8 } from './safe-zip-reader.mjs';
export { PORTABLE_ZIP_LIMITS, readSafeZip };
import { createHash } from 'node:crypto';
import * as nativeFs from 'node:fs/promises';
import path from 'node:path';
import { mapCleanRoomCard } from './clean-room-card-mapper.mjs';
import { resolveExternalWorldbooks } from './external-worldbooks.mjs';
import { workIdentityFields, memoryIdentityFields, authorScriptSyntax } from './portable-game-identity.mjs';
import { restorePortableLivingSession as restoreLiving } from './portable-game-identity.mjs';
import { buildPortableStWork, validateStAssetBinding, ST_RESOURCE_PATH, stFilename, stRelative } from './portable-st-native.mjs';
import { importOriginalCardPng } from '../runtime-adapters/native-editing/original-card-codec.mjs';
import { checkStFixedRuntimeDependency } from '../runtime-adapters/sillytavern/fixed-runtime-dependency.mjs';
export { createPortableGameSession, PORTABLE_GAME_SESSION_FORMAT } from './portable-game-identity.mjs';
export const createPortableStWork = buildPortableStWork;

export function restorePortableLivingSession(session, targets) {
  const work = normalizeWork({ id: session?.nativeSave?.surface?.work?.id, card: session?.nativeSave?.surface?.work,
    sessions: [session] });
  assertSafe(work, [], workIdentityFields(work));
  return restoreLiving(session, targets);
}

const fail = (code, message) => Object.assign(new Error(message), { code });
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const jsonBytes = value => Buffer.from(JSON.stringify(value), 'utf8');
const checksum = bytes => createHash('sha256').update(bytes).digest('hex');
const clone = value => structuredClone(value);
const FORMAT = 'portable-work-backup/v1';
const MEMORY_FORMAT = 'unified-memory-sqlite-snapshot/v1';
const TABLES = ['memory_archive_entries', 'memory_archive_edits'];
function workId(value) {
  relativeId(value);
  if (value.includes('/') || value.length > 100) throw fail('BACKUP_STRUCTURE', '作品 ID 必须是安全单段标识');
  return value;
}
function parseJson(bytes) {
  try { return JSON.parse(utf8(bytes).replace(/^\uFEFF/, '')); }
  catch (error) { if (error.code) throw error; throw fail('PORTABLE_JSON', 'JSON 载荷损坏'); }
}

function writeZip(entries, options, portable = false, embedded = false) {
  const limits = limitsFor(options), local = [], central = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(relativeId(entry.id));
    const bytes = embedded ? entry.bytes : Buffer.from(entry.bytes), crc = crc32(bytes);
    const compress = portable && snapshotPath.test(entry.id) && bytes.length > PORTABLE_ZIP_LIMITS.maxEntryBytes;
    const packed = compress ? deflateRawSync(bytes, { level: 1 }) : bytes;
    const head = Buffer.alloc(30), directory = Buffer.alloc(46);
    head.writeUInt32LE(0x04034b50); head.writeUInt16LE(20, 4); head.writeUInt16LE(0x0800, 6);
    head.writeUInt16LE(compress ? 8 : 0, 8);
    head.writeUInt32LE(crc, 14); head.writeUInt32LE(packed.length, 18); head.writeUInt32LE(bytes.length, 22); head.writeUInt16LE(name.length, 26);
    directory.writeUInt32LE(0x02014b50); directory.writeUInt16LE(20, 4); directory.writeUInt16LE(20, 6); directory.writeUInt16LE(0x0800, 8);
    directory.writeUInt16LE(compress ? 8 : 0, 10);
    directory.writeUInt32LE(crc, 16); directory.writeUInt32LE(packed.length, 20); directory.writeUInt32LE(bytes.length, 24);
    directory.writeUInt16LE(name.length, 28); directory.writeUInt32LE(offset, 42);
    local.push(head, name, packed); central.push(directory, name); offset += head.length + name.length + packed.length;
    if (offset > limits.maxArchiveBytes) throw fail('ZIP_LIMIT', 'ZIP 导出大小超限');
  }
  const tail = Buffer.alloc(22), directory = Buffer.concat(central);
  if (entries.length >= 65535) throw fail('ZIP_LIMIT', 'ZIP 条目数量超限');
  tail.writeUInt32LE(0x06054b50); tail.writeUInt16LE(entries.length, 8); tail.writeUInt16LE(entries.length, 10);
  tail.writeUInt32LE(directory.length, 12); tail.writeUInt32LE(offset, 16);
  const result = Buffer.concat([...local, directory, tail]);
  readZip(result, options, portable, embedded);
  return result;
}

// Embedded character bundles have their own archive limit. Do not enable the
// portable backup's snapshot exceptions. The synchronous writer can borrow
// the verified member slices until concat creates its own archive.
export function writeEmbeddedStoreZip(entries) {
  return writeZip(entries, { maxArchiveBytes: 96 * 1024 * 1024 }, false, true);
}

const canonicalKey = key => key.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase().replace(/[^a-z0-9]/g, '_');
const sensitiveKey = key => /(?:^|_)(?:api_?keys?|key_api|token|tokens|cookie|cookies|password|passwd|secret|secrets|credential|credentials|authorization|authentication|auth|private_key|local_path|absolute_path|file_path|directory|provider_config|connection_config|session_id)(?:_|$)/i.test(canonicalKey(key)) ||
  /^(?:apikeys?|accesskey|refreshkey|clientsecret|bearer|sessionid)$/i.test(key);
const tokenBudgetKey = key => /^(?:(?:input|output|prompt|completion|reasoning|thinking|context)_)?tokens?_(?:budget|limit)$|^(?:max|min)(?:_(?:input|output|prompt|completion|reasoning|thinking|context))?_tokens?$|^estimated_tokens$/.test(canonicalKey(key));
const numericBudget = value => typeof value === 'number' && Number.isFinite(value);
const sensitiveField = (key, value) => sensitiveKey(key) && !(tokenBudgetKey(key) && numericBudget(value));
const configValueKeys = ['value', 'default', 'defaultValue', 'initialValue'];
// A standalone word count followed by a line divider ("… token =====")
// has no assigned value. Attached, quoted and named credentials still match.
const credentialText = /\bsk-[a-zA-Z0-9_-]{12,}|\bBearer\s+[^\s"'<>]+|-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----[\s\S]*?(?:-----END (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|$)|\b(?:api[_-]?key|access[_-]?token|refresh[_-]?token|auth[_-]?token|token(?![ \t]+={3,}[ \t]*(?:\r?\n|$))|cookie|password|secret)\s*["']?\s*[:=]\s*["']?[^\s"'<>;,]+|\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+|\b[a-z][a-z0-9+.-]*:\/\/[^\s\/@]+:[^\s\/@]+@/gi;
const absolutePath = /\b[A-Za-z]:[\\/][^\s"'<>;,)}\]]*|file:\/\/[^\s"'<>;,)}\]]+|(?:^|[\s"'=(:])(?:\\\\[^\s"'<>]+|\/[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]*)*)/g;
const match = (pattern, value) => { pattern.lastIndex = 0; return pattern.test(value); };
function encodedJson(value) {
  if (typeof value !== 'string' || value.length > 32 * 1024 * 1024) return null;
  const trimmed = value.trim();
  try { if (/^[{[]/.test(trimmed)) return { value: JSON.parse(trimmed), encoding: 'json' }; } catch { /* Plain text can begin with a bracket. */ }
  if (/^[A-Za-z0-9+/]+={0,2}$/.test(trimmed) && trimmed.length % 4 === 0) {
    const bytes = Buffer.from(trimmed, 'base64');
    if (bytes.toString('base64') === trimmed && /^[{[]/.test(bytes.toString('utf8').trim())) {
      try { return { value: parseJson(bytes), encoding: 'base64' }; } catch { return null; }
    }
  }
  return null;
}
const regexField = key => ['findregex', 'find_regex', 'regex', 'pattern'].includes(String(key).toLowerCase());
const regexLiteral = value => /^\/(?:\\.|[^/\r\n])+\/[dgimsuvy]*$/.test(value);
function encodedAt(value, location, fields = new Set()) {
  if (fields.has(JSON.stringify([...location, '@jsonl'])) && typeof value === 'string')
    return { value: value.split(/\r?\n/).filter(Boolean).map(JSON.parse), encoding: 'jsonl' };
  return encodedJson(value);
}
function walk(value, visitor, depth = 0, seen = new Set(), key, location = [], fields = new Set()) {
  if (depth > 64) throw fail('PORTABLE_STRUCTURE', 'JSON 嵌套层数超限');
  visitor(value, key, location);
  if (value !== null && typeof value === 'object') {
    if (seen.has(value) || !Array.isArray(value) && ![Object.prototype, null].includes(Object.getPrototypeOf(value)))
      throw fail('PORTABLE_STRUCTURE', '资料只能包含无循环 JSON 数据');
    seen.add(value);
    for (const [name, item] of Object.entries(value)) walk(item, visitor, depth + 1, seen, name, [...location, name], fields);
    seen.delete(value);
  } else if (typeof value === 'string') {
    const encoded = encodedAt(value, location, fields);
    if (encoded) walk(encoded.value, visitor, depth + 1, seen, undefined, location, fields);
  } else if (value !== null && (!['number', 'boolean'].includes(typeof value) || typeof value === 'number' && !Number.isFinite(value)))
    throw fail('PORTABLE_STRUCTURE', '资料只能包含有限 JSON 值');
}
function isNativePath(value) {
  value = value.replace(/^[\s"'=(:]+/, '');
  if (!ST_RESOURCE_PATH.test(value)) return false;
  try { stRelative(decodeURIComponent(value.split(/[?#]/)[0].slice(1))); return true; } catch { return false; }
}
function syntaxSlash(syntax, fragment, offset) {
  const slash = fragment.search(/[\\/]/);
  if (slash < 0 || !syntax?.slashes.has(offset + slash)) return false;
  // A network-path match can span more than the escape; never spare a second path.
  return fragment[slash] === '/' || !/[\\/]/.test(fragment.slice(slash + 2));
}
function containsLocalPath(value, isNativeText, syntax) {
  if (!match(absolutePath, value)) return false;
  absolutePath.lastIndex = 0;
  for (const match of value.matchAll(absolutePath)) {
    if (isNativeText && isNativePath(match[0]) || syntaxSlash(syntax, match[0], match.index)) continue;
    return true;
  }
  return false;
}
function containsCredentials(value, syntax) {
  if (!syntax?.keys.size) return match(credentialText, value);
  credentialText.lastIndex = 0;
  for (const hit of value.matchAll(credentialText)) if (!syntax.keys.has(hit.index)) return true;
  return false;
}
function assertText(value, secrets = [], isRegex = false, isNativeText = false, syntax) {
  if (containsCredentials(value, syntax) || !(isRegex && regexLiteral(value)) && containsLocalPath(value, isNativeText, syntax) || secrets.some(secret => value.includes(secret)))
    throw fail('PORTABLE_SECRET', '资料包含认证文本或本地绝对路径');
}
// Feedback is a diagnostic export, not a restorable backup. Keep backup validation strict.
// This pass also covers unlabelled credentials and absolute paths inside individual log values.
export function scrubDiagnosticText(text, hide) {
  return text.replace(credentialText, () => hide())
    .replace(absolutePath, raw => {
      const prefix = raw.match(/^[\s"'=(:]/)?.[0] ?? '';
      const path = raw.slice(prefix.length).replaceAll('\\','/');
      const relative = path.match(/\/(?:packages|tests|scripts|docs)\/.+$/)?.[0];
      return prefix + hide() + (relative ?? '');
    });
}
export function assertPortableSafe(value, secrets = []) {
  assertSafe(value, secrets);
}
const isIdentity = (fields, location, key) => fields.has(JSON.stringify([...location, key]));
function sensitiveNamedConfig(item, fields, location) {
  const values = configValueKeys.filter(key => Object.hasOwn(item, key));
  return ['key', 'name', 'id'].some(key => !isIdentity(fields, location, key) && typeof item[key] === 'string' && sensitiveKey(item[key]) &&
    !(tokenBudgetKey(item[key]) && values.length && values.every(key => numericBudget(item[key]))));
}
function assertIdentityUnchanged(original, cleaned, fields) {
  // Checkpoints can contain the same scoped identities on many floors. Decode
  // a marked JSONL value once per comparison, without trusting its cleaned twin.
  const jsonl = new Map();
  function at(root, location) {
    let value = root;
    for (let i = 0; i < location.length; i++) {
      if (typeof value === 'string') {
        const prefix = location.slice(0, i);
        if (fields.has(JSON.stringify([...prefix, '@jsonl']))) {
          // Keep only the current session on each side, not the whole library.
          if (jsonl.get(root)?.source !== value) jsonl.set(root, { source: value, rows: encodedAt(value, prefix, fields).value });
          value = jsonl.get(root).rows;
        } else value = encodedAt(value, prefix, fields)?.value;
      }
      value = value?.[location[i]];
    }
    return value;
  }
  for (const entry of fields) {
    const location = JSON.parse(entry);
    if (location.at(-1) === '@stReplay') {
      location.pop();
      if (JSON.stringify(at(original, location)) !== JSON.stringify(at(cleaned, location)))
        throw fail('PORTABLE_SECRET', '清洗会改变历史结算操作，未生成备份。请保留原机原档。');
      continue;
    }
    if (location.at(-1).startsWith('@')) continue;
    if (JSON.stringify(at(original, location)) !== JSON.stringify(at(cleaned, location))) throw fail('PORTABLE_SECRET', '认证清洗会损坏游戏保存身份，拒绝导出');
  }
}
// Only the validated schema key is fixed. Its value and all user keys remain subject to full checks.
function keySecrets(key, secrets, fields, location) {
  if (key !== 'updatedAt' || !fields.has(JSON.stringify([...location, key, '@sessionTimeKey']))) return secrets;
  return secrets.includes(key) ? secrets : [];
}
function assertSafe(value, secrets = [], fields = new Set()) {
  walk(value, (item, key, location) => {
    if (typeof item === 'string' && !encodedAt(item, location, fields)) assertText(item, secrets, regexField(key),
      fields.has(JSON.stringify([...location, '@stText'])), authorScriptSyntax(item, location, fields, sensitiveKey));
    if (object(item)) {
      for (const key of Object.keys(item)) {
        assertText(key, keySecrets(key, secrets, fields, location));
        if (sensitiveField(key, item[key]) && !isIdentity(fields, location, key)) throw fail('PORTABLE_SECRET', '资料包含凭据或本地路径字段');
      }
      if (sensitiveNamedConfig(item, fields, location) && configValueKeys.some(key => Object.hasOwn(item, key)))
        throw fail('PORTABLE_SECRET', '资料含命名凭据配置');
    }
  }, 0, new Set(), undefined, [], fields);
}
function sanitizationContext(values, policies = new Map()) {
  const secrets = new Set(), redactions = { fields: 0, text: 0, paths: 0 };
  const collect = value => walk(value, (item, key, location) => {
    if (!object(item)) return;
    for (const [key, part] of Object.entries(item)) if (sensitiveField(key, part) && !isIdentity(policies.get(value) ?? new Set(), location, key))
      walk(part, part => { if (typeof part === 'string' && part.length) secrets.add(part); });
    if (sensitiveNamedConfig(item, policies.get(value) ?? new Set(), location)) {
      for (const key of configValueKeys) if (Object.hasOwn(item, key))
        walk(item[key], part => { if (typeof part === 'string' && part.length) secrets.add(part); });
    }
  }, 0, new Set(), undefined, [], policies.get(value) ?? new Set());
  for (const value of values) collect(value);
  const ordered = [...secrets].sort((a, b) => b.length - a.length);
  function clean(value, depth = 0, key, location = [], fields = policies.get(value) ?? new Set()) {
    if (depth > 64) throw fail('PORTABLE_STRUCTURE', 'JSON 嵌套层数超限');
    if (typeof value === 'string') {
      const encoded = encodedAt(value, location, fields);
      if (encoded) {
        const cleaned = clean(encoded.value, depth + 1, undefined, location, fields);
        if (JSON.stringify(cleaned) === JSON.stringify(encoded.value)) return value;
        if (encoded.encoding === 'jsonl') return cleaned.map(row => JSON.stringify(row)).join('\n');
        const bytes = jsonBytes(cleaned); return encoded.encoding === 'base64' ? bytes.toString('base64') : bytes.toString('utf8');
      }
      const raw = value;
      const originalSyntax = authorScriptSyntax(raw, location, fields, sensitiveKey);
      for (const secret of ordered) if (value.includes(secret)) { value = value.split(secret).join('[removed]'); redactions.text++; }
      const source = value;
      let syntax = originalSyntax && source !== raw ? authorScriptSyntax(source, location, fields, sensitiveKey) : originalSyntax;
      value = source.replace(credentialText, (fragment, offset) => {
        if (syntax?.keys.has(offset)) return fragment;
        redactions.text++; return '[removed]';
      });
      if (regexField(key) && regexLiteral(value)) return value;
      if (syntax && value !== source) syntax = authorScriptSyntax(value, location, fields, sensitiveKey);
      const cleaned = value.replace(absolutePath, (matched, offset) => {
        if (fields.has(JSON.stringify([...location, '@stText'])) && isNativePath(matched) || syntaxSlash(syntax, matched, offset)) return matched;
        redactions.paths++;
        const prefix = syntax && /^["'=(:]/.test(matched) ? matched[0] : ' ';
        return prefix + '[removed-local-path]';
      });
      if (originalSyntax?.parsed.length && cleaned !== raw) {
        const after = cleaned === value ? syntax : authorScriptSyntax(cleaned, location, fields, sensitiveKey);
        if (originalSyntax.parsed.some((valid, index) => valid && !after?.parsed[index]))
          throw fail('PORTABLE_SECRET', '移除连接资料或本机路径会破坏作品脚本，未生成备份。原作和存档仍在，请先检查脚本。');
      }
      return cleaned;
    }
    if (Array.isArray(value)) return value.map((item, index) => clean(item, depth + 1, undefined, [...location, String(index)], fields));
    if (object(value)) {
      const named = sensitiveNamedConfig(value, fields, location);
      const result = Object.create(null);
      for (const [key, item] of Object.entries(value)) {
        if (sensitiveField(key, item) && !isIdentity(fields, location, key) || named && ['key', 'name', 'id', ...configValueKeys].includes(key) ||
          match(absolutePath, key) || match(credentialText, key) || keySecrets(key, ordered, fields, location).some(secret => key.includes(secret))) { redactions.fields++; continue; }
        result[key] = clean(item, depth + 1, key, [...location, key], fields);
      }
      return result;
    }
    return value;
  }
  return { clean, secrets: ordered, redactions };
}
const mimeTypes = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif',
  svg: 'image/svg+xml', json: 'application/json', txt: 'text/plain', md: 'text/markdown', css: 'text/css', html: 'text/html', js: 'text/javascript',
  mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', mp4: 'video/mp4', webm: 'video/webm', ttf: 'font/ttf', otf: 'font/otf' };
const mimeFor = id => mimeTypes[id.split('.').at(-1).toLowerCase()] ?? 'application/octet-stream';
const textual = mime => mime.startsWith('text/') || ['application/json', 'image/svg+xml'].includes(mime);
function assertAssetName(id) {
  relativeId(id); assertText(id);
  if (id.split('/').some(part => sensitiveKey(part.replace(/\.[^.]+$/, '')) || /^(?:\.env(?:\.|$)|(?:auth|credentials|secrets|config)\.(?:json|ya?ml|toml|ini)$)/i.test(part)))
    throw fail('PORTABLE_SECRET', '资源清单含凭据配置文件');
}
const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_SAFE_BINARY_CHUNKS = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'cHRM', 'gAMA', 'iCCP', 'sBIT', 'sRGB', 'bKGD', 'hIST', 'pHYs', 'sPLT', 'tIME', 'acTL', 'fcTL', 'fdAT', 'eXIf']);
function hasValidPngFraming(bytes) {
  if (bytes.length < 33 || !bytes.subarray(0, 8).equals(PNG_SIG)) return false;
  let offset = 8, sawIhdr = false, sawIend = false;
  while (offset + 12 <= bytes.length) {
    const length = bytes.readUInt32BE(offset);
    if (offset + 12 + length > bytes.length) return false;
    const type = bytes.toString('ascii', offset + 4, offset + 8);
    if (offset === 8) sawIhdr = type === 'IHDR';
    if (type === 'IEND') { sawIend = offset + 12 + length === bytes.length; break; }
    offset += 12 + length;
  }
  return sawIhdr && sawIend;
}
function isRecognizedBinaryImage(bytes, mime) {
  if (mime === 'image/jpeg') return bytes.length > 4 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (mime === 'image/webp') return bytes.length > 12 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP';
  if (mime === 'image/gif') return bytes.length > 6 && (bytes.toString('ascii', 0, 6) === 'GIF87a' || bytes.toString('ascii', 0, 6) === 'GIF89a');
  return false;
}
function assertSecretOrCredentialOnly(bytes, secrets = []) {
  for (const text of [bytes.toString('utf8'), bytes.toString('latin1'), bytes.toString('utf16le')]) {
    if (match(credentialText, text) || secrets.some(secret => text.includes(secret)))
      throw fail('PORTABLE_SECRET', '资料包含认证文本或本地绝对路径');
  }
}
function assertAssetBytes(bytes, mime, secrets = [], { skipCharaChunks = false } = {}) {
  if (mime === 'image/png' && hasValidPngFraming(bytes)) {
    for (let offset = 8; offset < bytes.length;) {
      const length = bytes.readUInt32BE(offset), type = bytes.toString('ascii', offset + 4, offset + 8);
      const data = bytes.subarray(offset + 8, offset + 8 + length);
      if (type === 'tEXt') {
        const zero = data.indexOf(0);
        const keyword = zero >= 0 ? data.toString('latin1', 0, zero).toLowerCase() : '';
        if (skipCharaChunks && ['chara', 'ccv3'].includes(keyword)) { offset += 12 + length; continue; }
        assertText(data.toString('latin1'), secrets);
        if (zero >= 0) assertAssetBytes(data.subarray(zero + 1), 'text/plain', secrets);
      } else if (type === 'zTXt' || type === 'iTXt') {
        const zero = data.indexOf(0);
        if (zero >= 0) {
          let textBytes = null;
          if (type === 'zTXt' && data[zero + 1] === 0) {
            textBytes = inflateSync(data.subarray(zero + 2), { maxOutputLength: PORTABLE_ZIP_LIMITS.maxEntryBytes });
          } else if (type === 'iTXt') {
            const languageEnd = data.indexOf(0, zero + 3), translatedEnd = languageEnd >= 0 ? data.indexOf(0, languageEnd + 1) : -1;
            if (translatedEnd >= 0) {
              textBytes = data[zero + 1] ? inflateSync(data.subarray(translatedEnd + 1), { maxOutputLength: PORTABLE_ZIP_LIMITS.maxEntryBytes }) : data.subarray(translatedEnd + 1);
            }
          }
          if (textBytes) assertAssetBytes(textBytes, 'text/plain', secrets);
        }
      } else if (!PNG_SAFE_BINARY_CHUNKS.has(type)) {
        assertText(data.toString('latin1'), secrets);
      } else {
        assertSecretOrCredentialOnly(data, secrets);
      }
      offset += 12 + length;
    }
    return;
  }
  if (isRecognizedBinaryImage(bytes, mime)) {
    assertSecretOrCredentialOnly(bytes, secrets);
    return;
  }
  for (const text of [bytes.toString('utf8'), bytes.toString('latin1'), bytes.toString('utf16le')]) {
    const encoded = encodedJson(text);
    if (encoded) assertPortableSafe(encoded.value, secrets);
    else assertText(text, secrets);
  }
  if (textual(mime)) {
    const text = utf8(bytes), encoded = encodedJson(text);
    if (mime === 'application/json') assertPortableSafe(parseJson(bytes), secrets);
    else if (encoded) assertPortableSafe(encoded.value, secrets);
  }
}
function assertStPng(bytes, work, secrets = []) {
  const card = importOriginalCardPng(bytes);
  if (JSON.stringify(card) !== JSON.stringify(work.card)) throw fail('BACKUP_STRUCTURE', 'ST PNG 与所选 card.json 不一致');
  const fields = new Set([...workIdentityFields(work)].flatMap(entry => {
    const at = JSON.parse(entry); return at[0] === 'card' ? [JSON.stringify(at.slice(1))] : [];
  }));
  assertSafe(card, secrets, fields);
  assertAssetBytes(bytes, 'image/png', secrets, { skipCharaChunks: true });
  // Check every ancillary text carrier, including secondary chara/ccv3 chunks.
  for (let offset = 8; offset < bytes.length;) {
    const length = bytes.readUInt32BE(offset), type = bytes.toString('ascii', offset + 4, offset + 8);
    const data = bytes.subarray(offset + 8, offset + 8 + length);
    if (type === 'tEXt') {
      const zero = data.indexOf(0), keyword = data.toString('latin1', 0, zero).toLowerCase();
      if (['chara', 'ccv3'].includes(keyword)) {
        const value = parseJson(Buffer.from(data.subarray(zero + 1).toString('ascii'), 'base64'));
        if (JSON.stringify(value) !== JSON.stringify(work.card)) throw fail('BACKUP_STRUCTURE', 'ST PNG 的原卡数据块不一致');
        assertSafe(value, secrets, fields);
      } else {
        assertText(data.toString('latin1'), secrets);
        assertText(keyword + ': ' + data.subarray(zero + 1).toString('latin1'), secrets);
        assertAssetBytes(data.subarray(zero + 1), 'text/plain', secrets);
      }
    } else if (type === 'zTXt' || type === 'iTXt') {
      const zero = data.indexOf(0);
      if (zero < 0) throw fail('PORTABLE_STRUCTURE', 'PNG 文本块损坏');
      let textBytes;
      if (type === 'zTXt') {
        if (data[zero + 1] !== 0) throw fail('PORTABLE_STRUCTURE', 'PNG 文本压缩方式无效');
        textBytes = inflateSync(data.subarray(zero + 2), { maxOutputLength: PORTABLE_ZIP_LIMITS.maxEntryBytes });
      } else {
        const languageEnd = data.indexOf(0, zero + 3), translatedEnd = data.indexOf(0, languageEnd + 1);
        if (languageEnd < 0 || translatedEnd < 0 || ![0, 1].includes(data[zero + 1]) || data[zero + 2] !== 0)
          throw fail('PORTABLE_STRUCTURE', 'PNG 国际文本块损坏');
        textBytes = data[zero + 1] ? inflateSync(data.subarray(translatedEnd + 1), { maxOutputLength: PORTABLE_ZIP_LIMITS.maxEntryBytes }) : data.subarray(translatedEnd + 1);
      }
      assertAssetBytes(textBytes, 'text/plain', secrets);
    }
    offset += 12 + length;
  }
}
function assetRows(assets = []) {
  if (!Array.isArray(assets)) throw fail('BACKUP_STRUCTURE', '资源必须是数组');
  const seen = new Set();
  return assets.map(asset => {
    if (!object(asset) || !(asset.bytes instanceof Uint8Array)) throw fail('BACKUP_STRUCTURE', '资源必须含字节与安全标识');
    assertAssetName(asset.id);
    const folded = asset.id.toLowerCase();
    if (seen.has(folded)) throw fail('ZIP_PATH', '资源标识碰撞'); seen.add(folded);
    return { id: asset.id, mimeType: mimeFor(asset.id), bytes: Buffer.from(asset.bytes) };
  });
}
// Reassemble an edited card with its retained resources for the ordinary CharX intake.
export function rebuildCharxSource(card, assets) {
  return writeZip([{ id: 'card.json', bytes: jsonBytes(card) }, ...assetRows(assets)]);
}

export function importCharx(bytes, { targetVersion = 'v3', limits, externalWorldbooks = false, sourceMetadata, files = [], readWorldbook } = {}) {
  const entries = readSafeZip(bytes, limits), cardEntry = entries.find(entry => entry.id === 'card.json');
  if (!cardEntry) throw fail('CHARX_CARD', '卡包根目录缺少 card.json');
  let originalCard = parseJson(cardEntry.bytes); assertPortableSafe(originalCard);
  const assets = entries.filter(entry => entry !== cardEntry).map(entry => {
    assertAssetName(entry.id); const mimeType = mimeFor(entry.id); assertAssetBytes(entry.bytes, mimeType);
    return { id: entry.id, mimeType, bytes: Buffer.from(entry.bytes) };
  });
  const byId = new Map(assets.map(asset => [asset.id, asset]));
  const resolved = externalWorldbooks ? resolveExternalWorldbooks({ original: originalCard, sourceMetadata,
    files: [...assets, ...files], readWorldbook }) : null;
  if (resolved) originalCard = resolved.original;
  walk(originalCard, item => {
    if (typeof item !== 'string') return;
    for (const reference of item.matchAll(/embeded:\/\/([^\s"'<>)}\]]+)/g)) {
      const id = relativeId(reference[1]); if (!byId.has(id)) throw fail('CHARX_ASSET', '内嵌资源引用不存在');
    }
  });
  const result = mapCleanRoomCard({ input: originalCard, targetVersion, worldbook: resolved?.worldbook,
    replaceWorldbook: resolved?.externalWorldbooks[0]?.mode === 'replace' });
  const source = originalCard.data ?? originalCard.character ?? originalCard;
  const portableFields = {};
  for (const key of ['assets', 'creator_notes_multilingual']) if (Object.hasOwn(source, key)) portableFields[key] = clone(source[key]);
  if (targetVersion === 'v3') Object.assign(result.card.data, portableFields);
  else if (Object.keys(portableFields).length) result.card.data.extensions.portable_charx = portableFields;
  return { ...result, originalCard: clone(originalCard), assets,
    ...(resolved ? { externalWorldbooks: resolved.externalWorldbooks, originalWorldbook: resolved.worldbook ?? result.originalWorldbook,
      worldbookIdSupplied: resolved.worldbookIdSupplied ?? result.worldbookIdSupplied,
      importWarnings: resolved.importWarnings } : {}) };
}

function memorySnapshot(value) {
  if (!object(value) || value.format !== MEMORY_FORMAT || !object(value.tables) || Object.keys(value.tables).some(key => !TABLES.includes(key)))
    throw fail('BACKUP_MEMORY', '记忆快照必须是声明的 SQLite 逻辑导出');
  const tables = {};
  for (const table of TABLES) {
    const rows = value.tables[table] ?? [], seen = new Set();
    if (!Array.isArray(rows)) throw fail('BACKUP_MEMORY', '记忆表快照必须是行数组');
    tables[table] = rows.map(row => {
      if (!object(row) || typeof row.scope !== 'string' || !row.scope || typeof row.id !== 'string' || !row.id || !object(row.payload) ||
        Object.keys(row).some(key => !['scope', 'id', 'payload'].includes(key))) throw fail('BACKUP_MEMORY', '记忆行结构无效');
      const key = JSON.stringify([row.scope, row.id]); if (seen.has(key)) throw fail('BACKUP_MEMORY', '记忆快照包含重复行'); seen.add(key);
      return clone(row);
    });
  }
  return { format: MEMORY_FORMAT, tables };
}
function sqliteTables(db) {
  return new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(row => row.name));
}
export function snapshotUnifiedMemory(db) {
  db.exec('BEGIN');
  try {
    const available = sqliteTables(db), tables = {};
    for (const table of TABLES) tables[table] = available.has(table) ? db.prepare(`SELECT scope,id,payload FROM ${table} ORDER BY rowid`).all()
      .map(row => ({ scope: row.scope, id: row.id, payload: parseJson(Buffer.from(row.payload)) })) : [];
    const original = memorySnapshot({ format: MEMORY_FORMAT, tables }), fields = memoryIdentityFields(original);
    const context = sanitizationContext([original], new Map([[original, fields]]));
    const snapshot = memorySnapshot(context.clean(original));
    assertIdentityUnchanged(original, snapshot, fields); assertSafe(snapshot, context.secrets, memoryIdentityFields(snapshot));
    db.exec('COMMIT'); return { snapshot, redactions: context.redactions };
  } catch (error) { db.exec('ROLLBACK'); throw error; }
}
export function restoreUnifiedMemory(value, db) {
  const snapshot = memorySnapshot(value); assertSafe(snapshot, [], memoryIdentityFields(snapshot));
  db.exec('BEGIN');
  try {
    const available = sqliteTables(db);
    for (const table of TABLES) if (available.has(table) && db.prepare(`SELECT count(*) AS n FROM ${table}`).get().n)
      throw fail('BACKUP_CONFLICT', '目标记忆表非空，拒绝覆写');
    for (const table of TABLES) {
      db.exec(`CREATE TABLE IF NOT EXISTS ${table}(scope TEXT NOT NULL,id TEXT NOT NULL,payload TEXT NOT NULL,PRIMARY KEY(scope,id))`);
      const put = db.prepare(`INSERT INTO ${table}(scope,id,payload) VALUES(?,?,?)`);
      for (const row of snapshot.tables[table]) put.run(row.scope, row.id, JSON.stringify(row.payload));
    }
    db.exec('COMMIT'); return { rows: TABLES.reduce((n, table) => n + snapshot.tables[table].length, 0) };
  } catch (error) { db.exec('ROLLBACK'); throw error; }
}

function normalizeWork(work) {
  if (!object(work) || !object(work.card) || !Array.isArray(work.sessions ?? []) || !Array.isArray(work.branches ?? []) || !object(work.preferences ?? {}))
    throw fail('BACKUP_STRUCTURE', '作品必须含卡片与 JSON 存档');
  return { id: workId(work.id), card: work.card, sessions: work.sessions ?? [], branches: work.branches ?? [],
    memorySnapshot: work.memorySnapshot == null ? null : memorySnapshot(work.memorySnapshot), preferences: work.preferences ?? {},
    ...(work.nativeWork === undefined ? {} : { nativeWork: work.nativeWork }),
    ...(work.sessionTimes === undefined ? {} : { sessionTimes: work.sessionTimes }),
    ...(work.atDefinitions === undefined ? {} : { atDefinitions: work.atDefinitions }),
    ...(work.stDefinitions === undefined && work.stSource === undefined ? {} : {
      stDefinitions: work.stDefinitions, stSource: work.stSource }) };
}
function changedOriginal(work, cleaned) {
  const problem = fail('PORTABLE_SECRET', '清洗将改变导入原卡、留存或作品版本，拒绝导出');
  // Diagnose the first affected rule, never its text or a path supplied by a card.
  for (const key of ['data', 'extensions']) {
    const rules = card => (key === 'data' ? card?.data : card?.data?.extensions)?.regex_scripts;
    const source = rules(work.card), copy = rules(cleaned.card);
    if (!Array.isArray(source)) continue;
    for (const [index, rule] of source.entries()) {
      if (typeof rule?.replaceString === 'string' && rule.replaceString !== copy?.[index]?.replaceString &&
          /\b[A-Za-z]:[\\/]|\bfile:\/\//i.test(rule.replaceString)) {
        problem.localDisplayRule = index + 1;
        return problem;
      }
    }
  }
  return problem;
}

export function exportPortableBackup({ scope = 'work', works, preferences = {}, limits } = {}) {
  if (!['work', 'machine'].includes(scope) || !Array.isArray(works) || scope === 'work' && works.length !== 1 || !object(preferences))
    throw fail('BACKUP_STRUCTURE', '请选择单作品或整机备份并传入对应作品');
  const originals = works.map(normalizeWork), preparedAssets = works.map(work => assetRows(work.assets));
  const policies = new Map(originals.map(work => [work, workIdentityFields(work)]));
  const context = sanitizationContext([...originals, preferences,
    ...preparedAssets.flatMap(assets => assets.filter(asset => textual(asset.mimeType)).map(asset => utf8(asset.bytes)))], policies);
  const safeWorks = originals.map(work => {
    const cleaned = normalizeWork(context.clean(work));
    if (work.sessionTimes && JSON.stringify(work.sessionTimes) !== JSON.stringify(cleaned.sessionTimes))
      throw fail('PORTABLE_SECRET', '清洗会改变存档时间或会话归属，拒绝导出');
    if (work.atDefinitions && ['card', 'atDefinitions'].some(key =>
      JSON.stringify(work[key]) !== JSON.stringify(cleaned[key])))
      throw fail('PORTABLE_SECRET', '清洗将改变 AT 作品或存档所需的旧版，拒绝导出');
    // Import drafts are also the restore source *before* the first play session.
    if (work.stDefinitions) {
      if (['card', 'stDefinitions', 'stSource', 'preferences'].some(key =>
        JSON.stringify(work[key]) !== JSON.stringify(cleaned[key]))) throw changedOriginal(work, cleaned);
    } else if (work.preferences.importDraft && (JSON.stringify(work.preferences.importDraft) !== JSON.stringify(cleaned.preferences.importDraft) ||
        JSON.stringify(work.card) !== JSON.stringify(cleaned.card))) throw changedOriginal(work, cleaned);
    if (work.nativeWork !== undefined && JSON.stringify(work.card) !== JSON.stringify(cleaned.card))
      throw fail('PORTABLE_SECRET', '认证/未接纳字段清洗会改变 ST 原 PNG 内卡片，拒绝导出');
    assertIdentityUnchanged(work, cleaned, policies.get(work)); return cleaned;
  }), safePreferences = context.clean(preferences);
  const ids = new Set(), files = [], inventory = [];
  for (const [index, work] of safeWorks.entries()) {
    if (work.id !== originals[index].id || ids.has(work.id.toLowerCase())) throw fail('BACKUP_STRUCTURE', '作品 ID 不可清洗或重复');
    ids.add(work.id.toLowerCase());
    const assets = preparedAssets[index].map(asset => {
      let bytes = asset.bytes;
      if (textual(asset.mimeType)) bytes = Buffer.from(context.clean(utf8(bytes)));
      if (asset.id === work.stSource?.png || work.nativeWork !== undefined && asset.id === 'st-card.png') assertStPng(bytes, work, context.secrets);
      else assertAssetBytes(bytes, asset.mimeType, context.secrets);
      return { ...asset, bytes };
    });
    if (work.nativeWork !== undefined) validateStAssetBinding({ ...work, assets });
    if (work.stSource && !assets.some(a => a.id === work.stSource.png)) throw fail('BACKUP_STRUCTURE', 'ST 原卡缺失');
    assertSafe(work, context.secrets, workIdentityFields(work));
    const prefix = `works/${work.id}`, snapshotFile = `${prefix}/snapshot.json`;
    const assetManifest = assets.map(asset => ({ id: asset.id, mimeType: asset.mimeType, file: `${prefix}/assets/${asset.id}` }));
    files.push({ id: snapshotFile, bytes: jsonBytes({ ...work, assets: assetManifest.map(({ id, mimeType }) => ({ id, mimeType })) }) });
    for (const [n, asset] of assets.entries()) files.push({ id: assetManifest[n].file, bytes: asset.bytes });
    inventory.push({ id: work.id, snapshotFile, assets: assetManifest });
  }
  const manifest = { format: FORMAT, scope, works: inventory, preferences: safePreferences,
    files: files.map(file => ({ id: file.id, size: file.bytes.length, sha256: checksum(file.bytes) })) };
  assertPortableSafe(manifest, context.secrets);
  const bytes = writeZip([{ id: 'manifest.json', bytes: jsonBytes(manifest) }, ...files], limits, true);
  return { bytes, manifest, redactions: clone(context.redactions) };
}
export function readPortableBackup(bytes, { limits } = {}) {
  const entries = readZip(bytes, limits, true), byId = new Map(entries.map(entry => [entry.id, entry.bytes]));
  if (!byId.has('manifest.json')) throw fail('BACKUP_MANIFEST', '备份缺少清单');
  const manifest = parseJson(byId.get('manifest.json')); assertPortableSafe(manifest);
  if (!object(manifest) || manifest.format !== FORMAT || !['work', 'machine'].includes(manifest.scope) ||
    !Array.isArray(manifest.files) || !Array.isArray(manifest.works) || !object(manifest.preferences) ||
    manifest.scope === 'work' && manifest.works.length !== 1) throw fail('BACKUP_MANIFEST', '备份清单格式无效');
  const declared = new Set(['manifest.json']);
  for (const file of manifest.files) {
    if (!object(file) || typeof file.id !== 'string' || !Number.isSafeInteger(file.size) || file.size < 0 || !/^[a-f0-9]{64}$/.test(file.sha256))
      throw fail('BACKUP_MANIFEST', '备份文件校验条目无效');
    relativeId(file.id);
    if (declared.has(file.id) || !byId.has(file.id)) throw fail('BACKUP_MANIFEST', '清单重复或缺少文件');
    declared.add(file.id);
    const content = byId.get(file.id);
    if (content.length !== file.size || checksum(content) !== file.sha256) throw fail('BACKUP_INTEGRITY', '备份文件校验和不匹配');
  }
  if (entries.length !== declared.size) throw fail('BACKUP_MANIFEST', '备份包含清单外文件');
  const used = new Set(['manifest.json']), ids = new Set();
  const works = manifest.works.map(info => {
    if (!object(info) || !Array.isArray(info.assets)) throw fail('BACKUP_MANIFEST', '作品清单结构无效');
    const id = workId(info.id), prefix = `works/${id}`;
    if (ids.has(id.toLowerCase()) || info.snapshotFile !== `${prefix}/snapshot.json` || !declared.has(info.snapshotFile)) throw fail('BACKUP_MANIFEST', '作品标识或快照路径无效');
    ids.add(id.toLowerCase()); used.add(info.snapshotFile);
    const snapshot = parseJson(byId.get(info.snapshotFile));
    const work = normalizeWork(snapshot);
    assertSafe(snapshot, [], workIdentityFields(work));
    if (work.id !== id || !Array.isArray(snapshot.assets)) throw fail('BACKUP_MANIFEST', '作品快照与清单不一致');
    const assets = info.assets.map(asset => {
      if (!object(asset) || typeof asset.id !== 'string') throw fail('BACKUP_MANIFEST', '资源清单结构无效');
      assertAssetName(asset.id);
      if (asset.file !== `${prefix}/assets/${asset.id}` || !declared.has(asset.file) || used.has(asset.file) || asset.mimeType !== mimeFor(asset.id))
        throw fail('BACKUP_MANIFEST', '资源路径、MIME 或归属无效');
      used.add(asset.file);
      const content = byId.get(asset.file);
      if (asset.id === work.stSource?.png || work.nativeWork !== undefined && asset.id === 'st-card.png') assertStPng(content, work);
      else assertAssetBytes(content, asset.mimeType);
      return { id: asset.id, mimeType: asset.mimeType, bytes: Buffer.from(content) };
    });
    if (JSON.stringify(snapshot.assets) !== JSON.stringify(assets.map(({ id, mimeType }) => ({ id, mimeType }))))
      throw fail('BACKUP_MANIFEST', '快照资源与清单不一致');
    assetRows(assets);
    if (work.stSource && !assets.some(a => a.id === work.stSource.png)) throw fail('BACKUP_STRUCTURE', 'ST 原卡缺失');
    if (work.nativeWork !== undefined) validateStAssetBinding({ ...work, assets });
    return { ...work, assets };
  });
  if (used.size !== declared.size) throw fail('BACKUP_MANIFEST', '清单存在无消费归属的文件');
  return { manifest, works, preferences: clone(manifest.preferences) };
}

async function statOrNull(fs, target) {
  try { return await fs.lstat(target); } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}
async function ensureDirectory(fs, target) {
  const parent = path.dirname(target);
  if (parent !== target) await ensureDirectory(fs, parent);
  let stat = await statOrNull(fs, target);
  if (!stat) {
    try { await fs.mkdir(target, { mode: 0o700 }); } catch (error) { if (error.code !== 'EEXIST') throw error; }
    stat = await fs.lstat(target);
  }
  if (stat.isSymbolicLink() || !stat.isDirectory()) throw fail('BACKUP_PATH', '恢复目录含链接或非目录分量');
}
export async function restorePortableBackup(bytes, { directory, onConflict = 'report', fs = nativeFs, limits } = {}) {
  if (typeof directory !== 'string' || !path.isAbsolute(directory) || !['report', 'copy'].includes(onConflict))
    throw fail('BACKUP_DESTINATION', '请指定绝对恢复目录与冲突处理策略');
  const parsed = readPortableBackup(bytes, { limits }), root = path.resolve(directory), restored = [], conflicts = [];
  await ensureDirectory(fs, root);
  for (const work of parsed.works) {
    let id = work.id, claimed = false;
    for (let number = 0; number < 10000; number++) {
      id = number ? `${work.id}-copy-${number}` : work.id;
      const target = path.join(root, id);
      try { await fs.mkdir(target, { mode: 0o700 }); claimed = true; break; }
      catch (error) {
        if (error.code !== 'EEXIST') throw error;
        if (onConflict === 'report') { conflicts.push({ id: work.id, reason: 'existing-work' }); break; }
      }
    }
    if (!claimed) { if (onConflict === 'copy') throw fail('BACKUP_CONFLICT', '安全副本命名空间已用尽'); continue; }
    const target = path.join(root, id);
    try {
      const snapshot = { ...work, assets: work.assets.map(({ id, mimeType }) => ({ id, mimeType })) };
      await fs.writeFile(path.join(target, 'snapshot.json'), jsonBytes(snapshot), { flag: 'wx', mode: 0o600 });
      for (const asset of work.assets) {
        const assetFile = path.join(target, 'assets', ...asset.id.split('/'));
        await ensureDirectory(fs, path.dirname(assetFile));
        await fs.writeFile(assetFile, asset.bytes, { flag: 'wx', mode: 0o600 });
      }
      await fs.writeFile(path.join(target, 'READY.json'), jsonBytes({ format: FORMAT, sourceId: work.id, directoryId: id }), { flag: 'wx', mode: 0o600 });
      restored.push({ id: work.id, directoryId: id, copied: id !== work.id });
    } catch (error) { error.incompleteId = id; error.restored = restored; error.conflicts = conflicts; throw error; }
  }
  return { restored, conflicts, preferences: parsed.preferences };
}

/** Rebuild the original native directories in an exclusively claimed new root. */
export async function restorePortableStWork(input, { dataRoot, fixedResourceRoot, fixedExecutionSource, runtimeDependencyRoot = fixedExecutionSource?.root, runtimeDistributionRoot, fs = nativeFs } = {}) {
  if (typeof dataRoot !== 'string' || !path.isAbsolute(dataRoot) || fixedResourceRoot !== undefined &&
    (typeof fixedResourceRoot !== 'string' || !path.isAbsolute(fixedResourceRoot)) ||
    (fixedExecutionSource && fixedExecutionSource.root !== runtimeDependencyRoot) ||
    [runtimeDependencyRoot, runtimeDistributionRoot].some(root => root !== undefined && (typeof root !== 'string' || !path.isAbsolute(root)))) throw fail('BACKUP_DESTINATION', 'ST 恢复需要绝对目录');
  const work = normalizeWork(input), assets = assetRows(input.assets);
  if (work.nativeWork === undefined) throw fail('BACKUP_STRUCTURE', 'ST native 恢复需要原保存集合');
  assertSafe(work, [], workIdentityFields(work)); validateStAssetBinding({ ...work, assets });
  for (const asset of assets) {
    if (asset.id === 'st-card.png') assertStPng(asset.bytes, work); else assertAssetBytes(asset.bytes, asset.mimeType);
  }
  const root = path.resolve(dataRoot), fixedRoot = fixedResourceRoot === undefined ? null : path.resolve(fixedResourceRoot);
  const overlaps = (a, b) => { const relative = path.relative(a, b); return relative === '' || relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative); };
  const descriptor = work.nativeWork.runtimeDependency;
  if (descriptor && fixedRoot) throw fail('BACKUP_DESTINATION', 'ST 依赖模式不写新的 fixedResourceRoot');
  for (const suppliedRoot of [runtimeDependencyRoot, runtimeDistributionRoot].filter(Boolean)) {
    const supplied = path.resolve(suppliedRoot);
    if (overlaps(root, supplied) || overlaps(supplied, root)) throw fail('BACKUP_DESTINATION', 'ST 恢复用户目录与只读运行根必须独立');
  }
  let requiredRuntime;
  if (descriptor) {
    if (!runtimeDependencyRoot || !runtimeDistributionRoot) requiredRuntime = { status: 'missing', descriptor,
      error: { code: 'ST_FIXED_RUNTIME_REQUIRED', message: '运行需匹配的 SillyTavern 固定执行环境及原运行系统包', retryable: false } };
    else {
      const check = await checkStFixedRuntimeDependency({ descriptor, fixedExecutionSource: fixedExecutionSource ?? { contract: descriptor.contract, profile: descriptor.profile, root: runtimeDependencyRoot }, distributionRoot: runtimeDistributionRoot });
      requiredRuntime = check.status === 'matched' ? { status: 'satisfied', descriptor } : { status: 'incompatible', descriptor, error: check.error };
    }
  }
  if (fixedRoot && (overlaps(root, fixedRoot) || overlaps(fixedRoot, root))) throw fail('BACKUP_DESTINATION', 'ST 固定资源与用户目录必须独立');
  const fixedAssets = assets.filter(row => row.id.startsWith('st-fixed/'));
  if (fixedAssets.length && !fixedRoot) throw fail('BACKUP_DESTINATION', 'ST 固定资源需要独立 fixedResourceRoot');
  const targets = [root, ...(fixedRoot ? [fixedRoot] : [])], conflicts = [];
  for (const target of targets) if (await statOrNull(fs, target)) conflicts.push({ root: target === root ? 'dataRoot' : 'fixedResourceRoot', reason: 'existing-root' });
  if (conflicts.length) return { restored: false, conflicts, ...(requiredRuntime && { requiredRuntime }) };
  for (const target of targets) await ensureDirectory(fs, path.dirname(target));
  const claimed = [];
  try {
    for (const target of targets) { await fs.mkdir(target, { mode: 0o700 }); claimed.push(target); }
  } catch (error) {
    if (error.code === 'EEXIST') return { restored: false, conflicts: [{ root: claimed.includes(root) ? 'fixedResourceRoot' : 'dataRoot', reason: 'existing-root' }], incompleteRoots: claimed };
    throw error;
  }
  const userRoot = path.join(root, 'default-user'), dependencies = structuredClone(work.nativeWork.dependencies);
  async function put(base, relative, bytes) {
    const target = path.join(base, ...relative.split('/'));
    await ensureDirectory(fs, path.dirname(target)); await fs.writeFile(target, bytes, { flag: 'wx', mode: 0o600 });
  }
  try {
    await put(userRoot, work.nativeWork.card.png.path, assets.find(row => row.id === 'st-card.png').bytes);
    for (const session of work.sessions) {
      const save = session.nativeSave;
      await put(userRoot, 'chats/' + stFilename(save.workId.replace('.png', '')) + '/' + stFilename(save.sessionId) + '.jsonl', Buffer.from(save.jsonl));
    }
    for (const asset of assets) {
      if (asset.id.startsWith('st-user/')) await put(userRoot, asset.id.slice(8), asset.bytes);
      else if (asset.id.startsWith('st-fixed/')) await put(fixedRoot, asset.id.slice(9), asset.bytes);
    }
    for (const row of work.nativeWork.externalStorage) {
      let json = row.json;
      if (row.fields) {
        json = {};
        for (const item of row.fields) {
          let target = json;
          for (const key of item.path.slice(0, -1)) target = target[key] ??= {};
          target[item.path.at(-1)] = structuredClone(item.value);
        }
      }
      await put(userRoot, row.path, jsonBytes(json));
    }
    const fixed = work.nativeWork.runtimeResources;
    if (fixed && !descriptor) {
      if (fixedRoot) await put(fixedRoot, 'manifest.json', jsonBytes(fixed));
      for (const row of [...fixed.inventory, ...fixed.licenses]) if (!assets.some(asset => asset.id === 'st-fixed/' + row.file))
        dependencies.push({ code: 'ST_FIXED_FILE_UNSUPPLIED', file: row.file });
    }
  } catch (error) { error.incompleteRoots = claimed; throw error; }
  return { restored: true, dataRoot: root, userRoot, fixedResourceRoot: fixedRoot, dependencies, conflicts: [], ...(requiredRuntime && { requiredRuntime }) };
}
