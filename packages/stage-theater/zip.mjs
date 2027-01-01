// ZIP32 profile of flizzywine/dsh-tavern (AGPL-3.0), lib/domain/zip-entries.js.
// Independent reader: reject active namespaces and conflicting headers before inflation.
import { crc32, inflateRawSync } from 'node:zlib';
import { safeKey } from './asset-pack.mjs';

const MiB = 1024 ** 2;
export const limits = Object.freeze({ archive: 192 * MiB, file: 32 * MiB, total: 384 * MiB,
  entries: 8192, document: 8 * MiB, documents: 32 * MiB });
export function check(ok, code = 'DSH_ZIP') {
  if (!ok) throw Object.assign(new Error(code), { code });
}
export function utf8(bytes, code) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { check(false, code); }
}
const media = /\.(?:png|webp|jpe?g|wav|ogg|mp3)$/i;
function allowed(name) {
  if (['card.json', 'dsh.json'].includes(name) || /^presets\/[^/]+\.json$/.test(name)) return true;
  if (!name.startsWith('assets/')) return false;
  if (/(?:^|\/)(?:plugins?|bundles|mods)(?:\/|$)/i.test(name)) return false;
  return media.test(name) || /^assets\/[^/]+\/(?:manifest\.json|figures\/[^/]+\.json|sprites\/[^/]+\/manifest\.json|credits\/.+\.(?:md|json))$/.test(name);
}

export function readStaticZip(input) {
  check(input instanceof Uint8Array && input.length >= 22);
  check(input.length <= limits.archive, 'DSH_LIMIT');
  const zip = Buffer.isBuffer(input) ? input : Buffer.from(input);
  const u16 = index => zip.readUInt16LE(index), u32 = index => zip.readUInt32LE(index);
  const end = zip.length - 22;
  check(u32(end) === 0x06054b50 && u16(end + 20) === 0 && u32(end + 4) === 0);
  const count = u16(end + 10), central = u32(end + 16);
  check(count && count === u16(end + 8) && central + u32(end + 12) === end);
  check(count <= limits.entries, 'DSH_LIMIT');
  const rows = [], names = new Set(), directories = new Set();
  let cursor = central, expanded = 0, documents = 0;
  for (let n = 0; n < count; n++) {
    check(cursor + 46 <= end && u32(cursor) === 0x02014b50);
    const flags = u16(cursor + 8), method = u16(cursor + 10), crc = u32(cursor + 16);
    const length = u32(cursor + 20), size = u32(cursor + 24), width = u16(cursor + 28);
    const attributes = u32(cursor + 38), at = u32(cursor + 42);
    check(u16(cursor + 34) === 0 && u16(cursor + 30) === 0 && cursor + 46 + width <= end);
    check((flags & ~0x800) === 0 && [0, 8].includes(method), 'DSH_UNSUPPORTED');
    check([0, 8].includes(attributes >>> 28) && !(attributes & 0x410), 'DSH_PATH');
    const raw = zip.subarray(cursor + 46, cursor + 46 + width);
    const name = utf8(raw, 'DSH_PATH'), folded = name.normalize('NFC').toLowerCase();
    check(safeKey(name) && Buffer.from(name).equals(raw) && !names.has(folded), 'DSH_PATH');
    check(!directories.has(folded), 'DSH_PATH');
    for (let i = folded.indexOf('/'); i >= 0; i = folded.indexOf('/', i + 1)) {
      const parent = folded.slice(0, i);
      check(!names.has(parent), 'DSH_PATH');
      directories.add(parent);
    }
    names.add(folded);
    check(allowed(name), 'DSH_TYPE');
    expanded += size;
    check(size <= limits.file && expanded <= limits.total, 'DSH_LIMIT');
    if (!media.test(name)) {
      documents += size;
      check(size <= limits.document && documents <= limits.documents, 'DSH_LIMIT');
    }
    const start = at + 30 + width;
    check(start + length <= central && u32(at) === 0x04034b50 && u16(at + 26) === width && u16(at + 28) === 0);
    check(raw.equals(zip.subarray(at + 30, start)), 'DSH_PATH');
    check(u16(at + 6) === flags && u16(at + 8) === method && u32(at + 14) === crc &&
      u32(at + 18) === length && u32(at + 22) === size && (method !== 0 || length === size));
    rows.push({ name, method, crc, size, at, start, stop: start + length });
    cursor += 46 + width + u16(cursor + 32);
  }
  check(cursor === end);
  let next = 0;
  for (const row of rows.sort((a, b) => a.at - b.at)) {
    check(row.at === next);
    next = row.stop;
  }
  check(next === central);
  const files = new Map();
  for (const { name, method, crc, size, start, stop } of rows) {
    const payload = zip.subarray(start, stop);
    let bytes = payload;
    if (method === 8) {
      let result;
      try { result = inflateRawSync(payload, { maxOutputLength: Math.max(1, size), info: true }); }
      catch (cause) { check(false, cause.code === 'ERR_BUFFER_TOO_LARGE' ? 'DSH_LIMIT' : 'DSH_INTEGRITY'); }
      check(result.engine.bytesWritten === payload.length, 'DSH_INTEGRITY');
      bytes = result.buffer;
    } else bytes = Buffer.from(payload);
    check(bytes.length === size && crc32(bytes) === crc, 'DSH_INTEGRITY');
    files.set(name, bytes);
  }
  return files;
}
