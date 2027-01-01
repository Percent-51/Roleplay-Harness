import { mkdir, appendFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { resolveInstalledNativeLayout } from './installed-native-layout.mjs';
import { initializeInstalledNativeProfile } from './installed-native-profile.mjs';
import { createManagedDshTavernService } from '../runtime-adapters/dsh-tavern/managed-service.mjs';

export const TAVERN_WINDOW_PATH = '/desktop02-tavern';
export const TAVERN_START_PATH = '/desktop02-tavern-start';
export const TAVERN_WINDOW_PAGE = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>Tavern</title></head><body style="font:16px system-ui;padding:32px"><p role="status">正在启动 Tavern…</p><script>
fetch('${TAVERN_START_PATH}',{method:'POST',headers:{'content-type':'application/json'},body:'{}'}).then(async response=>{
  const result=await response.json();if(!response.ok)throw Error(result.error);
  location.replace(result.url);
}).catch(error=>{document.querySelector('[role=status]').textContent='Tavern 启动失败：'+error.message+'。关闭窗口后检查客户端日志。';});
</script></body></html>`;

async function allocatePort() {
  const server = createServer();
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const port = server.address().port;
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  return port;
}

/** 原 profile + 原受管 CLI；客户端退出时同 owner 正常停止。 */
export function createPortableTavern({ productRoot, dataRoot, nodeExecutable }, dependencies = {}) {
  const resolveLayout = dependencies.resolveLayout ?? resolveInstalledNativeLayout;
  const initialize = dependencies.initialize ?? initializeInstalledNativeProfile;
  const createService = dependencies.createService ?? createManagedDshTavernService;
  const portOf = dependencies.allocatePort ?? allocatePort;
  const log = dependencies.log ?? (async (event, details = {}) => {
    await mkdir(join(dataRoot, 'logs'), { recursive: true });
    await appendFile(join(dataRoot, 'logs', 'tavern-entry.jsonl'), JSON.stringify({ time: Date.now(), event, ...details }) + '\n');
  });
  let service, starting, closed = false;
  return {
    start() {
      if (closed) throw new Error('Tavern 已随客户端关闭');
      if (starting) return starting;
      starting = (async () => {
        const native = await resolveLayout({ productRoot, instanceRoot: dataRoot });
        await initialize(native);
        const port = await portOf();
        service = createService({ ...native, port, nodeExecutable });
        await service.start();
        await log('tavern-ready', { version: '3.3.0', cliVersion: '0.2.1-rc.2', port, dataRoot: native.profile.dataRoot });
        return { url: service.webUrl };
      })().catch(async error => {
        await log('tavern-start-failed', { code: error.code ?? 'TAVERN_START', message: error.message });
        throw error;
      });
      return starting;
    },
    async close() {
      closed = true;
      if (starting) { try { await starting; } catch { /* 原错误已交请求与日志；仍停止同一 owned service。 */ } }
      if (service) { await service.stop(); await log('tavern-stopped'); }
    },
  };
}
