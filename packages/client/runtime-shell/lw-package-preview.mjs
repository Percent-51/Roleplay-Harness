const PNG_SIG = [137, 80, 78, 71, 13, 10, 26, 10];
const MAX_PREVIEW_FILE_BYTES = 128 * 1024 * 1024;
const MAX_WORK_JSON_BYTES = 16 * 1024 * 1024;
const MAX_COVER_BYTES = 8 * 1024 * 1024;
const MAX_ZIP_ENTRIES = 4096;
const COVER_STORAGE_PREFIX = 'rph:lw-pkg-cover:';
const COVER_CACHE_MAX_CHARS = 180 * 1024;

const memoryCoverCache = new Map();

function hasPngSignature(bytes) {
  if (!bytes || bytes.length < 24) return false;
  for (let i = 0; i < PNG_SIG.length; i += 1) {
    if (bytes[i] !== PNG_SIG[i]) return false;
  }
  return true;
}

function hasZipSignature(bytes) {
  return Boolean(
    bytes &&
    bytes.length >= 22 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    (bytes[2] === 0x03 || bytes[2] === 0x05)
  );
}

export function extractLwPackageZipBytes(arrayBuffer) {
  if (!arrayBuffer) return { isPng: false, zipBytes: null, header: null };
  const bytes = arrayBuffer instanceof Uint8Array ? arrayBuffer : new Uint8Array(arrayBuffer);
  if (hasPngSignature(bytes)) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let offset = 8;
    let header = null;
    const slices = [];
    while (offset + 12 <= bytes.length) {
      const len = view.getUint32(offset);
      const dataStart = offset + 8;
      const dataEnd = dataStart + len;
      if (dataEnd + 4 > bytes.length) break;
      const type = String.fromCharCode(
        bytes[offset + 4],
        bytes[offset + 5],
        bytes[offset + 6],
        bytes[offset + 7]
      );
      if (type === 'rpHD' && len > 0 && len <= 65536) {
        try {
          header = JSON.parse(new TextDecoder('utf-8').decode(bytes.subarray(dataStart, dataEnd)));
        } catch {}
      } else if (type === 'rpBD' && len > 4) {
        const seq = view.getUint32(dataStart);
        slices.push({ seq, payload: bytes.subarray(dataStart + 4, dataEnd) });
      } else if (type === 'IEND') {
        break;
      }
      offset = dataEnd + 4;
    }
    if (!slices.length) return { isPng: true, zipBytes: null, header };
    slices.sort((a, b) => a.seq - b.seq);
    const total = slices.reduce((sum, s) => sum + s.payload.byteLength, 0);
    const zipBytes = new Uint8Array(total);
    let pos = 0;
    for (const slice of slices) {
      zipBytes.set(slice.payload, pos);
      pos += slice.payload.byteLength;
    }
    return { isPng: true, zipBytes, header };
  }
  if (hasZipSignature(bytes)) {
    return { isPng: false, zipBytes: bytes, header: null };
  }
  return { isPng: false, zipBytes: null, header: null };
}

async function inflateRawBytes(compressed, maxBytes) {
  if (typeof DecompressionStream !== 'function') return null;
  const ds = new DecompressionStream('deflate-raw');
  const writer = ds.writable.getWriter();
  const writePromise = writer.write(compressed).then(() => writer.close());
  const reader = ds.readable.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
    await writePromise.catch(() => {});
  } catch {
    return null;
  }
  const out = new Uint8Array(total);
  let pos = 0;
  for (const chunk of chunks) {
    out.set(chunk, pos);
    pos += chunk.byteLength;
  }
  return out;
}

export async function readZipEntryBytes(zipBytes, matcher, maxUncompressedBytes = MAX_WORK_JSON_BYTES) {
  if (!zipBytes || zipBytes.length < 22) return null;
  const view = new DataView(zipBytes.buffer, zipBytes.byteOffset, zipBytes.byteLength);
  const minOffset = Math.max(0, zipBytes.length - 65557);
  let eocd = -1;
  for (let i = zipBytes.length - 22; i >= minOffset; i -= 1) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return null;
  const entryCount = view.getUint16(eocd + 10, true);
  const cdOffset = view.getUint32(eocd + 16, true);
  if (entryCount <= 0 || entryCount > MAX_ZIP_ENTRIES || cdOffset >= zipBytes.length) return null;

  const decoder = new TextDecoder('utf-8');
  let cursor = cdOffset;
  for (let i = 0; i < entryCount; i += 1) {
    if (cursor + 46 > zipBytes.length || view.getUint32(cursor, true) !== 0x02014b50) break;
    const method = view.getUint16(cursor + 10, true);
    const compSize = view.getUint32(cursor + 20, true);
    const uncompSize = view.getUint32(cursor + 24, true);
    const nameLen = view.getUint16(cursor + 28, true);
    const extraLen = view.getUint16(cursor + 30, true);
    const commentLen = view.getUint16(cursor + 32, true);
    const localOffset = view.getUint32(cursor + 42, true);
    const nameStart = cursor + 46;
    const nameEnd = nameStart + nameLen;
    if (nameEnd > zipBytes.length) break;
    const rawName = decoder.decode(zipBytes.subarray(nameStart, nameEnd)).replace(/\\/g, '/').replace(/^\.\//, '');
    cursor = nameEnd + extraLen + commentLen;
    if (!matcher(rawName)) continue;
    if (uncompSize > maxUncompressedBytes || compSize > maxUncompressedBytes) return null;
    if (localOffset + 30 > zipBytes.length || view.getUint32(localOffset, true) !== 0x04034b50) return null;
    const lhNameLen = view.getUint16(localOffset + 26, true);
    const lhExtraLen = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + lhNameLen + lhExtraLen;
    const dataEnd = dataStart + compSize;
    if (dataEnd > zipBytes.length) return null;
    const payload = zipBytes.subarray(dataStart, dataEnd);
    if (method === 0) return { name: rawName, bytes: payload.slice() };
    if (method === 8) {
      const inflated = await inflateRawBytes(payload, maxUncompressedBytes);
      if (!inflated) return null;
      return { name: rawName, bytes: inflated };
    }
    return null;
  }
  return null;
}

function normalizeStringArray(values) {
  if (!Array.isArray(values)) return [];
  const seen = new Set();
  const out = [];
  for (const item of values) {
    const clean = String(item ?? '').replace(/^#+/, '').trim();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return out;
}

function coverMimeFromName(name) {
  const lower = String(name || '').toLowerCase();
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  return 'image/png';
}

function bytesToDataUrl(bytes, mime) {
  if (!bytes || !bytes.length) return '';
  if (typeof Buffer !== 'undefined') {
    return `data:${mime};base64,${Buffer.from(bytes).toString('base64')}`;
  }
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return `data:${mime};base64,${btoa(bin)}`;
}

export async function extractLwPackagePreviewMetadata(file, { inspect = null, arrayBuffer = null } = {}) {
  const insp = (inspect && typeof inspect === 'object') ? inspect : {};
  const inspManifest = (insp.manifest && typeof insp.manifest === 'object') ? insp.manifest : {};
  let workId = String(insp.workId || insp.id || inspManifest.id || '').trim();
  let title = String(insp.title || inspManifest.title || insp.name || '').trim();
  let author = String(insp.author || insp.creator || inspManifest.author || inspManifest.creator || '').trim();
  let synopsis = String(insp.synopsis || insp.summary || insp.description || inspManifest.summary || inspManifest.description || '').trim();
  let tags = normalizeStringArray(insp.tags || inspManifest.tags);
  let openings = Array.isArray(insp.openings)
    ? insp.openings.map((o) => ({ id: o?.id || '', label: String(o?.label || o?.id || '').trim() })).filter((o) => o.label)
    : [];
  let version = String(insp.version || inspManifest.version || '').trim();
  let coverUrl = String(insp.coverUrl || insp.cover || '').trim();

  const fileName = String(file?.name || '');
  const isPngByName = /\.png$/i.test(fileName);
  const needsManifest = !title || !synopsis || !tags.length || !openings.length || !author;
  const needsCover = !coverUrl;

  if ((needsManifest || needsCover) && (arrayBuffer || (file && typeof file.arrayBuffer === 'function'))) {
    const fileSize = typeof file?.size === 'number' ? file.size : (arrayBuffer?.byteLength || 0);
    if (fileSize > 0 && fileSize <= MAX_PREVIEW_FILE_BYTES) {
      try {
        const buf = arrayBuffer || await file.arrayBuffer();
        const { isPng, zipBytes } = extractLwPackageZipBytes(buf);
        if (needsCover && (isPng || isPngByName) && typeof Blob !== 'undefined' && file instanceof Blob && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
          try { coverUrl = URL.createObjectURL(file); } catch {}
        }
        if (zipBytes) {
          if (needsManifest) {
            const entry = await readZipEntryBytes(
              zipBytes,
              (name) => name.toLowerCase() === 'work.json' || name.toLowerCase().endsWith('/work.json'),
              MAX_WORK_JSON_BYTES
            );
            if (entry?.bytes?.length) {
              const doc = JSON.parse(new TextDecoder('utf-8').decode(entry.bytes));
              const manifest = (doc?.manifest && typeof doc.manifest === 'object') ? doc.manifest : (doc || {});
              if (!workId) workId = String(manifest.id || doc?.id || '').trim();
              if (!title) title = String(manifest.title || doc?.title || manifest.name || '').trim();
              if (!author) author = String(manifest.author || manifest.creator || doc?.author || doc?.creator || '').trim();
              if (!synopsis) synopsis = String(manifest.summary || manifest.synopsis || manifest.description || doc?.summary || doc?.play?.premise || '').trim();
              if (!version) version = String(manifest.version || doc?.version || '').trim();
              if (!tags.length) tags = normalizeStringArray(manifest.tags || doc?.tags);
              if (!openings.length && Array.isArray(doc?.openings)) {
                openings = doc.openings
                  .map((o) => ({ id: o?.id || '', label: String(o?.label || o?.id || '').trim() }))
                  .filter((o) => o.label);
              }
            }
          }
          if (!coverUrl) {
            const coverEntry = await readZipEntryBytes(
              zipBytes,
              (name) => /^(?:assets\/)?cover\.(?:png|jpe?g|webp)$/i.test(name),
              MAX_COVER_BYTES
            );
            if (coverEntry?.bytes?.length) {
              coverUrl = bytesToDataUrl(coverEntry.bytes, coverMimeFromName(coverEntry.name));
            }
          }
        }
      } catch {}
    }
  }

  if (!coverUrl && isPngByName && typeof Blob !== 'undefined' && file instanceof Blob && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
    try { coverUrl = URL.createObjectURL(file); } catch {}
  }

  return {
    workId,
    title,
    author,
    synopsis,
    version,
    tags,
    openings,
    coverUrl
  };
}

async function toCompactCoverDataUrl(source) {
  if (!source) return '';
  if (typeof source === 'string' && source.startsWith('data:image/')) {
    return source.length <= COVER_CACHE_MAX_CHARS ? source : '';
  }
  if (typeof document === 'undefined' || typeof Image === 'undefined') return '';
  const isBlob = typeof Blob !== 'undefined' && source instanceof Blob;
  const objectUrl = isBlob && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
    ? URL.createObjectURL(source)
    : (typeof source === 'string' ? source : '');
  if (!objectUrl) return '';
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('cover load failed'));
      el.src = objectUrl;
    });
    const maxDim = 384;
    const natW = img.naturalWidth || img.width || 300;
    const natH = img.naturalHeight || img.height || 400;
    const scale = Math.min(1, maxDim / Math.max(natW, natH));
    const w = Math.max(1, Math.round(natW * scale));
    const h = Math.max(1, Math.round(natH * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext?.('2d');
    if (!ctx) return '';
    ctx.drawImage(img, 0, 0, w, h);
    let dataUrl = '';
    try { dataUrl = canvas.toDataURL('image/webp', 0.82); } catch {}
    if (!dataUrl || !dataUrl.startsWith('data:image/webp')) {
      try { dataUrl = canvas.toDataURL('image/jpeg', 0.82); } catch {}
    }
    return dataUrl && dataUrl.length <= COVER_CACHE_MAX_CHARS ? dataUrl : '';
  } catch {
    return '';
  } finally {
    if (isBlob && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
      try { URL.revokeObjectURL(objectUrl); } catch {}
    }
  }
}

export async function cacheLwPackageCover(workId, source, { storage } = {}) {
  const key = String(workId || '').trim();
  if (!key || !source) return '';
  const dataUrl = await toCompactCoverDataUrl(source);
  if (!dataUrl) return '';
  memoryCoverCache.set(key, dataUrl);
  const store = storage || (typeof globalThis !== 'undefined' ? globalThis.localStorage : null);
  if (store && typeof store.setItem === 'function') {
    try { store.setItem(`${COVER_STORAGE_PREFIX}${key}`, dataUrl); } catch {}
  }
  return dataUrl;
}

export function readCachedLwPackageCover(workId, { storage } = {}) {
  const key = String(workId || '').trim();
  if (!key) return '';
  if (memoryCoverCache.has(key)) return memoryCoverCache.get(key) || '';
  const store = storage || (typeof globalThis !== 'undefined' ? globalThis.localStorage : null);
  if (store && typeof store.getItem === 'function') {
    try {
      const saved = store.getItem(`${COVER_STORAGE_PREFIX}${key}`);
      if (saved && saved.startsWith('data:image/')) {
        memoryCoverCache.set(key, saved);
        return saved;
      }
    } catch {}
  }
  return '';
}
