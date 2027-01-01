import { readFile } from 'node:fs/promises';

// 宿主通过既有 webServer exact resource 和 connection.requestRejection 挂认证路由；
// connection.fetch.register 只接 /api，不能用它挂本 /assets 路径。不另启静态服务。
export async function createWorkCoverAssetRoute({ assetFile, read = readFile }) {
  const bytes = await read(assetFile);
  if (bytes.length !== 2242861 || bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') {
    throw new Error('WORK_DEFAULT_COVER_ASSET_INVALID: expected the frozen user PNG');
  }
  return Object.freeze({ path: '/assets/rph/work-default-cover.png',
    fetch(request) {
      if (!['GET', 'HEAD'].includes(request.method)) return new Response(null, { status: 405, headers: { allow: 'GET, HEAD' } });
      return new Response(request.method === 'HEAD' ? null : bytes, { status: 200, headers: {
        'content-type': 'image/png', 'content-length': String(bytes.length),
        'cache-control': 'private, max-age=86400', 'x-content-type-options': 'nosniff',
      } });
    },
  });
}
