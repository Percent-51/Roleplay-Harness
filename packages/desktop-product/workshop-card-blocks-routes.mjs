import { Readable } from 'node:stream';
import { dependency, fields, hostError, required } from './batch1-02-host-support.mjs';

export const WORKSHOP_CARD_BLOCKS_ENDPOINT = '/api/rph-0.2/workshop/card-blocks';
const operations = {
  list: ['listBlocks', []], read: ['readBlock', ['blockId']],
  write: ['writeBlock', ['blockId', 'patch', 'expectedRevision']],
  revert: ['revertBlock', ['blockId', 'toRevision']], search: ['searchBlocks', ['query']],
};
const errorStatus = error => error.statusCode ?? (error.code === 'HOST_02_ACCESS' ? 403
  : error.code === 'WORKSHOP_COPY_BLOCK_NOT_FOUND' ? 404
    : ['WORKSHOP_COPY_STALE', 'WORKSHOP_COPY_REVISION_UNAVAILABLE', 'AGENT_AUTHORING_NOT_SUBMITTED'].includes(error.code) ? 409
      : ['WORKSHOP_COPY_INPUT', 'HOST_02_INPUT', 'CARD_BLOCK_READONLY', 'CARD_BLOCK_INPUT'].includes(error.code) || error instanceof SyntaxError ? 400 : 500);

/** 标准 Web Request 路由，宿主注入自己的认证和作品授权。 */
export function createWorkshopCardBlocksRoutes({ service, instanceId, assertRequest, assertAccess, isCurrent = () => true }) {
  required(instanceId, 'instanceId'); dependency(assertRequest, '原请求认证'); dependency(assertAccess, '作品授权');
  dependency(isCurrent, '实例生命周期');
  return Object.entries(operations).map(([operation, [method, parameters]]) => {
    dependency(service?.[method], `统一工坊 ${method}`);
    return { method: 'POST', path: `${WORKSHOP_CARD_BLOCKS_ENDPOINT}/${operation}`,
      async handler(request, authenticationRequest = request) {
        try {
          if (request.method !== 'POST' || !/^application\/json(?:;|$)/iu.test(request.headers.get('content-type') ?? ''))
            throw hostError('WORKSHOP_COPY_INPUT', '请使用 POST application/json 请求。');
          if (!isCurrent()) throw hostError('HOST_02_ACCESS', '当前实例已经关闭或切换。');
          const origin = request.headers.get('origin');
          if (origin && new URL(origin).host !== new URL(request.url).host) throw hostError('HOST_02_ACCESS', '拒绝跨源请求。');
          const principal = await assertRequest(authenticationRequest);
          if (!principal) throw hostError('HOST_02_ACCESS', '当前宿主请求未认证。');
          const input = await request.json();
          fields(input, ['instanceId', 'workId', ...parameters], 'WORKSHOP_COPY_INPUT');
          if (input.instanceId !== instanceId) throw hostError('HOST_02_ACCESS', '实例已经切换。');
          required(input.workId, 'workId');
          if (parameters.some(key => !Object.hasOwn(input, key))) throw hostError('WORKSHOP_COPY_INPUT', '请求缺少该操作的必需字段。');
          if (await assertAccess({ principal, workId: input.workId, operation }) !== true)
            throw hostError('HOST_02_ACCESS', '当前连接未获该作品授权。');
          if (!isCurrent()) throw hostError('HOST_02_ACCESS', '当前实例已经关闭或切换。');
          const value = await service[method](input.workId, ...parameters.map(key => input[key]));
          return Response.json({ ok: true, value }, { headers: { 'cache-control': 'no-store' } });
        } catch (error) {
          return Response.json({ ok: false, error: { code: error.code ?? 'WORKSHOP_COPY_FAILURE', message: error.message } },
            { status: errorStatus(error), headers: { 'cache-control': 'no-store' } });
        }
      } };
  });
}

/** Node 服务器挂载入口：未命中返回 false；命中返回处理完响应的 Promise。 */
export function createWorkshopCardBlocksNodeHandler({ routes }) {
  return (request, response) => {
    const url = new URL(request.url, `http://${request.headers.host ?? 'localhost'}`);
    const route = routes.find(row => row.path === url.pathname);
    if (!route) return false;
    return (async () => {
      const body = ['GET', 'HEAD'].includes(request.method) ? {} : { body: Readable.toWeb(request), duplex: 'half' };
      const result = await route.handler(new Request(url, { method: request.method, headers: request.headers, ...body }), request);
      response.writeHead(result.status, Object.fromEntries(result.headers));
      response.end(Buffer.from(await result.arrayBuffer()));
    })();
  };
}
