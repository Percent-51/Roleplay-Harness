import { Worker, parentPort, workerData } from 'node:worker_threads';
import { createHash, randomUUID } from 'node:crypto';
import * as fs from 'node:fs/promises';
import { join } from 'node:path';
import { importDshCard, mediaType } from '../stage-theater/dshcard-import.mjs';
import { limits } from '../stage-theater/zip.mjs';
import { validateStagePack } from '../stage-theater/asset-pack.mjs';
import { assertCardCredentialFree, parseCleanRoomCard } from '../compatibility/clean-room-card-mapper.mjs';
import { isValidBase64 } from '../compatibility/base64.mjs';
import { fields, hostError } from './batch1-02-host-support.mjs';
import { blankCover } from './rph-0.2-card-import.mjs';
import { exportOriginalCardPng } from './rph-0.2-card-codec.mjs';
import { checkedPath, readBoundFile, withBoundFile } from './rph-0.2-real-host-files.mjs';

const reject = code => { throw hostError(code, '请核对剧场导入文件和预览状态'); };
const runtimeId = 'sillytavern';
export const maxArchiveBytes = limits.archive;

// The generic card validator tolerates short placeholder strings. A stage package
// has no reason to configure a provider, even with a low-entropy key.
function rejectProviderSettings(value) {
  if (!value || typeof value !== 'object') return;
  for (const [key, child] of Object.entries(value)) {
    if (/^(?:api[_-]?(?:key|token)|provider[_-]?(?:key|token|secret)|access[_-]?token|refresh[_-]?token)$/i.test(key) &&
        child != null && child !== '') reject('DSH_CARD');
    rejectProviderSettings(child);
  }
}

// The same module is a static member of the release graph and the isolated parser entry.
if (parentPort && workerData?.stageImport instanceof Uint8Array) {
  try {
    const archive = Buffer.from(workerData.stageImport.buffer);
    const result = importDshCard(archive);
    // Content-derived UUIDv8 for the same installation slot on two devices.
    const id = createHash('sha256').update(archive).digest().subarray(0, 16);
    id[6] = (id[6] & 15) | 128;
    id[8] = (id[8] & 63) | 128;
    result.installId = id.toString('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
    parseCleanRoomCard(result.card);
    assertCardCredentialFree(result.preset);
    rejectProviderSettings(result.card);
    rejectProviderSettings(result.preset);
    const transfers = [];
    for (const item of result.resources.values()) {
      // Small Buffers can share a slab. Never transfer another file's backing bytes.
      if (item.bytes.byteLength !== item.bytes.buffer.byteLength) item.bytes = Uint8Array.from(item.bytes);
      transfers.push(item.bytes.buffer);
    }
    parentPort.postMessage({ result }, transfers);
  } catch (error) {
    parentPort.postMessage({ error: /^DSH_[A-Z_]+$/.test(error.code) ? error.code : 'DSH_CARD' });
  }
}

async function parse(bytes, signal) {
  signal.throwIfAborted();
  const worker = new Worker(new URL(import.meta.url), { env: {}, execArgv: [],
    workerData: { stageImport: bytes }, transferList: [bytes.buffer] });
  const stop = () => worker.terminate();
  signal.addEventListener('abort', stop, { once: true });
  try {
    const reply = await new Promise((resolve, fail) => {
      worker.once('message', resolve);
      worker.once('error', fail);
      worker.once('exit', () => resolve({ error: 'DSH_LIMIT' }));
    });
    if (reply.error) reject(reply.error);
    return reply.result;
  } finally {
    signal.removeEventListener('abort', stop);
    await worker.terminate();
  }
}

async function upload(request) {
  if (request.method !== 'POST' || request.headers['content-type'] !== 'application/octet-stream') reject('STAGE_INPUT');
  const length = Number(request.headers['content-length']);
  if (!Number.isSafeInteger(length) || length <= 0 || length > limits.archive) reject('DSH_LIMIT');
  const bytes = new Uint8Array(length);
  let offset = 0;
  for await (const chunk of request) {
    if (offset + chunk.length > length) reject('DSH_LIMIT');
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  if (offset !== length) reject('DSH_ZIP');
  return bytes;
}

// Only the final card name makes this new work discoverable. Package paths never become disk paths.
async function publish(root, characters, candidate, check) {
  const { card, stagePack, source, warnings, resources } = candidate;
  let packId = candidate.installId;
  for (const path of [join(root, packId), join(characters, 'stage-' + packId + '.png')]) {
    const occupied = await fs.lstat(path).catch(error => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (occupied) { packId = randomUUID(); break; }
  }
  const workId = 'stage-' + packId + '.png';
  const dir = await checkedPath(join(root, packId));
  const native = join(dir, 'original.png');
  const target = await checkedPath(join(characters, workId));
  const options = { mode: 0o600, flag: 'wx', flush: true };
  await fs.mkdir(root, { recursive: true });
  await fs.mkdir(dir);
  try {
    const files = [];
    for (const [key, { mime, bytes }] of resources) {
      await fs.writeFile(join(dir, String(files.length)), bytes, options);
      files.push({ key, mime, length: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });
    }
    await fs.writeFile(join(dir, 'stage.json'), JSON.stringify({ workId, stagePack, source, warnings, files }), options);
    // ST native saves require a PNG work identity. Publish atomically without replacing another work.
    await fs.writeFile(native, exportOriginalCardPng(blankCover(), card), options);
    check();
    await fs.link(native, target);
  } catch (error) {
    await fs.rm(dir, { recursive: true, force: true });
    throw error;
  }
  // Do not leave a second link: offline transfer rejects multiply linked files.
  await fs.unlink(native);
  return { runtimeId, workId, packId };
}

export function createStageImports({ persistenceRoot, characters, workspaceId, proof }) {
  const root = join(persistenceRoot, 'stage-packs', Buffer.from(workspaceId).toString('hex'));
  let preview, timer, busy = false;
  const lifetime = new AbortController();
  const check = () => {
    if (lifetime.signal.aborted) reject('STAGE_STALE');
    proof('card-import', { runtimeId });
  };
  function release() { clearTimeout(timer); preview = undefined; }
  function take(id) {
    const current = preview;
    if (!current || current.id !== id || Date.now() >= current.expiresAt) reject('STAGE_STALE');
    release();
    return current.result;
  }
  async function invoke(method, input, request) {
    check();
    if (busy) reject('STAGE_BUSY');
    busy = true;
    try {
      if (method === 'close') {
        fields(input, ['previewId']); take(input.previewId);
        return { closed: true };
      }
      if (method === 'importCommit') {
        fields(input, ['previewId', 'confirm', 'usePreset']);
        const result = take(input.previewId);
        if (input.confirm !== true || input.usePreset !== false) reject('STAGE_DENIED');
        return await publish(root, characters, result, check);
      }
      if (method !== 'importPreview') reject('STAGE_INPUT');
      release();
      if (!request) {
        fields(input, ['base64']);
        if (!isValidBase64(input.base64)) reject('STAGE_INPUT');
      }
      const bytes = request ? await upload(request) : Uint8Array.from(Buffer.from(input.base64, 'base64'));
      if (bytes.length > limits.archive) reject('DSH_LIMIT');
      const result = await parse(bytes, AbortSignal.any([lifetime.signal, AbortSignal.timeout(60000)]));
      check();
      const id = randomUUID(), expiresAt = Date.now() + 300000;
      preview = { result, id, expiresAt };
      timer = setTimeout(release, 300000).unref();
      const { source, preset, resources, credits, warnings } = result;
      return { previewId: id, expiresAt, title: source.title, author: source.author, packCount: source.packs.length,
        resourceCount: resources.size, presetTitle: preset?.title ?? null, credits, warnings };
    } catch (error) {
      if (/^(?:DSH_|STAGE_|HOST_02_)/.test(error.code)) throw error;
      reject('STAGE_IMPORT');
    } finally { busy = false; }
  }
  async function read(scope) {
    const match = scope.runtimeId === runtimeId && /^stage-([a-f0-9-]{36})\.png$/.exec(scope.workId);
    if (!match) return {};
    const dir = join(root, match[1]);
    let manifest;
    try { manifest = JSON.parse(await readBoundFile(dir, 'stage.json')); }
    catch (error) { if (error.code === 'ENOENT') return {}; reject('STAGE_PACK'); }
    if (manifest.workId !== scope.workId || !Array.isArray(manifest.files)) reject('STAGE_PACK');
    const pack = validateStagePack(manifest.stagePack);
    const files = new Map(manifest.files.map(({ key, mime, length }, index) => [key, { mime, length, name: String(index) }]));
    const available = new Set(await fs.readdir(dir));
    for (const [key, file] of files) if (!available.has(file.name)) files.delete(key);
    async function withMedia(key, consume) {
      const file = files.get(key);
      if (!file) reject('STAGE_ASSET');
      return withBoundFile(dir, file.name, async handle => {
        const { size, nlink } = await handle.stat();
        if (nlink !== 1 || size > limits.file || size !== file.length) reject('STAGE_ASSET');
        // The longest signature is an Ogg packet after the 255-byte segment table.
        const header = Buffer.alloc(Math.min(290, size));
        const { bytesRead } = await handle.read(header, 0, header.length, 0);
        if (bytesRead !== header.length || mediaType(key, header) !== file.mime) reject('STAGE_ASSET');
        return consume(handle, file);
      });
    }
    return { pack, files, withMedia, load: key => withMedia(key, handle => handle.readFile()) };
  }
  return { invoke, read, dispose() { lifetime.abort(); release(); } };
}
