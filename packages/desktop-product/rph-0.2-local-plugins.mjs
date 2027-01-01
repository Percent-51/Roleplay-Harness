import { randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { lstat, readdir, unlink } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { PassThrough } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { PORTABLE_ZIP_LIMITS } from '../compatibility/safe-zip-reader.mjs';
import { readPluginPackage } from '../local-plugins/manifest.mjs';
import { fields, hostError, required } from './batch1-02-host-support.mjs';

const { maxArchiveBytes } = PORTABLE_ZIP_LIMITS;
const magic = Buffer.from([0x50, 0x4b, 3, 4]);

async function* zipBytes(stream) {
  let total = 0;
  for await (const chunk of stream) {
    if (total + chunk.length > maxArchiveBytes) throw hostError('ZIP_LIMIT', '插件 ZIP 超限');
    for (let i = 0; i < chunk.length && total + i < magic.length; i++) {
      if (chunk[i] !== magic[total + i]) throw hostError('ZIP_MAGIC', '请选择 ZIP');
    }
    total += chunk.length;
    yield chunk;
  }
  if (total < magic.length) throw hostError('ZIP_MAGIC', '请选择 ZIP');
}

// The bootstrap owns the exclusive data-root lock through close(). Never scan user-selected paths.
export async function createPluginUpload({ dataRoot, rpc, json, timeoutMs = 120_000 }) {
  for (const entry of await readdir(dataRoot, { withFileTypes: true })) {
    if (entry.isFile() && /^\.rph-plugin-upload-[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}\.zip$/.test(entry.name))
      await unlink(join(dataRoot, entry.name));
  }
  let active, closed = false;
  async function receive(req, input) {
    const source = join(dataRoot, `.rph-plugin-upload-${randomUUID()}.zip`);
    const output = createWriteStream(source, { flags: 'wx', mode: 0o600 });
    const closedFile = new Promise(resolve => output.once('close', resolve));
    let created = false;
    output.once('open', () => { created = true; });
    const abort = () => input.destroy(hostError('PLUGIN_UPLOAD_ABORTED', '上传中断'));
    const timer = setTimeout(() => input.destroy(hostError('PLUGIN_UPLOAD_TIMEOUT', '上传超时')), timeoutMs);
    try {
      // Keep the HTTP socket outside pipeline so validation errors can still return JSON.
      req.once('error', abort);
      try {
        await pipeline(req.pipe(input), zipBytes, output);
      } finally {
        clearTimeout(timer);
        req.off('error', abort);
        req.unpipe(input);
        req.resume();
      }
      if (closed) throw hostError('PLUGIN_UPLOAD_ABORTED', '宿主正在关闭');
      return await rpc.install({ source });
    } finally {
      // An early stream failure can precede the asynchronous file open on Windows.
      await closedFile;
      if (created) await unlink(source);
    }
  }
  return {
    async handle(req, res) {
      const fail = (status, code) => {
        req.resume();
        json(res, status, { ok: false, error: { code } }, req.complete ? {} : { connection: 'close' });
      };
      if (!rpc || closed) return fail(404, 'PLUGIN_UNAVAILABLE');
      if (req.method !== 'POST') return fail(405, 'PLUGIN_POST_REQUIRED');
      if (!/^application\/(?:octet-stream|zip)(?:;|$)/i.test(req.headers['content-type'] ?? ''))
        return fail(415, 'PLUGIN_ZIP_TYPE');
      if (Number(req.headers['content-length']) > maxArchiveBytes) return fail(413, 'ZIP_LIMIT');
      if (active) return fail(409, 'PLUGIN_UPLOAD_BUSY');
      const input = new PassThrough();
      active = { input, done: receive(req, input) };
      try {
        const value = await active.done;
        json(res, 200, { ok: true, value });
      } catch (error) {
        const code = /^(PLUGIN|ZIP)_[A-Z0-9_]+$/.test(error.code) ? error.code : 'PLUGIN_OPERATION_FAILED';
        const status = { ZIP_LIMIT: 413, PLUGIN_UPLOAD_TIMEOUT: 408, PLUGIN_MARKET_CONFLICT: 409 }[code] ?? 400;
        fail(status, code);
      } finally { active = undefined; }
    },
    async close() {
      closed = true;
      active?.input.destroy();
      if (active) await Promise.allSettled([active.done]);
    },
  };
}

const localPath = path => typeof path === 'string' && isAbsolute(path) && !/^[\\/]{2}/.test(path);
const unavailable = 'PLUGIN_BUNDLED_UNAVAILABLE';

async function bundledManifest(id, source) {
  if (!localPath(source)) return null;
  try {
    if (!(await lstat(source)).isDirectory()) return null;
    const { manifest } = await readPluginPackage(source);
    return manifest.id === id ? manifest : null;
  } catch {
    return null;
  }
}

export function createLocalPluginsRpc(market, { bundledSources } = {}) {
  async function invoke(method, input, installOptions) {
    fields(input, method === 'install' ? ['source'] : method === 'enable' ? ['id','review'] : ['id']);
    if (method === 'install') {
      const path = required(input.source,'source');
      if (!localPath(path)) throw hostError('PLUGIN_PACKAGE_PATH','请选择本机目录或 ZIP 文件');
    } else required(input.id,'id');
    if (method === 'enable' && !input.review) throw hostError('PLUGIN_REVIEW_REQUIRED','请先核对并确认插件权限');
    try {
      const { directory, errors, ...row } = await market[method](input.source ?? input.id,
        method === 'install' ? installOptions : input.review);
      return row;
    } catch (error) {
      const code = /^(PLUGIN|ZIP)_[A-Z0-9_]+$/.test(error.code) ? error.code : 'PLUGIN_OPERATION_FAILED';
      throw hostError(code, '本地插件操作失败，请重新检查安装包及权限声明');
    }
  }
  const rpc = { listPublic(input) { fields(input,[]); return market.listPublic(); },
    install: input => invoke('install',input), enable: input => invoke('enable',input),
    disable: input => invoke('disable',input), uninstall: input => invoke('uninstall',input) };
  if (market.readExecution && market.setExecution) {
    rpc.readExecution = input => { fields(input,[]); return market.readExecution(); };
    rpc.setExecution = input => {
      fields(input,['enabled','expectedRevision']);
      if (typeof input.enabled !== 'boolean' || !Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0)
        throw hostError('HOST_02_INPUT','请核对开关状态和版本。');
      return market.setExecution(input);
    };
  }
  if (!bundledSources) return rpc;
  const sources = new Map([...bundledSources].filter(([id]) => id === 'translation' || id === 'scene-audio'));
  return {
    ...rpc,
    async listBundled(input) {
      fields(input, []);
      return Promise.all([...sources].map(async ([id, source]) => {
        const manifest = await bundledManifest(id, source);
        if (!manifest) return { id, code: unavailable };
        const { name, version, permissions, capabilities } = manifest;
        return { id, name, version, permissions, capabilities };
      }));
    },
    async installBundled(input) {
      fields(input, ['id']);
      const id = required(input.id, 'id'), source = sources.get(id);
      if (!await bundledManifest(id, source)) throw hostError(unavailable, '随包插件来源不可用');
      return invoke('install', { source }, { expectedId: id });
    },
  };
}
