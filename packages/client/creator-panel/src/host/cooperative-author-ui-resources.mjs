import { readFile } from 'node:fs/promises';
import { isAbsolute, posix } from 'node:path';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual, types } from 'node:util';
import { nativeViewUrl } from '../../../runtime-shell/view-policy.mjs';
import { createCooperativeWorkDocument } from '../../../runtime-shell/cooperative-work-ui-document-lifecycle.product-0.1-assembly.mjs';
import { authorUiError, exactAuthorUiInput, resolveAuthorUiRow, readAuthorUiRecovery, createCooperativeAuthorUiReads } from './cooperative-author-ui-reads.mjs';

export const AUTHOR_PROGRAM_UI_FORMAT = 'cooperative-author-program-ui-resource@1';
export const AUTHOR_PROGRAM_UI_EXTRA_METHODS = Object.freeze({ authorProgramResourceRead: 'authorProgramResourceRead',
  authorProgramCommittedRead: 'authorProgramCommittedRead', authorProgramRecoveryRead: 'authorProgramRecoveryRead' });
const fail = (...args) => { throw authorUiError(...args); };
const text = value => typeof value === 'string' && value.trim().length > 0;
const safePath = value => text(value) && !value.startsWith('/') && !/[\\?#%\u0000]/u.test(value) &&
  value.split('/').every(part => part && part !== '.' && part !== '..');
const json = value => JSON.stringify(value).replaceAll('<', '\\u003c');
const html = value => String(value).replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
const clone = value => structuredClone(value);

export function validateAuthorUiSource(source) {
  exactAuthorUiInput(source, ['sourceId', 'surfaceId', 'title', 'modulePath', 'mountExport', 'sources']);
  if (![source.sourceId, source.surfaceId, source.title].every(text) || !safePath(source.modulePath) ||
    !/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(source.mountExport) || !Array.isArray(source.sources) || !source.sources.length)
    fail('WORK_UI_SOURCE_INVALID', '作者UI须有受信source身份、mount export与完整文件inventory。');
  const inventory = new Map();
  for (const row of source.sources) {
    exactAuthorUiInput(row, ['path', 'file', 'mime']);
    const local = typeof row.file === 'string' && !row.file.startsWith('\\\\') && (isAbsolute(row.file) || /^file:\/\//u.test(row.file));
    if (!safePath(row.path) || !local || !['text/javascript', 'text/css'].includes(row.mime) || inventory.has(row.path))
      fail('WORK_UI_SOURCE_INVALID', '源inventory须为唯一安全相对路径、绝对本地file与明确ESM/CSS类型。');
    if (/^file:\/\//u.test(row.file) && (new URL(row.file).protocol !== 'file:' || new URL(row.file).hostname)) fail('WORK_UI_SOURCE_INVALID', '源file须为本地文件。');
    inventory.set(row.path, row);
  }
  if (inventory.get(source.modulePath)?.mime !== 'text/javascript') fail('WORK_UI_SOURCE_INVALID', '入口模块不在受信ESM inventory。');
  return clone(source);
}

function validateClosure(rows) {
  const inventory = new Map(rows.map(row => [row.path, row]));
  for (const row of rows) {
    const refs = row.mime === 'text/javascript' ? [...row.content.matchAll(/(?:\b(?:import|export)\s+(?:[^;]*?\s+from\s*)?|\bimport\s*\(\s*)['"]([^'"]+)['"]/gu)].map(match => match[1]) :
      [...row.content.matchAll(/(?:@import\s+['"]|url\(\s*['"]?)([^'"\s)]+)["']?/gu)].map(match => match[1]);
    for (const ref of refs) {
      if (!ref.startsWith('./') && !ref.startsWith('../') || /[\\?#%]/u.test(ref)) fail('WORK_UI_SOURCE_CLOSURE', '资源只能引用inventory内的相对ESM/CSS。');
      const resolved = posix.normalize(posix.join(posix.dirname(row.path), ref));
      if (!safePath(resolved) || !inventory.has(resolved)) fail('WORK_UI_SOURCE_CLOSURE', `作者资源闭包缺少：${resolved}`);
    }
  }
}

/** 同原native server/connection的exact资源；不启动server，不建立owner或模型。 */
export function createNativeCooperativeAuthorUiResourceInstaller({ ctx, readSource = readFile, makeId = randomUUID }) {
  const webServer = ctx.get('webServer'), connection = ctx.get('connection'), cache = new Map();
  if ([webServer?.getOrigin, webServer?.register, connection?.authenticatedUrl, connection?.authorizeIndex].some(fn => typeof fn !== 'function'))
    throw new TypeError('Original native webServer/connection required');
  let stopped = false;
  const release = row => {
    const errors = [];
    for (const handle of [...row.handles].reverse()) {
      if (handle.released) continue;
      try { handle.off(); handle.released = true; } catch (error) { errors.push(error); }
    }
    if (!errors.length) cache.delete(row.grantId);
    if (errors.length) throw new AggregateError(errors, 'Author program resource cleanup failed');
  };
  async function install(input) {
    exactAuthorUiInput(input, ['binding', 'descriptor', 'source', 'recovery', 'shellOrigin']);
    if (stopped) fail('WORK_UI_RESOURCE_UNAVAILABLE', '作者程序资源寿命已结束。', 503);
    const source = validateAuthorUiSource(input.source);
    exactAuthorUiInput(input.descriptor, ['binding', 'actions', 'views']);
    exactAuthorUiInput(input.recovery, ['binding', 'requests']);
    if (['actions', 'views'].some(key => !Array.isArray(input.descriptor[key]) || input.descriptor[key].some(id => !text(id)) ||
      new Set(input.descriptor[key]).size !== input.descriptor[key].length) || !Array.isArray(input.recovery.requests))
      fail('WORK_UI_SOURCE_INVALID', '资源须携带准确descriptor和恢复身份。');
    const requestIds = new Set();
    for (const request of input.recovery.requests) {
      exactAuthorUiInput(request, ['requestId', 'operationId', 'actionId', 'status']);
      if (![request.requestId, request.operationId].every(text) || !input.descriptor.actions.includes(request.actionId) ||
        !['unknown', 'accepted'].includes(request.status) || requestIds.has(request.requestId))
        fail('WORK_UI_RECOVERY_INVALID', '资源恢复只能包含本表面原未确认请求身份。');
      requestIds.add(request.requestId);
    }
    if (!isDeepStrictEqual(input.binding, input.descriptor.binding) || !isDeepStrictEqual(input.binding, input.recovery.binding) ||
      input.binding.surfaceId !== source.surfaceId) fail('WORK_UI_BINDING_MISMATCH', '受信资源、descriptor和恢复信息不是同一表面。');
    const grantId = makeId(), channelId = makeId();
    if (!text(grantId) || !text(channelId) || cache.has(grantId)) fail('WORK_UI_CHANNEL_INVALID', '资源须有新的临时grant/channel。');
    const row = { grantId, handles: [], task: null }; cache.set(grantId, row);
    row.task = (async () => {
      try {
        const settled = await Promise.allSettled(source.sources.map(async item => ({ ...item,
          content: String(await readSource(item.file.startsWith('file:') ? new URL(item.file) : item.file, 'utf8')) })));
        const rejected = settled.find(row => row.status === 'rejected');
        if (rejected) throw rejected.reason;
        const content = settled.map(row => row.value);
        validateClosure(content);
        if (stopped) fail('WORK_UI_RESOURCE_UNAVAILABLE', '作者程序资源寿命已结束。', 503);
        const origin = webServer.getOrigin();
        nativeViewUrl(new URL('/', origin).href, input.shellOrigin);
        const prefix = `/api/roleplay-harness-work-ui/author-program/${encodeURIComponent(input.binding.instanceId)}/${encodeURIComponent(source.surfaceId)}/${encodeURIComponent(grantId)}/`;
        const documentUrl = connection.authenticatedUrl(new URL(prefix, origin).href);
        const moduleUrl = new URL(source.modulePath, new URL(prefix, origin)).href;
        const resource = { binding: clone(input.binding), channelId, documentUrl, shellOrigin: input.shellOrigin, title: source.title };
        let body = createCooperativeWorkDocument({ ...resource, moduleUrl }, source.mountExport);
        const payload = { sourceId: source.sourceId, descriptor: clone(input.descriptor), recovery: clone(input.recovery) };
        body = body.replace('</head>', content.filter(row => row.mime === 'text/css').map(row =>
          `<link rel="stylesheet" href="${html(new URL(row.path, new URL(prefix, origin)).href)}">`).join('') + '</head>')
          .replace('<div id="work"></div>', `<div id="work"></div><script type="application/json" id="author-program-resource">${json(payload)}</script>`);
        const routes = [{ path: '', mime: 'text/html', content: body }, ...content];
        for (const route of routes) {
          if (stopped) fail('WORK_UI_RESOURCE_UNAVAILABLE', '作者程序资源寿命已结束。', 503);
          const off = webServer.register({ kind: 'exact', path: prefix + route.path, handler(request, response) {
            const url = new URL(request.url, origin), index = route.path === '';
            const auth = index ? { method: request.method, headers: request.headers, url: `/${url.search}` } : request;
            if (!connection.authorizeIndex(auth, response)) return;
            if (request.method !== 'GET' || !index && url.search) {
              response.writeHead(400, { 'cache-control': 'no-store' }); response.end(); return;
            }
            response.writeHead(200, { 'content-type': route.mime + '; charset=utf-8', 'cache-control': 'no-store',
              'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff' }); response.end(route.content);
          } });
          if (typeof off !== 'function') fail('WORK_UI_RESOURCE_INSTALL_INVALID', '原注册器没有返回释放句柄。');
          row.handles.push({ off, released: false });
        }
        return resource;
      } catch (error) {
        try { release(row); } catch (cleanup) {
          throw Object.assign(new AggregateError([error, cleanup], 'Author program resource registration and cleanup failed'), {
            cause: error, retryCleanup: async () => release(row) });
        }
        throw error;
      }
    })();
    return row.task;
  }
  async function dispose() {
    stopped = true;
    const rows = [...cache.values()], errors = [];
    await Promise.allSettled(rows.map(row => row.task));
    for (const row of rows) try { release(row); } catch (error) { errors.push(error); }
    if (errors.length) throw Object.assign(new AggregateError(errors, 'Author program resource dispose failed'), { retryCleanup: dispose });
  }
  return { install, status: () => ({ stopped, grants: [...cache.keys()] }), dispose };
}

/** caller并入原gateway/extraMethods；cap getter不把静态declared冒成ready。 */
export function createCooperativeAuthorUiResources({ getBindings, resolveAuthorUiSource, installer, shellOrigin }) {
  if (typeof getBindings !== 'function' || resolveAuthorUiSource !== undefined && typeof resolveAuthorUiSource !== 'function')
    throw new TypeError('Original getBindings and optional synchronous resolveAuthorUiSource required');
  const available = () => typeof resolveAuthorUiSource === 'function' && typeof installer?.install === 'function' && installer.status().stopped === false;
  const reads = createCooperativeAuthorUiReads({ getBindings });
  return { ...reads, extraMethods: AUTHOR_PROGRAM_UI_EXTRA_METHODS, available,
    getCapability: () => available() ? { enabled: true, endpoint: '/api/cooperative-work-ui', resourceMethod: 'authorProgramResourceRead',
      committedMethod: 'authorProgramCommittedRead', recoveryMethod: 'authorProgramRecoveryRead' } : undefined,
    async authorProgramResourceRead(input) {
      exactAuthorUiInput(input, ['target']);
      const current = resolveAuthorUiRow(getBindings, input.target);
      if (!available()) fail('WORK_UI_RESOURCE_UNAVAILABLE', '原宿主没有启用作者程序资源。', 503);
      const value = resolveAuthorUiSource(clone(current.work));
      if (types.isPromise(value)) {
        Promise.prototype.then.call(value, undefined, () => {});
        fail('WORK_UI_SOURCE_INVALID', '作者UI source登记必须同步。');
      }
      if (value === undefined) fail('WORK_UI_RESOURCE_UNAVAILABLE', '此准确Work没有获准UI source。', 404);
      const source = validateAuthorUiSource(value);
      const binding = current.declaration.surfaces.find(row => row.surfaceId === source.surfaceId);
      if (!binding) fail('WORK_UI_BINDING_MISMATCH', '受信source没有对应的获准表面。');
      const resolved = resolveAuthorUiRow(getBindings, input.target, binding), surface = resolved.surface;
      const descriptor = { binding: clone(surface.binding), actions: [...surface.actions], views: [...surface.views] };
      const recovery = readAuthorUiRecovery(resolved);
      const resource = await installer.install({ binding: surface.binding, descriptor, source, recovery, shellOrigin });
      if (!isDeepStrictEqual(resource.binding, binding)) fail('WORK_UI_BINDING_MISMATCH', '原installer返回了其他表面的资源。');
      return { format: AUTHOR_PROGRAM_UI_FORMAT, resource, descriptor, recovery };
    },
  };
}
