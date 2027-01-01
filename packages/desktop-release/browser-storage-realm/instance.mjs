import { randomUUID } from 'node:crypto';
import { open, readFile, mkdir } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { browserStoragePartition } from './main.mjs';

const valid = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);

/** 新 usage 的实例身份；仅实例 owner 调用，不扫描旧 profile 或凭据。 */
export async function readOrCreateBrowserStorageInstanceId(instanceRoot, { fs = { open, readFile, mkdir }, uuid = randomUUID } = {}) {
  if (typeof instanceRoot !== 'string' || !isAbsolute(instanceRoot)) throw new TypeError('browser storage: absolute instanceRoot required');
  await fs.mkdir(instanceRoot, { recursive: true });
  const path = join(instanceRoot, 'browser-storage-instance.json');
  const read = async () => {
    const record = JSON.parse(await fs.readFile(path, 'utf8'));
    if (record?.contract !== 'rph-browser-storage-instance@1' || !valid(record.instanceId)) {
      throw Object.assign(new Error('browser storage: invalid existing instance identity'), { code: 'BROWSER_STORAGE_INSTANCE_INVALID' });
    }
    return Object.freeze({ instanceId: record.instanceId, path });
  };
  try { return await read(); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  const instanceId = uuid();
  if (!valid(instanceId)) throw new TypeError('browser storage: uuid generator returned invalid identity');
  let handle;
  try { handle = await fs.open(path, 'wx'); }
  catch (error) { if (error.code === 'EEXIST') return read(); throw error; }
  // fsync 失败保留创建的文件与原 Error，调用者不得以它当已确认成功。
  try { await handle.writeFile(JSON.stringify({ contract: 'rph-browser-storage-instance@1', instanceId }) + '\n'); await handle.sync(); }
  catch (error) { try { await handle.close(); } catch {} throw error; }
  await handle.close();
  return Object.freeze({ instanceId, path });
}

/** scope 与稳定内容 origins 首次绑定持久化，后继端口/随机 origin 漂移明确拒绝。 */
export function createBrowserStorageOriginRegistry(instanceRoot, { fs = { open, readFile, mkdir } } = {}) {
  if (typeof instanceRoot !== 'string' || !isAbsolute(instanceRoot)) throw new TypeError('browser storage: absolute instanceRoot required');
  return Object.freeze({
    async assertBinding(descriptor) {
      const directory = join(instanceRoot, 'browser-storage-origins');
      await fs.mkdir(directory, { recursive: true });
      const path = join(directory, browserStoragePartition(descriptor).slice('persist:'.length) + '.json');
      const expected = { contract: 'rph-browser-storage-origin@1',
        binding: Object.fromEntries(['instanceId', 'runtimeId', 'workId', 'sessionId'].map(key => [key, descriptor[key]])),
        stableOrigins: [...descriptor.stableOrigins] };
      const read = async () => {
        const record = JSON.parse(await fs.readFile(path, 'utf8'));
        if (JSON.stringify(record) !== JSON.stringify(expected)) throw Object.assign(new Error('browser storage: persisted scope/origin binding differs'), { code: 'BROWSER_STORAGE_ORIGIN_DRIFT' });
        return path;
      };
      try { return await read(); } catch (error) { if (error.code !== 'ENOENT') throw error; }
      let handle;
      try { handle = await fs.open(path, 'wx'); }
      catch (error) { if (error.code === 'EEXIST') return read(); throw error; }
      try { await handle.writeFile(JSON.stringify(expected) + '\n'); await handle.sync(); }
      catch (error) { try { await handle.close(); } catch {} throw error; }
      await handle.close();
      return path;
    },
  });
}
