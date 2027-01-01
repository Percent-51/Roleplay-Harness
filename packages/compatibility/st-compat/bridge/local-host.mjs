import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { buildCardBridgeDocument } from './document.mjs';

/** Independent loopback origin. No models, credentials, shell files or other HTTP routes. */
export async function createLocalCardBridgeHost({ hostname = '127.0.0.1' } = {}) {
  if (hostname !== '127.0.0.1') throw new Error('卡片 bridge 只绑定本机 loopback');
  const documents = new Map();
  const server = createServer(async (request, response) => {
    const path = request.url?.replace(/\/rpc$/, ''), entry = documents.get(path);
    if (!entry) { response.writeHead(404); response.end(); return; }
    if (request.method === 'POST' && request.url.endsWith('/rpc')) {
      let method;
      try {
        const chunks = []; let bytes = 0; for await (const chunk of request) { bytes += chunk.length; if (bytes > 1024 * 1024) throw new Error('请求过大'); chunks.push(chunk); }
        const input = JSON.parse(Buffer.concat(chunks).toString());
        method = input.method;
        if (input.token !== entry.token || request.headers.origin !== origin) throw new Error('卡片通道身份不符');
        const value = await entry.dispatch(input.method, input.args);
        response.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); response.end(JSON.stringify({ value }));
      } catch (error) {
        const writing = method === 'st.worldbook.write' || /^(?:setChatMessages|createChatMessages|replaceVariables|insertOrAssignVariables|mvu\.replaceMvuData)$/.test(method ?? '');
        console.error(`${writing ? '该脚本的写入失败了' : '该脚本的 API 调用失败了'}：${method ?? 'RPC'}（HTTP 400，${error.code ?? 'ST_BRIDGE_FAILED'}）：${error.message}`);
        response.writeHead(400, { 'content-type': 'application/json; charset=utf-8' }); response.end(JSON.stringify({ error: { code: error.code ?? 'ST_BRIDGE_FAILED',
        message: /^(ST_WORLDBOOK_|ST_COMMAND_|ST_API_|ST_SESSION_|ST_COMMIT_|ST_MVU_)/.test(error.code ?? '') ? error.message : '卡片 API 操作未完成' } })); }
      return;
    }
    if (request.method !== 'GET' || request.url !== path) { response.writeHead(404); response.end(); return; }
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' });
    response.end(entry.html);
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, hostname, resolve); });
  const origin = `http://${hostname}:${server.address().port}`;
  return Object.freeze({ origin,
    provision(input) {
      const path = `/card/${randomUUID()}`; documents.set(path, { html: buildCardBridgeDocument({ ...input, rpcPath: path + '/rpc' }), token: input.token,
        dispatch: input.dispatch ?? (() => { throw new Error('卡片 API 未声明'); }) });
      return Object.freeze({ url: origin + path, origin, release: () => documents.delete(path) });
    },
    async close() { documents.clear(); await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())); },
  });
}
