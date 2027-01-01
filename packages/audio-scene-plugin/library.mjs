import { mkdir, readdir, realpath, open, writeFile } from 'node:fs/promises';
import { resolve, relative, isAbsolute, extname, basename } from 'node:path';
import { isValidBase64 } from '../compatibility/base64.mjs';

const mediaTypes = { '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.flac': 'audio/flac', '.webm': 'audio/webm' };
const failure = (code, message) => Object.assign(new Error(message), { code });
const maxTrackBytes = 20 * 1024 * 1024;

/** 宿主读取唯一用户目录；guest 和客户端只得到曲库 ID。 */
export function createAudioLibrary({ dataRoot }) {
  const root = resolve(dataRoot, 'audio');
  let files = new Map();
  async function scan() {
    const next = new Map(), tracks = [];
    let actualRoot;
    try { actualRoot = await realpath(root); }
    catch (error) { if (error.code !== 'ENOENT') throw error; files = next; return tracks; }
    async function visit(directory, parts) {
      for (const entry of (await readdir(directory, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
        const location = resolve(directory, entry.name), segments = [...parts, entry.name];
        // 链接能够把用户曲库变成任意宿主文件读取入口，不跟随它。
        if (entry.isSymbolicLink()) continue;
        if (entry.isDirectory()) { await visit(location, segments); continue; }
        if (!entry.isFile() || !mediaTypes[extname(entry.name).toLowerCase()]) continue;
        const kind = parts[0] === 'sfx' ? 'sfx' : 'bgm', tag = parts[kind === 'sfx' ? 1 : 0];
        if (!tag) continue;
        const id = segments.join('/');
        tracks.push({ id, kind, tag, name: basename(entry.name, extname(entry.name)) });
        next.set(id, { location, actualRoot, mediaType: mediaTypes[extname(entry.name).toLowerCase()], kind });
      }
    }
    await visit(actualRoot, []); files = next;
    return tracks;
  }
  async function asset(trackId, signal) {
    await scan();
    signal?.throwIfAborted();
    const row = files.get(trackId);
    if (!row) throw failure('AUDIO_TRACK_MISSING', '曲库中找不到这段音频，请重新读取曲库');
    const actual = await realpath(row.location), local = relative(row.actualRoot, actual);
    if (!local || isAbsolute(local) || local === '..' || local.startsWith('../') || local.startsWith('..\\'))
      throw failure('AUDIO_LIBRARY_PATH', '音频文件已离开用户曲库目录');
    const file = await open(actual, 'r');
    try {
      const { size } = await file.stat();
      if (size > maxTrackBytes) throw failure('AUDIO_RESPONSE_TOO_LARGE', '曲库音频超过 20 MiB');
      if (!size) throw failure('AUDIO_MEDIA_ERROR', '曲库音频为空');
      const bytes = Buffer.alloc(size);
      for (let offset = 0; offset < size;) {
        signal?.throwIfAborted();
        const { bytesRead } = await file.read(bytes, offset, Math.min(size - offset, 256 * 1024));
        if (!bytesRead) throw failure('AUDIO_MEDIA_ERROR', '音频在读取过程中被截断');
        offset += bytesRead;
      }
      signal?.throwIfAborted();
      return { id: trackId, kind: row.kind, mediaType: row.mediaType, url: `data:${row.mediaType};base64,${bytes.toString('base64')}` };
    } finally { await file.close(); }
  }
  async function importTrack({ fileName, kind = 'bgm', tag = '日常', base64 } = {}) {
    if (!['bgm', 'sfx'].includes(kind)) throw failure('AUDIO_IMPORT_INVALID', '音轨类型须为 bgm 或 sfx');
    const cleanTag = String(tag ?? '').trim().replace(/[\\/:*?"<>|\x00-\x1f]+/g, '_');
    if (!cleanTag || cleanTag === '.' || cleanTag === '..' || cleanTag.length > 40) {
      throw failure('AUDIO_IMPORT_INVALID', '场景标签须为 1–40 字的合法名称');
    }
    const rawName = basename(String(fileName ?? '').trim());
    const ext = extname(rawName).toLowerCase();
    if (!rawName || !mediaTypes[ext] || /[\\/:*?"<>|\x00-\x1f]/.test(rawName)) {
      throw failure('AUDIO_IMPORT_INVALID', '仅支持导入 mp3 / ogg / wav / m4a / aac / flac / webm 本地音频文件');
    }
    const rawB64 = String(base64 ?? '').replace(/^data:[^,]+;base64,/i, '').replace(/\s+/g, '');
    if (!rawB64 || rawB64.length > 4 * Math.ceil(maxTrackBytes / 3) || !isValidBase64(rawB64))
      throw failure('AUDIO_IMPORT_INVALID', '音频须为不超过 20 MiB 的有效 Base64');
    const bytes = Buffer.from(rawB64, 'base64');
    if (!bytes.length || bytes.length > maxTrackBytes) {
      throw failure('AUDIO_IMPORT_INVALID', '单个本地音频文件大小须在 1B – 20MB 之间');
    }
    const targetDir = kind === 'sfx' ? resolve(root, 'sfx', cleanTag) : resolve(root, cleanTag);
    const localDir = relative(root, targetDir);
    if (!localDir || isAbsolute(localDir) || localDir.startsWith('..')) {
      throw failure('AUDIO_LIBRARY_PATH', '目标路径超出本地音频库目录');
    }
    await mkdir(targetDir, { recursive: true });
    const targetFile = resolve(targetDir, rawName);
    await writeFile(targetFile, bytes);
    const tracks = await scan();
    const expectedId = kind === 'sfx' ? `sfx/${cleanTag}/${rawName}` : `${cleanTag}/${rawName}`;
    const track = tracks.find(t => t.id === expectedId) ?? { id: expectedId, kind, tag: cleanTag, name: basename(rawName, ext) };
    return { track, tracks };
  }
  return { scan, asset, importTrack };
}
