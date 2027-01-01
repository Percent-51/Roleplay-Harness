import { extendedCatalog } from './rph-0.2-builtin-works.mjs';
import { installStageFrames } from './st-stage-frames.mjs';
import { inspectDesktopSources } from './desktop-package-inspection.mjs';
import { readFile } from 'node:fs/promises';
import * as projectIo from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRph02RealHostAdapter } from './rph-0.2-real-host-adapter.mjs';
import { checkedPath, absoluteRoot } from './rph-0.2-real-host-files.mjs';
import { hostError, diagnose, fields } from './batch1-02-host-support.mjs';
import { inspectCreatorDocumentProject } from '../../scripts/creator-project-session.mjs';
import { dshBlankCreatorSource } from '../runtime-adapters/dsh-tavern/creator-new-work.candidate.mjs';
import { EXTERNAL_MIGRATION_ENDPOINT_02 } from './rph-0.2-external-migration-service.mjs';
import { CARD_IMPORT_ENDPOINT_02 } from './rph-0.2-card-import.mjs';
import { ECOSYSTEM_ENDPOINTS_02 } from './rph-0.2-ecosystem.mjs';
import { WORKSHOP_CARD_BLOCKS_ENDPOINT } from './workshop-card-blocks-routes.mjs';

export const inject = ['webServer', 'connection'];
export const RPH02_DESKTOP_PATH = '/rph-0.2';
const owners = new WeakMap();
const assetNames = ['client.js', 'creator.mjs', 'boot.mjs'];

/** Read-only package preflight; no rebuild, process launch, provider call or user data mutation. */
export async function inspectRph02DesktopPackage({ clientBundlePath, sourceOverrides, lwnOnly = false } = {}) {
  const pkg = await inspectDesktopSources({ clientBundlePath, sourceOverrides, extendedCatalog: lwnOnly ? undefined : extendedCatalog });
  return { ...pkg, manifest: Object.freeze({ ...pkg.manifest,
    routes: [RPH02_DESKTOP_PATH, ...assetNames.map(name => `${RPH02_DESKTOP_PATH}/assets/${name}`),
      pkg.cover.path, '/api/rph-0.2', '/api/rph-0.2/events', '/api/rph-0.2/workshop', '/api/rph-0.2/desktop-drafts', CARD_IMPORT_ENDPOINT_02, ...Object.values(ECOSYSTEM_ENDPOINTS_02),
      EXTERNAL_MIGRATION_ENDPOINT_02, ...['list', 'read', 'write', 'revert', 'search'].map(operation => `${WORKSHOP_CARD_BLOCKS_ENDPOINT}/${operation}`)],
  }) };
}

const authError = status => Object.assign(hostError(status === 401 ? 'AUTH_REQUIRED' : 'HOST_02_ACCESS',
  status === 401 ? '请通过原桌面登录入口连接' : '原桌面连接未授权本次访问'), { statusCode: status });
function nativeAuthorization(connection, request) {
  const rejected = connection.requestRejection(request);
  if (rejected !== undefined) {
    if (rejected !== 401 && rejected !== 403) throw hostError('DESKTOP_02_AUTH_BINDING', '原认证须返回undefined、401或403');
    throw authError(rejected);
  }
  const origin = request.headers.origin;
  if (request.headers['sec-fetch-site'] === 'cross-site') throw authError(403);
  if (origin !== undefined) {
    const actual = `${request.socket?.encrypted ? 'https' : 'http'}://${request.headers.host}`;
    let same = false; try { same = new URL(origin).origin === new URL(actual).origin; } catch { /* Invalid origins are denied. */ }
    if (!same) throw authError(403);
  }
}
// Upstream bridge keeps finite public errors. Convert only its authorization responses to native HTTP status.
function permissionResponse(response) {
  let deferred;
  return new Proxy(response, { get(target, key) {
    if (key === 'writeHead') return (status, ...args) => {
      if (status === 400) { deferred = [status, args]; return response; }
      return target.writeHead(status, ...args);
    };
    if (key === 'end') return (...args) => {
      if (deferred) {
        let status = deferred[0];
        try {
          const code = JSON.parse(String(args[0])).error?.code;
          if (['HOST_02_ACCESS', 'AGENT_APPROVAL_REQUIRED', 'AGENT_SESSION_INVALID', 'CREATOR_PROJECT_FORBIDDEN'].includes(code)) status = 403;
        } catch { /* Preserve the original non-JSON response/status. */ }
        target.writeHead(status, ...deferred[1]); deferred = undefined;
      }
      return target.end(...args);
    };
    const value = Reflect.get(target, key, target); return typeof value === 'function' ? value.bind(target) : value;
  } });
}
async function send(response, status, bytes, type, headers = {}) {
  if (response.destroyed) return;
  response.writeHead(status, { 'content-type': type, 'content-length': bytes.length,
    'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers });
  await new Promise((resolve, reject) => {
    const failed = error => { response.off('close', close); reject(error); };
    const close = () => { if (!response.writableFinished) failed(hostError('DESKTOP_02_REPLY_CLOSED', '连接在交付前关闭')); };
    response.once('error', failed); response.once('close', close);
    response.end(bytes, () => { response.off('error', failed); response.off('close', close); resolve(); });
  });
}

/** Cordis plugin composition on the existing server. The caller owns original adapters and runtime shutdown. */
export async function mountRph02DesktopProduct({ ctx, instanceRoot, adapters, clientBundlePath, instanceId,
  onDiagnostic, frameOrigins = [], stageOrigin, tavernEnabled = false } = {}) {
  const webServer = ctx?.get?.('webServer'), connection = ctx?.get?.('connection');
  if (typeof webServer?.register !== 'function' || typeof webServer?.getOrigin !== 'function'
    || typeof connection?.requestRejection !== 'function' || typeof ctx?.effect !== 'function' || typeof ctx?.on !== 'function')
    throw hostError('DESKTOP_02_BINDING', '须供应原Cordis webServer/connection与生命周期');
  if (owners.has(webServer)) throw hostError('DESKTOP_02_ALREADY_MOUNTED', '同webServer的0.2插件须先可靠卸载');
  if (!adapters || typeof adapters !== 'object') throw hostError('DESKTOP_02_BINDING', '须供应真实0.2适配端口');
  if (stageOrigin) {
    if (stageOrigin !== 'http://localhost:' + new URL(webServer.getOrigin()).port)
      throw hostError('DESKTOP_02_FRAME_ORIGIN', '舞台仅允许本实例的独立回环站点');
    frameOrigins = [...frameOrigins, stageOrigin];
  }
  for (const origin of frameOrigins) {
    const url = new URL(origin);
    if (!['http:', 'https:'].includes(url.protocol) || url.origin !== origin || url.username || url.password)
      throw hostError('DESKTOP_02_FRAME_ORIGIN', 'frame只接受显式原底座HTTP origin');
  }
  const packaged = await inspectRph02DesktopPackage({ clientBundlePath });
  instanceRoot = await checkedPath(absoluteRoot(instanceRoot));
  const persistenceRoot = join(instanceRoot, 'rph-0.2');
  const authenticate = async request => {
    nativeAuthorization(connection, request);
    if (adapters.authenticate && await adapters.authenticate(request) !== connection) throw authError(403);
    return connection;
  };
  if (owners.has(webServer)) throw hostError('DESKTOP_02_ALREADY_MOUNTED', '并发挂载须保留原0.2owner');
  owners.set(webServer, 'mounting');
  // Instance/data roots and principal are owned by this plugin, not by the renderer or a stale adapter config.
  let host;
  try {
    host = await createRph02RealHostAdapter({ ...adapters, instanceId: instanceId ?? adapters.instanceId,
      connection, authenticate, persistenceRoot, mainModelFile: undefined, draftRoot: undefined,
      onDiagnostic: onDiagnostic ?? adapters.onDiagnostic });
  } catch (error) { owners.delete(webServer); throw error; }
  const bootstrap = host.bootstrap;
  // A failed module fetch (including creator.mjs) never reaches the module's catch.
  const bootFailure = `document.getElementById('rph02-mount').textContent='0.2宿主尚未就绪，请保留原存档并核对连接';
if (window === window.top && !document.documentElement.dataset.rphStartupState) {
  document.documentElement.dataset.rphStartupState = 'failed';
  window.dispatchEvent(new Event('rph:startup-state'));
}`;
  const boot = Buffer.from(`import {createRph02RealHostBrowserProps} from './creator.mjs';
const bootstrap=${JSON.stringify(bootstrap)};
try {
  ${stageOrigin ? '(' + installStageFrames.toString() + ')();' : ''}
  const props=await createRph02RealHostBrowserProps(bootstrap);
  window.RPH02Desktop=await window.RPH02.mountRph02Client(document.getElementById('rph02-mount'),bootstrap,props);
  ${tavernEnabled ? "document.getElementById('desktop02-tavern-open').onclick=()=>window.open('/desktop02-tavern','rph-tavern');" : ''}
} catch(error) {
  ${bootFailure}
  console.error(error?.code ?? 'DESKTOP_02_BOOT');
}
`);
  const tavernEntry = tavernEnabled ? '<div style="display:flex;justify-content:flex-end;padding:8px 20px;background:var(--bg,#f8f7f5)"><button id="desktop02-tavern-open" type="button" style="font:inherit;font-size:14px;padding:8px 16px;border:1px solid var(--border,#d6d3cd);border-radius:6px;background:var(--surface,#fff);color:var(--text,#292722);cursor:pointer">Tavern</button></div>' : '';
  const page = Buffer.from(`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Roleplay Harness 0.2</title></head><body>${tavernEntry}<div id="rph02-mount"></div><script src="${RPH02_DESKTOP_PATH}/assets/client.js" onerror="${bootFailure}"></script><script type="module" src="${RPH02_DESKTOP_PATH}/assets/boot.mjs" onerror="${bootFailure}"></script></body></html>`);
  // Only the isolated HTTP document gets a separate script policy. Keep the main page eval-free.
  const csp = `default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' data:; font-src 'self' data:; connect-src 'self'; frame-src 'self' ${frameOrigins.join(' ')}; object-src 'none'; base-uri 'none'; frame-ancestors 'self'`;
  const assets = new Map([[`${RPH02_DESKTOP_PATH}/assets/client.js`, packaged.client],
    [`${RPH02_DESKTOP_PATH}/assets/creator.mjs`, packaged.browser], [`${RPH02_DESKTOP_PATH}/assets/boot.mjs`, boot]]);
  const pending = new Set(), removers = []; let closing = false, disposed = false, disposal;
  const readDraft = async request => {
    if (request.method !== 'POST' || !/^application\/json(?:;|$)/i.test(request.headers['content-type'] ?? '')) throw hostError('DESKTOP_02_INPUT', '草稿冷读只接受JSON POST');
    let text = '', size = 0;
    for await (const bytes of request) { size += bytes.length; if (size > 4096) throw hostError('DESKTOP_02_INPUT', '草稿冷读请求过大'); text += bytes; }
    const input = JSON.parse(text); fields(input, ['instanceId', 'projectId']);
    if (input.instanceId !== bootstrap.instanceId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(input.projectId ?? '')) throw authError(403);
    const target = { runtimeId: 'dsh-tavern', workId: input.projectId };
    const authorized = adapters.authorizeOperation({ connection, operation: 'workshop', scope: target });
    if (authorized?.then) { void Promise.resolve(authorized).catch(error => diagnose(onDiagnostic, error)); throw authError(403); }
    if (authorized !== true) throw authError(403);
    const packageRoot = await checkedPath(join(persistenceRoot, 'drafts', input.projectId));
    const identity = JSON.parse(await readFile(await checkedPath(join(packageRoot, 'package.json')), 'utf8'));
    if (identity.schema !== 'rph-draft-work-package@0.2' || identity.projectId !== input.projectId || identity.runtimeId !== 'dsh-tavern' || identity.draftOnly !== true) throw authError(403);
    // Original reader verifies its complete record/candidate chain without taking a writer lock.
    const state = inspectCreatorDocumentProject({ dataRoot: join(packageRoot, 'author'), projectId: input.projectId,
      profile: dshBlankCreatorSource().profile, io: projectIo });
    const values = dshBlankCreatorSource().source.document;
    for (const commit of state.authorRecords.confirmed) for (const change of commit.changes) values[change.fieldId] = change.value;
    let dialogue;
    try { dialogue = JSON.parse(await readFile(await checkedPath(join(packageRoot, 'dialogue.json')), 'utf8')); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    return { draftOnly: true, readOnly: true, state: { ...state, registry: state.registry.map(row => ({ ...row, currentValue: values[row.fieldId] })) },
      ...(dialogue === undefined ? {} : { dialogue }) };
  };
  const handler = (request, response) => {
    const url = new URL(request.url, webServer.getOrigin());
    if (!packaged.manifest.routes.includes(url.pathname)) return false;
    const task = (async () => {
      try {
        if (closing) throw Object.assign(hostError('HOST_02_RETIRED', '0.2桌面插件正在关闭'), { statusCode: 503 });
        if (request.method === 'GET' && url.pathname === '/api/rph-0.2/ui-capabilities' && url.searchParams.has('originalUi')) {
          await host.originalUiResourceHandler(request, response); return;
        }
        await authenticate(request);
        if (closing) throw Object.assign(hostError('HOST_02_RETIRED', '0.2桌面插件正在关闭'), { statusCode: 503 });
        if (url.pathname === packaged.cover.path) {
          const resource = packaged.cover.fetch(request);
          await send(response, resource.status, Buffer.from(await resource.arrayBuffer()), 'image/png', Object.fromEntries(resource.headers)); return;
        }
        if (url.pathname === '/api/rph-0.2/desktop-drafts') {
          const value = await readDraft(request);
          await send(response, 200, Buffer.from(JSON.stringify({ ok: true, value })), 'application/json; charset=utf-8'); return;
        }
        if (url.pathname === EXTERNAL_MIGRATION_ENDPOINT_02 && !bootstrap.externalMigration) {
          await send(response, 404, Buffer.from(JSON.stringify({ ok: false, error: { code: 'MIGRATION_UNAVAILABLE' } })), 'application/json; charset=utf-8'); return;
        }
        if (url.pathname.startsWith('/api/')) { await host.handler(request, permissionResponse(response)); return; }
        if (request.method !== 'GET' || url.search) throw Object.assign(hostError('DESKTOP_02_RESOURCE', '资源只接受精确GET'), { statusCode: 405 });
        if (url.pathname === RPH02_DESKTOP_PATH) {
          const origins = await adapters.stCardBridge?.frameOrigins() ?? [];
          for (const origin of origins) {
            const bridgeUrl = new URL(origin);
            if (bridgeUrl.origin !== origin || bridgeUrl.protocol !== 'http:' || bridgeUrl.hostname !== '127.0.0.1' || !bridgeUrl.port)
              throw hostError('DESKTOP_02_FRAME_ORIGIN', '卡片bridge须供应精确本机origin');
          }
          const policy = csp.replace(`frame-src 'self' ${frameOrigins.join(' ')}`, `frame-src 'self' ${[...frameOrigins, ...origins].join(' ')}`);
          const body = origins.length ? Buffer.from(page.toString().replace('</head>', `<meta name="st-card-bridge-origin" content="${origins.join(' ')}"></head>`)) : page;
          await send(response, 200, body, 'text/html; charset=utf-8', { 'content-security-policy': policy });
        }
        else await send(response, 200, assets.get(url.pathname), 'text/javascript; charset=utf-8');
      } catch (error) {
        diagnose(onDiagnostic ?? adapters.onDiagnostic, error);
        const code = /^[A-Z][A-Z0-9_]{0,63}$/.test(error.code ?? '') ? error.code : 'DESKTOP_02_FAILED';
        if (!response.headersSent && !response.destroyed && !response.writableEnded) await send(response, error.statusCode ?? 400,
          Buffer.from(JSON.stringify({ ok: false, error: { code: error.statusCode === 401 ? 'AUTH_REQUIRED' : code,
            message: '请核对本实例的原桌面连接与授权' } })), 'application/json; charset=utf-8');
      }
    })();
    pending.add(task); void task.then(() => pending.delete(task), () => pending.delete(task)); return task;
  };
  const consumer = Object.freeze({ handler, bootstrap,
    url: new URL(RPH02_DESKTOP_PATH, webServer.getOrigin()).href,
    manifest: packaged.manifest, host,
    status: () => ({ closing, disposed, pending: pending.size, host: host.status() }),
    dispose() {
      closing = true; if (disposal) return disposal;
      disposal = (async () => {
        await host.retire(); await Promise.allSettled([...pending]);
        while (removers.length) { await removers.at(-1)(); removers.pop(); }
        owners.delete(webServer); disposed = true;
      })();
      return disposal;
    },
  });
  owners.set(webServer, consumer);
  try {
    for (const path of packaged.manifest.routes) {
      const remove = webServer.register({ kind: 'exact', path, handler });
      if (typeof remove !== 'function') throw hostError('DESKTOP_02_BINDING', '原webServer须返回路由卸载器');
      removers.push(remove);
    }
    const removeBootstrap = ctx.on('webserver/index-inject', table => {
      if (!closing) table.push({ kind: 'global', name: '__RPH_02_DESKTOP__', value: { ...bootstrap, url: consumer.url } });
    });
    if (typeof removeBootstrap !== 'function') throw hostError('DESKTOP_02_BINDING', '原Cordis须返回bootstrap卸载器');
    removers.push(removeBootstrap);
    ctx.effect(() => () => consumer.dispose());
    return consumer;
  } catch (error) { await consumer.dispose(); throw error; }
}

export async function apply(ctx, config = {}) { return mountRph02DesktopProduct({ ...config, ctx }); }

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href && process.argv[2] === '--check-package') {
  const input = process.argv.slice(3);
  if (input.length !== 2 || input[0] !== '--client-bundle') throw new Error('使用 --check-package --client-bundle <已成功client.js绝对路径>');
  const { manifest } = await inspectRph02DesktopPackage({ clientBundlePath: input[1] });
  console.log(JSON.stringify({ ok: true, ...manifest }, null, 2));
}
