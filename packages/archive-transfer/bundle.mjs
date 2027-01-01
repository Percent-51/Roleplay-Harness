import * as fs from 'node:fs';
import { basename, dirname, join, resolve, relative, isAbsolute, sep } from 'node:path';
import { createHash } from 'node:crypto';
import { openSqlite, sqliteFilename } from '../storage-port/sqlite-file.mjs';
import { nativeIndex, nativeRestoreRows, restoreDirectories } from '../desktop-product/rph-0.2-native-save-layout.mjs';
import { parseCleanRoomCard } from '../compatibility/clean-room-card-mapper.mjs';

export function requireThat(ok, code = 'INTEGRITY') {
  if (!ok) throw Object.assign(new Error(`TRANSFER_${code}`), { code: `TRANSFER_${code}` });
}
export const digest = bytes => createHash('sha256').update(bytes).digest('hex');
export const write = (file, value) => fs.writeFileSync(file, JSON.stringify(value), { flag: 'wx', mode: 0o600, flush: true });
export const json = file => JSON.parse(fs.readFileSync(file, 'utf8'));
export const sqlite = name => /(?:\.(?:sqlite3?|db)|\.sqlite\.t2-\d+)$/i.test(name);
export const sidecar = name => /-(?:wal|shm|journal)$/i.test(name) && sqlite(name.replace(/-[^-]+$/, ''));

// Archive names are portable relative paths, never device paths. Reject Windows aliases also on Android.
export function pathAt(root, name) {
  requireThat(typeof name === 'string' && name.length > 0 && name.length <= 2048, 'PATH');
  let path = root;
  for (const part of name.split('/')) {
    requireThat(part && !/[\u0000-\u001f<>:"\\|?*]|[. ]$|^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(part), 'PATH');
    path = join(path, part);
    const stat = fs.lstatSync(path, { throwIfNoEntry: false });
    requireThat(!stat || stat.isDirectory() || stat.isFile() && stat.nlink === 1, 'PATH');
  }
  return path;
}

const domains = new Set(['native', 'rph-0.2', 'workshop', 'preview-sessions', 'media-plugins', 'audio-scene-plugin',
  'translation-plugin', 'context-insight-plugin', 'lw-trainer-plugin', 'vision-bridge-plugin', 'writing-presets',
  'personal-memory', 'audio', 'instances', 'cards', 'characters', 'resources']);
export function managed(name) {
  const [domain] = name.split('/');
  if ((!domains.has(domain) && domain !== 'native-restores') || !name.includes('/')) return false;
  if (/(?:^|\/)(?:\.|node_modules(?:\/|$)|plugins?\/|logs?\/|cache\/)|(?:\.log|\.tmp|\.pem|\.pfx|\.key|\.jks|\.env|\.keystore)$/i.test(name)) return false;
  if (/(?:^|\/)(?:credentials?|secrets?|providers?|auth|tokens?)(?:\/|$)/i.test(name)) return false;
  if (/(?:^|[-_./])(?:credentials?|secrets?|providers?|api[-_]?keys?|password|tokens?|authorization|permissions?|grants?|approvals?|capabilities|auth|cookies?|session-key)\.(?:jsonl?|db|sqlite|txt)(?:\.|$)/i.test(name)) return false;
  if (/^(?:translation-plugin|vision-bridge-plugin)\/settings\.json$|^rph-0\.2\/(?:main-model|model-slots|model-usage|.*diagnostics)\./i.test(name)) return false;
  return !sidecar(name);
}
export function readNativeIndex(file) {
  try {
    const index = json(file);
    return { index, works: nativeRestoreRows(index) };
  } catch (error) {
    if (error instanceof SyntaxError || error.code === 'RESTORE_REGISTRY_INVALID') requireThat(false, 'REGISTRY');
    if (['PORTABLE_SAVE_PATH', 'REAL_HOST_PATH', 'HOST_02_INPUT'].includes(error.code)) requireThat(false, 'PATH');
    throw error;
  }
}

export function inventory(root) {
  const paths = [];
  function walk(prefix) {
    const dir = pathAt(root, prefix);
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const name = `${prefix}/${entry.name}`;
      if (!managed(name)) continue;
      requireThat(entry.isFile() || entry.isDirectory(), 'PATH');
      if (entry.isDirectory()) walk(name);
      else paths.push(name);
    }
  }
  for (const domain of domains) walk(domain);
  // Failed or pending ZIP imports may leave unrelated sibling folders. Never sweep
  // all of native-restores: the accepted owner's index selects the roots to copy.
  const file = pathAt(root, nativeIndex);
  if (fs.existsSync(file)) {
    paths.push(nativeIndex);
    for (const base of restoreDirectories(readNativeIndex(file).works)) walk(base);
  }
  return paths.sort();
}

// Deny credential stores by location first; also reject embedded plaintext in ordinary game data.
const sensitive = /(?:\b(?:api[-_ ]?key|access[-_ ]?token|refresh[-_ ]?token|password|client[-_ ]?secret|authorization|provider[-_ ]?(?:key|token|secret)|secret[-_ ]?key|auth[-_ ]?token|credentials?|token|secret|passwd|private[-_ ]?key|cookie|api[-_ ]?keys|access[-_ ]?key)\b["'\\\s]*[:=]|\bBearer\s+[\w.+/=-]+|\bsk-[a-z0-9_-]{8,}|\beyJ[\w-]+\.[\w-]+\.[\w-]+|-----BEGIN [A-Z ]*PRIVATE KEY-----)/i;

// Start at the delimiter. Base64 can otherwise look like a new scheme at
// every '+' or '.', repeatedly scanning the entire remaining attachment.
function containsUrlCredentials(text) {
  for (const match of text.matchAll(/:\/\/([^\s\/@]+)@/g)) {
    // As before, a colon must have at least one character on each side.
    if (!match[1].slice(1, -1).includes(':')) continue;
    for (let i = match.index - 1; i >= 0 && /[a-z0-9+.-]/i.test(text[i]); i--) {
      if (/[a-z]/i.test(text[i]) && (i === 0 || !/\w/.test(text[i - 1]))) return true;
    }
  }
  return false;
}

export function guard(text) {
  requireThat(!sensitive.test(text) && !containsUrlCredentials(text), 'SECRET');
}
function checkValues(value) {
  if (typeof value === 'string') {
    guard(value);
    if (/^data:[^,]+;base64,/.test(value)) guard(Buffer.from(value.slice(value.indexOf(',') + 1), 'base64').toString('latin1'));
    else if (/^(?:eyJ|ew|W3)[A-Za-z0-9+/]+=*$/.test(value)) guard(Buffer.from(value, 'base64').toString('utf8'));
  } else if (value && typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) {
      guard(key + ':');
      if (['key', 'name', 'id'].includes(key) && typeof child === 'string' && Object.hasOwn(value, 'value')) guard(child + ':');
      checkValues(child);
    }
  }
}
export function withDb(file, run, readOnly = true) {
  const db = openSqlite(file, { readOnly });
  try {
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=ON');
    requireThat(!db.prepare("SELECT 1 FROM sqlite_schema WHERE type IN ('trigger','view') OR sql LIKE 'CREATE VIRTUAL TABLE%' LIMIT 1").get(), 'SCHEMA');
    return run(db);
  } finally { db.close(); }
}
export const stageFile = 'native/stage-objects.sqlite';
const stagePartition = /^(?:stage-objects|at-(?:0|[1-9]\d*)\.stage)\.json$/;
const modelFields = ['apiKey', 'imageGenKey'];
const escapedLabel = String.raw`apiKey\":`;
const emptySlot = String.raw`\"apiKey\":\"\"`;

// Web Storage stores JSON *as text*. Only inspect a scratch copy. In particular,
// never remove an application setting from the archive or edit its source DB.
function checkStageSettings(name, image, scan) {
  const frames = name === 'rph:frame-local-storage:v1';
  if (!frames && name !== 'rph:panel-local-storage:v1' && !name?.startsWith('rph:script-local-storage:v1:')) return;
  const [store] = image.stores;
  if (image.version !== 1 || image.stores.length !== 1 || store.name !== 'entries' || store.keyPath !== null ||
      store.indexes.length || store.nextKey !== undefined) return;
  const pages = frames ? store.rows.map(pair => pair[1]) : [store.rows];
  for (const page of pages) for (const row of page) {
    const value = row[1];
    if (typeof value !== 'string' || !value.trimStart().startsWith('{')) continue;
    let data;
    try { data = JSON.parse(value); } catch { continue; }
    const settings = data?.modelSettings;
    if (!settings || !modelFields.some(field => Object.hasOwn(settings, field))) continue;
    // An ambiguous/duplicate field, whitespace as a value, or any actual key
    // must still stop the entire transfer. Check the other fields as usual.
    requireThat(JSON.stringify(data) === value, 'SECRET');
    for (const field of modelFields) if (Object.hasOwn(settings, field)) {
      requireThat(settings[field] === '', 'SECRET');
      if (field === 'apiKey') scan.empty++;
      delete settings[field];
    }
    checkValues(data);
    row[1] = JSON.stringify(data);
  }
}

export function stagePath(root) {
  for (const suffix of ['-wal', '-shm', '-journal']) pathAt(root, stageFile + suffix);
  return pathAt(root, stageFile);
}

// A session can gain its first panel record without changing the save file.
// Preflight and undo must include those owners even when the outgoing set was empty.
export function stageVersions(root, owners) {
  const path = stagePath(root);
  if (!fs.existsSync(path)) return [];
  return withDb(path, db => {
    const revisions = db.prepare('SELECT name,stamp FROM objects WHERE owner=? ORDER BY name');
    const result = [];
    for (const owner of owners) {
      const records = revisions.all(owner);
      if (records.length) result.push([owner, records]);
    }
    return result;
  });
}

export function checkDb(db) {
  requireThat(db.prepare('PRAGMA quick_check').get().quick_check === 'ok' && !db.prepare('PRAGMA foreign_key_check').get());
}
export function cloneDb(source, target) {
  withDb(source, db => db.prepare('VACUUM INTO ?').run(sqliteFilename(target)));
  withDb(target, db => db.exec('PRAGMA journal_mode=DELETE'), false);
}
export function inspect(file, name, scan = { empty: 0 }) {
  if (/^(?:native\/sillytavern\/characters|characters|native-restores\/st\/[^/]+\/default-user\/characters)\/[^/]+\.png$/i.test(name)) {
    try { checkValues(parseCleanRoomCard(fs.readFileSync(file)).original); }
    catch (error) { if (error.code === 'CARD_CREDENTIAL') requireThat(false, 'SECRET'); throw error; }
  } else if (sqlite(name)) withDb(file, db => {
    checkDb(db);
    for (const { name: table, sql } of db.prepare("SELECT name,sql FROM sqlite_schema WHERE type='table'").iterate()) {
      requireThat(/^[\w-]+$/.test(table), 'SCHEMA');
      requireThat(!/\b(?:api_?key|credentials?|secrets?|password|access_token|provider_key|auth_token|refresh_token|token)\b/i.test(sql), 'SECRET');
      for (const row of db.prepare(`SELECT * FROM "${table}"`).iterate()) {
        if (name === stageFile && table === 'objects') {
          const image = JSON.parse(row.body);
          guard(row.body.replaceAll(emptySlot, ' '));
          checkStageSettings(row.name, image, scan);
          checkValues(image);
          delete row.body;
        }
        for (const item of Object.values(row)) {
          if (typeof item === 'string') {
            guard(item);
            if (item.startsWith('{') || item.startsWith('[')) {
              let value;
              try { value = JSON.parse(item); } catch { continue; }
              checkValues(value);
            }
          } else if (item instanceof Uint8Array) guard(Buffer.from(item).toString('latin1'));
        }
      }
    }
  });
  else if (stagePartition.test(name)) {
    const text = fs.readFileSync(file, 'utf8');
    guard(text.replaceAll(emptySlot, ' '));
    const items = JSON.parse(text);
    for (const { name, image } of items) checkStageSettings(name, image, scan);
    checkValues(items);
  } else if (/\.json$/i.test(name)) checkValues(json(file));
  else if (name.startsWith('native-restores/st/') && name.endsWith('.jsonl')) {
    for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) if (line.trim()) checkValues(JSON.parse(line));
  }
}

// A stage installation is one manifest and its numbered assets, not a loose directory.
export function checkStageFiles(manifest, workId, files) {
  requireThat(manifest.workId === workId && Array.isArray(manifest.files) && manifest.files.length === files.size &&
    new Set(manifest.files.map(row => row.key)).size === files.size, 'WORK');
  for (const [i, row] of manifest.files.entries()) {
    const file = files.get(String(i));
    requireThat(file && file.bytes === row.length && file.sha256 === row.sha256, 'WORK');
  }
}
function checkStageLibrary(parts, files) {
  const packs = new Map(), installed = new Set();
  for (const file of files) {
    if (!file.name.startsWith('rph-0.2/stage-packs/')) continue;
    const match = /^(rph-0\.2\/stage-packs\/[a-f0-9]+\/([a-f0-9-]{36}))\/([^/]+)$/.exec(file.name);
    requireThat(match, 'WORK');
    const [, prefix, id, name] = match;
    if (!packs.has(prefix)) packs.set(prefix, { id, assets: new Map() });
    if (name !== 'stage.json') packs.get(prefix).assets.set(name, file);
  }
  for (const [prefix, { id, assets }] of packs) {
    const workId = 'stage-' + id + '.png', manifest = parts.get(prefix + '/stage.json');
    requireThat(manifest && parts.has('native/sillytavern/characters/' + workId), 'WORK');
    checkStageFiles(json(manifest), workId, assets);
    installed.add(workId);
  }
  for (const name of parts.keys()) {
    const card = /^native\/sillytavern\/characters\/(stage-[a-f0-9-]{36}\.png)$/.exec(name);
    if (card) requireThat(installed.has(card[1]), 'WORK');
  }
}

// The payload is streamed; only the bounded manifest lives in the header.
const magic = Buffer.from('RPH-XFER-1\n');
const headerLimit = 16 * 1024 * 1024;
function readExact(fd, buffer) {
  let n = 0;
  while (n < buffer.length) {
    const bytes = fs.readSync(fd, buffer, n, buffer.length - n);
    requireThat(bytes > 0);
    n += bytes;
  }
}
// SQLite may split a string anywhere, including between a field and its
// value. inspect() validates the full logical records. Every escaped label
// still visible in raw bytes must be accounted for by a verified empty slot.
function byteScan(name) {
  return name === stageFile || stagePartition.test(name) ? { labels: 0, empty: 0 } : true;
}

function transfer(fd, size, output, scan) {
  const hash = createHash('sha256'), buffer = Buffer.allocUnsafe(Math.min(512 * 1024, size));
  let tail = '';
  while (size) {
    const chunk = buffer.subarray(0, Math.min(size, buffer.length));
    readExact(fd, chunk);
    hash.update(chunk);
    if (scan) {
      let text = tail + chunk.toString('latin1');
      if (scan !== true) text = text.replaceAll(escapedLabel, () => { scan.labels++; return ' '; });
      guard(text); tail = text.slice(-512);
    }
    if (output !== undefined) fs.writeFileSync(output, chunk);
    size -= chunk.length;
  }
  return hash.digest('hex');
}
export function fileHash(path, output, scan = false) {
  const fd = fs.openSync(path, 'r');
  try { return transfer(fd, fs.fstatSync(fd).size, output, scan); }
  finally { fs.closeSync(fd); }
}
function outside(root, file) {
  const path = resolve(file);
  const actual = join(fs.realpathSync(dirname(path)), basename(path)), rel = relative(root, actual);
  requireThat((rel.startsWith('..' + sep) || isAbsolute(rel)) && !fs.lstatSync(actual, { throwIfNoEntry: false })?.isSymbolicLink(), 'PATH');
  return actual;
}
export function pack(root, file, info, parts, describe) {
  const path = outside(root, file), files = [], seen = new Set();
  for (const [name, source] of parts) {
    const key = name.normalize('NFC').toLowerCase();
    requireThat(!seen.has(key), 'PATH'); seen.add(key);
    const scan = byteScan(name);
    inspect(source, name, scan);
    const sha256 = fileHash(source, undefined, scan);
    if (scan !== true) requireThat(scan.labels <= scan.empty, 'SECRET');
    files.push({ name, bytes: fs.statSync(source).size, sha256 });
  }
  if (info.kind === 'library') checkStageLibrary(parts, files);
  const manifest = { ...info, ...describe?.(files), files };
  const header = Buffer.from(JSON.stringify(manifest));
  guard(header.toString());
  requireThat(header.length <= headerLimit && files.length > 0, 'SIZE');
  const size = Buffer.alloc(4); size.writeUInt32BE(header.length);
  const fd = fs.openSync(path, 'wx', 0o600);
  let done = false;
  try {
    fs.writeFileSync(fd, Buffer.concat([magic, size, Buffer.from(digest(header), 'hex'), header]));
    for (const row of files) requireThat(fileHash(parts.get(row.name), fd) === row.sha256, 'STALE');
    fs.fsyncSync(fd); done = true;
    return manifest;
  } finally { fs.closeSync(fd); if (!done) fs.unlinkSync(path); }
}
function readHeader(fd, kind) {
  const prefix = Buffer.alloc(magic.length + 36);
  readExact(fd, prefix);
  const size = prefix.readUInt32BE(magic.length);
  requireThat(prefix.subarray(0, magic.length).equals(magic) && size <= headerLimit);
  const header = Buffer.alloc(size); readExact(fd, header);
  requireThat(digest(header) === prefix.subarray(-32).toString('hex'));
  guard(header.toString());
  const info = JSON.parse(header);
  requireThat(info.kind === kind && Array.isArray(info.files) && info.files.length);
  return { info, left: fs.fstatSync(fd).size - prefix.length - size };
}
// Routing hint only. unpack() and the runtime adapter still verify the entire selected archive.
export function sessionImportTarget(root, file, local) {
  const fd = fs.openSync(outside(fs.realpathSync(root), file), 'r');
  try {
    const { info } = readHeader(fd, 'session');
    requireThat((info.runtimeId ?? 'cooperative-rp-runtime') === local.runtimeId && info.workId === local.workId &&
      info.openingId === local.openingId && typeof info.sessionId === 'string' && info.sessionId.trim() && info.sessionId.length <= 256, 'WORK');
    return { ...local, sessionId: info.sessionId };
  } finally { fs.closeSync(fd); }
}
export function unpack(root, file, dir, kind) {
  const fd = fs.openSync(outside(root, file), 'r');
  try {
    const { info, left: remaining } = readHeader(fd, kind);
    const parts = new Map(), seen = new Set();
    let left = remaining;
    for (const { name, bytes, sha256 } of info.files) {
      pathAt(dir, name);
      const id = name.normalize('NFC').toLowerCase();
      const sessionPart = name === 'memory.json' || name === 'media.json' ||
        (info.runtimeId === 'sillytavern' ? ['save.json', 'stage-objects.json', 'st-definitions.json'].includes(name) : info.runtimeId === 'agent-tavern'
          ? /^at-(?:0|[1-9]\d*)\.(?:sqlite|stage\.json)$/.test(name) : /^save\.sqlite(?:\.t2-\d+)?$/.test(name));
      requireThat(!seen.has(id) && (kind === 'library' ? managed(name) : sessionPart), 'PATH');
      seen.add(id);
      requireThat(Number.isSafeInteger(bytes) && bytes >= 0 && bytes <= left);
      const path = join(dir, `part-${parts.size}`);
      const dest = fs.openSync(path, 'wx', 0o600);
      const scan = byteScan(name);
      try { requireThat(transfer(fd, bytes, dest, scan) === sha256); fs.fsyncSync(dest); }
      finally { fs.closeSync(dest); }
      inspect(path, name, scan);
      if (scan !== true) requireThat(scan.labels <= scan.empty, 'SECRET');
      parts.set(name, path); left -= bytes;
    }
    requireThat(left === 0);
    if (kind === 'library') checkStageLibrary(parts, info.files);
    return { info, parts };
  } finally { fs.closeSync(fd); }
}
