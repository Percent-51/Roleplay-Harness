// SPDX-License-Identifier: AGPL-3.0
import { randomBytes } from 'node:crypto';
import { open, realpath } from 'node:fs/promises';
import { extname, join, sep } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { relativeId } from '../../compatibility/safe-zip-reader.mjs';

const types = new Map(Object.entries({ '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4', '.opus': 'audio/ogg', '.mp4': 'video/mp4', '.webm': 'video/webm',
  '.avif': 'image/avif', '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg' }));
function rangeOf(header, size) {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header);
  if (!match || !size || (!match[1] && !match[2])) return null;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
  return start <= end ? { start, end } : null;
}

export function mediaCatalog(assets) {
  const files = new Map();
  for (const { assetId, path, visibility } of assets) {
    const type = types.get(extname(relativeId(path)).toLowerCase());
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(assetId) || typeof assetId !== 'string' || !type || files.has(assetId) ||
        !['public', 'protected'].includes(visibility)) throw new Error('媒体清单无效');
    files.set(assetId, { path, visibility, type });
  }
  return files;
}

// Mount after the host's session check. Only opaque asset IDs reach the HTTP
// surface. isCurrent and mayReveal are host decisions, never client fields.
export async function createMediaLease({ root, binding, assets, isCurrent, mayReveal }) {
  const base = await realpath(root);
  const scope = Object.freeze({ ...binding });
  if (['workId', 'sessionId', 'packageRevision', 'branchId', 'mountId'].some(k => typeof scope[k] !== 'string' || !scope[k])) {
    throw new Error('媒体租约缺少绑定');
  }
  const prefix = `/api/lw-ui-lease/${randomBytes(24).toString('hex')}/media/`;
  const files = mediaCatalog(assets);
  let revoked = false;
  const streams = new Set();
  function authorized(id) {
    const asset = files.get(id);
    return !revoked && !!asset && isCurrent(scope, asset.type, id) === true &&
      (asset.visibility === 'public' || mayReveal(scope, id) === true);
  }
  function revoke() {
    revoked = true;
    for (const stream of streams) stream.destroy();
  }
  async function handle(req, res) {
    const path = req.url ?? '';
    if (!path.startsWith(prefix)) return false;
    const id = path.slice(prefix.length);
    function finish(status, headers = {}) {
      res.writeHead(status, { 'cache-control': 'no-store', ...headers });
      res.end();
      return true;
    }
    if (!authorized(id)) return finish(404);
    if (!['GET', 'HEAD'].includes(req.method)) return finish(405, { allow: 'GET, HEAD' });
    const asset = files.get(id);
    try {
      const filePath = await realpath(join(base, asset.path));
      if (!filePath.startsWith(base + sep)) return finish(404);
      await using file = await open(filePath, 'r');
      const stat = await file.stat();
      if (!stat.isFile() || !authorized(id)) return finish(404);
      const size = stat.size;
      const headers = { 'content-type': asset.type, 'accept-ranges': 'bytes', 'cache-control': 'private, no-store',
        'x-content-type-options': 'nosniff' };
      const partial = req.method === 'GET' && req.headers.range !== undefined && req.headers['if-range'] === undefined;
      const segment = partial ? rangeOf(req.headers.range, size) : { start: 0, end: size - 1 };
      if (!segment) return finish(416, { ...headers, 'content-range': `bytes */${size}` });
      const { start, end } = segment;
      if (partial) headers['content-range'] = `bytes ${start}-${end}/${size}`;
      headers['content-length'] = end - start + 1;
      if (req.method === 'HEAD' || !size) return finish(200, headers);
      res.writeHead(partial ? 206 : 200, headers);
      const stream = file.createReadStream({ start, end });
      streams.add(stream);
      try { await pipeline(stream, res); } finally { streams.delete(stream); }
      return true;
    } catch (error) {
      if (res.headersSent || res.destroyed) { res.destroy(); return true; }
      if (['ENOENT', 'ENOTDIR'].includes(error.code)) return finish(404);
      throw error;
    }
  }
  return Object.freeze({ prefix, handle, revoke, resolve: id => authorized(id) ? prefix + id : null });
}
